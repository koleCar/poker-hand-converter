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
//! - **Synced apart** (store version 36, docs/AOF-SYNC.md S2): nothing here
//!   enters `outbox`. A hand stored from a file here (or moved here) enters
//!   `aof_outbox` instead, which `rail-sync` sends with `aof_hands_put`
//!   ([`Reader::aof_outbox_next`], [`WriterHandle::aof_outbox_mark_sent`]);
//!   the account's AoF hands come back with `aof_hands_since` /
//!   `aof_hands_get` and are stored through [`insert`] as a file's are, so
//!   their decisions are the same ([`WriterHandle::import_pulled_aof`],
//!   `pulled_at` set, never queued). An AF key the normal pull still meets
//!   is stored here too ([`crate::WriterHandle::import_pulled`]). The AoF
//!   hands kept before version 36 were queued once ([`queue_local`]).
//!   A server tombstone of an AF key deletes the hand here
//!   ([`delete_keys`]); the server's "every hand" deletes the AoF hands the
//!   account confirmed by then, as for `hands`.
//! - **The move** ([`move_step`], a step of the background pass): the AF
//!   hands an earlier build stored in `hands` come here, [`MOVE_PAGE`] a
//!   transaction, each page's AoF rows and its deletion from `hands`
//!   (through [`crate::delete`]: statistics, rollups, players and the list
//!   taken back exactly, a pending upload dropped) in one transaction. Only
//!   a hand whose row is in `aof_hands` then (stored now or already there)
//!   leaves `hands`; one whose stored PHF cannot be read or stored stays
//!   there untouched, and the next page starts past it (`kv`
//!   [`KV_MOVE_AFTER`]). When nothing movable is left `kv` `aof.moved_at` is
//!   set (the hands left behind logged) and the step is skipped from then
//!   on.
//! - **Deleted locally only.** The move leaves no server tombstone
//!   (`deleted_hands.server` 0): another computer applies the server's
//!   deletions without moving its AF hands first (an older build, or this
//!   one with a pull before its own move), and would lose hands whose files
//!   it has read already. The account's copy of old AF hands moves on the
//!   server (`aof_hands_move`, docs/AOF-SYNC.md S1); a hand moved here is
//!   queued for `aof_hands_put` all the same (a duplicate there once the
//!   server moved it), unless it was pulled.
//! - **Delete all hands** ([`WriterHandle::delete_all_hands`]) empties
//!   `aof_hands`, `aof_decisions` and `aof_results` too ([`delete_all`]);
//!   the downloaded tables and the Fortune wins entered stay. The server's
//!   "every hand" ([`WriterHandle::apply_server_wipe`]) takes the AoF hands
//!   the account had by then (`synced_at`), as it takes `hands`; a hand
//!   still to upload stays.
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
//! - **The jackpot grid** (the All-in or Fold section's Tables tab): the
//!   table sets that re-solve one at another AoF Jackpot pool
//!   (`jackpotGrid`) are not downloaded with the rest. The download lists
//!   them (`kv` [`KV_GRID_INDEX`], [`AofListedRow`]); a point's document is
//!   fetched when the tab asks for it and kept here like any table set
//!   ([`WriterHandle::aof_store_document`]), and stays while the server
//!   lists it. The tracker never uses one ([`Reader::aof_table_docs`]).
//!   [`Reader::aof_view_rows`] is what the tab lists: the kept documents
//!   that are no grid point, and the grid's points, kept or not.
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

/// `kv`: while the move runs, the last key of the page before; the next
/// page starts past it, so a hand left behind (unreadable) is not read
/// again and again.
pub const KV_MOVE_AFTER: &str = "aof.move_after";

/// `kv`: when the last download of the equilibrium tables was stored (ms).
pub const KV_TABLES_FETCHED_AT: &str = "aof.tables_fetched_at";

/// `kv`: the jackpot grid's points the last download listed, without their
/// documents: JSON, a list of [`AofListedRow`].
pub const KV_GRID_INDEX: &str = "aof.grid_index";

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

/// The AoF tables' key of a store key (`standard:AF1` and `ggpoker:AF1` are
/// one hand), or `None` when it is no AoF hand's: the server's
/// `aof_key_of`.
pub fn aof_key_of(hand_key: &str) -> Option<String> {
    let (site, id) = hand_key.split_once(':')?;
    hh::is_aof_id(site, id).then(|| aof_key(id))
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

/// Where a hand stored by [`insert`] comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Arrival {
    /// A file here (or the move out of `hands`): queued for the account.
    Local,
    /// The account (`aof_hands`): already there, never queued.
    Pulled,
}

