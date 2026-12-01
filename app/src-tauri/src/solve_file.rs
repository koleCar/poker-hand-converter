//! Solves as files (docs/CUSTOM-SOLVER.md §5): a solved custom spot or
//! nodelock, with the locks built on it, saved to a `.railsolve` file the
//! user can keep, copy to another computer and open again.
//!
//! ```text
//! "RAILSOLVE" 0x01        magic and the format's version
//! u32 LE                  the header's length
//! header (JSON)           { format: "rail-solve", version: 1, rows: [NodeLockDto, …] }
//! chunks                  each row's chunk in row order, `result_size` bytes each
//! ```
//!
//! A row comes after its parent (`parent_id` names an earlier row, or is
//! null). Export takes each chosen solve with the chain it is built on (its
//! ancestors: a based lock is solved on its base's chunk, so that chunk goes
//! with it) and every solved lock under it. Import gives every row a new id,
//! keeps the chain's shape (`parent_id`) and the hashes (`lock_hash`, the
//! bases the chunks name), and puts the roots at the top of their tree:
//! the Custom solver's for a custom spot, My nodelocks' for the rest.

use std::collections::{HashMap, HashSet};

use rail_store::{NodeLockRow, NodeLockStatus};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_dialog::DialogExt;

use crate::commands::StoreState;
use crate::nodelock_store::{NodeLockDto, new_id, open};

const MAGIC: &[u8] = b"RAILSOLVE\x01";
const FORMAT: &str = "rail-solve";
const VERSION: u32 = 1;
/// Rows in one file at most.
const MAX_ROWS: usize = 5_000;
/// The largest header.
const MAX_HEADER: usize = 256 * 1024 * 1024;
/// The extension the dialogs ask for.
pub const EXTENSION: &str = "railsolve";

/// A file's row and its chunk.
pub type FileRow = (NodeLockDto, Option<Vec<u8>>);

#[derive(Debug, Serialize, Deserialize)]
struct Header {
    format: String,
    version: u32,
    rows: Vec<NodeLockDto>,
}

/// The rows to export for `picked`, parents first: each picked solved row
/// with its ancestors and every solved row under it (a row that is not
/// solved, and what is under it, stays out). Unknown ids are skipped.
#[must_use]
pub fn rows_to_export(all: &[NodeLockRow], picked: &[String]) -> Vec<String> {
    let by_id: HashMap<&str, &NodeLockRow> = all.iter().map(|row| (row.id.as_str(), row)).collect();
    let mut children: HashMap<&str, Vec<&NodeLockRow>> = HashMap::new();
    for row in all {
        if let Some(parent) = row.parent_id.as_deref() {
            children.entry(parent).or_default().push(row);
        }
    }
    let solved = |row: &NodeLockRow| row.status == NodeLockStatus::Solved;
    let mut keep: HashSet<&str> = HashSet::new();
    for id in picked {
        let Some(row) = by_id.get(id.as_str()).copied() else {
            continue;
        };
        if !solved(row) {
            continue;
        }
        // The chain it is built on, up to its root.
        let mut seen = HashSet::new();
        let mut at = row.parent_id.as_deref();
        while let Some(parent) = at {
            if !seen.insert(parent) {
                break;
            }
            let Some(up) = by_id.get(parent).copied() else {
                break;
            };
            keep.insert(up.id.as_str());
            at = up.parent_id.as_deref();
        }
        // It and the solved branch under it.
        let mut stack = vec![row];
        while let Some(next) = stack.pop() {
            if !keep.insert(next.id.as_str()) {
                continue;
            }
            for child in children.get(next.id.as_str()).into_iter().flatten() {
                if solved(child) {
                    stack.push(child);
                }
            }
        }
    }
    // Parents first: by depth, then as created.
    let depth = |row: &NodeLockRow| {
        let mut d = 0_usize;
        let mut at = row.parent_id.as_deref();
        while let Some(parent) = at {
            d += 1;
            if d > all.len() {
                break;
            }
            at = by_id.get(parent).and_then(|up| up.parent_id.as_deref());
        }
        d
    };
    let mut out: Vec<&NodeLockRow> = all
        .iter()
        .filter(|row| keep.contains(row.id.as_str()))
        .collect();
    out.sort_by(|a, b| {
        depth(a)
            .cmp(&depth(b))
            .then(a.created_at.cmp(&b.created_at))
            .then(a.id.cmp(&b.id))
    });
    out.into_iter().map(|row| row.id.clone()).collect()
}

