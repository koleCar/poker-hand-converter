//! Adjustments (docs/AOF-TRACKER.md §6): how to exploit the pool, and one
//! known type in one seat, and what it is worth.
//!
//! Everything is in the table set's own game (fees, rewards and rakeback as
//! its `summary.evBb` counts them) and comes out in bb/100.
//!
//! - **Against the pool.** The pool ([`crate::pool::pool_profile`]) plays
//!   every seat. Each seat's best response is picked on one run of deals
//!   (seed [`PICK_SEED`], [`POOL_PICK_FACTOR`] times the deals) and measured
//!   on another ([`EVAL_SEED`]), as
//!   `tests/scripts/aof/matrix.mjs --br` picks with `--br-seed` and measures
//!   with `--seed`: a best response measured on the deals that chose it
//!   looks better than it is. The hero's result with our table and with the
//!   best response are both read off the measuring run, on the same deals,
//!   so the gain carries little noise. The headline is the mean over the
//!   seats (the hero sits in each equally often).
//! - **Against one type in one seat** (`tests/scripts/aof/scenarios.mjs`
//!   with one weak player): the type plays `weaken(table, fJam, fCall)` in
//!   one seat, the others play the pool ([`Others::Pool`], the default:
//!   that is who else sits there) or the equilibrium
//!   ([`Others::Equilibrium`], as the scenarios were run). The hero plays
//!   our table or the best response in every other seat. The headline is
//!   the **rotation** average, as `scenarios.mjs` averages (`avgMoney` over
//!   every assignment): over every fish seat and every hero seat but the
//!   fish's, the big blind included. The fish keeps his place relative to
//!   the hero while the button moves, so no seat may be left out.
//!
//! **One run for many strategies.** A seat acts once a hand, so its result
//! is linear in its own strategy: at each of its nodes the evaluator's
//! counterfactual sums (reach times the value after `J` and after `F`) do
//! not depend on what the seat itself plays. The seat's result for another
//! strategy on the same deals is the evaluated result plus `sum over its
//! (node, class) of (new - old) x (VJ - VF)`, exactly (to the walk's `f32`
//! rounding; a test holds it to a direct evaluation). So one measuring run
//! of a field gives every hero seat's result with our table and with its
//! best response, which `aof compare`'s seat swap would evaluate one by one.

use rayon::ThreadPool;
use serde::{Deserialize, Serialize};

use crate::cards::{CLASSES, class_name};
use crate::evaluate::{EvalOptions, Evaluation, Summary, evaluate_until};
use crate::game::Game;
use crate::pool::{EqTable, PlayerType, compose, weaken};
use crate::profile::Profile;
use crate::sim::Kernel;
use crate::tree::{NODE_ACTOR, PLAYERS, SEAT_NODES, SEATS};

/// Deals per run (the measuring runs and the types' picking runs).
pub const DEFAULT_DEALS: u64 = 20_000_000;

/// How many times more deals the pool's best responses are picked on. Its
/// gain is small (tenths of a bb/100 against a pool close to the table), and
/// on [`DEFAULT_DEALS`] the pick flips classes on noise: in the check against
/// `matrix.mjs --br` (tests/adjust_check.rs) it found about half the gain
/// that a pick on 2·10⁸ deals finds, as the script picks. One run of ten
/// times the deals costs a few seconds; the types' gains are whole bb/100
/// and pick well on the default.
pub const POOL_PICK_FACTOR: u64 = 10;

/// The seed best responses are picked with (`matrix.mjs --br-seed`).
pub const PICK_SEED: u64 = 11;

/// The seed results are measured with (`matrix.mjs --seed`).
pub const EVAL_SEED: u64 = 7;

/// Who sits in the seats that are neither the hero nor the type.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Others {
    /// The measured pool: who else plays there.
    Pool,
    /// Our equilibrium (`scenarios.mjs`).
    Equilibrium,
}

