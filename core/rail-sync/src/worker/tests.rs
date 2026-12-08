//! The sync worker against a scripted PostgREST: batching, backoff, the rate
//! limit, 401 then refresh, refused hands, a lost answer, an account change,
//! live-first order, the pull, and the pieces (pacing, backoff, labels).

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use rail_store::Store;
use rail_store::import::{ImportOptions, import_file};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

use super::*;
use crate::auth::AuthConfig;

// ------------------------------------------------------------ the server --

/// What the next `ingest_hands` call gets instead of the normal answer.
#[derive(Debug, Clone)]
enum Act {
    /// Answer with this status and body; store nothing.
    Answer(u16, String),
    /// Store the rows, then answer with this status (the answer is lost).
    StoreThenFail(u16),
}

#[derive(Debug, Clone)]
struct ServerHand {
    id: String,
    seq: u64,
    user: String,
    key: String,
    phf: Value,
    /// A text-only row (20271114090000): `phf` is null.
    text: Option<String>,
    origin: &'static str,
}

/// One call as the server saw it.
#[derive(Debug, Clone)]
struct Call {
    path: String,
    token: String,
    /// `ingest_hands`: the keys sent, in order.
    keys: Vec<String>,
    /// `hands_since`: the cursor sent.
    after: Option<String>,
}

#[derive(Default)]
struct Server {
    hands: Mutex<Vec<ServerHand>>,
    /// (user, device, local id) -> source id.
    sources: Mutex<HashMap<(String, String, String), String>>,
    calls: Mutex<Vec<Call>>,
    script: Mutex<VecDeque<Act>>,
    /// Keys `ingest_hands` refuses, with the reason.
    refuse: Mutex<HashMap<String, String>>,
    seq: AtomicU32,
    /// Refuse every connection (the network is down).
    down: AtomicBool,
    /// (R3.9) `hud_layouts`.
    hud: Mutex<HudRows>,
    /// Every request as it arrived: method, path and body (the nodelock
    /// test reads them all).
    requests: Mutex<Vec<String>>,
    /// (Hand deletion) The tombstones: (user, seq, key, all_before).
    tombstones: Mutex<Vec<ServerTombstone>>,
    /// (Hand deletion) The `before` a `delete_all_hands` answers with.
    wipe_before: Mutex<String>,
    /// (S1) `hand_tags` and `hand_notes`.
    marks: Mutex<Vec<ServerMark>>,
    /// (S1) `saved_filters`.
    filters: Mutex<Vec<ServerFilter>>,
    /// (S1) The account's cap on tag and note rows (tombstones count).
    mark_cap: Mutex<Option<usize>>,
    /// (S1) Hand keys `put_hand_annotations` refuses (`22023`, the whole
    /// call).
    mark_refuse: Mutex<Vec<String>>,
    /// (AoF sync S2) `aof_hands`: `seq` is the cursor, `id` unused.
    aof: Mutex<Vec<ServerHand>>,
    /// (AoF sync S2) A server without the `aof_*` calls (404, `PGRST202`).
    no_aof: AtomicBool,
    /// (AoF S4) `aof_fortune`: (user, seq, the row as sent, camelCase).
    fortune: Mutex<Vec<(String, u64, Value)>>,
}

/// (AoF sync S2) `aof_key_of`: `standard:AF1` and `ggpoker:AF1` are one.
fn server_aof_key(key: &str) -> Option<String> {
    let (site, id) = key.split_once(':')?;
    let digits = id.strip_prefix("AF")?;
    ((site == "ggpoker" || site == "standard")
        && !digits.is_empty()
        && digits.bytes().all(|b| b.is_ascii_digit()))
    .then(|| format!("ggpoker:{id}"))
}

/// (S1) A tag or note row: as `hand_tags` / `hand_notes` keep it.
#[derive(Debug, Clone, PartialEq)]
struct ServerMark {
    user: String,
    kind: String,
    key: String,
    tag: Option<String>,
    note: Option<String>,
    deleted: bool,
    updated_at: i64,
    seq: u64,
}

/// (S1) A saved filter: as `saved_filters` keeps it.
#[derive(Debug, Clone, PartialEq)]
struct ServerFilter {
    user: String,
    id: String,
    screen: String,
    name: String,
    filter: Value,
    deleted: bool,
    updated_at: i64,
    seq: u64,
}

/// (Hand deletion) A tombstone: (user, seq, key, all_before).
type ServerTombstone = (String, u64, Option<String>, Option<String>);

/// (R3.9) The server's `hud_layouts`: (user, kind, key) -> (body, updatedAt).
type HudRows = HashMap<(String, String, String), (Value, i64)>;

impl Server {
    fn uuid(&self) -> String {
        let n = self.seq.fetch_add(1, Ordering::SeqCst) + 1;
        format!("00000000-0000-4000-8000-{n:012x}")
    }

    fn user_of(token: &str) -> Option<String> {
        let mut parts = token.split(':');
        (parts.next() == Some("tok")).then(|| parts.next().unwrap_or("").to_owned())
    }

    fn rows_of(&self, user: &str) -> Vec<ServerHand> {
        self.hands
            .lock()
            .unwrap()
            .iter()
            .filter(|h| h.user == user)
            .cloned()
            .collect()
    }

    fn ingest_calls(&self) -> Vec<Call> {
        self.calls
            .lock()
            .unwrap()
            .iter()
            .filter(|c| c.path.ends_with("/ingest_hands"))
            .cloned()
            .collect()
    }

