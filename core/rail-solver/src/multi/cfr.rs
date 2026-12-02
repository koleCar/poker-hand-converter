//! Discounted CFR for two or three players (docs/MULTIWAY.md §3.2), with
//! NashConv as the accuracy (§3.4).
//!
//! Vectorised over private hands as the heads-up engine is: a traversal for
//! player p carries every player's reach down the public tree. With three
//! players the two opponents' joint reach is the product of their reaches
//! (each strategy depends on its own hand only), so two vectors are enough.
//! Card conflicts between the hands are settled at the terminals.
//!
//! **M1 is the reference.** Terminals are summed by brute force over the
//! opponents' hands (O(n_q · n_r) per hand), one thread, `f64` storage. The
//! fast terminals, the parallel turns and `f32`/16-bit storage (M2) are
//! checked against it.

use crate::cfr::DcfrParams;
use crate::tree::rake_of;

use super::game::{MAX_PLAYERS, MultiGame, Node};

/// The accuracy of a profile: what a best response gains, per player and in
/// total, in chips and in % of the root pot. Zero at an equilibrium.
#[derive(Debug, Clone, PartialEq)]
pub struct NashConv {
    /// Each player's value under the profile.
    pub values: Vec<f64>,
    /// What each player's best response would gain over that.
    pub gains: Vec<f64>,
    pub total: f64,
    pub percent_pot: f64,
}

/// The solver's state: regrets and strategy sums per action node, laid out
/// `[action][hand]` at each node's offset.
#[derive(Debug, Clone)]
pub struct MultiSolver<'g> {
    game: &'g MultiGame,
    offset: Vec<usize>,
    regret: Vec<f64>,
    strategy_sum: Vec<f64>,
    params: DcfrParams,
    /// Iterations run (each updates every player once).
    pub iterations: u32,
    /// The total weight of compatible deals at the root (values divide by it).
    norm: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Average,
    BestResponse,
}

impl<'g> MultiSolver<'g> {
    #[must_use]
    pub fn new(game: &'g MultiGame, params: DcfrParams) -> Self {
        let mut offset = vec![usize::MAX; game.nodes.len()];
        let mut size = 0;
        for (i, node) in game.nodes.iter().enumerate() {
            if let Node::Action {
                player, children, ..
            } = node
            {
                offset[i] = size;
                size += children.len() * game.hands[usize::from(*player)].len();
            }
        }
        let mut solver = Self {
            game,
            offset,
            regret: vec![0.0; size],
            strategy_sum: vec![0.0; size],
            params,
            iterations: 0,
            norm: 0.0,
        };
        solver.norm = solver.root_norm();
        solver
    }

    /// Strategy entries (regrets), for sizing.
    #[must_use]
    pub fn entries(&self) -> usize {
        self.regret.len()
    }

    /// Runs `count` iterations.
    pub fn iterate(&mut self, count: u32) {
        let reach0: Vec<Vec<f64>> = self.game.hands.iter().map(|h| h.weights.clone()).collect();
        for _ in 0..count {
            let t = self.iterations + 1;
            for p in 0..self.game.players {
                if t > 1 {
                    self.discount(p, t - 1);
                }
                let mut reach = reach0.clone();
                self.cfr(self.game.root, p, &mut reach);
            }
            self.iterations = t;
        }
    }

    /// DCFR's discounts after iteration `t`, for player `p`'s nodes.
    fn discount(&mut self, p: usize, t: u32) {
        let t = f64::from(t);
        let ta = t.powf(self.params.alpha);
        let tb = t.powf(self.params.beta);
        let pos = ta / (ta + 1.0);
        let neg = tb / (tb + 1.0);
        let strat = (t / (t + 1.0)).powf(self.params.gamma);
        for (i, node) in self.game.nodes.iter().enumerate() {
            if let Node::Action {
                player, children, ..
            } = node
            {
                if usize::from(*player) != p {
                    continue;
                }
                let len = children.len() * self.game.hands[p].len();
                let at = self.offset[i];
                for r in &mut self.regret[at..at + len] {
                    *r *= if *r > 0.0 { pos } else { neg };
                }
                for s in &mut self.strategy_sum[at..at + len] {
                    *s *= strat;
                }
            }
        }
    }

    /// Regret matching at `node` into `out` (`[action][hand]`).
    fn current(&self, node: usize, actions: usize, n: usize, out: &mut [f64]) {
        let at = self.offset[node];
        for h in 0..n {
            let mut sum = 0.0;
            for a in 0..actions {
                sum += self.regret[at + a * n + h].max(0.0);
            }
            for a in 0..actions {
                out[a * n + h] = if sum > 0.0 {
                    self.regret[at + a * n + h].max(0.0) / sum
                } else {
                    1.0 / actions as f64
                };
            }
        }
    }

