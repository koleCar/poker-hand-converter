//! The AoF tracker's answers (docs/AOF-TRACKER.md §5-§8, docs/AOF-SYNC.md
//! S4), from rows, with no store: what the desktop app's `aof_*` commands
//! answer (`app/src-tauri/src/aof.rs`, rows from `rail_store::aof`) and what
//! the web's WebAssembly core answers (`core/rail-core-wasm`, rows from
//! `public.aof_hands` and `public.aof_tables`). Both surfaces call these
//! functions, so they give the same numbers on the same hands.
//!
//! - [`facts`]: one hand as the store keeps it (`aof_hands` and
//!   `aof_decisions`, the import's [`crate::hh::derive`]), and our all-in
//!   EV where we went all in to a showdown.
//! - [`pool_decisions`], [`me_hands`]: the store's two reads
//!   (`Reader::aof_pool_decisions`, `Reader::aof_me_hands`) over facts, in
//!   the same order.
//! - [`load_table`]: the table set of a stake and size the tracker uses
//!   (the tier nearest Settings', then the newest).
//! - [`pool`], [`adjust`], [`me`], [`spot_decisions`]: the answers, as JSON
//!   the screens read (`PoolDto`, `AdjustResult`, `MeDto`, `Judged`).
//! - [`config`]: GG's stakes and tiers (`aof_config`).

use rail_core::phf::PhfHand;
use serde::{Deserialize, Serialize};

use crate::adjust::{AdjustOptions, Adjustment, DEFAULT_DEALS, NodeEvs};
use crate::game::Game;
use crate::hh;
use crate::me::{
    FortuneWin, HeroAllInEv, Judged, MeDecision, MeHand, MeInput, MeReport, SizeRef, hero_all_in_ev,
};
use crate::pool::{EqTable, PoolDecision, PoolReport, TableRef};
use crate::stakes::{GgStakes, HandRewards, Spread};

/// The leaderboard's value per point Settings takes at most, bb.
pub const LEADERBOARD_MAX_BB_PER_POINT: f64 = 1.0;

/// The version of the adjustment's result: a result kept under another is
/// computed again. 2: `pool.nodeEvs` (AT6, the EVs our decisions are judged
/// against the pool with).
pub const ADJUST_VERSION: u32 = 2;

// ------------------------------------------------------------- settings --

/// The tier and the leaderboard's value the results are counted at (the
/// app's Settings; on the web, the tier picked in the Tables tab).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub tier: String,
    pub leaderboard_bb_per_point: f64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            tier: crate::stakes::DEFAULT_TIER.to_owned(),
            leaderboard_bb_per_point: crate::stakes::LEADERBOARD_DEFAULT_BB_PER_POINT,
        }
    }
}

/// One hand's rewards and fee at a stake (its key or id), at the tier and
/// leaderboard value of `settings`; `None` for a stake GG's table does not
/// list.
pub fn hand_rewards(settings: &Settings, stake: &str) -> Option<HandRewards> {
    let table = GgStakes::bundled();
    let stake = table.stake_by_key(stake).or_else(|| table.stake(stake))?;
    let tier = table
        .tier(&settings.tier)
        .or_else(|| table.tier(crate::stakes::DEFAULT_TIER))?;
    Some(table.hand_rewards(stake, tier, settings.leaderboard_bb_per_point))
}

/// One of GG's stakes, as the tracker counts it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StakeDto {
    /// `nl100`.
    pub id: String,
    /// The stake key (`0.5/1 USD`).
    pub key: String,
    /// `$0.50/$1`.
    pub label: String,
    /// Blinds, USD.
    pub sb: f64,
    pub bb: f64,
    pub stack_bb: f64,
    /// The fixed fee per hand dealt and its parts, bb.
    pub fee_bb: f64,
    pub rake_bb: f64,
    pub jackpot_fee_bb: f64,
    pub fortune_fee_bb: f64,
    /// The All-In Fortune per all-in action, bb.
    pub fortune_per_all_in_bb: Spread,
    /// The AoF Jackpot's payout, bb.
    pub jackpot_payout_bb: f64,
    /// The leaderboard per point before the user sets one, bb.
    pub leaderboard_default_bb_per_point: f64,
}

/// One Ocean Rewards tier.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TierDto {
    pub id: String,
    pub label: String,
    /// Of the rake part of the fee.
    pub rakeback_share: f64,
}

