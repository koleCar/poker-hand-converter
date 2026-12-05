//! The heads-up check: the small blind pushes or folds, the big blind calls
//! or folds, solved exactly.
//!
//! **Equities.** Every pair of starting hands (combos) that share no card,
//! on every board, with the fast evaluator. Pairs that are the same up to a
//! renaming of the suits are enumerated once: 812,175 pairs, about 47,000
//! distinct. Per class pair: the mean equity over its compatible combo
//! pairs, and how many pairs there are (card removal).
//!
//! **Strategy.** CFR+ on the 169 x 169 matrix game (alternating updates,
//! linear averaging), exploitability computed exactly. The published
//! equilibrium charts of HoldemResources (`HRC_PUSH`, `HRC_CALL`) are the
//! outside yardstick.

use std::collections::HashMap;
use std::time::Instant;

use rayon::prelude::*;

use crate::cards::{CLASSES, Rng, class_name, class_of, combos_of, stream_seed};
use crate::eval7::{CARD_KEY, CARD_MASK, EVALUATOR, KEY_INIT};

/// Class-vs-class all-in equities with card removal.
#[derive(Debug, Clone)]
pub struct HuEquity {
    /// `eq[i][j]`: class `i`'s equity against class `j` (ties count half).
    pub eq: Vec<[f64; CLASSES]>,
    /// `w[i][j]`: the ordered combo pairs (a combo of `i`, one of `j`, no
    /// shared card).
    pub w: Vec<[f64; CLASSES]>,
    /// Distinct matchups enumerated.
    pub matchups: usize,
    /// Boards per matchup (every board when exact).
    pub boards: u64,
    pub exact: bool,
    pub seconds: f64,
}

/// The 24 suit permutations.
fn suit_perms() -> Vec<[u8; 4]> {
    let mut out = Vec::with_capacity(24);
    for a in 0..4_u8 {
        for b in 0..4_u8 {
            for c in 0..4_u8 {
                for d in 0..4_u8 {
                    if a != b && a != c && a != d && b != c && b != d && c != d {
                        out.push([a, b, c, d]);
                    }
                }
            }
        }
    }
    out
}

fn sorted(a: u8, b: u8) -> [u8; 2] {
    if a > b { [a, b] } else { [b, a] }
}

fn pack(a: [u8; 2], b: [u8; 2]) -> u32 {
    (u32::from(a[0]) << 24) | (u32::from(a[1]) << 16) | (u32::from(b[0]) << 8) | u32::from(b[1])
}

fn unpack(key: u32) -> ([u8; 2], [u8; 2]) {
    let byte = |s: u32| ((key >> s) & 0xff) as u8;
    ([byte(24), byte(16)], [byte(8), byte(0)])
}

/// The representative of a pair of hands under suit renaming and swapping
/// the two hands; `true` when the representative lists them swapped.
fn canonical(perms: &[[u8; 4]], h1: [u8; 2], h2: [u8; 2]) -> (u32, bool) {
    let mut best = (u32::MAX, false);
    for p in perms {
        let m = |c: u8| (c & !3) | p[usize::from(c & 3)];
        let a = sorted(m(h1[0]), m(h1[1]));
        let b = sorted(m(h2[0]), m(h2[1]));
        let (k1, k2) = (pack(a, b), pack(b, a));
        if k1 < best.0 {
            best = (k1, false);
        }
        if k2 < best.0 {
            best = (k2, true);
        }
    }
    best
}

