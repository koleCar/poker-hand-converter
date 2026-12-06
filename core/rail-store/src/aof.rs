//! The All-in or Fold tracker's tables (store version 35, docs/AOF-TRACKER.md
//! §2-§3): GG All-in or Fold hands kept apart from the normal tracking.
//!
//! - **The split.** [`crate::ImportBatch::from_conversion`] puts every hand
//!   [`rail_aof::hh::is_aof`] accepts (an `AF` + digits id, read by GG's parser
//!   or the generic reader) into the batch's `aof` list as a [`PreparedAof`],
//!   never into `hands`. The writer stores it here in the batch's transaction,
//!   with the file's offset ([`insert`]), deduplicated by `hand_key`. The
//!   tombstones of deleted hands (`deleted_hands`) are not read: an AoF hand
//!   moved out of `hands` by [`move_step`] left one there, and the same file
//!   read again must still bring it here.
//! - **The key** is `ggpoker:<id>` whoever read the hand, so a hand an older
//!   build keyed `standard:AF…` and the GG parser's `ggpoker:AF…` are one.
//! - **Never synced**: nothing here enters `outbox`; `rail-sync` reads none
//!   of it; the pull does not store an AoF hand the server still serves
//!   ([`crate::WriterHandle::import_pulled`]).
//! - **The move** ([`move_step`], a step of the background pass): the AF
//!   hands an earlier build stored in `hands` come here, [`MOVE_PAGE`] a
//!   transaction, each page's AoF rows and its deletion from `hands`
//!   (through [`crate::delete`]: statistics taken back exactly, the
//!   account's copy owed its deletion) in one transaction. When none is left
//!   `kv` `aof.moved_at` is set and the step is skipped from then on.
//! - **The equilibrium tables** (`aof_table_sets`, AT3): the documents of
//!   `public.aof_tables` the app downloads with the admin's token
//!   ([`WriterHandle::aof_store_downloaded`]). Each is checked with
//!   [`rail_aof::doc`] before it is kept (one that fails is dropped and
//!   logged, and a copy kept from before stays); the store then holds what
//!   the server serves: an id the server no longer serves goes. `stake` is
//!   the stake key ([`rail_aof::stakes::stake_key`], `0.5/1 USD`), `players`
//!   a table set's `game.players` (none for rewards), `data` the document as
//!   served (compact JSON). `kv` `aof.tables_fetched_at` is when the last
//!   download was stored.
//! - **The pool and its answers** (AT4-AT5): every decision of a stake and
//!   table size for [`rail_aof::pool`] ([`Reader::aof_pool_decisions`]), the
//!   hands' mark that says when an answer is out of date
//!   ([`Reader::aof_data_mark`]), the stake's table sets with their
//!   documents ([`Reader::aof_table_docs`]), and the cached answers
//!   (`aof_results`, [`Reader::aof_result`],
//!   [`WriterHandle::aof_store_result`]).
//! - **Our play and results** (AT6): our hands at a stake with our decision
//!   for [`rail_aof::me`] ([`Reader::aof_me_hands`]), the all-in EVs of our
//!   all-in showdowns, cached per hand in `aof_results`
//!   ([`aof_fill_all_in_evs`]), and the Fortune wins entered by hand
//!   (`aof_fortune`: [`Reader::aof_fortune`],
//!   [`WriterHandle::aof_fortune_add`], [`WriterHandle::aof_fortune_delete`]).

use std::collections::BTreeMap;

use rail_aof::hh::{self, AofHand};
use rail_aof::me::{FortuneWin, HeroAllInEv, MeDecision, MeHand};
use rail_core::phf::PhfHand;
use rusqlite::{Connection, OptionalExtension, params};

use crate::batch::{ZSTD_LEVEL, decompress_phf};
use crate::error::{Error, Result};
use crate::read::Reader;
use crate::stats::{kv_get, kv_set};
use crate::writer::WriterHandle;

/// `kv`: when the move of the AF hands out of `hands` finished (ms).
pub const KV_MOVED_AT: &str = "aof.moved_at";

/// `kv`: when the last download of the equilibrium tables was stored (ms).
pub const KV_TABLES_FETCHED_AT: &str = "aof.tables_fetched_at";

/// Hands moved out of `hands` per transaction (the delete path's page: the
/// app deletes a selection 500 a call).
pub const MOVE_PAGE: usize = 500;

/// Whether `hand` is a GG All-in or Fold hand: it goes to the AoF tables.
pub fn is_aof(hand: &PhfHand) -> bool {
    hh::is_aof(hand)
}

/// Whether a store key (`<site>:<id>`) is an AoF hand's.
pub fn is_aof_key(hand_key: &str) -> bool {
    hand_key
        .split_once(':')
        .is_some_and(|(site, id)| hh::is_aof_id(site, id))
}

/// The AoF tables' key of a hand id: `ggpoker:<id>`.
pub fn aof_key(hand_id: &str) -> String {
    format!("ggpoker:{hand_id}")
}

/// One decision, ready for `aof_decisions`.
#[derive(Debug, Clone, PartialEq)]
pub struct PreparedDecision {
    pub node: String,
    pub position: Option<&'static str>,
    pub player: String,
    pub class: Option<u8>,
    /// `J` or `F`.
    pub act: &'static str,
    pub eff_bb: f64,
    pub on_tree: bool,
}

