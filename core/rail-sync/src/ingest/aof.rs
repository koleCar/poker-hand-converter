//! (AoF tracker AT3, docs/AOF-TRACKER.md §3, §9.4) The equilibrium tables
//! the desktop's All-in or Fold tracker uses, read from `public.aof_tables`
//! (`20271205090000_aof_tables.sql`) with the account's own token. Row level
//! security lets an admin and an approved Pro account read a row
//! (`has_aof_access`, `20271206120000_aof_access.sql`); anyone else gets none.
//!
//! A download is three reads, each one `GET /rest/v1/aof_tables`:
//!
//! 1. our equilibria: `kind = 'table'` and `data->>source = 'solve'` (GTO
//!    Wizard's sets and the chip-EV evaluations stay on the web), without
//!    the jackpot grid's points (`data->jackpotGrid` set);
//! 2. every rewards summary: `kind = 'rewards'`;
//! 3. the jackpot grid's points, listed without their documents (a few
//!    dozen of ~200 KB each): what the All-in or Fold view's rows need
//!    ([`AOF_GRID_COLUMNS`]).
//!
//! A grid point's document is read on its own when the view asks for it
//! ([`IngestClient::aof_table`]). The documents come back whole, as the
//! server holds them (`jsonb`); the caller checks and keeps them
//! (`rail_store::aof`).

use serde::Deserialize;
use serde_json::Value;

use super::{IngestClient, IngestError, TokenSource, with_token};
use crate::auth::Secret;

/// The columns read.
pub const AOF_TABLE_COLUMNS: &str = "id,kind,label,data,updated_at";

/// The columns of a jackpot grid's point as listed: the row's facts the
/// view needs, read out of the document by the server (`@rail/ui/aof`'s
/// `AofRow`, the web's `aofRows`).
pub const AOF_GRID_COLUMNS: &str = "id,kind,label,updated_at,players:data->game->players,\
source:data->>source,stake:data->game->stake,grid:data->jackpotGrid";

/// One row of `public.aof_tables`.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct AofTableRow {
    pub id: String,
    /// `table` or `rewards`.
    pub kind: String,
    pub label: String,
    /// The document: a `rail-aof/1` table set or a `rail-aof-rewards/1`
    /// summary.
    pub data: Value,
    /// As the server wrote it (`timestamptz`).
    pub updated_at: String,
}

/// `updated_at` in ms; `None` when it does not read (the server writes
/// UTC, `+00:00`).
fn ms_of(updated_at: &str) -> Option<i64> {
    let text = updated_at.trim();
    let utc = text
        .strip_suffix("+00:00")
        .or_else(|| text.strip_suffix("+00"))
        .map_or_else(|| text.to_owned(), |base| format!("{base}Z"));
    rail_store::time::ms_from_iso(&utc)
}

impl AofTableRow {
    /// `updated_at` in ms; `None` when it does not read (the server writes
    /// UTC, `+00:00`).
    pub fn updated_at_ms(&self) -> Option<i64> {
        ms_of(&self.updated_at)
    }
}

/// One point of a jackpot grid as listed ([`AOF_GRID_COLUMNS`]): a table
/// set solved again at another AoF Jackpot pool, without its document.
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct AofGridRow {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub updated_at: String,
    /// `game.players`, `source`, `game.stake` and `jackpotGrid` as served
    /// (`null` where the document has none).
    #[serde(default)]
    pub players: Value,
    #[serde(default)]
    pub source: Value,
    #[serde(default)]
    pub stake: Value,
    #[serde(default)]
    pub grid: Value,
}

impl AofGridRow {
    /// `updated_at` in ms, as [`AofTableRow::updated_at_ms`].
    pub fn updated_at_ms(&self) -> Option<i64> {
        ms_of(&self.updated_at)
    }
}

/// One download: our equilibria and the rewards summaries with their
/// documents, the jackpot grid's points listed.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct AofTables {
    /// Table sets first, then the rewards summaries, each by id.
    pub rows: Vec<AofTableRow>,
    /// By id.
    pub grid: Vec<AofGridRow>,
}

