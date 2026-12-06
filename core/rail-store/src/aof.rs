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

use rail_aof::hh::{self, AofHand};
use rail_core::phf::PhfHand;
use rusqlite::{Connection, OptionalExtension, params};

use crate::batch::{ZSTD_LEVEL, decompress_phf};
use crate::error::{Error, Result};
use crate::read::Reader;
use crate::stats::{kv_get, kv_set};
use crate::writer::WriterHandle;

/// `kv`: when the move of the AF hands out of `hands` finished (ms).
pub const KV_MOVED_AT: &str = "aof.moved_at";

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
