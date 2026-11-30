//! (Web parity S1) A hand's tags and note and the saved filters on the
//! server (`supabase/migrations/20271130200000_hand_annotations.sql`,
//! `20271130210000_saved_filters.sql`), under RLS with the account's token:
//!
//! 1. `put_hand_annotations(p_rows)` / `put_saved_filters(p_rows)` - this
//!    computer's changed rows, tombstones included; the server keeps each
//!    only when it is newer (`updatedAt`) than its own. Validated whole: one
//!    row out of bounds refuses the call (`22023`), and an account at its
//!    cap refuses one that would add rows (`53400`, "Too many ...");
//! 2. `hand_annotations_since` / `saved_filters_since(p_after_at,
//!    p_after_seq, p_limit)` - the account's rows by keyset cursor
//!    `(synced_at, seq)`, oldest first, rows at least a minute old.
//!
//! [`mark_fits`] and [`filter_body`] hold the servers' bounds, so a row they
//! would refuse is parked before it is sent and never refuses its batch.

use rail_store::hand_list::{NOTE_MAX_CHARS, normalize_tag};
use rail_store::marks_sync::{FILTER_NAME_MAX_CHARS, HAND_KEY_MAX_CHARS};
use rail_store::{FilterRow, MarkKind, MarkRow};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{IngestClient, IngestError, TokenSource, is_uuid, with_token};
use crate::auth::Secret;

/// Rows per `put_hand_annotations` call (the server's limit).
pub const MARK_ROWS_PER_PUT: usize = 1000;
/// Rows per `put_saved_filters` call (the server's limit).
pub const FILTER_ROWS_PER_PUT: usize = 200;
/// Rows per page of either pull (the server's limit).
pub const MARK_ROWS_PER_PAGE: u32 = 1000;
/// The largest filter the server keeps (`octet_length(filter::text)`).
pub const FILTER_MAX_BYTES: usize = 16 * 1024;
/// The screens the server keeps filters for.
pub const FILTER_SCREENS: [&str; 2] = ["hands", "reports"];

/// The earliest `updatedAt` the servers take (2020-01-01).
const MIN_UPDATED_AT: i64 = 1_577_836_800_000;
/// How far ahead of the server's clock an `updatedAt` may be.
const MAX_AHEAD_MS: i64 = 86_400_000;

fn time_fits(updated_at: i64, now_ms: i64) -> bool {
    // A margin under the server's day: the clocks differ.
    (MIN_UPDATED_AT..now_ms.saturating_add(MAX_AHEAD_MS - 3_600_000)).contains(&updated_at)
}

/// Whether `put_hand_annotations` takes `row` (its bounds, at `now_ms`).
pub fn mark_fits(row: &MarkRow, now_ms: i64) -> bool {
    let key = !row.hand_key.is_empty() && row.hand_key.chars().count() <= HAND_KEY_MAX_CHARS;
    let body = match row.kind {
        MarkKind::Tag => normalize_tag(&row.tag).is_some_and(|tag| tag == row.tag),
        MarkKind::Note => {
            row.deleted
                || row.note.as_deref().is_some_and(|note| {
                    let note = note.trim_end();
                    !note.is_empty() && note.chars().count() <= NOTE_MAX_CHARS
                })
        }
    };
    key && body && time_fits(row.updated_at, now_ms)
}

/// The filter of `row` as the server takes it (`Some(None)` for a
/// tombstone), or `None` when `put_saved_filters` would refuse the row.
pub fn filter_body(row: &FilterRow, now_ms: i64) -> Option<Option<Value>> {
    let name = row.name.trim();
    if !is_uuid(&row.id)
        || !FILTER_SCREENS.contains(&row.screen.as_str())
        || name.is_empty()
        || name.chars().count() > FILTER_NAME_MAX_CHARS
        || !time_fits(row.updated_at, now_ms)
    {
        return None;
    }
    if row.deleted {
        return Some(None);
    }
    let value: Value = serde_json::from_str(row.filter.as_deref()?).ok()?;
    (value.is_object() && jsonb_text_len(&value) <= FILTER_MAX_BYTES).then_some(Some(value))
}

