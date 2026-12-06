//! Our play and what we make (docs/AOF-TRACKER.md §7, AT6): the hero's
//! decisions against our table and against the best response to the pool,
//! the result with GG's fees and rewards, the sessions and the graph.
//!
//! - **Decisions.** Each of the hero's decisions on the 8 bb tree, at a
//!   table size whose stake has a table, gets `ev.J` and `ev.F` of its class
//!   at its node from the table. The **EV lost** is the better action's EV
//!   minus the taken one's (bb, never negative). A **mistake** is an action
//!   worth more than [`MISTAKE_BB`] less than the other, or one the table
//!   takes under [`RARE_FREQ`] of the time (the rare side of a mixed hand,
//!   or an action the table never takes, whose EVs are about equal). The
//!   sums are in bb and in bb/100 over every hand of ours at the stake and
//!   size(s), per spot too; decisions off the tree are counted and not
//!   judged. This is the hero's part of `tests/scripts/aof/hh/analyse.mjs`
//!   (`evalDecision`, `heroTotals`): the same frequency, EVs and loss; its
//!   `mismatch` (an action the table takes under half the time) is
//!   [`Judged::mismatch`].
//! - **Against the pool.** The same decisions judged by the EVs against the
//!   pool that the adjustment's best response was picked with
//!   ([`crate::adjust::NodeEvs`]): the EV lost and the mistakes there, and
//!   the decisions in a class that **flips** at its spot (the best response
//!   plays it the other way from the table), with how many of them we
//!   played the best response's way.
//! - **Result.** The hand histories' net, and the all-in EV: the net with
//!   each all-in showdown's pots shared by equity at the all-in, every board
//!   enumerated (`rail_equity`, which `analyse.mjs`'s Monte Carlo
//!   estimates). Then what is not in the hand history: GG's fixed **fee** per
//!   hand dealt (PokerCraft's graph leaves it out, the balance has it), the
//!   **All-In Fortune** (expected: our all-in actions times the stake's
//!   Fortune per all-in; entered: the wins typed in by hand), **Jackpot**
//!   hits (the hand's jackpot condition, worth the stake's payout), the
//!   **leaderboard** (a point per all-in showdown, worth Settings' bb per
//!   point) and the **rakeback** (Settings' tier's share of the fee's rake
//!   part, every hand). They add up to the **balance** (net − fees + entered
//!   Fortune + Jackpot: what GG's balance moved by) and to **after
//!   everything** (the balance + leaderboard + rakeback), also with the
//!   expected Fortune in place of the entered wins.
//! - **Sessions.** A gap of [`SESSION_GAP_MS`] or more between two hands
//!   (all tables together) starts a new one; each has the same sums.
//! - **The graph.** One point per hand: running net (winnings), all-in EV,
//!   and the net split into showdown and non-showdown winnings, cents. The
//!   colours are the window's (green, yellow, blue, red).
//!
//! Money is in cents of the stake's currency, beside it bb of the stake's
//! big blind. Amounts the hand history does not hold (fees, rewards) are
//! rounded to the cent once, over the hands they cover.

use std::collections::BTreeMap;

use rail_core::phf::PhfHand;
use rail_equity::{Computation, EquityMethod, EquityOptions, analyze_all_in};
use serde::{Deserialize, Serialize};

use crate::adjust::NodeEvs;
use crate::cards::class_name;
use crate::pool::EqTable;
use crate::stakes::{HandRewards, Spread};
use crate::tree::{Layout, NODE_ACTOR, SEATS};

/// An action worth this much less than the other (bb) is a mistake.
pub const MISTAKE_BB: f64 = 0.01;

/// An action the table takes under this share of the time is a mistake.
pub const RARE_FREQ: f64 = 0.05;

/// `analyse.mjs`'s `mismatch`: the table takes the action under half the
/// time.
pub const MISMATCH_FREQ: f64 = 0.5;

/// A gap this long (ms) between two hands starts a new session.
pub const SESSION_GAP_MS: i64 = 30 * 60 * 1000;

/// The worst decisions listed: this many by EV lost against the table, and
/// this many against the pool, together.
pub const WORST_EACH: usize = 150;

/// Boards times hands the all-in equity still enumerates: every two- to
/// four-way preflop all-in (4.3·10⁶ four-way). Beyond, Monte Carlo.
pub const EXACT_LIMIT: u64 = 5_000_000;

/// Monte Carlo boards beyond [`EXACT_LIMIT`] (`analyse.mjs`'s default).
pub const MONTE_CARLO_TRIALS: u64 = 100_000;

/// What the cached all-in EVs were computed with: a change here makes them
/// computed again.
pub const EQUITY_VERSION: &str = "aof-me-equity/1";

const DAY_MS: i64 = 86_400_000;

/// The hero's decision in a hand.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MeDecision {
    /// The node id of the hand's size (`""`, `"FJ"`, ...).
    pub node: String,
    pub class: Option<u8>,
    /// All in (a jam or a call), else a fold.
    pub jam: bool,
    pub on_tree: bool,
}

/// One hand the hero was dealt in, at the stake.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MeHand {
    /// `ggpoker:AF…`, for the replayer.
    pub hand_key: String,
    /// The time as printed, ms.
    pub played_at: Option<i64>,
    /// Seats dealt in (2-4).
    pub players: u32,
    /// The hero's net, cents.
    pub hero_net: i64,
    /// Two or more hands were shown.
    pub showdown: bool,
    pub hero_jackpot: bool,
    /// The hero's decision; `None` in a walk.
    pub decision: Option<MeDecision>,
    /// For a hand we went all in to a showdown with: the net with the pots
    /// shared by equity ([`hero_all_in_ev`]); `None` where it is not known
    /// (the net counts).
    pub all_in_ev: Option<HeroAllInEv>,
}

