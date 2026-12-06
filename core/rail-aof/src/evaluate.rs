//! Evaluating a fixed profile: conditional EVs, the summary, best responses
//! and exploitability.
//!
//! Deals are sampled exactly as in the solver. For every seat, every node it
//! acts at and the class it holds, the walk adds the **counterfactual reach**
//! (the product of the other seats' action probabilities on the way, card
//! removal included because the cards are dealt together) and the reach
//! times the seat's value after `J` and after `F`. Their ratio is the EV the
//! contract asks for: the seat's expected result for the whole hand, given
//! that it holds the class at that node and takes that action.
//!
//! A seat acts once per hand, so its best response picks the better action
//! in each (node, class) independently, and its **gain** (best response
//! minus its value) is `sum over its (node, class) of max(VJ, VF) - (p VJ +
//! (1 - p) VF)`, per deal. Estimated from the same deals that pick the max,
//! that is biased up by the noise ("plug-in"); estimated on one half of the
//! deals with the actions picked on the other half ("cross-fit") it is
//! biased down. Both are reported; the truth is in between.

use rayon::prelude::*;

use crate::cards::{CLASSES, Dealer, Rng, stream_seed};
use crate::eval7::EVALUATOR;
use crate::game::{Game, PATTERNS, Table4, attribution_index};
use crate::profile::Profile;
use crate::sim::{
    ClassNode, DealState, Hit, Kernel, add_hits, class_node, jackpot_hits, node_probs32,
    reach_fast, walk_fast,
};
use crate::tree::{Layout, NODE_ACTOR, NODES, PLAYERS, SEAT_NODES};

/// Sums over a run of deals.
#[derive(Debug, Clone)]
pub struct EvalAcc {
    pub deals: u64,
    /// Counterfactual reach, per class and node.
    pub reach: Box<ClassNode>,
    /// Reach times the actor's value after `J` / `F`.
    pub vj: Box<ClassNode>,
    pub vf: Box<ClassNode>,
    /// The same for the bonus part of the value.
    pub bj: Box<ClassNode>,
    pub bf: Box<ClassNode>,
    /// Each seat's result, and its bonus part.
    pub value: [f64; PLAYERS],
    pub value_bonus: [f64; PLAYERS],
    /// Terminal probability per outcome pattern and terminal.
    pub pt: Box<[[f64; 16]; PATTERNS]>,
    /// Per bonus and seat: `[P(paid), EV]` from card-dependent jackpots.
    pub jackpot: Vec<[[f64; 2]; PLAYERS]>,
}

impl EvalAcc {
    pub fn new(bonuses: usize) -> Self {
        Self {
            deals: 0,
            reach: class_node(),
            vj: class_node(),
            vf: class_node(),
            bj: class_node(),
            bf: class_node(),
            value: [0.0; PLAYERS],
            value_bonus: [0.0; PLAYERS],
            pt: Box::new([[0.0; 16]; PATTERNS]),
            jackpot: vec![[[0.0; 2]; PLAYERS]; bonuses],
        }
    }

    pub fn add(&mut self, other: &Self) {
        self.deals += other.deals;
        let pairs: [(&mut ClassNode, &ClassNode); 5] = [
            (&mut self.reach, &other.reach),
            (&mut self.vj, &other.vj),
            (&mut self.vf, &other.vf),
            (&mut self.bj, &other.bj),
            (&mut self.bf, &other.bf),
        ];
        for (a, b) in pairs {
            for (ra, rb) in a.iter_mut().zip(b.iter()) {
                for (x, y) in ra.iter_mut().zip(rb) {
                    *x += y;
                }
            }
        }
        for s in 0..PLAYERS {
            self.value[s] += other.value[s];
            self.value_bonus[s] += other.value_bonus[s];
        }
        for (ra, rb) in self.pt.iter_mut().zip(other.pt.iter()) {
            for (x, y) in ra.iter_mut().zip(rb) {
                *x += y;
            }
        }
        for (a, b) in self.jackpot.iter_mut().zip(&other.jackpot) {
            for s in 0..PLAYERS {
                a[s][0] += b[s][0];
                a[s][1] += b[s][1];
            }
        }
    }
}