// `eff_bb` is a stack over a positive big blind (0 without one), never NaN.
impl Eq for PreparedDecision {}

/// One AoF hand, ready for `aof_hands` and `aof_decisions`: derived and
/// compressed on the producer's thread, like a [`crate::PreparedHand`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PreparedAof {
    /// `ggpoker:<id>` ([`aof_key`]).
    pub hand_key: String,
    pub site_hand_id: String,
    /// The time as printed, ms (the PHF's `playedAt`).
    pub played_at: Option<i64>,
    pub variant: &'static str,
    pub currency: String,
    pub small_blind: i64,
    pub big_blind: i64,
    pub table_name: Option<String>,
    /// Seats dealt in.
    pub players: u32,
    pub button_seat: Option<u32>,
    pub hero_position: Option<&'static str>,
    pub hero_net: Option<i64>,
    pub hero_contributed: Option<i64>,
    pub showdown: bool,
    pub jackpot: bool,
    pub hero_jackpot: bool,
    pub irregular: bool,
    /// The canonical PHF JSON, zstd-compressed (the replayer's).
    pub phf_zstd: Vec<u8>,
    pub phf_size: u64,
    pub decisions: Vec<PreparedDecision>,
}

impl PreparedAof {
    /// Derive and compress one AoF hand.
    pub fn from_phf(hand: &PhfHand) -> Result<Self> {
        let json = rail_core::canonical::to_canonical_json(hand)
            .map_err(|error| Error::Canonical(error.to_string()))?;
        let phf_zstd =
            zstd::bulk::compress(json.as_bytes(), ZSTD_LEVEL).map_err(Error::Compression)?;
        let size = u64::try_from(json.len()).map_err(|_| Error::OutOfRange("PHF size"))?;
        Self::with_phf(hand, phf_zstd, size)
    }

    /// The facts of `hand`, with its PHF already compressed (a stored one).
    fn with_phf(hand: &PhfHand, phf_zstd: Vec<u8>, phf_size: u64) -> Result<Self> {
        let facts: AofHand = hh::derive(hand);
        let decisions = facts
            .decisions
            .iter()
            .map(|d| PreparedDecision {
                node: d.node.clone(),
                position: d.position,
                player: d.player.clone(),
                class: d.class,
                act: if d.jam { "J" } else { "F" },
                eff_bb: d.eff_bb,
                on_tree: d.on_tree,
            })
            .collect();
        Ok(Self {
            hand_key: aof_key(&facts.hand_id),
            played_at: facts
                .played_at
                .as_deref()
                .and_then(crate::time::ms_from_iso),
            variant: hand.game.variant.as_str(),
            currency: facts.currency.clone(),
            small_blind: facts.small_blind,
            big_blind: facts.big_blind,
            table_name: facts.table.clone(),
            players: u32::try_from(facts.players()).map_err(|_| Error::OutOfRange("players"))?,
            button_seat: facts.button_seat,
            hero_position: facts.hero_position(),
            hero_net: facts.hero_net,
            hero_contributed: facts.hero_contributed,
            showdown: facts.showdown,
            jackpot: !facts.jackpot.is_empty(),
            hero_jackpot: facts.hero_jackpot(),
            irregular: facts.irregular,
            site_hand_id: facts.hand_id,
            phf_zstd,
            phf_size,
            decisions,
        })
    }
}

/// Store one AoF hand and its decisions unless its key is stored already.
/// Returns whether it was new. `tx` is the caller's transaction.
pub(crate) fn insert(
    tx: &Connection,
    hand: &PreparedAof,
    file_id: Option<i64>,
    imported_at: i64,
) -> Result<bool> {
    let inserted = tx
        .prepare_cached(
            "INSERT INTO aof_hands (hand_key, site_hand_id, played_at, variant, currency,
                                    small_blind, big_blind, table_name, players, button_seat,
                                    hero_position, hero_net, hero_contributed, showdown, jackpot,
                                    hero_jackpot, irregular, phf, phf_size, file_id, imported_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                     ?18, ?19, ?20, ?21)
             ON CONFLICT (hand_key) DO NOTHING",
        )?
        .execute(params![
            hand.hand_key,
            hand.site_hand_id,
            hand.played_at,
            hand.variant,
            hand.currency,
            hand.small_blind,
            hand.big_blind,
            hand.table_name,
            hand.players,
            hand.button_seat,
            hand.hero_position,
            hand.hero_net,
            hand.hero_contributed,
            hand.showdown,
            hand.jackpot,
            hand.hero_jackpot,
            hand.irregular,
            hand.phf_zstd,
            i64::try_from(hand.phf_size).map_err(|_| Error::OutOfRange("PHF size"))?,
            file_id,
            imported_at,
        ])?;
    if inserted == 0 {
        return Ok(false);
    }
    let mut decision = tx.prepare_cached(
        "INSERT INTO aof_decisions (hand_key, ord, node, position, player, class, act, eff_bb,
                                    on_tree)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
    )?;
    for (ord, d) in hand.decisions.iter().enumerate() {
        decision.execute(params![
            hand.hand_key,
            i64::try_from(ord).map_err(|_| Error::OutOfRange("decision"))?,
            d.node,
            d.position,
            d.player,
            d.class,
            d.act,
            d.eff_bb,
            d.on_tree,
        ])?;
    }
    Ok(true)
}