impl MeHand {
    /// We went all in (jammed or called).
    pub fn all_in(&self) -> bool {
        self.decision.as_ref().is_some_and(|d| d.jam)
    }

    /// We went all in and the hand reached a showdown: one leaderboard
    /// point, and an all-in EV.
    pub fn all_in_showdown(&self) -> bool {
        self.all_in() && self.showdown
    }

    /// The net with an all-in showdown's pots shared by equity, cents.
    pub fn ev_net(&self) -> i64 {
        match self.all_in_ev {
            Some(ev) if self.all_in_showdown() => ev.ev_net,
            _ => self.hero_net,
        }
    }
}

/// The hero's all-in EV of one hand.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeroAllInEv {
    /// The net had each pot been shared by equity at the all-in, cents.
    pub ev_net: i64,
    /// Every board enumerated (else Monte Carlo).
    pub exact: bool,
}

/// The hero's all-in EV of a hand whose live hands were all shown
/// (`rail_equity::analyze_all_in`: the pots at the all-in, side pots
/// layered, each shared by equity over every board); `None` when the hand
/// has none or the hero was not live at the all-in.
pub fn hero_all_in_ev(hand: &PhfHand) -> Option<HeroAllInEv> {
    let hero = hand.players.iter().find(|player| player.is_hero)?;
    let options = EquityOptions {
        method: EquityMethod::Auto,
        exhaustive_limit: Some(EXACT_LIMIT),
        trials: Some(MONTE_CARLO_TRIALS),
        seed: None,
    };
    let outcome = analyze_all_in(hand, &options);
    let ev = outcome.ev()?;
    let seat = ev.seats.iter().find(|s| s.seat == hero.seat && s.live)?;
    Some(HeroAllInEv {
        ev_net: seat.ev_net,
        exact: ev.method == Computation::Exhaustive,
    })
}

/// [`hero_all_in_ev`] of many hands, in parallel (rayon's global pool: a
/// preflop all-in enumerates 1-1.7 million boards).
pub fn hero_all_in_evs(hands: &[PhfHand]) -> Vec<Option<HeroAllInEv>> {
    use rayon::prelude::*;
    hands.par_iter().map(hero_all_in_ev).collect()
}

// ------------------------------------------------------------ decisions --

/// What one table size's decisions are judged with.
#[derive(Debug, Clone, Copy)]
pub struct SizeRef<'a> {
    pub players: u32,
    /// Our table for the stake at this size.
    pub table: Option<&'a EqTable>,
    /// The EVs against the pool at this size's spots (the adjustment's
    /// `pool.nodeEvs`).
    pub pool: Option<&'a [NodeEvs]>,
}

/// A decision judged against the best response to the pool.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolJudged {
    pub ev_j: f64,
    pub ev_f: f64,
    /// The best response's action, `J` or `F` (on an exact tie, the
    /// table's).
    pub best: char,
    pub ev_lost_bb: f64,
    /// The action is worth more than [`MISTAKE_BB`] less than the other.
    pub mistake: bool,
    /// The class flips here: the best response plays it the other way from
    /// the table (the adjustment's `added` / `dropped`).
    pub flip: bool,
}

/// One decision judged.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Judged {
    pub hand_key: String,
    pub played_at: Option<i64>,
    /// The table size and its node id: the spot.
    pub players: u32,
    pub spot: String,
    /// The position to act.
    pub actor: &'static str,
    pub class: &'static str,
    /// `J` or `F`.
    pub action: char,
    /// The table's all-in (jam or call) frequency, and its EVs, bb.
    pub freq: f64,
    pub ev_j: f64,
    pub ev_f: f64,
    /// How often the table takes the action taken.
    pub action_freq: f64,
    pub ev_lost_bb: f64,
    /// Worse by more than [`MISTAKE_BB`], or taken by the table under
    /// [`RARE_FREQ`] of the time.
    pub mistake: bool,
    /// `analyse.mjs`'s mismatch: taken by the table under half the time.
    pub mismatch: bool,
    /// Against the pool, where the size has its EVs.
    pub pool: Option<PoolJudged>,
}

/// Every decision of the hands, judged or counted.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Judgement {
    pub judged: Vec<Judged>,
    /// Decisions at a size with a table but off the 8 bb tree (or with the
    /// node or the class unknown): counted, not judged.
    pub off_tree: u64,
    /// Decisions at a size the stake has no table for (heads-up has none).
    pub no_table: u64,
}