/// How long `value` is as Postgres writes a `jsonb` as text (`{"a": 1, "b":
/// [1, 2]}`: a space after each `:` and `,`), which the server's 16 KiB
/// bound measures.
pub fn jsonb_text_len(value: &Value) -> usize {
    let separators = |n: usize| 2 * n.saturating_sub(1);
    match value {
        Value::Array(items) => {
            2 + items.iter().map(jsonb_text_len).sum::<usize>() + separators(items.len())
        }
        Value::Object(map) => {
            2 + map
                .iter()
                .map(|(key, value)| {
                    Value::String(key.clone()).to_string().len() + 2 + jsonb_text_len(value)
                })
                .sum::<usize>()
                + separators(map.len())
        }
        other => other.to_string().len(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PutMark<'a> {
    kind: &'static str,
    hand_key: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    tag: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    note: Option<&'a str>,
    deleted: bool,
    updated_at: i64,
}

#[derive(Deserialize)]
struct MarkApplied {
    applied: bool,
}

/// One row of `hand_annotations_since`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RemoteMark {
    pub kind: String,
    pub seq: i64,
    /// As the server wrote it: passed back unchanged as the cursor.
    pub synced_at: String,
    pub hand_key: String,
    #[serde(default)]
    pub tag: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    pub deleted: bool,
    pub updated_at: i64,
}

impl RemoteMark {
    /// As the store takes it; `None` for a kind this build does not know.
    pub fn into_row(self) -> Option<MarkRow> {
        let kind = MarkKind::parse(&self.kind)?;
        Some(MarkRow {
            kind,
            hand_key: self.hand_key,
            tag: match kind {
                MarkKind::Tag => self.tag.unwrap_or_default(),
                MarkKind::Note => String::new(),
            },
            note: if self.deleted { None } else { self.note },
            deleted: self.deleted,
            updated_at: self.updated_at,
        })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PutFilter<'a> {
    id: &'a str,
    screen: &'a str,
    name: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    filter: Option<&'a Value>,
    deleted: bool,
    updated_at: i64,
}

/// What the server did with one filter sent.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct FilterPut {
    pub id: String,
    /// `false`: the server's row was as new or newer (the pull brings it).
    pub applied: bool,
    /// The server's row is a tombstone now: sent as one, or another live
    /// filter of the same screen and name was newer (that one stays).
    pub deleted: bool,
}

/// One row of `saved_filters_since`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct RemoteFilter {
    pub id: String,
    pub screen: String,
    pub name: String,
    #[serde(default)]
    pub filter: Option<Value>,
    pub deleted: bool,
    pub updated_at: i64,
    /// As the server wrote it: passed back unchanged as the cursor.
    pub synced_at: String,
    pub seq: i64,
}

impl RemoteFilter {
    /// As the store takes it.
    pub fn into_row(self) -> FilterRow {
        FilterRow {
            id: self.id,
            screen: self.screen,
            name: self.name,
            filter: if self.deleted {
                None
            } else {
                self.filter.filter(|f| !f.is_null()).map(|f| f.to_string())
            },
            deleted: self.deleted,
            updated_at: self.updated_at,
        }
    }
}

fn cursor_body(after: Option<(&str, i64)>, limit: u32) -> String {
    serde_json::json!({
        "p_after_at": after.map(|(at, _)| at),
        "p_after_seq": after.map(|(_, seq)| seq),
        "p_limit": limit,
    })
    .to_string()
}

impl IngestClient {
    /// Send up to [`MARK_ROWS_PER_PUT`] tag and note rows. Returns how many
    /// the server kept its own (as new or newer) copy of.
    pub async fn put_hand_annotations(
        &self,
        token: &Secret,
        rows: &[MarkRow],
    ) -> Result<usize, IngestError> {
        if rows.is_empty() {
            return Ok(0);
        }
        if rows.len() > MARK_ROWS_PER_PUT {
            return Err(IngestError::Refused {
                status: 0,
                code: "too-many".into(),
            });
        }
        let body: Vec<PutMark<'_>> = rows
            .iter()
            .map(|row| PutMark {
                kind: row.kind.as_str(),
                hand_key: &row.hand_key,
                tag: (row.kind == MarkKind::Tag).then_some(row.tag.as_str()),
                note: if row.deleted {
                    None
                } else {
                    row.note.as_deref()
                },
                deleted: row.deleted,
                updated_at: row.updated_at,
            })
            .collect();
        let body = serde_json::json!({ "p_rows": body }).to_string();
        let bytes = self.call(token, "put_hand_annotations", body).await?;
        let applied: Vec<MarkApplied> = serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable put_hand_annotations answer".into()))?;
        Ok(applied.iter().filter(|row| !row.applied).count())
    }

    /// A page of the account's tag and note rows after the cursor (`None`:
    /// from the start), oldest first.
    pub async fn hand_annotations_since(
        &self,
        token: &Secret,
        after: Option<(&str, i64)>,
        limit: u32,
    ) -> Result<Vec<RemoteMark>, IngestError> {
        let bytes = self
            .call(token, "hand_annotations_since", cursor_body(after, limit))
            .await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable hand_annotations_since page".into()))
    }

    /// Send up to [`FILTER_ROWS_PER_PUT`] saved filters, each with its body
    /// as [`filter_body`] made it.
    pub async fn put_saved_filters(
        &self,
        token: &Secret,
        rows: &[(FilterRow, Option<Value>)],
    ) -> Result<Vec<FilterPut>, IngestError> {
        if rows.is_empty() {
            return Ok(Vec::new());
        }
        if rows.len() > FILTER_ROWS_PER_PUT {
            return Err(IngestError::Refused {
                status: 0,
                code: "too-many".into(),
            });
        }
        let body: Vec<PutFilter<'_>> = rows
            .iter()
            .map(|(row, filter)| PutFilter {
                id: &row.id,
                screen: &row.screen,
                name: row.name.trim(),
                filter: if row.deleted { None } else { filter.as_ref() },
                deleted: row.deleted,
                updated_at: row.updated_at,
            })
            .collect();
        let body = serde_json::json!({ "p_rows": body }).to_string();
        let bytes = self.call(token, "put_saved_filters", body).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable put_saved_filters answer".into()))
    }