    fn handle(&self, method: &str, path: &str, token: &str, body: &[u8]) -> (u16, String) {
        self.requests.lock().unwrap().push(format!(
            "{method} {path}\n{}",
            String::from_utf8_lossy(body)
        ));
        let Some(user) = Self::user_of(token) else {
            return (401, r#"{"code":"PGRST301","message":"JWT invalid"}"#.into());
        };
        let body: Value = serde_json::from_slice(body).unwrap_or(Value::Null);
        let mut call = Call {
            path: path.split('?').next().unwrap_or("").to_owned(),
            token: token.to_owned(),
            keys: Vec::new(),
            after: None,
        };
        if call.path.starts_with("/rest/v1/rpc/aof_hands") && self.no_aof.load(Ordering::SeqCst) {
            self.calls.lock().unwrap().push(call);
            return (404, r#"{"code":"PGRST202"}"#.into());
        }
        let answer = match (method, call.path.as_str()) {
            ("POST", "/rest/v1/rpc/aof_hands_put") => {
                assert_eq!(body["p_origin"], "desktop");
                assert!(body.get("p_source").is_none());
                let rows = body["p_rows"].as_array().cloned().unwrap_or_default();
                let mut out = Vec::new();
                let (mut ins, mut dup, mut rej) = (0, 0, 0);
                for row in &rows {
                    let key = row["hand_key"].as_str().unwrap_or("").to_owned();
                    call.keys.push(key.clone());
                    assert_eq!(row["phf"]["meta"]["rawText"], "", "no raw text is sent");
                    let Some(aof) = server_aof_key(&key) else {
                        rej += 1;
                        out.push(
                            json!({"handKey": key, "status": "rejected", "reason": "not-aof"}),
                        );
                        continue;
                    };
                    let mut stored = self.aof.lock().unwrap();
                    if stored.iter().any(|h| h.user == user && h.key == aof) {
                        dup += 1;
                        out.push(json!({"handKey": key, "status": "duplicate"}));
                    } else {
                        ins += 1;
                        let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst));
                        stored.push(ServerHand {
                            id: String::new(),
                            seq,
                            user: user.clone(),
                            key: aof,
                            phf: if row["standard_text"].is_string() {
                                Value::Null
                            } else {
                                row["phf"].clone()
                            },
                            text: row["standard_text"].as_str().map(str::to_owned),
                            origin: "desktop",
                        });
                        out.push(json!({"handKey": key, "status": "inserted"}));
                    }
                }
                (
                    200,
                    json!({"received": rows.len(), "inserted": ins, "duplicates": dup,
                           "rejected": rej, "rows": out})
                    .to_string(),
                )
            }
            ("POST", "/rest/v1/rpc/aof_hands_since") => {
                let after = body["p_after_seq"].as_u64();
                call.after = after.map(|a| a.to_string());
                let limit = usize::try_from(body["p_limit"].as_u64().unwrap()).unwrap();
                let mut rows: Vec<ServerHand> = self
                    .aof
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|h| h.user == user && after.is_none_or(|a| h.seq > a))
                    .cloned()
                    .collect();
                rows.sort_by_key(|h| h.seq);
                let page: Vec<Value> = rows
                    .into_iter()
                    .take(limit)
                    .map(|h| {
                        json!({"seq": h.seq, "created_at": "2026-12-07T10:00:00+00:00",
                               "hand_key": h.key})
                    })
                    .collect();
                (200, Value::Array(page).to_string())
            }
            ("POST", "/rest/v1/rpc/aof_hands_get") => {
                let keys: Vec<String> = body["p_keys"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(|k| server_aof_key(k.as_str().unwrap()))
                    .collect();
                assert!(keys.len() <= 200);
                call.keys.clone_from(&keys);
                let rows: Vec<Value> = self
                    .aof
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|h| h.user == user && keys.contains(&h.key))
                    .map(|h| {
                        json!({
                            "seq": h.seq,
                            "created_at": "2026-12-07T10:00:00.123456+00:00",
                            "hand_key": h.key,
                            "phf": h.phf,
                            "standard_text": h.text,
                            "source_text": null,
                            "site": "ggpoker",
                            "parser_version": null,
                            "source_filename": null,
                        })
                    })
                    .collect();
                (200, Value::Array(rows).to_string())
            }
            ("POST", "/rest/v1/rpc/register_hand_source") => {
                let key = (
                    user.clone(),
                    body["p_device_id"].as_str().unwrap_or("").to_owned(),
                    body["p_local_id"].as_str().unwrap_or("").to_owned(),
                );
                assert!(
                    !body["p_label"].as_str().unwrap_or("").contains(['/', '\\']),
                    "no path in a label"
                );
                let id = self
                    .sources
                    .lock()
                    .unwrap()
                    .entry(key)
                    .or_insert_with(|| self.uuid())
                    .clone();
                (200, format!("\"{id}\""))
            }
            ("POST", "/rest/v1/rpc/ingest_hands") => {
                let rows = body["p_rows"].as_array().cloned().unwrap_or_default();
                call.keys = rows
                    .iter()
                    .map(|r| r["hand_key"].as_str().unwrap_or("").to_owned())
                    .collect();
                let source = body["p_source"].as_str().unwrap_or("");
                let owned = self
                    .sources
                    .lock()
                    .unwrap()
                    .iter()
                    .any(|((u, _, _), id)| *u == user && id == source);
                let act = self.script.lock().unwrap().pop_front();
                match act {
                    Some(Act::Answer(status, body)) => (status, body),
                    _ if !owned => (409, r#"{"code":"23503","message":"No hand source"}"#.into()),
                    act => {
                        let report = self.ingest(&user, &rows);
                        match act {
                            Some(Act::StoreThenFail(status)) => (status, "{}".into()),
                            _ => (200, report.to_string()),
                        }
                    }
                }
            }
            ("POST", "/rest/v1/rpc/hands_since") => {
                let after = body["p_after_created"].as_str().map(|c| {
                    (
                        c.parse::<u64>().unwrap(),
                        body["p_after_id"].as_str().unwrap().to_owned(),
                    )
                });
                call.after = body["p_after_created"].as_str().map(str::to_owned);
                let limit = usize::try_from(body["p_limit"].as_u64().unwrap()).unwrap();
                let mut rows = self.rows_of(&user);
                rows.sort_by(|a, b| (a.seq, &a.id).cmp(&(b.seq, &b.id)));
                let page: Vec<Value> = rows
                    .into_iter()
                    .filter(|h| {
                        after
                            .as_ref()
                            .is_none_or(|(seq, id)| (h.seq, &h.id) > (*seq, id))
                    })
                    .take(limit)
                    .map(|h| {
                        json!({"id": h.id, "created_at": h.seq.to_string(),
                               "hand_key": h.key, "origin": h.origin})
                    })
                    .collect();
                (200, Value::Array(page).to_string())
            }
            ("POST", "/rest/v1/rpc/delete_hands_by_key") => {
                let keys: Vec<String> = body["p_keys"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|k| k.as_str().unwrap().to_owned())
                    .collect();
                assert!(keys.len() <= 200);
                call.keys.clone_from(&keys);
                let mut hands = self.hands.lock().unwrap();
                let gone: Vec<String> = hands
                    .iter()
                    .filter(|h| h.user == user && keys.contains(&h.key))
                    .map(|h| h.key.clone())
                    .collect();
                hands.retain(|h| !(h.user == user && keys.contains(&h.key)));
                drop(hands);
                for key in &gone {
                    self.tombstone(&user, Some(key.clone()), None);
                }
                (
                    200,
                    json!({"deleted": gone.len(), "keys": gone}).to_string(),
                )
            }
            ("POST", "/rest/v1/rpc/delete_all_hands") => {
                assert_eq!(body["p_confirm"], "DELETE");
                let mut hands = self.hands.lock().unwrap();
                let before = hands.len();
                hands.retain(|h| h.user != user);
                let deleted = before - hands.len();
                drop(hands);
                let at = self.wipe_before.lock().unwrap().clone();
                self.tombstone(&user, None, Some(at.clone()));
                (
                    200,
                    json!({"deleted": deleted, "remaining": 0, "done": true, "before": at})
                        .to_string(),
                )
            }
            ("POST", "/rest/v1/rpc/hand_tombstones_since") => {
                let after = body["p_after_seq"].as_u64();
                call.after = body["p_after_at"].as_str().map(str::to_owned);
                let limit = usize::try_from(body["p_limit"].as_u64().unwrap()).unwrap();
                let page: Vec<Value> = self
                    .tombstones
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|(u, seq, _, _)| *u == user && after.is_none_or(|a| *seq > a))
                    .take(limit)
                    .map(|(_, seq, key, all)| {
                        json!({"seq": seq, "deleted_at": seq.to_string(), "hand_key": key,
                               "hand_id": null, "all_before": all})
                    })
                    .collect();
                (200, Value::Array(page).to_string())
            }
            ("POST", "/rest/v1/rpc/put_hand_annotations") => {
                // As `put_hand_annotations`: validated whole, the cap
                // counted first, then last writer wins row by row.
                let rows = body["p_rows"].as_array().cloned().unwrap_or_default();
                let refuse = self.mark_refuse.lock().unwrap().clone();
                if rows
                    .iter()
                    .any(|r| refuse.iter().any(|k| r["handKey"] == k.as_str()))
                {
                    let answer = r#"{"code":"22023","message":"A handKey is 1-200 characters."}"#;
                    self.calls.lock().unwrap().push(call);
                    return (400, answer.into());
                }
                let mut marks = self.marks.lock().unwrap();
                let slot_of = |row: &Value| {
                    (
                        row["kind"].as_str().unwrap_or("").to_owned(),
                        row["handKey"].as_str().unwrap_or("").to_owned(),
                        row["tag"].as_str().map(str::to_owned),
                    )
                };
                let find =
                    |marks: &[ServerMark], (kind, key, tag): &(String, String, Option<String>)| {
                        marks.iter().position(|m| {
                            m.user == user && &m.kind == kind && &m.key == key && &m.tag == tag
                        })
                    };
                if let Some(cap) = *self.mark_cap.lock().unwrap() {
                    let held = marks.iter().filter(|m| m.user == user).count();
                    let new = rows
                        .iter()
                        .filter(|r| find(&marks, &slot_of(r)).is_none())
                        .count();
                    if held + new > cap {
                        self.calls.lock().unwrap().push(call);
                        return (
                            503,
                            r#"{"code":"53400","message":"Too many tagged hands."}"#.into(),
                        );
                    }
                }
                let out: Vec<Value> = rows
                    .iter()
                    .map(|row| {
                        let slot = slot_of(row);
                        call.keys.push(format!("{}/{}/{}", slot.0, slot.1, slot.2.clone().unwrap_or_default()));
                        let at = row["updatedAt"].as_i64().unwrap();
                        let deleted = row["deleted"].as_bool().unwrap_or(false);
                        let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst));
                        let mark = ServerMark {
                            user: user.clone(),
                            kind: slot.0.clone(),
                            key: slot.1.clone(),
                            tag: slot.2.clone(),
                            note: if deleted { None } else { row["note"].as_str().map(str::to_owned) },
                            deleted,
                            updated_at: at,
                            seq,
                        };
                        let applied = match find(&marks, &slot) {
                            Some(i) if marks[i].updated_at >= at => false,
                            Some(i) => {
                                marks[i] = mark;
                                true
                            }
                            None => {
                                marks.push(mark);
                                true
                            }
                        };
                        json!({"kind": slot.0, "handKey": slot.1, "tag": slot.2, "applied": applied})
                    })
                    .collect();
                (200, Value::Array(out).to_string())
            }
            ("POST", "/rest/v1/rpc/hand_annotations_since") => {
                let after = body["p_after_seq"].as_u64();
                let limit = usize::try_from(body["p_limit"].as_u64().unwrap_or(1000)).unwrap();
                let mut rows: Vec<ServerMark> = self
                    .marks
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|m| m.user == user && after.is_none_or(|a| m.seq > a))
                    .cloned()
                    .collect();
                rows.sort_by_key(|m| m.seq);
                let page: Vec<Value> = rows
                    .into_iter()
                    .take(limit)
                    .map(|m| {
                        json!({"kind": m.kind, "seq": m.seq, "synced_at": format!("t{}", m.seq),
                               "hand_key": m.key, "tag": m.tag, "note": m.note,
                               "deleted": m.deleted, "updated_at": m.updated_at})
                    })
                    .collect();
                (200, Value::Array(page).to_string())
            }
            ("POST", "/rest/v1/rpc/put_aof_fortune") => {
                // As `put_aof_fortune`: by id, last writer wins.
                let rows = body["p_rows"].as_array().cloned().unwrap_or_default();
                let mut fortune = self.fortune.lock().unwrap();
                let mut out = Vec::new();
                for row in rows {
                    let id = row["id"].as_str().unwrap().to_owned();
                    call.keys.push(id.clone());
                    let at = row["updatedAt"].as_i64().unwrap();
                    let stored = fortune
                        .iter()
                        .position(|(u, _, r)| *u == user && r["id"] == id.as_str());
                    if let Some(i) = stored
                        && fortune[i].2["updatedAt"].as_i64().unwrap() >= at
                    {
                        let deleted = fortune[i].2["deleted"].as_bool().unwrap();
                        out.push(json!({"id": id, "applied": false, "deleted": deleted}));
                        continue;
                    }
                    let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst) + 1);
                    let deleted = row["deleted"].as_bool().unwrap_or(false);
                    match stored {
                        Some(i) => fortune[i] = (user.clone(), seq, row),
                        None => fortune.push((user.clone(), seq, row)),
                    }
                    out.push(json!({"id": id, "applied": true, "deleted": deleted}));
                }
                (200, Value::Array(out).to_string())
            }
            ("POST", "/rest/v1/rpc/aof_fortune_since") => {
                let after = body["p_after_seq"].as_u64();
                let mut rows: Vec<(u64, Value)> = self
                    .fortune
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|(u, seq, _)| *u == user && after.is_none_or(|a| *seq > a))
                    .map(|(_, seq, row)| (*seq, row.clone()))
                    .collect();
                rows.sort_by_key(|(seq, _)| *seq);
                let page: Vec<Value> = rows
                    .into_iter()
                    .map(|(seq, r)| {
                        json!({"id": r["id"], "won_at": r["wonAt"], "amount": r["amount"],
                               "currency": r["currency"], "stake": r["stake"], "note": r["note"],
                               "created_at": r["createdAt"], "deleted": r["deleted"],
                               "updated_at": r["updatedAt"], "synced_at": format!("t{seq}"),
                               "seq": seq})
                    })
                    .collect();
                (200, Value::Array(page).to_string())
            }
            ("POST", "/rest/v1/rpc/put_saved_filters") => {
                // As `put_saved_filters`: by id, last writer wins; of two
                // live filters of one screen and name the newer stays.
                let rows = body["p_rows"].as_array().cloned().unwrap_or_default();
                let mut filters = self.filters.lock().unwrap();
                let mut out = Vec::new();
                for row in rows {
                    let id = row["id"].as_str().unwrap().to_owned();
                    call.keys.push(id.clone());
                    let at = row["updatedAt"].as_i64().unwrap();
                    let screen = row["screen"].as_str().unwrap().to_owned();
                    let name = row["name"].as_str().unwrap().to_owned();
                    let mut deleted = row["deleted"].as_bool().unwrap_or(false);
                    let stored = filters.iter().position(|f| f.user == user && f.id == id);
                    if stored.is_some_and(|i| filters[i].updated_at >= at) {
                        let deleted = filters[stored.unwrap()].deleted;
                        out.push(json!({"id": id, "applied": false, "deleted": deleted}));
                        continue;
                    }
                    if !deleted
                        && let Some(other) = filters.iter().position(|f| {
                            f.user == user
                                && f.screen == screen
                                && f.name == name
                                && !f.deleted
                                && f.id != id
                        })
                    {
                        if filters[other].updated_at < at {
                            let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst));
                            let f = &mut filters[other];
                            (f.deleted, f.filter, f.updated_at, f.seq) =
                                (true, Value::Null, at, seq);
                        } else {
                            deleted = true;
                        }
                    }
                    let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst));
                    let filter = ServerFilter {
                        user: user.clone(),
                        id: id.clone(),
                        screen,
                        name,
                        filter: if deleted {
                            Value::Null
                        } else {
                            row["filter"].clone()
                        },
                        deleted,
                        updated_at: at,
                        seq,
                    };
                    match stored {
                        Some(i) => filters[i] = filter,
                        None => filters.push(filter),
                    }
                    out.push(json!({"id": id, "applied": true, "deleted": deleted}));
                }
                (200, Value::Array(out).to_string())
            }
            ("POST", "/rest/v1/rpc/saved_filters_since") => {
                let after = body["p_after_seq"].as_u64();
                let mut rows: Vec<ServerFilter> = self
                    .filters
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|f| f.user == user && after.is_none_or(|a| f.seq > a))
                    .cloned()
                    .collect();
                rows.sort_by_key(|f| f.seq);
                let page: Vec<Value> = rows
                    .into_iter()
                    .map(|f| {
                        json!({"id": f.id, "screen": f.screen, "name": f.name, "filter": f.filter,
                               "deleted": f.deleted, "updated_at": f.updated_at,
                               "synced_at": format!("t{}", f.seq), "seq": f.seq})
                    })
                    .collect();
                (200, Value::Array(page).to_string())
            }
            ("POST", "/rest/v1/rpc/put_hud_layouts") => {
                // Last writer wins, as `put_hud_layouts` does.
                let rows = body["p_rows"].as_array().cloned().unwrap_or_default();
                let mut hud = self.hud.lock().unwrap();
                let out: Vec<Value> = rows
                    .iter()
                    .map(|row| {
                        let kind = row["kind"].as_str().unwrap().to_owned();
                        let key = row["key"].as_str().unwrap().to_owned();
                        call.keys.push(format!("{kind}/{key}"));
                        let at = row["updatedAt"].as_i64().unwrap();
                        let slot = (user.clone(), kind.clone(), key.clone());
                        let applied = hud.get(&slot).is_none_or(|(_, old)| *old < at);
                        if applied {
                            hud.insert(slot, (row["body"].clone(), at));
                        }
                        json!({"kind": kind, "key": key, "applied": applied})
                    })
                    .collect();
                (200, Value::Array(out).to_string())
            }
            ("GET", "/rest/v1/hud_layouts") => {
                let mut rows: Vec<(String, String, Value, i64)> = self
                    .hud
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|((u, _, _), _)| *u == user)
                    .map(|((_, kind, key), (body, at))| {
                        (kind.clone(), key.clone(), body.clone(), *at)
                    })
                    .collect();
                rows.sort_by(|a, b| (&a.0, &a.1).cmp(&(&b.0, &b.1)));
                let rows: Vec<Value> = rows
                    .into_iter()
                    .map(|(kind, key, body, at)| {
                        json!({"kind": kind, "key": key, "body": body, "updated_at": at})
                    })
                    .collect();
                (200, Value::Array(rows).to_string())
            }
            ("GET", "/rest/v1/hands") => {
                let query = path.split('?').nth(1).unwrap_or("");
                let url = Url::parse(&format!("http://x/?{query}")).unwrap();
                let ids = url
                    .query_pairs()
                    .find(|(k, _)| k == "id")
                    .map(|(_, v)| v.to_string())
                    .unwrap_or_default();
                let ids: Vec<String> = ids
                    .trim_start_matches("in.(")
                    .trim_end_matches(')')
                    .split(',')
                    .map(str::to_owned)
                    .collect();
                call.keys = ids.clone();
                let rows: Vec<Value> = self
                    .rows_of(&user)
                    .into_iter()
                    .filter(|h| ids.contains(&h.id))
                    .map(|h| {
                        json!({
                            "hand_key": h.key,
                            "phf": h.phf,
                            "standard_text": h.text,
                            "site": h.key.split(':').next().unwrap_or(""),
                            "parser_version": null,
                            "source_filename": null,
                            "source_text": null,
                            "created_at": "2026-11-13T10:00:00.123456+00:00",
                        })
                    })
                    .collect();
                (200, Value::Array(rows).to_string())
            }
            _ => (404, r#"{"code":"PGRST202"}"#.into()),
        };
        self.calls.lock().unwrap().push(call);
        answer
    }

    /// (S1) A tag or note written on the web (`mark_hands`, `set_hand_note`).
    fn web_mark(&self, mark: ServerMark) {
        let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst));
        let mut marks = self.marks.lock().unwrap();
        marks.retain(|m| {
            !(m.user == mark.user && m.kind == mark.kind && m.key == mark.key && m.tag == mark.tag)
        });
        marks.push(ServerMark { seq, ..mark });
    }

    /// (S1) A tag put on (`on`) or taken off on the web.
    fn web_tag(&self, user: &str, key: &str, tag: &str, on: bool, at: i64) {
        self.web_mark(ServerMark {
            user: user.into(),
            kind: "tag".into(),
            key: key.into(),
            tag: Some(tag.into()),
            note: None,
            deleted: !on,
            updated_at: at,
            seq: 0,
        });
    }

    /// (S1) A note written on the web.
    fn web_note(&self, user: &str, key: &str, note: &str, at: i64) {
        self.web_mark(ServerMark {
            user: user.into(),
            kind: "note".into(),
            key: key.into(),
            tag: None,
            note: Some(note.into()),
            deleted: false,
            updated_at: at,
            seq: 0,
        });
    }

    /// (S1) The account's live tags of `key`.
    fn tags_of(&self, user: &str, key: &str) -> Vec<String> {
        let mut tags: Vec<String> = self
            .marks
            .lock()
            .unwrap()
            .iter()
            .filter(|m| m.user == user && m.kind == "tag" && m.key == key && !m.deleted)
            .filter_map(|m| m.tag.clone())
            .collect();
        tags.sort();
        tags
    }

    /// (Hand deletion) Record a deletion, as `hand_tombstones` does.
    fn tombstone(&self, user: &str, key: Option<String>, all_before: Option<String>) {
        let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst));
        self.tombstones
            .lock()
            .unwrap()
            .push((user.to_owned(), seq, key, all_before));
    }

    fn ingest(&self, user: &str, rows: &[Value]) -> Value {
        let mut out = Vec::new();
        let (mut ins, mut dup, mut rej) = (0, 0, 0);
        for row in rows {
            let key = row["hand_key"].as_str().unwrap_or("").to_owned();
            assert_eq!(row["phf"]["meta"]["rawText"], "", "no raw text is sent");
            if let Some(reason) = self.refuse.lock().unwrap().get(&key) {
                rej += 1;
                out.push(json!({"handKey": key, "status": "rejected", "reason": reason}));
                continue;
            }
            let mut hands = self.hands.lock().unwrap();
            if hands.iter().any(|h| h.user == user && h.key == key) {
                dup += 1;
                out.push(json!({"handKey": key, "status": "duplicate"}));
            } else {
                ins += 1;
                let seq = u64::from(self.seq.fetch_add(1, Ordering::SeqCst));
                hands.push(ServerHand {
                    id: format!("10000000-0000-4000-8000-{seq:012x}"),
                    seq,
                    user: user.to_owned(),
                    key: key.clone(),
                    // The server keeps a sent text and drops the PHF.
                    phf: if row["standard_text"].is_string() {
                        Value::Null
                    } else {
                        row["phf"].clone()
                    },
                    text: row["standard_text"].as_str().map(str::to_owned),
                    origin: "desktop",
                });
                out.push(json!({"handKey": key, "status": "inserted"}));
            }
        }
        json!({"received": rows.len(), "inserted": ins, "duplicates": dup, "rejected": rej, "rows": out})
    }
}