/// The exact equity of `a` against `b`: every board of the 48 other cards.
pub fn exact_equity(a: [u8; 2], b: [u8; 2]) -> f64 {
    let ev = &*EVALUATOR;
    let dead = (1_u64 << a[0]) | (1 << a[1]) | (1 << b[0]) | (1 << b[1]);
    let live: Vec<usize> = (0..52).filter(|&c| dead & (1 << c) == 0).collect();
    let ka = CARD_KEY[usize::from(a[0])] + CARD_KEY[usize::from(a[1])];
    let ma = CARD_MASK[usize::from(a[0])] | CARD_MASK[usize::from(a[1])];
    let kb = CARD_KEY[usize::from(b[0])] + CARD_KEY[usize::from(b[1])];
    let mb = CARD_MASK[usize::from(b[0])] | CARD_MASK[usize::from(b[1])];
    let n = live.len();
    let (mut win, mut tie, mut total) = (0_u64, 0_u64, 0_u64);
    for i in 0..n {
        let (k1, m1) = (KEY_INIT + CARD_KEY[live[i]], CARD_MASK[live[i]]);
        for j in i + 1..n {
            let (k2, m2) = (k1 + CARD_KEY[live[j]], m1 | CARD_MASK[live[j]]);
            for k in j + 1..n {
                let (k3, m3) = (k2 + CARD_KEY[live[k]], m2 | CARD_MASK[live[k]]);
                for l in k + 1..n {
                    let (k4, m4) = (k3 + CARD_KEY[live[l]], m3 | CARD_MASK[live[l]]);
                    for &c in &live[l + 1..] {
                        let (key, mask) = (k4 + CARD_KEY[c], m4 | CARD_MASK[c]);
                        let sa = ev.eval(key + ka, mask | ma);
                        let sb = ev.eval(key + kb, mask | mb);
                        win += u64::from(sa > sb);
                        tie += u64::from(sa == sb);
                        total += 1;
                    }
                }
            }
        }
    }
    (win as f64 + 0.5 * tie as f64) / total as f64
}

/// The equity of `a` against `b` on `boards` random boards.
fn sampled_equity(a: [u8; 2], b: [u8; 2], boards: u64, seed: u64) -> f64 {
    let ev = &*EVALUATOR;
    let dead = (1_u64 << a[0]) | (1 << a[1]) | (1 << b[0]) | (1 << b[1]);
    let live: Vec<u8> = (0..52).filter(|&c| dead & (1 << c) == 0).collect();
    let mut rng = Rng::new(seed);
    let mut deck = live.clone();
    let mut score = 0.0;
    for _ in 0..boards {
        let (mut key, mut mask) = (KEY_INIT, 0_u64);
        for i in 0..5 {
            let j = i + rng.below((deck.len() - i) as u32) as usize;
            deck.swap(i, j);
            key += CARD_KEY[usize::from(deck[i])];
            mask |= CARD_MASK[usize::from(deck[i])];
        }
        let sa = ev.eval(
            key + CARD_KEY[usize::from(a[0])] + CARD_KEY[usize::from(a[1])],
            mask | CARD_MASK[usize::from(a[0])] | CARD_MASK[usize::from(a[1])],
        );
        let sb = ev.eval(
            key + CARD_KEY[usize::from(b[0])] + CARD_KEY[usize::from(b[1])],
            mask | CARD_MASK[usize::from(b[0])] | CARD_MASK[usize::from(b[1])],
        );
        score += if sa > sb {
            1.0
        } else if sa == sb {
            0.5
        } else {
            0.0
        };
    }
    score / boards as f64
}

/// The class-vs-class equities: exact, or (`sample_boards`) on that many
/// random boards per matchup.
pub fn hu_equity(pool: &rayon::ThreadPool, sample_boards: Option<u64>) -> HuEquity {
    let start = Instant::now();
    let perms = suit_perms();
    let combos: Vec<[u8; 2]> = (0..52_u8)
        .flat_map(|a| (0..a).map(move |b| [a, b]))
        .collect();
    let mut index: HashMap<u32, usize> = HashMap::new();
    let mut reps: Vec<u32> = Vec::new();
    let mut pairs: Vec<(u16, u16, u32, bool)> = Vec::with_capacity(812_175);
    for x in 0..combos.len() {
        for y in x + 1..combos.len() {
            let (h1, h2) = (combos[x], combos[y]);
            if h1[0] == h2[0] || h1[0] == h2[1] || h1[1] == h2[0] || h1[1] == h2[1] {
                continue;
            }
            let (key, swapped) = canonical(&perms, h1, h2);
            let r = *index.entry(key).or_insert_with(|| {
                reps.push(key);
                reps.len() - 1
            });
            pairs.push((x as u16, y as u16, r as u32, swapped));
        }
    }
    let eqs: Vec<f64> = pool.install(|| {
        reps.par_iter()
            .enumerate()
            .map(|(k, &key)| {
                let (a, b) = unpack(key);
                match sample_boards {
                    Some(n) => sampled_equity(a, b, n, stream_seed(7, k as u64, 0)),
                    None => exact_equity(a, b),
                }
            })
            .collect()
    });
    let mut sum = vec![[0.0; CLASSES]; CLASSES];
    let mut w = vec![[0.0; CLASSES]; CLASSES];
    for &(x, y, r, swapped) in &pairs {
        let e = eqs[r as usize];
        let e1 = if swapped { 1.0 - e } else { e };
        let (h1, h2) = (combos[usize::from(x)], combos[usize::from(y)]);
        let (ci, cj) = (
            usize::from(class_of(h1[0], h1[1])),
            usize::from(class_of(h2[0], h2[1])),
        );
        sum[ci][cj] += e1;
        w[ci][cj] += 1.0;
        sum[cj][ci] += 1.0 - e1;
        w[cj][ci] += 1.0;
    }
    let mut eq = vec![[0.0; CLASSES]; CLASSES];
    for i in 0..CLASSES {
        for j in 0..CLASSES {
            eq[i][j] = if w[i][j] > 0.0 {
                sum[i][j] / w[i][j]
            } else {
                0.5
            };
        }
    }
    HuEquity {
        eq,
        w,
        matchups: reps.len(),
        boards: sample_boards.unwrap_or(1_712_304),
        exact: sample_boards.is_none(),
        seconds: start.elapsed().as_secs_f64(),
    }
}