/// GG's stakes and tiers (`rail_aof::stakes`), and the defaults.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigDto {
    /// When GG's figures were read.
    pub as_of: String,
    pub stakes: Vec<StakeDto>,
    pub tiers: Vec<TierDto>,
    pub default_tier: String,
    pub default_leaderboard_bb_per_point: f64,
    pub max_leaderboard_bb_per_point: f64,
}

/// GG's stakes (fees, Fortune, Jackpot, leaderboard default) and the Ocean
/// Rewards tiers (rakeback share).
pub fn config() -> ConfigDto {
    let table = GgStakes::bundled();
    ConfigDto {
        as_of: table.as_of.clone(),
        stakes: table
            .stakes
            .iter()
            .map(|stake| StakeDto {
                id: stake.id.clone(),
                key: stake.key(),
                label: stake.label.clone(),
                sb: stake.sb,
                bb: stake.bb,
                stack_bb: stake.stack_bb,
                fee_bb: stake.fee_bb(),
                rake_bb: stake.fees.rake_bb,
                jackpot_fee_bb: stake.fees.jackpot_bb,
                fortune_fee_bb: stake.fees.fortune_bb,
                fortune_per_all_in_bb: table.fortune_per_all_in(stake),
                jackpot_payout_bb: stake.jackpot_payout_bb(),
                leaderboard_default_bb_per_point: stake.leaderboard_default_bb_per_point(),
            })
            .collect(),
        tiers: table
            .tiers
            .iter()
            .map(|tier| TierDto {
                id: tier.id.clone(),
                label: tier.label.clone(),
                rakeback_share: table.rakeback_share(tier),
            })
            .collect(),
        default_tier: crate::stakes::DEFAULT_TIER.to_owned(),
        default_leaderboard_bb_per_point: crate::stakes::LEADERBOARD_DEFAULT_BB_PER_POINT,
        max_leaderboard_bb_per_point: LEADERBOARD_MAX_BB_PER_POINT,
    }
}

// ---------------------------------------------------------------- hands --

/// One decision of a hand, as `aof_decisions` keeps it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FactDecision {
    pub node: String,
    pub position: Option<String>,
    pub player: String,
    pub class: Option<u8>,
    /// All in (`J`), else a fold.
    pub jam: bool,
    pub eff_bb: f64,
    pub on_tree: bool,
}

/// One AoF hand, as `aof_hands` keeps what the tracker reads of it, with
/// our all-in EV (the app keeps it apart, in `aof_results` `me-equity`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandFacts {
    /// `ggpoker:AF…`.
    pub hand_key: String,
    /// The time as printed, ms.
    pub played_at: Option<i64>,
    pub currency: String,
    /// Cents.
    pub small_blind: i64,
    pub big_blind: i64,
    /// Seats dealt in.
    pub players: u32,
    pub hero_position: Option<String>,
    pub hero_net: Option<i64>,
    pub showdown: bool,
    pub hero_jackpot: bool,
    /// In the order played.
    pub decisions: Vec<FactDecision>,
    /// Where we went all in to a showdown ([`hero_all_in_ev`]); else `None`.
    #[serde(default)]
    pub all_in_ev: Option<HeroAllInEv>,
}

impl HandFacts {
    /// The stake key (`0.5/1 USD`).
    pub fn stake(&self) -> String {
        crate::stakes::stake_key(self.small_blind, self.big_blind, &self.currency)
    }

    /// Whether `decision` is ours: at the hand's hero position, or, without
    /// one, `Hero`'s (the store's rule).
    fn is_hero(&self, decision: &FactDecision) -> bool {
        match &self.hero_position {
            Some(position) => decision.position.as_deref() == Some(position.as_str()),
            None => decision.player == "Hero",
        }
    }

    /// Our decision, if any: the first that is ours.
    fn hero_decision(&self) -> Option<&FactDecision> {
        self.decisions.iter().find(|d| self.is_hero(d))
    }
}

