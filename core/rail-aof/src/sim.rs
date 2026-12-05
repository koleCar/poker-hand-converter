//! One deal: sample the cards, look up the payoff table, walk the tree.
//!
//! The solver and the evaluator share everything up to the payoff table.
//! The CFR walk ([`cfr_deal`]) and the evaluator's walks ([`walk_fast`],
//! [`reach_fast`]) are written out node by node (they are the hot paths);
//! [`walk`] and [`reach`] are the generic ones over [`CHILD`], and a test
//! holds them all to the same numbers.

use crate::bonus::{DealCache, DealView};
use crate::cards::{CLASSES, Dealer, Rng, class_of};
use crate::eval7::{CARD_KEY, CARD_MASK, Evaluator, KEY_INIT};
use crate::game::{Game, Table4, pattern_code};
use crate::tree::{NODE_ACTOR, NODES, PLAYERS};

/// A strategy as the kernels read it: the probability of `J` per class and
/// node, a cache line per class (14 nodes, 2 unused).
pub type Kernel = [[f32; 16]; CLASSES];

/// Per class and node sums (`f64`).
pub type ClassNode = [[f64; 16]; CLASSES];

/// A zeroed [`ClassNode`] on the heap.
pub fn class_node() -> Box<ClassNode> {
    Box::new([[0.0; 16]; CLASSES])
}

/// Children of each node, `[fold, jam]`: a node index, or
/// [`TERMINAL`]` + mask`.
pub const TERMINAL: u8 = 32;
pub const CHILD: [[u8; 2]; NODES] = [
    [1, 2],
    [3, 4],
    [5, 6],
    [TERMINAL, 7],
    [8, 9],
    [10, 11],
    [12, 13],
    [TERMINAL + 4, TERMINAL + 12],
    [TERMINAL + 2, TERMINAL + 10],
    [TERMINAL + 6, TERMINAL + 14],
    [TERMINAL + 1, TERMINAL + 9],
    [TERMINAL + 5, TERMINAL + 13],
    [TERMINAL + 3, TERMINAL + 11],
    [TERMINAL + 7, TERMINAL + 15],
];

/// The cards of one deal and what the evaluator made of them.
#[derive(Debug, Clone, Default)]
pub struct DealState {
    /// Hole cards of seat `i` at `[2i]`, `[2i+1]`; the board at `[8..13]`.
    pub cards: [u8; 13],
    pub classes: [u8; 4],
    pub strengths: [u16; 4],
    pub code: u8,
}

impl DealState {
    /// Deals and evaluates.
    #[inline]
    pub fn sample(&mut self, ev: &Evaluator, dealer: &mut Dealer, rng: &mut Rng) {
        dealer.deal(rng, &mut self.cards);
        self.evaluate(ev);
    }

    /// Evaluates the cards already in [`cards`](Self::cards).
    #[inline]
    pub fn evaluate(&mut self, ev: &Evaluator) {
        let c = &self.cards;
        let mut key = KEY_INIT;
        let mut mask = 0_u64;
        for &card in &c[8..13] {
            key += CARD_KEY[usize::from(card)];
            mask |= CARD_MASK[usize::from(card)];
        }
        for seat in 0..PLAYERS {
            let (a, b) = (c[2 * seat], c[2 * seat + 1]);
            self.classes[seat] = class_of(a, b);
            self.strengths[seat] = ev.eval(
                key + CARD_KEY[usize::from(a)] + CARD_KEY[usize::from(b)],
                mask | CARD_MASK[usize::from(a)] | CARD_MASK[usize::from(b)],
            );
        }
        self.code = pattern_code(self.strengths);
    }

    pub fn view(&self) -> DealView<'_> {
        DealView {
            cards: &self.cards,
            classes: self.classes,
            strengths: self.strengths,
        }
    }
}