/// The file's bytes for these rows (with their chunks), parents first.
pub fn encode(rows: Vec<NodeLockRow>) -> Result<Vec<u8>, String> {
    let mut chunks: Vec<Vec<u8>> = Vec::with_capacity(rows.len());
    let mut dtos = Vec::with_capacity(rows.len());
    for row in rows {
        let (mut dto, chunk) = NodeLockDto::from_row(row);
        dto.result_size = chunk
            .as_ref()
            .map(|c| i64::try_from(c.len()).unwrap_or(i64::MAX));
        dto.folder_id = None;
        chunks.push(chunk.unwrap_or_default());
        dtos.push(dto);
    }
    let header = serde_json::to_vec(&Header {
        format: FORMAT.to_owned(),
        version: VERSION,
        rows: dtos,
    })
    .map_err(|error| error.to_string())?;
    let length =
        u32::try_from(header.len()).map_err(|_| "too many solves for one file".to_owned())?;
    let mut out = Vec::with_capacity(
        MAGIC.len() + 4 + header.len() + chunks.iter().map(Vec::len).sum::<usize>(),
    );
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&length.to_le_bytes());
    out.extend_from_slice(&header);
    for chunk in chunks {
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

/// A file's rows, each with its chunk, parents first; refused when it is
/// not a solve file of this version, is cut short, or a row's parent is not
/// an earlier row.
pub fn decode(bytes: &[u8]) -> Result<Vec<FileRow>, String> {
    let rest = bytes
        .strip_prefix(MAGIC)
        .ok_or_else(|| "not a Rail solve file".to_owned())?;
    let length = rest
        .get(..4)
        .and_then(|b| <[u8; 4]>::try_from(b).ok())
        .map(u32::from_le_bytes)
        .ok_or_else(|| "the file is cut short".to_owned())?;
    let length = usize::try_from(length).map_err(|_| "the file is cut short".to_owned())?;
    if length > MAX_HEADER {
        return Err("not a Rail solve file".to_owned());
    }
    let header = rest
        .get(4..4 + length)
        .ok_or_else(|| "the file is cut short".to_owned())?;
    let header: Header =
        serde_json::from_slice(header).map_err(|_| "not a Rail solve file".to_owned())?;
    if header.format != FORMAT {
        return Err("not a Rail solve file".to_owned());
    }
    if header.version != VERSION {
        return Err("a newer Rail wrote this file: update Rail to open it".to_owned());
    }
    if header.rows.is_empty() || header.rows.len() > MAX_ROWS {
        return Err("the file has no solves".to_owned());
    }
    let mut at = 4 + length;
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::with_capacity(header.rows.len());
    for dto in header.rows {
        if dto.id.is_empty() || !seen.insert(dto.id.clone()) {
            return Err("the file names a solve twice".to_owned());
        }
        if let Some(parent) = &dto.parent_id
            && !seen.contains(parent)
        {
            return Err("the file's locks are out of order".to_owned());
        }
        let chunk = match dto.result_size {
            Some(size) => {
                let size = usize::try_from(size).map_err(|_| "the file is cut short".to_owned())?;
                let chunk = rest
                    .get(at..at + size)
                    .ok_or_else(|| "the file is cut short".to_owned())?;
                at += size;
                Some(chunk.to_vec())
            }
            None => None,
        };
        out.push((dto, chunk));
    }
    if at != rest.len() {
        return Err("the file has more than its solves".to_owned());
    }
    Ok(out)
}

/// A file's rows as new rows: new ids (`new_id`), parents mapped, every root
/// at the top level of its tree. Rows that are not solved with a chunk stay
/// out, and the rows built on them.
pub fn import_rows(
    decoded: Vec<FileRow>,
    mut new_id: impl FnMut() -> Result<String, String>,
) -> Result<Vec<NodeLockRow>, String> {
    let mut ids: HashMap<String, String> = HashMap::new();
    let mut out = Vec::new();
    for (mut dto, chunk) in decoded {
        if dto.status != NodeLockStatus::Solved || chunk.is_none() {
            continue;
        }
        let parent = match dto.parent_id.take() {
            Some(old) => match ids.get(&old) {
                Some(new) => Some(new.clone()),
                // Its parent stayed out: so does it.
                None => continue,
            },
            None => None,
        };
        let id = new_id()?;
        ids.insert(std::mem::take(&mut dto.id), id.clone());
        dto.id = id;
        dto.parent_id = parent;
        dto.folder_id = None;
        out.push(dto.into_row(chunk)?);
    }
    if out.is_empty() {
        return Err("the file has no solved solves".to_owned());
    }
    Ok(out)
}

/// A plain file name ending in `.railsolve`.
fn file_name(suggested: &str) -> String {
    let name: String = suggested
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .chars()
        .filter(|c| {
            !c.is_control() && !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
        .take(120)
        .collect();
    let name = name.trim();
    let ext = format!(".{EXTENSION}");
    if name.is_empty() || name.chars().all(|c| c == '.') {
        format!("Rail solve{ext}")
    } else if name.to_ascii_lowercase().ends_with(&ext) {
        name.to_owned()
    } else {
        format!("{name}{ext}")
    }
}

/// What an export wrote.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportedDto {
    pub path: String,
    /// Solves in the file (the chosen ones, their chains and their locks).
    pub rows: usize,
}

/// What an import added.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedDto {
    pub path: String,
    pub rows: usize,
    /// The new roots' ids, the first one the file's first.
    pub roots: Vec<String>,
}

/// Save the chosen solves (with their chains and the locks under them) to a
/// file the user picks. `None`: the dialog was cancelled.
#[tauri::command]
pub async fn solve_export<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    ids: Vec<String>,
    file_name: String,
) -> Result<Option<ExportedDto>, String> {
    let reader = open(&store)?.reader();
    let all = reader.node_locks(None).map_err(|error| error.to_string())?;
    let wanted = rows_to_export(&all, &ids);
    if wanted.is_empty() {
        return Err("nothing solved to export".to_owned());
    }
    // Not on the main thread: async commands run on the async runtime.
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Rail solve", &[EXTENSION])
        .set_file_name(self::file_name(&file_name))
        .blocking_save_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|error| error.to_string())?;
    let mut rows = Vec::with_capacity(wanted.len());
    for id in &wanted {
        match reader.node_lock(id).map_err(|error| error.to_string())? {
            Some(row) => rows.push(row),
            None => return Err("a solve was deleted while it was exported".to_owned()),
        }
    }
    let count = rows.len();
    std::fs::write(&path, encode(rows)?).map_err(|error| error.to_string())?;
    Ok(Some(ExportedDto {
        path: path.display().to_string(),
        rows: count,
    }))
}