/// How to sample.
#[derive(Debug, Clone, Copy)]
pub struct EvalOptions {
    pub deals: u64,
    pub threads: usize,
    pub seed: u64,
    /// Deals per parallel task.
    pub chunk: u64,
}

impl EvalOptions {
    pub fn new(deals: u64, threads: usize, seed: u64) -> Self {
        Self {
            deals,
            threads,
            seed,
            chunk: 1 << 16,
        }
    }
}

fn eval_chunk(game: &Game, sv: &Kernel, sr: Option<&Kernel>, seed: u64, deals: u64) -> EvalAcc {
    let ev = &*EVALUATOR;
    let mut rng = Rng::new(seed);
    let mut dealer = Dealer::new();
    let mut deal = DealState::default();
    let mut acc = EvalAcc::new(game.bonuses.len());
    let mut hits: Vec<Hit> = Vec::new();
    let with_bonus = !game.bonuses.is_empty();
    let mut u_local: Table4;
    let mut b_local: Table4;
    for _ in 0..deals {
        deal.sample(ev, &mut dealer, &mut rng);
        let code = usize::from(deal.code);
        hits.clear();
        if game.has_jackpots() {
            jackpot_hits(game, &deal, &mut hits);
        }
        let (u, b) = if hits.is_empty() {
            (&game.totals[code], &game.bonus_part[code])
        } else {
            u_local = game.totals[code];
            b_local = game.bonus_part[code];
            add_hits(&mut u_local, &hits);
            add_hits(&mut b_local, &hits);
            (&u_local, &b_local)
        };
        let pv = node_probs32(sv, deal.classes);
        let w = walk_fast(u, &pv);
        let (rv, tv) = reach_fast(&pv);
        let r = match sr {
            Some(sr) => reach_fast(&node_probs32(sr, deal.classes)).0,
            None => rv,
        };
        for n in 0..NODES {
            let actor = NODE_ACTOR[n];
            let c = usize::from(deal.classes[actor]);
            let rn = r[n];
            acc.reach[c][n] += f64::from(rn);
            acc.vj[c][n] += f64::from(rn * w.vj[n][actor]);
            acc.vf[c][n] += f64::from(rn * w.vf[n][actor]);
        }
        let wb = if with_bonus {
            let wb = walk_fast(b, &pv);
            for n in 0..NODES {
                let actor = NODE_ACTOR[n];
                let c = usize::from(deal.classes[actor]);
                acc.bj[c][n] += f64::from(r[n] * wb.vj[n][actor]);
                acc.bf[c][n] += f64::from(r[n] * wb.vf[n][actor]);
            }
            Some(wb)
        } else {
            None
        };
        if sr.is_none() {
            for s in 0..PLAYERS {
                acc.value[s] += f64::from(w.root[s]);
                if let Some(wb) = &wb {
                    acc.value_bonus[s] += f64::from(wb.root[s]);
                }
            }
            let row = &mut acc.pt[code];
            for (x, &y) in row.iter_mut().zip(&tv) {
                *x += f64::from(y);
            }
            for h in &hits {
                let mut p = 0.0;
                let mut m = h.terminals;
                while m != 0 {
                    p += f64::from(tv[m.trailing_zeros() as usize]);
                    m &= m - 1;
                }
                for s in 0..PLAYERS {
                    acc.jackpot[h.bonus][s][0] += p * h.paid[s];
                    acc.jackpot[h.bonus][s][1] += p * h.amounts[s];
                }
            }
        }
    }
    acc.deals = deals;
    acc
}