/// How to run.
#[derive(Debug, Clone, Copy)]
pub struct AdjustOptions {
    pub deals: u64,
    /// Deals of the pool's picking run ([`POOL_PICK_FACTOR`] times `deals`).
    pub pool_pick_deals: u64,
    pub threads: usize,
    pub pick_seed: u64,
    pub eval_seed: u64,
    pub others: Others,
}

impl AdjustOptions {
    pub fn new(deals: u64, threads: usize) -> Self {
        Self {
            deals,
            pool_pick_deals: deals.saturating_mul(POOL_PICK_FACTOR),
            threads,
            pick_seed: PICK_SEED,
            eval_seed: EVAL_SEED,
            others: Others::Pool,
        }
    }
}

/// The runs a whole adjustment takes at a table size: the pool picked and
/// measured, the equilibrium measured, then per type and fish seat one run
/// to pick and one to measure.
pub fn steps(seats: usize, types: usize) -> usize {
    3 + 2 * types * seats
}

/// A class that flips between all in and fold.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Flip {
    pub class: &'static str,
    /// Our table's frequency and the best response's.
    pub table: f64,
    pub best: f64,
    /// `ev.J - ev.F` of the class there against the field, bb.
    pub j_minus_f: Option<f64>,
    /// What the change is worth, in the units of the spot's `gainBb100`.
    pub gain_bb100: f64,
}

/// The best response against our table at one spot.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpotChange {
    pub id: String,
    pub actor: &'static str,
    /// P(the hand reaches the spot) against the field.
    pub reach: f64,
    /// What the best response gains here over our table, weighted by how
    /// often the spot comes up; the spots of a row sum to its gain.
    pub gain_bb100: f64,
    /// Classes the best response plays all in that our table folds (under
    /// half the time), and the other way round; the most valuable first.
    pub added: Vec<Flip>,
    pub dropped: Vec<Flip>,
}

/// The hero in one seat, bb/100 while in that seat.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeatResult {
    pub seat: &'static str,
    pub table_bb100: f64,
    pub best_bb100: f64,
    pub gain_bb100: f64,
}

/// Our table and our best response against the pool in every seat.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolAdjust {
    /// Means over the seats.
    pub table_bb100: f64,
    pub best_bb100: f64,
    pub gain_bb100: f64,
    pub seats: Vec<SeatResult>,
    /// Every spot of the table size (each its actor's), the gain as its
    /// share of the seat mean: they sum to `gainBb100`.
    pub spots: Vec<SpotChange>,
    /// Every spot's `ev.J` and `ev.F` per class against the pool, read off
    /// the run the best responses were picked on (so the best response
    /// jams exactly where `j > f`): what `rail_aof::me` judges our own
    /// decisions with.
    pub node_evs: Vec<NodeEvs>,
}

/// One spot's EVs against the pool: the actor's expected result for the
/// whole hand, bb (the table set's `ev`), given that he holds the class
/// there and jams or calls (`j`) or folds (`f`). 169 each, in class order
/// (`AA AKs AQs ...`), rounded to [`NODE_EV_DIGITS`] decimals; `None` where
/// no deal reached the class there.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeEvs {
    /// The size's node id (`""`, `"FJ"`, ...).
    pub id: String,
    pub actor: String,
    pub j: Vec<Option<f64>>,
    pub f: Vec<Option<f64>>,
}

/// Decimals the pool's EVs are kept to (a ten-thousandth of a bb).
pub const NODE_EV_DIGITS: i32 = 4;

impl NodeEvs {
    /// `(j, f)` of a class, when both are known.
    pub fn ev(&self, class: usize) -> Option<(f64, f64)> {
        self.j
            .get(class)
            .copied()
            .flatten()
            .zip(self.f.get(class).copied().flatten())
    }
}