/// Judge every hero decision of `hands` with the table (and the pool's
/// EVs) of its size.
pub fn judge<'a>(hands: impl IntoIterator<Item = &'a MeHand>, sizes: &[SizeRef]) -> Judgement {
    let mut out = Judgement::default();
    for hand in hands {
        let Some(d) = &hand.decision else {
            continue;
        };
        let size = sizes.iter().find(|s| s.players == hand.players);
        let (Some(table), Some(layout)) = (size.and_then(|s| s.table), Layout::of(hand.players))
        else {
            out.no_table += 1;
            continue;
        };
        let node = layout.node(&d.node).filter(|_| d.on_tree);
        let (Some(n), Some(class)) = (node, d.class.map(usize::from)) else {
            out.off_tree += 1;
            continue;
        };
        let freq = table.profile.freq[class][n];
        let (ev_j, ev_f) = (table.ev_j[class][n], table.ev_f[class][n]);
        let (taken, other) = if d.jam { (ev_j, ev_f) } else { (ev_f, ev_j) };
        let action_freq = if d.jam { freq } else { 1.0 - freq };
        let ev_lost_bb = (other - taken).max(0.0);
        let table_jams = freq >= MISMATCH_FREQ;
        let pool = size
            .and_then(|s| s.pool)
            .and_then(|evs| evs.iter().find(|e| e.id == d.node))
            .and_then(|e| e.ev(class))
            .map(|(pj, pf)| {
                let best_jam = if pj > pf {
                    true
                } else if pf > pj {
                    false
                } else {
                    table_jams
                };
                let (taken, other) = if d.jam { (pj, pf) } else { (pf, pj) };
                let lost = (other - taken).max(0.0);
                PoolJudged {
                    ev_j: pj,
                    ev_f: pf,
                    best: if best_jam { 'J' } else { 'F' },
                    ev_lost_bb: lost,
                    mistake: lost > MISTAKE_BB,
                    flip: best_jam != table_jams,
                }
            });
        out.judged.push(Judged {
            hand_key: hand.hand_key.clone(),
            played_at: hand.played_at,
            players: hand.players,
            spot: d.node.clone(),
            actor: SEATS[NODE_ACTOR[n]],
            class: class_name(class),
            action: if d.jam { 'J' } else { 'F' },
            freq,
            ev_j,
            ev_f,
            action_freq,
            ev_lost_bb,
            mistake: ev_lost_bb > MISTAKE_BB || action_freq < RARE_FREQ,
            mismatch: action_freq < MISMATCH_FREQ,
            pool,
        });
    }
    out
}

/// bb/100 over `hands`.
fn per100(bb: f64, hands: u64) -> Option<f64> {
    (hands > 0).then(|| 100.0 * bb / hands as f64)
}

/// The sums against the pool.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolSums {
    pub decisions: u64,
    pub mistakes: u64,
    pub ev_lost_bb: f64,
    pub ev_lost_bb100: Option<f64>,
    /// Decisions in a class that flips at its spot, and of them those we
    /// played the best response's way.
    pub flips: u64,
    pub followed: u64,
}

impl PoolSums {
    fn new() -> Self {
        Self {
            decisions: 0,
            mistakes: 0,
            ev_lost_bb: 0.0,
            ev_lost_bb100: None,
            flips: 0,
            followed: 0,
        }
    }

    fn add(&mut self, d: &Judged, p: &PoolJudged) {
        self.decisions += 1;
        self.mistakes += u64::from(p.mistake);
        self.ev_lost_bb += p.ev_lost_bb;
        if p.flip {
            self.flips += 1;
            self.followed += u64::from(d.action == p.best);
        }
    }
}

/// One spot's sums.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotSums {
    pub players: u32,
    pub id: String,
    pub actor: &'static str,
    pub decisions: u64,
    pub mistakes: u64,
    pub ev_lost_bb: f64,
    /// Over every hand of the report (the spots add up to the total).
    pub ev_lost_bb100: Option<f64>,
    /// `None` where the size has no EVs against the pool.
    pub pool: Option<PoolSums>,
}

/// The decisions' part of the report.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decisions {
    /// Hands of ours: the bb/100 are over them.
    pub hands: u64,
    /// Decisions judged against our table.
    pub decisions: u64,
    pub mistakes: u64,
    pub ev_lost_bb: f64,
    pub ev_lost_bb100: Option<f64>,
    /// Of the EV lost, the mistakes'.
    pub mistakes_ev_lost_bb: f64,
    pub off_tree: u64,
    pub no_table: u64,
    /// Against the pool: `None` when no size has its EVs (the adjustment
    /// not computed yet). `notJudged`: decisions judged against the table
    /// at a size without them.
    pub vs_pool: Option<PoolSums>,
    pub vs_pool_not_judged: u64,
    /// Every spot of each size with a table, in the table's order (larger
    /// size first).
    pub spots: Vec<SpotSums>,
    /// The worst decisions, most EV lost against the table first (then
    /// against the pool): the [`WORST_EACH`] worst by either, those that lost
    /// anything.
    pub worst: Vec<Judged>,
    /// Decisions that lost anything, by either judgement.
    pub losing: u64,
}

