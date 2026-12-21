//! Local statistics, the write side (docs/RAIL-PLAN.md §3.4, R2.3): the
//! rows of a hand, the rollups they add to, and the hero's EV row, written
//! in the transaction that stores the hand.
//!
//! - **`hand_stats`** (one per hand with kept rows) and **`seat_stats`**
//!   (one per kept seat: [`rail_stats::stored_rows`], the hero always,
//!   villains unless the room is positionally anonymised), derived on the
//!   producer's thread ([`PreparedStats`]). A seat's 90 counters and 7 money
//!   values are one blob ([`encode_seat`]); together with `hands` the rows
//!   give back the engine's `StatsRow` exactly (`tests/stats.rs`).
//! - **`player_rollups`** (site, player, scope, segment): the sums of the
//!   current generation's seat rows with `aggregate`'s default exclusions
//!   (`web/src/lib/stats/rates.ts`: bomb pots left out, EV-cashout
//!   hands left out of the money, `money_hands` counted). **`hero_rollups`**
//!   (segment, position, UTC day, kind): the hero's rows, nothing excluded,
//!   kept apart by [`kind_of`] so a report can apply any of `aggregate`'s
//!   options. **`player_summary`** (site, player; R2.7c): per opponent of a
//!   room with real screen names, the hands seen, first and last seen, and
//!   the hero's hands with them and result against them, cash and
//!   tournament chips apart (the Players list); **`player_hidden`** (site):
//!   the opaque-id opponents' rows, counted but not listed;
//!   **`player_hands`** (player, hand, seat): those opponents' seat rows by
//!   name - not written by the import but by the background pass after it
//!   ([`index_players`], `kv` `players.indexed`), in large sorted chunks:
//!   written with each batch (an index on `seat_stats`, or this table at
//!   each group's flush) it cost the import 4-5 % of its rate (measured), a
//!   page of a name-ordered table touched per opponent per transaction.
//!   A hand whose seat rows a recompute replaces, with an id the pass has
//!   done, gets its entries back with them.
//! - **Summed in memory, added once** ([`Pending`]): a batch's (or a whole
//!   group of batches', `writer::commit_group`) new rows are summed per
//!   rollup key and added with one upsert per key, so a backfill writes a
//!   rollup row per player and segment per transaction, not per seat. A
//!   duplicate hand stores nothing and adds nothing.
//! - **Recomputed beside, swapped in** (R2.11, [`crate::recompute`]): after a
//!   definition change the background pass sums every hand's new rows into
//!   the rollups' twins and stages the rows that differ; one transaction
//!   swaps them in. At every commit **the rollups equal the sums of the
//!   seat rows of the current generation** (`tests/common::assert_rollups`,
//!   after every kill of both crash tests too), and no row is counted twice.
//!   A hand keeps its `hand_stats.id` for good. `kv` `stats.gen` and
//!   `hand_stats.gen` remain from R2.3's rebuild, which started a new
//!   generation and emptied the rollups: rows of an older generation are
//!   left only by a store whose rebuild an older build had not finished, and
//!   the next recompute brings them in.
//! - **EV** (`ev_rows`, `ev_pending`): the hero's EV is computed with the hand
//!   unless its all-in was completed preflop (1.7M boards, 25-46 ms): those
//!   wait in `ev_pending` for the background pass (`crate::background`); an
//!   `EV_VERSION` bump evaluates every hero hand again beside them
//!   ([`crate::recompute`]). Only rows that differ
//!   from the result are stored (`applicable`); any other hero hand's row is
//!   `ev_net = net` (`handEvRow`), implied by its absence from both tables.
//!
//! Nothing here deletes a hand: `hand_stats`, `seat_stats`, `ev_rows` and
//! `ev_pending` cascade with one, but the rollups would keep its counts. A
//! future path that deletes hands must subtract their rows first.

use std::collections::HashMap;
use std::sync::OnceLock;

use rail_core::phf::GameFormat;
use rail_equity::EvRow;
use rail_stats::{COUNTER_COUNT, COUNTER_KEYS, Counter, MONEY_KEYS, Segment, StatsRow};
use rusqlite::{Connection, OptionalExtension, Statement, params};

use crate::batch::{EvPlan, PreparedStats};
use crate::error::{Error, Result};

/// `kv`: the generation the rollups count.
pub const KV_GEN: &str = "stats.gen";
/// `kv`: the `STATS_VERSION` the stored rows and rollups are derived under.
pub const KV_VERSION: &str = "stats.version";
/// `kv` (R2.11): the `SEGMENT_VERSION` the rollups are grouped under.
pub const KV_SEGMENT_VERSION: &str = "stats.segment_version";
/// `kv` (R2.11): moved on by every swap of a recompute; a reader that
/// spreads one answer over several connections compares it.
pub const KV_EPOCH: &str = "stats.epoch";
/// `kv`, R2.3's rebuild (before R2.11): the last `hand_key` it finished. A
/// store an older build left mid-rebuild still has it; opening it starts a
/// recompute instead.
pub const KV_REBUILD_CURSOR: &str = "stats.rebuild.cursor";
/// ...how many hands it had gone through...
pub const KV_REBUILD_DONE: &str = "stats.rebuild.done";
/// ...and how many there were when it started.
pub const KV_REBUILD_TOTAL: &str = "stats.rebuild.total";
/// `kv`: the `EV_VERSION` of the stored EV rows (an `EV_VERSION` bump's
/// recompute sets it when it swaps the new rows in).
pub const KV_EV_VERSION: &str = "ev.version";
/// `kv` (R2.7c): every `hand_stats.id` up to this one has its opponents in
/// `player_hands`; the background pass does the ones after it.
pub const KV_PLAYERS_INDEXED: &str = "players.indexed";

/// How many money columns follow the counters.
pub const MONEY_COUNT: usize = MONEY_KEYS.len();

/// `hero_rollups.kind`: a bomb pot (left out of every default sum)...
pub const KIND_BOMB_POT: i64 = 1;
/// ...a straddled hand (in by default)...
pub const KIND_STRADDLED: i64 = 2;
/// ...an EV-cashout hand (its money left out by default).
pub const KIND_CASHOUT: i64 = 4;

/// The hand-level flags `aggregate` decides on, as a `kind`.
pub fn kind_of(row: &StatsRow) -> i64 {
    let hand = &row.hand;
    (if hand.is_bomb_pot { KIND_BOMB_POT } else { 0 })
        | (if hand.has_straddle { KIND_STRADDLED } else { 0 })
        | (if hand.has_cashout { KIND_CASHOUT } else { 0 })
}

/// A seat's counters and money, as `seat_stats.totals` holds them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeatValues {
    pub counters: [u32; COUNTER_COUNT],
    pub money: [i64; MONEY_COUNT],
}

impl SeatValues {
    /// The values of an engine row.
    pub fn of(row: &StatsRow) -> Self {
        let mut money = [0; MONEY_COUNT];
        for (slot, (_, value)) in money.iter_mut().zip(row.seat.money.columns()) {
            *slot = value;
        }
        Self {
            counters: row.seat.counters.0,
            money,
        }
    }

    /// `net` (minor units).
    pub fn net(&self) -> i64 {
        self.money[2]
    }

    /// `net_bb_milli`.
    pub fn net_bb_milli(&self) -> i64 {
        self.money[3]
    }
}

fn push_varint(out: &mut Vec<u8>, mut value: u64) {
    loop {
        let byte = u8::try_from(value & 0x7f).unwrap_or(0);
        value >>= 7;
        if value == 0 {
            out.push(byte);
            return;
        }
        out.push(byte | 0x80);
    }
}

fn read_varint(bytes: &[u8], at: &mut usize) -> Result<u64> {
    let mut value: u64 = 0;
    for shift in (0..64).step_by(7) {
        let byte = *bytes
            .get(*at)
            .ok_or_else(|| Error::Corrupt("seat totals: truncated".to_owned()))?;
        *at += 1;
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Ok(value);
        }
    }
    Err(Error::Corrupt("seat totals: varint too long".to_owned()))
}

