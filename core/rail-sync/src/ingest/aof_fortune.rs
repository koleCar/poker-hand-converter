//! (AoF S4) The Fortune wins entered by hand on the server
//! (`supabase/migrations/20271207100000_aof_fortune.sql`), under RLS with
//! the account's token, as the saved filters (`marks.rs`):
//!
//! 1. `put_aof_fortune(p_rows)` - this computer's changed wins, tombstones
//!    included; the server keeps each only when it is newer (`updatedAt`)
//!    than its own. Validated whole: one row out of bounds refuses the call
//!    (`22023`), an account at its cap one that would add rows (`53400`);
//! 2. `aof_fortune_since(p_after_at, p_after_seq, p_limit)` - the account's
//!    wins by keyset cursor `(synced_at, seq)`, oldest first, rows at least
//!    a minute old.
//!
//! [`fortune_fits`] holds the server's bounds, so a win it would refuse is
//! parked before it is sent and never refuses its batch.

use rail_store::FortuneSyncRow;
use serde::{Deserialize, Serialize};

use super::{IngestClient, IngestError, TokenSource, is_uuid, with_token};
use crate::auth::Secret;

/// Rows per `put_aof_fortune` call (the server's limit).
pub const FORTUNE_ROWS_PER_PUT: usize = 200;
/// Rows per page of the pull (the server's limit).
pub const FORTUNE_ROWS_PER_PAGE: u32 = 1000;
/// The largest win the server takes, cents.
pub const FORTUNE_MAX_CENTS: i64 = 100_000_000;
/// The longest note the server takes, characters.
pub const FORTUNE_NOTE_MAX_CHARS: usize = 200;

/// The earliest time the server takes (2020-01-01).
const MIN_AT: i64 = 1_577_836_800_000;
/// How far ahead of the server's clock a time may be.
const MAX_AHEAD_MS: i64 = 86_400_000;

fn time_fits(at: i64, now_ms: i64) -> bool {
    // A margin under the server's day: the clocks differ.
    (MIN_AT..now_ms.saturating_add(MAX_AHEAD_MS - 3_600_000)).contains(&at)
}

/// Whether `put_aof_fortune` takes `row` (its bounds, at `now_ms`).
pub fn fortune_fits(row: &FortuneSyncRow, now_ms: i64) -> bool {
    let currency = row.currency.len() == 3 && row.currency.bytes().all(|b| b.is_ascii_uppercase());
    // The server's `^[0-9.]+/[0-9.]+ <currency>$`.
    let stake = (5..=40).contains(&row.stake.chars().count())
        && row.stake.split_once(' ').is_some_and(|(blinds, c)| {
            c == row.currency
                && blinds.split_once('/').is_some_and(|(sb, bb)| {
                    [sb, bb].iter().all(|part| {
                        !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit() || b == b'.')
                    })
                })
        });
    let note = row
        .note
        .as_deref()
        .is_none_or(|note| note.trim().chars().count() <= FORTUNE_NOTE_MAX_CHARS);
    is_uuid(&row.id)
        && (1..=FORTUNE_MAX_CENTS).contains(&row.amount)
        && currency
        && stake
        && note
        && time_fits(row.won_at, now_ms)
        && time_fits(row.created_at, now_ms)
        && time_fits(row.updated_at, now_ms)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PutWin<'a> {
    id: &'a str,
    won_at: i64,
    amount: i64,
    currency: &'a str,
    stake: &'a str,
    note: Option<&'a str>,
    created_at: i64,
    deleted: bool,
    updated_at: i64,
}

/// What the server did with one win sent.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct FortunePut {
    pub id: String,
    /// `false`: the server's row was as new or newer (the pull brings it).
    pub applied: bool,
    pub deleted: bool,
}

/// One row of `aof_fortune_since`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RemoteFortune {
    pub id: String,
    pub won_at: i64,
    pub amount: i64,
    pub currency: String,
    pub stake: String,
    #[serde(default)]
    pub note: Option<String>,
    pub created_at: i64,
    pub deleted: bool,
    pub updated_at: i64,
    /// As the server wrote it: passed back unchanged as the cursor.
    pub synced_at: String,
    pub seq: i64,
}

impl RemoteFortune {
    /// As the store takes it.
    pub fn into_row(self) -> FortuneSyncRow {
        FortuneSyncRow {
            id: self.id,
            won_at: self.won_at,
            amount: self.amount,
            currency: self.currency,
            stake: self.stake,
            note: self.note,
            created_at: self.created_at,
            deleted: self.deleted,
            updated_at: self.updated_at,
        }
    }
}