    /// A page of the account's saved filters after the cursor (`None`: from
    /// the start), oldest first.
    pub async fn saved_filters_since(
        &self,
        token: &Secret,
        after: Option<(&str, i64)>,
        limit: u32,
    ) -> Result<Vec<RemoteFilter>, IngestError> {
        let bytes = self
            .call(token, "saved_filters_since", cursor_body(after, limit))
            .await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable saved_filters_since page".into()))
    }

    /// [`IngestClient::put_hand_annotations`] with the account's token.
    pub async fn put_hand_annotations_as(
        &self,
        account: &impl TokenSource,
        rows: &[MarkRow],
    ) -> Result<usize, IngestError> {
        with_token(account, |token| async move {
            self.put_hand_annotations(&token, rows).await
        })
        .await
    }

    /// [`IngestClient::hand_annotations_since`] with the account's token.
    pub async fn hand_annotations_since_as(
        &self,
        account: &impl TokenSource,
        after: Option<(&str, i64)>,
        limit: u32,
    ) -> Result<Vec<RemoteMark>, IngestError> {
        with_token(account, |token| async move {
            self.hand_annotations_since(&token, after, limit).await
        })
        .await
    }

    /// [`IngestClient::put_saved_filters`] with the account's token.
    pub async fn put_saved_filters_as(
        &self,
        account: &impl TokenSource,
        rows: &[(FilterRow, Option<Value>)],
    ) -> Result<Vec<FilterPut>, IngestError> {
        with_token(account, |token| async move {
            self.put_saved_filters(&token, rows).await
        })
        .await
    }

    /// [`IngestClient::saved_filters_since`] with the account's token.
    pub async fn saved_filters_since_as(
        &self,
        account: &impl TokenSource,
        after: Option<(&str, i64)>,
        limit: u32,
    ) -> Result<Vec<RemoteFilter>, IngestError> {
        with_token(account, |token| async move {
            self.saved_filters_since(&token, after, limit).await
        })
        .await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    fn tag(tag: &str, updated_at: i64) -> MarkRow {
        MarkRow {
            kind: MarkKind::Tag,
            hand_key: "k1".into(),
            tag: tag.into(),
            note: None,
            deleted: false,
            updated_at,
        }
    }

    #[test]
    fn a_mark_out_of_the_servers_bounds_does_not_fit() {
        assert!(mark_fits(&tag("Review", NOW), NOW));
        assert!(!mark_fits(&tag("  two  spaces", NOW), NOW));
        assert!(!mark_fits(&tag(&"x".repeat(41), NOW), NOW));
        assert!(!mark_fits(&tag("Review", 1_000), NOW), "before 2020");
        assert!(
            !mark_fits(&tag("Review", NOW + MAX_AHEAD_MS), NOW),
            "a day ahead"
        );
        let mut row = tag("Review", NOW);
        row.hand_key = "k".repeat(201);
        assert!(!mark_fits(&row, NOW));
        let note = |text: Option<&str>, deleted: bool| MarkRow {
            kind: MarkKind::Note,
            hand_key: "k1".into(),
            tag: String::new(),
            note: text.map(str::to_owned),
            deleted,
            updated_at: NOW,
        };
        assert!(mark_fits(&note(Some("fold the river"), false), NOW));
        assert!(mark_fits(&note(None, true), NOW));
        assert!(!mark_fits(&note(Some("   "), false), NOW));
        assert!(mark_fits(&note(Some(&"é".repeat(10_000)), false), NOW));
        assert!(!mark_fits(&note(Some(&"é".repeat(10_001)), false), NOW));
    }

    #[test]
    fn a_filter_is_measured_as_postgres_writes_it() {
        let value: Value = serde_json::from_str(r#"{"a":1,"b":[1,2],"c":{"d":"x"}}"#).unwrap();
        assert_eq!(
            jsonb_text_len(&value),
            r#"{"a": 1, "b": [1, 2], "c": {"d": "x"}}"#.len()
        );
        let row = |filter: &str| FilterRow {
            id: "00000000-0000-4000-8000-000000000001".into(),
            screen: "hands".into(),
            name: "Mine".into(),
            filter: Some(filter.into()),
            deleted: false,
            updated_at: NOW,
        };
        assert!(filter_body(&row(r#"{"tags":["Review"]}"#), NOW).is_some());
        assert!(filter_body(&row("[1]"), NOW).is_none(), "not an object");
        let big = format!(r#"{{"x":"{}"}}"#, "y".repeat(FILTER_MAX_BYTES));
        assert!(filter_body(&row(&big), NOW).is_none(), "over 16 KiB");
        let mut other = row("{}");
        other.screen = "players".into();
        assert!(
            filter_body(&other, NOW).is_none(),
            "a screen the server lacks"
        );
        let mut tomb = row("{}");
        tomb.deleted = true;
        tomb.filter = None;
        assert_eq!(filter_body(&tomb, NOW), Some(None));
    }
}