/// The documents' reads' filters: our equilibria without the grid's
/// points, then the rewards.
const FILTERS: [&[(&str, &str)]; 2] = [
    &[
        ("kind", "eq.table"),
        ("data->>source", "eq.solve"),
        ("data->jackpotGrid", "is.null"),
    ],
    &[("kind", "eq.rewards")],
];

/// The grid's list's filter.
const GRID_FILTER: &[(&str, &str)] = &[
    ("kind", "eq.table"),
    ("data->>source", "eq.solve"),
    ("data->jackpotGrid", "not.is.null"),
];

impl IngestClient {
    /// One read of `aof_tables`: `columns` of the rows `filters` keep, by id.
    async fn aof_read<T: serde::de::DeserializeOwned>(
        &self,
        token: &Secret,
        columns: &str,
        filters: &[(&str, &str)],
    ) -> Result<Vec<T>, IngestError> {
        let mut url = self
            .rest_base
            .join("aof_tables")
            .unwrap_or_else(|_| self.rest_base.clone());
        {
            let mut query = url.query_pairs_mut();
            query.append_pair("select", columns);
            for (column, filter) in filters {
                query.append_pair(column, filter);
            }
            query.append_pair("order", "id");
        }
        let bytes = self.send(token, self.http.get(url)).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable aof_tables page".into()))
    }

    /// Our equilibrium table sets and every rewards summary the account may
    /// read, with their documents, and the jackpot grid's points listed
    /// (none of it without AoF access).
    pub async fn aof_tables(&self, token: &Secret) -> Result<AofTables, IngestError> {
        let mut rows = Vec::new();
        for filters in FILTERS {
            rows.extend(
                self.aof_read::<AofTableRow>(token, AOF_TABLE_COLUMNS, filters)
                    .await?,
            );
        }
        let grid = self.aof_read(token, AOF_GRID_COLUMNS, GRID_FILTER).await?;
        Ok(AofTables { rows, grid })
    }

    /// [`IngestClient::aof_tables`] with the account's token (one refresh
    /// and retry after a `401`).
    pub async fn aof_tables_as(
        &self,
        account: &impl TokenSource,
    ) -> Result<AofTables, IngestError> {
        with_token(
            account,
            |token| async move { self.aof_tables(&token).await },
        )
        .await
    }

    /// One row with its document (a jackpot grid's point the view asks
    /// for); `None` when the server serves no such row to this account.
    pub async fn aof_table(
        &self,
        token: &Secret,
        id: &str,
    ) -> Result<Option<AofTableRow>, IngestError> {
        let filter = format!("eq.{id}");
        let rows: Vec<AofTableRow> = self
            .aof_read(token, AOF_TABLE_COLUMNS, &[("id", filter.as_str())])
            .await?;
        Ok(rows.into_iter().find(|row| row.id == id))
    }

    /// [`IngestClient::aof_table`] with the account's token (one refresh
    /// and retry after a `401`).
    pub async fn aof_table_as(
        &self,
        account: &impl TokenSource,
        id: &str,
    ) -> Result<Option<AofTableRow>, IngestError> {
        with_token(
            account,
            |token| async move { self.aof_table(&token, id).await },
        )
        .await
    }
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    fn row(updated_at: &str) -> AofTableRow {
        AofTableRow {
            id: "x".into(),
            kind: "table".into(),
            label: "X".into(),
            data: Value::Null,
            updated_at: updated_at.into(),
        }
    }

    #[test]
    fn the_servers_timestamps_read_as_ms() {
        let at = rail_store::time::ms_from_iso("2026-12-05T22:41:00.123Z").unwrap();
        assert_eq!(
            row("2026-12-05T22:41:00.123456+00:00").updated_at_ms(),
            Some(at)
        );
        assert_eq!(row("2026-12-05T22:41:00.123Z").updated_at_ms(), Some(at));
        assert_eq!(
            row("2026-12-05T22:41:00+00").updated_at_ms(),
            Some(at - 123)
        );
        assert_eq!(row("2026-12-05T23:41:00+01:00").updated_at_ms(), None);
        assert_eq!(row("yesterday").updated_at_ms(), None);
    }
}