/// The keys of the AF hands in `hands`, in key order.
fn keys_in_hands(conn: &Connection) -> Result<Vec<String>> {
    let mut keys = Vec::new();
    // One GLOB per site: each is a range of the key's index.
    for pattern in ["ggpoker:AF[0-9]*", "standard:AF[0-9]*"] {
        let mut stmt =
            conn.prepare_cached("SELECT hand_key FROM hands WHERE hand_key GLOB ?1 ORDER BY 1")?;
        let rows = stmt.query_map([pattern], |row| row.get::<_, String>(0))?;
        for key in rows {
            let key = key?;
            if is_aof_key(&key) {
                keys.push(key);
            }
        }
    }
    Ok(keys)
}

/// What [`move_page`] did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Moved {
    /// Hands that left `hands`.
    pub moved: u64,
    /// Of them, hands newly stored in `aof_hands` (the rest were there
    /// already: the file was read again after the split).
    pub stored: u64,
    /// Of them, hands whose stored PHF could not be read: they left `hands`
    /// all the same, with nothing stored here (logged).
    pub unreadable: u64,
}

/// Move up to `limit` AF hands from `hands` to the AoF tables in the
/// caller's transaction: their AoF rows stored, then the hands deleted
/// through the delete path, the account's copy owed its deletion. With none
/// left, sets `kv` [`KV_MOVED_AT`].
pub(crate) fn move_page(tx: &Connection, limit: usize, at_ms: i64) -> Result<Moved> {
    let mut keys = keys_in_hands(tx)?;
    let mut moved = Moved::default();
    if keys.is_empty() {
        kv_set(tx, KV_MOVED_AT, &at_ms.to_string())?;
        return Ok(moved);
    }
    keys.truncate(limit);
    {
        let mut read = tx.prepare_cached(
            "SELECT phf, phf_size, file_id, imported_at FROM hands WHERE hand_key = ?1",
        )?;
        for key in &keys {
            let (blob, size, file_id, imported_at): (Vec<u8>, i64, Option<i64>, i64) = read
                .query_row([key], |row| {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
                })?;
            let size = u64::try_from(size).map_err(|_| Error::OutOfRange("PHF size"))?;
            let hand = decompress_phf(&blob, size).and_then(|json| {
                serde_json::from_str::<PhfHand>(&json)
                    .map_err(|error| Error::Corrupt(format!("stored PHF: {error}")))
            });
            match hand {
                Ok(hand) => {
                    let prepared = PreparedAof::with_phf(&hand, blob, size)?;
                    if insert(tx, &prepared, file_id, imported_at)? {
                        moved.stored += 1;
                    }
                }
                Err(error) => {
                    log::warn!("AoF move: {key}: {error}; deleted from hands all the same");
                    moved.unreadable += 1;
                }
            }
        }
    }
    moved.moved = crate::delete::delete_hands(tx, &keys, at_ms, true)?;
    Ok(moved)
}

/// One step of the background pass: a page of the move, unless it is done.
/// `None` when there was nothing to move.
pub fn move_step(reader: &Reader, writer: &WriterHandle) -> Result<Option<usize>> {
    if reader.with(|conn| kv_get(conn, KV_MOVED_AT))?.is_some() {
        return Ok(None);
    }
    let moved = writer.write(|tx| move_page(tx, MOVE_PAGE, crate::time::now_ms()))?;
    if moved.moved > 0 {
        log::info!(
            "AoF: {} hands moved out of Hands ({} new in the AoF tables, {} unreadable)",
            moved.moved,
            moved.stored,
            moved.unreadable
        );
    }
    Ok((moved.moved > 0).then(|| usize::try_from(moved.moved).unwrap_or(usize::MAX)))
}

impl WriterHandle {
    /// Run the move to its end now (each page its own transaction) and
    /// return what it did; nothing when it is done already.
    pub fn move_aof_hands(&self) -> Result<Moved> {
        let mut total = Moved::default();
        loop {
            let page = self.write(|tx| {
                if kv_get(tx, KV_MOVED_AT)?.is_some() {
                    return Ok(Moved::default());
                }
                move_page(tx, MOVE_PAGE, crate::time::now_ms())
            })?;
            total.moved += page.moved;
            total.stored += page.stored;
            total.unreadable += page.unreadable;
            if page.moved == 0 {
                return Ok(total);
            }
        }
    }
}

/// The AoF tables' counts.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AofStatus {
    pub hands: u64,
    pub decisions: u64,
    /// Decisions on the 8 bb tree.
    pub on_tree: u64,
    /// When the AF hands left `hands` ([`KV_MOVED_AT`]), if they have.
    pub moved_at: Option<i64>,
}

/// One row of `aof_hands`, without the PHF.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofHandRow {
    pub hand_key: String,
    pub site_hand_id: String,
    pub played_at: Option<i64>,
    pub variant: String,
    pub currency: String,
    pub small_blind: i64,
    pub big_blind: i64,
    pub table_name: Option<String>,
    pub players: u32,
    pub button_seat: Option<u32>,
    pub hero_position: Option<String>,
    pub hero_net: Option<i64>,
    pub hero_contributed: Option<i64>,
    pub showdown: bool,
    pub jackpot: bool,
    pub hero_jackpot: bool,
    pub irregular: bool,
    pub imported_at: i64,
}