/// A jackpot paid in one deal: which bonus (index into `game.bonuses`),
/// the terminals where it pays (bit `mask`), how much to each seat there,
/// and the chance each seat is paid there.
#[derive(Debug, Clone, Copy)]
pub struct Hit {
    pub bonus: usize,
    pub terminals: u16,
    pub amounts: [f64; PLAYERS],
    pub paid: [f64; PLAYERS],
}

/// The card-dependent jackpots of a deal, appended to `hits`. A jackpot
/// paid as its exact chance gives one hit per seat it pays (the same at
/// every showdown the seat is in); a sampled one, one hit per terminal.
pub fn jackpot_hits(game: &Game, deal: &DealState, hits: &mut Vec<Hit>) {
    let view = deal.view();
    let mut cache = DealCache::default();
    for (k, &b) in game.jackpots.iter().enumerate() {
        let bonus = &game.bonuses[b];
        if !bonus.may_trigger(&view, &mut cache, game.present) {
            continue;
        }
        if let Some((amounts, paid)) = bonus.seat_amounts(&view, &mut cache, game.present) {
            for seat in 0..PLAYERS {
                if paid[seat] > 0.0 {
                    let mut a = [0.0; PLAYERS];
                    let mut p = [0.0; PLAYERS];
                    a[seat] = amounts[seat];
                    p[seat] = paid[seat];
                    hits.push(Hit {
                        bonus: b,
                        terminals: game.jackpot_terminals[k][seat],
                        amounts: a,
                        paid: p,
                    });
                }
            }
            continue;
        }
        for t in game.terminals.iter().filter(|t| t.showdown && t.reachable) {
            let winners = game.winner_masks[usize::from(deal.code)][usize::from(t.mask)];
            let (amounts, paid) = bonus.deal_amounts(&view, &mut cache, t, winners, game.present);
            if paid.iter().any(|&p| p > 0.0) {
                hits.push(Hit {
                    bonus: b,
                    terminals: 1 << t.mask,
                    amounts,
                    paid,
                });
            }
        }
    }
}

/// Adds the hits to a payoff table.
#[inline]
pub fn add_hits(table: &mut Table4, hits: &[Hit]) {
    for h in hits {
        let mut m = h.terminals;
        while m != 0 {
            let t = m.trailing_zeros() as usize;
            m &= m - 1;
            for seat in 0..PLAYERS {
                table[t][seat] += h.amounts[seat] as f32;
            }
        }
    }
}

/// The payoff table of a deal: the pattern's, or a copy with the jackpots
/// added when one triggers.
#[inline]
pub fn payoffs<'a>(
    game: &'a Game,
    deal: &DealState,
    local: &'a mut Table4,
    hits: &mut Vec<Hit>,
) -> &'a Table4 {
    let base = &game.totals[usize::from(deal.code)];
    if !game.has_jackpots() {
        return base;
    }
    hits.clear();
    jackpot_hits(game, deal, hits);
    if hits.is_empty() {
        return base;
    }
    *local = *base;
    add_hits(local, hits);
    local
}

#[inline(always)]
fn lerp(f: &[f32; 4], j: &[f32; 4], p: f32) -> [f32; 4] {
    [
        f[0] + p * (j[0] - f[0]),
        f[1] + p * (j[1] - f[1]),
        f[2] + p * (j[2] - f[2]),
        f[3] + p * (j[3] - f[3]),
    ]
}

