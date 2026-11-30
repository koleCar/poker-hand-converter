//! Local statistics, the read side (R2.3): what the HUD (R3.7), the
//! display definitions (R2.4) and the desktop's reports (R2.7) ask.
//!
//! - **A player's rollup** for one segment ([`Reader::player_rollup`]) or
//!   for every segment of a site ([`Reader::player_rollups`]): a range of
//!   `player_rollups`' primary key, `(site, player, scope, segment)`. The
//!   sums are `aggregate`'s with its defaults (bomb pots out, EV-cashout
//!   money out).
//! - **The HUD's lookup** ([`Reader::hud_totals`]): one sum per player of a
//!   table, over the segments the HUD counts (the table's own, a set of
//!   them, or all of the site's): one key range per player.
//!   [`Reader::hud_own_totals`] (R3.7) is the same without the hands the
//!   user did not play (`player_rollups_observed` taken away): a room whose
//!   rules allow statistics from the user's own hands only. The table's
//!   segment is its hand's ([`Reader::hud_hand`]); a HUD started while a
//!   table is open finds that table's latest hand with
//!   [`Reader::latest_hand_of_table`].
//! - **The hero's totals** ([`Reader::hero_totals`]) by segment and
//!   position over a date range, with any of `aggregate`'s options: whole
//!   UTC days from `hero_rollups`, the partial days at the two ends from the
//!   hero's seat rows (exact for any range: a report's local-time range is
//!   passed as UTC instants), and the all-in EV adjustment from the few
//!   stored `ev_rows`.
//!
//! Every answer is read in one transaction (`Reader::with`): a recompute
//! (R2.11) swaps its new statistics in with one commit, so an answer is the
//! old statistics or the new ones, never a mix. While a recompute's rows job
//! fills a store that had no statistics (`RebuildState::fills`), the
//! numbers grow as it gets through the hands. The EV adjustment reads every
//! stored row, whatever its `ev_version`: an `EV_VERSION` bump's job swaps
//! the new rows in when it is done.

use std::collections::BTreeMap;

use rail_core::phf::{GameFormat, LimitType, Variant};
use rail_stats::{Segment, SizeClass, Stake};
use rusqlite::types::Value;
use rusqlite::{OptionalExtension, params, params_from_iter};

use crate::error::{Error, Result};
use crate::read::Reader;
use crate::recompute::{EvRecomputeState, RebuildState, epoch, ev_state, rows_state};
use crate::stats::{
    Exclusions, KIND_BOMB_POT, KIND_CASHOUT, KIND_STRADDLED, Totals, current_gen, decode_seat,
    kv_get, total_columns,
};

/// A segment and its id in this store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SegmentRow {
    pub id: i64,
    pub segment: Segment,
}

/// A stored hand as the HUD hears of it ([`Reader::newest_hands_of_file`],
/// [`Reader::latest_hand_of_table`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportedHand {
    pub hand_key: String,
    /// The rollups' site (`segments.site`): what `hud_totals` takes.
    pub site: String,
    pub table: Option<String>,
    /// Every kept seat, in seat order; seats without a name left out.
    pub players: Vec<HandSeat>,
}

/// One kept seat of an [`ImportedHand`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HandSeat {
    /// The seat number the hand gives (`seat_stats.seat`): where the HUD
    /// draws the player's panel (R3.4, R3.6).
    pub seat: u32,
    pub player: String,
    /// `""`, or an opaque-id villain's session (`player_rollups.scope`).
    pub scope: String,
    pub hero: bool,
    /// (R3.9) The starting stack, tenths of a big blind
    /// (`seat_stats.starting_stack_bb_tenths`); `None` without a big blind
    /// or chips.
    pub stack_bb_tenths: Option<i64>,
}

/// What the HUD reads of a stored hand (R3.7, [`Reader::hud_hand`]): the
/// segment its seats are summed in - the table's, for the HUD's lookup -
/// and the table size it was written with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HudHand {
    pub segment: SegmentRow,
    /// `hands.max_seats`.
    pub max_seats: Option<u32>,
}

/// One row of `player_rollups`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rollup {
    pub segment_id: i64,
    /// The newest `played_at` counted.
    pub last_played_at: Option<String>,
    pub totals: Totals,
}

