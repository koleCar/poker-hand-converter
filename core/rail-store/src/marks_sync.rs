//! The sync marks of a hand's tags and note and of the saved filters
//! (docs/WEB-PARITY.md phase 2, S1; migration 33), for the sync worker
//! (`rail_sync::worker`). Built like the HUD's layouts ([`crate::hud`]):
//!
//! - **Push.** Every write of `hand_list` ([`crate::hand_list::set_note`],
//!   `add_tag`, `remove_tag`, `save_filter`, `delete_saved_filter`) marks
//!   its row `dirty` and stamps `updated_at` (`max(now, the row's + 1)`).
//!   [`Reader::marks_sync_dirty`] / [`Reader::filters_sync_dirty`] list
//!   them, tombstones included; once the server answered,
//!   [`WriterHandle::marks_sync_pushed`] / [`WriterHandle::filters_sync_pushed`]
//!   clear the mark of the rows that did not change since (the same
//!   `updated_at`) and drop the tombstones sent. A row the server kept a
//!   newer copy of comes back with the pull: its `synced_at` is after the
//!   cursor, since this computer would otherwise have seen it and stamped
//!   its own write newer.
//! - **Parked.** A row the server refuses (out of its bounds, or the
//!   account full) is parked (`dirty = 2`, [`WriterHandle::marks_sync_park`],
//!   [`WriterHandle::filters_sync_park`]) so it never holds up the others;
//!   it goes again when it is written again or on "Sync now"
//!   ([`WriterHandle::sync_unpark`]).
//! - **Pull.** [`WriterHandle::marks_sync_apply`] /
//!   [`WriterHandle::filters_sync_apply`] take a page of the account's rows
//!   (the server's `*_since` readers, by cursor) with the cursor in the same
//!   transaction: **last writer wins by `updated_at`**, a tie keeps the local
//!   row (a newer dirty row here is never overwritten). A pulled row is
//!   written clean; a pulled tombstone removes the row here.
//! - **Saved filters** are keyed on the server by `uuid` (migration 33);
//!   the local `id` stays the app's. One live filter per (screen, name)
//!   there and here: of two, the newer stays (a tie keeps the server's, as
//!   `put_saved_filters` does).

use rusqlite::{OptionalExtension, Transaction, params};

use crate::error::Result;
use crate::hand_list::{NOTE_MAX_CHARS, normalize_tag};
use crate::read::Reader;
use crate::writer::WriterHandle;

/// The longest `hand_key` the server takes.
pub const HAND_KEY_MAX_CHARS: usize = 200;
/// The longest saved filter name.
pub const FILTER_NAME_MAX_CHARS: usize = 80;

/// What a [`MarkRow`] is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum MarkKind {
    Tag,
    Note,
}

impl MarkKind {
    /// The server's name (`kind`).
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Tag => "tag",
            Self::Note => "note",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "tag" => Some(Self::Tag),
            "note" => Some(Self::Note),
            _ => None,
        }
    }
}

/// One tag or note of a hand, as the server's `hand_tags` / `hand_notes`
/// rows travel.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkRow {
    pub kind: MarkKind,
    pub hand_key: String,
    /// A tag row's tag (`""` for a note).
    pub tag: String,
    /// A live note's text (`None` for a tag and a tombstone).
    pub note: Option<String>,
    pub deleted: bool,
    /// ms since the epoch, the writing computer's clock.
    pub updated_at: i64,
}

impl MarkRow {
    /// The row's identity and time: what [`WriterHandle::marks_sync_pushed`]
    /// and [`WriterHandle::marks_sync_park`] take.
    pub fn sent(&self) -> MarkSent {
        MarkSent {
            kind: self.kind,
            hand_key: self.hand_key.clone(),
            tag: self.tag.clone(),
            updated_at: self.updated_at,
        }
    }
}

/// A [`MarkRow`] as sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MarkSent {
    pub kind: MarkKind,
    pub hand_key: String,
    pub tag: String,
    pub updated_at: i64,
}

