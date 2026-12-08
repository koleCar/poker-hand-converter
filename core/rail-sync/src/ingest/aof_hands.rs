//! (AoF sync S2, docs/AOF-SYNC.md) The account's GG All-in or Fold hands,
//! kept on the server in `public.aof_hands` apart from `hands`
//! (`20271207090000_aof_hands.sql`), under RLS with the account's token:
//!
//! 1. `aof_hands_put(p_rows, p_origin)` - a batch of the app's AoF hands, the
//!    rows and answer of `ingest_hands` (at most 500 hands and 8 MiB a call,
//!    [`super::Batch`]), no folder; a hand that is not an AoF hand is
//!    refused `not-aof`; idempotent (a stored hand is a duplicate);
//! 2. `aof_hands_since(p_after_seq, p_limit)` - a page of the account's AoF
//!    keys by `seq` (rows older than a minute); the last row's `seq` is the
//!    next cursor;
//! 3. `aof_hands_get(p_keys)` - at most [`AOF_KEYS_PER_GET`] of them as
//!    stored: the PHF, or the standard text and the columns a text-only row
//!    is restored from (read each with [`super::RemoteHand::into_phf`]).
//!
//! The pull's two reads are gated `desktop_sync` like `hands_since`; the
//! put refuses a desktop batch with `PT402` as `ingest_hands` does.

use serde::Deserialize;

use super::{
    Batch, IngestClient, IngestError, IngestReport, RemoteHand, TokenSource, report_of, with_token,
};
use crate::auth::Secret;

/// Keys per `aof_hands_get` call (the server's limit).
pub const AOF_KEYS_PER_GET: usize = 200;

/// One row of `aof_hands_since`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct RemoteAofKey {
    /// The cursor.
    pub seq: i64,
    pub created_at: String,
    /// `ggpoker:AF<digits>`.
    pub hand_key: String,
}

impl IngestClient {
    /// Send one batch of AoF hands (origin `desktop`).
    pub async fn aof_hands_put(
        &self,
        token: &Secret,
        batch: &Batch,
    ) -> Result<IngestReport, IngestError> {
        let bytes = self.call(token, "aof_hands_put", batch.aof_body()).await?;
        report_of(&bytes, batch)
    }

    /// A page of the account's AoF keys after `after_seq` (`None`: from
    /// the start), by `seq`.
    pub async fn aof_hands_since(
        &self,
        token: &Secret,
        after_seq: Option<i64>,
        limit: u32,
    ) -> Result<Vec<RemoteAofKey>, IngestError> {
        let body = serde_json::json!({ "p_after_seq": after_seq, "p_limit": limit }).to_string();
        let bytes = self.call(token, "aof_hands_since", body).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable aof_hands_since page".into()))
    }

    /// These AoF hands of the account (at most [`AOF_KEYS_PER_GET`]), as
    /// stored.
    pub async fn aof_hands_get(
        &self,
        token: &Secret,
        keys: &[String],
    ) -> Result<Vec<RemoteHand>, IngestError> {
        if keys.is_empty() {
            return Ok(Vec::new());
        }
        if keys.len() > AOF_KEYS_PER_GET {
            return Err(IngestError::Refused {
                status: 0,
                code: "too-many-keys".into(),
            });
        }
        let body = serde_json::json!({ "p_keys": keys }).to_string();
        let bytes = self.call(token, "aof_hands_get", body).await?;
        serde_json::from_slice(&bytes)
            .map_err(|_| IngestError::Transient("unreadable aof_hands_get page".into()))
    }

    /// [`IngestClient::aof_hands_put`] with the account's token.
    pub async fn aof_hands_put_as(
        &self,
        account: &impl TokenSource,
        batch: &Batch,
    ) -> Result<IngestReport, IngestError> {
        with_token(account, |token| async move {
            self.aof_hands_put(&token, batch).await
        })
        .await
    }

    /// [`IngestClient::aof_hands_since`] with the account's token.
    pub async fn aof_hands_since_as(
        &self,
        account: &impl TokenSource,
        after_seq: Option<i64>,
        limit: u32,
    ) -> Result<Vec<RemoteAofKey>, IngestError> {
        with_token(account, |token| async move {
            self.aof_hands_since(&token, after_seq, limit).await
        })
        .await
    }

    /// [`IngestClient::aof_hands_get`] with the account's token.
    pub async fn aof_hands_get_as(
        &self,
        account: &impl TokenSource,
        keys: &[String],
    ) -> Result<Vec<RemoteHand>, IngestError> {
        with_token(account, |token| async move {
            self.aof_hands_get(&token, keys).await
        })
        .await
    }
}