/// Which hero rows [`Reader::hero_totals`] sums. `None` is "all".
#[derive(Debug, Clone, Default, PartialEq)]
pub struct HeroFilter {
    /// `segments.id`s.
    pub segments: Option<Vec<i64>>,
    /// Positions (`BTN`, `UTG+1`, ...; `""` for a seat the engine gave
    /// none).
    pub positions: Option<Vec<String>>,
    /// From this instant on, ISO UTC as PHF writes it
    /// (`2026-02-17T00:00:00.000Z`), inclusive. A bound leaves out hands
    /// without a `played_at`.
    pub from: Option<String>,
    /// Before this instant, exclusive.
    pub to: Option<String>,
    /// `aggregate`'s options; the default is its default.
    pub exclusions: Exclusions,
    /// The Hands screen's filter, when a report sets a group the rollups do
    /// not sum by ([`crate::ReportFilter::hands`]): the totals are then
    /// read from the hero's rows of exactly the hands it lists.
    pub hands: Option<crate::hand_list::HandFilter>,
    /// A report over more than one currency: its money converted into one
    /// ([`crate::fx`]).
    pub fx: Option<std::sync::Arc<crate::fx::Fx>>,
}

/// The conversion factor of a hero row whose segment is column 0 and whose
/// `played_at` is column `at` (`None` without a conversion, or for a row
/// it does not convert).
fn row_factor(
    fx: Option<&crate::fx::Fx>,
    row: &rusqlite::Row<'_>,
    at: usize,
) -> rusqlite::Result<Option<crate::fx::Factor>> {
    let Some(fx) = fx else {
        return Ok(None);
    };
    let played_at = row.get_ref(at)?.as_str_or_null()?.unwrap_or_default();
    Ok(fx.segment_factor(row.get(0)?, played_at))
}

/// The all-in EV adjustment of a set of hero hands: EV net = net + `net`,
/// EV bb = net_bb_milli + `bb_milli` (`money` hands only, as the money).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct EvAdjust {
    /// Hands with an all-in evaluated (`applicable` rows).
    pub applicable: i64,
    /// Sum of `ev_net - net` over them, minor units.
    pub net: i64,
    /// Sum of `ev_net_bb_milli - net_bb_milli` over them.
    pub bb_milli: i64,
    /// Hands the background pass has not evaluated yet (their adjustment is
    /// missing from the sums).
    pub pending: i64,
}

impl EvAdjust {
    fn add(&mut self, other: &Self) {
        self.applicable += other.applicable;
        self.net += other.net;
        self.bb_milli += other.bb_milli;
        self.pending += other.pending;
    }
}

/// The hero's sums for one (segment, position).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HeroTotal {
    pub segment_id: i64,
    pub position: String,
    pub totals: Totals,
    pub ev: EvAdjust,
}

impl HeroTotal {
    /// The inputs of a display definition (`rail_stats::display`, R2.4),
    /// with the all-in EV result: `net_bb_milli` plus the adjustment of the
    /// evaluated all-ins (hands still queued count at their result).
    pub fn sums(&self) -> rail_stats::display::Sums {
        let mut sums = self.totals.sums();
        sums.ev_net_bb_milli = self
            .totals
            .money("net_bb_milli")
            .map(|net| net + self.ev.bb_milli);
        sums
    }
}

/// Several of [`Reader::hero_totals`]' rows summed: a report's group (all
/// of a filter, a position, a stake...), with its all-in EV adjustment.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HeroSum {
    pub totals: Totals,
    pub ev: EvAdjust,
}

impl HeroSum {
    /// The sum of `totals`.
    pub fn of<'a>(totals: impl IntoIterator<Item = &'a HeroTotal>) -> Self {
        let mut sum = Self::default();
        for total in totals {
            sum.add(total);
        }
        sum
    }

    /// Add one row (its money is already what the filter's exclusions
    /// admit).
    pub fn add(&mut self, total: &HeroTotal) {
        self.totals.add(&total.totals, true);
        self.ev.add(&total.ev);
    }

    /// The inputs of a display definition, as [`HeroTotal::sums`].
    pub fn sums(&self) -> rail_stats::display::Sums {
        let mut sums = self.totals.sums();
        sums.ev_net_bb_milli = self
            .totals
            .money("net_bb_milli")
            .map(|net| net + self.ev.bb_milli);
        sums
    }
}

/// Where the statistics stand, for the status line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatsStatus {
    /// The `STATS_VERSION` the rollups are built under.
    pub stats_version: Option<String>,
    /// The `EV_VERSION` of the stored EV rows.
    pub ev_version: Option<String>,
    pub generation: i64,
    /// Moved on by every recompute's swap (R2.11).
    pub epoch: i64,
    /// A recompute's rows job in progress (R2.11; R2.3's rebuild).
    pub rebuild: Option<RebuildState>,
    /// A recompute's EV job in progress (R2.11).
    pub ev_recompute: Option<EvRecomputeState>,
    /// Hands waiting for the background EV pass.
    pub ev_pending: u64,
    /// (R2.7c) Hands whose opponents the background pass has not indexed
    /// yet ("hands with this player" and the profile by position miss them
    /// until it has).
    pub players_unindexed: u64,
}