/// One row of `aof_decisions`.
#[derive(Debug, Clone, PartialEq)]
pub struct AofDecisionRow {
    pub ord: u32,
    pub node: String,
    pub position: Option<String>,
    pub player: String,
    pub class: Option<u8>,
    /// `J` or `F`.
    pub act: String,
    pub eff_bb: f64,
    pub on_tree: bool,
}

fn count(value: i64) -> Result<u64> {
    u64::try_from(value).map_err(|_| Error::OutOfRange("count"))
}

impl Reader {
    /// The AoF tables' counts.
    pub fn aof_status(&self) -> Result<AofStatus> {
        self.with(|conn| {
            let hands: i64 = conn.query_row("SELECT count(*) FROM aof_hands", [], |r| r.get(0))?;
            let (decisions, on_tree): (i64, i64) = conn.query_row(
                "SELECT count(*), coalesce(sum(on_tree), 0) FROM aof_decisions",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let moved_at = kv_get(conn, KV_MOVED_AT)?.and_then(|text| text.parse().ok());
            Ok(AofStatus {
                hands: count(hands)?,
                decisions: count(decisions)?,
                on_tree: count(on_tree)?,
                moved_at,
            })
        })
    }

    /// Up to `limit` AoF hands, newest first (by `played_at`, then key).
    pub fn aof_hands(&self, limit: u32) -> Result<Vec<AofHandRow>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT hand_key, site_hand_id, played_at, variant, currency, small_blind,
                        big_blind, table_name, players, button_seat, hero_position, hero_net,
                        hero_contributed, showdown, jackpot, hero_jackpot, irregular, imported_at
                 FROM aof_hands ORDER BY played_at DESC, hand_key DESC LIMIT ?1",
            )?;
            let rows = stmt
                .query_map([limit], |r| {
                    Ok(AofHandRow {
                        hand_key: r.get(0)?,
                        site_hand_id: r.get(1)?,
                        played_at: r.get(2)?,
                        variant: r.get(3)?,
                        currency: r.get(4)?,
                        small_blind: r.get(5)?,
                        big_blind: r.get(6)?,
                        table_name: r.get(7)?,
                        players: r.get(8)?,
                        button_seat: r.get(9)?,
                        hero_position: r.get(10)?,
                        hero_net: r.get(11)?,
                        hero_contributed: r.get(12)?,
                        showdown: r.get(13)?,
                        jackpot: r.get(14)?,
                        hero_jackpot: r.get(15)?,
                        irregular: r.get(16)?,
                        imported_at: r.get(17)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
    }

    /// A hand's decisions, in order.
    pub fn aof_decisions(&self, hand_key: &str) -> Result<Vec<AofDecisionRow>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT ord, node, position, player, class, act, eff_bb, on_tree
                 FROM aof_decisions WHERE hand_key = ?1 ORDER BY ord",
            )?;
            let rows = stmt
                .query_map([hand_key], |r| {
                    Ok(AofDecisionRow {
                        ord: r.get(0)?,
                        node: r.get(1)?,
                        position: r.get(2)?,
                        player: r.get(3)?,
                        class: r.get(4)?,
                        act: r.get(5)?,
                        eff_bb: r.get(6)?,
                        on_tree: r.get(7)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
    }

    /// A hand's canonical PHF JSON (the replayer's), if stored.
    pub fn aof_phf(&self, hand_key: &str) -> Result<Option<String>> {
        self.with(|conn| {
            let row: Option<(Vec<u8>, i64)> = conn
                .prepare_cached("SELECT phf, phf_size FROM aof_hands WHERE hand_key = ?1")?
                .query_row([hand_key], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?;
            row.map(|(blob, size)| {
                decompress_phf(
                    &blob,
                    u64::try_from(size).map_err(|_| Error::OutOfRange("PHF size"))?,
                )
            })
            .transpose()
        })
    }
}

// ------------------------------------------------- the equilibrium tables --

/// One document as `public.aof_tables` served it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DownloadedDoc {
    pub id: String,
    /// `table` or `rewards`.
    pub kind: String,
    pub label: String,
    /// The document, JSON.
    pub data: String,
    /// The row's `updated_at` (ms).
    pub updated_at: i64,
}

/// A document checked and ready for `aof_table_sets`.
#[derive(Debug, Clone, PartialEq, Eq)]
struct CheckedDoc {
    doc: DownloadedDoc,
    stake: Option<String>,
    players: Option<u32>,
}

/// Check one document ([`rail_aof::doc`]); why not, else.
fn check_doc(doc: DownloadedDoc) -> std::result::Result<CheckedDoc, (String, String)> {
    let facts = match doc.kind.as_str() {
        "table" => rail_aof::doc::check_table_set(&doc.data)
            .map(|facts| (facts.stake, Some(facts.players))),
        "rewards" => rail_aof::doc::check_rewards(&doc.data).map(|facts| (facts.stake, None)),
        other => Err(format!("kind {other:?}: not table or rewards")),
    };
    let facts = if doc.id.trim().is_empty() {
        Err("no id".to_owned())
    } else {
        facts
    };
    match facts {
        Ok((stake, players)) => Ok(CheckedDoc {
            doc,
            stake,
            players,
        }),
        Err(why) => Err((doc.id, why)),
    }
}

/// What [`WriterHandle::aof_store_downloaded`] did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TablesStored {
    /// Ids stored (new or replaced), in the order served.
    pub stored: Vec<String>,
    /// Ids dropped, with why (a copy kept from before stays).
    pub dropped: Vec<(String, String)>,
    /// Ids no longer served, removed.
    pub removed: Vec<String>,
}

impl WriterHandle {
    /// Keep a download of `public.aof_tables`: every document checked first
    /// (on this thread), the ones that pass stored over their old copies,
    /// the ids the server no longer serves removed, and `kv`
    /// [`KV_TABLES_FETCHED_AT`] set to `fetched_at`, in one transaction. A
    /// download of nothing at all removes nothing (it is more likely a
    /// server answering oddly than every table withdrawn).
    pub fn aof_store_downloaded(
        &self,
        docs: Vec<DownloadedDoc>,
        fetched_at: i64,
    ) -> Result<TablesStored> {
        let served: Vec<String> = docs.iter().map(|doc| doc.id.clone()).collect();
        let mut checked = Vec::new();
        let mut dropped = Vec::new();
        for doc in docs {
            match check_doc(doc) {
                Ok(doc) => checked.push(doc),
                Err((id, why)) => {
                    log::warn!("AoF tables: {id} dropped: {why}");
                    dropped.push((id, why));
                }
            }
        }
        let (stored, removed) = self.write(move |tx| {
            let mut stored = Vec::new();
            {
                let mut upsert = tx.prepare_cached(
                    "INSERT INTO aof_table_sets (id, kind, label, stake, players, data, updated_at,
                                                 fetched_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT (id) DO UPDATE SET
                       kind = excluded.kind, label = excluded.label, stake = excluded.stake,
                       players = excluded.players, data = excluded.data,
                       updated_at = excluded.updated_at, fetched_at = excluded.fetched_at",
                )?;
                for c in &checked {
                    upsert.execute(params![
                        c.doc.id,
                        c.doc.kind,
                        c.doc.label,
                        c.stake,
                        c.players,
                        c.doc.data,
                        c.doc.updated_at,
                        fetched_at,
                    ])?;
                    stored.push(c.doc.id.clone());
                }
            }
            let mut removed = Vec::new();
            if !served.is_empty() {
                let held: Vec<String> = tx
                    .prepare_cached("SELECT id FROM aof_table_sets ORDER BY id")?
                    .query_map([], |row| row.get(0))?
                    .collect::<rusqlite::Result<_>>()?;
                let mut delete = tx.prepare_cached("DELETE FROM aof_table_sets WHERE id = ?1")?;
                for id in held {
                    if !served.contains(&id) {
                        delete.execute([&id])?;
                        removed.push(id);
                    }
                }
            }
            kv_set(tx, KV_TABLES_FETCHED_AT, &fetched_at.to_string())?;
            Ok((stored, removed))
        })?;
        if !removed.is_empty() {
            log::info!("AoF tables: {} no longer served, removed", removed.len());
        }
        Ok(TablesStored {
            stored,
            dropped,
            removed,
        })
    }
}

/// One row of `aof_table_sets`, without its document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofTableSetRow {
    pub id: String,
    /// `table` or `rewards`.
    pub kind: String,
    pub label: String,
    /// The stake key (`0.5/1 USD`); `None` for a document without a stake.
    pub stake: Option<String>,
    /// A table set's size (3 or 4); `None` for rewards.
    pub players: Option<u32>,
    /// The document's size in bytes.
    pub bytes: u64,
    pub updated_at: i64,
    pub fetched_at: i64,
}

/// The AoF hands of one stake and table size (players dealt in).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofStakeCount {
    /// The stake key (`0.5/1 USD`).
    pub stake: String,
    pub currency: String,
    pub small_blind: i64,
    pub big_blind: i64,
    pub players: u32,
    pub hands: u64,
}

impl Reader {
    /// The equilibrium tables kept, without their documents: table sets
    /// first, then by stake, the larger table size first, then id.
    pub fn aof_table_sets(&self) -> Result<Vec<AofTableSetRow>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT id, kind, label, stake, players, length(CAST(data AS BLOB)), updated_at,
                        fetched_at
                 FROM aof_table_sets
                 ORDER BY kind = 'rewards', stake, players DESC, id",
            )?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, Option<String>>(3)?,
                        r.get::<_, Option<u32>>(4)?,
                        r.get::<_, i64>(5)?,
                        r.get::<_, i64>(6)?,
                        r.get::<_, i64>(7)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows.into_iter()
                .map(
                    |(id, kind, label, stake, players, bytes, updated_at, fetched_at)| {
                        Ok(AofTableSetRow {
                            id,
                            kind,
                            label,
                            stake,
                            players,
                            bytes: count(bytes)?,
                            updated_at,
                            fetched_at,
                        })
                    },
                )
                .collect()
        })
    }

    /// One kept document (JSON), if there is one by that id.
    pub fn aof_table_set(&self, id: &str) -> Result<Option<String>> {
        self.with(|conn| {
            Ok(conn
                .prepare_cached("SELECT data FROM aof_table_sets WHERE id = ?1")?
                .query_row([id], |r| r.get(0))
                .optional()?)
        })
    }

    /// When the last download of the tables was stored (ms), if ever.
    pub fn aof_tables_fetched_at(&self) -> Result<Option<i64>> {
        self.with(|conn| Ok(kv_get(conn, KV_TABLES_FETCHED_AT)?.and_then(|text| text.parse().ok())))
    }

    /// The AoF hands per stake and table size: the highest stake first, the
    /// larger table first.
    pub fn aof_stake_counts(&self) -> Result<Vec<AofStakeCount>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT currency, small_blind, big_blind, players, count(*)
                 FROM aof_hands
                 GROUP BY currency, big_blind, small_blind, players
                 ORDER BY big_blind DESC, small_blind DESC, currency, players DESC",
            )?;
            let rows = stmt
                .query_map([], |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, i64>(2)?,
                        r.get::<_, u32>(3)?,
                        r.get::<_, i64>(4)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows.into_iter()
                .map(|(currency, small_blind, big_blind, players, hands)| {
                    Ok(AofStakeCount {
                        stake: rail_aof::stakes::stake_key(small_blind, big_blind, &currency),
                        currency,
                        small_blind,
                        big_blind,
                        players,
                        hands: count(hands)?,
                    })
                })
                .collect()
        })
    }
}