/// Serve `server` on a loopback port, one request per connection.
async fn serve(server: Arc<Server>) -> Url {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let server = Arc::clone(&server);
            tokio::spawn(async move {
                if server.down.load(Ordering::SeqCst) {
                    return; // dropped: the client sees a closed connection
                }
                let mut request = Vec::new();
                let mut buffer = vec![0u8; 64 * 1024];
                let (head, body) = loop {
                    let Ok(n) = socket.read(&mut buffer).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    request.extend_from_slice(&buffer[..n]);
                    let Some(end) = request.windows(4).position(|w| w == b"\r\n\r\n") else {
                        continue;
                    };
                    let head = String::from_utf8_lossy(&request[..end]).to_string();
                    let length = head
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse::<usize>().unwrap())
                        })
                        .unwrap_or(0);
                    if request.len() >= end + 4 + length {
                        break (head, request[end + 4..end + 4 + length].to_vec());
                    }
                };
                let mut words = head.split_whitespace();
                let method = words.next().unwrap_or("").to_owned();
                let path = words.next().unwrap_or("").to_owned();
                let token = head
                    .lines()
                    .find_map(|l| l.strip_prefix("authorization: Bearer "))
                    .unwrap_or("")
                    .to_owned();
                let (status, body) = server.handle(&method, &path, &token, &body);
                let response = format!(
                    "HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });
    url
}

// ----------------------------------------------------------- the account --

#[derive(Default)]
struct FakeAccount {
    user: Mutex<Option<SyncUser>>,
    refreshes: AtomicUsize,
}

impl FakeAccount {
    fn signed_in(id: &str) -> Arc<Self> {
        let account = Arc::new(Self::default());
        account.sign_in(id);
        account
    }

    fn sign_in(&self, id: &str) {
        *self.user.lock().unwrap() = Some(SyncUser {
            user_id: id.to_owned(),
            email: format!("{id}@example.test"),
        });
    }

    fn sign_out(&self) {
        *self.user.lock().unwrap() = None;
    }
}

impl SyncAccount for FakeAccount {
    fn user(&self) -> Option<SyncUser> {
        self.user.lock().unwrap().clone()
    }

    async fn access_token_for(&self, user_id: &str) -> Option<Secret> {
        let current = self.user.lock().unwrap().clone()?;
        (current.user_id == user_id).then(|| {
            Secret::new(format!(
                "tok:{user_id}:{}",
                self.refreshes.load(Ordering::SeqCst)
            ))
        })
    }

