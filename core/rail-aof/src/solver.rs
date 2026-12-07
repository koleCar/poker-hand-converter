//! Chance-sampled discounted CFR over the 14 × 169 information sets.
//!
//! One **iteration** is a batch of deals played against the current
//! strategy (regret matching on the accumulated regrets). The batch is cut
//! into fixed chunks, each with its own deterministic random stream
//! (`seed`, iteration, chunk); chunks run in parallel and their sums are
//! merged in chunk order, so a solve depends on the seed and the batch
//! layout, never on the thread count. Each deal adds, for every seat and
//! each of its nodes, `reach * (v(J) - v(F))` (see [`crate::sim::cfr_deal`]);
//! with two actions and the strategy fixed over the batch, that one number
//! per (class, node) gives both actions' regrets. Regrets are discounted
//! DCFR-style (positive by `t^α / (t^α + 1)`, negative by `t^β / (t^β +
//! 1)`), and the average strategy weights iteration `t` by `t^γ` (a seat's
//! own reach of its node is always 1).
//!
//! Every `check_every` deals the average strategy is evaluated on fresh
//! deals ([`crate::evaluate`]); the solve stops when the total gain is below
//! the target, or at the deal or time budget.

use std::time::Instant;

use rayon::prelude::*;

use crate::cards::{CLASSES, Dealer, Rng, stream_seed};
use crate::eval7::EVALUATOR;
use crate::evaluate::{EvalOptions, Gains, evaluate};
use crate::game::{Game, Table4};
use crate::profile::{Locks, Profile};
use crate::sim::{ClassNode, DealState, Hit, Kernel, cfr_deal, class_node, payoffs};
use crate::tree::NODES;

/// Solver settings.
#[derive(Debug, Clone)]
pub struct SolveOptions {
    /// CFR deal budget.
    pub deals: u64,
    /// Deals per iteration.
    pub batch: u64,
    /// Deals per parallel task.
    pub chunk: u64,
    pub threads: usize,
    pub seed: u64,
    /// Stop when the total best-response gain (plug-in) is at most this.
    pub target: Option<f64>,
    /// CFR deals between exploitability checks (0: none).
    pub check_every: u64,
    /// Deals per check.
    pub check_deals: u64,
    pub max_seconds: Option<f64>,
    pub alpha: f64,
    pub beta: f64,
    pub gamma: f64,
    pub locks: Option<Locks>,
    /// Progress lines on stderr.
    pub log: bool,
}

impl Default for SolveOptions {
    fn default() -> Self {
        Self {
            deals: 4_000_000_000,
            batch: 1 << 21,
            chunk: 1 << 15,
            threads: 8,
            seed: 1,
            target: Some(0.002),
            check_every: 500_000_000,
            check_deals: 400_000_000,
            max_seconds: None,
            alpha: 1.5,
            beta: 0.0,
            gamma: 2.0,
            locks: None,
            log: false,
        }
    }
}

/// One exploitability check during a solve.
#[derive(Debug, Clone, Copy)]
pub struct Checkpoint {
    pub iteration: u64,
    pub deals: u64,
    pub seconds: f64,
    pub gains: Gains,
}

/// What a solve produced.
#[derive(Debug, Clone)]
pub struct SolveOutcome {
    /// The average strategy.
    pub profile: Profile,
    pub iterations: u64,
    pub deals: u64,
    pub seconds: f64,
    pub history: Vec<Checkpoint>,
    pub stopped_by: &'static str,
}

fn cfr_chunk(game: &Game, sigma: &Kernel, seed: u64, deals: u64) -> Box<ClassNode> {
    let ev = &*EVALUATOR;
    let mut rng = Rng::new(seed);
    let mut dealer = Dealer::new();
    let mut deal = DealState::default();
    let mut adv = class_node();
    let mut local: Table4 = [[0.0; 4]; 16];
    let mut hits: Vec<Hit> = Vec::new();
    for _ in 0..deals {
        deal.sample(ev, &mut dealer, &mut rng);
        let u = payoffs(game, &deal, &mut local, &mut hits);
        cfr_deal(u, deal.classes, sigma, &mut adv);
    }
    adv
}