/// Every node of the evaluation's size, its EVs per class
/// ([`Evaluation::node_ev`]: the trembling pass where the profile never
/// reaches a class).
fn node_evs(e: &Evaluation) -> Vec<NodeEvs> {
    let scale = 10_f64.powi(NODE_EV_DIGITS);
    let keep = |x: f64| x.is_finite().then(|| (x * scale).round() / scale);
    e.layout
        .nodes
        .iter()
        .map(|&(id, n)| {
            let (j, f): (Vec<_>, Vec<_>) = (0..CLASSES)
                .map(|c| {
                    let (j, f, _) = e.node_ev(n, c);
                    (keep(j), keep(f))
                })
                .unzip();
            NodeEvs {
                id: id.to_owned(),
                actor: SEATS[NODE_ACTOR[n]].to_owned(),
                j,
                f,
            }
        })
        .collect()
}

/// The hero in one seat with the fish in another, bb/100 while in that
/// seat.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeroSeat {
    pub seat: &'static str,
    /// Our table without the fish (the others only).
    pub no_fish_bb100: f64,
    pub table_bb100: f64,
    pub best_bb100: f64,
    pub gain_bb100: f64,
    /// The hero's spots; their gains sum to `gainBb100`.
    pub spots: Vec<SpotChange>,
}

/// The fish in one seat.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FishSeat {
    pub seat: &'static str,
    /// Means over the hero's seats (every seat but the fish's).
    pub no_fish_bb100: f64,
    pub table_bb100: f64,
    pub best_bb100: f64,
    /// The best response over our table.
    pub gain_bb100: f64,
    /// What the fish adds to our table: `table - noFish`.
    pub fish_adds_bb100: f64,
    /// The fish's own result.
    pub fish_bb100: f64,
    pub heroes: Vec<HeroSeat>,
}

/// One type in one seat, the rotation over every fish seat and hero seat.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeAdjust {
    pub id: &'static str,
    pub f_jam: f64,
    pub f_call: f64,
    pub no_fish_bb100: f64,
    pub table_bb100: f64,
    pub best_bb100: f64,
    pub gain_bb100: f64,
    /// The fish's own result, mean over his seats.
    pub fish_bb100: f64,
    pub fish_seats: Vec<FishSeat>,
}

/// The adjustments at one table size.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Adjustment {
    pub players: u32,
    pub deals: u64,
    pub pool_pick_deals: u64,
    pub others: Others,
    /// Everyone plays our table: measured here, and the table set's own
    /// `summary.evBb` (seat means). They agree within the noise.
    pub equilibrium_bb100: f64,
    pub table_summary_bb100: Option<f64>,
    pub pool: PoolAdjust,
    pub types: Vec<TypeAdjust>,
}

/// The error of an adjustment its `stop` stopped ([`adjust_until`]).
pub const CANCELLED: &str = "cancelled";

/// The runs, counted for the progress.
struct Runner<'a> {
    game: &'a Game,
    threads: &'a ThreadPool,
    opts: AdjustOptions,
    done: usize,
    total: usize,
    progress: &'a mut dyn FnMut(usize, usize),
    stop: &'a dyn Fn() -> bool,
}

impl Runner<'_> {
    /// A picking run (with the evaluator's trembling pass, which gives the
    /// classes a profile never brings to a node their EVs) or a measuring
    /// run; [`CANCELLED`] once `stop` says so (before it, or during it: a
    /// run cut short is dropped).
    fn run(&mut self, profile: &Profile, pick: bool, deals: u64) -> Result<Evaluation, String> {
        if (self.stop)() {
            return Err(CANCELLED.to_owned());
        }
        let seed = if pick {
            self.opts.pick_seed
        } else {
            self.opts.eval_seed
        };
        let e = evaluate_until(
            self.game,
            profile,
            &EvalOptions::new(deals, self.opts.threads, seed),
            self.threads,
            pick,
            self.stop,
        );
        if (self.stop)() {
            return Err(CANCELLED.to_owned());
        }
        self.done += 1;
        (self.progress)(self.done, self.total);
        Ok(e)
    }
}

/// What a seat's result changes by at one of its nodes, bb a hand, when it
/// plays `to` there instead of `from` (the evaluated profile's kernel).
fn node_change(e: &Evaluation, node: usize, from: &Kernel, to: &Kernel) -> f64 {
    let t = &e.total;
    let mut sum = 0.0;
    for c in 0..CLASSES {
        let d = f64::from(to[c][node]) - f64::from(from[c][node]);
        if d != 0.0 {
            sum += d * (t.vj[c][node] - t.vf[c][node]);
        }
    }
    sum / t.deals as f64
}