    /// The average strategy at an action node, `[action][hand]`.
    #[must_use]
    pub fn average(&self, node: usize) -> Vec<f64> {
        let Node::Action {
            player, children, ..
        } = &self.game.nodes[node]
        else {
            return Vec::new();
        };
        let n = self.game.hands[usize::from(*player)].len();
        let k = children.len();
        let at = self.offset[node];
        let mut out = vec![0.0; k * n];
        for h in 0..n {
            let sum: f64 = (0..k).map(|a| self.strategy_sum[at + a * n + h]).sum();
            for a in 0..k {
                out[a * n + h] = if sum > 0.0 {
                    self.strategy_sum[at + a * n + h] / sum
                } else {
                    1.0 / k as f64
                };
            }
        }
        out
    }

    fn cfr(&mut self, node: usize, p: usize, reach: &mut [Vec<f64>]) -> Vec<f64> {
        let game = self.game;
        let n = game.hands[p].len();
        if !self.opponents_reach(p, reach) {
            return vec![0.0; n];
        }
        match &game.nodes[node] {
            Node::Terminal {
                live,
                contrib,
                board,
            } => self.terminal(*live, contrib, *board, p, reach),
            Node::Chance {
                children, weight, ..
            } => {
                let mut out = vec![0.0; n];
                for &c in children {
                    let v = self.cfr(c, p, reach);
                    for (o, x) in out.iter_mut().zip(v) {
                        *o += weight * x;
                    }
                }
                out
            }
            Node::Action {
                player, children, ..
            } => {
                let a = usize::from(*player);
                let k = children.len();
                let m = game.hands[a].len();
                let mut sigma = vec![0.0; k * m];
                self.current(node, k, m, &mut sigma);
                if a == p {
                    let saved = reach[p].clone();
                    let mut values = Vec::with_capacity(k);
                    for (i, &c) in children.iter().enumerate() {
                        for h in 0..n {
                            reach[p][h] = saved[h] * sigma[i * n + h];
                        }
                        values.push(self.cfr(c, p, reach));
                    }
                    reach[p].copy_from_slice(&saved);
                    let mut out = vec![0.0; n];
                    for (i, v) in values.iter().enumerate() {
                        for h in 0..n {
                            out[h] += sigma[i * n + h] * v[h];
                        }
                    }
                    let at = self.offset[node];
                    for (i, v) in values.iter().enumerate() {
                        for h in 0..n {
                            self.regret[at + i * n + h] += v[h] - out[h];
                            self.strategy_sum[at + i * n + h] += saved[h] * sigma[i * n + h];
                        }
                    }
                    out
                } else {
                    let saved = reach[a].clone();
                    let mut out = vec![0.0; n];
                    for (i, &c) in children.iter().enumerate() {
                        for h in 0..m {
                            reach[a][h] = saved[h] * sigma[i * m + h];
                        }
                        let v = self.cfr(c, p, reach);
                        for (o, x) in out.iter_mut().zip(v) {
                            *o += x;
                        }
                    }
                    reach[a].copy_from_slice(&saved);
                    out
                }
            }
        }
    }

    fn opponents_reach(&self, p: usize, reach: &[Vec<f64>]) -> bool {
        (0..self.game.players)
            .filter(|&q| q != p)
            .all(|q| reach[q].iter().any(|&x| x > 0.0))
    }

    /// Counterfactual values of `p`'s hands at a terminal, by brute force
    /// over the opponents' hands.
    fn terminal(
        &self,
        live: u8,
        contrib: &[f64; MAX_PLAYERS],
        board: u32,
        p: usize,
        reach: &[Vec<f64>],
    ) -> Vec<f64> {
        let g = self.game;
        let players = g.players;
        let pot = g.dead + contrib[..players].iter().sum::<f64>();
        let net = pot - rake_of(pot, g.rake.as_ref());
        let strength = &g.strength[board as usize];
        let showdown = live.count_ones() > 1;
        let opps: Vec<usize> = (0..players).filter(|&q| q != p).collect();
        let mut out = vec![0.0; g.hands[p].len()];
        let mut hand = [0_usize; MAX_PLAYERS];
        for (i, o) in out.iter_mut().enumerate() {
            if !g.possible(board, p, i) {
                continue;
            }
            hand[p] = i;
            let mi = g.hands[p].masks[i];
            let q = opps[0];
            let mut sum = 0.0;
            for j in 0..g.hands[q].len() {
                let rj = reach[q][j];
                let mj = g.hands[q].masks[j];
                if rj <= 0.0 || mi & mj != 0 || !g.possible(board, q, j) {
                    continue;
                }
                hand[q] = j;
                if opps.len() == 1 {
                    sum += rj * utility(p, live, contrib, net, showdown, strength, &hand, players);
                    continue;
                }
                let r = opps[1];
                let mut inner = 0.0;
                for k in 0..g.hands[r].len() {
                    let rk = reach[r][k];
                    let mk = g.hands[r].masks[k];
                    if rk <= 0.0 || (mi | mj) & mk != 0 || !g.possible(board, r, k) {
                        continue;
                    }
                    hand[r] = k;
                    inner +=
                        rk * utility(p, live, contrib, net, showdown, strength, &hand, players);
                }
                sum += rj * inner;
            }
            *o = sum;
        }
        out
    }