/// The solver's state between iterations.
#[derive(Debug, Clone)]
pub struct Solver {
    pub regret_j: Vec<[f64; NODES]>,
    pub regret_f: Vec<[f64; NODES]>,
    pub avg: Vec<[f64; NODES]>,
    pub weight: f64,
    pub iteration: u64,
    pub locks: Locks,
}

impl Solver {
    pub fn new(locks: Option<Locks>) -> Self {
        Self {
            regret_j: vec![[0.0; NODES]; CLASSES],
            regret_f: vec![[0.0; NODES]; CLASSES],
            avg: vec![[0.0; NODES]; CLASSES],
            weight: 0.0,
            iteration: 0,
            locks: locks.unwrap_or_else(Locks::none),
        }
    }

    /// Regret matching: the current strategy.
    pub fn current(&self) -> Profile {
        let mut p = Profile::uniform(0.5);
        for c in 0..CLASSES {
            for n in 0..NODES {
                p.freq[c][n] = if self.locks.locked[c][n] {
                    self.locks.value.freq[c][n]
                } else {
                    let (j, f) = (self.regret_j[c][n].max(0.0), self.regret_f[c][n].max(0.0));
                    if j + f > 0.0 { j / (j + f) } else { 0.5 }
                };
            }
        }
        p
    }

    /// The average strategy (the current one before any iteration).
    pub fn average(&self) -> Profile {
        if self.weight == 0.0 {
            return self.current();
        }
        let mut p = Profile::uniform(0.5);
        for c in 0..CLASSES {
            for n in 0..NODES {
                p.freq[c][n] = if self.locks.locked[c][n] {
                    self.locks.value.freq[c][n]
                } else {
                    self.avg[c][n] / self.weight
                };
            }
        }
        p
    }

    /// One iteration: `batch` deals against the current strategy.
    pub fn iterate(&mut self, game: &Game, opts: &SolveOptions, pool: &rayon::ThreadPool) {
        let t = self.iteration + 1;
        let sigma_profile = self.current();
        let sigma = sigma_profile.kernel();
        let chunk = opts.chunk.max(1);
        let chunks = opts.batch.div_ceil(chunk);
        let results: Vec<Box<ClassNode>> = pool.install(|| {
            (0..chunks)
                .into_par_iter()
                .map(|k| cfr_chunk(game, &sigma, stream_seed(opts.seed, t, k), chunk))
                .collect()
        });
        let mut adv = class_node();
        for r in &results {
            for (a, b) in adv.iter_mut().zip(r.iter()) {
                for (x, y) in a.iter_mut().zip(b) {
                    *x += y;
                }
            }
        }
        let scale = 1.0 / (chunks * chunk) as f64;
        let tf = t as f64;
        let pos = tf.powf(opts.alpha) / (tf.powf(opts.alpha) + 1.0);
        let neg = tf.powf(opts.beta) / (tf.powf(opts.beta) + 1.0);
        let w = tf.powf(opts.gamma);
        for c in 0..CLASSES {
            for n in 0..NODES {
                let p = f64::from(sigma[c][n]);
                if !self.locks.locked[c][n] {
                    let d = adv[c][n] * scale;
                    let rj = self.regret_j[c][n] + (1.0 - p) * d;
                    let rf = self.regret_f[c][n] - p * d;
                    self.regret_j[c][n] = rj * if rj > 0.0 { pos } else { neg };
                    self.regret_f[c][n] = rf * if rf > 0.0 { pos } else { neg };
                }
                self.avg[c][n] += w * p;
            }
        }
        self.weight += w;
        self.iteration = t;
    }
}