/// The nodes a seat decides at, at this size.
fn seat_nodes(e: &Evaluation, seat: usize) -> impl Iterator<Item = usize> + '_ {
    SEAT_NODES[seat]
        .iter()
        .copied()
        .filter(|&n| e.layout.decides(n))
}

/// A seat's result, bb a hand, had it played `to` on the evaluation's deals.
fn seat_value(e: &Evaluation, s: &Summary, seat: usize, from: &Kernel, to: &Kernel) -> f64 {
    s.ev[seat]
        + seat_nodes(e, seat)
            .map(|n| node_change(e, n, from, to))
            .sum::<f64>()
}

/// The best response against our table at one node; gains times `scale`
/// (bb a hand into the row's bb/100).
fn spot_change(
    e: &Evaluation,
    node: usize,
    id: &str,
    (eq, eq_k): (&Profile, &Kernel),
    (br, br_k): (&Profile, &Kernel),
    scale: f64,
) -> SpotChange {
    let t = &e.total;
    let deals = t.deals as f64;
    let mut added = Vec::new();
    let mut dropped = Vec::new();
    for c in 0..CLASSES {
        let (q, b) = (eq.freq[c][node], br.freq[c][node]);
        let flip = if b >= 0.5 && q < 0.5 {
            &mut added
        } else if b < 0.5 && q >= 0.5 {
            &mut dropped
        } else {
            continue;
        };
        let (vj, vf, reach) = (t.vj[c][node], t.vf[c][node], t.reach[c][node]);
        let d = f64::from(br_k[c][node]) - f64::from(eq_k[c][node]);
        flip.push(Flip {
            class: class_name(c),
            table: q,
            best: b,
            j_minus_f: (reach > 0.0).then(|| (vj - vf) / reach),
            gain_bb100: scale * d * (vj - vf) / deals,
        });
    }
    for list in [&mut added, &mut dropped] {
        list.sort_by(|a, b| b.gain_bb100.total_cmp(&a.gain_bb100));
    }
    SpotChange {
        id: id.to_owned(),
        actor: SEATS[NODE_ACTOR[node]],
        reach: e.node_reach(node),
        gain_bb100: scale * node_change(e, node, eq_k, br_k),
        added,
        dropped,
    }
}

fn mean(xs: impl Iterator<Item = f64>) -> f64 {
    let (sum, n) = xs.fold((0.0, 0_u32), |(s, n), x| (s + x, n + 1));
    if n == 0 { 0.0 } else { sum / f64::from(n) }
}