/// The CFR walk of one deal: for every seat and each of its nodes, adds the
/// counterfactual advantage of jamming, `reach * (v(J) - v(F))`, to
/// `adv[class][node]`. `reach` is the product of the other seats' action
/// probabilities on the way (a seat acts once, so its own reach is 1).
#[inline]
pub fn cfr_deal(u: &Table4, c: [u8; 4], s: &Kernel, adv: &mut ClassNode) {
    let s0 = &s[usize::from(c[0])];
    let s1 = &s[usize::from(c[1])];
    let s2 = &s[usize::from(c[2])];
    let s3 = &s[usize::from(c[3])];

    // BB facing: FFJ, FJF, FJJ, JFF, JFJ, JJF, JJJ.
    let v7 = lerp(&u[4], &u[12], s3[7]);
    let v8 = lerp(&u[2], &u[10], s3[8]);
    let v9 = lerp(&u[6], &u[14], s3[9]);
    let v10 = lerp(&u[1], &u[9], s3[10]);
    let v11 = lerp(&u[5], &u[13], s3[11]);
    let v12 = lerp(&u[3], &u[11], s3[12]);
    let v13 = lerp(&u[7], &u[15], s3[13]);
    // SB: FF (fold = the walk), FJ, JF, JJ.
    let v3 = lerp(&u[0], &v7, s2[3]);
    let v4 = lerp(&v8, &v9, s2[4]);
    let v5 = lerp(&v10, &v11, s2[5]);
    let v6 = lerp(&v12, &v13, s2[6]);
    // BTN: F, J.
    let v1 = lerp(&v3, &v4, s1[1]);
    let v2 = lerp(&v5, &v6, s1[2]);

    let a = s0[0];
    let (r1, r2) = (1.0 - a, a);
    let (r3, r4) = (r1 * (1.0 - s1[1]), r1 * s1[1]);
    let (r5, r6) = (r2 * (1.0 - s1[2]), r2 * s1[2]);
    let r7 = r3 * s2[3];
    let (r8, r9) = (r4 * (1.0 - s2[4]), r4 * s2[4]);
    let (r10, r11) = (r5 * (1.0 - s2[5]), r5 * s2[5]);
    let (r12, r13) = (r6 * (1.0 - s2[6]), r6 * s2[6]);

    let a0 = &mut adv[usize::from(c[0])];
    a0[0] += f64::from(v2[0] - v1[0]);
    let a1 = &mut adv[usize::from(c[1])];
    a1[1] += f64::from(r1 * (v4[1] - v3[1]));
    a1[2] += f64::from(r2 * (v6[1] - v5[1]));
    let a2 = &mut adv[usize::from(c[2])];
    a2[3] += f64::from(r3 * (v7[2] - u[0][2]));
    a2[4] += f64::from(r4 * (v9[2] - v8[2]));
    a2[5] += f64::from(r5 * (v11[2] - v10[2]));
    a2[6] += f64::from(r6 * (v13[2] - v12[2]));
    let a3 = &mut adv[usize::from(c[3])];
    a3[7] += f64::from(r7 * (u[12][3] - u[4][3]));
    a3[8] += f64::from(r8 * (u[10][3] - u[2][3]));
    a3[9] += f64::from(r9 * (u[14][3] - u[6][3]));
    a3[10] += f64::from(r10 * (u[9][3] - u[1][3]));
    a3[11] += f64::from(r11 * (u[13][3] - u[5][3]));
    a3[12] += f64::from(r12 * (u[11][3] - u[3][3]));
    a3[13] += f64::from(r13 * (u[15][3] - u[7][3]));
}

/// The evaluator's walk, written out: every node's value after `J` and
/// after `F` (every seat's), the root's value, the reach of every node and
/// the probability of every terminal, in `f32`.
#[derive(Debug, Clone, Copy)]
pub struct FastWalk {
    pub vj: [[f32; 4]; NODES],
    pub vf: [[f32; 4]; NODES],
    pub root: [f32; 4],
}

/// BB nodes: `(node, fold terminal, call terminal)`.
const BB_NODES: [(usize, usize, usize); 7] = [
    (7, 4, 12),
    (8, 2, 10),
    (9, 6, 14),
    (10, 1, 9),
    (11, 5, 13),
    (12, 3, 11),
    (13, 7, 15),
];