    async fn refresh(&self) -> Result<(), ApiError> {
        self.refreshes.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

/// A hand the server keeps as its standard text (20271114090000) is pulled
/// as that text, parsed and restored: the same hand as the one sent.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_pull_reads_a_text_only_hand_back() {
    let mut files: Vec<PathBuf> = std::fs::read_dir(repo().join("fixtures/samples/weplay"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.is_file())
        .collect();
    files.sort();
    let source_dir = scratch("pull-text-source");
    let source = Store::open(source_dir.join("rail.db")).unwrap();
    import(&source, &files[..2]);
    let now = rail_store::time::now_ms() + 1;
    let remote = source.reader().outbox_next(now, now, 1000).unwrap();
    assert!(!remote.is_empty());
    let server = Arc::new(Server::default());
    let mut sent = Vec::new();
    for entry in &remote {
        let mut phf: Value = serde_json::from_str(&entry.phf).unwrap();
        phf["meta"]["rawText"] = Value::from("");
        let text = crate::stored_text::verified_standard_text(&phf).expect("WePlay reads back");
        let seq = u64::from(server.seq.fetch_add(1, Ordering::SeqCst));
        server.hands.lock().unwrap().push(ServerHand {
            id: format!("30000000-0000-4000-8000-{seq:012x}"),
            seq,
            user: "a".into(),
            key: entry.hand_key.clone(),
            phf: Value::Null,
            text: Some(text),
            origin: "upload",
        });
        sent.push((entry.hand_key.clone(), phf));
    }
    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("pull-text");
    let store = Store::open(dir.join("rail.db")).unwrap();
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig
        .until("pulled", |s| {
            s.phase == SyncPhase::UpToDate && s.outbox == 0 && s.pulled > 0
        })
        .await;
    assert_eq!(status.pulled, u64::try_from(sent.len()).unwrap());
    assert_eq!(status.pull_skipped, 0);
    for (key, phf) in &sent {
        let stored = rig.store().reader().hand_phf(key).unwrap().expect("pulled");
        let stored: Value = serde_json::from_str(&stored).unwrap();
        let mut sent_phf = phf.clone();
        // The source text is not synced; the store's copy has none either.
        sent_phf["meta"]["originalFilename"] = stored["meta"]["originalFilename"].clone();
        sent_phf["meta"]["parserVersion"] = stored["meta"]["parserVersion"].clone();
        assert_eq!(
            crate::stored_text::phf_diffs(&sent_phf, &stored),
            Vec::<String>::new(),
            "{key}"
        );
        assert_eq!(stored["meta"]["siteId"], "weplay");
    }
    rig.stop().await;
}

// -------------------------------------------------------------- harness --

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The PokerStars samples, sorted.
fn stars_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(repo().join("fixtures/samples/pokerstars"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "txt"))
        .collect();
    files.sort();
    files
}

fn scratch(name: &str) -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!(
        "rail-sync-worker-{name}-{}-{}",
        std::process::id(),
        N.fetch_add(1, Ordering::SeqCst)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn import(store: &Store, files: &[PathBuf]) {
    for file in files {
        import_file(
            store,
            file,
            &ImportOptions {
                parsed_at: Some("2026-10-13T00:00:00.000Z".into()),
                source_id: None,
            },
        )
        .unwrap();
    }
}

fn config() -> SyncConfig {
    SyncConfig {
        batch_hands: 25,
        idle_poll: Duration::from_millis(200),
        pull_every: Duration::from_secs(3600),
        hud_pull_every: Duration::from_secs(3600),
        backoff_first: Duration::from_millis(40),
        backoff_max: Duration::from_millis(400),
        rate_limit_first: Duration::from_millis(80),
        device_name: Some("Test Mac".into()),
        ..SyncConfig::default()
    }
}

struct Rig {
    server: Arc<Server>,
    store: Option<Store>,
    worker: SyncWorker,
    task: Option<tokio::task::JoinHandle<()>>,
    changes: Arc<AtomicUsize>,
    dir: PathBuf,
}

impl Rig {
    async fn new<A: SyncAccount>(
        name: &str,
        account: A,
        files: &[PathBuf],
        config: SyncConfig,
    ) -> Self {
        let server = Arc::new(Server::default());
        let url = serve(Arc::clone(&server)).await;
        let dir = scratch(name);
        let store = Store::open(dir.join("rail.db")).unwrap();
        import(&store, files);
        Self::start(server, &url, store, dir, account, config)
    }

    fn start<A: SyncAccount>(
        server: Arc<Server>,
        url: &Url,
        store: Store,
        dir: PathBuf,
        account: A,
        config: SyncConfig,
    ) -> Self {
        let auth = AuthConfig::new(url.as_str(), "anon-key", "http://localhost:3000").unwrap();
        let client = IngestClient::new(&auth).unwrap();
        let access = StoreAccess::open(store.path(), store.writer().unwrap()).unwrap();
        let changes = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&changes);
        let (worker, task) = SyncWorker::new(
            config,
            account,
            client,
            access,
            Box::new(move || {
                counter.fetch_add(1, Ordering::SeqCst);
            }),
        );
        let task = Some(tokio::spawn(task.run()));
        Self {
            server,
            store: Some(store),
            worker,
            task,
            changes,
            dir,
        }
    }

    async fn until(&self, what: &str, mut done: impl FnMut(&SyncStatus) -> bool) -> SyncStatus {
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        loop {
            let status = self.worker.status();
            if done(&status) {
                return status;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "timed out waiting for {what}: {status:?}"
            );
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    async fn drained(&self) -> SyncStatus {
        self.until("an empty outbox", |s| {
            s.phase == SyncPhase::UpToDate && s.outbox == 0
        })
        .await
    }

    fn store(&self) -> &Store {
        self.store.as_ref().unwrap()
    }

    fn hands(&self) -> u64 {
        self.store().status().unwrap().hands
    }

    async fn stop(mut self) -> (Store, PathBuf, Arc<Server>) {
        self.worker.stop();
        if let Some(task) = self.task.take() {
            task.await.unwrap();
        }
        (
            self.store.take().unwrap(),
            self.dir.clone(),
            Arc::clone(&self.server),
        )
    }
}

impl Drop for Rig {
    /// A failed assertion must not hang the test: the store waits for the
    /// worker's writer handle when it closes.
    fn drop(&mut self) {
        self.worker.stop();
    }
}

fn keys_of(calls: &[Call]) -> Vec<String> {
    calls.iter().flat_map(|c| c.keys.clone()).collect()
}

// ---------------------------------------------------------------- tests --

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_outbox_drains_in_batches_under_one_registered_source() {
    let files = stars_files();
    let rig = Rig::new("drain", FakeAccount::signed_in("a"), &files, config()).await;
    let hands = rig.hands();
    assert!(hands > 25, "{hands}");
    let status = rig.drained().await;
    assert_eq!(status.rejected, []);
    assert!(status.last_sync_at.is_some());
    assert!(status.hands_per_second.is_some());

    let calls = rig.server.ingest_calls();
    assert!(calls.iter().all(|c| c.keys.len() <= 25));
    assert_eq!(calls.len(), usize::try_from(hands.div_ceil(25)).unwrap());
    let sent = keys_of(&calls);
    assert_eq!(
        sent.len(),
        usize::try_from(hands).unwrap(),
        "each hand once"
    );
    assert_eq!(rig.server.rows_of("a").len(), sent.len());
    assert!(calls.iter().all(|c| c.token == "tok:a:0"));
    let registered: Vec<_> = rig.server.sources.lock().unwrap().keys().cloned().collect();
    assert_eq!(registered.len(), 1, "one source, registered once");
    assert_eq!(registered[0].2, "unfiled");
    let device = rig.store().reader().kv("sync.device").unwrap().unwrap();
    assert_eq!(registered[0].1, device);
    assert!(SourceId::parse(&device).is_some());
    let owner: SyncUser =
        serde_json::from_str(&rig.store().reader().kv(OWNER_KEY).unwrap().unwrap()).unwrap();
    assert_eq!(owner.user_id, "a", "the first account owns the store");
    assert!(rig.changes.load(Ordering::SeqCst) > 0);
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn hands_played_last_go_first() {
    let files = stars_files();
    let rig = Rig::new("live", FakeAccount::signed_in("a"), &files[..12], config()).await;
    rig.drained().await;
    let first = &rig.server.ingest_calls()[0];
    let played: Vec<String> = first
        .keys
        .iter()
        .map(|key| {
            let phf: Value =
                serde_json::from_str(&rig.store().reader().hand_phf(key).unwrap().unwrap())
                    .unwrap();
            phf["playedAt"].as_str().unwrap_or("").to_owned()
        })
        .collect();
    let mut sorted = played.clone();
    sorted.sort_by(|a, b| b.cmp(a));
    assert_eq!(played, sorted, "newest played first");
    let newest = rig
        .server
        .rows_of("a")
        .iter()
        .map(|h| h.phf["playedAt"].as_str().unwrap_or("").to_owned())
        .max()
        .unwrap();
    assert_eq!(played[0], newest, "the hand played last went first");
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unreachable_server_backs_off_and_resumes() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    server.down.store(true, Ordering::SeqCst);
    let dir = scratch("offline");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..6]);
    let hands = store.status().unwrap().hands;
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig
        .until("offline", |s| matches!(s.phase, SyncPhase::Offline { .. }))
        .await;
    assert!(status.outbox > 0);
    server.down.store(false, Ordering::SeqCst);
    let status = rig.drained().await;
    assert_eq!(status.retrying, 0);
    assert_eq!(
        server.rows_of("a").len(),
        usize::try_from(hands).unwrap(),
        "every hand, once"
    );
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_failed_batch_waits_its_turn_and_a_lost_answer_costs_one_resend() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    server
        .script
        .lock()
        .unwrap()
        .extend([Act::Answer(503, "{}".into()), Act::StoreThenFail(502)]);
    let dir = scratch("lost");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..6]);
    let hands = usize::try_from(store.status().unwrap().hands).unwrap();
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    rig.drained().await;
    let calls = server.ingest_calls();
    // The 503 batch was retried, the batch whose answer was lost was sent
    // again and came back duplicate: the server has each hand once.
    assert_eq!(server.rows_of("a").len(), hands);
    let sent = keys_of(&calls);
    assert!(
        sent.len() > hands,
        "resends happened: {} of {hands}",
        sent.len()
    );
    let mut unique = sent.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(unique.len(), hands);
    let synced: u64 = rig.store().status().unwrap().outbox;
    assert_eq!(synced, 0);
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_spent_budget_waits_then_probes_with_one_hand() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    server.script.lock().unwrap().push_back(Act::Answer(
        500,
        r#"{"code":"53400","message":"Write rate limit exceeded for bucket \"desktop_ingest:a\" (150000 per 00:10:00). Try again later."}"#.into(),
    ));
    let dir = scratch("rate");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..6]);
    let hands = usize::try_from(store.status().unwrap().hands).unwrap();
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    rig.until("rate limited", |s| {
        matches!(s.phase, SyncPhase::RateLimited { .. })
    })
    .await;
    rig.drained().await;
    let calls = server.ingest_calls();
    let sizes: Vec<usize> = calls.iter().map(|c| c.keys.len()).collect();
    assert_eq!(sizes[0], 25.min(hands), "the refused batch");
    assert_eq!(sizes[1], 1, "then one hand as a probe");
    assert!(sizes[2] > 1, "then full batches: {sizes:?}");
    assert_eq!(server.rows_of("a").len(), hands);
    // No attempt was counted against the hands.
    assert_eq!(rig.worker.status().retrying, 0);
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_401_refreshes_once_and_sends_with_the_new_token() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    server.script.lock().unwrap().push_back(Act::Answer(
        401,
        r#"{"code":"PGRST301","message":"JWT expired"}"#.into(),
    ));
    let dir = scratch("401");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..2]);
    let account = FakeAccount::signed_in("a");
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        Arc::clone(&account),
        config(),
    );
    rig.drained().await;
    assert_eq!(account.refreshes.load(Ordering::SeqCst), 1);
    let tokens: Vec<String> = server
        .ingest_calls()
        .iter()
        .map(|c| c.token.clone())
        .collect();
    assert_eq!(tokens[0], "tok:a:0");
    assert!(tokens[1..].iter().all(|t| t == "tok:a:1"), "{tokens:?}");
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn refused_hands_are_kept_with_their_reason_and_not_resent() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("refused");
    let store = Store::open(dir.join("rail.db")).unwrap();
    // Hold'em only: refused Omaha hands are not shown (03 is PLO).
    let holdem: Vec<PathBuf> = files[..5]
        .iter()
        .filter(|file| !file.to_string_lossy().contains("plo"))
        .cloned()
        .collect();
    import(&store, &holdem);
    let hands = usize::try_from(store.status().unwrap().hands).unwrap();
    let now = rail_store::time::now_ms() + 1;
    let all: Vec<String> = store
        .reader()
        .outbox_next(now, now, 100)
        .unwrap()
        .into_iter()
        .map(|e| e.hand_key)
        .collect();
    server.refuse.lock().unwrap().extend([
        (all[0].clone(), "invalid".to_owned()),
        (all[1].clone(), "invalid".to_owned()),
        (all[2].clone(), "shape".to_owned()),
    ]);
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig.drained().await;
    assert_eq!(
        status.rejected,
        [
            RejectedCount {
                reason: "invalid".into(),
                count: 2
            },
            RejectedCount {
                reason: "shape".into(),
                count: 1
            }
        ]
    );
    assert_eq!(server.rows_of("a").len(), hands - 3);
    let sent = keys_of(&server.ingest_calls()).len();
    assert_eq!(sent, hands, "each hand sent once");

    // "Sync now" does not resend them...
    rig.worker.sync_now();
    tokio::time::sleep(Duration::from_millis(300)).await;
    rig.drained().await;
    assert_eq!(keys_of(&server.ingest_calls()).len(), hands);

    // ..."Try again" does, and now the server takes them.
    server.refuse.lock().unwrap().clear();
    rig.worker.retry_rejected();
    rig.until("the refused hands sent", |s| {
        s.rejected.is_empty() && s.outbox == 0 && s.phase == SyncPhase::UpToDate
    })
    .await;
    assert_eq!(server.rows_of("a").len(), hands);
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn another_account_gets_nothing_until_the_user_agrees() {
    let files = stars_files();
    let account = FakeAccount::signed_in("a");
    let rig = Rig::new("accounts", Arc::clone(&account), &files[..4], config()).await;
    rig.drained().await;
    let first = rig.server.rows_of("a").len();

    // Signed out: hands arrive, nothing is sent.
    account.sign_out();
    rig.worker.account_changed();
    rig.until("signed out", |s| s.phase == SyncPhase::SignedOut)
        .await;
    import(rig.store(), &files[4..8]);
    rig.worker.wake();
    let status = rig.until("counted", |s| s.outbox > 0).await;
    let waiting = status.outbox;
    tokio::time::sleep(Duration::from_millis(300)).await;
    let calls_before = rig.server.ingest_calls().len();

    // Another account: asked, nothing sent or pulled.
    account.sign_in("b");
    rig.worker.account_changed();
    let status = rig
        .until("the question", |s| {
            matches!(s.phase, SyncPhase::AccountMismatch { .. })
        })
        .await;
    let total = rig.hands();
    assert_eq!(
        status.phase,
        SyncPhase::AccountMismatch {
            owner_email: Some("a@example.test".into()),
            email: "b@example.test".into(),
            local_hands: total,
        }
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(rig.server.ingest_calls().len(), calls_before);
    assert!(
        rig.server
            .calls
            .lock()
            .unwrap()
            .iter()
            .all(|c| !c.token.starts_with("tok:b")),
        "nothing at all with B's token"
    );

    // "Keep apart": still nothing.
    rig.worker.answer_account("b", false);
    rig.until("declined", |s| {
        matches!(s.phase, SyncPhase::Declined { .. })
    })
    .await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(rig.server.ingest_calls().len(), calls_before);

    // Back to A: the waiting hands go to A.
    account.sign_in("a");
    rig.worker.account_changed();
    rig.drained().await;
    assert_eq!(
        rig.server.rows_of("a").len(),
        first + usize::try_from(waiting).unwrap()
    );
    assert!(rig.server.rows_of("b").is_empty());

    // B again, and this time upload: every local hand goes to B.
    account.sign_in("b");
    rig.worker.account_changed();
    rig.until("the question again", |s| {
        matches!(s.phase, SyncPhase::Declined { .. })
    })
    .await;
    rig.worker.answer_account("b", true);
    rig.drained().await;
    assert_eq!(
        rig.server.rows_of("b").len(),
        usize::try_from(total).unwrap()
    );
    assert_eq!(
        rig.server.rows_of("a").len(),
        first + usize::try_from(waiting).unwrap(),
        "A got nothing more"
    );
    let owner: SyncUser =
        serde_json::from_str(&rig.store().reader().kv(OWNER_KEY).unwrap().unwrap()).unwrap();
    assert_eq!(owner.user_id, "b");
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pause_holds_everything_and_survives_a_restart() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("pause");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..3]);
    // Paused while signed out (so nothing went yet), then restarted.
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        Arc::new(FakeAccount::default()),
        config(),
    );
    rig.until("signed out", |s| s.phase == SyncPhase::SignedOut)
        .await;
    rig.worker.set_paused(true).unwrap();
    let (store, dir, server) = rig.stop().await;
    let before = server.calls.lock().unwrap().len();

    // A new worker on the same store starts paused.
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig.until("paused", |s| s.phase == SyncPhase::Paused).await;
    assert!(status.paused && status.outbox > 0);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let ingested_while_paused = server
        .calls
        .lock()
        .unwrap()
        .iter()
        .skip(before)
        .filter(|c| c.path.ends_with("/ingest_hands"))
        .count();
    assert_eq!(ingested_while_paused, 0);
    rig.worker.set_paused(false).unwrap();
    rig.drained().await;
    rig.stop().await;
}