/// Store one AoF hand and its decisions unless its key is stored already;
/// a new local hand is queued for the account (`aof_outbox`), a pulled one
/// marked as the account's. Returns whether it was new. `tx` is the
/// caller's transaction.
pub(crate) fn insert(
    tx: &Connection,
    hand: &PreparedAof,
    file_id: Option<i64>,
    imported_at: i64,
    arrival: Arrival,
) -> Result<bool> {
    let pulled_at = (arrival == Arrival::Pulled).then_some(imported_at);
    let inserted = tx
        .prepare_cached(
            "INSERT INTO aof_hands (hand_key, site_hand_id, played_at, variant, currency,
                                    small_blind, big_blind, table_name, players, button_seat,
                                    hero_position, hero_net, hero_contributed, showdown, jackpot,
                                    hero_jackpot, irregular, phf, phf_size, file_id, imported_at,
                                    synced_at, pulled_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17,
                     ?18, ?19, ?20, ?21, ?22, ?22)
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
            pulled_at,
        ])?;
    if inserted == 0 {
        return Ok(false);
    }
    if arrival == Arrival::Local {
        tx.prepare_cached(
            "INSERT INTO aof_outbox (hand_key, enqueued_at, next_attempt_at) VALUES (?1, ?2, ?2)
             ON CONFLICT (hand_key) DO NOTHING",
        )?
        .execute(params![hand.hand_key, imported_at])?;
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

/// The keys of the AF hands in `hands` after `after` (every one with
/// `None`), in key order (`ggpoker:` sorts before `standard:`), at most
/// `limit`.
fn keys_in_hands(conn: &Connection, after: Option<&str>, limit: usize) -> Result<Vec<String>> {
    let mut keys = Vec::new();
    let after = after.unwrap_or("");
    // One GLOB per site: each is a range of the key's index.
    for pattern in ["ggpoker:AF[0-9]*", "standard:AF[0-9]*"] {
        let left = limit.saturating_sub(keys.len());
        if left == 0 {
            break;
        }
        let mut stmt = conn.prepare_cached(
            "SELECT hand_key FROM hands WHERE hand_key GLOB ?1 AND hand_key > ?2
             ORDER BY 1 LIMIT ?3",
        )?;
        let rows = stmt.query_map(
            params![pattern, after, i64::try_from(left).unwrap_or(i64::MAX)],
            |row| row.get::<_, String>(0),
        )?;
        for key in rows {
            let key = key?;
            if is_aof_key(&key) {
                keys.push(key);
            }
        }
    }
    Ok(keys)
}

/// The AF hands still in `hands`.
fn left_in_hands(conn: &Connection) -> Result<u64> {
    let mut left = 0;
    for pattern in ["ggpoker:AF[0-9]*", "standard:AF[0-9]*"] {
        let n: i64 = conn
            .prepare_cached("SELECT count(*) FROM hands WHERE hand_key GLOB ?1")?
            .query_row([pattern], |row| row.get(0))?;
        left += count(n)?;
    }
    Ok(left)
}

/// What [`move_page`] did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Moved {
    /// Hands that left `hands`: each is in `aof_hands` now.
    pub moved: u64,
    /// Of them, hands newly stored in `aof_hands` (the rest were there
    /// already: the file was read again after the split).
    pub stored: u64,
    /// Hands whose stored PHF could not be read, or whose AoF rows could
    /// not be stored: left in `hands`, untouched (logged), and passed by.
    pub unreadable: u64,
    /// The move finished: nothing movable is left (`kv` [`KV_MOVED_AT`]
    /// set).
    pub done: bool,
    /// When it finished, the AF hands left behind in `hands` (the
    /// unreadable ones of every page).
    pub left: u64,
}

impl Moved {
    fn add(&mut self, page: Self) {
        self.moved += page.moved;
        self.stored += page.stored;
        self.unreadable += page.unreadable;
        self.done |= page.done;
        self.left = page.left;
    }
}

/// One hand's AoF rows from its stored PHF, in a savepoint of its own: on
/// any failure nothing of it is stored. `Ok(None)`: not stored (the why
/// logged), the hand stays in `hands`; else its AoF key and whether it was
/// new there.
fn store_moved(tx: &Connection, key: &str) -> Result<Option<(String, bool)>> {
    let (blob, size, file_id, imported_at, pulled): (Vec<u8>, i64, Option<i64>, i64, bool) = tx
        .prepare_cached(
            "SELECT phf, phf_size, file_id, imported_at, pulled_at IS NOT NULL
             FROM hands WHERE hand_key = ?1",
        )?
        .query_row([key], |row| {
            Ok((
                row.get(0)?,
                row.get(1)?,
                row.get(2)?,
                row.get(3)?,
                row.get(4)?,
            ))
        })?;
    let arrival = if pulled {
        Arrival::Pulled
    } else {
        Arrival::Local
    };
    let prepared = u64::try_from(size)
        .map_err(|_| Error::OutOfRange("PHF size"))
        .and_then(|size| {
            let json = decompress_phf(&blob, size)?;
            let hand = serde_json::from_str::<PhfHand>(&json)
                .map_err(|error| Error::Corrupt(format!("stored PHF: {error}")))?;
            PreparedAof::with_phf(&hand, blob, size)
        });
    let prepared = match prepared {
        Ok(prepared) => prepared,
        Err(error) => {
            log::warn!("AoF move: {key}: {error}; left in hands");
            return Ok(None);
        }
    };
    tx.execute_batch("SAVEPOINT aof_move_hand")?;
    match insert(tx, &prepared, file_id, imported_at, arrival) {
        Ok(new) => {
            tx.execute_batch("RELEASE aof_move_hand")?;
            Ok(Some((prepared.hand_key, new)))
        }
        Err(error) => {
            tx.execute_batch("ROLLBACK TO aof_move_hand; RELEASE aof_move_hand")?;
            log::warn!("AoF move: {key}: not stored ({error}); left in hands");
            Ok(None)
        }
    }
}