/// A hand's facts as the import stores them ([`hh::derive`]), without the
/// all-in EV.
pub fn facts_of(hand: &PhfHand) -> HandFacts {
    let derived = hh::derive(hand);
    HandFacts {
        hand_key: format!("ggpoker:{}", derived.hand_id),
        played_at: derived.played_at.as_deref().and_then(ms_from_iso),
        currency: derived.currency.clone(),
        small_blind: derived.small_blind,
        big_blind: derived.big_blind,
        players: u32::try_from(derived.players()).unwrap_or(u32::MAX),
        hero_position: derived.hero_position().map(str::to_owned),
        hero_net: derived.hero_net,
        showdown: derived.showdown,
        hero_jackpot: derived.hero_jackpot(),
        decisions: derived
            .decisions
            .iter()
            .map(|d| FactDecision {
                node: d.node.clone(),
                position: d.position.map(str::to_owned),
                player: d.player.clone(),
                class: d.class,
                jam: d.jam,
                eff_bb: d.eff_bb,
                on_tree: d.on_tree,
            })
            .collect(),
        all_in_ev: None,
    }
}

/// [`facts_of`] with our all-in EV where we went all in to a showdown (what
/// the app's `aof_fill_all_in_evs` computes and keeps).
pub fn facts(hand: &PhfHand) -> HandFacts {
    let mut out = facts_of(hand);
    let all_in_showdown =
        out.showdown && out.hero_net.is_some() && out.hero_decision().is_some_and(|d| d.jam);
    if all_in_showdown {
        out.all_in_ev = hero_all_in_ev(hand);
    }
    out
}

/// The hands of one stake (and size), as the store orders them: by the
/// time played (none first), then the key.
fn at_stake<'a>(hands: &'a [HandFacts], stake: &str, players: Option<u32>) -> Vec<&'a HandFacts> {
    let Some((sb, bb, currency)) = crate::stakes::parse_stake_key(stake) else {
        return Vec::new();
    };
    let mut out: Vec<&HandFacts> = hands
        .iter()
        .filter(|h| {
            h.currency == currency
                && h.small_blind == sb
                && h.big_blind == bb
                && players.is_none_or(|p| h.players == p)
        })
        .collect();
    out.sort_by(|a, b| {
        a.played_at
            .cmp(&b.played_at)
            .then_with(|| a.hand_key.cmp(&b.hand_key))
    });
    out
}

/// Every preflop decision of the hands at a stake (its key) dealt to
/// `players`, for the pool, oldest hand first: the store's
/// `Reader::aof_pool_decisions`.
pub fn pool_decisions(hands: &[HandFacts], stake: &str, players: u32) -> Vec<PoolDecision> {
    at_stake(hands, stake, Some(players))
        .into_iter()
        .flat_map(|h| {
            h.decisions.iter().map(move |d| PoolDecision {
                hand_key: h.hand_key.clone(),
                played_at: h.played_at,
                node: d.node.clone(),
                player: d.player.clone(),
                class: d.class,
                jam: d.jam,
                on_tree: d.on_tree,
                hero: h.is_hero(d),
            })
        })
        .collect()
}

/// The hands of ours (a known net) at a stake, of one size or every size,
/// with our decision and all-in EV, oldest first: the store's
/// `Reader::aof_me_hands` with `aof_fill_all_in_evs`.
pub fn me_hands(hands: &[HandFacts], stake: &str, players: Option<u32>) -> Vec<MeHand> {
    at_stake(hands, stake, players)
        .into_iter()
        .filter_map(|h| {
            let hero_net = h.hero_net?;
            let decision = h.hero_decision().map(|d| MeDecision {
                node: d.node.clone(),
                class: d.class,
                jam: d.jam,
                on_tree: d.on_tree,
            });
            let mut hand = MeHand {
                hand_key: h.hand_key.clone(),
                played_at: h.played_at,
                players: h.players,
                hero_net,
                showdown: h.showdown,
                hero_jackpot: h.hero_jackpot,
                decision,
                all_in_ev: None,
            };
            if hand.all_in_showdown() {
                hand.all_in_ev = h.all_in_ev;
            }
            Some(hand)
        })
        .collect()
}

/// One stake and table size's hands (2-4 dealt) and how many.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StakeCount {
    /// The stake key.
    pub stake: String,
    pub stake_id: Option<String>,
    pub stake_label: Option<String>,
    pub currency: String,
    pub small_blind: i64,
    pub big_blind: i64,
    pub players: u32,
    pub hands: u64,
}