/// `seat_stats.totals`: every value that is not 0, in column order, as a
/// pair of LEB128 varints - the column's index (counters `0..90`, then the
/// money `90..97`) and the value zigzagged. A typical seat is 15-40 bytes
/// where a column per value took ~130.
pub fn encode_seat(values: &SeatValues) -> Vec<u8> {
    let mut out = Vec::with_capacity(48);
    let all = values
        .counters
        .iter()
        .map(|&value| i64::from(value))
        .chain(values.money.iter().copied());
    for (index, value) in all.enumerate() {
        if value != 0 {
            push_varint(&mut out, u64::try_from(index).unwrap_or(u64::MAX));
            // Zigzag: 0, -1, 1, -2, ... -> 0, 1, 2, 3, ...
            let zigzag = (value << 1) ^ (value >> 63);
            push_varint(&mut out, u64::from_ne_bytes(zigzag.to_ne_bytes()));
        }
    }
    out
}

/// Back from [`encode_seat`].
pub fn decode_seat(bytes: &[u8]) -> Result<SeatValues> {
    let mut values = SeatValues {
        counters: [0; COUNTER_COUNT],
        money: [0; MONEY_COUNT],
    };
    let mut at = 0;
    while at < bytes.len() {
        let index = usize::try_from(read_varint(bytes, &mut at)?)
            .map_err(|_| Error::Corrupt("seat totals: index".to_owned()))?;
        let zigzag = i64::from_ne_bytes(read_varint(bytes, &mut at)?.to_ne_bytes());
        let value = ((zigzag >> 1) & i64::MAX) ^ -(zigzag & 1);
        if index < COUNTER_COUNT {
            values.counters[index] = u32::try_from(value)
                .map_err(|_| Error::Corrupt("seat totals: counter".to_owned()))?;
        } else if let Some(slot) = values.money.get_mut(index - COUNTER_COUNT) {
            *slot = value;
        } else {
            return Err(Error::Corrupt("seat totals: column".to_owned()));
        }
    }
    Ok(values)
}

/// The SQL function `rail_counter(totals, index)`: one counter of a
/// `seat_stats.totals` blob ([`encode_seat`]), 0 when it is not there or the
/// blob does not read. The filter by a statistic (2026-12-15, the owner:
/// "click a stat in Reports to filter its hands") reads the hero's counters
/// with it, hand by hand.
pub(crate) const COUNTER_FUNCTION: &str = "rail_counter";

/// Register [`COUNTER_FUNCTION`] on a connection (the writer and every reader).
pub(crate) fn register_functions(conn: &Connection) -> Result<()> {
    use rusqlite::functions::FunctionFlags;
    conn.create_scalar_function(
        COUNTER_FUNCTION,
        2,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| {
            let index = ctx.get::<i64>(1)?;
            let bytes = match ctx.get_raw(0) {
                rusqlite::types::ValueRef::Blob(bytes) => bytes,
                _ => return Ok(0i64),
            };
            Ok(seat_counter(bytes, index).unwrap_or(0))
        },
    )?;
    Ok(())
}

/// One column of an [`encode_seat`] blob without decoding the rest.
fn seat_counter(bytes: &[u8], index: i64) -> Option<i64> {
    let want = u64::try_from(index).ok()?;
    let mut at = 0;
    while at < bytes.len() {
        let column = read_varint(bytes, &mut at).ok()?;
        let zigzag = i64::from_ne_bytes(read_varint(bytes, &mut at).ok()?.to_ne_bytes());
        if column == want {
            return Some(((zigzag >> 1) & i64::MAX) ^ -(zigzag & 1));
        }
    }
    None
}

/// [`decode_seat`]'s values without the zeros, as `(column, value)` in
/// column order, written into `out` (cleared first): what a pass that adds
/// one seat to several sums reads (R2.9, the reports' breakdowns - a seat
/// holds ~7 values of ~97, so adding those beats adding every column). The
/// same checks as [`decode_seat`], and the columns must be in the order
/// [`encode_seat`] writes them.
pub fn decode_seat_sparse(bytes: &[u8], out: &mut Vec<(usize, i64)>) -> Result<()> {
    out.clear();
    let mut at = 0;
    while at < bytes.len() {
        let index = usize::try_from(read_varint(bytes, &mut at)?)
            .map_err(|_| Error::Corrupt("seat totals: index".to_owned()))?;
        let zigzag = i64::from_ne_bytes(read_varint(bytes, &mut at)?.to_ne_bytes());
        let value = ((zigzag >> 1) & i64::MAX) ^ -(zigzag & 1);
        if index < COUNTER_COUNT {
            u32::try_from(value).map_err(|_| Error::Corrupt("seat totals: counter".to_owned()))?;
        } else if index - COUNTER_COUNT >= MONEY_COUNT {
            return Err(Error::Corrupt("seat totals: column".to_owned()));
        }
        if out.last().is_some_and(|&(last, _)| last >= index) {
            return Err(Error::Corrupt("seat totals: order".to_owned()));
        }
        out.push((index, value));
    }
    Ok(())
}

/// Summed counters and money: a rollup row, or any sum of seat rows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Totals {
    /// In [`COUNTER_KEYS`] order; `counters[0]` is `hands`.
    pub counters: [i64; COUNTER_COUNT],
    /// In [`MONEY_KEYS`] order: minor units (one currency only within a
    /// cash segment), `net_bb_milli` in thousandths of a big blind.
    pub money: [i64; MONEY_COUNT],
    /// The hands whose money is in `money` (`aggregate`'s `moneyHands`):
    /// bb/100 divides by this, not by `hands`.
    pub money_hands: i64,
}

impl Default for Totals {
    fn default() -> Self {
        Self {
            counters: [0; COUNTER_COUNT],
            money: [0; MONEY_COUNT],
            money_hands: 0,
        }
    }
}

/// `aggregate`'s options (`AggregateOptions`), as exclusions: the default
/// (all `false`) is `aggregate`'s default.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Exclusions {
    /// Include bomb pots (`bombPots: true`).
    pub bomb_pots: bool,
    /// Include EV-cashout hands' money (`cashouts: true`).
    pub cashouts: bool,
    /// Leave straddled hands out (`straddled: false`).
    pub no_straddled: bool,
}

impl Exclusions {
    /// Whether rows of `kind` count at all, and whether their money does.
    pub fn admits(self, kind: i64) -> (bool, bool) {
        let counted = (kind & KIND_BOMB_POT == 0 || self.bomb_pots)
            && (kind & KIND_STRADDLED == 0 || !self.no_straddled);
        (
            counted,
            counted && (kind & KIND_CASHOUT == 0 || self.cashouts),
        )
    }
}

impl Totals {
    /// Add one seat's values: its counters, and its money when `money`.
    pub fn add_seat(&mut self, values: &SeatValues, money: bool) {
        for (sum, value) in self.counters.iter_mut().zip(values.counters) {
            *sum += i64::from(value);
        }
        if money {
            for (sum, value) in self.money.iter_mut().zip(values.money) {
                *sum += value;
            }
            self.money_hands += i64::from(values.counters[Counter::hands.index()]);
        }
    }

    /// [`Totals::add_seat`] for a seat read by [`decode_seat_sparse`]: the
    /// same sums, adding only the values that are not 0.
    pub fn add_sparse(&mut self, values: &[(usize, i64)], money: bool) {
        let hands = Counter::hands.index();
        for &(index, value) in values {
            if index < COUNTER_COUNT {
                self.counters[index] += value;
                if money && index == hands {
                    self.money_hands += value;
                }
            } else if money {
                self.money[index - COUNTER_COUNT] += value;
            }
        }
    }