/// The decisions' sums from a judgement over `hands` hands.
pub fn decisions(judgement: &Judgement, hands: u64, sizes: &[SizeRef]) -> Decisions {
    let judged = &judgement.judged;
    let mut spots: Vec<SpotSums> = Vec::new();
    let mut ordered: Vec<&SizeRef> = sizes.iter().filter(|s| s.table.is_some()).collect();
    ordered.sort_by_key(|s| std::cmp::Reverse(s.players));
    for size in ordered {
        let Some(layout) = Layout::of(size.players) else {
            continue;
        };
        for &(id, n) in layout.nodes {
            spots.push(SpotSums {
                players: size.players,
                id: id.to_owned(),
                actor: SEATS[NODE_ACTOR[n]],
                decisions: 0,
                mistakes: 0,
                ev_lost_bb: 0.0,
                ev_lost_bb100: None,
                pool: size.pool.map(|_| PoolSums::new()),
            });
        }
    }
    let mut total_pool: Option<PoolSums> = None;
    let mut not_judged = 0;
    for d in judged {
        if let Some(spot) = spots
            .iter_mut()
            .find(|s| s.players == d.players && s.id == d.spot)
        {
            spot.decisions += 1;
            spot.mistakes += u64::from(d.mistake);
            spot.ev_lost_bb += d.ev_lost_bb;
            if let (Some(sums), Some(p)) = (spot.pool.as_mut(), d.pool.as_ref()) {
                sums.add(d, p);
            }
        }
        match &d.pool {
            Some(p) => total_pool.get_or_insert_with(PoolSums::new).add(d, p),
            None => not_judged += 1,
        }
    }
    for spot in &mut spots {
        spot.ev_lost_bb100 = per100(spot.ev_lost_bb, hands);
        if let Some(p) = spot.pool.as_mut() {
            p.ev_lost_bb100 = per100(p.ev_lost_bb, hands);
        }
    }
    if let Some(p) = total_pool.as_mut() {
        p.ev_lost_bb100 = per100(p.ev_lost_bb, hands);
    }
    let pool_lost = |d: &Judged| d.pool.as_ref().map_or(0.0, |p| p.ev_lost_bb);
    let mut by_table: Vec<usize> = (0..judged.len())
        .filter(|&i| judged[i].ev_lost_bb > 0.0)
        .collect();
    by_table.sort_by(|&a, &b| judged[b].ev_lost_bb.total_cmp(&judged[a].ev_lost_bb));
    let mut by_pool: Vec<usize> = (0..judged.len())
        .filter(|&i| pool_lost(&judged[i]) > 0.0)
        .collect();
    by_pool.sort_by(|&a, &b| pool_lost(&judged[b]).total_cmp(&pool_lost(&judged[a])));
    let losing = (0..judged.len())
        .filter(|&i| judged[i].ev_lost_bb > 0.0 || pool_lost(&judged[i]) > 0.0)
        .count() as u64;
    let mut pick: Vec<usize> = by_table
        .iter()
        .take(WORST_EACH)
        .chain(by_pool.iter().take(WORST_EACH))
        .copied()
        .collect();
    pick.sort_unstable();
    pick.dedup();
    let mut worst: Vec<Judged> = pick.into_iter().map(|i| judged[i].clone()).collect();
    worst.sort_by(|a, b| {
        b.ev_lost_bb
            .total_cmp(&a.ev_lost_bb)
            .then(pool_lost(b).total_cmp(&pool_lost(a)))
            .then(a.played_at.cmp(&b.played_at))
            .then(a.hand_key.cmp(&b.hand_key))
    });
    let ev_lost_bb: f64 = judged.iter().map(|d| d.ev_lost_bb).sum();
    Decisions {
        hands,
        decisions: judged.len() as u64,
        mistakes: judged.iter().filter(|d| d.mistake).count() as u64,
        ev_lost_bb,
        ev_lost_bb100: per100(ev_lost_bb, hands),
        mistakes_ev_lost_bb: judged
            .iter()
            .filter(|d| d.mistake)
            .map(|d| d.ev_lost_bb)
            .sum(),
        off_tree: judgement.off_tree,
        no_table: judgement.no_table,
        vs_pool: total_pool,
        vs_pool_not_judged: if sizes.iter().any(|s| s.pool.is_some()) {
            not_judged
        } else {
            0
        },
        spots,
        worst,
        losing,
    }
}

// --------------------------------------------------------------- result --

/// An amount: cents of the stake's currency, and bb of its big blind.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Money {
    pub cents: i64,
    pub bb: f64,
}

impl Money {
    pub fn of(cents: i64, big_blind: i64) -> Self {
        Self {
            cents,
            bb: if big_blind > 0 {
                cents as f64 / big_blind as f64
            } else {
                0.0
            },
        }
    }
}

/// bb at a big blind of `big_blind` cents, in whole cents.
fn to_cents(bb: f64, big_blind: i64) -> i64 {
    (bb * big_blind as f64).round() as i64
}

/// A Fortune win entered by hand (`aof_fortune`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FortuneWin {
    pub id: i64,
    /// When it was won (ms, the time as printed; a date alone is its
    /// midnight).
    pub won_at: i64,
    /// Cents.
    pub amount: i64,
}

/// The All-In Fortune.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FortuneSums {
    /// The stake's Fortune per all-in action, bb (low, high, and the mean
    /// the expectation uses).
    pub per_all_in_bb: Option<Spread>,
    /// Our all-in actions times it.
    pub expected: Option<Money>,
    pub expected_low: Option<Money>,
    pub expected_high: Option<Money>,
    /// The wins entered by hand; `None` when they cannot be counted here
    /// (one table size asked for: a win is the stake's, not a size's).
    pub entered: Option<Money>,
    pub entries: u64,
    /// The stake's wins entered outside the hands' days, not counted (the
    /// whole report only).
    pub outside_period: u64,
}

/// The AoF Jackpot.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JackpotSums {
    /// Our hands that meet its condition (a straight flush with both hole
    /// cards). GG pays it outside the hand: not in the net.
    pub hits: u64,
    /// The hits times the stake's payout.
    pub value: Option<Money>,
}

/// The daily leaderboard.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LeaderboardSums {
    /// One per hand we went all in to a showdown with.
    pub points: u64,
    /// Settings' value per point.
    pub bb_per_point: Option<f64>,
    pub value: Option<Money>,
}

/// After everything, two ways.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AfterEverything {
    /// "With Fortune entered": the balance + leaderboard + rakeback.
    pub entered: Option<Money>,
    /// "With Fortune expected": net − fees + expected Fortune + Jackpot +
    /// leaderboard + rakeback.
    pub expected: Option<Money>,
}

/// What a run of hands made.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Results {
    pub hands: u64,
    /// The hand histories' net.
    pub net: Money,
    /// The net with each all-in showdown's pots shared by equity.
    pub all_in_ev: Money,
    /// The net of the hands we went to a showdown with, and of the rest.
    pub showdown: Money,
    pub non_showdown: Money,
    /// Our all-in actions (jams and calls), and of them those that reached
    /// a showdown.
    pub all_ins: u64,
    pub all_in_showdowns: u64,
    /// Of the all-in showdowns, the EVs computed over every board, by Monte
    /// Carlo, and not at all (the net counts).
    pub equity_exact: u64,
    pub equity_sampled: u64,
    pub equity_missing: u64,
    /// GG's fixed fee per hand dealt, and times the hands: not in the hand
    /// history (PokerCraft's graph leaves it out; the balance has it).
    /// `None` at a stake GG's table does not list, as every reward below.
    pub fee_per_hand: Option<Money>,
    pub fees: Option<Money>,
    pub fortune: FortuneSums,
    pub jackpot: JackpotSums,
    pub leaderboard: LeaderboardSums,
    /// Settings' tier's share of the fee's rake part, every hand.
    pub rakeback_share: Option<f64>,
    pub rakeback: Option<Money>,
    /// net − fees + entered Fortune + Jackpot: what GG's balance moved by
    /// (the leaderboard and the rakeback are paid later). `None` without
    /// the entered wins or the fee.
    pub balance: Option<Money>,
    pub after_everything: AfterEverything,
}