/// The probability of `J` at each node for the deal's classes (`f32`).
#[inline]
pub fn node_probs32(s: &Kernel, c: [u8; 4]) -> [f32; NODES] {
    let (s0, s1, s2, s3) = (
        &s[usize::from(c[0])],
        &s[usize::from(c[1])],
        &s[usize::from(c[2])],
        &s[usize::from(c[3])],
    );
    [
        s0[0], s1[1], s1[2], s2[3], s2[4], s2[5], s2[6], s3[7], s3[8], s3[9], s3[10], s3[11],
        s3[12], s3[13],
    ]
}

/// See [`FastWalk`].
#[inline]
pub fn walk_fast(u: &Table4, p: &[f32; NODES]) -> FastWalk {
    let mut vj = [[0.0_f32; 4]; NODES];
    let mut vf = [[0.0_f32; 4]; NODES];
    for (n, f, j) in BB_NODES {
        vf[n] = u[f];
        vj[n] = u[j];
    }
    let v = |vf: &[[f32; 4]; NODES], vj: &[[f32; 4]; NODES], n: usize| lerp(&vf[n], &vj[n], p[n]);
    vf[3] = u[0];
    vj[3] = v(&vf, &vj, 7);
    vf[4] = v(&vf, &vj, 8);
    vj[4] = v(&vf, &vj, 9);
    vf[5] = v(&vf, &vj, 10);
    vj[5] = v(&vf, &vj, 11);
    vf[6] = v(&vf, &vj, 12);
    vj[6] = v(&vf, &vj, 13);
    vf[1] = v(&vf, &vj, 3);
    vj[1] = v(&vf, &vj, 4);
    vf[2] = v(&vf, &vj, 5);
    vj[2] = v(&vf, &vj, 6);
    vf[0] = v(&vf, &vj, 1);
    vj[0] = v(&vf, &vj, 2);
    let root = v(&vf, &vj, 0);
    FastWalk { vj, vf, root }
}

/// The reach of every node and the probability of every terminal (`f32`).
#[inline]
pub fn reach_fast(p: &[f32; NODES]) -> ([f32; NODES], [f32; 16]) {
    let mut r = [0.0_f32; NODES];
    r[0] = 1.0;
    r[1] = 1.0 - p[0];
    r[2] = p[0];
    r[3] = r[1] * (1.0 - p[1]);
    r[4] = r[1] * p[1];
    r[5] = r[2] * (1.0 - p[2]);
    r[6] = r[2] * p[2];
    r[7] = r[3] * p[3];
    r[8] = r[4] * (1.0 - p[4]);
    r[9] = r[4] * p[4];
    r[10] = r[5] * (1.0 - p[5]);
    r[11] = r[5] * p[5];
    r[12] = r[6] * (1.0 - p[6]);
    r[13] = r[6] * p[6];
    let mut t = [0.0_f32; 16];
    t[0] = r[3] * (1.0 - p[3]);
    for (n, f, j) in BB_NODES {
        t[f] = r[n] * (1.0 - p[n]);
        t[j] = r[n] * p[n];
    }
    (r, t)
}

/// The generic walk: each node's value after `J` and after `F` (every
/// seat's), and its value under the strategy, given the probability of `J`
/// at each node for this deal's classes.
#[derive(Debug, Clone, Copy)]
pub struct Walk {
    pub vj: [[f64; 4]; NODES],
    pub vf: [[f64; 4]; NODES],
    pub v: [[f64; 4]; NODES],
}

/// The probability of `J` at each node for the deal's classes.
#[inline]
pub fn node_probs(s: &Kernel, c: [u8; 4]) -> [f64; NODES] {
    let mut p = [0.0; NODES];
    for (n, slot) in p.iter_mut().enumerate() {
        *slot = f64::from(s[usize::from(c[NODE_ACTOR[n]])][n]);
    }
    p
}