    /// Add another sum; only its counters unless `money`.
    pub fn add(&mut self, other: &Self, money: bool) {
        for (sum, value) in self.counters.iter_mut().zip(other.counters) {
            *sum += value;
        }
        if money {
            for (sum, value) in self.money.iter_mut().zip(other.money) {
                *sum += value;
            }
            self.money_hands += other.money_hands;
        }
    }

    /// Take away a part of these sums (R3.7: a player's rollup less its
    /// observed part, [`crate::Reader::hud_own_totals`]): exact, since every
    /// sum is a plain integer sum of seat rows and the part was summed under
    /// the same rules.
    pub fn subtract(&mut self, part: &Self) {
        for (sum, value) in self.counters.iter_mut().zip(part.counters) {
            *sum -= value;
        }
        for (sum, value) in self.money.iter_mut().zip(part.money) {
            *sum -= value;
        }
        self.money_hands -= part.money_hands;
    }

    /// Convert the money into another currency ([`crate::fx`]): every
    /// money column times `factor`, rounded; big blinds stay.
    pub fn scale_money(&mut self, factor: crate::fx::Factor) {
        for (key, value) in MONEY_KEYS.iter().zip(self.money.iter_mut()) {
            if *key != "net_bb_milli" {
                *value = factor.apply(*value);
            }
        }
    }

    /// One counter.
    pub fn get(&self, counter: Counter) -> i64 {
        self.counters[counter.index()]
    }

    /// The `hands` counter.
    pub fn hands(&self) -> i64 {
        self.get(Counter::hands)
    }

    /// A money column by its name (`net`, `net_bb_milli`, ...).
    pub fn money(&self, key: &str) -> Option<i64> {
        MONEY_KEYS
            .iter()
            .position(|name| *name == key)
            .map(|index| self.money[index])
    }

    /// The inputs of a display definition (`rail_stats::display`, R2.4),
    /// without all-in EV (see [`crate::stats_read::HeroTotal::sums`]).
    pub fn sums(&self) -> rail_stats::display::Sums {
        rail_stats::display::Sums {
            counters: self.counters,
            money: self.money,
            money_hands: self.money_hands,
            ev_net_bb_milli: None,
            custom: Vec::new(),
        }
    }

    /// Read the counters, money and `money_hands` from `row`, starting at
    /// column `first` (the order of [`rollup_columns`]).
    pub(crate) fn from_row(row: &rusqlite::Row<'_>, first: usize) -> rusqlite::Result<Self> {
        let mut totals = Self::default();
        let get = |i: usize| -> rusqlite::Result<i64> {
            Ok(row.get::<_, Option<i64>>(first + i)?.unwrap_or(0))
        };
        for (i, value) in totals.counters.iter_mut().enumerate() {
            *value = get(i)?;
        }
        for (i, value) in totals.money.iter_mut().enumerate() {
            *value = get(COUNTER_COUNT + i)?;
        }
        totals.money_hands = get(COUNTER_COUNT + MONEY_COUNT)?;
        Ok(totals)
    }
}

/// The rollups' counter, money and `money_hands` columns, in table order.
pub fn rollup_columns() -> impl Iterator<Item = &'static str> {
    COUNTER_KEYS
        .into_iter()
        .chain(MONEY_KEYS)
        .chain(["money_hands"])
}

/// [`rollup_columns`], comma-separated, each wrapped by `wrap` (`sum({c})`,
/// `{c} = {c} + excluded.{c}`, ...).
pub(crate) fn total_columns(wrap: impl Fn(&str) -> String) -> String {
    rollup_columns().map(wrap).collect::<Vec<_>>().join(", ")
}

/// How many columns [`total_columns`] names.
const TOTAL_COUNT: usize = COUNTER_COUNT + MONEY_COUNT + 1;

fn placeholders(n: usize) -> String {
    (1..=n)
        .map(|i| format!("?{i}"))
        .collect::<Vec<_>>()
        .join(", ")
}

/// Where a [`Pending`]'s sums go: the rollups the screens read, or their
/// twins a recompute fills before it swaps them in ([`crate::recompute`],
/// R2.11).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Target {
    Live,
    Shadow,
}

impl Target {
    const fn index(self) -> usize {
        match self {
            Self::Live => 0,
            Self::Shadow => 1,
        }
    }

    /// The table that takes the sums of the live table `live`.
    pub(crate) const fn table(self, live: Summed) -> &'static str {
        match (self, live) {
            (Self::Live, Summed::Players) => "player_rollups",
            (Self::Live, Summed::Heroes) => "hero_rollups",
            (Self::Live, Summed::Summary) => "player_summary",
            (Self::Live, Summed::Hidden) => "player_hidden",
            (Self::Live, Summed::Observed) => "player_rollups_observed",
            (Self::Shadow, Summed::Players) => "recompute_player_rollups",
            (Self::Shadow, Summed::Heroes) => "recompute_hero_rollups",
            (Self::Shadow, Summed::Summary) => "recompute_player_summary",
            (Self::Shadow, Summed::Hidden) => "recompute_player_hidden",
            (Self::Shadow, Summed::Observed) => "recompute_player_rollups_observed",
        }
    }
}

/// The tables that hold sums of the seat rows (each has a twin a
/// recompute fills: [`Target::Shadow`]).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Summed {
    Players,
    Heroes,
    Summary,
    Hidden,
    /// (R3.7) `player_rollups`' part from hands without a hero seat.
    Observed,
}

impl Summed {
    pub(crate) const ALL: [Self; 5] = [
        Self::Players,
        Self::Heroes,
        Self::Summary,
        Self::Hidden,
        Self::Observed,
    ];
}

/// One SQL text per [`Target`], made once.
type PerTarget = [OnceLock<String>; 2];

fn per_target(
    cell: &'static PerTarget,
    target: Target,
    make: impl FnOnce() -> String,
) -> &'static str {
    cell[target.index()].get_or_init(make)
}

fn upsert_player_sql(target: Target) -> &'static str {
    static SQL: PerTarget = [OnceLock::new(), OnceLock::new()];
    per_target(&SQL, target, || {
        upsert_rollup_sql(target.table(Summed::Players))
    })
}

/// (R3.7) The same upsert into `player_rollups_observed` (or its twin).
fn upsert_observed_sql(target: Target) -> &'static str {
    static SQL: PerTarget = [OnceLock::new(), OnceLock::new()];
    per_target(&SQL, target, || {
        upsert_rollup_sql(target.table(Summed::Observed))
    })
}

/// Add a (site, player, scope, segment) row's sums to `table`.
fn upsert_rollup_sql(table: &str) -> String {
    {
        format!(
            "INSERT INTO {} (site, player, scope, segment_id, last_played_at, {})
             VALUES ({})
             ON CONFLICT (site, player, scope, segment_id) DO UPDATE SET
               last_played_at = CASE WHEN excluded.last_played_at > coalesce(last_played_at, '')
                                     THEN excluded.last_played_at ELSE last_played_at END,
               {}",
            table,
            total_columns(str::to_owned),
            placeholders(5 + TOTAL_COUNT),
            total_columns(|c| format!("{c} = {c} + excluded.{c}"))
        )
    }
}

fn upsert_hero_sql(target: Target) -> &'static str {
    static SQL: PerTarget = [OnceLock::new(), OnceLock::new()];
    per_target(&SQL, target, || {
        format!(
            "INSERT INTO {} (segment_id, position, day, kind, {})
             VALUES ({})
             ON CONFLICT (segment_id, position, day, kind) DO UPDATE SET {}",
            target.table(Summed::Heroes),
            total_columns(str::to_owned),
            placeholders(4 + TOTAL_COUNT),
            total_columns(|c| format!("{c} = {c} + excluded.{c}"))
        )
    })
}