/// (R6.4) The server refuses a Free account's desktop rows with `PT402`
/// (HTTP 402, R6.2): sync holds with the feature, counts no attempt, sends
/// nothing more, keeps every hand queued - and goes on once the app's next
/// plan check allows it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_402_holds_sync_with_the_hands_queued_until_the_plan_allows_it() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    server.script.lock().unwrap().push_back(Act::Answer(
        402,
        r#"{"code":"PT402","message":"Syncing hands from the desktop app is a Pro feature. Upgrade to Pro to sync.","details":null,"hint":"desktop_sync"}"#.into(),
    ));
    let dir = scratch("plan402");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..3]);
    let hands = store.status().unwrap().hands;
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig
        .until("held by the plan", |s| {
            s.phase
                == SyncPhase::PlanRequired {
                    feature: "desktop_sync".into(),
                }
        })
        .await;
    assert_eq!(status.retrying, 0, "no attempt counted");
    // Several idle polls: nothing more is sent, every hand still waits.
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert_eq!(server.ingest_calls().len(), 1, "the refused call only");
    let status = rig.worker.status();
    assert_eq!(status.outbox, hands);
    assert!(matches!(status.phase, SyncPhase::PlanRequired { .. }));
    assert!(server.rows_of("a").is_empty());
    // The plan was checked again and allows sync.
    rig.worker.set_plan_allows(true);
    rig.drained().await;
    assert_eq!(server.rows_of("a").len(), usize::try_from(hands).unwrap());
    rig.stop().await;
}

/// (R6.4) The app's own check said the plan lacks desktop sync: nothing is
/// sent or pulled - no call at all - until it says otherwise.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_apps_plan_check_holds_sync_without_a_call() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("plancheck");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..3]);
    let account = Arc::new(FakeAccount::default());
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        Arc::clone(&account),
        config(),
    );
    rig.until("signed out", |s| s.phase == SyncPhase::SignedOut)
        .await;
    rig.worker.set_plan_allows(false);
    account.sign_in("a");
    rig.worker.account_changed();
    rig.until(
        "held by the plan",
        |s| matches!(&s.phase, SyncPhase::PlanRequired { feature } if feature == "desktop_sync"),
    )
    .await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(server.calls.lock().unwrap().len(), 0, "no call at all");
    // Signed out again: the usual phase, not the plan's.
    account.sign_out();
    rig.worker.account_changed();
    rig.until("signed out", |s| s.phase == SyncPhase::SignedOut)
        .await;
    account.sign_in("a");
    rig.worker.set_plan_allows(true);
    rig.drained().await;
    rig.stop().await;
}

/// A room the app knows from a check (`set_plan_room`), for account `a`.
fn room(checked_at_ms: i64, daily: Option<(u64, u64)>, library: Option<(u64, u64)>) -> PlanRoom {
    PlanRoom {
        user_id: "a".into(),
        checked_at_ms,
        daily_cap: daily.map(|(cap, _)| cap),
        saved_today: daily.map_or(0, |(_, saved)| saved),
        resets_at_ms: Some(next_utc_midnight_ms(now_ms())),
        library_cap: library.map(|(cap, _)| cap),
        stored: library.map_or(0, |(_, stored)| stored),
    }
}

/// (Free tier) The server refuses a batch over the day's cap with its
/// numbers: the next batch is what fits, then uploads hold until the reset
/// with every other hand queued (no attempt counted), the pull goes on, and
/// a new check with room lets them go.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_days_cap_sends_what_fits_then_holds_the_rest_until_the_reset() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    let resets = next_utc_midnight_ms(now_ms());
    let resets_text = {
        let days = resets / (24 * 60 * 60 * 1000);
        // Civil date from days (Howard Hinnant's civil_from_days).
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let y = yoe + era * 400 + i64::from(m <= 2);
        format!("{y:04}-{m:02}-{d:02}T00:00:00Z")
    };
    assert_eq!(
        crate::entitlements::utc_midnight_ms(&resets_text),
        Some(resets)
    );
    let detail =
        json!({"cap": 10, "savedToday": 0, "attempted": 25, "resetsAt": resets_text}).to_string();
    server.script.lock().unwrap().push_back(Act::Answer(
        400,
        json!({"code": "PT402", "message": "Today's hands are saved.", "details": detail, "hint": "daily_cap"})
            .to_string(),
    ));
    let dir = scratch("dailycap");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files);
    let hands = store.status().unwrap().hands;
    assert!(hands > 35, "{hands}");
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig
        .until("held by the day's cap", |s| {
            matches!(s.phase, SyncPhase::DailyCap { .. })
        })
        .await;
    assert_eq!(
        status.phase,
        SyncPhase::DailyCap {
            cap: Some(10),
            resets_at_ms: resets
        }
    );
    let calls = server.ingest_calls();
    assert_eq!(calls.len(), 2, "the refused batch, then what fits");
    assert_eq!(calls[1].keys.len(), 10);
    assert_eq!(server.rows_of("a").len(), 10);
    assert_eq!(status.outbox, hands - 10);
    assert_eq!(status.retrying, 0, "no attempt counted");
    // Several idle polls: nothing more is sent; the pull went on.
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert_eq!(server.ingest_calls().len(), 2);
    assert!(
        server
            .calls
            .lock()
            .unwrap()
            .iter()
            .any(|c| c.path.ends_with("/hands_since"))
    );
    // The app's next check: a new day with room for 15.
    rig.worker.set_plan_room(Some(room(7, Some((15, 0)), None)));
    rig.until("held again after 15", |s| {
        matches!(s.phase, SyncPhase::DailyCap { cap: Some(15), .. })
    })
    .await;
    assert_eq!(server.rows_of("a").len(), 25);
    // The same check again changes nothing: the 15 sent stay counted.
    rig.worker.set_plan_room(Some(room(7, Some((15, 0)), None)));
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(server.rows_of("a").len(), 25);
    // Pro (no caps): everything goes.
    rig.worker.set_plan_room(Some(room(8, None, None)));
    rig.drained().await;
    assert_eq!(server.rows_of("a").len(), usize::try_from(hands).unwrap());
    rig.stop().await;
}

/// (Free tier) With the room known from the app's check, batches are sized
/// to it and nothing over a cap is ever sent; a full library sends nothing
/// at all but still pulls.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_known_room_sizes_the_batches_and_a_full_library_sends_nothing() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("room");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files);
    let account = Arc::new(FakeAccount::default());
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        Arc::clone(&account),
        config(),
    );
    rig.until("signed out", |s| s.phase == SyncPhase::SignedOut)
        .await;
    rig.worker
        .set_plan_room(Some(room(1, Some((30, 0)), Some((10_000, 9_000)))));
    account.sign_in("a");
    rig.worker.account_changed();
    rig.until("held by the day's cap", |s| {
        matches!(s.phase, SyncPhase::DailyCap { cap: Some(30), .. })
    })
    .await;
    let sizes: Vec<usize> = server.ingest_calls().iter().map(|c| c.keys.len()).collect();
    assert_eq!(sizes, [25, 5]);

    // A full library: no call, the pull goes on.
    rig.worker
        .set_plan_room(Some(room(2, Some((500, 0)), Some((10_000, 10_000)))));
    rig.until("held by the full library", |s| {
        s.phase == SyncPhase::LibraryFull { cap: Some(10_000) }
    })
    .await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(server.ingest_calls().len(), 2);
    rig.stop().await;
}

/// (Free tier) A refusal for a full library holds uploads with the hands
/// queued; "Sync now" tries once more (hands may have been deleted on the
/// web), and the server's answer decides.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_full_library_holds_until_sync_now_finds_room() {
    let files = stars_files();
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    server.script.lock().unwrap().push_back(Act::Answer(
        402,
        json!({"code": "PT402", "message": "Your library is full.",
               "details": json!({"cap": 100, "stored": 100, "attempted": 25}).to_string(),
               "hint": "hand_cap"})
        .to_string(),
    ));
    let dir = scratch("libraryfull");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..3]);
    let hands = store.status().unwrap().hands;
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig
        .until("held by the full library", |s| {
            s.phase == SyncPhase::LibraryFull { cap: Some(100) }
        })
        .await;
    assert_eq!((status.outbox, status.retrying), (hands, 0));
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(server.ingest_calls().len(), 1, "the refused call only");
    rig.worker.sync_now();
    rig.drained().await;
    assert_eq!(server.rows_of("a").len(), usize::try_from(hands).unwrap());
    rig.stop().await;
}

#[test]
fn the_room_starts_again_with_the_day() {
    let day = 24 * 60 * 60 * 1000;
    let mut room = room(1, Some((500, 500)), Some((10_000, 9_990)));
    room.resets_at_ms = Some(10 * day);
    assert_eq!(
        room.left(10 * day - 1),
        Err(SyncPhase::DailyCap {
            cap: Some(500),
            resets_at_ms: 10 * day
        })
    );
    // Past the reset: the day's count is new; the library still has 10.
    assert_eq!(room.left(10 * day + 5), Ok(Some(10)));
    assert_eq!((room.saved_today, room.resets_at_ms), (0, Some(11 * day)));
    room.stored = 10_000;
    assert_eq!(
        room.left(10 * day + 5),
        Err(SyncPhase::LibraryFull { cap: Some(10_000) })
    );
    let mut open = room;
    open.library_cap = None;
    open.daily_cap = None;
    assert_eq!(open.left(0), Ok(None));
    // Serialised for the window.
    assert_eq!(
        serde_json::to_value(SyncPhase::DailyCap {
            cap: Some(500),
            resets_at_ms: 9
        })
        .unwrap(),
        json!({"state": "dailyCap", "cap": 500, "resetsAtMs": 9})
    );
    assert_eq!(
        serde_json::to_value(SyncPhase::LibraryFull { cap: None }).unwrap(),
        json!({"state": "libraryFull", "cap": null})
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_unknown_source_is_registered_again() {
    let files = stars_files();
    let rig = Rig::new(
        "unknown",
        FakeAccount::signed_in("a"),
        &files[..2],
        config(),
    )
    .await;
    rig.drained().await;
    // The server forgot the folder (say, a reset): register again, go on.
    rig.server.sources.lock().unwrap().clear();
    let before = rig.hands();
    import(rig.store(), &files[2..6]);
    let total = rig.hands();
    assert!(total > before);
    rig.worker.wake();
    let server = Arc::clone(&rig.server);
    rig.until("drained again", |s| {
        s.outbox == 0 && server.rows_of("a").len() == usize::try_from(total).unwrap()
    })
    .await;
    let registrations = rig
        .server
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c.path.ends_with("/register_hand_source"))
        .count();
    assert_eq!(registrations, 2);
    assert_eq!(
        usize::try_from(rig.hands()).unwrap(),
        rig.server.rows_of("a").len()
    );
    rig.stop().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_pull_stores_the_accounts_other_hands_once_without_queueing_them() {
    let files = stars_files();
    // The account's library on the server: hands uploaded on the web and
    // from another computer, from PHF made here.
    let source_dir = scratch("pull-source");
    let source = Store::open(source_dir.join("rail.db")).unwrap();
    import(&source, &files[..10]);
    let now = rail_store::time::now_ms() + 1;
    let remote = source.reader().outbox_next(now, now, 1000).unwrap();
    let server = Arc::new(Server::default());
    for (i, entry) in remote.iter().enumerate() {
        let seq = u64::from(server.seq.fetch_add(1, Ordering::SeqCst));
        server.hands.lock().unwrap().push(ServerHand {
            id: format!("20000000-0000-4000-8000-{seq:012x}"),
            seq,
            user: "a".into(),
            key: entry.hand_key.clone(),
            phf: serde_json::from_str(&entry.phf).unwrap(),
            text: None,
            origin: if i % 2 == 0 { "web" } else { "desktop" },
        });
    }
    let url = serve(Arc::clone(&server)).await;
    // This computer has two of those hands already, from its own file.
    let dir = scratch("pull");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &files[..1]);
    let own = store.status().unwrap().hands;
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        SyncConfig {
            pull_page: 7,
            ..config()
        },
    );
    let status = rig
        .until("pulled", |s| {
            s.phase == SyncPhase::UpToDate && s.outbox == 0 && s.pulled > 0
        })
        .await;
    let total = u64::try_from(remote.len()).unwrap();
    assert_eq!(status.pulled, total - own);
    assert_eq!(rig.hands(), total);
    assert_eq!(
        rig.store().status().unwrap().outbox,
        0,
        "pulled hands are not queued"
    );
    for entry in &remote {
        assert_eq!(
            rig.store()
                .reader()
                .hand_phf(&entry.hand_key)
                .unwrap()
                .as_deref(),
            Some(entry.phf.as_str()),
            "the same canonical PHF"
        );
    }
    let calls = server.calls.lock().unwrap().clone();
    let fetched: usize = calls
        .iter()
        .filter(|c| c.path == "/rest/v1/hands")
        .map(|c| c.keys.len())
        .sum();
    assert_eq!(
        fetched,
        usize::try_from(total - own).unwrap(),
        "only the missing PHF is fetched"
    );
    let pages: Vec<&Call> = calls
        .iter()
        .filter(|c| c.path.ends_with("/hands_since"))
        .collect();
    assert!(pages.len() >= usize::try_from(total.div_ceil(7)).unwrap());
    assert_eq!(pages[0].after, None);
    let cursor = rig.store().reader().kv("sync.pull.a").unwrap().unwrap();
    assert!(cursor.contains("createdAt"));

    // Again: from the cursor, nothing new.
    let before = calls.len();
    rig.worker.sync_now();
    rig.until("pulled again", |_| {
        server.calls.lock().unwrap()[before..]
            .iter()
            .any(|c| c.path.ends_with("/hands_since"))
    })
    .await;
    let calls = server.calls.lock().unwrap().clone();
    let again: Vec<&Call> = calls[before..]
        .iter()
        .filter(|c| c.path.ends_with("/hands_since"))
        .collect();
    assert_eq!(
        again[0].after.as_deref(),
        Some((total - 1).to_string().as_str())
    );
    assert!(calls[before..].iter().all(|c| c.path != "/rest/v1/hands"));
    rig.stop().await;
}