/// Solves the game.
pub fn solve(game: &Game, opts: &SolveOptions, pool: &rayon::ThreadPool) -> SolveOutcome {
    let start = Instant::now();
    let mut locks = opts.locks.clone().unwrap_or_else(Locks::none);
    locks.restrict(&game.layout);
    let mut solver = Solver::new(Some(locks));
    let mut deals = 0_u64;
    let mut next_check = opts.check_every;
    let mut history = Vec::new();
    let per_iteration = opts.batch.div_ceil(opts.chunk.max(1)) * opts.chunk.max(1);
    let stopped_by = loop {
        solver.iterate(game, opts, pool);
        deals += per_iteration;
        let seconds = start.elapsed().as_secs_f64();
        let budget_done = deals >= opts.deals;
        let time_done = opts.max_seconds.is_some_and(|m| seconds >= m);
        if opts.check_every > 0 && (deals >= next_check || budget_done || time_done) {
            next_check = deals + opts.check_every;
            let profile = solver.average();
            let eval_opts = EvalOptions::new(
                opts.check_deals,
                opts.threads,
                stream_seed(opts.seed, 0xc4ec_0000, solver.iteration),
            );
            let gains = evaluate(game, &profile, &eval_opts, pool, false).gains();
            let cp = Checkpoint {
                iteration: solver.iteration,
                deals,
                seconds: start.elapsed().as_secs_f64(),
                gains,
            };
            if opts.log {
                eprintln!(
                    "iter {:>6}  deals {:>12}  {:>7.1}s  gain plug-in {:.5} (CO {:.5} BTN {:.5} SB {:.5} BB {:.5})  cross-fit {:.5}",
                    cp.iteration,
                    cp.deals,
                    cp.seconds,
                    gains.total_plug_in(),
                    gains.plug_in[0],
                    gains.plug_in[1],
                    gains.plug_in[2],
                    gains.plug_in[3],
                    gains.total_cross_fit()
                );
            }
            history.push(cp);
            if opts.target.is_some_and(|t| gains.total_plug_in() <= t) {
                break "target";
            }
        }
        if budget_done {
            break "deals";
        }
        if time_done {
            break "time";
        }
    };
    SolveOutcome {
        profile: solver.average(),
        iterations: solver.iteration,
        deals,
        seconds: start.elapsed().as_secs_f64(),
        history,
        stopped_by,
    }
}

/// A thread pool of `threads` workers.
#[cfg(not(target_arch = "wasm32"))]
pub fn pool(threads: usize) -> Result<rayon::ThreadPool, String> {
    rayon::ThreadPoolBuilder::new()
        .num_threads(threads.max(1))
        .build()
        .map_err(|e| format!("thread pool: {e}"))
}

/// In WebAssembly (the web's worker, docs/AOF-SYNC.md S4) no thread can be
/// spawned: the pool is the calling thread alone, so `install` and the
/// parallel iterators run on it, in the same chunks and order. The answers
/// do not depend on the threads (each chunk's deals are their own stream).
#[cfg(target_arch = "wasm32")]
pub fn pool(_threads: usize) -> Result<rayon::ThreadPool, String> {
    rayon::ThreadPoolBuilder::new()
        .num_threads(1)
        .use_current_thread()
        .build()
        .map_err(|e| format!("thread pool: {e}"))
}