/// One saved filter as the server's `saved_filters` row travels.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilterRow {
    /// The server's id (`saved_filters.uuid` here).
    pub id: String,
    pub screen: String,
    pub name: String,
    /// The filter as JSON text; `None` on a tombstone.
    pub filter: Option<String>,
    pub deleted: bool,
    pub updated_at: i64,
}

/// What an apply did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SyncMerge {
    /// Rows that changed something here (the server's was newer).
    pub applied: u64,
    /// Rows kept as they are here (as new or newer, or nothing to remove).
    pub kept: u64,
    /// Rows this build cannot store (out of its bounds).
    pub refused: u64,
}

impl Reader {
    /// Up to `limit` tag and note rows written here since the last sync,
    /// tombstones included (tags first). Parked rows are left out.
    pub fn marks_sync_dirty(&self, limit: u32) -> Result<Vec<MarkRow>> {
        self.with(|conn| {
            let mut out = Vec::new();
            let mut tags = conn.prepare_cached(
                "SELECT hand_key, tag, deleted, updated_at FROM hand_tags
                  WHERE dirty = 1 ORDER BY hand_key, tag LIMIT ?1",
            )?;
            let rows = tags.query_map([limit], |row| {
                Ok(MarkRow {
                    kind: MarkKind::Tag,
                    hand_key: row.get(0)?,
                    tag: row.get(1)?,
                    note: None,
                    deleted: row.get::<_, i64>(2)? != 0,
                    updated_at: row.get(3)?,
                })
            })?;
            for row in rows {
                out.push(row?);
            }
            let left = limit.saturating_sub(u32::try_from(out.len()).unwrap_or(u32::MAX));
            if left == 0 {
                return Ok(out);
            }
            let mut notes = conn.prepare_cached(
                "SELECT hand_key, note, deleted, updated_at FROM hand_notes
                  WHERE dirty = 1 ORDER BY hand_key LIMIT ?1",
            )?;
            let rows = notes.query_map([left], |row| {
                Ok(MarkRow {
                    kind: MarkKind::Note,
                    hand_key: row.get(0)?,
                    tag: String::new(),
                    note: row.get(1)?,
                    deleted: row.get::<_, i64>(2)? != 0,
                    updated_at: row.get(3)?,
                })
            })?;
            for row in rows {
                out.push(row?);
            }
            Ok(out)
        })
    }

    /// Up to `limit` saved filters written here since the last sync,
    /// tombstones included. Parked rows are left out.
    pub fn filters_sync_dirty(&self, limit: u32) -> Result<Vec<FilterRow>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT uuid, screen, name, filter, deleted, updated_at FROM saved_filters
                  WHERE dirty = 1 ORDER BY id LIMIT ?1",
            )?;
            let rows = stmt.query_map([limit], |row| {
                Ok(FilterRow {
                    id: row.get(0)?,
                    screen: row.get(1)?,
                    name: row.get(2)?,
                    filter: row.get(3)?,
                    deleted: row.get::<_, i64>(4)? != 0,
                    updated_at: row.get(5)?,
                })
            })?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }

    /// Rows parked (refused by the server): tags, notes, filters and Fortune wins.
    pub fn sync_parked(&self) -> Result<u64> {
        self.with(|conn| {
            let n: i64 = conn.query_row(
                "SELECT (SELECT count(*) FROM hand_tags WHERE dirty = 2)
                      + (SELECT count(*) FROM hand_notes WHERE dirty = 2)
                      + (SELECT count(*) FROM saved_filters WHERE dirty = 2)
                      + (SELECT count(*) FROM aof_fortune WHERE dirty = 2)",
                [],
                |row| row.get(0),
            )?;
            Ok(u64::try_from(n).unwrap_or(0))
        })
    }
}