impl IngestClient {
    /// Send up to [`FORTUNE_ROWS_PER_PUT`] Fortune wins.
    pub async fn put_aof_fortune(
        &self,
        token: &Secret,
        rows: &[FortuneSyncRow],
    ) -> Result<Vec<FortunePut>, IngestError> {
        if rows.is_empty() {
            return Ok(Vec::new());
        }
        if rows.len() > FORTUNE_ROWS_PER_PUT {
            return Err(IngestError::Refused {
                status: 0,
                code: "too-many".into(),
            });
        }
        let body: Vec<PutWin<'_>> = rows
            .iter()
            .map(|row| PutWin {
                id: &row.id,
                won_at: row.won_at,
                amount: row.amount,
                currency: &row.currency,
                stake: &row.stake,
                note: row.note.as_deref(),
                created_at: row.created_at,
                deleted: row.deleted,
                updated_at: row.updated_at,
            })
            .collect();
        let body = serde_json::json!({ "p_rows": body }).to_string();
        let bytes = self.call(token, "put_aof_fortune", body).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable put_aof_fortune answer".into()))
    }

    /// A page of the account's Fortune wins after the cursor (`None`: from
    /// the start), oldest first.
    pub async fn aof_fortune_since(
        &self,
        token: &Secret,
        after: Option<(&str, i64)>,
        limit: u32,
    ) -> Result<Vec<RemoteFortune>, IngestError> {
        let body = serde_json::json!({
            "p_after_at": after.map(|(at, _)| at),
            "p_after_seq": after.map(|(_, seq)| seq),
            "p_limit": limit,
        })
        .to_string();
        let bytes = self.call(token, "aof_fortune_since", body).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable aof_fortune_since page".into()))
    }

    /// [`IngestClient::put_aof_fortune`] with the account's token.
    pub async fn put_aof_fortune_as(
        &self,
        account: &impl TokenSource,
        rows: &[FortuneSyncRow],
    ) -> Result<Vec<FortunePut>, IngestError> {
        with_token(account, |token| async move {
            self.put_aof_fortune(&token, rows).await
        })
        .await
    }

    /// [`IngestClient::aof_fortune_since`] with the account's token.
    pub async fn aof_fortune_since_as(
        &self,
        account: &impl TokenSource,
        after: Option<(&str, i64)>,
        limit: u32,
    ) -> Result<Vec<RemoteFortune>, IngestError> {
        with_token(account, |token| async move {
            self.aof_fortune_since(&token, after, limit).await
        })
        .await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    fn row() -> FortuneSyncRow {
        FortuneSyncRow {
            id: "00000000-0000-4000-8000-0000000000a1".into(),
            won_at: NOW - 1000,
            amount: 1250,
            currency: "USD".into(),
            stake: "0.5/1 USD".into(),
            note: None,
            created_at: NOW - 1000,
            deleted: false,
            updated_at: NOW,
        }
    }

    #[test]
    fn the_servers_bounds() {
        assert!(fortune_fits(&row(), NOW));
        assert!(!fortune_fits(&FortuneSyncRow { amount: 0, ..row() }, NOW));
        assert!(!fortune_fits(
            &FortuneSyncRow {
                stake: "0.5/1 EUR".into(),
                ..row()
            },
            NOW
        ));
        assert!(!fortune_fits(
            &FortuneSyncRow {
                id: "7".into(),
                ..row()
            },
            NOW
        ));
        assert!(!fortune_fits(
            &FortuneSyncRow {
                note: Some("x".repeat(201)),
                ..row()
            },
            NOW
        ));
        assert!(!fortune_fits(
            &FortuneSyncRow {
                updated_at: 5,
                ..row()
            },
            NOW
        ));
    }

    #[test]
    fn a_win_travels_in_camel_case() {
        let body = serde_json::to_value(PutWin {
            id: "x",
            won_at: 1,
            amount: 2,
            currency: "USD",
            stake: "0.5/1 USD",
            note: None,
            created_at: 3,
            deleted: false,
            updated_at: 4,
        })
        .unwrap();
        assert_eq!(body["wonAt"], 1);
        assert_eq!(body["createdAt"], 3);
        assert_eq!(body["updatedAt"], 4);
        let page: Vec<RemoteFortune> = serde_json::from_str(
            r#"[{"id":"x","won_at":1,"amount":2,"currency":"USD","stake":"0.5/1 USD","note":null,
                "created_at":3,"deleted":false,"updated_at":4,"synced_at":"2026-12-07T10:00:00+00:00","seq":9}]"#,
        )
        .unwrap();
        assert_eq!(page[0].clone().into_row().amount, 2);
    }
}