fn segment_from(row: &rusqlite::Row<'_>) -> rusqlite::Result<SegmentRow> {
    let text = |i: usize| row.get::<_, String>(i);
    let wrong = |i: usize, what: &str| {
        rusqlite::Error::FromSqlConversionFailure(
            i,
            rusqlite::types::Type::Text,
            format!("not a {what}").into(),
        )
    };
    let format = match text(2)?.as_str() {
        "cash" => GameFormat::Cash,
        "tournament" => GameFormat::Tournament,
        "sng" => GameFormat::Sng,
        "spin" => GameFormat::Spin,
        _ => return Err(wrong(2, "game format")),
    };
    let variant = serde_json::from_value::<Variant>(serde_json::Value::String(text(3)?))
        .map_err(|_| wrong(3, "variant"))?;
    let limit = match text(4)?.as_str() {
        "nl" => LimitType::Nl,
        "pl" => LimitType::Pl,
        "fl" => LimitType::Fl,
        _ => return Err(wrong(4, "limit")),
    };
    let size = SizeClass::from_name(&text(5)?).ok_or_else(|| wrong(5, "size class"))?;
    let stake = Stake::from_key(&text(6)?).ok_or_else(|| wrong(6, "stake"))?;
    Ok(SegmentRow {
        id: row.get(0)?,
        segment: Segment {
            site: text(1)?,
            format,
            variant,
            limit,
            size,
            stake,
        },
    })
}

fn rollup_from(row: &rusqlite::Row<'_>) -> rusqlite::Result<Rollup> {
    Ok(Rollup {
        segment_id: row.get(0)?,
        last_played_at: row.get(1)?,
        totals: Totals::from_row(row, 2)?,
    })
}

/// ` AND column IN (?n, ...)` over `values`, appended to `params`; `""` for
/// no filter.
pub(crate) fn in_list(column: &str, values: Option<Vec<Value>>, params: &mut Vec<Value>) -> String {
    match values {
        None => String::new(),
        Some(values) => {
            let marks: Vec<String> = values
                .into_iter()
                .map(|value| {
                    params.push(value);
                    format!("?{}", params.len())
                })
                .collect();
            format!(" AND {column} IN ({})", marks.join(", "))
        }
    }
}

/// ` AND column >= ?n` / `< ?n`, appended to `params`.
pub(crate) fn bound(column: &str, op: &str, value: &str, params: &mut Vec<Value>) -> String {
    params.push(Value::Text(value.to_owned()));
    format!(" AND {column} {op} ?{}", params.len())
}

/// A date range split for the two sources: whole UTC days for
/// `hero_rollups` (`day` strictly between `lo` and `hi`) and the partial
/// days at the ends as `played_at` ranges for the seat rows.
#[derive(Debug, Default)]
pub(crate) struct DayRanges {
    /// `None` for both: every day, undated hands included. `Some("")` as
    /// `lo` leaves out the undated ones.
    pub(crate) lo: Option<String>,
    pub(crate) hi: Option<String>,
    /// No whole day inside the range.
    pub(crate) no_days: bool,
    pub(crate) edges: Vec<(String, String)>,
}

/// The day of an ISO instant (its first ten characters).
fn day(instant: &str) -> Result<&str> {
    instant.get(..10).ok_or(Error::OutOfRange("date bound"))
}

/// The end of a day as a `played_at` bound: every `YYYY-MM-DDT...` of the
/// day sorts before `YYYY-MM-DDU`.
fn end_of(day: &str) -> String {
    format!("{day}U")
}

pub(crate) fn day_ranges(from: Option<&str>, to: Option<&str>) -> Result<DayRanges> {
    Ok(match (from, to) {
        (None, None) => DayRanges::default(),
        (Some(from), None) => DayRanges {
            lo: Some(day(from)?.to_owned()),
            edges: vec![(from.to_owned(), end_of(day(from)?))],
            ..DayRanges::default()
        },
        (None, Some(to)) => DayRanges {
            lo: Some(String::new()),
            hi: Some(day(to)?.to_owned()),
            edges: vec![(day(to)?.to_owned(), to.to_owned())],
            ..DayRanges::default()
        },
        (Some(from), Some(to)) if from >= to => DayRanges {
            no_days: true,
            ..DayRanges::default()
        },
        (Some(from), Some(to)) if day(from)? == day(to)? => DayRanges {
            no_days: true,
            edges: vec![(from.to_owned(), to.to_owned())],
            ..DayRanges::default()
        },
        (Some(from), Some(to)) => DayRanges {
            lo: Some(day(from)?.to_owned()),
            hi: Some(day(to)?.to_owned()),
            no_days: false,
            edges: vec![
                (from.to_owned(), end_of(day(from)?)),
                (day(to)?.to_owned(), to.to_owned()),
            ],
        },
    })
}