impl WriterHandle {
    /// The server has these rows (newer or not): their dirty mark goes,
    /// unless the row changed since it was read, and the tombstones sent
    /// are dropped.
    pub fn marks_sync_pushed(&self, rows: Vec<MarkSent>) -> Result<()> {
        self.write(move |tx| {
            for row in &rows {
                set_mark_dirty(tx, row, 0)?;
                match row.kind {
                    MarkKind::Tag => tx
                        .prepare_cached(
                            "DELETE FROM hand_tags
                              WHERE hand_key = ?1 AND tag = ?2 AND deleted = 1 AND dirty = 0",
                        )?
                        .execute(params![row.hand_key, row.tag])?,
                    MarkKind::Note => tx
                        .prepare_cached(
                            "DELETE FROM hand_notes WHERE hand_key = ?1 AND deleted = 1 AND dirty = 0",
                        )?
                        .execute([&row.hand_key])?,
                };
            }
            Ok(())
        })
    }

    /// The server refused these rows: parked until written again or "Sync
    /// now" (unless they changed since they were read).
    pub fn marks_sync_park(&self, rows: Vec<MarkSent>) -> Result<()> {
        self.write(move |tx| {
            for row in &rows {
                set_mark_dirty(tx, row, 2)?;
            }
            Ok(())
        })
    }

    /// Every parked row (tags, notes, filters, Fortune wins) is sent again. Returns how
    /// many.
    pub fn sync_unpark(&self) -> Result<u64> {
        self.write(|tx| {
            let mut n = 0;
            for table in ["hand_tags", "hand_notes", "saved_filters", "aof_fortune"] {
                n += tx.execute(&format!("UPDATE {table} SET dirty = 1 WHERE dirty = 2"), [])?;
            }
            Ok(u64::try_from(n).unwrap_or(0))
        })
    }

    /// A page of the account's tag and note rows, oldest first, and the
    /// `kv` cursor after it, in one transaction. Last writer wins by
    /// `updated_at`; a tie keeps the row here.
    pub fn marks_sync_apply(
        &self,
        rows: Vec<MarkRow>,
        cursor: Option<(String, String)>,
    ) -> Result<SyncMerge> {
        self.write(move |tx| {
            let mut out = SyncMerge::default();
            for row in &rows {
                count(&mut out, apply_mark(tx, row)?);
            }
            write_cursor(tx, cursor.as_ref())?;
            Ok(out)
        })
    }

    /// The server has these filters: `(id, updated_at as sent, whether the
    /// server's row is a tombstone now)`. A filter the server made a
    /// tombstone (another of its name was newer) goes here too; otherwise
    /// the dirty mark goes and a tombstone sent is dropped - unless the row
    /// changed since it was read.
    pub fn filters_sync_pushed(&self, rows: Vec<(String, i64, bool)>) -> Result<()> {
        self.write(move |tx| {
            for (id, updated_at, deleted) in &rows {
                if *deleted {
                    tx.prepare_cached(
                        "DELETE FROM saved_filters WHERE uuid = ?1 AND updated_at = ?2 AND dirty = 1",
                    )?
                    .execute(params![id, updated_at])?;
                    continue;
                }
                tx.prepare_cached(
                    "UPDATE saved_filters SET dirty = 0
                      WHERE uuid = ?1 AND updated_at = ?2 AND dirty = 1",
                )?
                .execute(params![id, updated_at])?;
                tx.prepare_cached(
                    "DELETE FROM saved_filters WHERE uuid = ?1 AND deleted = 1 AND dirty = 0",
                )?
                .execute([id])?;
            }
            Ok(())
        })
    }

    /// The server refused these filters (`(id, updated_at as sent)`):
    /// parked, as [`WriterHandle::marks_sync_park`].
    pub fn filters_sync_park(&self, rows: Vec<(String, i64)>) -> Result<()> {
        self.write(move |tx| {
            for (id, updated_at) in &rows {
                tx.prepare_cached(
                    "UPDATE saved_filters SET dirty = 2
                      WHERE uuid = ?1 AND updated_at = ?2 AND dirty = 1",
                )?
                .execute(params![id, updated_at])?;
            }
            Ok(())
        })
    }