/// Values of every node, bottom up.
pub fn walk(u: &Table4, p: &[f64; NODES]) -> Walk {
    let mut w = Walk {
        vj: [[0.0; 4]; NODES],
        vf: [[0.0; 4]; NODES],
        v: [[0.0; 4]; NODES],
    };
    for n in (0..NODES).rev() {
        let child = |x: u8, w: &Walk| -> [f64; 4] {
            if x >= TERMINAL {
                let t = &u[usize::from(x - TERMINAL)];
                [
                    f64::from(t[0]),
                    f64::from(t[1]),
                    f64::from(t[2]),
                    f64::from(t[3]),
                ]
            } else {
                w.v[usize::from(x)]
            }
        };
        let f = child(CHILD[n][0], &w);
        let j = child(CHILD[n][1], &w);
        w.vf[n] = f;
        w.vj[n] = j;
        for k in 0..4 {
            w.v[n][k] = f[k] + p[n] * (j[k] - f[k]);
        }
    }
    w
}

/// The probability of reaching each node (the product of every action
/// before it), and of each terminal.
pub fn reach(p: &[f64; NODES]) -> ([f64; NODES], [f64; 16]) {
    let mut r = [0.0; NODES];
    let mut t = [0.0; 16];
    r[0] = 1.0;
    for n in 0..NODES {
        for (a, &x) in CHILD[n].iter().enumerate() {
            let pa = if a == 1 { p[n] } else { 1.0 - p[n] };
            if x >= TERMINAL {
                t[usize::from(x - TERMINAL)] += r[n] * pa;
            } else {
                r[usize::from(x)] = r[n] * pa;
            }
        }
    }
    (r, t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::GameConfig;
    use crate::eval7::EVALUATOR;

    #[test]
    fn the_cfr_walk_is_the_generic_walk() {
        let game = Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"));
        let mut rng = Rng::new(3);
        let mut s: Box<Kernel> = Box::new([[0.0; 16]; CLASSES]);
        for row in s.iter_mut() {
            for x in row.iter_mut() {
                *x = rng.unit() as f32;
            }
        }
        let mut dealer = Dealer::new();
        let mut deal = DealState::default();
        let mut fast = class_node();
        let mut slow = class_node();
        for _ in 0..500 {
            deal.sample(&EVALUATOR, &mut dealer, &mut rng);
            let u = &game.totals[usize::from(deal.code)];
            cfr_deal(u, deal.classes, &s, &mut fast);
            let p = node_probs(&s, deal.classes);
            let w = walk(u, &p);
            let (r, t) = reach(&p);
            let p32 = node_probs32(&s, deal.classes);
            let fw = walk_fast(u, &p32);
            let (r32, t32) = reach_fast(&p32);
            for n in 0..NODES {
                assert!((f64::from(r32[n]) - r[n]).abs() < 1e-5);
                for k in 0..4 {
                    assert!((f64::from(fw.vj[n][k]) - w.vj[n][k]).abs() < 1e-4);
                    assert!((f64::from(fw.vf[n][k]) - w.vf[n][k]).abs() < 1e-4);
                }
            }
            for m in 0..16 {
                assert!((f64::from(t32[m]) - t[m]).abs() < 1e-5);
            }
            for k in 0..4 {
                assert!((f64::from(fw.root[k]) - w.v[0][k]).abs() < 1e-4);
            }
            for n in 0..NODES {
                let actor = NODE_ACTOR[n];
                let c = usize::from(deal.classes[actor]);
                slow[c][n] += r[n] * (w.vj[n][actor] - w.vf[n][actor]);
            }
            // Terminal probabilities sum to one; the root's value is their
            // weighted payoff.
            let total: f64 = t.iter().sum();
            assert!((total - 1.0).abs() < 1e-9);
            for seat in 0..4 {
                let expect: f64 = (0..16).map(|m| t[m] * f64::from(u[m][seat])).sum();
                assert!((expect - w.v[0][seat]).abs() < 1e-4);
            }
        }
        for c in 0..CLASSES {
            for n in 0..NODES {
                assert!(
                    (fast[c][n] - slow[c][n]).abs() < 1e-3,
                    "{c} {n}: {} {}",
                    fast[c][n],
                    slow[c][n]
                );
            }
        }
    }
}