/// The kind of a hand from its `hand_stats` flags (columns `first..+3`:
/// bomb pot, straddle, cashout).
pub(crate) fn kind_from(row: &rusqlite::Row<'_>, first: usize) -> rusqlite::Result<i64> {
    Ok((if row.get::<_, bool>(first)? {
        KIND_BOMB_POT
    } else {
        0
    }) | (if row.get::<_, bool>(first + 1)? {
        KIND_STRADDLED
    } else {
        0
    }) | (if row.get::<_, bool>(first + 2)? {
        KIND_CASHOUT
    } else {
        0
    }))
}

/// The (segment, position) entry of `out`, made empty when new.
fn slot(
    out: &mut BTreeMap<(i64, String), HeroTotal>,
    segment_id: i64,
    position: String,
) -> &mut HeroTotal {
    out.entry((segment_id, position.clone()))
        .or_insert_with(|| HeroTotal {
            segment_id,
            position,
            totals: Totals::default(),
            ev: EvAdjust::default(),
        })
}

/// A player's rollups of one site summed over `segments` (`None`: all of
/// them), from `table` (`player_rollups` or `player_rollups_observed`): one
/// key range.
fn rollup_sum(
    conn: &rusqlite::Connection,
    table: &str,
    site: &str,
    player: &str,
    scope: &str,
    segments: Option<&[i64]>,
) -> Result<Totals> {
    let sql = format!(
        "SELECT segment_id, last_played_at, {} FROM {table}
         WHERE site = ?1 AND player = ?2 AND scope = ?3",
        total_columns(str::to_owned)
    );
    let mut stmt = conn.prepare_cached(&sql)?;
    let mut sum = Totals::default();
    let mut rows = stmt.query(params![site, player, scope])?;
    while let Some(row) = rows.next()? {
        let rollup = rollup_from(row)?;
        if segments.is_none_or(|wanted| wanted.contains(&rollup.segment_id)) {
            sum.add(&rollup.totals, true);
        }
    }
    Ok(sum)
}