    /// A page of the account's saved filters, oldest first, and the `kv`
    /// cursor after it, in one transaction. Last writer wins by
    /// `updated_at` (a tie keeps the row here); of two live filters with one
    /// screen and name the newer stays (a tie keeps the server's).
    pub fn filters_sync_apply(
        &self,
        rows: Vec<FilterRow>,
        cursor: Option<(String, String)>,
    ) -> Result<SyncMerge> {
        self.write(move |tx| {
            let mut out = SyncMerge::default();
            for row in &rows {
                count(&mut out, apply_filter(tx, row)?);
            }
            write_cursor(tx, cursor.as_ref())?;
            Ok(out)
        })
    }
}

/// What one pulled row did.
enum Outcome {
    Applied,
    Kept,
    Refused,
}

fn count(out: &mut SyncMerge, outcome: Outcome) {
    match outcome {
        Outcome::Applied => out.applied += 1,
        Outcome::Kept => out.kept += 1,
        Outcome::Refused => out.refused += 1,
    }
}

pub(crate) fn write_cursor(tx: &Transaction<'_>, cursor: Option<&(String, String)>) -> Result<()> {
    if let Some((key, value)) = cursor {
        tx.prepare_cached(
            "INSERT INTO kv (key, value, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value,
                                             updated_at = excluded.updated_at",
        )?
        .execute(params![key, value, crate::time::now_ms()])?;
    }
    Ok(())
}

/// `dirty` of a dirty row that is as it was sent.
fn set_mark_dirty(tx: &Transaction<'_>, row: &MarkSent, dirty: i64) -> Result<()> {
    match row.kind {
        MarkKind::Tag => tx
            .prepare_cached(
                "UPDATE hand_tags SET dirty = ?4
                  WHERE hand_key = ?1 AND tag = ?2 AND updated_at = ?3 AND dirty = 1",
            )?
            .execute(params![row.hand_key, row.tag, row.updated_at, dirty])?,
        MarkKind::Note => tx
            .prepare_cached(
                "UPDATE hand_notes SET dirty = ?3
                  WHERE hand_key = ?1 AND updated_at = ?2 AND dirty = 1",
            )?
            .execute(params![row.hand_key, row.updated_at, dirty])?,
    };
    Ok(())
}

fn hand_key_ok(key: &str) -> bool {
    !key.is_empty() && key.chars().count() <= HAND_KEY_MAX_CHARS
}

fn apply_mark(tx: &Transaction<'_>, row: &MarkRow) -> Result<Outcome> {
    if !hand_key_ok(&row.hand_key) {
        return Ok(Outcome::Refused);
    }
    match row.kind {
        MarkKind::Tag => {
            if normalize_tag(&row.tag).as_deref() != Some(row.tag.as_str()) {
                return Ok(Outcome::Refused);
            }
            let local: Option<i64> = tx
                .prepare_cached(
                    "SELECT updated_at FROM hand_tags WHERE hand_key = ?1 AND tag = ?2",
                )?
                .query_row(params![row.hand_key, row.tag], |r| r.get(0))
                .optional()?;
            if local.is_some_and(|at| at >= row.updated_at) {
                return Ok(Outcome::Kept);
            }
            if row.deleted {
                let gone = tx
                    .prepare_cached("DELETE FROM hand_tags WHERE hand_key = ?1 AND tag = ?2")?
                    .execute(params![row.hand_key, row.tag])?;
                return Ok(if gone > 0 {
                    Outcome::Applied
                } else {
                    Outcome::Kept
                });
            }
            tx.prepare_cached(
                "INSERT INTO hand_tags (hand_key, tag, added_at, updated_at, dirty, deleted)
                 VALUES (?1, ?2, ?3, ?3, 0, 0)
                 ON CONFLICT (hand_key, tag) DO UPDATE SET
                   added_at = CASE WHEN hand_tags.deleted = 1 THEN excluded.added_at
                                   ELSE hand_tags.added_at END,
                   updated_at = excluded.updated_at, dirty = 0, deleted = 0",
            )?
            .execute(params![row.hand_key, row.tag, row.updated_at])?;
            Ok(Outcome::Applied)
        }
        MarkKind::Note => {
            let note = match (&row.note, row.deleted) {
                (_, true) => None,
                (Some(note), false)
                    if !note.trim().is_empty()
                        && note.trim_end() == note
                        && note.chars().count() <= NOTE_MAX_CHARS =>
                {
                    Some(note.as_str())
                }
                _ => return Ok(Outcome::Refused),
            };
            let local: Option<i64> = tx
                .prepare_cached("SELECT updated_at FROM hand_notes WHERE hand_key = ?1")?
                .query_row([&row.hand_key], |r| r.get(0))
                .optional()?;
            if local.is_some_and(|at| at >= row.updated_at) {
                return Ok(Outcome::Kept);
            }
            let Some(note) = note else {
                let gone = tx
                    .prepare_cached("DELETE FROM hand_notes WHERE hand_key = ?1")?
                    .execute([&row.hand_key])?;
                return Ok(if gone > 0 {
                    Outcome::Applied
                } else {
                    Outcome::Kept
                });
            };
            tx.prepare_cached(
                "INSERT INTO hand_notes (hand_key, note, updated_at, dirty, deleted)
                 VALUES (?1, ?2, ?3, 0, 0)
                 ON CONFLICT (hand_key) DO UPDATE SET note = excluded.note,
                   updated_at = excluded.updated_at, dirty = 0, deleted = 0",
            )?
            .execute(params![row.hand_key, note, row.updated_at])?;
            Ok(Outcome::Applied)
        }
    }
}