/// One opponent's line of `player_summary`, or a sum of them (R2.7c).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PlayerSeen {
    /// Seat rows counted (bomb pots out).
    pub hands: i64,
    pub first_played_at: Option<String>,
    pub last_played_at: Option<String>,
    /// Hands the hero played too, cash and tournament chips apart.
    pub cash_hands: i64,
    pub chips_hands: i64,
    /// The hero's result in them over the hands whose money counts.
    pub cash_money_hands: i64,
    pub cash_net_bb_milli: i64,
    pub chips_money_hands: i64,
    pub chips_net_bb_milli: i64,
}

impl PlayerSeen {
    /// One seat row: `hero` is the hero's `net_bb_milli` when the hero
    /// played the hand, `money` whether its money counts.
    pub fn seat(played_at: Option<&str>, cash: bool, hero: Option<i64>, money: bool) -> Self {
        let mut seen = Self {
            hands: 1,
            first_played_at: played_at.map(str::to_owned),
            last_played_at: played_at.map(str::to_owned),
            ..Self::default()
        };
        if let Some(net) = hero {
            let (hands, money_hands, sum) = if cash {
                (
                    &mut seen.cash_hands,
                    &mut seen.cash_money_hands,
                    &mut seen.cash_net_bb_milli,
                )
            } else {
                (
                    &mut seen.chips_hands,
                    &mut seen.chips_money_hands,
                    &mut seen.chips_net_bb_milli,
                )
            };
            *hands = 1;
            if money {
                *money_hands = 1;
                *sum = net;
            }
        }
        seen
    }

    /// Add another line: counts summed, the earliest and latest dates kept.
    pub fn add(&mut self, other: &Self) {
        self.hands += other.hands;
        self.cash_hands += other.cash_hands;
        self.chips_hands += other.chips_hands;
        self.cash_money_hands += other.cash_money_hands;
        self.cash_net_bb_milli += other.cash_net_bb_milli;
        self.chips_money_hands += other.chips_money_hands;
        self.chips_net_bb_milli += other.chips_net_bb_milli;
        if let Some(first) = &other.first_played_at
            && self.first_played_at.as_ref().is_none_or(|own| first < own)
        {
            self.first_played_at = Some(first.clone());
        }
        if other.last_played_at > self.last_played_at {
            self.last_played_at.clone_from(&other.last_played_at);
        }
    }
}

fn upsert_seen_sql(target: Target) -> &'static str {
    static SQL: PerTarget = [OnceLock::new(), OnceLock::new()];
    per_target(&SQL, target, || {
        format!(
            "INSERT INTO {} (site, player, hands, first_played_at,
                last_played_at, cash_hands, chips_hands, cash_money_hands, cash_net_bb_milli,
                chips_money_hands, chips_net_bb_milli)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT (site, player) DO UPDATE SET
               hands = hands + excluded.hands,
               first_played_at = CASE WHEN first_played_at IS NULL
                                        OR excluded.first_played_at < first_played_at
                                      THEN excluded.first_played_at ELSE first_played_at END,
               last_played_at = CASE WHEN excluded.last_played_at > coalesce(last_played_at, '')
                                     THEN excluded.last_played_at ELSE last_played_at END,
               cash_hands = cash_hands + excluded.cash_hands,
               chips_hands = chips_hands + excluded.chips_hands,
               cash_money_hands = cash_money_hands + excluded.cash_money_hands,
               cash_net_bb_milli = cash_net_bb_milli + excluded.cash_net_bb_milli,
               chips_money_hands = chips_money_hands + excluded.chips_money_hands,
               chips_net_bb_milli = chips_net_bb_milli + excluded.chips_net_bb_milli",
            target.table(Summed::Summary)
        )
    })
}

fn upsert_hidden_sql(target: Target) -> &'static str {
    static SQL: PerTarget = [OnceLock::new(), OnceLock::new()];
    per_target(&SQL, target, || {
        format!(
            "INSERT INTO {} (site, hands, cash_hands)
             VALUES (?1, ?2, ?3)
             ON CONFLICT (site) DO UPDATE SET hands = hands + excluded.hands,
                                              cash_hands = cash_hands + excluded.cash_hands",
            target.table(Summed::Hidden)
        )
    })
}

pub(crate) const INSERT_HAND_SQL: &str =
    "INSERT INTO hand_stats (hand_key, gen, played_at, segment_id, stats_version,
        site_anonymization, site_id, currency_minor_units, player_count, tournament_id,
        fast_fold, has_straddle, is_bomb_pot, is_big_blind_ante, is_run_it_twice, has_cashout,
        is_walk, street_reached, pot_type, total_pot, house_into_pot, fees)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
             ?19, ?20, ?21, ?22)";

pub(crate) const INSERT_SEAT_SQL: &str =
    "INSERT INTO seat_stats (hand_id, seat, player, scope, is_hero,
        position, hole_cards, hand_class, starting_stack, starting_stack_bb_tenths, totals)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)";

pub(crate) const INSERT_LIST_SQL: &str = "INSERT INTO hand_list (played_at, hand_key, site_hand_id,
        segment_id, hero_position, hero_cards, hero_net, hero_net_bb_milli, hero_stack_bb_tenths,
        board, all_in, showdown, pot_type, currency_symbol, kind, hero_wtsd, currency,
        minor_units, hero_acts, open_tenths, flop_bet_pct, turn_bet_pct, river_bet_pct, flop_made, turn_made, river_made, flop_kicker, turn_kicker, river_kicker, flop_draws, turn_draws, players_flop, hero_ip, vs_seats, vs_positions, buy_in_cents, bounty, tour_level, hero_bluff, vs_bluff, eff_stack_tenths, line_sizes)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37, ?38, ?39, ?40, ?41, ?42)";

/// The hero's actions as `hand_list.hero_acts`: bit `i` of
/// [`crate::hand_list::ACTS`] is set when its counter (or one of them) is.
pub fn hero_acts(counters: &[u32; COUNTER_COUNT]) -> i64 {
    let on = |counter: Counter| counters[counter.index()] > 0;
    let mut bits = 0i64;
    for (i, (_, acts)) in crate::hand_list::ACTS.iter().enumerate() {
        let set = match *acts {
            Acts::Any(list) => list.iter().any(|&counter| on(counter)),
            Acts::Caller => on(Counter::vpip) && !on(Counter::pfr),
        };
        if set {
            bits |= 1 << i;
        }
    }
    bits
}

/// What sets one bit of `hero_acts`.
#[derive(Debug, Clone, Copy)]
pub enum Acts {
    /// Any of these counters.
    Any(&'static [Counter]),
    /// Put money in preflop without raising.
    Caller,
}

/// Version 18's fill: every list row's `hero_acts` from its hero's seat row.
pub(crate) fn fill_hero_acts(conn: &Connection) -> Result<()> {
    // By the list's key (played_at, hand_key): an update by the hand alone
    // would scan the list for every hand.
    let mut read = conn.prepare(
        "SELECT l.played_at, l.hand_key, s.totals FROM hand_list l
         JOIN hand_stats d ON d.hand_key = l.hand_key
         JOIN seat_stats s ON s.hand_id = d.id AND s.is_hero = 1",
    )?;
    let mut write =
        conn.prepare("UPDATE hand_list SET hero_acts = ?3 WHERE played_at = ?1 AND hand_key = ?2")?;
    let mut rows = read.query([])?;
    while let Some(row) = rows.next()? {
        let played_at: String = row.get(0)?;
        let hand_key: String = row.get(1)?;
        let values = decode_seat(&row.get::<_, Vec<u8>>(2)?)?;
        let acts = hero_acts(&values.counters);
        if acts != 0 {
            write.execute(params![played_at, hand_key, acts])?;
        }
    }
    Ok(())
}

pub(crate) const UPSERT_EV_SQL: &str =
    "INSERT INTO ev_rows (hand_key, seat, ev_version, ev_net, ev_net_bb_milli)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT (hand_key) DO UPDATE SET
       seat = excluded.seat, ev_version = excluded.ev_version, ev_net = excluded.ev_net,
       ev_net_bb_milli = excluded.ev_net_bb_milli";

/// Bind `totals` from parameter `first` on.
pub(crate) fn bind_totals(stmt: &mut Statement<'_>, first: usize, totals: &Totals) -> Result<()> {
    for (i, value) in totals.counters.iter().enumerate() {
        stmt.raw_bind_parameter(first + i, value)?;
    }
    for (i, value) in totals.money.iter().enumerate() {
        stmt.raw_bind_parameter(first + COUNTER_COUNT + i, value)?;
    }
    stmt.raw_bind_parameter(first + COUNTER_COUNT + MONEY_COUNT, totals.money_hands)?;
    Ok(())
}

pub(crate) fn to_i64(value: usize, what: &'static str) -> Result<i64> {
    i64::try_from(value).map_err(|_| Error::OutOfRange(what))
}

/// A `kv` value.
pub(crate) fn kv_get(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .prepare_cached("SELECT value FROM kv WHERE key = ?1")?
        .query_row([key], |row| row.get(0))
        .optional()?)
}