/// A hand's kept seats with a name, in seat order: what `hand_imported`
/// carries.
fn hand_seats(conn: &rusqlite::Connection, hand_id: i64) -> Result<Vec<HandSeat>> {
    let mut seats = conn.prepare_cached(
        "SELECT seat, player, scope, is_hero, starting_stack_bb_tenths FROM seat_stats
         WHERE hand_id = ?1 AND player != '' ORDER BY seat",
    )?;
    Ok(seats
        .query_map(params![hand_id], |row| {
            Ok(HandSeat {
                seat: u32::try_from(row.get::<_, i64>(0)?).unwrap_or(0),
                player: row.get(1)?,
                scope: row.get(2)?,
                hero: row.get::<_, i64>(3)? != 0,
                // 0: no big blind (or no chips) - unknown.
                stack_bb_tenths: Some(row.get::<_, i64>(4)?).filter(|tenths| *tenths > 0),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?)
}

fn decode_error(error: Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        0,
        rusqlite::types::Type::Blob,
        error.to_string().into(),
    )
}

impl Reader {
    /// Every segment this store has seen.
    pub fn segments(&self) -> Result<Vec<SegmentRow>> {
        self.with(|conn| {
            let mut stmt = conn.prepare_cached(
                "SELECT id, site, game_format, variant, limit_type, size_class, stake
                 FROM segments ORDER BY id",
            )?;
            let rows = stmt.query_map([], segment_from)?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }

    /// The id of `segment`, when this store has seen it.
    pub fn segment_id(&self, segment: &Segment) -> Result<Option<i64>> {
        self.with(|conn| {
            Ok(conn
                .prepare_cached(
                    "SELECT id FROM segments
                     WHERE site = ?1 AND game_format = ?2 AND variant = ?3 AND limit_type = ?4
                       AND size_class = ?5 AND stake = ?6",
                )?
                .query_row(
                    params![
                        segment.site,
                        segment.format.as_str(),
                        segment.variant.as_str(),
                        segment.limit.as_str(),
                        segment.size.as_str(),
                        segment.stake.key()
                    ],
                    |row| row.get(0),
                )
                .optional()?)
        })
    }

    /// A player's rollup in one segment. `site` is the site key
    /// ([`rail_stats::site_key`]); `scope` is `""` for a screen name (see
    /// [`rail_stats::rollup_scope`]).
    pub fn player_rollup(
        &self,
        site: &str,
        player: &str,
        scope: &str,
        segment_id: i64,
    ) -> Result<Option<Rollup>> {
        self.with(|conn| {
            let sql = format!(
                "SELECT segment_id, last_played_at, {} FROM player_rollups
                 WHERE site = ?1 AND player = ?2 AND scope = ?3 AND segment_id = ?4",
                total_columns(str::to_owned)
            );
            Ok(conn
                .prepare_cached(&sql)?
                .query_row(params![site, player, scope, segment_id], rollup_from)
                .optional()?)
        })
    }

    /// A player's rollups in every segment of a site.
    pub fn player_rollups(&self, site: &str, player: &str, scope: &str) -> Result<Vec<Rollup>> {
        self.with(|conn| {
            let sql = format!(
                "SELECT segment_id, last_played_at, {} FROM player_rollups
                 WHERE site = ?1 AND player = ?2 AND scope = ?3 ORDER BY segment_id",
                total_columns(str::to_owned)
            );
            let mut stmt = conn.prepare_cached(&sql)?;
            let rows = stmt.query_map(params![site, player, scope], rollup_from)?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }

    /// The HUD's lookup: for each `(player, scope)` of a table on `site`,
    /// its totals summed over `segments` (`None`: every segment of the
    /// site). One connection, one prepared statement, one key range per
    /// player.
    pub fn hud_totals(
        &self,
        site: &str,
        players: &[(&str, &str)],
        segments: Option<&[i64]>,
    ) -> Result<Vec<Totals>> {
        self.with(|conn| {
            let mut out = Vec::with_capacity(players.len());
            for (player, scope) in players {
                out.push(rollup_sum(
                    conn,
                    "player_rollups",
                    site,
                    player,
                    scope,
                    segments,
                )?);
            }
            Ok(out)
        })
    }

    /// [`Reader::hud_totals`] counting only the hands the user played (R3.7;
    /// a room whose rules say `ownHandsOnly`): each player's rollups less
    /// their part from hands without a hero seat (`player_rollups_observed`,
    /// written with the hand like the rollups, so the difference is exact).
    /// One more key range per player, which is empty for a player never
    /// seen in an observed hand. Read in one transaction: both tables as of
    /// one commit.
    pub fn hud_own_totals(
        &self,
        site: &str,
        players: &[(&str, &str)],
        segments: Option<&[i64]>,
    ) -> Result<Vec<Totals>> {
        self.with(|conn| {
            let mut out = Vec::with_capacity(players.len());
            for (player, scope) in players {
                let mut sum = rollup_sum(conn, "player_rollups", site, player, scope, segments)?;
                let observed = rollup_sum(
                    conn,
                    "player_rollups_observed",
                    site,
                    player,
                    scope,
                    segments,
                )?;
                sum.subtract(&observed);
                out.push(sum);
            }
            Ok(out)
        })
    }

    /// A stored hand's segment and table size (R3.7): the HUD reads its
    /// table's players over the segment their hands at that table are
    /// summed in. `None`: no such hand, or one without statistics rows.
    pub fn hud_hand(&self, hand_key: &str) -> Result<Option<HudHand>> {
        self.with(|conn| {
            Ok(conn
                .prepare_cached(
                    "SELECT g.id, g.site, g.game_format, g.variant, g.limit_type, g.size_class,
                            g.stake, h.max_seats
                     FROM hand_stats d
                     JOIN segments g ON g.id = d.segment_id
                     JOIN hands h ON h.hand_key = d.hand_key
                     WHERE d.hand_key = ?1",
                )?
                .query_row([hand_key], |row| {
                    Ok(HudHand {
                        segment: segment_from(row)?,
                        max_seats: row
                            .get::<_, Option<i64>>(7)?
                            .and_then(|n| u32::try_from(n).ok()),
                    })
                })
                .optional()?)
        })
    }

    /// The newest stored hand of a table (R3.7): what a HUD started while
    /// the table is open - restarted, or a window found after its hands -
    /// shows at once instead of waiting for the next hand. `site` is the
    /// rollups' site (`hand_key`'s prefix); `table` says whether a hand's
    /// table name is the window's (the HUD compares names its own way).
    /// Only a recent hand counts, so a table name the room reuses never
    /// brings back players of another day: imported at `imported_since_ms`
    /// or later (`hands_imported_at_idx`, newest first) **and** played at
    /// `played_since` (ISO UTC, as PHF writes it) or later; a hand without a
    /// `played_at` never counts. At most `scan` of the newest imported
    /// hands are looked at (a backfill that just imported thousands of old
    /// hands makes the lookup give up rather than read them all).
    pub fn latest_hand_of_table(
        &self,
        site: &str,
        table: &dyn Fn(&str) -> bool,
        imported_since_ms: i64,
        played_since: &str,
        scan: u32,
    ) -> Result<Option<ImportedHand>> {
        let prefix = format!("{site}:");
        self.with(|conn| {
            let found = {
                let mut stmt = conn.prepare_cached(
                    "SELECT hand_key, table_name, played_at FROM hands
                     WHERE imported_at >= ?1
                     ORDER BY imported_at DESC, rowid DESC
                     LIMIT ?2",
                )?;
                let mut rows = stmt.query(params![imported_since_ms, scan])?;
                let mut found = None;
                while let Some(row) = rows.next()? {
                    let hand_key: String = row.get(0)?;
                    if !hand_key.starts_with(&prefix) {
                        continue;
                    }
                    let Some(name) = row.get::<_, Option<String>>(1)? else {
                        continue;
                    };
                    let played_at: Option<String> = row.get(2)?;
                    if played_at.as_deref().is_some_and(|at| at >= played_since) && table(&name) {
                        found = Some((hand_key, name));
                        break;
                    }
                }
                found
            };
            let Some((hand_key, name)) = found else {
                return Ok(None);
            };
            let hand_id: Option<(i64, String)> = conn
                .prepare_cached(
                    "SELECT d.id, g.site FROM hand_stats d JOIN segments g ON g.id = d.segment_id
                     WHERE d.hand_key = ?1",
                )?
                .query_row([&hand_key], |row| Ok((row.get(0)?, row.get(1)?)))
                .optional()?;
            let Some((hand_id, site)) = hand_id else {
                return Ok(None);
            };
            let players = hand_seats(conn, hand_id)?;
            Ok(Some(ImportedHand {
                hand_key,
                site,
                table: Some(name),
                players,
            }))
        })
    }

    /// The newest `limit` hands `path` delivered (`hands.file_id`), newest
    /// first, each with its rollups' site (`segments.site`), table and
    /// every kept seat (number, player, scope, hero) in seat order: what the app tells
    /// the HUD after an import (R3.2, `hand_imported`). A hand without
    /// statistics rows is left out (the rows are written with the hand).
    pub fn newest_hands_of_file(
        &self,
        path: &std::path::Path,
        limit: u32,
    ) -> Result<Vec<ImportedHand>> {
        self.with(|conn| {
            let mut hands = conn.prepare_cached(
                "SELECT h.hand_key, s.site, h.table_name, hs.id
                 FROM files f
                 JOIN hands h ON h.file_id = f.id
                 JOIN hand_stats hs ON hs.hand_key = h.hand_key
                 JOIN segments s ON s.id = hs.segment_id
                 WHERE f.path = ?1
                 ORDER BY h.rowid DESC
                 LIMIT ?2",
            )?;
            let rows = hands
                .query_map(params![crate::import::path_key(path), limit], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, Option<String>>(2)?,
                        row.get::<_, i64>(3)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            let mut out = Vec::with_capacity(rows.len());
            for (hand_key, site, table, hand_id) in rows {
                let players = hand_seats(conn, hand_id)?;
                out.push(ImportedHand {
                    hand_key,
                    site,
                    table,
                    players,
                });
            }
            Ok(out)
        })
    }

    /// A stored hand's table size (`hands.max_seats`): the HUD's seats for
    /// a window whose title does not say (R3.3). `None`: no such hand.
    pub fn hand_seats(&self, hand_key: &str) -> Result<Option<u32>> {
        self.with(|conn| {
            let seats: Option<i64> = conn
                .query_row(
                    "SELECT max_seats FROM hands WHERE hand_key = ?1",
                    [hand_key],
                    |row| row.get(0),
                )
                .optional()?;
            Ok(seats.and_then(|n| u32::try_from(n).ok()))
        })
    }

    /// Every hero name in the store (`hands.hero_name`), sorted: the user's
    /// own screen names, which the HUD's `--list-windows` diagnostic
    /// redacts from window titles (R3.3). A full scan; a diagnostic's.
    pub fn hero_names(&self) -> Result<Vec<String>> {
        self.with(|conn| {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT hero_name FROM hands
                 WHERE hero_name IS NOT NULL AND hero_name != ''
                 ORDER BY hero_name",
            )?;
            let rows = stmt.query_map([], |row| row.get(0))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        })
    }

    /// SQLite's `PRAGMA data_version` on one of the pool's connections: it
    /// changes when another connection (the app's writer) has committed
    /// since that connection last looked. Meaningful on a one-connection
    /// [`Reader`] (the HUD's), whose reads all go through that connection.
    pub fn data_version(&self) -> Result<i64> {
        self.with(|conn| Ok(conn.query_row("PRAGMA data_version", [], |row| row.get(0))?))
    }

    /// The hero's totals per (segment, position) over `filter`, with the
    /// all-in EV adjustment. Sorted by segment, then position.
    pub fn hero_totals(&self, filter: &HeroFilter) -> Result<Vec<HeroTotal>> {
        let mut ranges = day_ranges(filter.from.as_deref(), filter.to.as_deref())?;
        if filter.hands.is_some() {
            // The hands one by one: no whole days from the rollups; the
            // range's own bounds are in the hands' subquery.
            ranges.no_days = true;
            ranges.edges.clear();
        }
        let exclusions = filter.exclusions;
        let segments = || {
            filter
                .segments
                .as_ref()
                .map(|ids| ids.iter().map(|&id| Value::Integer(id)).collect())
        };
        let positions = || {
            filter
                .positions
                .as_ref()
                .map(|list| list.iter().map(|p| Value::Text(p.clone())).collect())
        };
        let fx = filter.fx.as_deref();
        // With a conversion, the rows carry their day (the rollups are
        // summed by day too) for the rate.
        let day_column = if fx.is_some() { ", d.played_at" } else { "" };
        self.with(|conn| {
            let generation = current_gen(conn)?;
            let mut out: BTreeMap<(i64, String), HeroTotal> = BTreeMap::new();

            // Whole days, from the rollups.
            if !ranges.no_days {
                let mut params: Vec<Value> = Vec::new();
                let mut sql = format!(
                    "SELECT segment_id, position, kind, {}{} FROM hero_rollups WHERE 1",
                    total_columns(|c| format!("sum({c})")),
                    if fx.is_some() { ", day" } else { "" }
                );
                sql += &in_list("segment_id", segments(), &mut params);
                sql += &in_list("position", positions(), &mut params);
                if let Some(lo) = &ranges.lo {
                    sql += &bound("day", ">", lo, &mut params);
                }
                if let Some(hi) = &ranges.hi {
                    sql += &bound("day", "<", hi, &mut params);
                }
                sql += " GROUP BY segment_id, position, kind";
                if fx.is_some() {
                    sql += ", day";
                }
                let mut stmt = conn.prepare_cached(&sql)?;
                let day_index = stmt.column_count().saturating_sub(1);
                let mut rows = stmt.query(params_from_iter(params))?;
                while let Some(row) = rows.next()? {
                    let (counted, money) = exclusions.admits(row.get(2)?);
                    if counted {
                        let mut totals = Totals::from_row(row, 3)?;
                        if let Some(factor) = fx.and_then(|fx| {
                            let day = row.get_ref(day_index).ok()?.as_str().ok()?;
                            fx.segment_factor(row.get(0).ok()?, day)
                        }) {
                            totals.scale_money(factor);
                        }
                        slot(&mut out, row.get(0)?, row.get(1)?)
                            .totals
                            .add(&totals, money);
                    }
                }
            }

            // The hero's seat rows of a `played_at` range, and their kind.
            // `from` names `hand_stats` as `d`, first or after the table the
            // rows start from; `CROSS JOIN` keeps SQLite to that order (left
            // alone it may start from all of `hand_stats`, for `d.gen`).
            let hero_rows = |from: &str, lo: Option<&str>, hi: Option<&str>, head: &str| {
                let mut params: Vec<Value> = vec![Value::Integer(generation)];
                let mut sql = format!(
                    "SELECT d.segment_id, coalesce(s.position, ''), d.is_bomb_pot,
                            d.has_straddle, d.has_cashout, s.totals{head}
                     FROM {from}
                     CROSS JOIN seat_stats s ON s.hand_id = d.id AND s.is_hero = 1
                     WHERE d.gen = ?1"
                );
                if let Some(lo) = lo {
                    sql += &bound("d.played_at", ">=", lo, &mut params);
                }
                if let Some(hi) = hi {
                    sql += &bound("d.played_at", "<", hi, &mut params);
                }
                sql += &in_list("d.segment_id", segments(), &mut params);
                sql += &in_list("coalesce(s.position, '')", positions(), &mut params);
                if let Some(hands) = &filter.hands {
                    sql += &crate::hand_list::hand_keys_in(conn, hands, "d.hand_key", &mut params)?;
                }
                Ok::<_, Error>((sql, params))
            };

            // The partial days at the ends, from the rows; with the Hands
            // screen's filter, every row of its hands.
            let mut edges: Vec<(Option<&str>, Option<&str>, &str)> = ranges
                .edges
                .iter()
                .map(|(lo, hi)| {
                    (
                        Some(lo.as_str()),
                        Some(hi.as_str()),
                        "hand_stats d INDEXED BY hand_stats_played_idx",
                    )
                })
                .collect();
            if filter.hands.is_some() {
                edges.push((None, None, "hand_stats d"));
            }
            for (lo, hi, from) in edges {
                let (sql, params) = hero_rows(from, lo, hi, day_column)?;
                let mut stmt = conn.prepare_cached(&sql)?;
                let mut rows = stmt.query(params_from_iter(params))?;
                while let Some(row) = rows.next()? {
                    let (counted, money) = exclusions.admits(kind_from(row, 2)?);
                    if counted {
                        let values =
                            decode_seat(&row.get::<_, Vec<u8>>(5)?).map_err(decode_error)?;
                        let factor = row_factor(fx, row, 6)?;
                        let into = &mut slot(&mut out, row.get(0)?, row.get(1)?).totals;
                        match factor {
                            Some(factor) => {
                                let mut one = Totals::default();
                                one.add_seat(&values, money);
                                one.scale_money(factor);
                                into.add(&one, true);
                            }
                            None => into.add_seat(&values, money),
                        }
                    }
                }
            }

            // The EV adjustment over the whole range: the stored rows (all-ins
            // with cards to come) and the hands still queued.
            let (from, to) = (filter.from.as_deref(), filter.to.as_deref());
            let (sql, params) = hero_rows(
                "ev_rows e CROSS JOIN hand_stats d ON d.hand_key = e.hand_key",
                from,
                to,
                &format!(", e.seat, s.seat, e.ev_net, e.ev_net_bb_milli{day_column}"),
            )?;
            let mut stmt = conn.prepare_cached(&sql)?;
            let mut rows = stmt.query(params_from_iter(params))?;
            while let Some(row) = rows.next()? {
                let (_, money) = exclusions.admits(kind_from(row, 2)?);
                if !money || row.get::<_, i64>(6)? != row.get::<_, i64>(7)? {
                    continue;
                }
                let values = decode_seat(&row.get::<_, Vec<u8>>(5)?).map_err(decode_error)?;
                let factor = row_factor(fx, row, 10)?.unwrap_or(crate::fx::Factor::ONE);
                let ev = EvAdjust {
                    applicable: 1,
                    net: factor.apply(row.get::<_, i64>(8)? - values.net()),
                    bb_milli: row.get::<_, i64>(9)? - values.net_bb_milli(),
                    pending: 0,
                };
                slot(&mut out, row.get(0)?, row.get(1)?).ev.add(&ev);
            }
            let (sql, params) = hero_rows(
                "ev_pending p CROSS JOIN hand_stats d ON d.hand_key = p.hand_key",
                from,
                to,
                "",
            )?;
            let mut stmt = conn.prepare_cached(&sql)?;
            let mut rows = stmt.query(params_from_iter(params))?;
            while let Some(row) = rows.next()? {
                let (_, money) = exclusions.admits(kind_from(row, 2)?);
                if money {
                    slot(&mut out, row.get(0)?, row.get(1)?).ev.pending += 1;
                }
            }
            Ok(out.into_values().collect())
        })
    }

    /// The statistics' state: versions, generation, a rebuild's progress,
    /// the EV queue.
    pub fn stats_status(&self) -> Result<StatsStatus> {
        self.with(|conn| {
            let pending: i64 =
                conn.query_row("SELECT count(*) FROM ev_pending", [], |row| row.get(0))?;
            Ok(StatsStatus {
                stats_version: kv_get(conn, crate::stats::KV_VERSION)?,
                ev_version: kv_get(conn, crate::stats::KV_EV_VERSION)?,
                generation: current_gen(conn)?,
                epoch: epoch(conn)?,
                rebuild: rows_state(conn)?,
                ev_recompute: ev_state(conn)?,
                ev_pending: u64::try_from(pending).unwrap_or(0),
                players_unindexed: crate::stats::players_unindexed(conn)?,
            })
        })
    }
}