/// Whether `text` is a JSON object.
fn is_object(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text).is_ok_and(|value| value.is_object())
}

fn apply_filter(tx: &Transaction<'_>, row: &FilterRow) -> Result<Outcome> {
    let name_ok = !row.name.is_empty()
        && row.name.trim() == row.name
        && row.name.chars().count() <= FILTER_NAME_MAX_CHARS;
    let filter_ok = row.deleted || row.filter.as_deref().is_some_and(is_object);
    if row.id.len() != 36 || row.screen.is_empty() || !name_ok || !filter_ok {
        return Ok(Outcome::Refused);
    }
    let local: Option<i64> = tx
        .prepare_cached("SELECT updated_at FROM saved_filters WHERE uuid = ?1")?
        .query_row([&row.id], |r| r.get(0))
        .optional()?;
    if local.is_some_and(|at| at >= row.updated_at) {
        return Ok(Outcome::Kept);
    }
    if row.deleted {
        let gone = tx
            .prepare_cached("DELETE FROM saved_filters WHERE uuid = ?1")?
            .execute([&row.id])?;
        return Ok(if gone > 0 {
            Outcome::Applied
        } else {
            Outcome::Kept
        });
    }
    // Another live filter of the screen and name: the newer stays, a tie
    // the server's.
    let other: Option<(i64, i64)> = tx
        .prepare_cached(
            "SELECT id, updated_at FROM saved_filters
              WHERE screen = ?1 AND name = ?2 AND deleted = 0 AND uuid <> ?3",
        )?
        .query_row(params![row.screen, row.name, row.id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .optional()?;
    if let Some((other_id, other_at)) = other {
        if other_at > row.updated_at {
            return Ok(Outcome::Kept);
        }
        tx.prepare_cached("DELETE FROM saved_filters WHERE id = ?1")?
            .execute([other_id])?;
    }
    if local.is_some() {
        tx.prepare_cached(
            "UPDATE saved_filters SET screen = ?2, name = ?3, filter = ?4, updated_at = ?5,
                    dirty = 0, deleted = 0
              WHERE uuid = ?1",
        )?
        .execute(params![
            row.id,
            row.screen,
            row.name,
            row.filter,
            row.updated_at
        ])?;
    } else {
        tx.prepare_cached(
            "INSERT INTO saved_filters
               (uuid, screen, name, filter, created_at, updated_at, dirty, deleted)
             VALUES (?1, ?2, ?3, ?4, ?5, ?5, 0, 0)",
        )?
        .execute(params![
            row.id,
            row.screen,
            row.name,
            row.filter,
            row.updated_at
        ])?;
    }
    Ok(Outcome::Applied)
}