/// `aof bench`: evaluator and solver speed on this machine.
pub fn bench(threads: usize) -> serde_json::Value {
    use crate::config::GameConfig;
    use crate::eval7::{CARD_KEY, CARD_MASK, KEY_INIT, core_value};
    let ev = &*EVALUATOR;
    let mut rng = Rng::new(11);
    let mut dealer = Dealer::new();
    let mut cards = [0_u8; 13];
    let hands: Vec<[u8; 7]> = (0..1_000_000)
        .map(|_| {
            dealer.deal(&mut rng, &mut cards);
            [
                cards[0], cards[1], cards[8], cards[9], cards[10], cards[11], cards[12],
            ]
        })
        .collect();
    let reps = 5;
    let t = Instant::now();
    let mut sink = 0_u64;
    for _ in 0..reps {
        for h in &hands {
            sink = sink.wrapping_add(u64::from(core_value(h)));
        }
    }
    let core_ns = t.elapsed().as_secs_f64() * 1e9 / (reps * hands.len()) as f64;
    let t = Instant::now();
    for _ in 0..reps {
        for h in &hands {
            let mut key = KEY_INIT;
            let mut mask = 0;
            for &c in h {
                key += CARD_KEY[usize::from(c)];
                mask |= CARD_MASK[usize::from(c)];
            }
            sink = sink.wrapping_add(u64::from(ev.eval(key, mask)));
        }
    }
    let fast_ns = t.elapsed().as_secs_f64() * 1e9 / (reps * hands.len()) as f64;

    let game = Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"));
    let sigma = Profile::uniform(0.3).kernel();
    let n1 = 4_000_000_u64;
    let t = Instant::now();
    let adv = cfr_chunk(&game, &sigma, 5, n1);
    let one_ns = t.elapsed().as_secs_f64() * 1e9 / n1 as f64;
    sink = sink.wrapping_add(adv[0][0].to_bits());

    let pool = pool(threads).unwrap_or_else(|e| panic!("{e}"));
    let opts = SolveOptions {
        batch: 1 << 26,
        threads,
        ..SolveOptions::default()
    };
    let mut solver = Solver::new(None);
    let t = Instant::now();
    solver.iterate(&game, &opts, &pool);
    let cfr_rate = (1_u64 << 26) as f64 / t.elapsed().as_secs_f64();
    let t = Instant::now();
    let e = evaluate(
        &game,
        &Profile::uniform(0.3),
        &EvalOptions::new(1 << 25, threads, 3),
        &pool,
        false,
    );
    let eval_rate = e.deals() as f64 / t.elapsed().as_secs_f64();
    serde_json::json!({
        "command": "bench",
        "threads": threads,
        "coreEvaluatorNsPerHand": (core_ns * 100.0).round() / 100.0,
        "fastEvaluatorNsPerHand": (fast_ns * 100.0).round() / 100.0,
        "cfrNsPerDealOneThread": (one_ns * 10.0).round() / 10.0,
        "cfrDealsPerSecond": cfr_rate.round(),
        "evalDealsPerSecond": eval_rate.round(),
        "sink": sink % 10,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::GameConfig;

    #[test]
    fn results_do_not_depend_on_the_thread_count() {
        let game = Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"));
        let opts = SolveOptions {
            deals: 3 << 13,
            batch: 1 << 13,
            chunk: 1 << 11,
            check_every: 0,
            target: None,
            ..SolveOptions::default()
        };
        let a = solve(&game, &opts, &pool(1).unwrap_or_else(|e| panic!("{e}")));
        let b = solve(&game, &opts, &pool(3).unwrap_or_else(|e| panic!("{e}")));
        assert_eq!(a.iterations, 3);
        assert_eq!(a.profile, b.profile);
    }

    #[test]
    fn locked_nodes_stay_put() {
        let game = Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"));
        let opts = SolveOptions {
            deals: 2 << 13,
            batch: 1 << 13,
            chunk: 1 << 12,
            check_every: 0,
            target: None,
            locks: Some(Locks::seats(&[0, 1], 0.0)),
            ..SolveOptions::default()
        };
        let out = solve(&game, &opts, &pool(2).unwrap_or_else(|e| panic!("{e}")));
        for c in 0..CLASSES {
            for n in 0..3 {
                assert_eq!(out.profile.freq[c][n], 0.0);
            }
        }
        // The small blind jams aces first in.
        assert!(out.profile.freq[0][3] > 0.5);
    }
}