/// Set a `kv` value.
pub(crate) fn kv_set(conn: &Connection, key: &str, value: &str) -> Result<()> {
    conn.prepare_cached(
        "INSERT INTO kv (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value,
                                         updated_at = excluded.updated_at",
    )?
    .execute(params![key, value, crate::time::now_ms()])?;
    Ok(())
}

pub(crate) fn kv_i64(conn: &Connection, key: &str) -> Result<Option<i64>> {
    kv_get(conn, key)?
        .map(|value| {
            value
                .parse()
                .map_err(|_| Error::Corrupt(format!("kv {key} is not a number: {value}")))
        })
        .transpose()
}

/// The generation the rollups count (0 before the first one).
pub fn current_gen(conn: &Connection) -> Result<i64> {
    Ok(kv_i64(conn, KV_GEN)?.unwrap_or(0))
}

/// `segments.id` of `segment`, added when new.
pub(crate) fn segment_id(conn: &Connection, segment: &Segment) -> Result<i64> {
    let stake = segment.stake.key();
    let key = params![
        segment.site,
        segment.format.as_str(),
        segment.variant.as_str(),
        segment.limit.as_str(),
        segment.size.as_str(),
        stake
    ];
    let found: Option<i64> = conn
        .prepare_cached(
            "SELECT id FROM segments WHERE site = ?1 AND game_format = ?2 AND variant = ?3
                                       AND limit_type = ?4 AND size_class = ?5 AND stake = ?6",
        )?
        .query_row(key, |row| row.get(0))
        .optional()?;
    if let Some(id) = found {
        return Ok(id);
    }
    Ok(conn
        .prepare_cached(
            "INSERT INTO segments (site, game_format, variant, limit_type, size_class, stake)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
        )?
        .query_row(key, |row| row.get(0))?)
}

/// A player's rollup key: site, player, scope, segment.
type PlayerKey = (String, String, String, i64);
/// A hero rollup key: segment, position (`""` for none), UTC day, kind.
type HeroKey = (i64, String, String, i64);

/// The UTC day of an ISO `played_at`, `""` without one.
pub(crate) fn day_of(played_at: Option<&str>) -> &str {
    played_at.and_then(|at| at.get(..10)).unwrap_or("")
}

/// A hand as the rollups see it: where its seats are summed.
#[derive(Debug, Clone, Copy)]
pub(crate) struct HandSum<'a> {
    /// `segments.site`.
    pub site: &'a str,
    pub segment_id: i64,
    pub played_at: Option<&'a str>,
    /// [`kind_of`].
    pub kind: i64,
    /// A cash game (the Players list keeps cash and chips apart).
    pub cash: bool,
    /// The hero's `net_bb_milli` when the hero played the hand.
    pub hero_net: Option<i64>,
}

/// A seat as the rollups see it.
#[derive(Debug, Clone, Copy)]
pub(crate) struct SeatSum<'a> {
    pub player: &'a str,
    pub scope: &'a str,
    pub is_hero: bool,
    /// `""` for none.
    pub position: &'a str,
    pub values: &'a SeatValues,
}

impl<'a> HandSum<'a> {
    /// A prepared hand's (it has rows) in segment `segment_id`.
    pub(crate) fn of(stats: &'a PreparedStats, segment_id: i64) -> Option<Self> {
        let first = &stats.rows.first()?.row;
        Some(Self {
            site: &stats.segment.site,
            segment_id,
            played_at: first.hand.played_at.as_deref(),
            kind: kind_of(first),
            cash: stats.segment.format == GameFormat::Cash,
            hero_net: stats
                .rows
                .iter()
                .find(|seat| seat.row.seat.is_hero)
                .map(|seat| seat.values.net_bb_milli()),
        })
    }
}

impl<'a> SeatSum<'a> {
    /// A prepared seat's.
    pub(crate) fn of(seat: &'a crate::batch::PreparedSeat) -> Self {
        Self {
            player: &seat.row.seat.player,
            scope: &seat.scope,
            is_hero: seat.row.seat.is_hero,
            position: seat
                .row
                .seat
                .position
                .map_or("", |position| position.as_str()),
            values: &seat.values,
        }
    }
}

/// Statistics written in one transaction: the rows as they come, the
/// rollups summed in memory and added by [`Pending::flush`]. A group of
/// batches (`writer::commit_group`) gives each batch a [`Pending::child`]
/// and [`Pending::merge`]s it once the batch's savepoint commits. A
/// recompute (R2.11) sums into a [`Target::Shadow`] one, whose
/// [`Pending::flush`] adds to the rollups' twins.
#[derive(Debug)]
pub(crate) struct Pending {
    target: Target,
    generation: i64,
    segments: HashMap<Segment, i64>,
    players: HashMap<PlayerKey, (Totals, Option<String>)>,
    /// (R3.7) `players`' part from hands without a hero seat.
    observed: HashMap<PlayerKey, (Totals, Option<String>)>,
    heroes: HashMap<HeroKey, Totals>,
    /// `player_summary` by (site, player) (R2.7c).
    seen: HashMap<(String, String), PlayerSeen>,
    /// `player_hidden` by site: (hands, of which cash).
    hidden: HashMap<String, (i64, i64)>,
    /// `player_hands`: (player, `hand_stats.id`, seat) of hands whose id
    /// the background pass has gone past: the others are the pass's.
    hands: Vec<(String, i64, u32)>,
    /// `kv` `players.indexed` when the transaction began.
    indexed: i64,
}

impl Pending {
    /// For the current generation.
    pub(crate) fn new(conn: &Connection) -> Result<Self> {
        Ok(Self {
            target: Target::Live,
            generation: current_gen(conn)?,
            segments: HashMap::new(),
            players: HashMap::new(),
            observed: HashMap::new(),
            heroes: HashMap::new(),
            seen: HashMap::new(),
            hidden: HashMap::new(),
            hands: Vec::new(),
            indexed: kv_i64(conn, KV_PLAYERS_INDEXED)?.unwrap_or(0),
        })
    }

    /// Sums for the rollups' twins (a recompute's, R2.11): only
    /// [`Pending::count`] and [`Pending::flush`] - it writes no rows.
    pub(crate) fn shadow() -> Self {
        Self {
            target: Target::Shadow,
            generation: 0,
            segments: HashMap::new(),
            players: HashMap::new(),
            observed: HashMap::new(),
            heroes: HashMap::new(),
            seen: HashMap::new(),
            hidden: HashMap::new(),
            hands: Vec::new(),
            indexed: 0,
        }
    }

    /// An empty one for a batch inside this one's transaction (the
    /// segments known so far shared).
    pub(crate) fn child(&self) -> Self {
        Self {
            target: self.target,
            generation: self.generation,
            segments: self.segments.clone(),
            players: HashMap::new(),
            observed: HashMap::new(),
            heroes: HashMap::new(),
            seen: HashMap::new(),
            hidden: HashMap::new(),
            hands: Vec::new(),
            indexed: self.indexed,
        }
    }