/// (Hand deletion) Deletions travel both ways: hands deleted here are
/// deleted on the server (once), a deletion made elsewhere - one hand, or
/// every hand stored up to an instant - deletes them here, and a file read
/// again brings none of them back.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn deletions_travel_both_ways() {
    let files = stars_files();
    let rig = Rig::new("delete", FakeAccount::signed_in("a"), &files[..6], config()).await;
    rig.drained().await;
    let server = Arc::clone(&rig.server);
    let mut keys: Vec<String> = server.rows_of("a").into_iter().map(|h| h.key).collect();
    keys.sort();
    assert!(keys.len() >= 4, "{} hands", keys.len());
    let total = rig.hands();

    // Two deleted here: gone from the server too, nothing owed after.
    let mine = keys[..2].to_vec();
    rig.store()
        .writer()
        .unwrap()
        .delete_hands(mine.clone(), rail_store::time::now_ms())
        .unwrap();
    rig.worker.sync_now();
    rig.until("the server's copies deleted", |_| {
        server.rows_of("a").iter().all(|h| !mine.contains(&h.key))
    })
    .await;
    rig.until("nothing owed", |_| {
        rig.store().reader().deletions_owed(10).unwrap().is_empty()
    })
    .await;

    // One deleted on the web: deleted here at the next pull.
    let web = keys[2].clone();
    server.hands.lock().unwrap().retain(|h| h.key != web);
    server.tombstone("a", Some(web.clone()), None);
    rig.worker.sync_now();
    rig.until("the web's deletion applied", |_| rig.hands() == total - 3)
        .await;
    assert!(rig.store().reader().is_deleted(&web).unwrap());
    assert!(
        rig.store()
            .reader()
            .kv("sync.tombstones.a")
            .unwrap()
            .is_some()
    );

    // Read again, the files bring none of the three back.
    let store = rig.store();
    let conn_hands = store.status().unwrap().hands;
    for file in &files[..6] {
        import_file(
            store,
            file,
            &ImportOptions {
                parsed_at: Some("2026-10-13T00:00:00.000Z".into()),
                source_id: None,
            },
        )
        .unwrap();
    }
    assert_eq!(store.status().unwrap().hands, conn_hands);

    // Every hand deleted elsewhere up to now: every synced hand goes here.
    let now = rail_store::time::iso_from_ms(rail_store::time::now_ms() + 1);
    server.hands.lock().unwrap().retain(|h| h.user != "a");
    server.tombstone("a", None, Some(now));
    rig.worker.sync_now();
    rig.until("the wipe applied", |_| rig.hands() == 0).await;
    rig.stop().await;
}

/// (Hand deletion) Every hand deleted here: the server's copy is deleted
/// with `delete_all_hands` before anything newer is sent, and the wipe's own
/// tombstone does not delete the hands synced after it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_delete_all_here_reaches_the_server_and_spares_newer_hands() {
    let files = stars_files();
    let rig = Rig::new(
        "delete-all",
        FakeAccount::signed_in("a"),
        &files[..2],
        config(),
    )
    .await;
    rig.drained().await;
    let server = Arc::clone(&rig.server);
    assert!(!server.rows_of("a").is_empty());
    // An instant ahead of every sync below: without the skip, the wipe's own
    // tombstone would delete the newer hands too.
    *server.wipe_before.lock().unwrap() =
        rail_store::time::iso_from_ms(rail_store::time::now_ms() + 3_600_000);
    rig.store()
        .writer()
        .unwrap()
        .delete_all_hands(rail_store::time::now_ms(), true)
        .unwrap();
    assert_eq!(rig.hands(), 0);
    rig.worker.sync_now();
    rig.until("the server's copy deleted", |_| {
        server.rows_of("a").is_empty() && rig.store().reader().server_wipe_owed().unwrap().is_none()
    })
    .await;
    // Newer hands: sent, and kept through the next pull.
    import(rig.store(), &files[2..3]);
    let newer = rig.hands();
    assert!(newer > 0);
    rig.worker.sync_now();
    rig.drained().await;
    let before = server.calls.lock().unwrap().len();
    rig.worker.sync_now();
    rig.until("pulled again", |_| {
        server.calls.lock().unwrap()[before..]
            .iter()
            .any(|c| c.path.ends_with("/hands_since"))
    })
    .await;
    assert_eq!(rig.hands(), newer);
    assert_eq!(server.rows_of("a").len(), usize::try_from(newer).unwrap());
    rig.stop().await;
}

// ---------------------------------------------------------------- pieces --

#[test]
fn the_pacer_spaces_sends_to_the_cap() {
    let start = Instant::now();
    let mut pacer = Pacer::default();
    assert_eq!(pacer.wait(start), None);
    // 1 MB at 1 MB/s: the next send waits a second from the start.
    pacer.sent(1_000_000, Some(1_000_000), start);
    assert_eq!(pacer.wait(start), Some(Duration::from_secs(1)));
    assert_eq!(
        pacer.wait(start + Duration::from_millis(400)),
        Some(Duration::from_millis(600))
    );
    // A send started before the slot was free still adds after it.
    pacer.sent(500_000, Some(1_000_000), start + Duration::from_millis(200));
    assert_eq!(pacer.wait(start), Some(Duration::from_millis(1500)));
    assert_eq!(pacer.wait(start + Duration::from_secs(2)), None);
    // No cap: no wait.
    pacer.sent(10_000_000, None, start);
    assert_eq!(pacer.wait(start), None);
}

#[test]
fn backoff_doubles_with_jitter_to_its_cap() {
    let first = Duration::from_secs(5);
    let max = Duration::from_secs(600);
    for _ in 0..50 {
        let one = backoff(first, max, 1);
        assert!(
            one >= Duration::from_millis(2500) && one <= first,
            "{one:?}"
        );
        let three = backoff(first, max, 3);
        assert!(three >= Duration::from_secs(10) && three <= Duration::from_secs(20));
        let many = backoff(first, max, 40);
        assert!(many >= Duration::from_secs(300) && many <= max);
    }
}

#[test]
fn a_folder_label_is_never_a_path() {
    assert_eq!(
        source_label(Some("weplay"), "/Users/p/Library/WePlay/hands/"),
        "weplay - hands"
    );
    assert_eq!(
        source_label(
            None,
            r"C:\Users\p\AppData\Local\PokerStars\HandHistory\Hero"
        ),
        "Hero"
    );
    assert_eq!(source_label(None, "/"), "folder");
    let long = source_label(Some("x"), &format!("/a/{}", "y".repeat(500)));
    assert_eq!(long.chars().count(), 120);
    for label in [
        source_label(Some("a/b"), "/c"),
        source_label(Some(r"a\b"), "/c"),
    ] {
        assert!(!label.contains(['/', '\\']), "{label}");
    }
}

#[test]
fn a_device_id_is_a_random_v4_uuid() {
    let a = new_device_id();
    let b = new_device_id();
    assert_ne!(a, b);
    assert!(SourceId::parse(&a).is_some(), "{a}");
    assert_eq!(&a[14..15], "4");
    assert!(matches!(&a[19..20], "8" | "9" | "a" | "b"));
}

#[test]
fn the_status_serialises_for_the_window() {
    let status = SyncStatus {
        phase: SyncPhase::AccountMismatch {
            owner_email: Some("a@example.test".into()),
            email: "b@example.test".into(),
            local_hands: 3,
        },
        rejected: vec![RejectedCount {
            reason: "invalid".into(),
            count: 2,
        }],
        ..SyncStatus::default()
    };
    let value = serde_json::to_value(&status).unwrap();
    assert_eq!(value["phase"]["state"], "accountMismatch");
    assert_eq!(value["phase"]["ownerEmail"], "a@example.test");
    assert_eq!(value["phase"]["localHands"], 3);
    assert_eq!(value["rejected"][0]["reason"], "invalid");
    assert_eq!(value["cap"], DEFAULT_CAP);
    let offline = serde_json::to_value(SyncPhase::Offline { retry_at_ms: 5 }).unwrap();
    assert_eq!(offline, json!({"state": "offline", "retryAtMs": 5}));
}