/// A heads-up push/fold strategy pair and what it is worth.
#[derive(Debug, Clone)]
pub struct HuSolution {
    /// The small blind's probability of pushing, per class.
    pub push: [f64; CLASSES],
    /// The big blind's probability of calling a push, per class.
    pub call: [f64; CLASSES],
    pub iterations: usize,
    pub values: HuValues,
}

/// Values of a strategy pair (bb, net from the start of the hand).
#[derive(Debug, Clone)]
pub struct HuValues {
    /// The small blind's EV of pushing, per class (folding is -0.5).
    pub push_ev: [f64; CLASSES],
    /// The big blind's EV of calling a push, per class (folding is -1);
    /// against every push when the small blind never pushes the class mix.
    pub call_ev: [f64; CLASSES],
    pub sb_ev: f64,
    pub bb_ev: f64,
    /// Best-response gains: what each side would add by exploiting.
    pub sb_gain: f64,
    pub bb_gain: f64,
}

/// The values of `push` / `call` at stack `stack` (no ante, no rake).
pub fn hu_values(
    eq: &HuEquity,
    stack: f64,
    push: &[f64; CLASSES],
    call: &[f64; CLASSES],
) -> HuValues {
    let total: f64 = eq.w.iter().flatten().sum();
    let mut push_ev = [0.0; CLASSES];
    let mut call_ev = [0.0; CLASSES];
    let mut sb_ev = 0.0;
    let mut sb_br = 0.0;
    for i in 0..CLASSES {
        let (mut v, mut wi) = (0.0, 0.0);
        for j in 0..CLASSES {
            let w = eq.w[i][j];
            v += w * (call[j] * (2.0 * stack * eq.eq[i][j] - stack) + (1.0 - call[j]));
            wi += w;
        }
        push_ev[i] = v / wi;
        let p = wi / total;
        sb_ev += p * (push[i] * push_ev[i] + (1.0 - push[i]) * -0.5);
        sb_br += p * push_ev[i].max(-0.5);
    }
    let mut bb_ev = 0.0;
    let mut bb_br = 0.0;
    for j in 0..CLASSES {
        let (mut walk, mut vc, mut vf, mut reach, mut all, mut wj) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
        for i in 0..CLASSES {
            let w = eq.w[i][j] / total;
            let s = push[i];
            let call_value = stack - 2.0 * stack * eq.eq[i][j];
            walk += w * (1.0 - s) * 0.5;
            vc += w * s * call_value;
            vf -= w * s;
            reach += w * s;
            all += w * call_value;
            wj += w;
        }
        call_ev[j] = if reach > 0.0 { vc / reach } else { all / wj };
        bb_ev += walk + call[j] * vc + (1.0 - call[j]) * vf;
        bb_br += walk + vc.max(vf);
    }
    HuValues {
        push_ev,
        call_ev,
        sb_ev,
        bb_ev,
        sb_gain: sb_br - sb_ev,
        bb_gain: bb_br - bb_ev,
    }
}