/// The hands per stake and table size: the highest stake first, the larger
/// table first (the store's `Reader::aof_stake_counts`).
pub fn stake_counts(hands: &[HandFacts]) -> Vec<StakeCount> {
    let mut counts: std::collections::BTreeMap<(String, i64, i64, u32), u64> =
        std::collections::BTreeMap::new();
    for h in hands {
        *counts
            .entry((h.currency.clone(), h.small_blind, h.big_blind, h.players))
            .or_default() += 1;
    }
    let stakes = GgStakes::bundled();
    let mut out: Vec<StakeCount> = counts
        .into_iter()
        .map(|((currency, sb, bb, players), n)| {
            let key = crate::stakes::stake_key(sb, bb, &currency);
            let gg = stakes.stake_by_key(&key);
            StakeCount {
                stake_id: gg.map(|s| s.id.clone()),
                stake_label: gg.map(|s| s.label.clone()),
                stake: key,
                currency,
                small_blind: sb,
                big_blind: bb,
                players,
                hands: n,
            }
        })
        .collect();
    out.sort_by(|a, b| {
        b.big_blind
            .cmp(&a.big_blind)
            .then_with(|| b.small_blind.cmp(&a.small_blind))
            .then_with(|| a.currency.cmp(&b.currency))
            .then_with(|| b.players.cmp(&a.players))
    });
    out
}

// --------------------------------------------------------------- tables --

/// A kept equilibrium table set of one stake and table size, with its
/// document (`aof_table_sets` in the app, `aof_tables` on the web).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableDoc {
    pub id: String,
    pub label: String,
    /// Ms.
    pub updated_at: i64,
    /// The `rail-aof/1` document (JSON).
    pub data: String,
}

/// Which of a stake and size's table sets the tracker uses: the tier
/// (rakeback) nearest `settings`' tier, then the newest
/// ([`crate::pool::choose_table`]).
pub fn chosen(docs: &[TableDoc], settings: &Settings) -> Option<usize> {
    let stakes = GgStakes::bundled();
    let tier = stakes
        .tier(&settings.tier)
        .or_else(|| stakes.tier(crate::stakes::DEFAULT_TIER));
    let rakeback = tier.map_or(0.0, |tier| stakes.rakeback_share(tier));
    let candidates: Vec<(Option<f64>, i64, &str)> = docs
        .iter()
        .map(|doc| {
            (
                EqTable::rakeback_pct(&doc.data),
                doc.updated_at,
                doc.id.as_str(),
            )
        })
        .collect();
    crate::pool::choose_table(&candidates, rakeback)
}

/// The table set [`chosen`] picks, read; `None` without one.
pub fn load_table(
    docs: Vec<TableDoc>,
    settings: &Settings,
) -> Result<Option<(TableDoc, EqTable)>, String> {
    let Some(index) = chosen(&docs, settings) else {
        return Ok(None);
    };
    let doc = docs.into_iter().nth(index).ok_or("no table")?;
    let table = EqTable::from_json(&doc.data).map_err(|error| format!("{}: {error}", doc.id))?;
    Ok(Some((doc, table)))
}

/// What a cached answer was computed against: the table's id and version.
pub fn table_version(doc: &TableDoc) -> String {
    format!("{}@{}", doc.id, doc.updated_at)
}

/// The key an adjustment is kept under: the table's id and version, and
/// [`ADJUST_VERSION`].
pub fn adjust_key(doc: &TableDoc) -> String {
    format!("{}#{ADJUST_VERSION}", table_version(doc))
}

/// The table sizes with tables: heads-up has none.
pub fn table_size(players: u32) -> Result<u32, String> {
    if matches!(players, 3 | 4) {
        Ok(players)
    } else {
        Err(format!("{players} players: the tables are 4-max and 3-max"))
    }
}

// ----------------------------------------------------------------- pool --

/// The pool at one stake and table size.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolDto {
    /// The stake key (`0.5/1 USD`).
    pub stake: String,
    #[serde(flatten)]
    pub report: PoolReport,
}

/// The pool we play against at a stake and table size (4 or 3).
pub fn pool(
    stake: &str,
    players: u32,
    decisions: &[PoolDecision],
    table: Option<&EqTable>,
) -> Result<PoolDto, String> {
    let players = table_size(players)?;
    let report = crate::pool::analyse(players, decisions, table)?;
    Ok(PoolDto {
        stake: stake.to_owned(),
        report,
    })
}

// --------------------------------------------------------------- adjust --

/// What an adjustment is computed from and how, kept with it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustResult {
    /// The stake key; the table size is the adjustment's own `players`.
    pub stake: String,
    pub table: TableRef,
    pub table_version: String,
    pub data_mark: String,
    /// The pool's model: the overall factors and each spot's share.
    pub jam_factor: Option<f64>,
    pub call_factor: Option<f64>,
    pub model: Vec<ModelSpot>,
    pub threads: usize,
    /// The caller's clock: set after the run (none in WebAssembly).
    pub millis: u64,
    #[serde(flatten)]
    pub adjustment: Adjustment,
}