/// (R3.9) The HUD's layouts follow the account to another computer: one
/// computer's design, assignment, dragged panel and room setting reach the
/// other through the server, and its hook runs; a later edit on the second
/// wins over an earlier one on the first (last writer by `updatedAt`), on
/// both; a delete and a reset travel as tombstones; nothing is resent once
/// sent.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn hud_layouts_follow_the_account() {
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    let open = |name: &str| {
        let dir = scratch(name);
        let store = Store::open(dir.join("rail.db")).unwrap();
        (store, dir)
    };
    let (laptop, laptop_dir) = open("hud-laptop");
    let writer = laptop.writer().unwrap();
    writer
        .save_hud_layout("d-0001", r#"{"version":1,"name":"Laptop's"}"#)
        .unwrap();
    writer
        .set_hud_layout_assignment("pokerstars", 0, "cash", Some("d-0001"))
        .unwrap();
    writer.set_hud_seat_position("acr", 6, 2, 300, 400).unwrap();
    writer.set_hud_seat_position("acr", 6, 3, 500, 600).unwrap();
    writer
        .set_hud_preferred_seat("winamax", Some(true))
        .unwrap();
    drop(writer);
    // The laptop takes the account's HUD rows back on its own schedule
    // (`hud_pull_every`), with no "Sync now" or other event: that is how
    // another computer's edit reaches it.
    let laptop = Rig::start(
        Arc::clone(&server),
        &url,
        laptop,
        laptop_dir,
        FakeAccount::signed_in("a"),
        SyncConfig {
            hud_pull_every: Duration::from_millis(150),
            ..config()
        },
    );
    laptop
        .until("the laptop's rows on the server", |_| {
            server.hud.lock().unwrap().len() == 5
                && laptop.store().reader().hud_sync_dirty().unwrap().is_empty()
        })
        .await;

    // The desktop takes them all, and hears it.
    let (desktop, desktop_dir) = open("hud-desktop");
    let desktop = Rig::start(
        Arc::clone(&server),
        &url,
        desktop,
        desktop_dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let heard = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&heard);
    desktop.worker.on_hud_layouts(move || {
        count.fetch_add(1, Ordering::SeqCst);
    });
    desktop.worker.sync_now();
    desktop
        .until("the laptop's layouts here", |_| {
            desktop.store().reader().hud_seat_positions().unwrap().len() == 2
        })
        .await;
    let reader = desktop.store().reader();
    assert_eq!(reader.hud_layouts().unwrap()[0].id, "d-0001");
    assert_eq!(
        reader.hud_layout_assignments().unwrap()[0].layout_id,
        "d-0001"
    );
    assert_eq!(
        reader.hud_room_settings().unwrap()[0].preferred_seat,
        Some(true)
    );
    assert!(
        reader.hud_sync_dirty().unwrap().is_empty(),
        "pulled rows are not sent back"
    );
    laptop
        .until("the hook", |_| heard.load(Ordering::SeqCst) > 0)
        .await;

    // An edit on the laptop, then a later one on the desktop: the desktop's
    // wins on both. The desktop also resets slot 3 and deletes nothing yet.
    laptop
        .store()
        .writer()
        .unwrap()
        .save_hud_layout("d-0001", r#"{"version":1,"name":"Laptop, edited"}"#)
        .unwrap();
    tokio::time::sleep(Duration::from_millis(5)).await;
    let desk = desktop.store().writer().unwrap();
    desk.save_hud_layout("d-0001", r#"{"version":1,"name":"Desktop's"}"#)
        .unwrap();
    desk.clear_hud_seat_positions("acr", Some(6)).unwrap();
    drop(desk);
    // The desktop sends its edit and its reset (whatever the laptop's
    // older edit did on the server meanwhile, the desktop's is newer).
    desktop.worker.sync_now();
    desktop
        .until("the desktop's edit on the server", |_| {
            let hud = server.hud.lock().unwrap();
            hud.get(&("a".into(), "layout".into(), "d-0001".into()))
                .is_some_and(|(body, _)| body["name"] == "Desktop's")
                && hud
                    .get(&("a".into(), "seat_position".into(), "acr|6|2".into()))
                    .is_some_and(|(body, _)| body.is_null())
        })
        .await;
    // The laptop takes it by its own HUD pull - no "Sync now" here.
    for rig in [&laptop, &desktop] {
        rig.until("the desktop's edit everywhere", |_| {
            let reader = rig.store().reader();
            reader.hud_layouts().unwrap()[0]
                .design
                .contains("Desktop's")
                && reader.hud_seat_positions().unwrap().is_empty()
                && reader.hud_sync_dirty().unwrap().is_empty()
        })
        .await;
    }
    // The design deleted on the laptop: a tombstone, and its assignment
    // cleared, on the desktop too.
    let lap = laptop.store().writer().unwrap();
    assert!(lap.delete_hud_layout("d-0001").unwrap());
    drop(lap);
    laptop.worker.sync_now();
    laptop
        .until("the delete sent", |_| {
            server
                .hud
                .lock()
                .unwrap()
                .get(&("a".into(), "layout".into(), "d-0001".into()))
                .is_some_and(|(body, _)| body.is_null())
        })
        .await;
    desktop.worker.sync_now();
    desktop
        .until("the delete here", |_| {
            let reader = desktop.store().reader();
            reader.hud_layouts().unwrap().is_empty()
                && reader.hud_layout_assignments().unwrap().is_empty()
        })
        .await;
    // Nothing is sent twice: every row went out once per change.
    let puts: Vec<String> = server
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c.path.ends_with("/put_hud_layouts"))
        .flat_map(|c| c.keys.clone())
        .collect();
    let layout_puts = puts.iter().filter(|k| *k == "layout/d-0001").count();
    assert_eq!(layout_puts, 4, "save, edit, edit, delete: {puts:?}");
    laptop.stop().await;
    desktop.stop().await;
}

#[test]
fn an_omaha_hand_from_the_web_is_told_apart_without_reading_it() {
    for variant in ["omaha", "omaha5", "omaha6"] {
        assert!(is_omaha(
            &json!({"game": {"variant": variant}, "broken": true})
        ));
    }
    assert!(!is_omaha(&json!({"game": {"variant": "holdem"}})));
    assert!(!is_omaha(&json!({"game": {}})));
    assert!(!is_omaha(&json!("not a hand")));
}

/// (docs/NODELOCK.md §3, §7.5) The user's nodelocks never leave this
/// computer: with one saved - chunk and all, in a folder of My nodelocks -
/// a full round of sync (the hands, the HUD's rows, a pull) sends nothing
/// of it in any request, and leaves the row and the folder as they were.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn nodelocks_are_never_synced() {
    use rail_store::{NodeLockFolderInput, NodeLockRow, NodeLockStatus, NodeLockStreet};

    const MARK: &str = "nodelock-never-synced-7f3a";
    let server = Arc::new(Server::default());
    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("nodelocks");
    let store = Store::open(dir.join("rail.db")).unwrap();
    import(&store, &stars_files()[..3]);
    let writer = store.writer().unwrap();
    writer
        .save_hud_layout("d-0001", r#"{"version":1,"name":"Mine"}"#)
        .unwrap();
    writer
        .save_node_lock_folder(
            NodeLockFolderInput {
                id: format!("folder-{MARK}"),
                name: format!("Folder {MARK}"),
                parent_id: None,
                sort: None,
                scope: None,
            },
            rail_store::time::now_ms(),
        )
        .unwrap();
    writer
        .save_node_lock(
            NodeLockRow {
                id: MARK.to_owned(),
                name: format!("Tight BTN {MARK}"),
                created_at: 0,
                updated_at: 0,
                set_id: format!("set-{MARK}"),
                line: format!("line-{MARK}"),
                flop: "AcTc6d".to_owned(),
                turn: None,
                river: None,
                street: NodeLockStreet::Flop,
                node_path: format!("node-{MARK}"),
                lock_json: format!(r#"{{"version":1,"mark":"{MARK}"}}"#),
                lock_hash: format!("hash-{MARK}"),
                preset: Some(format!("preset-{MARK}")),
                status: NodeLockStatus::Solved,
                engine: Some("workers".to_owned()),
                threads: Some(9),
                iterations: Some(100),
                exploitability_pct: Some(1.0),
                seconds: Some(60.0),
                peak_mb: Some(900.0),
                summary_json: Some(format!(r#"{{"mark":"{MARK}"}}"#)),
                result: Some(MARK.as_bytes().to_vec()),
                result_size: None,
                folder_id: Some(format!("folder-{MARK}")),
                parent_id: None,
                sort: 0.0,
            },
            rail_store::time::now_ms(),
        )
        .unwrap();
    drop(writer);
    let before = store.reader().node_lock(MARK).unwrap().unwrap();
    let folders = store.reader().node_lock_folders().unwrap();
    assert_eq!(
        before.folder_id.as_deref(),
        Some(&*format!("folder-{MARK}"))
    );
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        SyncConfig {
            pull_every: Duration::from_millis(150),
            hud_pull_every: Duration::from_millis(150),
            ..config()
        },
    );
    rig.drained().await;
    rig.until("the HUD row sent and a pull", |_| {
        let pulled = server
            .calls
            .lock()
            .unwrap()
            .iter()
            .any(|c| c.path.ends_with("/hands_since"));
        server.hud.lock().unwrap().len() == 1
            && rig.store().reader().hud_sync_dirty().unwrap().is_empty()
            && pulled
    })
    .await;
    let requests = server.requests.lock().unwrap().clone();
    assert!(requests.len() >= 4, "{requests:?}");
    for request in &requests {
        assert!(!request.contains(MARK), "a nodelock was sent: {request}");
        let lower = request.to_ascii_lowercase();
        assert!(
            !lower.contains("node_lock") && !lower.contains("nodelock"),
            "a nodelock call: {request}"
        );
    }
    let after = rig.store().reader().node_lock(MARK).unwrap().unwrap();
    assert_eq!(after, before, "the row is as it was");
    assert_eq!(
        rig.store().reader().node_lock_folders().unwrap(),
        folders,
        "the folders are as they were"
    );
    rig.stop().await;
}

/// (docs/NODELOCK.md §3) Nothing in this crate reads the nodelocks: no
/// source file outside the tests names the table or its reads. The plan's
/// feature flag (`entitlements.rs`, `features.nodelock` of
/// `my_entitlements()`) is the one word allowed there, and only as that
/// flag: it reads no lock.
#[test]
fn no_sync_code_names_the_nodelocks() {
    fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs")
                && path.file_name().is_some_and(|n| n != "tests.rs")
            {
                out.push(path);
            }
        }
    }
    let mut files = Vec::new();
    walk(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut files,
    );
    walk(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("examples"),
        &mut files,
    );
    assert!(files.len() > 10, "{files:?}");
    for file in files {
        let mut text = std::fs::read_to_string(&file).unwrap().to_ascii_lowercase();
        if file.ends_with("src/entitlements.rs") {
            for flag in [
                "pub nodelock: bool",
                "nodelock: true",
                "nodelock: false",
                "nodelock: flag(\"nodelock\")",
                "the solver's nodelock.",
            ] {
                text = text.replace(flag, "");
            }
        }
        // The Custom solver's saved ranges (migration 31) stay on the computer too.
        for name in ["node_lock", "nodelock", "range_preset"] {
            assert!(
                !text.contains(name),
                "{} names `{name}`: nodelocks and saved ranges are never synced",
                file.display()
            );
        }
    }
}

// ------------------------------------------- tags, notes, saved filters --

/// The rig with no hands and a fast pull of the marks.
async fn marks_rig(name: &str, account: Arc<FakeAccount>) -> Rig {
    Rig::new(
        name,
        account,
        &[],
        SyncConfig {
            marks_pull_every: Duration::from_millis(100),
            ..config()
        },
    )
    .await
}

fn tag_on(store: &Store, key: &str, tag: &str, on: bool) {
    let (key, tag) = (key.to_owned(), tag.to_owned());
    store
        .writer()
        .unwrap()
        .write(move |tx| {
            if on {
                rail_store::hand_list::add_tag(tx, &key, &tag, now_ms())?;
            } else {
                rail_store::hand_list::remove_tag(tx, &key, &tag)?;
            }
            Ok(())
        })
        .unwrap();
}

fn calls_to(server: &Server, function: &str) -> usize {
    server
        .calls
        .lock()
        .unwrap()
        .iter()
        .filter(|c| c.path.ends_with(function))
        .count()
}

/// (S1) Tags, notes and saved filters made here reach the account; the
/// web's newer marks come back (a newer local one stays); a removal travels
/// as a tombstone both ways; the hook hears the pull.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn tags_notes_and_filters_travel_both_ways() {
    let rig = marks_rig("marks", FakeAccount::signed_in("a")).await;
    let heard = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&heard);
    rig.worker.on_hand_marks(move || {
        count.fetch_add(1, Ordering::SeqCst);
    });
    let server = Arc::clone(&rig.server);
    let store = rig.store();
    tag_on(store, "k1", "Review", true);
    tag_on(store, "k2", "bluff", true);
    store
        .writer()
        .unwrap()
        .write(|tx| {
            rail_store::hand_list::set_note(tx, "k2", "fold the river", now_ms())?;
            rail_store::hand_list::save_filter(
                tx,
                "hands",
                "BTN",
                r#"{"tags":["Review"]}"#,
                now_ms(),
            )?;
            Ok(())
        })
        .unwrap();
    rig.worker.wake();
    rig.until("the marks on the server", |_| {
        server.tags_of("a", "k1") == ["Review"]
            && server
                .marks
                .lock()
                .unwrap()
                .iter()
                .any(|m| m.kind == "note" && m.key == "k2")
            && server.filters.lock().unwrap().len() == 1
            && store.reader().marks_sync_dirty(10).unwrap().is_empty()
            && store.reader().filters_sync_dirty(10).unwrap().is_empty()
    })
    .await;
    let note = server
        .marks
        .lock()
        .unwrap()
        .iter()
        .find(|m| m.kind == "note")
        .cloned()
        .unwrap();
    assert_eq!(note.note.as_deref(), Some("fold the river"));
    let filter = server.filters.lock().unwrap()[0].clone();
    assert_eq!(filter.filter, json!({"tags": ["Review"]}));

    // Taken off here: a tombstone on the server, gone from the store.
    tag_on(store, "k2", "bluff", false);
    rig.worker.wake();
    rig.until("the removal on the server", |_| {
        server.tags_of("a", "k2").is_empty()
    })
    .await;
    rig.until("the tombstone sent and dropped", |_| {
        store.reader().marks_sync_dirty(10).unwrap().is_empty()
    })
    .await;

    // The web: Review taken off k1 later, a tag on k3, a note on k2 older
    // than this computer's, the filter renamed.
    let later = now_ms() + 1000;
    server.web_tag("a", "k1", "Review", false, later);
    server.web_tag("a", "k3", "Review", true, later);
    server.web_note("a", "k2", "older", 1_600_000_000_000);
    {
        let mut filters = server.filters.lock().unwrap();
        let seq = u64::from(server.seq.fetch_add(1, Ordering::SeqCst));
        let f = &mut filters[0];
        (f.name, f.updated_at, f.seq) = ("BTN open".into(), later, seq);
    }
    rig.until("the web's marks here", |_| {
        let reader = store.reader();
        reader.hand_annotations("k1").unwrap().tags.is_empty()
            && reader.hand_annotations("k3").unwrap().tags == ["Review"]
            && reader
                .saved_filters("hands")
                .unwrap()
                .first()
                .map(|f| f.name.as_str())
                == Some("BTN open")
    })
    .await;
    assert_eq!(
        store
            .reader()
            .hand_annotations("k2")
            .unwrap()
            .note
            .as_deref(),
        Some("fold the river"),
        "the newer note here stays"
    );
    assert!(heard.load(Ordering::SeqCst) > 0, "the hook heard the pull");
    assert!(store.reader().kv("sync.marks.a").unwrap().is_some());
    assert!(store.reader().kv("sync.filters.a").unwrap().is_some());
    rig.stop().await;
}