/// Runs `opts.deals` deals of the profile `sv`; with `sr`, the reach
/// weights come from `sr` instead (the trembling pass). Returns the sums of
/// the even and the odd chunks separately (the cross-fit halves).
pub fn run(
    game: &Game,
    sv: &Kernel,
    sr: Option<&Kernel>,
    opts: &EvalOptions,
    pool: &rayon::ThreadPool,
) -> [EvalAcc; 2] {
    run_until(game, sv, sr, opts, pool, &|| false)
}

/// [`run`], asking `stop` before each wave of chunks (a few million deals
/// at most): once it says so, the sums so far, short of `opts.deals` (the
/// caller drops them).
pub fn run_until(
    game: &Game,
    sv: &Kernel,
    sr: Option<&Kernel>,
    opts: &EvalOptions,
    pool: &rayon::ThreadPool,
    stop: &dyn Fn() -> bool,
) -> [EvalAcc; 2] {
    let chunk = opts.chunk.max(1);
    let chunks = opts.deals.div_ceil(chunk).max(2);
    let wave = (opts.threads.max(1) * 4) as u64;
    let mut halves = [
        EvalAcc::new(game.bonuses.len()),
        EvalAcc::new(game.bonuses.len()),
    ];
    let mut start = 0;
    while start < chunks && !stop() {
        let end = (start + wave).min(chunks);
        let results: Vec<EvalAcc> = pool.install(|| {
            (start..end)
                .into_par_iter()
                .map(|k| {
                    let n = if k + 1 == chunks {
                        opts.deals.saturating_sub(chunk * k).max(1)
                    } else {
                        chunk
                    };
                    eval_chunk(game, sv, sr, stream_seed(opts.seed, 0xe7a1, k), n)
                })
                .collect()
        });
        for (k, r) in (start..end).zip(&results) {
            halves[(k % 2) as usize].add(r);
        }
        start = end;
    }
    halves
}

/// An evaluated profile.
#[derive(Debug, Clone)]
pub struct Evaluation {
    pub profile: Profile,
    /// The table size: which seats and nodes count.
    pub layout: Layout,
    pub halves: [EvalAcc; 2],
    pub total: EvalAcc,
    /// Sums of the trembling pass, when some (node, class) was never reached.
    pub tremble: Option<EvalAcc>,
}

/// Each seat's best-response gain, two ways.
#[derive(Debug, Clone, Copy, Default)]
pub struct Gains {
    pub plug_in: [f64; PLAYERS],
    pub cross_fit: [f64; PLAYERS],
}

impl Gains {
    pub fn total_plug_in(&self) -> f64 {
        self.plug_in.iter().sum()
    }
    pub fn total_cross_fit(&self) -> f64 {
        self.cross_fit.iter().sum()
    }
}

/// The trembling pass's clamp.
pub const TREMBLE: f64 = 0.02;

/// Evaluates a profile; adds the trembling pass (a quarter of the deals)
/// when `tremble` and some node or class has no reach.
pub fn evaluate(
    game: &Game,
    profile: &Profile,
    opts: &EvalOptions,
    pool: &rayon::ThreadPool,
    tremble: bool,
) -> Evaluation {
    evaluate_until(game, profile, opts, pool, tremble, &|| false)
}

/// [`evaluate`], asking `stop` between waves of deals ([`run_until`]): once
/// it says so, an evaluation of fewer deals than asked, which the caller
/// drops.
pub fn evaluate_until(
    game: &Game,
    profile: &Profile,
    opts: &EvalOptions,
    pool: &rayon::ThreadPool,
    tremble: bool,
    stop: &dyn Fn() -> bool,
) -> Evaluation {
    let layout = game.layout;
    let mut profile = profile.clone();
    profile.restrict(&layout);
    let k = profile.kernel();
    let halves = run_until(game, &k, None, opts, pool, stop);
    let mut total = halves[0].clone();
    total.add(&halves[1]);
    let unreached = (0..CLASSES).any(|c| {
        layout
            .nodes
            .iter()
            .any(|&(_, n)| !(total.reach[c][n] > 0.0))
    });
    let tremble = if tremble && unreached && !stop() {
        let mut t = profile.trembling(TREMBLE);
        t.restrict(&layout);
        let t = t.kernel();
        let o = EvalOptions {
            deals: (opts.deals / 4).max(1 << 20),
            seed: opts.seed ^ 0x7e3b_1e00,
            ..*opts
        };
        let h = run_until(game, &k, Some(&t), &o, pool, stop);
        let mut sum = h[0].clone();
        sum.add(&h[1]);
        Some(sum)
    } else {
        None
    };
    Evaluation {
        profile,
        layout,
        halves,
        total,
        tremble,
    }
}