/// The stake's per-hand figures, at Settings' tier and leaderboard value.
#[derive(Debug, Clone, Copy)]
struct Ctx<'a> {
    big_blind: i64,
    rewards: Option<&'a HandRewards>,
}

fn results(hands: &[&MeHand], fortune: Option<&[&FortuneWin]>, ctx: Ctx) -> Results {
    let bb = ctx.big_blind;
    let money = |cents: i64| Money::of(cents, bb);
    let count = |f: &dyn Fn(&MeHand) -> bool| hands.iter().filter(|h| f(h)).count() as u64;
    let n = hands.len() as u64;
    let net: i64 = hands.iter().map(|h| h.hero_net).sum();
    let ev: i64 = hands.iter().map(|h| h.ev_net()).sum();
    let showdown: i64 = hands
        .iter()
        .filter(|h| h.all_in_showdown())
        .map(|h| h.hero_net)
        .sum();
    let all_ins = count(&|h| h.all_in());
    let points = count(&|h| h.all_in_showdown());
    let exact = count(&|h| h.all_in_showdown() && h.all_in_ev.is_some_and(|e| e.exact));
    let sampled = count(&|h| h.all_in_showdown() && h.all_in_ev.is_some_and(|e| !e.exact));
    let hits = count(&|h| h.hero_jackpot);
    let entered = fortune.map(|wins| wins.iter().map(|w| w.amount).sum::<i64>());
    let r = ctx.rewards;
    let fee_per_hand = r.map(|r| to_cents(r.fee_bb, bb));
    let fees = fee_per_hand.map(|fee| fee * n as i64);
    let per_all_in = r.map(|r| r.fortune_per_all_in_bb);
    let fortune_at =
        |x: fn(&Spread) -> f64| per_all_in.map(|s| to_cents(all_ins as f64 * x(&s), bb));
    let expected = fortune_at(|s| s.mid);
    let jackpot = r.map(|r| to_cents(hits as f64 * r.jackpot_payout_bb, bb));
    let leaderboard = r.map(|r| to_cents(points as f64 * r.leaderboard_bb_per_point, bb));
    let rakeback = r.map(|r| to_cents(n as f64 * r.rakeback_bb, bb));
    let balance = fees
        .zip(entered)
        .zip(jackpot)
        .map(|((fees, entered), jackpot)| net - fees + entered + jackpot);
    let later = leaderboard.zip(rakeback).map(|(l, r)| l + r);
    let expected_after = fees
        .zip(expected)
        .zip(jackpot)
        .zip(later)
        .map(|(((fees, fortune), jackpot), later)| net - fees + fortune + jackpot + later);
    Results {
        hands: n,
        net: money(net),
        all_in_ev: money(ev),
        showdown: money(showdown),
        non_showdown: money(net - showdown),
        all_ins,
        all_in_showdowns: points,
        equity_exact: exact,
        equity_sampled: sampled,
        equity_missing: points - exact - sampled,
        fee_per_hand: fee_per_hand.map(money),
        fees: fees.map(money),
        fortune: FortuneSums {
            per_all_in_bb: per_all_in,
            expected: expected.map(money),
            expected_low: fortune_at(|s| s.low).map(money),
            expected_high: fortune_at(|s| s.high).map(money),
            entered: entered.map(money),
            entries: fortune.map_or(0, |wins| wins.len() as u64),
            outside_period: 0,
        },
        jackpot: JackpotSums {
            hits,
            value: jackpot.map(money),
        },
        leaderboard: LeaderboardSums {
            points,
            bb_per_point: r.map(|r| r.leaderboard_bb_per_point),
            value: leaderboard.map(money),
        },
        rakeback_share: r.map(|r| r.rakeback_share),
        rakeback: rakeback.map(money),
        balance: balance.map(money),
        after_everything: AfterEverything {
            entered: balance.zip(later).map(|(b, l)| money(b + l)),
            expected: expected_after.map(money),
        },
    }
}

// ------------------------------------------------------------- sessions --

/// One session: hands with no gap of [`SESSION_GAP_MS`] between them.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// The first and the last hand's time (ms, as printed).
    pub start: Option<i64>,
    pub end: Option<i64>,
    #[serde(flatten)]
    pub results: Results,
}

/// The graph: one point per hand, oldest first, running sums in cents.
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Series {
    pub played_at: Vec<Option<i64>>,
    /// Green: the net won.
    pub winnings: Vec<i64>,
    /// Yellow: the all-in EV.
    pub all_in_ev: Vec<i64>,
    /// Blue: the net of the hands we went to a showdown with.
    pub showdown: Vec<i64>,
    /// Red: the net of the rest.
    pub non_showdown: Vec<i64>,
}

/// The sessions of time-ordered hands: index ranges.
fn split_sessions(hands: &[&MeHand]) -> Vec<std::ops::Range<usize>> {
    let mut out = Vec::new();
    let mut start = 0;
    let mut last: Option<i64> = None;
    for (i, hand) in hands.iter().enumerate() {
        if let (Some(prev), Some(at)) = (last, hand.played_at)
            && at - prev >= SESSION_GAP_MS
        {
            out.push(start..i);
            start = i;
        }
        if hand.played_at.is_some() {
            last = hand.played_at;
        }
    }
    if start < hands.len() {
        out.push(start..hands.len());
    }
    out
}