/// One spot of the pool's model.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpot {
    pub id: String,
    pub n: u64,
    pub share: Option<f64>,
    pub from: Option<&'static str>,
}

/// The runs a whole adjustment takes at a table size.
pub fn adjust_steps(players: u32) -> usize {
    crate::adjust::steps(
        usize::try_from(players).unwrap_or(4),
        crate::pool::fish_types().len(),
    )
}

/// Deals a run of the adjustment (the app's and the web's).
pub const ADJUST_DEALS: u64 = DEFAULT_DEALS;

/// Our best response to the pool at a stake and table size, and to one
/// type in one seat: the pool fitted from `decisions`, then
/// [`crate::adjust::adjust_until`] at `deals` a run ([`ADJUST_DEALS`]; a
/// test takes fewer) on `threads` workers. The result does not depend on
/// `threads` (each chunk of deals is its own stream). `millis` is left 0
/// for the caller.
pub fn adjust(
    stake: &str,
    players: u32,
    doc: &TableDoc,
    table: &EqTable,
    decisions: &[PoolDecision],
    data_mark: &str,
    deals: u64,
    threads: usize,
    progress: &mut dyn FnMut(usize, usize),
    stop: &dyn Fn() -> bool,
) -> Result<AdjustResult, String> {
    let players = table_size(players)?;
    let report = crate::pool::analyse(players, decisions, Some(table))?;
    let pool = crate::pool::pool_profile(table, &report);
    let game = Game::new(table.game.clone())?;
    let workers = crate::solver::pool(threads)?;
    let opts = AdjustOptions::new(deals, threads);
    let adjustment = crate::adjust::adjust_until(
        &game,
        table,
        &pool,
        &crate::pool::fish_types(),
        &opts,
        &workers,
        progress,
        stop,
    )?;
    Ok(AdjustResult {
        stake: stake.to_owned(),
        table: TableRef {
            id: table.id.clone(),
            label: table.label.clone(),
        },
        table_version: table_version(doc),
        data_mark: data_mark.to_owned(),
        jam_factor: report.first_in.factor,
        call_factor: report.vs_jam.factor,
        model: report
            .spots
            .iter()
            .map(|spot| ModelSpot {
                id: spot.id.clone(),
                n: spot.n,
                share: spot.model,
                from: spot.model_from,
            })
            .collect(),
        threads,
        millis: 0,
        adjustment,
    })
}

// ------------------------------------------------- our play and results --

/// A kept adjustment (`aof_results` kind `adjust` in the app; the browser's
/// cache on the web).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedAdjust {
    /// What the hands were when it was computed.
    pub data_mark: String,
    /// [`adjust_key`] of the table it was computed against.
    pub table_version: String,
    /// The [`AdjustResult`] (JSON).
    pub result: String,
    pub computed_at: i64,
}

/// Where our decisions' judgement against the pool comes from at one size:
/// the adjustment's EVs.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum PoolEvsState {
    /// The kept adjustment is of these hands and this table.
    #[serde(rename_all = "camelCase")]
    Ready { computed_at: i64 },
    /// Of this table, but hands arrived since: the judgement uses it until
    /// the adjustment is computed again.
    #[serde(rename_all = "camelCase")]
    Stale { computed_at: i64 },
    /// None kept for this table (or of an older version). No judgement
    /// against the pool at this size.
    Missing,
    /// The stake has no table at this size.
    NoTable,
}

/// The table and the pool's EVs one size is judged with.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeSizeDto {
    pub players: u32,
    pub table: Option<TableRef>,
    pub pool: PoolEvsState,
}

/// What the all-in EVs took.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EquityDto {
    /// Our all-in showdowns, of them read from the cache, computed now.
    pub hands: u64,
    pub cached: u64,
    pub computed: u64,
}

/// The answer of `aof_me`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeDto {
    /// The stake key (`0.5/1 USD`), and GG's stake when it is one.
    pub stake: String,
    pub stake_id: Option<String>,
    pub stake_label: Option<String>,
    pub currency: String,
    /// The tier the rewards are counted at.
    pub tier: String,
    /// The sizes judged (4 and 3 for every size; the one asked for).
    pub sizes: Vec<MeSizeDto>,
    pub equity: EquityDto,
    #[serde(flatten)]
    pub report: MeReport,
}