/// CFR+ until the exploitability (both gains) is below `target` or after
/// `max_iterations`.
pub fn solve_hu(eq: &HuEquity, stack: f64, target: f64, max_iterations: usize) -> HuSolution {
    let mut rp = [0.0; CLASSES];
    let mut rf = [0.0; CLASSES];
    let mut rc = [0.0; CLASSES];
    let mut rx = [0.0; CLASSES];
    let mut push = [0.5; CLASSES];
    let mut call = [0.5; CLASSES];
    let mut avg_push = [0.0; CLASSES];
    let mut avg_call = [0.0; CLASSES];
    let mut weight = 0.0;
    let matched = |a: f64, b: f64| if a + b > 0.0 { a / (a + b) } else { 0.5 };
    let mut iterations = 0;
    for t in 1..=max_iterations {
        iterations = t;
        // Small blind against the current call strategy.
        for i in 0..CLASSES {
            let (mut v, mut wi) = (0.0, 0.0);
            for j in 0..CLASSES {
                let w = eq.w[i][j];
                v += w * (call[j] * (2.0 * stack * eq.eq[i][j] - stack) + (1.0 - call[j]));
                wi += w;
            }
            let (vp, vf) = (v, -0.5 * wi);
            let now = push[i] * vp + (1.0 - push[i]) * vf;
            rp[i] = (rp[i] + vp - now).max(0.0);
            rf[i] = (rf[i] + vf - now).max(0.0);
            push[i] = matched(rp[i], rf[i]);
        }
        // Big blind against the updated push strategy.
        for j in 0..CLASSES {
            let (mut vc, mut vf) = (0.0, 0.0);
            for i in 0..CLASSES {
                let w = eq.w[i][j] * push[i];
                vc += w * (stack - 2.0 * stack * eq.eq[i][j]);
                vf -= w;
            }
            let now = call[j] * vc + (1.0 - call[j]) * vf;
            rc[j] = (rc[j] + vc - now).max(0.0);
            rx[j] = (rx[j] + vf - now).max(0.0);
            call[j] = matched(rc[j], rx[j]);
        }
        let tw = t as f64;
        for c in 0..CLASSES {
            avg_push[c] += tw * push[c];
            avg_call[c] += tw * call[c];
        }
        weight += tw;
        if t % 500 == 0 {
            let (p, c) = average(&avg_push, &avg_call, weight);
            let v = hu_values(eq, stack, &p, &c);
            if v.sb_gain + v.bb_gain < target {
                break;
            }
        }
    }
    let (push, call) = average(&avg_push, &avg_call, weight);
    let values = hu_values(eq, stack, &push, &call);
    HuSolution {
        push,
        call,
        iterations,
        values,
    }
}

fn average(
    p: &[f64; CLASSES],
    c: &[f64; CLASSES],
    weight: f64,
) -> ([f64; CLASSES], [f64; CLASSES]) {
    let mut a = [0.0; CLASSES];
    let mut b = [0.0; CLASSES];
    for k in 0..CLASSES {
        a[k] = p[k] / weight;
        b[k] = c[k] / weight;
    }
    (a, b)
}

/// HoldemResources' heads-up Nash push/fold charts, no ante: per class (in
/// class order, the chart's own 13 x 13 grid) the largest effective stack
/// in bb at which the small blind pushes, `20` standing for "20+".
/// holdemresources.net/h/poker-theory/hune/usage.html, read 2026-12-05.
/// 63s, 53s and 43s push in a band (7.1-5.1, 12.9-3.8, 10.0-4.9) and again
/// below 2.5 bb; the band's top is given.
pub const HRC_PUSH: [f64; CLASSES] = [
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, //
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 19.9, 19.3, //
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 16.3, 13.5, 12.7, //
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 18.6, 14.7, 13.5, 10.6, 8.5, //
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 11.9, 10.5, 7.7, 6.5, //
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 14.4, 6.9, 4.9, 3.7, //
    20.0, 18.0, 13.0, 13.3, 17.5, 20.0, 20.0, 20.0, 20.0, 18.8, 10.1, 2.7, 2.5, //
    20.0, 16.1, 10.3, 8.5, 9.0, 10.8, 14.7, 20.0, 20.0, 20.0, 13.9, 2.5, 2.1, //
    20.0, 15.1, 9.6, 6.5, 5.7, 5.2, 7.0, 10.7, 20.0, 20.0, 16.3, 7.1, 2.0, //
    20.0, 14.2, 8.9, 6.0, 4.1, 3.5, 3.0, 2.6, 2.4, 20.0, 20.0, 12.9, 2.0, //
    20.0, 13.1, 7.9, 5.4, 3.8, 2.7, 2.3, 2.1, 2.0, 2.1, 20.0, 10.0, 1.8, //
    20.0, 12.2, 7.5, 5.0, 3.4, 2.5, 1.9, 1.8, 1.7, 1.8, 1.6, 20.0, 1.7, //
    20.0, 11.6, 7.0, 4.6, 2.9, 2.2, 1.8, 1.6, 1.5, 1.5, 1.4, 1.4, 20.0, //
];