    /// Take a committed batch's sums (and the segments it added).
    pub(crate) fn merge(&mut self, child: Self) {
        self.segments.extend(child.segments);
        for (key, (totals, last)) in child.players {
            let (sum, newest) = self.players.entry(key).or_default();
            sum.add(&totals, true);
            if last > *newest {
                *newest = last;
            }
        }
        for (key, (totals, last)) in child.observed {
            let (sum, newest) = self.observed.entry(key).or_default();
            sum.add(&totals, true);
            if last > *newest {
                *newest = last;
            }
        }
        for (key, totals) in child.heroes {
            self.heroes.entry(key).or_default().add(&totals, true);
        }
        for (key, seen) in child.seen {
            self.seen.entry(key).or_default().add(&seen);
        }
        for (site, (hands, cash)) in child.hidden {
            let sum = self.hidden.entry(site).or_default();
            sum.0 += hands;
            sum.1 += cash;
        }
        self.hands.extend(child.hands);
    }

    fn segment_id(&mut self, conn: &Connection, segment: &Segment) -> Result<i64> {
        if let Some(&id) = self.segments.get(segment) {
            return Ok(id);
        }
        let id = segment_id(conn, segment)?;
        self.segments.insert(segment.clone(), id);
        Ok(id)
    }

    /// Add one seat row of `hand` to the sums: the HUD's (`aggregate`'s
    /// defaults; R3.7: and their observed part when the hand has no hero
    /// seat), the Players list's and the hero's.
    pub(crate) fn count(&mut self, hand: &HandSum<'_>, seat: &SeatSum<'_>) {
        let (counted, money) = Exclusions::default().admits(hand.kind);
        if counted {
            let key = (
                hand.site.to_owned(),
                seat.player.to_owned(),
                seat.scope.to_owned(),
                hand.segment_id,
            );
            // A hand the user did not play: no hero seat (`hero_net` is the
            // hero's result whenever the hand has one).
            if hand.hero_net.is_none() {
                let (totals, last) = self.observed.entry(key.clone()).or_default();
                totals.add_seat(seat.values, money);
                if hand.played_at > last.as_deref() {
                    *last = hand.played_at.map(str::to_owned);
                }
            }
            let (totals, last) = self.players.entry(key).or_default();
            totals.add_seat(seat.values, money);
            if hand.played_at > last.as_deref() {
                *last = hand.played_at.map(str::to_owned);
            }
            if !seat.is_hero {
                if seat.scope.is_empty() {
                    if !seat.player.is_empty() {
                        self.seen
                            .entry((hand.site.to_owned(), seat.player.to_owned()))
                            .or_default()
                            .add(&PlayerSeen::seat(
                                hand.played_at,
                                hand.cash,
                                hand.hero_net,
                                money,
                            ));
                    }
                } else {
                    let sum = self.hidden.entry(hand.site.to_owned()).or_default();
                    sum.0 += 1;
                    sum.1 += i64::from(hand.cash);
                }
            }
        }
        // The hero's: everything, by kind.
        if seat.is_hero {
            self.heroes
                .entry((
                    hand.segment_id,
                    seat.position.to_owned(),
                    day_of(hand.played_at).to_owned(),
                    hand.kind,
                ))
                .or_default()
                .add_seat(seat.values, true);
        }
    }

    /// (Hand deletion, store version 26) Turn the sums of rows about to go
    /// into what [`Pending::flush`] must add to take them out: every count
    /// and sum negated, no dates (a newest or earliest date cannot be taken
    /// back by a sum: `rail_store::delete` looks each one up again), no
    /// `player_hands` entries (they go with their seat rows, by trigger).
    pub(crate) fn negate(&mut self) {
        fn flip(totals: &mut Totals) {
            for value in &mut totals.counters {
                *value = -*value;
            }
            for value in &mut totals.money {
                *value = -*value;
            }
            totals.money_hands = -totals.money_hands;
        }
        for (totals, last) in self.players.values_mut().chain(self.observed.values_mut()) {
            flip(totals);
            *last = None;
        }
        for totals in self.heroes.values_mut() {
            flip(totals);
        }
        for seen in self.seen.values_mut() {
            *seen = PlayerSeen {
                hands: -seen.hands,
                first_played_at: None,
                last_played_at: None,
                cash_hands: -seen.cash_hands,
                chips_hands: -seen.chips_hands,
                cash_money_hands: -seen.cash_money_hands,
                cash_net_bb_milli: -seen.cash_net_bb_milli,
                chips_money_hands: -seen.chips_money_hands,
                chips_net_bb_milli: -seen.chips_net_bb_milli,
            };
        }
        for (hands, cash) in self.hidden.values_mut() {
            *hands = -*hands;
            *cash = -*cash;
        }
        self.hands.clear();
    }

    /// Write a hand's rows (it has none) and count them.
    fn add_rows(&mut self, conn: &Connection, hand_key: &str, stats: &PreparedStats) -> Result<()> {
        let Some(first) = stats.rows.first().map(|seat| &seat.row) else {
            return Ok(());
        };
        let segment_id = self.segment_id(conn, &stats.segment)?;
        let hand = &first.hand;
        conn.prepare_cached(INSERT_HAND_SQL)?.execute(params![
            hand_key,
            self.generation,
            hand.played_at,
            segment_id,
            hand.stats_version,
            stats.anonymization.as_str(),
            hand.site_id,
            hand.currency_minor_units,
            to_i64(hand.player_count, "player_count")?,
            hand.tournament_id,
            hand.fast_fold,
            hand.has_straddle,
            hand.is_bomb_pot,
            hand.is_big_blind_ante,
            hand.is_run_it_twice,
            hand.has_cashout,
            hand.is_walk,
            hand.street_reached.as_str(),
            hand.pot_type.as_str(),
            hand.total_pot,
            hand.house_into_pot,
            hand.fees,
        ])?;
        // `execute` + the rowid rather than `RETURNING id` through
        // `query_row`: profiled, that spent a third of the insert's time in
        // resetting the statement.
        let hand_id = conn.last_insert_rowid();
        let kind = kind_of(first);
        let played_at = hand.played_at.as_deref();
        // The Hands list's row (R2.7a), deleted with the `hand_stats` row by
        // a trigger.
        let hero = stats.rows.iter().find(|seat| seat.row.seat.is_hero);
        conn.prepare_cached(INSERT_LIST_SQL)?.execute(params![
            played_at.unwrap_or(""),
            hand_key,
            hand.hand_id,
            segment_id,
            hero.and_then(|seat| seat.row.seat.position.map(|position| position.as_str())),
            hero.map(|seat| seat.hole_cards.as_str()),
            hero.map(|seat| seat.values.net()),
            hero.map(|seat| seat.values.net_bb_milli()),
            hero.map(|seat| seat.row.seat.starting_stack_bb_tenths),
            stats.list.board,
            stats.list.all_in,
            stats.list.showdown,
            hand.pot_type.as_str(),
            stats.list.currency_symbol,
            kind,
            hero.is_some_and(|seat| seat.values.counters[Counter::wtsd.index()] > 0),
            stats.list.currency,
            hand.currency_minor_units,
            hero.map_or(0, |seat| hero_acts(&seat.values.counters)),
            stats.list.extras.open_tenths,
            stats.list.extras.bet_pct[0],
            stats.list.extras.bet_pct[1],
            stats.list.extras.bet_pct[2],
            stats.list.extras.made[0],
            stats.list.extras.made[1],
            stats.list.extras.made[2],
            stats.list.extras.kicker[0],
            stats.list.extras.kicker[1],
            stats.list.extras.kicker[2],
            stats.list.extras.draws[0],
            stats.list.extras.draws[1],
            stats.list.extras.players_flop,
            stats.list.extras.hero_ip,
            stats.list.extras.vs_seats,
            stats.list.extras.vs_positions,
            stats.list.extras.buy_in_cents,
            stats.list.extras.bounty,
            stats.list.extras.level,
            stats.list.extras.bluff[0],
            stats.list.extras.bluff[1],
            stats.list.extras.eff_stack_tenths,
            stats.list.extras.line_sizes,
        ])?;
        // The Players list's lines (R2.7c): the hero's result in this hand.
        let sum = HandSum {
            site: &stats.segment.site,
            segment_id,
            played_at,
            kind,
            cash: stats.segment.format == GameFormat::Cash,
            hero_net: hero.map(|seat| seat.values.net_bb_milli()),
        };
        let mut insert = conn.prepare_cached(INSERT_SEAT_SQL)?;
        for prepared in &stats.rows {
            let (seat, scope) = (&prepared.row.seat, &prepared.scope);
            let position = seat.position.map(|position| position.as_str());
            insert.execute(params![
                hand_id,
                seat.seat,
                seat.player,
                scope,
                seat.is_hero,
                position,
                prepared.hole_cards,
                seat.hand_class,
                seat.starting_stack,
                seat.starting_stack_bb_tenths,
                prepared.totals,
            ])?;
            // An opponent of a room with real names, by name (R2.7c), when
            // the background pass will not get to this id.
            if hand_id <= self.indexed
                && !seat.is_hero
                && scope.is_empty()
                && !seat.player.is_empty()
            {
                self.hands.push((seat.player.clone(), hand_id, seat.seat));
            }
            self.count(&sum, &SeatSum::of(prepared));
        }
        Ok(())
    }