/// Move the next `limit` AF hands (after the page before's, `kv`
/// [`KV_MOVE_AFTER`]) from `hands` to the AoF tables in the caller's
/// transaction: their AoF rows stored, then the hands now in `aof_hands`
/// deleted from `hands` through the delete path, **locally only** (no
/// server tombstone: see the module's notes). A hand that cannot be read or
/// stored stays in `hands`, untouched, and the next page starts past it.
/// With none left, sets `kv` [`KV_MOVED_AT`].
pub(crate) fn move_page(tx: &Connection, limit: usize, at_ms: i64) -> Result<Moved> {
    let after = kv_get(tx, KV_MOVE_AFTER)?;
    let keys = keys_in_hands(tx, after.as_deref(), limit)?;
    let mut moved = Moved::default();
    let Some(last) = keys.last() else {
        moved.done = true;
        moved.left = left_in_hands(tx)?;
        kv_set(tx, KV_MOVED_AT, &at_ms.to_string())?;
        tx.execute("DELETE FROM kv WHERE key = ?1", [KV_MOVE_AFTER])?;
        return Ok(moved);
    };
    kv_set(tx, KV_MOVE_AFTER, last)?;
    let mut stored_keys: Vec<(String, String)> = Vec::with_capacity(keys.len());
    for key in &keys {
        match store_moved(tx, key)? {
            Some((aof, new)) => {
                if new {
                    moved.stored += 1;
                }
                stored_keys.push((key.clone(), aof));
            }
            None => moved.unreadable += 1,
        }
    }
    // Only a hand whose AoF row is there now leaves `hands`.
    let gone: Vec<String> = {
        let mut present = tx.prepare_cached("SELECT 1 FROM aof_hands WHERE hand_key = ?1")?;
        let mut gone = Vec::with_capacity(stored_keys.len());
        for (key, aof) in stored_keys {
            if present.exists([&aof])? {
                gone.push(key);
            }
        }
        gone
    };
    moved.moved = crate::delete::delete_hands(tx, &gone, at_ms, false)?;
    Ok(moved)
}

/// One step of the background pass: a page of the move, unless it is done.
/// `None` when there was nothing (more) to move; else the hands that left
/// `hands` (0 for a page of unreadable ones: the move goes on past them).
pub fn move_step(reader: &Reader, writer: &WriterHandle) -> Result<Option<usize>> {
    if reader.with(|conn| kv_get(conn, KV_MOVED_AT))?.is_some() {
        return Ok(None);
    }
    let page = writer.write(|tx| move_page(tx, MOVE_PAGE, crate::time::now_ms()))?;
    log_page(&page);
    if page.done {
        return Ok(None);
    }
    Ok(Some(usize::try_from(page.moved).unwrap_or(usize::MAX)))
}

fn log_page(page: &Moved) {
    if page.moved > 0 || page.unreadable > 0 {
        log::info!(
            "AoF: {} hands moved out of Hands ({} new in the AoF tables), {} unreadable left there",
            page.moved,
            page.stored,
            page.unreadable
        );
    }
    if page.done {
        if page.left > 0 {
            log::warn!(
                "AoF: the move is done; {} AF hands could not be read and stay in Hands",
                page.left
            );
        } else {
            log::info!("AoF: the move is done");
        }
    }
}

impl WriterHandle {
    /// Run the move to its end now (each page its own transaction) and
    /// return what it did; nothing when it is done already.
    pub fn move_aof_hands(&self) -> Result<Moved> {
        self.move_aof_hands_by(MOVE_PAGE)
    }

    /// [`WriterHandle::move_aof_hands`] in pages of `page` hands (the
    /// tests' small pages).
    pub fn move_aof_hands_by(&self, page: usize) -> Result<Moved> {
        let page_size = page.max(1);
        let mut total = Moved::default();
        loop {
            let page = self.write(move |tx| {
                if kv_get(tx, KV_MOVED_AT)?.is_some() {
                    return Ok(None);
                }
                move_page(tx, page_size, crate::time::now_ms()).map(Some)
            })?;
            let Some(page) = page else {
                return Ok(total);
            };
            log_page(&page);
            total.add(page);
            if page.done {
                return Ok(total);
            }
        }
    }
}