/// The same chart's big blind: the largest stack at which it calls a push.
pub const HRC_CALL: [f64; CLASSES] = [
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 20.0, //
    20.0, 20.0, 20.0, 20.0, 20.0, 20.0, 17.6, 15.2, 14.3, 13.2, 12.1, 11.4, 10.7, //
    20.0, 20.0, 20.0, 20.0, 20.0, 16.1, 13.0, 10.5, 9.9, 8.9, 8.4, 7.8, 7.2, //
    20.0, 20.0, 19.5, 20.0, 18.0, 13.4, 10.6, 8.8, 7.0, 6.9, 6.1, 5.8, 5.6, //
    20.0, 20.0, 15.3, 12.7, 20.0, 11.5, 9.3, 7.4, 6.3, 5.2, 5.2, 4.8, 4.5, //
    20.0, 17.1, 11.7, 9.5, 8.4, 20.0, 8.2, 7.0, 5.8, 5.0, 4.3, 4.1, 3.9, //
    20.0, 13.8, 9.7, 7.6, 6.6, 6.0, 20.0, 6.5, 5.6, 4.8, 4.1, 3.6, 3.5, //
    20.0, 12.4, 8.0, 6.4, 5.5, 5.0, 4.7, 20.0, 5.4, 4.8, 4.1, 3.6, 3.3, //
    20.0, 11.0, 7.3, 5.4, 4.6, 4.2, 4.1, 4.0, 20.0, 4.9, 4.3, 3.8, 3.3, //
    20.0, 10.2, 6.8, 5.1, 4.0, 3.7, 3.6, 3.6, 3.7, 20.0, 4.6, 4.0, 3.6, //
    18.3, 9.1, 6.2, 4.7, 3.8, 3.3, 3.2, 3.2, 3.3, 3.5, 20.0, 3.8, 3.4, //
    16.6, 8.7, 5.9, 4.5, 3.6, 3.1, 2.9, 2.9, 2.9, 3.1, 3.0, 20.0, 3.3, //
    15.8, 8.1, 5.6, 4.2, 3.5, 3.0, 2.8, 2.6, 2.7, 2.8, 2.7, 2.6, 15.0, //
];

/// The exact solutions at each of `stacks` (ascending): the chart.
#[derive(Debug, Clone)]
pub struct Chart {
    pub stacks: Vec<f64>,
    pub push: Vec<[f64; CLASSES]>,
    pub call: Vec<[f64; CLASSES]>,
}

impl Chart {
    pub fn solve(eq: &HuEquity, stacks: &[f64], pool: &rayon::ThreadPool) -> Self {
        let solved: Vec<HuSolution> = pool.install(|| {
            stacks
                .par_iter()
                .map(|&s| solve_hu(eq, s, 1e-6, 50_000))
                .collect()
        });
        Self {
            stacks: stacks.to_vec(),
            push: solved.iter().map(|x| x.push).collect(),
            call: solved.iter().map(|x| x.call).collect(),
        }
    }

    /// Per class, the largest stack at which the side plays (probability
    /// above one half), `0` if at none: the published charts' number.
    pub fn top(&self, push: bool) -> [f64; CLASSES] {
        let rows = if push { &self.push } else { &self.call };
        let mut out = [0.0; CLASSES];
        for (s, row) in self.stacks.iter().zip(rows) {
            for c in 0..CLASSES {
                if row[c] > 0.5 {
                    out[c] = f64::max(out[c], *s);
                }
            }
        }
        out
    }