    /// A hand new to the store: its rows, and its EV row or its place in the
    /// EV queue.
    pub(crate) fn add_hand(
        &mut self,
        conn: &Connection,
        hand_key: &str,
        stats: &PreparedStats,
    ) -> Result<()> {
        self.add_rows(conn, hand_key, stats)?;
        match &stats.ev {
            EvPlan::NoHero => {}
            EvPlan::Row(row) => {
                if row.applicable {
                    upsert_ev(conn, row)?;
                }
            }
            EvPlan::Deferred => enqueue_ev(conn, hand_key)?,
        }
        Ok(())
    }

    /// Add the sums to the rollups (or to their twins).
    pub(crate) fn flush(mut self, conn: &Connection) -> Result<()> {
        let target = self.target;
        if !self.hands.is_empty() {
            // In key order: each page of the table is visited once.
            self.hands.sort_unstable();
            let mut insert = conn.prepare_cached(
                "INSERT OR IGNORE INTO player_hands (player, hand_id, seat) VALUES (?1, ?2, ?3)",
            )?;
            for (player, hand_id, seat) in &self.hands {
                insert.execute(params![player, hand_id, seat])?;
            }
        }
        if !self.players.is_empty() {
            let mut upsert = conn.prepare_cached(upsert_player_sql(target))?;
            for ((site, player, scope, segment_id), (totals, last)) in &self.players {
                upsert.raw_bind_parameter(1, site)?;
                upsert.raw_bind_parameter(2, player)?;
                upsert.raw_bind_parameter(3, scope)?;
                upsert.raw_bind_parameter(4, segment_id)?;
                upsert.raw_bind_parameter(5, last)?;
                bind_totals(&mut upsert, 6, totals)?;
                upsert.raw_execute()?;
            }
        }
        if !self.observed.is_empty() {
            let mut upsert = conn.prepare_cached(upsert_observed_sql(target))?;
            for ((site, player, scope, segment_id), (totals, last)) in &self.observed {
                upsert.raw_bind_parameter(1, site)?;
                upsert.raw_bind_parameter(2, player)?;
                upsert.raw_bind_parameter(3, scope)?;
                upsert.raw_bind_parameter(4, segment_id)?;
                upsert.raw_bind_parameter(5, last)?;
                bind_totals(&mut upsert, 6, totals)?;
                upsert.raw_execute()?;
            }
        }
        if !self.seen.is_empty() {
            let mut upsert = conn.prepare_cached(upsert_seen_sql(target))?;
            for ((site, player), seen) in &self.seen {
                upsert.execute(params![
                    site,
                    player,
                    seen.hands,
                    seen.first_played_at,
                    seen.last_played_at,
                    seen.cash_hands,
                    seen.chips_hands,
                    seen.cash_money_hands,
                    seen.cash_net_bb_milli,
                    seen.chips_money_hands,
                    seen.chips_net_bb_milli,
                ])?;
            }
        }
        if !self.hidden.is_empty() {
            let mut upsert = conn.prepare_cached(upsert_hidden_sql(target))?;
            for (site, (hands, cash)) in &self.hidden {
                upsert.execute(params![site, hands, cash])?;
            }
        }
        if !self.heroes.is_empty() {
            let mut upsert = conn.prepare_cached(upsert_hero_sql(target))?;
            for ((segment_id, position, day, kind), totals) in &self.heroes {
                upsert.raw_bind_parameter(1, segment_id)?;
                upsert.raw_bind_parameter(2, position)?;
                upsert.raw_bind_parameter(3, day)?;
                upsert.raw_bind_parameter(4, kind)?;
                bind_totals(&mut upsert, 5, totals)?;
                upsert.raw_execute()?;
            }
        }
        Ok(())
    }
}