/// Empty the AoF hands, their decisions and the cached answers computed
/// from them, in the caller's transaction ("Delete all hands"). The
/// downloaded tables and the Fortune wins entered stay: they are not
/// hands. Returns the AoF hands deleted.
pub(crate) fn delete_all(tx: &Connection) -> Result<u64> {
    let hands: i64 = tx.query_row("SELECT count(*) FROM aof_hands", [], |row| row.get(0))?;
    for table in ["aof_outbox", "aof_decisions", "aof_hands", "aof_results"] {
        tx.execute(&format!("DELETE FROM {table}"), [])?;
    }
    count(hands)
}

// ------------------------------------------------------------- the sync --

/// (Store version 36) Add `aof_hands.synced_at` and `pulled_at` when
/// missing (the migration's Rust step: SQLite has no `ADD COLUMN IF NOT
/// EXISTS`, and the tests run a migration again on a stepped-back store).
pub(crate) fn add_sync_columns(conn: &Connection) -> Result<()> {
    for column in ["synced_at", "pulled_at"] {
        let present = conn
            .prepare("SELECT 1 FROM pragma_table_info('aof_hands') WHERE name = ?1")?
            .exists([column])?;
        if !present {
            conn.execute(
                &format!("ALTER TABLE aof_hands ADD COLUMN {column} INTEGER"),
                [],
            )?;
        }
    }
    Ok(())
}

/// (Store version 36) Queue every AoF hand from this computer's files that
/// the account does not have yet, in the order they were imported: the
/// hands kept before version 36 go to the account once.
pub(crate) fn queue_local(conn: &Connection) -> Result<()> {
    let queued = conn.execute(
        "INSERT INTO aof_outbox (hand_key, enqueued_at, next_attempt_at)
         SELECT hand_key, imported_at, imported_at FROM aof_hands
         WHERE pulled_at IS NULL AND synced_at IS NULL
         ON CONFLICT (hand_key) DO NOTHING",
        [],
    )?;
    if queued > 0 {
        log::info!("AoF: {queued} hands kept here queued for the account");
    }
    Ok(())
}

/// Delete these AoF hands here (any key form, [`aof_key_of`]; other keys
/// are ignored), with their decisions and their place in `aof_outbox`.
/// Returns the hands deleted. The cached answers need nothing: their marks
/// ([`Reader::aof_data_mark`]) change with the hands.
pub(crate) fn delete_keys(tx: &Connection, keys: &[String]) -> Result<u64> {
    let mut decisions = tx.prepare_cached("DELETE FROM aof_decisions WHERE hand_key = ?1")?;
    let mut outbox = tx.prepare_cached("DELETE FROM aof_outbox WHERE hand_key = ?1")?;
    let mut hands = tx.prepare_cached("DELETE FROM aof_hands WHERE hand_key = ?1")?;
    let mut deleted = 0;
    for key in keys.iter().filter_map(|key| aof_key_of(key)) {
        decisions.execute([&key])?;
        outbox.execute([&key])?;
        deleted += u64::try_from(hands.execute([&key])?).unwrap_or(0);
    }
    Ok(deleted)
}

/// The server's "every hand" up to `before_ms`: delete the AoF hands the
/// account confirmed by then (`synced_at`), but none still waiting in
/// `aof_outbox` (sent next). All of them: as "Delete all hands" here
/// ([`delete_all`]). Returns the hands deleted.
pub(crate) fn delete_synced_before(tx: &Connection, before_ms: i64) -> Result<u64> {
    let keys: Vec<String> = tx
        .prepare(
            "SELECT hand_key FROM aof_hands
             WHERE synced_at IS NOT NULL AND synced_at <= ?1
               AND hand_key NOT IN (SELECT hand_key FROM aof_outbox)",
        )?
        .query_map([before_ms], |row| row.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    if keys.is_empty() {
        return Ok(0);
    }
    let total: i64 = tx.query_row("SELECT count(*) FROM aof_hands", [], |row| row.get(0))?;
    if i64::try_from(keys.len()).ok() == Some(total) {
        return delete_all(tx);
    }
    delete_keys(tx, &keys)
}

/// An AoF hand waiting to be sent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofOutboxEntry {
    /// `ggpoker:<id>`.
    pub hand_key: String,
    /// Failed sends so far.
    pub attempts: i64,
    /// The canonical PHF JSON.
    pub phf: String,
}

/// A refused AoF hand: out of the send order, kept with the reason.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AofRejection {
    pub hand_key: String,
    pub reason: String,
    pub field: Option<String>,
}