/// Open a solve file the user picks and add its solves. `None`: the dialog
/// was cancelled.
#[tauri::command]
pub async fn solve_import<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
) -> Result<Option<ImportedDto>, String> {
    let Some(picked) = app
        .dialog()
        .file()
        .add_filter("Rail solve", &[EXTENSION])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|error| error.to_string())?;
    let bytes = std::fs::read(&path).map_err(|error| error.to_string())?;
    let rows = import_rows(decode(&bytes)?, new_id)?;
    let writer = open(&store)?.writer().map_err(|error| error.to_string())?;
    let now = rail_store::time::now_ms();
    let roots: Vec<String> = rows
        .iter()
        .filter(|row| row.parent_id.is_none())
        .map(|row| row.id.clone())
        .collect();
    let count = rows.len();
    // Parents first, so each child's parent exists; a failure takes back what went in.
    for row in rows {
        if let Err(error) = writer.save_node_lock(row, now) {
            let _ = writer.delete_node_locks(roots.clone());
            return Err(error.to_string());
        }
    }
    Ok(Some(ImportedDto {
        path: path.display().to_string(),
        rows: count,
        roots,
    }))
}

#[cfg(test)]
mod tests {
    use rail_store::{NodeLockRow, NodeLockStatus, NodeLockStreet};

    use super::{decode, encode, file_name, import_rows, rows_to_export};

    fn row(id: &str, parent: Option<&str>, status: NodeLockStatus, created: i64) -> NodeLockRow {
        NodeLockRow {
            id: id.to_owned(),
            name: format!("Solve {id}"),
            created_at: created,
            updated_at: created,
            set_id: "custom".to_owned(),
            line: "c-0123456789ab".to_owned(),
            flop: "Ks5h3s".to_owned(),
            turn: None,
            river: None,
            street: NodeLockStreet::Flop,
            node_path: String::new(),
            lock_json: r#"{"version":3,"nodes":[]}"#.to_owned(),
            lock_hash: format!("hash-{id}"),
            preset: None,
            status,
            engine: Some("native".to_owned()),
            threads: Some(9),
            iterations: Some(40),
            exploitability_pct: Some(0.8),
            seconds: Some(12.5),
            peak_mb: Some(900.0),
            summary_json: Some(
                r#"{"view":{"set":"custom","line":"","flop":"Kh5d3h","node":0}}"#.to_owned(),
            ),
            result: (status == NodeLockStatus::Solved).then(|| id.as_bytes().repeat(3)),
            result_size: None,
            folder_id: Some("folder".to_owned()),
            parent_id: parent.map(str::to_owned),
            sort: 0.0,
        }
    }