/// (S1) Signed out, nothing about the marks is sent or read.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn signed_out_the_marks_wait() {
    let account = Arc::new(FakeAccount::default());
    let rig = marks_rig("marks-out", Arc::clone(&account)).await;
    tag_on(rig.store(), "k1", "Review", true);
    rig.worker.wake();
    rig.until("signed out", |s| s.phase == SyncPhase::SignedOut)
        .await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(calls_to(&rig.server, "/put_hand_annotations"), 0);
    assert_eq!(calls_to(&rig.server, "/hand_annotations_since"), 0);
    account.sign_in("a");
    rig.worker.account_changed();
    let server = Arc::clone(&rig.server);
    rig.until("sent once signed in", |_| {
        server.tags_of("a", "k1") == ["Review"]
    })
    .await;
    rig.stop().await;
}

/// (S1) The server refusing rows never wedges the queue: a row out of its
/// bounds is found by halving the batch and parked, the rest go; at the
/// account's cap the new marks are parked and the removals still go; "Sync
/// now" sends the parked rows again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn refused_marks_are_parked_and_the_rest_go() {
    let rig = marks_rig("marks-refused", FakeAccount::signed_in("a")).await;
    let server = Arc::clone(&rig.server);
    let store = rig.store();
    server.mark_refuse.lock().unwrap().push("bad".into());
    for key in ["k1", "k2", "bad", "k3", "k4"] {
        tag_on(store, key, "Review", true);
    }
    rig.worker.wake();
    rig.until("the good rows sent, the bad one parked", |_| {
        ["k1", "k2", "k3", "k4"]
            .iter()
            .all(|k| server.tags_of("a", k) == ["Review"])
            && store.reader().sync_parked().unwrap() == 1
    })
    .await;
    assert!(server.tags_of("a", "bad").is_empty());
    assert!(
        calls_to(&server, "/put_hand_annotations") <= 8,
        "halving, not a call per row"
    );

    // The cap: one row of room (5 held, tombstones count).
    *server.mark_cap.lock().unwrap() = Some(5);
    // In one transaction: one batch.
    store
        .writer()
        .unwrap()
        .write(|tx| {
            let now = now_ms();
            rail_store::hand_list::remove_tag(tx, "k1", "Review")?;
            rail_store::hand_list::add_tag(tx, "k5", "Review", now)?;
            rail_store::hand_list::add_tag(tx, "k6", "Review", now)?;
            Ok(())
        })
        .unwrap();
    rig.worker.wake();
    rig.until("the removal sent, the new tags parked", |_| {
        server.tags_of("a", "k1").is_empty() && store.reader().sync_parked().unwrap() == 3
    })
    .await;
    assert!(!matches!(
        rig.worker.status().phase,
        SyncPhase::Failed { .. }
    ));

    // Room again, and "Sync now": the parked rows go (the bad one parks
    // again).
    *server.mark_cap.lock().unwrap() = None;
    rig.worker.sync_now();
    rig.until("the parked tags sent", |_| {
        server.tags_of("a", "k5") == ["Review"]
            && server.tags_of("a", "k6") == ["Review"]
            && store.reader().sync_parked().unwrap() == 1
    })
    .await;
    rig.stop().await;
}

// ------------------------------------------------- All-in or Fold (S2) --

/// The committed GG All-in or Fold samples (12 hands).
fn aof_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(repo().join("fixtures/samples/ggpoker"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.contains("pokercraft-cash-aof"))
        })
        .collect();
    files.sort();
    assert_eq!(files.len(), 3);
    files
}

/// Every AoF hand of a store with its decisions, by key.
fn aof_rows(store: &Store) -> Vec<(String, Vec<rail_store::AofDecisionRow>)> {
    let reader = store.reader();
    let mut rows: Vec<(String, Vec<rail_store::AofDecisionRow>)> = reader
        .aof_hands(10_000)
        .unwrap()
        .into_iter()
        .map(|row| {
            let decisions = reader.aof_decisions(&row.hand_key).unwrap();
            (row.hand_key, decisions)
        })
        .collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    rows
}

/// (AoF sync S2) One computer imports All-in or Fold hands: they go to the
/// account with `aof_hands_put` (never `ingest_hands`), out of the AoF
/// outbox. A second computer of the account pulls them (`aof_hands_since`,
/// then `aof_hands_get`) into its AoF tables - not `hands`, not queued -
/// with the same `aof_status` and the same decisions, and its hook runs; a
/// pull later fetches nothing again.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn aof_hands_reach_the_account_and_another_computer() {
    let files = aof_files();
    let a = Rig::new("aof-a", FakeAccount::signed_in("a"), &files, config()).await;
    let local = a.store().reader().aof_status().unwrap();
    assert_eq!(local.hands, 12);
    let status = a
        .until("the AoF hands sent", |s| {
            s.phase == SyncPhase::UpToDate && s.aof_outbox == 0
        })
        .await;
    assert_eq!((status.outbox, status.aof_pulled), (0, 0));
    let server = Arc::clone(&a.server);
    assert_eq!(server.aof.lock().unwrap().len(), 12);
    assert!(server.hands.lock().unwrap().is_empty());
    assert!(
        server.ingest_calls().is_empty(),
        "no AF hand in ingest_hands"
    );
    assert!(
        server
            .aof
            .lock()
            .unwrap()
            .iter()
            .all(|h| h.user == "a" && h.key.starts_with("ggpoker:AF"))
    );
    // Sent once: nothing waits, every hand is marked synced.
    let synced: i64 = a
        .store()
        .reader()
        .with(|conn| {
            Ok(conn.query_row(
                "SELECT count(*) FROM aof_hands WHERE synced_at IS NOT NULL AND pulled_at IS NULL",
                [],
                |row| row.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(synced, 12);
    let (a_store, _, _) = a.stop().await;

    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("aof-b");
    let store = Store::open(dir.join("rail.db")).unwrap();
    // Signed in after the hook is set: nothing is pulled before.
    let account = Arc::new(FakeAccount::default());
    let b = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        Arc::clone(&account),
        config(),
    );
    let hooked = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&hooked);
    b.worker.on_aof_hands(move || {
        counter.fetch_add(1, Ordering::SeqCst);
    });
    account.sign_in("a");
    b.worker.account_changed();
    let status = b
        .until("the AoF hands pulled", |s| {
            s.phase == SyncPhase::UpToDate && s.aof_pulled == 12
        })
        .await;
    assert_eq!(
        (status.pulled, status.pull_skipped, status.aof_outbox),
        (0, 0, 0)
    );
    let pulled = b.store().reader().aof_status().unwrap();
    assert_eq!(
        (pulled.hands, pulled.decisions, pulled.on_tree),
        (local.hands, local.decisions, local.on_tree)
    );
    assert_eq!(aof_rows(b.store()), aof_rows(&a_store));
    assert_eq!(b.hands(), 0, "never in hands");
    assert_eq!(b.store().reader().local_hands().unwrap(), 0);
    assert_eq!(hooked.load(Ordering::SeqCst), 1);
    let calls = |server: &Server, function: &str| {
        server
            .calls
            .lock()
            .unwrap()
            .iter()
            .filter(|c| c.path.ends_with(function))
            .count()
    };
    let (gets, pages) = (
        calls(&server, "/aof_hands_get"),
        calls(&server, "/aof_hands_since"),
    );
    b.worker.sync_now();
    b.until("pulled again", |_| {
        calls(&server, "/aof_hands_since") > pages
    })
    .await;
    b.until("up to date", |s| s.phase == SyncPhase::UpToDate)
        .await;
    assert_eq!(
        calls(&server, "/aof_hands_get"),
        gets,
        "nothing fetched twice"
    );
    assert_eq!(hooked.load(Ordering::SeqCst), 1);
    assert!(server.ingest_calls().is_empty());
    b.stop().await;
    a_store.close();
}

/// (AoF sync S2) A server without the AoF calls refuses them (404): the
/// normal hands still go, the AoF hands wait in their outbox with the
/// attempt counted, the phase says up to date; once the server has the
/// call, "Sync now" sends them.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_without_the_aof_calls_holds_only_the_aof_hands() {
    let server = Arc::new(Server::default());
    server.no_aof.store(true, Ordering::SeqCst);
    let url = serve(Arc::clone(&server)).await;
    let dir = scratch("aof-old-server");
    let store = Store::open(dir.join("rail.db")).unwrap();
    let mut files = aof_files();
    files.extend(stars_files().into_iter().take(2));
    import(&store, &files);
    let normal = store.status().unwrap().hands;
    assert!(normal > 0);
    let rig = Rig::start(
        Arc::clone(&server),
        &url,
        store,
        dir,
        FakeAccount::signed_in("a"),
        config(),
    );
    let status = rig.drained().await;
    assert_eq!(status.aof_outbox, 12);
    assert_eq!(
        u64::try_from(server.rows_of("a").len()).unwrap(),
        normal,
        "the normal hands went"
    );
    assert!(server.aof.lock().unwrap().is_empty());
    let attempts: i64 = rig
        .store()
        .reader()
        .with(|conn| {
            Ok(conn.query_row("SELECT min(attempts) FROM aof_outbox", [], |row| row.get(0))?)
        })
        .unwrap();
    assert_eq!(attempts, 1);

    server.no_aof.store(false, Ordering::SeqCst);
    rig.worker.sync_now();
    rig.until("the AoF hands sent", |s| {
        s.phase == SyncPhase::UpToDate && s.aof_outbox == 0
    })
    .await;
    assert_eq!(server.aof.lock().unwrap().len(), 12);
    rig.stop().await;
}

/// (AoF S4) A Fortune win entered here reaches the account; one entered
/// elsewhere (the web) comes back, and the All-in or Fold hook hears it.
#[tokio::test]
async fn fortune_wins_travel_both_ways() {
    let rig = marks_rig("fortune", FakeAccount::signed_in("a")).await;
    let heard = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&heard);
    rig.worker.on_aof_hands(move || {
        count.fetch_add(1, Ordering::SeqCst);
    });
    let server = Arc::clone(&rig.server);
    let store = rig.store();
    let won_at = now_ms() - 3_600_000;
    let win = store
        .writer()
        .unwrap()
        .aof_fortune_add(won_at, 1250, "0.5/1 USD", None)
        .unwrap();
    rig.worker.wake();
    rig.until("the win on the server", |_| {
        server
            .fortune
            .lock()
            .unwrap()
            .iter()
            .any(|(u, _, r)| u == "a" && r["id"] == win.uuid.as_str() && r["amount"] == 1250)
            && store
                .reader()
                .aof_fortune_sync_dirty(10)
                .unwrap()
                .is_empty()
    })
    .await;

    // The web enters one.
    {
        let seq = u64::from(server.seq.fetch_add(1, Ordering::SeqCst) + 1);
        server.fortune.lock().unwrap().push((
            "a".into(),
            seq,
            json!({"id": "00000000-0000-4000-8000-00000000f0f0", "wonAt": won_at, "amount": 400,
                   "currency": "USD", "stake": "0.5/1 USD", "note": "web", "createdAt": won_at,
                   "deleted": false, "updatedAt": now_ms()}),
        ));
    }
    rig.until("the web's win here", |_| {
        store.reader().aof_fortune(Some("0.5/1 USD")).unwrap().len() == 2
    })
    .await;
    assert!(
        heard.load(Ordering::SeqCst) > 0,
        "the AoF hook heard the pull"
    );
    assert!(store.reader().kv("sync.aof_fortune.a").unwrap().is_some());

    // Removed here: a tombstone on the server, gone here.
    assert!(store.writer().unwrap().aof_fortune_delete(win.id).unwrap());
    rig.worker.wake();
    rig.until("the removal on the server", |_| {
        server
            .fortune
            .lock()
            .unwrap()
            .iter()
            .any(|(_, _, r)| r["id"] == win.uuid.as_str() && r["deleted"] == true)
            && store
                .reader()
                .aof_fortune_sync_dirty(10)
                .unwrap()
                .is_empty()
    })
    .await;
    assert_eq!(store.reader().aof_fortune(None).unwrap().len(), 1);
    rig.stop().await;
}