/// Per-hand rates of a whole evaluation (docs/AOF-DATA.md `summary`).
#[derive(Debug, Clone, Default)]
pub struct Summary {
    pub ev: [f64; PLAYERS],
    pub rake: f64,
    pub fee: f64,
    pub bonus: [f64; PLAYERS],
    pub rakeback: [f64; PLAYERS],
    pub showdown: f64,
    pub rake_contrib: [f64; PLAYERS],
    pub fee_contrib: [f64; PLAYERS],
    pub sd: [f64; PLAYERS],
    pub all_in: [f64; PLAYERS],
    pub all_in_showdown: [f64; PLAYERS],
    pub showdown_win: [f64; PLAYERS],
    /// The chip result after pot rake and fee, before fees, rakeback and
    /// bonuses (what `sd` is the spread of).
    pub chip_ev: [f64; PLAYERS],
    /// Per bonus: per seat `(P(paid), EV)`.
    pub bonuses: Vec<(String, [(f64, f64); PLAYERS])>,
    /// Terminal probabilities.
    pub terminals: [f64; 16],
}

impl Evaluation {
    pub fn deals(&self) -> u64 {
        self.total.deals
    }

    /// The conditional EVs `(J, F)` and the bonus part of `J` of a class at
    /// a node; from the trembling pass where the profile never gets there.
    pub fn node_ev(&self, node: usize, class: usize) -> (f64, f64, f64) {
        let t = &self.total;
        let r = t.reach[class][node];
        if r > 0.0 {
            return (
                t.vj[class][node] / r,
                t.vf[class][node] / r,
                t.bj[class][node] / r,
            );
        }
        if let Some(t) = &self.tremble {
            let r = t.reach[class][node];
            if r > 0.0 {
                return (
                    t.vj[class][node] / r,
                    t.vf[class][node] / r,
                    t.bj[class][node] / r,
                );
            }
        }
        (f64::NAN, f64::NAN, f64::NAN)
    }

    /// P(the hand reaches a node).
    pub fn node_reach(&self, node: usize) -> f64 {
        let n = self.total.deals as f64;
        (0..CLASSES).map(|c| self.total.reach[c][node]).sum::<f64>() / n
    }

    /// Each seat's best-response gain against the others, bb per hand.
    pub fn gains(&self) -> Gains {
        let mut g = Gains::default();
        let p = &self.profile;
        let k = p.kernel();
        let freq = |c: usize, n: usize| f64::from(k[c][n]);
        for &seat in self.layout.seats {
            let mut plug = 0.0;
            let mut cross = [0.0; 2];
            for &n in SEAT_NODES[seat].iter().filter(|&&n| self.layout.decides(n)) {
                for c in 0..CLASSES {
                    let q = freq(c, n);
                    let t = &self.total;
                    let (vj, vf) = (t.vj[c][n], t.vf[c][n]);
                    plug += vj.max(vf) - (q * vj + (1.0 - q) * vf);
                    for h in 0..2 {
                        let pick = &self.halves[1 - h];
                        let eval = &self.halves[h];
                        let (pj, pf) = (pick.vj[c][n], pick.vf[c][n]);
                        let (ej, ef) = (eval.vj[c][n], eval.vf[c][n]);
                        let br = if pj > pf {
                            ej
                        } else if pf > pj {
                            ef
                        } else {
                            q * ej + (1.0 - q) * ef
                        };
                        cross[h] += br - (q * ej + (1.0 - q) * ef);
                    }
                }
            }
            g.plug_in[seat] = plug / self.total.deals as f64;
            g.cross_fit[seat] = 0.5
                * (cross[0] / self.halves[0].deals as f64 + cross[1] / self.halves[1].deals as f64);
        }
        g
    }