/// (R3.7, store migration 14) Fill `player_rollups_observed` from the
/// stored rows: the current generation's seat rows of hands without a hero
/// seat, summed as [`Pending::count`] sums them. When there are any, the
/// user's own statistics are counted again (their observed part,
/// `custom_player_rollups_observed`, comes from the decision events only the
/// custom pass derives). Runs once, inside the migration's transaction.
pub(crate) fn fill_observed(conn: &Connection) -> Result<()> {
    let generation = current_gen(conn)?;
    let mut pending = Pending::new(conn)?;
    let mut stmt = conn.prepare(
        "SELECT g.site, s.player, s.scope, d.segment_id, d.played_at, d.is_bomb_pot,
                d.has_straddle, d.has_cashout, s.totals
         FROM hand_stats d
         JOIN segments g ON g.id = d.segment_id
         JOIN seat_stats s ON s.hand_id = d.id
         WHERE d.gen = ?1
           AND NOT EXISTS (SELECT 1 FROM seat_stats h WHERE h.hand_id = d.id AND h.is_hero = 1)",
    )?;
    let mut rows = stmt.query([generation])?;
    let mut any = false;
    while let Some(row) = rows.next()? {
        any = true;
        let kind = (if row.get::<_, bool>(5)? {
            KIND_BOMB_POT
        } else {
            0
        }) | (if row.get::<_, bool>(6)? {
            KIND_STRADDLED
        } else {
            0
        }) | (if row.get::<_, bool>(7)? {
            KIND_CASHOUT
        } else {
            0
        });
        let (counted, money) = Exclusions::default().admits(kind);
        if !counted {
            continue;
        }
        let values = decode_seat(&row.get::<_, Vec<u8>>(8)?)?;
        let played_at: Option<String> = row.get(4)?;
        let (totals, last) = pending
            .observed
            .entry((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            .or_default();
        totals.add_seat(&values, money);
        if played_at > *last {
            *last = played_at;
        }
    }
    drop(rows);
    drop(stmt);
    pending.flush(conn)?;
    if any {
        crate::custom::reset_custom_counts(conn)?;
    }
    Ok(())
}

/// One step of the background pass's `player_hands` (R2.7c): the
/// opponents of the next `hands` `hand_stats` rows after `kv`
/// `players.indexed`, sorted and written in one go, and the mark moved.
/// Returns the hands gone through (0: nothing left).
pub fn index_players(conn: &Connection, hands: u32) -> Result<usize> {
    let after = kv_i64(conn, KV_PLAYERS_INDEXED)?.unwrap_or(0);
    let (upto, n): (Option<i64>, i64) = conn
        .prepare_cached(
            "SELECT max(id), count(*) FROM
               (SELECT id FROM hand_stats WHERE id > ?1 ORDER BY id LIMIT ?2)",
        )?
        .query_row(params![after, hands], |row| Ok((row.get(0)?, row.get(1)?)))?;
    let Some(upto) = upto else {
        return Ok(0);
    };
    let mut entries: Vec<(String, i64, u32)> = conn
        .prepare_cached(
            "SELECT player, hand_id, seat FROM seat_stats
             WHERE hand_id > ?1 AND hand_id <= ?2 AND is_hero = 0 AND scope = ''
               AND player <> ''",
        )?
        .query_map(params![after, upto], |row| {
            Ok((row.get(0)?, row.get(1)?, row.get(2)?))
        })?
        .collect::<rusqlite::Result<_>>()?;
    entries.sort_unstable();
    let mut insert = conn.prepare_cached(
        "INSERT OR IGNORE INTO player_hands (player, hand_id, seat) VALUES (?1, ?2, ?3)",
    )?;
    for (player, hand_id, seat) in &entries {
        insert.execute(params![player, hand_id, seat])?;
    }
    kv_set(conn, KV_PLAYERS_INDEXED, &upto.to_string())?;
    usize::try_from(n).map_err(|_| Error::OutOfRange("hands"))
}

/// Hands whose opponents the background pass has not written to
/// `player_hands` yet.
pub fn players_unindexed(conn: &Connection) -> Result<u64> {
    let after = kv_i64(conn, KV_PLAYERS_INDEXED)?.unwrap_or(0);
    let n: i64 = conn
        .prepare_cached("SELECT count(*) FROM hand_stats WHERE id > ?1")?
        .query_row([after], |row| row.get(0))?;
    u64::try_from(n).map_err(|_| Error::OutOfRange("count"))
}

/// Store (or replace) an applicable EV row.
pub(crate) fn upsert_ev(conn: &Connection, row: &EvRow) -> Result<()> {
    conn.prepare_cached(UPSERT_EV_SQL)?.execute(params![
        row.hand_key,
        row.seat,
        row.ev_version,
        row.ev_net,
        row.ev_net_bb_milli
    ])?;
    Ok(())
}

/// A hand's EV is known now: an applicable row is stored, any other leaves
/// none; the hand leaves the queue.
pub(crate) fn settle_ev(conn: &Connection, hand_key: &str, row: Option<&EvRow>) -> Result<()> {
    match row.filter(|row| row.applicable) {
        Some(row) => upsert_ev(conn, row)?,
        None => {
            conn.prepare_cached("DELETE FROM ev_rows WHERE hand_key = ?1")?
                .execute([hand_key])?;
        }
    }
    conn.prepare_cached("DELETE FROM ev_pending WHERE hand_key = ?1")?
        .execute([hand_key])?;
    Ok(())
}

/// Queue a hand for the background EV pass. A queued hand has no EV row
/// (R2.11: the reports read every stored row, whatever its version, so a
/// hand is in one of the two tables or in neither).
pub(crate) fn enqueue_ev(conn: &Connection, hand_key: &str) -> Result<()> {
    conn.prepare_cached("DELETE FROM ev_rows WHERE hand_key = ?1")?
        .execute([hand_key])?;
    conn.prepare_cached("INSERT OR IGNORE INTO ev_pending (hand_key) VALUES (?1)")?
        .execute([hand_key])?;
    Ok(())
}

/// "Rebuild statistics": every hand's statistics worked out again from its
/// stored PHF and swapped in when done ([`crate::recompute::begin_rows`] -
/// the statistics the screens read stay whole meanwhile, and only the rows
/// that come out different are rewritten). Returns the hands to go
/// through.
pub fn begin_rebuild(conn: &Connection) -> Result<u64> {
    crate::recompute::begin_rows(conn, crate::recompute::RowsJob::Rows)
}

/// On open: bring the statistics up to this build's definitions - the
/// jobs of [`crate::recompute::ensure_current`], the user's own
/// statistics' events version, and the Analytics catalogue's rates as
/// custom statistics (docs/ANALYTICS.md Step 10).
pub(crate) fn ensure_current(conn: &mut Connection) -> Result<()> {
    let tx = conn.transaction()?;
    crate::recompute::ensure_current(&tx)?;
    crate::custom::ensure_events_version(&tx)?;
    crate::pool::install_analytics_stats(&tx)?;
    tx.commit()?;
    Ok(())
}

/// Apply EV results computed by the background pass: per hand its row
/// (`None`: no hero after all, or its PHF could not be read back). Each
/// hand leaves the queue.
pub fn apply_ev_rows(conn: &Connection, rows: &[(String, Option<EvRow>)]) -> Result<()> {
    for (hand_key, row) in rows {
        settle_ev(conn, hand_key, row.as_ref())?;
        set_list_all_in(
            conn,
            hand_key,
            row.as_ref().is_some_and(|row| row.applicable),
        )?;
    }
    Ok(())
}

/// The list's all-in flag of a hand once its EV is known (a preflop
/// all-in's row was written with the flag on, before the pass evaluated
/// it: [`crate::ListFacts::all_in`]).
pub(crate) fn set_list_all_in(conn: &Connection, hand_key: &str, all_in: bool) -> Result<()> {
    conn.prepare_cached(
        "UPDATE hand_list SET all_in = ?2
         WHERE hand_key = ?1
           AND played_at = (SELECT coalesce(played_at, '') FROM hand_stats WHERE hand_key = ?1)
           AND all_in <> ?2",
    )?
    .execute(params![hand_key, all_in])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{MONEY_COUNT, SeatValues, Totals, decode_seat, decode_seat_sparse, encode_seat};
    use rail_stats::COUNTER_COUNT;

    #[test]
    fn seat_values_round_trip() {
        let mut values = SeatValues {
            counters: [0; COUNTER_COUNT],
            money: [0; MONEY_COUNT],
        };
        assert!(encode_seat(&values).is_empty());
        values.counters[0] = 1;
        values.counters[17] = 300;
        values.counters[COUNTER_COUNT - 1] = u32::MAX;
        values.money = [5, -7, i64::MIN, i64::MAX, 1 << 40, -(1 << 40), -1];
        let bytes = encode_seat(&values);
        assert_eq!(decode_seat(&bytes).expect("decode"), values);
        assert!(decode_seat(&bytes[..bytes.len() - 1]).is_err());
        assert!(decode_seat(&[120, 2]).is_err(), "no such column");
    }

    #[test]
    fn sparse_seats_add_up_as_whole_ones() {
        let mut values = SeatValues {
            counters: [0; COUNTER_COUNT],
            money: [0; MONEY_COUNT],
        };
        values.counters[0] = 1;
        values.counters[3] = 1;
        values.counters[COUNTER_COUNT - 1] = 7;
        values.money = [5, -7, 0, 12_345, 1 << 40, 0, -1];
        let bytes = encode_seat(&values);
        let mut sparse = Vec::new();
        decode_seat_sparse(&bytes, &mut sparse).expect("decode");
        assert_eq!(sparse.len(), 8);
        for money in [true, false] {
            let (mut whole, mut part) = (Totals::default(), Totals::default());
            for _ in 0..3 {
                whole.add_seat(&decode_seat(&bytes).expect("decode"), money);
                part.add_sparse(&sparse, money);
            }
            assert_eq!(whole, part, "money {money}");
        }
        assert!(decode_seat_sparse(&bytes[..bytes.len() - 1], &mut sparse).is_err());
        assert!(
            decode_seat_sparse(&[120, 2], &mut sparse).is_err(),
            "no such column"
        );
        assert!(
            decode_seat_sparse(&[3, 2, 3, 2], &mut sparse).is_err(),
            "out of order"
        );
    }
}