// ---------------------------------------------- the pool and its answers --

/// The stake key's blinds and currency, or an error naming the key.
fn stake_parts(stake: &str) -> Result<(i64, i64, String)> {
    rail_aof::stakes::parse_stake_key(stake).ok_or(Error::OutOfRange("stake key"))
}

/// A kept equilibrium table set of one stake and table size, with its
/// document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofTableDoc {
    pub id: String,
    pub label: String,
    pub updated_at: i64,
    /// The `rail-aof/1` document (JSON).
    pub data: String,
}

/// A cached answer (`aof_results`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofResultRow {
    /// What the hands were when it was computed ([`Reader::aof_data_mark`]).
    pub data_mark: String,
    /// Which table and version it was computed against.
    pub table_version: String,
    /// The answer (JSON).
    pub result: String,
    pub computed_at: i64,
}

impl Reader {
    /// Every preflop decision of the AoF hands at a stake (its key,
    /// `0.5/1 USD`) dealt to `players`, for the pool
    /// ([`rail_aof::pool::analyse`]), oldest hand first. A decision is the
    /// hero's when it is at the hand's hero position (each position acts
    /// once), or, without one, when its player is `Hero`.
    pub fn aof_pool_decisions(
        &self,
        stake: &str,
        players: u32,
    ) -> Result<Vec<rail_aof::pool::PoolDecision>> {
        let (sb, bb, currency) = stake_parts(stake)?;
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT d.hand_key, h.played_at, d.node, d.player, d.class, d.act, d.on_tree,
                        CASE WHEN h.hero_position IS NOT NULL
                             THEN d.position IS h.hero_position
                             ELSE d.player = 'Hero' END
                 FROM aof_hands h JOIN aof_decisions d ON d.hand_key = h.hand_key
                 WHERE h.currency = ?1 AND h.small_blind = ?2 AND h.big_blind = ?3
                   AND h.players = ?4
                 ORDER BY h.played_at, h.hand_key, d.ord",
            )?;
            let rows = stmt
                .query_map(params![currency, sb, bb, players], |r| {
                    Ok(rail_aof::pool::PoolDecision {
                        hand_key: r.get(0)?,
                        played_at: r.get(1)?,
                        node: r.get(2)?,
                        player: r.get(3)?,
                        class: r.get(4)?,
                        jam: r.get::<_, String>(5)? == "J",
                        on_tree: r.get(6)?,
                        hero: r.get(7)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
    }

    /// What the hands of a stake and table size are now: their count, the
    /// newest played and the newest imported (`count:played:imported`). A
    /// cached answer computed under another mark is out of date.
    pub fn aof_data_mark(&self, stake: &str, players: u32) -> Result<String> {
        let (sb, bb, currency) = stake_parts(stake)?;
        self.with(|conn| {
            let (count, played, imported): (i64, Option<i64>, Option<i64>) = conn
                .prepare_cached(
                    "SELECT count(*), max(played_at), max(imported_at) FROM aof_hands
                     WHERE currency = ?1 AND small_blind = ?2 AND big_blind = ?3 AND players = ?4",
                )?
                .query_row(params![currency, sb, bb, players], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?;
            Ok(format!(
                "{count}:{}:{}",
                played.unwrap_or(0),
                imported.unwrap_or(0)
            ))
        })
    }

    /// The equilibrium table sets kept for a stake and table size, with
    /// their documents, by id.
    pub fn aof_table_docs(&self, stake: &str, players: u32) -> Result<Vec<AofTableDoc>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT id, label, updated_at, data FROM aof_table_sets
                 WHERE kind = 'table' AND stake = ?1 AND players = ?2 ORDER BY id",
            )?;
            let rows = stmt
                .query_map(params![stake, players], |r| {
                    Ok(AofTableDoc {
                        id: r.get(0)?,
                        label: r.get(1)?,
                        updated_at: r.get(2)?,
                        data: r.get(3)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
    }

    /// A cached answer, if there is one.
    pub fn aof_result(
        &self,
        kind: &str,
        stake: &str,
        players: u32,
    ) -> Result<Option<AofResultRow>> {
        self.with(|conn| {
            Ok(conn
                .prepare_cached(
                    "SELECT data_mark, table_version, result, computed_at FROM aof_results
                     WHERE kind = ?1 AND stake = ?2 AND players = ?3",
                )?
                .query_row(params![kind, stake, players], |r| {
                    Ok(AofResultRow {
                        data_mark: r.get(0)?,
                        table_version: r.get(1)?,
                        result: r.get(2)?,
                        computed_at: r.get(3)?,
                    })
                })
                .optional()?)
        })
    }
}

impl WriterHandle {
    /// Keep an answer for (kind, stake, players) over the one before.
    pub fn aof_store_result(
        &self,
        kind: &str,
        stake: &str,
        players: u32,
        row: AofResultRow,
    ) -> Result<()> {
        let (kind, stake) = (kind.to_owned(), stake.to_owned());
        self.write(move |tx| {
            tx.prepare_cached(
                "INSERT INTO aof_results (kind, stake, players, data_mark, table_version, result,
                                          computed_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT (kind, stake, players) DO UPDATE SET
                   data_mark = excluded.data_mark, table_version = excluded.table_version,
                   result = excluded.result, computed_at = excluded.computed_at",
            )?
            .execute(params![
                kind,
                stake,
                players,
                row.data_mark,
                row.table_version,
                row.result,
                row.computed_at
            ])?;
            Ok(())
        })
    }
}

// ------------------------------------------------- our play and results --

/// `aof_results.kind` of the all-in EVs of our all-in showdowns (one row
/// per stake, `players` 0: every size).
pub const EQUITY_KIND: &str = "me-equity";

/// What [`aof_fill_all_in_evs`] did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct EquityFill {
    /// All-in showdowns of ours in the hands.
    pub hands: u64,
    /// Of them, read from the cache, and computed now.
    pub cached: u64,
    pub computed: u64,
}

/// The cached all-in EVs: hand key to EV (`None`: the hand has none).
type EquityMap = BTreeMap<String, Option<HeroAllInEv>>;

impl Reader {
    /// The AoF hands of ours (the hero dealt in) at a stake (its key), of
    /// one table size or every size, with our decision, oldest first, for
    /// [`rail_aof::me`]. The all-in EVs are not filled
    /// ([`aof_fill_all_in_evs`]). Our decision is the one at the hand's
    /// hero position, or, without one, `Hero`'s (as
    /// [`Reader::aof_pool_decisions`] tells it).
    pub fn aof_me_hands(&self, stake: &str, players: Option<u32>) -> Result<Vec<MeHand>> {
        let (sb, bb, currency) = stake_parts(stake)?;
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT h.hand_key, h.played_at, h.players, h.hero_net, h.showdown,
                        h.hero_jackpot, d.node, d.class, d.act, d.on_tree
                 FROM aof_hands h
                 LEFT JOIN aof_decisions d ON d.hand_key = h.hand_key
                   AND CASE WHEN h.hero_position IS NOT NULL
                            THEN d.position IS h.hero_position
                            ELSE d.player = 'Hero' END
                 WHERE h.currency = ?1 AND h.small_blind = ?2 AND h.big_blind = ?3
                   AND (?4 IS NULL OR h.players = ?4) AND h.hero_net IS NOT NULL
                 ORDER BY h.played_at, h.hand_key, d.ord",
            )?;
            let mut rows = stmt.query(params![currency, sb, bb, players])?;
            let mut out: Vec<MeHand> = Vec::new();
            while let Some(r) = rows.next()? {
                let key: String = r.get(0)?;
                // Each position acts once; a hand that broke that keeps its
                // first decision.
                if out.last().is_some_and(|last| last.hand_key == key) {
                    continue;
                }
                let node: Option<String> = r.get(6)?;
                let decision = match node {
                    Some(node) => Some(MeDecision {
                        node,
                        class: r.get(7)?,
                        jam: r.get::<_, String>(8)? == "J",
                        on_tree: r.get(9)?,
                    }),
                    None => None,
                };
                out.push(MeHand {
                    hand_key: key,
                    played_at: r.get(1)?,
                    players: r.get(2)?,
                    hero_net: r.get(3)?,
                    showdown: r.get(4)?,
                    hero_jackpot: r.get(5)?,
                    decision,
                    all_in_ev: None,
                });
            }
            Ok(out)
        })
    }

    /// What the hands of a stake are now, every size together
    /// ([`Reader::aof_data_mark`]'s `count:played:imported`).
    pub fn aof_stake_mark(&self, stake: &str) -> Result<String> {
        let (sb, bb, currency) = stake_parts(stake)?;
        self.with(|conn| {
            let (count, played, imported): (i64, Option<i64>, Option<i64>) = conn
                .prepare_cached(
                    "SELECT count(*), max(played_at), max(imported_at) FROM aof_hands
                     WHERE currency = ?1 AND small_blind = ?2 AND big_blind = ?3",
                )?
                .query_row(params![currency, sb, bb], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?;
            Ok(format!(
                "{count}:{}:{}",
                played.unwrap_or(0),
                imported.unwrap_or(0)
            ))
        })
    }
}

/// Fill the all-in EV of each of `hands` we went all in to a showdown with:
/// from the stake's cache (`aof_results`, [`EQUITY_KIND`], computed under
/// [`rail_aof::me::EQUITY_VERSION`]), the rest computed from the stored
/// PHF ([`rail_aof::me::hero_all_in_evs`], every board) and added to the
/// cache when `writer` is given. A hand's EV never changes, so the cache
/// only grows; its mark says what the hands were when it last grew.
pub fn aof_fill_all_in_evs(
    reader: &Reader,
    writer: Option<&WriterHandle>,
    stake: &str,
    hands: &mut [MeHand],
) -> Result<EquityFill> {
    let row = reader.aof_result(EQUITY_KIND, stake, 0)?;
    let mut map: EquityMap = row
        .as_ref()
        .filter(|row| row.table_version == rail_aof::me::EQUITY_VERSION)
        .and_then(|row| serde_json::from_str(&row.result).ok())
        .unwrap_or_default();
    let mut fill = EquityFill::default();
    let mut missing: Vec<usize> = Vec::new();
    for (i, hand) in hands.iter_mut().enumerate() {
        if !hand.all_in_showdown() {
            continue;
        }
        fill.hands += 1;
        match map.get(&hand.hand_key) {
            Some(ev) => {
                hand.all_in_ev = *ev;
                fill.cached += 1;
            }
            None => missing.push(i),
        }
    }
    if missing.is_empty() {
        return Ok(fill);
    }
    // The mark before the hands are read: hands that arrive meanwhile are
    // computed the next time.
    let mark = reader.aof_stake_mark(stake)?;
    let mut phfs: Vec<PhfHand> = Vec::with_capacity(missing.len());
    let mut keys: Vec<usize> = Vec::with_capacity(missing.len());
    for &i in &missing {
        let key = &hands[i].hand_key;
        let parsed = reader
            .aof_phf(key)?
            .map(|json| serde_json::from_str::<PhfHand>(&json));
        match parsed {
            Some(Ok(hand)) => {
                phfs.push(hand);
                keys.push(i);
            }
            Some(Err(error)) => {
                log::warn!("AoF all-in EV: {key}: stored PHF: {error}");
                map.insert(key.clone(), None);
            }
            None => {}
        }
    }
    for (&i, ev) in keys.iter().zip(rail_aof::me::hero_all_in_evs(&phfs)) {
        hands[i].all_in_ev = ev;
        map.insert(hands[i].hand_key.clone(), ev);
        fill.computed += 1;
    }
    if let Some(writer) = writer {
        let result =
            serde_json::to_string(&map).map_err(|error| Error::Corrupt(error.to_string()))?;
        writer.aof_store_result(
            EQUITY_KIND,
            stake,
            0,
            AofResultRow {
                data_mark: mark,
                table_version: rail_aof::me::EQUITY_VERSION.to_owned(),
                result,
                computed_at: crate::time::now_ms(),
            },
        )?;
    }
    Ok(fill)
}

/// One Fortune win entered by hand (`aof_fortune`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofFortuneRow {
    pub id: i64,
    /// When it was won (ms, the time as printed; a date alone is its
    /// midnight).
    pub won_at: i64,
    /// Cents of `currency`.
    pub amount: i64,
    pub currency: String,
    /// The stake key (`0.5/1 USD`).
    pub stake: Option<String>,
    pub note: Option<String>,
    pub created_at: i64,
}

impl AofFortuneRow {
    /// As [`rail_aof::me`] counts it.
    pub fn win(&self) -> FortuneWin {
        FortuneWin {
            id: self.id,
            won_at: self.won_at,
            amount: self.amount,
        }
    }
}

impl Reader {
    /// The Fortune wins entered, of one stake (its key) or all, newest
    /// first.
    pub fn aof_fortune(&self, stake: Option<&str>) -> Result<Vec<AofFortuneRow>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT id, won_at, amount, currency, stake, note, created_at FROM aof_fortune
                 WHERE ?1 IS NULL OR stake = ?1 ORDER BY won_at DESC, id DESC",
            )?;
            let rows = stmt
                .query_map([stake], |r| {
                    Ok(AofFortuneRow {
                        id: r.get(0)?,
                        won_at: r.get(1)?,
                        amount: r.get(2)?,
                        currency: r.get(3)?,
                        stake: r.get(4)?,
                        note: r.get(5)?,
                        created_at: r.get(6)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })
    }
}

impl WriterHandle {
    /// Enter a Fortune win: `amount` cents at a stake (its key, whose
    /// currency it is in), won at `won_at` (ms, as printed). The row as
    /// stored.
    pub fn aof_fortune_add(
        &self,
        won_at: i64,
        amount: i64,
        stake: &str,
        note: Option<String>,
    ) -> Result<AofFortuneRow> {
        let (_, _, currency) = stake_parts(stake)?;
        if amount <= 0 {
            return Err(Error::OutOfRange("Fortune amount"));
        }
        let note = note
            .map(|text| text.trim().to_owned())
            .filter(|text| !text.is_empty());
        let created_at = crate::time::now_ms();
        let stake = stake.to_owned();
        self.write(move |tx| {
            tx.prepare_cached(
                "INSERT INTO aof_fortune (won_at, amount, currency, stake, note, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            )?
            .execute(params![won_at, amount, currency, stake, note, created_at])?;
            Ok(AofFortuneRow {
                id: tx.last_insert_rowid(),
                won_at,
                amount,
                currency,
                stake: Some(stake),
                note,
                created_at,
            })
        })
    }

    /// Remove a Fortune win; whether there was one by that id.
    pub fn aof_fortune_delete(&self, id: i64) -> Result<bool> {
        self.write(move |tx| {
            Ok(tx
                .prepare_cached("DELETE FROM aof_fortune WHERE id = ?1")?
                .execute([id])?
                > 0)
        })
    }
}