    fn tree() -> Vec<NodeLockRow> {
        vec![
            row("root", None, NodeLockStatus::Solved, 1),
            row("a", Some("root"), NodeLockStatus::Solved, 2),
            row("a1", Some("a"), NodeLockStatus::Solved, 4),
            row("b", Some("root"), NodeLockStatus::Solved, 3),
            row("failed", Some("root"), NodeLockStatus::Failed, 5),
            row("under-failed", Some("failed"), NodeLockStatus::Solved, 6),
            row("other", None, NodeLockStatus::Solved, 7),
        ]
    }

    #[test]
    fn export_takes_the_chain_and_the_solved_branch_parents_first() {
        let all = tree();
        assert_eq!(
            rows_to_export(&all, &["root".to_owned()]),
            ["root", "a", "b", "a1"]
        );
        // A lock: its chain up to the root, then it and what is under it; not its siblings.
        assert_eq!(rows_to_export(&all, &["a".to_owned()]), ["root", "a", "a1"]);
        assert_eq!(
            rows_to_export(&all, &["failed".to_owned(), "nope".to_owned()]),
            Vec::<String>::new()
        );
        assert_eq!(
            rows_to_export(&all, &["a1".to_owned(), "other".to_owned()]),
            ["root", "other", "a", "a1"]
        );
    }

    #[test]
    fn a_file_reads_back_and_imports_with_new_ids() {
        let all = tree();
        let wanted = rows_to_export(&all, &["root".to_owned()]);
        let rows: Vec<NodeLockRow> = wanted
            .iter()
            .map(|id| all.iter().find(|r| &r.id == id).expect("row").clone())
            .collect();
        let bytes = encode(rows).expect("encode");
        let decoded = decode(&bytes).expect("decode");
        assert_eq!(decoded.len(), 4);
        assert_eq!(decoded[0].1.as_deref(), Some("rootrootroot".as_bytes()));
        assert_eq!(decoded[3].0.parent_id.as_deref(), Some("a"));
        assert!(decoded.iter().all(|(dto, _)| dto.folder_id.is_none()));

        let mut n = 0;
        let imported = import_rows(decoded, || {
            n += 1;
            Ok(format!("new-{n}"))
        })
        .expect("import");
        let ids: Vec<(&str, Option<&str>)> = imported
            .iter()
            .map(|r| (r.id.as_str(), r.parent_id.as_deref()))
            .collect();
        assert_eq!(
            ids,
            [
                ("new-1", None),
                ("new-2", Some("new-1")),
                ("new-3", Some("new-1")),
                ("new-4", Some("new-2"))
            ]
        );
        assert_eq!(
            imported[3].lock_hash, "hash-a1",
            "the hashes, and so the bases, are kept"
        );
        assert_eq!(
            imported[0].result.as_deref(),
            Some("rootrootroot".as_bytes())
        );
        assert_eq!(imported[0].lock_json, r#"{"nodes":[],"version":3}"#);
    }

    #[test]
    fn a_broken_file_is_refused() {
        let all = tree();
        let bytes = encode(vec![all[0].clone(), all[1].clone()]).expect("encode");
        assert!(decode(b"not a solve").is_err());
        assert!(decode(&bytes[..bytes.len() - 1]).is_err(), "cut short");
        let mut longer = bytes.clone();
        longer.push(0);
        assert!(decode(&longer).is_err(), "trailing bytes");
        // A child before its parent.
        let reversed = encode(vec![all[1].clone(), all[0].clone()]).expect("encode");
        assert!(decode(&reversed).is_err());
        // A newer version.
        let mut newer = bytes;
        let text = String::from_utf8_lossy(&newer).replace(r#""version":1"#, r#""version":9"#);
        newer = text.into_bytes();
        assert!(decode(&newer).is_err());
    }

    #[test]
    fn the_suggested_name_is_a_plain_railsolve_file() {
        assert_eq!(
            file_name("BTN vs BB · K♥5♦3♥"),
            "BTN vs BB · K♥5♦3♥.railsolve"
        );
        assert_eq!(file_name("../x/y.railsolve"), "y.railsolve");
        assert_eq!(file_name("a:b?"), "ab.railsolve");
        assert_eq!(file_name("  "), "Rail solve.railsolve");
    }
}