/// The kept adjustment's EVs against the pool, when it was computed
/// against this table and version; `mark` is the hands' mark now.
pub fn pool_evs(
    cached: Option<&CachedAdjust>,
    doc: &TableDoc,
    mark: &str,
) -> (PoolEvsState, Option<Vec<NodeEvs>>) {
    let Some(row) = cached.filter(|row| row.table_version == adjust_key(doc)) else {
        return (PoolEvsState::Missing, None);
    };
    let evs = serde_json::from_str::<serde_json::Value>(&row.result)
        .ok()
        .and_then(|mut result| {
            serde_json::from_value::<Vec<NodeEvs>>(result["pool"]["nodeEvs"].take()).ok()
        });
    let Some(evs) = evs else {
        return (PoolEvsState::Missing, None);
    };
    let state = if row.data_mark == mark {
        PoolEvsState::Ready {
            computed_at: row.computed_at,
        }
    } else {
        PoolEvsState::Stale {
            computed_at: row.computed_at,
        }
    };
    (state, Some(evs))
}

/// The sizes a report judges: the one asked for (3 or 4; none for 2), or
/// 4 and 3 for every size.
pub fn sizes_asked(players: Option<u32>) -> Vec<u32> {
    match players {
        Some(p) if matches!(p, 3 | 4) => vec![p],
        Some(_) => Vec::new(),
        None => vec![4, 3],
    }
}

/// One size's table and kept adjustment.
#[derive(Debug, Clone)]
pub struct SizeInput {
    pub players: u32,
    pub table: Option<(TableDoc, EqTable)>,
    pub cached: Option<CachedAdjust>,
    /// The hands' mark at this stake and size now.
    pub mark: String,
}

/// The sizes a report judges, each one's table and the kept adjustment's
/// EVs against the pool.
#[derive(Debug)]
pub struct MeSizes {
    tables: Vec<(u32, Option<(TableDoc, EqTable)>)>,
    states: Vec<PoolEvsState>,
    evs: Vec<Option<Vec<NodeEvs>>>,
}

impl MeSizes {
    pub fn new(inputs: Vec<SizeInput>) -> Self {
        let mut out = Self {
            tables: Vec::new(),
            states: Vec::new(),
            evs: Vec::new(),
        };
        for input in inputs {
            let (state, node_evs) = match &input.table {
                Some((doc, _)) => pool_evs(input.cached.as_ref(), doc, &input.mark),
                None => (PoolEvsState::NoTable, None),
            };
            out.tables.push((input.players, input.table));
            out.states.push(state);
            out.evs.push(node_evs);
        }
        out
    }

    pub fn refs(&self) -> Vec<SizeRef<'_>> {
        self.tables
            .iter()
            .zip(&self.evs)
            .map(|((p, table), evs)| SizeRef {
                players: *p,
                table: table.as_ref().map(|(_, t)| t),
                pool: evs.as_deref(),
            })
            .collect()
    }

    pub fn dtos(&self) -> Vec<MeSizeDto> {
        self.tables
            .iter()
            .zip(&self.states)
            .map(|((p, table), state)| MeSizeDto {
                players: *p,
                table: table.as_ref().map(|(_, t)| TableRef {
                    id: t.id.clone(),
                    label: t.label.clone(),
                }),
                pool: *state,
            })
            .collect()
    }
}

/// Checks a `me` size: 2-4 players, or every size.
pub fn me_players(players: Option<u32>) -> Result<(), String> {
    match players {
        Some(p) if !(2..=4).contains(&p) => {
            Err(format!("{p} players: All-in or Fold deals 2 to 4"))
        }
        _ => Ok(()),
    }
}

