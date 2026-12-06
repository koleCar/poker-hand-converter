//! (AoF tracker AT3, docs/AOF-TRACKER.md §3, §9.4) The equilibrium tables
//! the desktop's All-in or Fold tracker uses, read from `public.aof_tables`
//! (`20271205090000_aof_tables.sql`) with the account's own token. Row level
//! security lets an admin and an approved Pro account read a row
//! (`has_aof_access`, `20271206120000_aof_access.sql`); anyone else gets none.
//!
//! Two reads, each one `GET /rest/v1/aof_tables`:
//!
//! 1. our equilibria: `kind = 'table'` and `data->>source = 'solve'` (GTO
//!    Wizard's sets and the chip-EV evaluations stay on the web);
//! 2. every rewards summary: `kind = 'rewards'`.
//!
//! The documents come back whole, as the server holds them (`jsonb`); the
//! caller checks and keeps them (`rail_store::aof`).

use serde::Deserialize;
use serde_json::Value;

use super::{IngestClient, IngestError, TokenSource, with_token};
use crate::auth::Secret;

/// The columns read.
pub const AOF_TABLE_COLUMNS: &str = "id,kind,label,data,updated_at";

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

impl AofTableRow {
    /// `updated_at` in ms; `None` when it does not read (the server writes
    /// UTC, `+00:00`).
    pub fn updated_at_ms(&self) -> Option<i64> {
        let text = self.updated_at.trim();
        let utc = text
            .strip_suffix("+00:00")
            .or_else(|| text.strip_suffix("+00"))
            .map_or_else(|| text.to_owned(), |base| format!("{base}Z"));
        rail_store::time::ms_from_iso(&utc)
    }
}

/// The two reads' filters.
const FILTERS: [&[(&str, &str)]; 2] = [
    &[("kind", "eq.table"), ("data->>source", "eq.solve")],
    &[("kind", "eq.rewards")],
];

impl IngestClient {
    /// Our equilibrium table sets and every rewards summary the account may
    /// read (none without AoF access), table sets first, each by id.
    pub async fn aof_tables(&self, token: &Secret) -> Result<Vec<AofTableRow>, IngestError> {
        let mut rows = Vec::new();
        for filters in FILTERS {
            let mut url = self
                .rest_base
                .join("aof_tables")
                .unwrap_or_else(|_| self.rest_base.clone());
            {
                let mut query = url.query_pairs_mut();
                query.append_pair("select", AOF_TABLE_COLUMNS);
                for (column, filter) in filters {
                    query.append_pair(column, filter);
                }
                query.append_pair("order", "id");
            }
            let bytes = self.send(token, self.http.get(url)).await?;
            let page: Vec<AofTableRow> = serde_json::from_slice(&bytes)
                .map_err(|_| IngestError::Transient("unreadable aof_tables page".into()))?;
            rows.extend(page);
        }
        Ok(rows)
    }

    /// [`IngestClient::aof_tables`] with the account's token (one refresh
    /// and retry after a `401`).
    pub async fn aof_tables_as(
        &self,
        account: &impl TokenSource,
    ) -> Result<Vec<AofTableRow>, IngestError> {
        with_token(
            account,
            |token| async move { self.aof_tables(&token).await },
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