    /// The weight of every compatible deal of the hands at the root.
    fn root_norm(&self) -> f64 {
        // Hands that hold a root board card already weigh nothing.
        let g = self.game;
        let reach: Vec<Vec<f64>> = g.hands.iter().map(|h| h.weights.clone()).collect();
        let p = 0;
        let mut total = 0.0;
        let opps: Vec<usize> = (1..g.players).collect();
        for i in 0..g.hands[p].len() {
            let wi = reach[p][i];
            if wi <= 0.0 {
                continue;
            }
            let mi = g.hands[p].masks[i];
            for j in 0..g.hands[opps[0]].len() {
                let mj = g.hands[opps[0]].masks[j];
                let wj = reach[opps[0]][j];
                if wj <= 0.0 || mi & mj != 0 {
                    continue;
                }
                if opps.len() == 1 {
                    total += wi * wj;
                    continue;
                }
                for k in 0..g.hands[opps[1]].len() {
                    let mk = g.hands[opps[1]].masks[k];
                    let wk = reach[opps[1]][k];
                    if wk <= 0.0 || (mi | mj) & mk != 0 {
                        continue;
                    }
                    total += wi * wj * wk;
                }
            }
        }
        total
    }

    fn eval(&self, node: usize, p: usize, reach: &mut [Vec<f64>], mode: Mode) -> Vec<f64> {
        let game = self.game;
        let n = game.hands[p].len();
        if !self.opponents_reach(p, reach) {
            return vec![0.0; n];
        }
        match &game.nodes[node] {
            Node::Terminal {
                live,
                contrib,
                board,
            } => self.terminal(*live, contrib, *board, p, reach),
            Node::Chance {
                children, weight, ..
            } => {
                let mut out = vec![0.0; n];
                for &c in children {
                    let v = self.eval(c, p, reach, mode);
                    for (o, x) in out.iter_mut().zip(v) {
                        *o += weight * x;
                    }
                }
                out
            }
            Node::Action {
                player, children, ..
            } => {
                let a = usize::from(*player);
                let m = game.hands[a].len();
                let avg = self.average(node);
                if a == p {
                    let mut out = match mode {
                        Mode::Average => vec![0.0; n],
                        Mode::BestResponse => vec![f64::NEG_INFINITY; n],
                    };
                    for (i, &c) in children.iter().enumerate() {
                        let v = self.eval(c, p, reach, mode);
                        for h in 0..n {
                            match mode {
                                Mode::Average => out[h] += avg[i * n + h] * v[h],
                                Mode::BestResponse => out[h] = out[h].max(v[h]),
                            }
                        }
                    }
                    out
                } else {
                    let saved = reach[a].clone();
                    let mut out = vec![0.0; n];
                    for (i, &c) in children.iter().enumerate() {
                        for h in 0..m {
                            reach[a][h] = saved[h] * avg[i * m + h];
                        }
                        let v = self.eval(c, p, reach, mode);
                        for (o, x) in out.iter_mut().zip(v) {
                            *o += x;
                        }
                    }
                    reach[a].copy_from_slice(&saved);
                    out
                }
            }
        }
    }

    /// Player `p`'s expected value under the average profile, or with `p`
    /// best-responding to it.
    fn value(&self, p: usize, mode: Mode) -> f64 {
        let mut reach: Vec<Vec<f64>> = self.game.hands.iter().map(|h| h.weights.clone()).collect();
        let v = self.eval(self.game.root, p, &mut reach, mode);
        let w = &self.game.hands[p].weights;
        v.iter().zip(w).map(|(x, w)| x * w).sum::<f64>() / self.norm
    }

    /// Each player's expected value under the average profile.
    #[must_use]
    pub fn values(&self) -> Vec<f64> {
        (0..self.game.players)
            .map(|p| self.value(p, Mode::Average))
            .collect()
    }

    /// NashConv of the average profile.
    #[must_use]
    pub fn nash_conv(&self) -> NashConv {
        let values = self.values();
        let gains: Vec<f64> = (0..self.game.players)
            .map(|p| (self.value(p, Mode::BestResponse) - values[p]).max(0.0))
            .collect();
        let total: f64 = gains.iter().sum();
        let percent_pot = if self.game.root_pot > 0.0 {
            total / self.game.root_pot * 100.0
        } else {
            0.0
        };
        NashConv {
            values,
            gains,
            total,
            percent_pot,
        }
    }
}

/// Player `p`'s chips back less what they put in, at a terminal, for the
/// players' `hand`s.
fn utility(
    p: usize,
    live: u8,
    contrib: &[f64; MAX_PLAYERS],
    net: f64,
    showdown: bool,
    strength: &[Vec<f64>],
    hand: &[usize; MAX_PLAYERS],
    players: usize,
) -> f64 {
    let lost = -contrib[p];
    if live & (1 << p) == 0 {
        return lost;
    }
    if !showdown {
        return net + lost;
    }
    let mut best = f64::NEG_INFINITY;
    let mut winners = 0_u32;
    for q in 0..players {
        if live & (1 << q) == 0 {
            continue;
        }
        let s = strength[q][hand[q]];
        if s > best {
            best = s;
            winners = 1;
        } else if s == best {
            winners += 1;
        }
    }
    if strength[p][hand[p]] == best {
        net / f64::from(winners) + lost
    } else {
        lost
    }
}