impl Reader {
    /// Up to `limit` AoF hands to send now (`next_attempt_at <= now_ms`,
    /// not refused), oldest due first.
    pub fn aof_outbox_next(&self, now_ms: i64, limit: u32) -> Result<Vec<AofOutboxEntry>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT o.hand_key, o.attempts, h.phf, h.phf_size
                 FROM aof_outbox o INDEXED BY aof_outbox_due_idx
                 JOIN aof_hands h ON h.hand_key = o.hand_key
                 WHERE o.rejected IS NULL AND o.next_attempt_at <= ?1
                 ORDER BY o.next_attempt_at, o.enqueued_at
                 LIMIT ?2",
            )?;
            let rows = stmt
                .query_map(params![now_ms, limit], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, Vec<u8>>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            rows.into_iter()
                .map(|(hand_key, attempts, blob, size)| {
                    let size = u64::try_from(size).map_err(|_| Error::OutOfRange("PHF size"))?;
                    Ok(AofOutboxEntry {
                        hand_key,
                        attempts,
                        phf: decompress_phf(&blob, size)?,
                    })
                })
                .collect()
        })
    }

    /// AoF hands waiting to be sent (refused ones not counted).
    pub fn aof_outbox_count(&self) -> Result<u64> {
        self.with(|conn| {
            let n: i64 = conn.query_row(
                "SELECT count(*) FROM aof_outbox WHERE rejected IS NULL",
                [],
                |row| row.get(0),
            )?;
            count(n)
        })
    }

    /// Which of `keys` (any key form) the AoF tables hold.
    pub fn aof_present(&self, keys: &[String]) -> Result<std::collections::HashSet<String>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached("SELECT 1 FROM aof_hands WHERE hand_key = ?1")?;
            let mut present = std::collections::HashSet::new();
            for key in keys {
                if let Some(aof) = aof_key_of(key)
                    && stmt.exists([&aof])?
                {
                    present.insert(key.clone());
                }
            }
            Ok(present)
        })
    }
}

impl WriterHandle {
    /// The account has these AoF hands: out of `aof_outbox`, marked synced.
    /// Returns how many left the outbox.
    pub fn aof_outbox_mark_sent(&self, hand_keys: Vec<String>, at_ms: i64) -> Result<u64> {
        self.write(move |tx| {
            let mut delete = tx.prepare_cached("DELETE FROM aof_outbox WHERE hand_key = ?1")?;
            let mut mark = tx.prepare_cached(
                "UPDATE aof_hands SET synced_at = ?2 WHERE hand_key = ?1 AND synced_at IS NULL",
            )?;
            let mut removed = 0;
            for key in hand_keys.iter().filter_map(|key| aof_key_of(key)) {
                removed += u64::try_from(delete.execute([&key])?).unwrap_or(0);
                mark.execute(params![key, at_ms])?;
            }
            Ok(removed)
        })
    }

    /// A send failed: count the attempt, keep the error, wait until
    /// `next_attempt_at_ms`.
    pub fn aof_outbox_mark_failed(
        &self,
        hand_keys: Vec<String>,
        error: &str,
        next_attempt_at_ms: i64,
    ) -> Result<()> {
        let error = error.to_owned();
        self.write(move |tx| {
            let mut update = tx.prepare_cached(
                "UPDATE aof_outbox SET attempts = attempts + 1, last_error = ?2,
                                       next_attempt_at = ?3
                 WHERE hand_key = ?1",
            )?;
            for key in hand_keys.iter().filter_map(|key| aof_key_of(key)) {
                update.execute(params![key, error, next_attempt_at_ms])?;
            }
            Ok(())
        })
    }

    /// The server refused these AoF hands (or they cannot be sent): kept in
    /// `aof_outbox` with the reason, out of the send order until
    /// [`WriterHandle::rejected_requeue`]. Returns how many.
    pub fn aof_outbox_reject(&self, rejections: Vec<AofRejection>, at_ms: i64) -> Result<u64> {
        self.write(move |tx| {
            let mut update = tx.prepare_cached(
                "UPDATE aof_outbox SET rejected = ?2, field = ?3, rejected_at = ?4
                 WHERE hand_key = ?1",
            )?;
            let mut moved = 0;
            for rejection in &rejections {
                let Some(key) = aof_key_of(&rejection.hand_key) else {
                    continue;
                };
                moved += u64::try_from(update.execute(params![
                    key,
                    rejection.reason,
                    rejection.field,
                    at_ms
                ])?)
                .unwrap_or(0);
            }
            Ok(moved)
        })
    }