/// The session a Fortune win belongs to: the last one it falls in (its
/// first hand to [`SESSION_GAP_MS`] after its last); a date alone (its
/// midnight), the day's last session.
fn session_of(win: &FortuneWin, spans: &[(Option<i64>, Option<i64>)]) -> Option<usize> {
    let within = spans.iter().rposition(|&(start, end)| {
        start
            .zip(end)
            .is_some_and(|(s, e)| s <= win.won_at && win.won_at <= e.saturating_add(SESSION_GAP_MS))
    });
    if within.is_some() || win.won_at.rem_euclid(DAY_MS) != 0 {
        return within;
    }
    let day = win.won_at.div_euclid(DAY_MS);
    spans
        .iter()
        .rposition(|&(start, _)| start.is_some_and(|s| s.div_euclid(DAY_MS) == day))
}

// --------------------------------------------------------------- report --

/// Everything the report is made from.
#[derive(Debug, Clone, Copy)]
pub struct MeInput<'a> {
    /// The table size asked for; `None`: every size of the stake.
    pub players: Option<u32>,
    /// The stake's big blind, cents.
    pub big_blind: i64,
    /// The hands of ours at the stake (and size).
    pub hands: &'a [MeHand],
    pub sizes: &'a [SizeRef<'a>],
    /// The stake's fee and rewards at Settings' tier and leaderboard value;
    /// `None` at a stake GG's table does not list.
    pub rewards: Option<&'a HandRewards>,
    /// The stake's Fortune wins entered by hand; `None` when they are not to
    /// be counted (one size asked for).
    pub fortune: Option<&'a [FortuneWin]>,
}

/// Our play and what we made at a stake.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MeReport {
    pub players: Option<u32>,
    /// Cents: the bb are of it.
    pub big_blind: i64,
    pub decisions: Decisions,
    pub results: Results,
    /// Oldest first.
    pub sessions: Vec<Session>,
    pub series: Series,
}