    /// `seat`'s best response to the others: jam where `J` is worth more,
    /// fold where `F` is, the profile's frequency on an exact tie.
    pub fn best_response(&self, seat: usize) -> Profile {
        let mut out = self.profile.clone();
        for &n in SEAT_NODES[seat].iter().filter(|&&n| self.layout.decides(n)) {
            for c in 0..CLASSES {
                let (j, f, _) = self.node_ev(n, c);
                if j > f {
                    out.freq[c][n] = 1.0;
                } else if f > j {
                    out.freq[c][n] = 0.0;
                }
            }
        }
        out
    }

    /// The per-hand summary.
    pub fn summary(&self, game: &Game) -> Summary {
        let t = &self.total;
        let n = t.deals as f64;
        let mut s = Summary::default();
        let a = attribution_index(game.attribution);
        let mut chips = [0.0; PLAYERS];
        let mut chips_sq = [0.0; PLAYERS];
        let mut per_bonus = vec![[(0.0, 0.0); PLAYERS]; game.bonuses.len()];
        for code in 0..PATTERNS {
            for m in 0..16 {
                let p = t.pt[code][m] / n;
                if p == 0.0 {
                    continue;
                }
                let term = &game.terminals[m];
                s.terminals[m] += p;
                for seat in 0..PLAYERS {
                    let c = game.chips[code][m][seat];
                    chips[seat] += p * c;
                    chips_sq[seat] += p * c * c;
                    s.showdown_win[seat] += p * game.shares[code][m][seat];
                }
                let winners = game.winner_masks[code][m];
                for (b, bonus) in game.bonuses.iter().enumerate() {
                    if let Some((amounts, paid)) =
                        bonus.terminal_amounts(term, winners, game.present)
                    {
                        for seat in 0..PLAYERS {
                            if paid & (1 << seat) != 0 {
                                per_bonus[b][seat].0 += p;
                            }
                            per_bonus[b][seat].1 += p * amounts[seat];
                        }
                    }
                }
            }
        }
        for (b, bonus) in game.bonuses.iter().enumerate() {
            if bonus.is_card_dependent() {
                for seat in 0..PLAYERS {
                    per_bonus[b][seat] = (t.jackpot[b][seat][0] / n, t.jackpot[b][seat][1] / n);
                }
            }
        }
        for (m, &p) in s.terminals.iter().enumerate() {
            let term = &game.terminals[m];
            s.rake += p * term.rake;
            s.fee += p * term.fee;
            if term.showdown {
                s.showdown += p;
            }
            for seat in 0..PLAYERS {
                s.rakeback[seat] += p * term.rakeback[seat];
                s.rake_contrib[seat] += p * term.rake_share[a][seat];
                s.fee_contrib[seat] += p * term.fee_share[a][seat];
                if term.mask & (1 << seat) != 0 {
                    s.all_in[seat] += p;
                    if term.showdown {
                        s.all_in_showdown[seat] += p;
                    }
                }
            }
        }
        // The fixed fees (docs/AOF-DATA.md): every dealt seat pays them every
        // hand and gets rakeback on `fees.rakeBb`; they count in `evBb` (and
        // that rakeback in `rakebackBb`, the part of `evBb` from rakeback)
        // only. `rakeBb`, `rakeContribBb` and `feeContribBb` are the pot's.
        let fee_rakeback = game.rakeback_pct * game.fees.rake_bb;
        for seat in 0..PLAYERS {
            if !game.is_present(seat) {
                continue;
            }
            s.chip_ev[seat] = chips[seat];
            s.ev[seat] = t.value[seat] / n - game.fees_per_player() + fee_rakeback;
            s.bonus[seat] = t.value_bonus[seat] / n;
            s.rakeback[seat] += fee_rakeback;
            s.sd[seat] = (chips_sq[seat] - chips[seat] * chips[seat]).max(0.0).sqrt();
        }
        s.bonuses = game
            .bonuses
            .iter()
            .zip(per_bonus)
            .map(|(b, v)| (b.id.clone(), v))
            .collect();
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{GameConfig, RakeConfig};

    fn pool() -> rayon::ThreadPool {
        rayon::ThreadPoolBuilder::new()
            .num_threads(2)
            .build()
            .unwrap_or_else(|e| panic!("{e}"))
    }

    #[test]
    fn fold_evs_and_accounting() {
        let mut cfg = GameConfig::plain(8.0);
        cfg.rake = Some(RakeConfig {
            pct: 0.05,
            cap_bb: Some(1.0),
            no_flop_no_drop: true,
        });
        cfg.rakeback_pct = Some(0.25);
        let game = Game::new(cfg).unwrap_or_else(|e| panic!("{e}"));
        let profile = Profile::uniform(0.3);
        let opts = EvalOptions {
            chunk: 1 << 12,
            ..EvalOptions::new(1 << 15, 2, 9)
        };
        let e = evaluate(&game, &profile, &opts, &pool(), true);
        assert!(e.tremble.is_none());
        // Folding without blinds in the pot earns nothing afterwards (no
        // ante, "contributed" rakeback); a folded blind gets rakeback on
        // its dead blind in a raked pot, so a little more than its blind.
        for n in 0..NODES {
            for c in [0, 50, 168] {
                let (_, f, _) = e.node_ev(n, c);
                let seat = NODE_ACTOR[n];
                let posted = game.fold_result(seat);
                if seat < 2 {
                    assert!((f - posted).abs() < 1e-6, "{n} {c} {f}");
                } else {
                    // At most a quarter of a capped 1bb rake times its share.
                    assert!(f >= posted - 1e-6 && f < posted + 0.05, "{n} {c} {f}");
                }
            }
        }
        let s = e.summary(&game);
        let sum: f64 = s.ev.iter().sum();
        let rb: f64 = s.rakeback.iter().sum();
        // The walk adds f32 payoffs: conserved to their rounding.
        assert!((sum - (-s.rake + rb)).abs() < 1e-6, "{sum} {} {rb}", s.rake);
        let contrib: f64 = s.rake_contrib.iter().sum();
        assert!((contrib - s.rake).abs() < 1e-9);
        let p: f64 = s.terminals.iter().sum();
        assert!((p - 1.0).abs() < 1e-6, "{p}");
        // Everyone jams/calls 30% (0.3 as f32 in the kernel): CO is all in
        // 30% of hands.
        assert!((s.all_in[0] - 0.3).abs() < 1e-7, "{}", s.all_in[0]);
    }

    #[test]
    fn unreachable_nodes_get_trembling_evs() {
        let game = Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"));
        let mut profile = Profile::uniform(0.5);
        for c in 0..CLASSES {
            profile.freq[c][0] = 0.0; // CO never jams
        }
        let opts = EvalOptions {
            chunk: 1 << 12,
            ..EvalOptions::new(1 << 14, 2, 5)
        };
        let e = evaluate(&game, &profile, &opts, &pool(), true);
        assert!(e.tremble.is_some());
        assert_eq!(e.node_reach(2), 0.0);
        let (j, f, _) = e.node_ev(2, 0);
        assert!(j.is_finite() && f.is_finite());
        assert!(j > 2.0, "AA calling a jam: {j}");
    }
}