/// Our best response to `pool` (a profile of the table's size) and to each
/// of `types` in one seat, in `game` (the table set's own game).
/// `progress(done, total)` hears every run ([`steps`] of them).
pub fn adjust(
    game: &Game,
    table: &EqTable,
    pool: &Profile,
    types: &[PlayerType],
    opts: &AdjustOptions,
    threads: &ThreadPool,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<Adjustment, String> {
    adjust_until(game, table, pool, types, opts, threads, progress, &|| false)
}

/// [`adjust`], asking `stop` between runs and between the waves of deals
/// inside one (a fraction of a second apart): once it says so, the
/// adjustment ends with [`CANCELLED`] and nothing of it is kept.
pub fn adjust_until(
    game: &Game,
    table: &EqTable,
    pool: &Profile,
    types: &[PlayerType],
    opts: &AdjustOptions,
    threads: &ThreadPool,
    progress: &mut dyn FnMut(usize, usize),
    stop: &dyn Fn() -> bool,
) -> Result<Adjustment, String> {
    let layout = game.layout;
    if layout != table.layout {
        return Err(format!(
            "the game is {}-max, the table {} {}-max",
            layout.players, table.id, table.layout.players
        ));
    }
    let seats = layout.seats;
    let mut runner = Runner {
        game,
        threads,
        opts: *opts,
        done: 0,
        total: steps(seats.len(), types.len()),
        progress,
        stop,
    };
    let eq = &table.profile;
    let eq_k = eq.kernel();
    let per_seat = 100.0 / seats.len() as f64;

    // The pool: best responses picked, then everything measured on fresh deals.
    let pick = runner.run(pool, true, opts.pool_pick_deals)?;
    let pool_node_evs = node_evs(&pick);
    let mut brs: Vec<Option<(Profile, Box<Kernel>)>> = vec![None; PLAYERS];
    for &seat in seats {
        let br = pick.best_response(seat);
        let k = br.kernel();
        brs[seat] = Some((br, k));
    }
    drop(pick);
    let measured = runner.run(pool, false, opts.deals)?;
    let summary = measured.summary(game);
    let from = measured.profile.kernel();
    let mut pool_table = [0.0; PLAYERS];
    let mut pool_seats = Vec::new();
    for &seat in seats {
        let Some((_, br_k)) = &brs[seat] else {
            continue;
        };
        pool_table[seat] = seat_value(&measured, &summary, seat, &from, &eq_k);
        let best = seat_value(&measured, &summary, seat, &from, br_k);
        pool_seats.push(SeatResult {
            seat: SEATS[seat],
            table_bb100: 100.0 * pool_table[seat],
            best_bb100: 100.0 * best,
            gain_bb100: 100.0 * (best - pool_table[seat]),
        });
    }
    let pool_spots = layout
        .nodes
        .iter()
        .filter_map(|&(id, n)| {
            let (br, br_k) = brs[NODE_ACTOR[n]].as_ref()?;
            Some(spot_change(
                &measured,
                n,
                id,
                (eq, &eq_k),
                (br, br_k),
                per_seat,
            ))
        })
        .collect();
    drop(measured);
    let table_bb100 = mean(pool_seats.iter().map(|s| s.table_bb100));
    let best_bb100 = mean(pool_seats.iter().map(|s| s.best_bb100));
    let pool_adjust = PoolAdjust {
        table_bb100,
        best_bb100,
        gain_bb100: best_bb100 - table_bb100,
        seats: pool_seats,
        spots: pool_spots,
        node_evs: pool_node_evs,
    };

    // Everyone on our table: the cross-check with the table set's summary.
    let equilibrium = runner.run(eq, false, opts.deals)?;
    let eq_summary = equilibrium.summary(game);
    drop(equilibrium);
    let equilibrium_bb100 = 100.0 * mean(seats.iter().map(|&s| eq_summary.ev[s]));

    // One type in one seat.
    let (others, no_fish): (&Profile, [f64; PLAYERS]) = match opts.others {
        Others::Pool => (pool, pool_table),
        Others::Equilibrium => (eq, eq_summary.ev),
    };
    let mut type_rows = Vec::new();
    for t in types {
        let weak = weaken(table, t.f_jam, t.f_call);
        let mut fish_seats = Vec::new();
        for &fish in seats {
            let field = compose(others, &weak, &[fish]);
            let pick = runner.run(&field, true, opts.deals)?;
            let heroes_br: Vec<(usize, Profile, Box<Kernel>)> = seats
                .iter()
                .filter(|&&h| h != fish)
                .map(|&h| {
                    let br = pick.best_response(h);
                    let k = br.kernel();
                    (h, br, k)
                })
                .collect();
            drop(pick);
            let measured = runner.run(&field, false, opts.deals)?;
            let summary = measured.summary(game);
            let from = measured.profile.kernel();
            let heroes: Vec<HeroSeat> = heroes_br
                .iter()
                .map(|(h, br, br_k)| {
                    let table_v = seat_value(&measured, &summary, *h, &from, &eq_k);
                    let best_v = seat_value(&measured, &summary, *h, &from, br_k);
                    let spots = layout
                        .nodes
                        .iter()
                        .filter(|&&(_, n)| NODE_ACTOR[n] == *h)
                        .map(|&(id, n)| {
                            spot_change(&measured, n, id, (eq, &eq_k), (br, br_k), 100.0)
                        })
                        .collect();
                    HeroSeat {
                        seat: SEATS[*h],
                        no_fish_bb100: 100.0 * no_fish[*h],
                        table_bb100: 100.0 * table_v,
                        best_bb100: 100.0 * best_v,
                        gain_bb100: 100.0 * (best_v - table_v),
                        spots,
                    }
                })
                .collect();
            let no_fish_bb100 = mean(heroes.iter().map(|h| h.no_fish_bb100));
            let table_bb100 = mean(heroes.iter().map(|h| h.table_bb100));
            let best_bb100 = mean(heroes.iter().map(|h| h.best_bb100));
            fish_seats.push(FishSeat {
                seat: SEATS[fish],
                no_fish_bb100,
                table_bb100,
                best_bb100,
                gain_bb100: best_bb100 - table_bb100,
                fish_adds_bb100: table_bb100 - no_fish_bb100,
                fish_bb100: 100.0 * summary.ev[fish],
                heroes,
            });
        }
        // The rotation: every (fish seat, hero seat) pair once.
        let pairs = || fish_seats.iter().flat_map(|f| f.heroes.iter());
        let table_bb100 = mean(pairs().map(|h| h.table_bb100));
        let best_bb100 = mean(pairs().map(|h| h.best_bb100));
        type_rows.push(TypeAdjust {
            id: t.id,
            f_jam: t.f_jam,
            f_call: t.f_call,
            no_fish_bb100: mean(pairs().map(|h| h.no_fish_bb100)),
            table_bb100,
            best_bb100,
            gain_bb100: best_bb100 - table_bb100,
            fish_bb100: mean(fish_seats.iter().map(|f| f.fish_bb100)),
            fish_seats,
        });
    }
    Ok(Adjustment {
        players: layout.players as u32,
        deals: opts.deals,
        pool_pick_deals: opts.pool_pick_deals,
        others: opts.others,
        equilibrium_bb100,
        table_summary_bb100: table.summary_bb100(),
        pool: pool_adjust,
        types: type_rows,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evaluate::evaluate;
    use crate::pool::fish_types;

    fn threads() -> ThreadPool {
        crate::solver::pool(2).unwrap_or_else(|e| panic!("{e}"))
    }

    fn committed(name: &str) -> EqTable {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("out")
            .join(name);
        let text = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{e}"));
        EqTable::from_json(&text).unwrap_or_else(|e| panic!("{e}"))
    }

    /// The identity behind every number here: a seat's result for another
    /// strategy, read off one run, is what a run of that strategy gives on
    /// the same deals.
    #[test]
    fn a_seats_other_strategy_reads_off_one_run() {
        let table = committed("aof-4max-8bb-gg-high-lb.json");
        let game = Game::new(table.game.clone()).unwrap_or_else(|e| panic!("{e}"));
        let field = weaken(&table, 1.4, 0.8);
        let pool = threads();
        let opts = EvalOptions {
            chunk: 1 << 12,
            ..EvalOptions::new(1 << 16, 2, 3)
        };
        let e = evaluate(&game, &field, &opts, &pool, false);
        let s = e.summary(&game);
        let from = e.profile.kernel();
        let eq_k = table.profile.kernel();
        for seat in [0, 3] {
            let read = seat_value(&e, &s, seat, &from, &eq_k);
            let swapped = compose(&field, &table.profile, &[seat]);
            let direct = evaluate(&game, &swapped, &opts, &pool, false).summary(&game);
            assert!(
                (read - direct.ev[seat]).abs() < 1e-5,
                "{seat}: {read} vs {}",
                direct.ev[seat]
            );
        }
    }

    #[test]
    fn the_rotation_covers_every_pair_and_spots_sum_to_the_gain() {
        let table = committed("aof-3max-8bb-gg-high-lb.json");
        let game = Game::new(table.game.clone()).unwrap_or_else(|e| panic!("{e}"));
        let pool = weaken(&table, 1.1, 1.2);
        let types = fish_types();
        let mut opts = AdjustOptions::new(1 << 16, 2);
        opts.others = Others::Equilibrium;
        let mut calls = Vec::new();
        let a = adjust(
            &game,
            &table,
            &pool,
            &types[..2],
            &opts,
            &threads(),
            &mut |d, t| {
                calls.push((d, t));
            },
        )
        .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(calls.len(), steps(3, 2));
        assert_eq!(calls.last(), Some(&(steps(3, 2), steps(3, 2))));
        let spot_sum: f64 = a.pool.spots.iter().map(|s| s.gain_bb100).sum();
        assert!((spot_sum - a.pool.gain_bb100).abs() < 1e-6);
        assert_eq!(a.pool.spots.len(), 6);
        // The pool's EVs at every spot, for every class; the best response
        // jams where they say J is worth more (to their rounding).
        assert_eq!(a.pool.node_evs.len(), 6);
        for (spot, evs) in a.pool.spots.iter().zip(&a.pool.node_evs) {
            assert_eq!(
                (spot.id.as_str(), spot.actor),
                (evs.id.as_str(), evs.actor.as_str())
            );
            assert_eq!((evs.j.len(), evs.f.len()), (CLASSES, CLASSES));
            for (flips, jam) in [(&spot.added, true), (&spot.dropped, false)] {
                for flip in flips {
                    let c = crate::cards::class_index(flip.class).expect("class");
                    let (j, f) = evs.ev(c).expect("reached");
                    assert!(
                        if jam { j >= f } else { f >= j },
                        "{} {}",
                        spot.id,
                        flip.class
                    );
                }
            }
        }
        for t in &a.types {
            assert_eq!(t.fish_seats.len(), 3);
            let pairs: Vec<_> = t.fish_seats.iter().flat_map(|f| &f.heroes).collect();
            assert_eq!(pairs.len(), 6);
            for f in &t.fish_seats {
                assert!(f.heroes.iter().all(|h| h.seat != f.seat));
                for h in &f.heroes {
                    let s: f64 = h.spots.iter().map(|x| x.gain_bb100).sum();
                    assert!((s - h.gain_bb100).abs() < 1e-6);
                }
            }
            // Others on the equilibrium: without the fish the hero has the
            // equilibrium's result.
            assert!((t.no_fish_bb100 - a.equilibrium_bb100).abs() < 1e-9);
        }
    }

    #[test]
    fn a_stop_ends_the_adjustment_between_runs_and_inside_one() {
        let table = committed("aof-3max-8bb-gg-high-lb.json");
        let game = Game::new(table.game.clone()).unwrap_or_else(|e| panic!("{e}"));
        let pool = weaken(&table, 1.1, 1.2);
        let types = fish_types();
        let opts = AdjustOptions::new(1 << 16, 2);
        let workers = threads();
        // Between runs: stopped once two runs have ended.
        let done = std::cell::Cell::new(0_usize);
        let stopped = adjust_until(
            &game,
            &table,
            &pool,
            &types[..1],
            &opts,
            &workers,
            &mut |d, _| done.set(d),
            &|| done.get() >= 2,
        );
        assert_eq!(stopped.err().as_deref(), Some(CANCELLED));
        assert_eq!(done.get(), 2);
        // Inside a run: the first wave asks, and nothing is heard.
        let mut heard = 0;
        let waves = std::cell::Cell::new(0_usize);
        let inside = adjust_until(
            &game,
            &table,
            &pool,
            &types[..1],
            &AdjustOptions::new(1 << 24, 2),
            &workers,
            &mut |_, _| heard += 1,
            &|| {
                waves.set(waves.get() + 1);
                // The run's own check first, then the first wave's: stop
                // at the second wave.
                waves.get() > 2
            },
        );
        assert_eq!(inside.err().as_deref(), Some(CANCELLED));
        assert_eq!(heard, 0);
        assert!(waves.get() <= 5, "{}", waves.get());
    }
}