    /// The stacks at which a class plays, as ranges (`"4.9-7.6"`).
    pub fn bands(&self, push: bool, class: usize) -> Vec<String> {
        let rows = if push { &self.push } else { &self.call };
        let mut out = Vec::new();
        let mut open: Option<(f64, f64)> = None;
        for (s, row) in self.stacks.iter().zip(rows) {
            if row[class] > 0.5 {
                open = Some(open.map_or((*s, *s), |(a, _)| (a, *s)));
            } else if let Some((a, b)) = open.take() {
                out.push(format!("{a:.1}-{b:.1}"));
            }
        }
        if let Some((a, b)) = open {
            out.push(format!("{a:.1}-{b:.1}"));
        }
        out
    }
}

/// Combo-weighted share of a strategy (before card removal).
pub fn combo_pct(freq: &[f64; CLASSES]) -> f64 {
    (0..CLASSES)
        .map(|c| f64::from(combos_of(c)) * freq[c])
        .sum::<f64>()
        / 1326.0
}

/// The chart's pure strategy at `stack`: 1 where the chart's stack is at
/// least `stack`.
pub fn hrc_at(chart: &[f64; CLASSES], stack: f64) -> [f64; CLASSES] {
    let mut out = [0.0; CLASSES];
    for c in 0..CLASSES {
        if chart[c] >= stack {
            out[c] = 1.0;
        }
    }
    out
}

/// The classes where two strategies differ by more than `by`:
/// `(class name, a, b)`.
pub fn differences(
    a: &[f64; CLASSES],
    b: &[f64; CLASSES],
    by: f64,
) -> Vec<(&'static str, f64, f64)> {
    (0..CLASSES)
        .filter(|&c| (a[c] - b[c]).abs() > by)
        .map(|c| (class_name(c), a[c], b[c]))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::{class_index, parse_card};

    #[test]
    fn canonical_pairs_are_suit_renamings() {
        let perms = suit_perms();
        assert_eq!(perms.len(), 24);
        let c = |s: &str| parse_card(s).unwrap_or(0);
        // AsKs vs QhQd and AhKh vs QcQs are the same matchup; so is the
        // pair listed the other way round.
        let (a, sa) = canonical(&perms, [c("As"), c("Ks")], [c("Qh"), c("Qd")]);
        let (b, sb) = canonical(&perms, [c("Ah"), c("Kh")], [c("Qc"), c("Qs")]);
        let (d, sd) = canonical(&perms, [c("Qc"), c("Qs")], [c("Ah"), c("Kh")]);
        assert_eq!(a, b);
        assert_eq!(a, d);
        assert_eq!(sa, sb);
        assert_ne!(sa, sd);
        let (x, y) = unpack(a);
        assert_eq!(pack(x, y), a);
    }

    #[test]
    fn hrc_charts_are_in_class_order() {
        let at = |name: &str| class_index(name).unwrap_or(0);
        assert_eq!(HRC_PUSH[at("T3s")], 7.7);
        assert_eq!(HRC_CALL[at("Q2o")], 5.6);
        assert_eq!(HRC_PUSH[at("K2o")], 11.6);
        assert_eq!(HRC_CALL[at("22")], 15.0);
        assert_eq!(HRC_CALL[at("A4o")], 18.3);
        assert_eq!(HRC_PUSH[at("J2s")], 8.5);
    }

    #[test]
    fn a_small_matrix_game_is_solved() {
        // Two classes: aces always push and call; the rest is a toy.
        let mut eq = HuEquity {
            eq: vec![[0.5; CLASSES]; CLASSES],
            w: vec![[1.0; CLASSES]; CLASSES],
            matchups: 0,
            boards: 0,
            exact: true,
            seconds: 0.0,
        };
        for i in 0..CLASSES {
            for j in 0..CLASSES {
                // Lower class index is stronger.
                eq.eq[i][j] = if i < j {
                    0.65
                } else if i > j {
                    0.35
                } else {
                    0.5
                };
            }
        }
        let s = solve_hu(&eq, 8.0, 1e-6, 20_000);
        assert!(
            s.values.sb_gain + s.values.bb_gain < 1e-4,
            "{:?}",
            (s.values.sb_gain, s.values.bb_gain)
        );
        assert!(s.push[0] > 0.99 && s.call[0] > 0.99);
    }
}