/// Our play and what we made at a stake (its key), of one table size or
/// every size (`None`): `hands` from [`me_hands`] (all-in EVs filled),
/// `sizes` from [`sizes_asked`]. A Fortune win is the stake's: `fortune`
/// counts for every size together only.
pub fn me(
    stake: &str,
    players: Option<u32>,
    hands: &[MeHand],
    sizes: &MeSizes,
    settings: &Settings,
    fortune: Option<&[FortuneWin]>,
    equity: EquityDto,
) -> Result<MeDto, String> {
    me_players(players)?;
    let (_, big_blind, currency) =
        crate::stakes::parse_stake_key(stake).ok_or_else(|| format!("{stake}: not a stake key"))?;
    let refs = sizes.refs();
    let rewards = hand_rewards(settings, stake);
    let wins = if players.is_none() { fortune } else { None };
    let report = crate::me::report(&MeInput {
        players,
        big_blind,
        hands,
        sizes: &refs,
        rewards: rewards.as_ref(),
        fortune: wins,
    });
    let gg = GgStakes::bundled().stake_by_key(stake);
    Ok(MeDto {
        stake_id: gg.map(|s| s.id.clone()),
        stake_label: gg.map(|s| s.label.clone()),
        stake: stake.to_owned(),
        currency,
        tier: settings.tier.clone(),
        sizes: sizes.dtos(),
        equity,
        report,
    })
}

/// Every one of our decisions at one spot (a node id) of `hands` (one
/// size), judged as [`me`] judges them, in the order played.
pub fn spot_decisions(hands: &[MeHand], sizes: &MeSizes, spot: &str) -> Vec<Judged> {
    let at_spot = hands
        .iter()
        .filter(|hand| hand.decision.as_ref().is_some_and(|d| d.node == spot));
    let mut judged = crate::me::judge(at_spot, &sizes.refs()).judged;
    judged.sort_by(|a, b| {
        a.played_at
            .cmp(&b.played_at)
            .then(a.hand_key.cmp(&b.hand_key))
    });
    judged
}

/// A Fortune win entered by hand, as the screens and the account keep it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FortuneEntry {
    pub id: i64,
    /// Ms, the time as printed; a date alone is its midnight.
    pub won_at: i64,
    /// Cents.
    pub amount: i64,
}

impl From<FortuneEntry> for FortuneWin {
    fn from(entry: FortuneEntry) -> Self {
        Self {
            id: entry.id,
            won_at: entry.won_at,
            amount: entry.amount,
        }
    }
}

/// What the all-in EVs of `hands` took when they come with the facts (the
/// web keeps each hand's facts, its EV with them): every one cached.
pub fn equity_of(hands: &[MeHand]) -> EquityDto {
    let n = hands.iter().filter(|h| h.all_in_showdown()).count() as u64;
    EquityDto {
        hands: n,
        cached: n,
        computed: 0,
    }
}

// ----------------------------------------------------------------- time --

/// `YYYY-MM-DDTHH:MM:SS[.fff…]Z` as ms since the epoch: the
/// store's `rail_store::time::ms_from_iso` (a hand's printed time).
pub fn ms_from_iso(text: &str) -> Option<i64> {
    let bytes = text.as_bytes();
    let digits = |from: usize, len: usize| -> Option<i64> {
        let part = bytes.get(from..from + len)?;
        part.iter().try_fold(0_i64, |value, &byte| {
            byte.is_ascii_digit()
                .then(|| value * 10 + i64::from(byte - b'0'))
        })
    };
    let at = |index: usize, byte: u8| bytes.get(index) == Some(&byte);
    if !(at(4, b'-') && at(7, b'-') && at(10, b'T') && at(13, b':') && at(16, b':')) {
        return None;
    }
    let (year, month, day) = (digits(0, 4)?, digits(5, 2)?, digits(8, 2)?);
    let (hour, minute, second) = (digits(11, 2)?, digits(14, 2)?, digits(17, 2)?);
    if !(1..=12).contains(&month)
        || !(1..=31).contains(&day)
        || hour > 23
        || minute > 59
        || second > 60
    {
        return None;
    }
    let mut index = 19;
    let mut milli = 0;
    if at(index, b'.') {
        index += 1;
        let start = index;
        let mut kept = 0;
        while let Some(byte) = bytes.get(index).filter(|byte| byte.is_ascii_digit()) {
            if kept < 3 {
                milli = milli * 10 + i64::from(byte - b'0');
                kept += 1;
            }
            index += 1;
        }
        if index == start {
            return None;
        }
        while kept < 3 {
            milli *= 10;
            kept += 1;
        }
    }
    if index + 1 != bytes.len() || !at(index, b'Z') {
        return None;
    }
    let days = days_from_civil(year, month, day);
    Some(((days * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + milli)
}

/// Howard Hinnant's `days_from_civil`: (year, month, day) in the proleptic
/// Gregorian calendar to days since 1970-01-01.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = if month > 2 { month - 3 } else { month + 9 };
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}