/// The report.
pub fn report(input: &MeInput) -> MeReport {
    let mut hands: Vec<&MeHand> = input.hands.iter().collect();
    hands.sort_by(|a, b| {
        a.played_at
            .cmp(&b.played_at)
            .then(a.hand_key.cmp(&b.hand_key))
    });
    let ctx = Ctx {
        big_blind: input.big_blind,
        rewards: input.rewards,
    };
    let ranges = split_sessions(&hands);
    let spans: Vec<(Option<i64>, Option<i64>)> = ranges
        .iter()
        .map(|r| {
            let times = || hands[r.clone()].iter().filter_map(|h| h.played_at);
            (times().min(), times().max())
        })
        .collect();

    // The Fortune wins: in the hands' days, and each in its session.
    let first_day = hands.iter().filter_map(|h| h.played_at).min();
    let last_day = hands.iter().filter_map(|h| h.played_at).max();
    let in_period = |w: &FortuneWin| match (first_day, last_day) {
        (Some(a), Some(b)) => {
            a.div_euclid(DAY_MS) <= w.won_at.div_euclid(DAY_MS)
                && w.won_at.div_euclid(DAY_MS) <= b.div_euclid(DAY_MS)
        }
        _ => true,
    };
    let wins: Option<Vec<&FortuneWin>> = input
        .fortune
        .map(|all| all.iter().filter(|w| in_period(w)).collect());
    let outside = input
        .fortune
        .map_or(0, |all| all.iter().filter(|w| !in_period(w)).count() as u64);
    let mut per_session: BTreeMap<usize, Vec<&FortuneWin>> = BTreeMap::new();
    if let Some(wins) = &wins {
        for w in wins {
            if let Some(s) = session_of(w, &spans) {
                per_session.entry(s).or_default().push(w);
            }
        }
    }
    let sessions = ranges
        .iter()
        .zip(&spans)
        .enumerate()
        .map(|(i, (range, &(start, end)))| Session {
            start,
            end,
            results: results(
                &hands[range.clone()],
                wins.as_ref()
                    .map(|_| per_session.get(&i).map_or(&[][..], Vec::as_slice)),
                ctx,
            ),
        })
        .collect();

    let mut series = Series::default();
    let (mut net, mut ev, mut sd, mut nsd) = (0_i64, 0_i64, 0_i64, 0_i64);
    for h in &hands {
        net += h.hero_net;
        ev += h.ev_net();
        if h.all_in_showdown() {
            sd += h.hero_net;
        } else {
            nsd += h.hero_net;
        }
        series.played_at.push(h.played_at);
        series.winnings.push(net);
        series.all_in_ev.push(ev);
        series.showdown.push(sd);
        series.non_showdown.push(nsd);
    }

    let mut totals = results(&hands, wins.as_deref(), ctx);
    totals.fortune.outside_period = outside;
    let judgement = judge(hands.iter().copied(), input.sizes);
    MeReport {
        players: input.players,
        big_blind: input.big_blind,
        decisions: decisions(&judgement, hands.len() as u64, input.sizes),
        results: totals,
        sessions,
        series,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::class_index;
    use crate::stakes::GgStakes;

    fn committed(name: &str) -> EqTable {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("out")
            .join(name);
        let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{e}"));
        EqTable::from_json(&text).unwrap_or_else(|e| panic!("{e}"))
    }

    fn hand(key: &str, at: i64, net: i64, decision: Option<(&str, &str, bool)>) -> MeHand {
        MeHand {
            hand_key: key.to_owned(),
            played_at: Some(at),
            players: 4,
            hero_net: net,
            showdown: false,
            hero_jackpot: false,
            decision: decision.map(|(node, class, jam)| MeDecision {
                node: node.to_owned(),
                class: class_index(class).map(|c| c as u8),
                jam,
                on_tree: true,
            }),
            all_in_ev: None,
        }
    }

    #[test]
    fn decisions_are_judged_by_the_tables_evs_and_frequencies() {
        let table = committed("aof-4max-8bb-gg-high-lb.json");
        let n = 0; // CO first in
        let c = |name: &str| class_index(name).expect("class");
        let gap = |name: &str| table.ev_j[c(name)][n] - table.ev_f[c(name)][n];
        // AA jams; 72o folds.
        assert!(gap("AA") > 1.0 && gap("72o") < -0.1);
        let hands = vec![
            hand("a", 0, 0, Some(("", "AA", true))),
            hand("b", 1, 0, Some(("", "AA", false))),
            hand("c", 2, 0, Some(("", "72o", true))),
            hand("d", 3, 0, Some(("", "72o", false))),
            hand("e", 4, 0, None),
            MeHand {
                players: 2,
                ..hand("f", 5, 0, Some(("", "AA", true)))
            },
            MeHand {
                decision: Some(MeDecision {
                    on_tree: false,
                    ..hand("g", 6, 0, Some(("", "AA", true))).decision.expect("d")
                }),
                ..hand("g", 6, 0, None)
            },
        ];
        let sizes = [SizeRef {
            players: 4,
            table: Some(&table),
            pool: None,
        }];
        let j = judge(&hands, &sizes);
        assert_eq!((j.judged.len(), j.off_tree, j.no_table), (4, 1, 1));
        let by = |key: &str| j.judged.iter().find(|d| d.hand_key == key).expect(key);
        assert_eq!(by("a").ev_lost_bb, 0.0);
        assert!(!by("a").mistake && !by("a").mismatch);
        assert!((by("b").ev_lost_bb - gap("AA")).abs() < 1e-12);
        assert!(by("b").mistake && by("b").mismatch);
        assert!((by("c").ev_lost_bb + gap("72o")).abs() < 1e-12 && by("c").mistake);
        assert!(!by("d").mistake);
        assert_eq!(
            (by("a").actor, by("a").class, by("a").action),
            ("CO", "AA", 'J')
        );

        let d = decisions(&j, hands.len() as u64, &sizes);
        assert_eq!(
            (d.decisions, d.mistakes, d.off_tree, d.no_table),
            (4, 2, 1, 1)
        );
        assert_eq!(d.spots.len(), 14);
        let co = &d.spots[0];
        assert_eq!((co.id.as_str(), co.decisions, co.mistakes), ("", 4, 2));
        assert!((d.ev_lost_bb - (gap("AA") - gap("72o"))).abs() < 1e-12);
        let per100 = 100.0 * d.ev_lost_bb / 7.0;
        assert!((d.ev_lost_bb100.expect("bb/100") - per100).abs() < 1e-9);
        assert_eq!(d.worst.len(), 2);
        assert_eq!(d.worst[0].hand_key, "b");
        assert!(d.vs_pool.is_none());
    }

    #[test]
    fn a_rare_action_is_a_mistake_even_when_it_costs_little() {
        let table = committed("aof-4max-8bb-gg-high-lb.json");
        // A class the table mixes at some node: take its rare side.
        let found = table.layout.nodes.iter().find_map(|&(id, n)| {
            (0..crate::cards::CLASSES)
                .find(|&c| {
                    let f = table.profile.freq[c][n];
                    f > 0.0
                        && f < RARE_FREQ
                        && (table.ev_j[c][n] - table.ev_f[c][n]).abs() <= MISTAKE_BB
                })
                .map(|c| (id, c))
        });
        let Some((id, c)) = found else {
            return;
        };
        let hands = [hand("x", 0, 0, Some((id, class_name(c), true)))];
        let sizes = [SizeRef {
            players: 4,
            table: Some(&table),
            pool: None,
        }];
        let j = judge(&hands, &sizes);
        assert_eq!(j.judged.len(), 1);
        assert!(j.judged[0].ev_lost_bb <= MISTAKE_BB && j.judged[0].mistake);
    }

    #[test]
    fn the_pool_judges_with_its_own_evs() {
        let table = committed("aof-3max-8bb-gg-high-lb.json");
        let c = class_index("K9o").expect("class");
        let n = table.layout.node("").expect("node");
        let table_jams = table.profile.freq[c][n] >= 0.5;
        // The pool's EVs say the other way, by 0.2 bb.
        let mut j = vec![Some(0.0); crate::cards::CLASSES];
        let mut f = vec![Some(0.0); crate::cards::CLASSES];
        if table_jams {
            f[c] = Some(0.2);
        } else {
            j[c] = Some(0.2);
        }
        let evs = vec![NodeEvs {
            id: String::new(),
            actor: "BTN".into(),
            j,
            f,
        }];
        let mut a = hand("a", 0, 0, Some(("", "K9o", table_jams)));
        a.players = 3;
        let mut b = hand("b", 1, 0, Some(("", "K9o", !table_jams)));
        b.players = 3;
        let sizes = [SizeRef {
            players: 3,
            table: Some(&table),
            pool: Some(&evs),
        }];
        let judgement = judge(&[a, b], &sizes);
        let p = |i: usize| judgement.judged[i].pool.clone().expect("pool");
        assert!(p(0).flip && p(0).mistake && (p(0).ev_lost_bb - 0.2).abs() < 1e-12);
        assert!(p(1).flip && !p(1).mistake && p(1).ev_lost_bb == 0.0);
        let d = decisions(&judgement, 2, &sizes);
        let vs = d.vs_pool.expect("vs pool");
        assert_eq!(
            (vs.decisions, vs.mistakes, vs.flips, vs.followed),
            (2, 1, 2, 1)
        );
        assert_eq!(d.vs_pool_not_judged, 0);
        assert_eq!(d.spots.len(), 6);
        assert_eq!(d.spots[0].pool.as_ref().map(|p| p.flips), Some(2));
    }

    #[test]
    fn the_result_adds_up_and_sessions_split_at_half_an_hour() {
        let stakes = GgStakes::bundled();
        let nl100 = stakes.stake("nl100").expect("nl100");
        let crab = stakes.tier("crab").expect("crab");
        let rewards = stakes.hand_rewards(nl100, crab, 0.02);
        let min = 60_000;
        let day = DAY_MS * 20_000;
        let mut hands = vec![
            hand("a", day + 10 * min, 800, Some(("", "AA", true))),
            hand("b", day + 11 * min, -100, None),
            // 29 minutes later: the same session.
            hand("c", day + 40 * min, -800, Some(("", "KK", true))),
            // 30 minutes later: a new one.
            hand("d", day + 70 * min, 1600, Some(("JF", "QQ", true))),
            hand("e", day + 71 * min, 0, Some(("", "72o", false))),
        ];
        hands[2].showdown = true;
        hands[2].all_in_ev = Some(HeroAllInEv {
            ev_net: 300,
            exact: true,
        });
        hands[3].showdown = true;
        hands[3].hero_jackpot = true;
        let fortune = [
            // In the second session.
            FortuneWin {
                id: 1,
                won_at: day + 72 * min,
                amount: 250,
            },
            // A date alone: the day's last session.
            FortuneWin {
                id: 2,
                won_at: day,
                amount: 160,
            },
            // Another day: not counted.
            FortuneWin {
                id: 3,
                won_at: day + DAY_MS,
                amount: 999,
            },
        ];
        let report = report(&MeInput {
            players: None,
            big_blind: 100,
            hands: &hands,
            sizes: &[],
            rewards: Some(&rewards),
            fortune: Some(&fortune),
        });
        let r = &report.results;
        assert_eq!((r.hands, r.net.cents, r.all_in_ev.cents), (5, 1500, 2600));
        assert_eq!((r.showdown.cents, r.non_showdown.cents), (800, 700));
        assert_eq!((r.all_ins, r.all_in_showdowns), (3, 2));
        assert_eq!(
            (r.equity_exact, r.equity_sampled, r.equity_missing),
            (1, 0, 1)
        );
        assert_eq!(r.fee_per_hand.map(|m| m.cents), Some(15));
        assert_eq!(r.fees.map(|m| m.cents), Some(75));
        assert_eq!(r.fortune.entered.map(|m| m.cents), Some(410));
        assert_eq!((r.fortune.entries, r.fortune.outside_period), (2, 1));
        // 3 all-ins x 0.13723 bb.
        assert_eq!(r.fortune.expected.map(|m| m.cents), Some(41));
        assert_eq!(r.jackpot.hits, 1);
        assert_eq!(r.jackpot.value.map(|m| m.cents), Some(73_610));
        assert_eq!(r.leaderboard.points, 2);
        assert_eq!(r.leaderboard.value.map(|m| m.cents), Some(4));
        // 5 hands x 0.05 bb x 0.275.
        assert_eq!(r.rakeback.map(|m| m.cents), Some(7));
        let balance = 1500 - 75 + 410 + 73_610;
        assert_eq!(r.balance.map(|m| m.cents), Some(balance));
        assert_eq!(
            r.after_everything.entered.map(|m| m.cents),
            Some(balance + 4 + 7)
        );
        assert_eq!(
            r.after_everything.expected.map(|m| m.cents),
            Some(1500 - 75 + 41 + 73_610 + 4 + 7)
        );
        assert!((r.net.bb - 15.0).abs() < 1e-12);

        assert_eq!(report.sessions.len(), 2);
        let (s1, s2) = (&report.sessions[0], &report.sessions[1]);
        assert_eq!((s1.results.hands, s2.results.hands), (3, 2));
        assert_eq!(
            (s1.start, s1.end),
            (Some(day + 10 * min), Some(day + 40 * min))
        );
        assert_eq!(s1.results.fortune.entered.map(|m| m.cents), Some(0));
        assert_eq!(s2.results.fortune.entered.map(|m| m.cents), Some(410));
        assert_eq!(
            s1.results.net.cents + s2.results.net.cents,
            report.results.net.cents
        );

        let s = &report.series;
        assert_eq!(s.winnings, [800, 700, -100, 1500, 1500]);
        assert_eq!(s.all_in_ev, [800, 700, 1000, 2600, 2600]);
        assert_eq!(s.showdown, [0, 0, -800, 800, 800]);
        assert_eq!(s.non_showdown, [800, 700, 700, 700, 700]);

        // One size asked for: no Fortune entered, so no balance.
        let one = super::report(&MeInput {
            players: Some(4),
            fortune: None,
            ..MeInput {
                players: None,
                big_blind: 100,
                hands: &hands,
                sizes: &[],
                rewards: Some(&rewards),
                fortune: None,
            }
        });
        assert_eq!(one.results.fortune.entered, None);
        assert_eq!(one.results.balance, None);
        assert!(one.results.after_everything.expected.is_some());
        // A stake GG's table does not list: the hands' numbers only.
        let unknown = super::report(&MeInput {
            players: None,
            big_blind: 100,
            hands: &hands,
            sizes: &[],
            rewards: None,
            fortune: Some(&fortune),
        });
        assert_eq!(unknown.results.fees, None);
        assert_eq!(unknown.results.after_everything.entered, None);
        assert_eq!(unknown.results.net.cents, 1500);
    }
}