    /// Store AoF hands pulled from the account (`aof_hands`) as a file's
    /// are ([`insert`]: the same decisions), marked as the account's and
    /// never queued; hands stored already are left as they are. `cursor`
    /// is a `kv` pair written in the same transaction.
    pub fn import_pulled_aof(
        &self,
        hands: Vec<PreparedAof>,
        cursor: Option<(String, String)>,
        at_ms: i64,
    ) -> Result<crate::sync::PulledOutcome> {
        self.write(move |tx| {
            let mut outcome = crate::sync::PulledOutcome::default();
            for hand in &hands {
                if insert(tx, hand, None, at_ms, Arrival::Pulled)? {
                    outcome.aof_inserted += 1;
                } else {
                    outcome.present += 1;
                }
            }
            if let Some((key, value)) = cursor {
                kv_set(tx, &key, &value)?;
            }
            Ok(outcome)
        })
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
    /// the jackpot grid's points listed (`grid`, `kv` [`KV_GRID_INDEX`]),
    /// the ids the server no longer serves or lists removed (a grid point's
    /// document fetched before stays while it is listed), and `kv`
    /// [`KV_TABLES_FETCHED_AT`] set to `fetched_at`, in one transaction. A
    /// download without a single document removes nothing and keeps the
    /// grid's list (it is more likely a server answering oddly than every
    /// table withdrawn).
    pub fn aof_store_downloaded(
        &self,
        docs: Vec<DownloadedDoc>,
        grid: Vec<AofListedRow>,
        fetched_at: i64,
    ) -> Result<TablesStored> {
        // Nothing served at all: keep everything, the grid's list too.
        let answered = !docs.is_empty();
        let served: Vec<String> = docs
            .iter()
            .map(|doc| doc.id.clone())
            .chain(grid.iter().map(|point| point.id.clone()))
            .collect();
        let grid_json = serde_json::to_string(&grid)
            .map_err(|error| Error::Corrupt(format!("the grid's list: {error}")))?;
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
            if answered {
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
                kv_set(tx, KV_GRID_INDEX, &grid_json)?;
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

impl WriterHandle {
    /// Keep one document fetched on its own (a jackpot grid's point the
    /// Tables tab asked for): checked first, then stored over its old copy.
    /// Nothing else changes: no removal, no `kv`
    /// [`KV_TABLES_FETCHED_AT`]. Whether it was kept (one that fails the
    /// check is logged and not kept; a copy from before stays).
    pub fn aof_store_document(&self, doc: DownloadedDoc, fetched_at: i64) -> Result<bool> {
        let checked = match check_doc(doc) {
            Ok(checked) => checked,
            Err((id, why)) => {
                log::warn!("AoF tables: {id} not kept: {why}");
                return Ok(false);
            }
        };
        self.write(move |tx| {
            tx.prepare_cached(
                "INSERT INTO aof_table_sets (id, kind, label, stake, players, data, updated_at,
                                             fetched_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT (id) DO UPDATE SET
                   kind = excluded.kind, label = excluded.label, stake = excluded.stake,
                   players = excluded.players, data = excluded.data,
                   updated_at = excluded.updated_at, fetched_at = excluded.fetched_at",
            )?
            .execute(params![
                checked.doc.id,
                checked.doc.kind,
                checked.doc.label,
                checked.stake,
                checked.players,
                checked.doc.data,
                checked.doc.updated_at,
                fetched_at,
            ])?;
            Ok(true)
        })
    }
}

/// A row of `public.aof_tables` as the All-in or Fold view lists it,
/// without its document: the `AofRow` of `@rail/ui/aof/document`. A jackpot
/// grid's point as the download lists it (`kv` [`KV_GRID_INDEX`]), or a
/// kept document's facts ([`Reader::aof_view_rows`]).
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AofListedRow {
    pub id: String,
    /// `table` or `rewards`.
    pub kind: String,
    pub label: String,
    /// The row's `updated_at` (ms).
    pub updated_at: i64,
    /// A table set's `game.players`.
    pub players: Option<u32>,
    /// A table set's `source` (`solve`: our equilibrium).
    pub source: Option<String>,
    /// A table set's `game.stake` as served (`{"sb":0.5,"bb":1,"currency":"USD"}`).
    pub stake: Option<serde_json::Value>,
    /// A grid point's `jackpotGrid` (`{"base":…,"poolUsd":…}`); `None` for
    /// every other row.
    pub grid: Option<serde_json::Value>,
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

    /// One kept document (JSON) and its `updated_at` (ms), if there is one
    /// by that id.
    pub fn aof_table_kept(&self, id: &str) -> Result<Option<(String, i64)>> {
        self.with(|conn| {
            Ok(conn
                .prepare_cached("SELECT data, updated_at FROM aof_table_sets WHERE id = ?1")?
                .query_row([id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()?)
        })
    }

    /// The jackpot grid's points the last download listed (`kv`
    /// [`KV_GRID_INDEX`]); none before one, or when the list does not read.
    pub fn aof_grid_index(&self) -> Result<Vec<AofListedRow>> {
        self.with(|conn| {
            Ok(kv_get(conn, KV_GRID_INDEX)?
                .and_then(|text| serde_json::from_str(&text).ok())
                .unwrap_or_default())
        })
    }

    /// What the All-in or Fold view lists: every kept document that is no
    /// jackpot grid point, and the grid's points listed (their documents
    /// kept or not), newest first, then by id (the web's order).
    pub fn aof_view_rows(&self) -> Result<Vec<AofListedRow>> {
        let grid = self.aof_grid_index()?;
        let mut rows = self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT id, kind, label, updated_at, json_extract(data, '$.game.players'),
                        json_extract(data, '$.source'), json_extract(data, '$.game.stake')
                 FROM aof_table_sets
                 WHERE json_extract(data, '$.jackpotGrid') IS NULL",
            )?;
            let rows = stmt
                .query_map([], |r| {
                    let players: Option<i64> = r.get(4).ok().flatten();
                    let source: Option<String> = r.get(5).ok().flatten();
                    let stake: Option<String> = r.get(6).ok().flatten();
                    Ok(AofListedRow {
                        id: r.get(0)?,
                        kind: r.get(1)?,
                        label: r.get(2)?,
                        updated_at: r.get(3)?,
                        players: players.and_then(|n| u32::try_from(n).ok()),
                        source,
                        stake: stake.and_then(|text| serde_json::from_str(&text).ok()),
                        grid: None,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
        })?;
        rows.extend(grid.into_iter().filter(|point| point.grid.is_some()));
        rows.sort_by(|x, y| {
            y.updated_at
                .cmp(&x.updated_at)
                .then_with(|| x.id.cmp(&y.id))
        });
        Ok(rows)
    }

    /// Every kept rewards summary (JSON), newest first, then by id.
    pub fn aof_rewards_docs(&self) -> Result<Vec<String>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT data FROM aof_table_sets WHERE kind = 'rewards'
                 ORDER BY updated_at DESC, id",
            )?;
            let rows = stmt
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            Ok(rows)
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
    /// their documents, by id. A jackpot grid's point is not one: it is a
    /// set re-solved at another AoF Jackpot pool, for the Tables tab only.
    pub fn aof_table_docs(&self, stake: &str, players: u32) -> Result<Vec<AofTableDoc>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT id, label, updated_at, data FROM aof_table_sets
                 WHERE kind = 'table' AND stake = ?1 AND players = ?2
                   AND json_extract(data, '$.jackpotGrid') IS NULL
                 ORDER BY id",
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
    /// The win's id on the account (`public.aof_fortune.id`).
    pub uuid: String,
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
                "SELECT id, uuid, won_at, amount, currency, stake, note, created_at FROM aof_fortune
                 WHERE deleted = 0 AND (?1 IS NULL OR stake = ?1)
                 ORDER BY won_at DESC, id DESC",
            )?;
            let rows = stmt
                .query_map([stake], |r| {
                    Ok(AofFortuneRow {
                        id: r.get(0)?,
                        uuid: r.get(1)?,
                        won_at: r.get(2)?,
                        amount: r.get(3)?,
                        currency: r.get(4)?,
                        stake: r.get(5)?,
                        note: r.get(6)?,
                        created_at: r.get(7)?,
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
    /// stored; the sync sends it to the account.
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
            let uuid: String = tx
                .prepare_cached(&format!(
                    "INSERT INTO aof_fortune (uuid, won_at, amount, currency, stake, note, created_at,
                                              updated_at, dirty, deleted)
                     VALUES ({}, ?1, ?2, ?3, ?4, ?5, ?6, ?6, 1, 0)
                     RETURNING uuid",
                    crate::hand_list::NEW_UUID_SQL
                ))?
                .query_row(
                    params![won_at, amount, currency, stake, note, created_at],
                    |r| r.get(0),
                )?;
            Ok(AofFortuneRow {
                id: tx.last_insert_rowid(),
                uuid,
                won_at,
                amount,
                currency,
                stake: Some(stake),
                note,
                created_at,
            })
        })
    }

    /// Remove a Fortune win (a tombstone, until the sync has sent it);
    /// whether there was one by that id.
    pub fn aof_fortune_delete(&self, id: i64) -> Result<bool> {
        self.write(move |tx| {
            Ok(tx
                .prepare_cached(
                    "UPDATE aof_fortune SET deleted = 1, dirty = 1,
                            updated_at = max(?2, updated_at + 1)
                      WHERE id = ?1 AND deleted = 0",
                )?
                .execute(params![id, crate::time::now_ms()])?
                > 0)
        })
    }
}

// ------------------------------------------------- Fortune wins, synced --

/// One Fortune win as the server's `aof_fortune` row travels (`put_aof_fortune`,
/// `aof_fortune_since`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FortuneSyncRow {
    /// The server's id (`aof_fortune.uuid` here).
    pub id: String,
    pub won_at: i64,
    pub amount: i64,
    pub currency: String,
    pub stake: String,
    pub note: Option<String>,
    pub created_at: i64,
    pub deleted: bool,
    pub updated_at: i64,
}

/// (Store version 37) The sync columns of `aof_fortune`, only when missing
/// (the tests run the migration again on stores stepped back); every win
/// kept before gets a uuid and `updated_at = created_at`, and stays dirty
/// so the first sync sends it.
pub(crate) fn add_fortune_sync_columns(conn: &Connection) -> Result<()> {
    for (column, kind) in [
        ("uuid", "TEXT"),
        ("updated_at", "INTEGER NOT NULL DEFAULT 0"),
        (
            "dirty",
            "INTEGER NOT NULL DEFAULT 1 CHECK (dirty IN (0, 1, 2))",
        ),
        (
            "deleted",
            "INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1))",
        ),
    ] {
        let present = conn
            .prepare("SELECT 1 FROM pragma_table_info('aof_fortune') WHERE name = ?1")?
            .exists([column])?;
        if !present {
            conn.execute(
                &format!("ALTER TABLE aof_fortune ADD COLUMN {column} {kind}"),
                [],
            )?;
        }
    }
    conn.execute(
        &format!(
            "UPDATE aof_fortune SET uuid = {} WHERE uuid IS NULL",
            crate::hand_list::NEW_UUID_SQL
        ),
        [],
    )?;
    conn.execute(
        "UPDATE aof_fortune SET updated_at = created_at WHERE updated_at = 0",
        [],
    )?;
    conn.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS aof_fortune_uuid_idx ON aof_fortune (uuid);
         CREATE INDEX IF NOT EXISTS aof_fortune_dirty_idx ON aof_fortune (id) WHERE dirty = 1;",
    )?;
    Ok(())
}

impl Reader {
    /// Up to `limit` Fortune wins written here since the last sync,
    /// tombstones included. Parked rows are left out.
    pub fn aof_fortune_sync_dirty(&self, limit: u32) -> Result<Vec<FortuneSyncRow>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT uuid, won_at, amount, currency, stake, note, created_at, deleted, updated_at
                 FROM aof_fortune WHERE dirty = 1 ORDER BY id LIMIT ?1",
            )?;
            let rows = stmt.query_map([limit], |r| {
                Ok(FortuneSyncRow {
                    id: r.get(0)?,
                    won_at: r.get(1)?,
                    amount: r.get(2)?,
                    currency: r.get(3)?,
                    stake: r.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    note: r.get(5)?,
                    created_at: r.get(6)?,
                    deleted: r.get::<_, i64>(7)? != 0,
                    updated_at: r.get(8)?,
                })
            })?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }
}

impl WriterHandle {
    /// The server has these wins (`(id, updated_at as sent)`, newer or not):
    /// the dirty mark goes, unless the row changed since it was read, and
    /// the tombstones sent are dropped.
    pub fn aof_fortune_sync_pushed(&self, rows: Vec<(String, i64)>) -> Result<()> {
        self.write(move |tx| {
            for (id, updated_at) in &rows {
                tx.prepare_cached(
                    "UPDATE aof_fortune SET dirty = 0
                      WHERE uuid = ?1 AND updated_at = ?2 AND dirty = 1",
                )?
                .execute(params![id, updated_at])?;
                tx.prepare_cached(
                    "DELETE FROM aof_fortune WHERE uuid = ?1 AND deleted = 1 AND dirty = 0",
                )?
                .execute([id])?;
            }
            Ok(())
        })
    }

    /// The server refused these wins (`(id, updated_at as sent)`): parked
    /// until written again or "Sync now".
    pub fn aof_fortune_sync_park(&self, rows: Vec<(String, i64)>) -> Result<()> {
        self.write(move |tx| {
            for (id, updated_at) in &rows {
                tx.prepare_cached(
                    "UPDATE aof_fortune SET dirty = 2
                      WHERE uuid = ?1 AND updated_at = ?2 AND dirty = 1",
                )?
                .execute(params![id, updated_at])?;
            }
            Ok(())
        })
    }

    /// A page of the account's Fortune wins, oldest first, and the `kv`
    /// cursor after it, in one transaction. Last writer wins by
    /// `updated_at`; a tie keeps the row here. A tombstone removes the win.
    pub fn aof_fortune_sync_apply(
        &self,
        rows: Vec<FortuneSyncRow>,
        cursor: Option<(String, String)>,
    ) -> Result<crate::marks_sync::SyncMerge> {
        self.write(move |tx| {
            let mut out = crate::marks_sync::SyncMerge::default();
            for row in &rows {
                let fits = row.amount > 0
                    && rail_aof::stakes::parse_stake_key(&row.stake)
                        .is_some_and(|(_, _, currency)| currency == row.currency);
                if !fits {
                    out.refused += 1;
                    continue;
                }
                let here: Option<i64> = tx
                    .prepare_cached("SELECT updated_at FROM aof_fortune WHERE uuid = ?1")?
                    .query_row([&row.id], |r| r.get(0))
                    .optional()?;
                if here.is_some_and(|at| at >= row.updated_at) {
                    out.kept += 1;
                    continue;
                }
                if row.deleted {
                    let n = tx
                        .prepare_cached("DELETE FROM aof_fortune WHERE uuid = ?1")?
                        .execute([&row.id])?;
                    if n > 0 {
                        out.applied += 1;
                    } else {
                        out.kept += 1;
                    }
                    continue;
                }
                tx.prepare_cached(
                    "INSERT INTO aof_fortune (uuid, won_at, amount, currency, stake, note,
                                              created_at, updated_at, dirty, deleted)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0)
                     ON CONFLICT (uuid) DO UPDATE SET
                       won_at = excluded.won_at, amount = excluded.amount,
                       currency = excluded.currency, stake = excluded.stake,
                       note = excluded.note, created_at = excluded.created_at,
                       updated_at = excluded.updated_at, dirty = 0, deleted = 0",
                )?
                .execute(params![
                    row.id,
                    row.won_at,
                    row.amount,
                    row.currency,
                    row.stake,
                    row.note,
                    row.created_at,
                    row.updated_at
                ])?;
                out.applied += 1;
            }
            crate::marks_sync::write_cursor(tx, cursor.as_ref())?;
            Ok(out)
        })
    }
}
