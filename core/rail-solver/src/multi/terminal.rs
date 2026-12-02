//! Terminal values without O(n²) (docs/MULTIWAY.md §3.3).
//!
//! At a terminal the traverser p's hand i is worth, summed over the
//! opponents' hands j (of q) and k (of r) that share no card with i or with
//! each other, `reach_q[j] · reach_r[k] · u(i, j, k)`. Every terminal kind
//! is a sum of **pair sums**
//!
//! ```text
//! P(i; Q, R) = Σ_{j ∈ Q, k ∈ R, i, j, k disjoint} Q[j] · R[k]
//! ```
//!
//! over weighted sets Q of q's hands and R of r's, by inclusion-exclusion
//! over the 52 cards. With Q' the weight of Q compatible with i, Q'(x) the
//! weight of Q's hands holding card x and compatible with i (likewise R):
//!
//! ```text
//! P = Q'·R' - Σ_{x ∉ i} Q'(x)·R'(x) + Σ_{h ⟂ i} Q[h]·R[h]
//! ```
//!
//! (pairs sharing one card are counted once by the middle sum, pairs of the
//! same two cards twice, hence the last). A set keeps its total, its weight
//! per card and a 52 × 52 matrix of its hands, so a pair sum is one pass
//! over the cards per hand of the traverser.
//!
//! - **Fold wins** and a traverser who folded: `u` is the same for every
//!   deal, so the value is `u · P(i; all of q, all of r)`.
//! - **Two-way showdown** (r folded: its hand only blocks cards): the sets
//!   grow as the traverser's hands are swept from weakest to strongest; q's
//!   weaker hands count the pot, its equal ones half of it. One set holds
//!   all of that and the traverser's loss of what it put in, so a hand costs
//!   one pair sum.
//! - **Three-way showdown**: winning outright, sharing with one or with both
//!   are `P(S,S) + ½P(T,S) + ½P(S,T) + ⅓P(T,T)` for the weaker (S) and equal
//!   (T) hands, which by bilinearity is `P(S_q, R_a) + P(L_q, R_b)` with
//!   `L = S ∪ T`, `R_a = R_S/3 + R_L/6` and `R_b = R_S/6 + R_L/3`; plus the
//!   loss of what p put in, three pair sums a hand.
//! - **Two players** (heads-up games): r is absent and a pair sum is `Q'`.
//!
//! Hands of one card (Kuhn, Leduc) hold the dummy card `DUMMY`, which no
//! set ever weighs. Everything is summed in a fixed order: the values do
//! not depend on the thread that computes them.

use crate::tree::{Rake, rake_of};

use super::game::{MAX_PLAYERS, MultiGame, NO_CARD};

/// The card a one-card hand holds second: never weighed.
pub(crate) const DUMMY: u8 = 52;
/// Row length of the card arrays (52 cards, the dummy, padding).
const S: usize = 56;

/// The number type of the card sums: `f64` (exact, the tests' and the
/// `f64` storage's), or `f32` (twice the lanes, for `f32` and 16-bit
/// storage, whose regrets keep less than that anyway).
pub(crate) trait Real:
    Copy
    + PartialEq
    + std::fmt::Debug
    + std::ops::Add<Output = Self>
    + std::ops::Sub<Output = Self>
    + std::ops::Mul<Output = Self>
    + std::ops::AddAssign
{
    const ZERO: Self;
    fn of(x: f64) -> Self;
    fn get(self) -> f64;
    /// `self · b + c`, fused.
    fn fma(self, b: Self, c: Self) -> Self;
}

impl Real for f64 {
    const ZERO: Self = 0.0;
    #[inline]
    fn of(x: f64) -> Self {
        x
    }
    #[inline]
    fn get(self) -> f64 {
        self
    }
    #[inline]
    fn fma(self, b: Self, c: Self) -> Self {
        self.mul_add(b, c)
    }
}

impl Real for f32 {
    const ZERO: Self = 0.0;
    #[inline]
    fn of(x: f64) -> Self {
        x as f32
    }
    #[inline]
    fn get(self) -> f64 {
        f64::from(self)
    }
    #[inline]
    fn fma(self, b: Self, c: Self) -> Self {
        self.mul_add(b, c)
    }
}

/// A weighted set of one player's hands, by cards.
#[derive(Debug, Clone)]
pub(crate) struct Side<T> {
    tot: T,
    y: [T; S],
    m: Vec<T>,
}

impl<T: Real> Side<T> {
    fn new() -> Self {
        Self {
            tot: T::ZERO,
            y: [T::ZERO; S],
            m: vec![T::ZERO; S * S],
        }
    }

    #[inline(always)]
    fn add(&mut self, a: usize, b: usize, v: T) {
        self.tot += v;
        self.y[a] += v;
        if b != usize::from(DUMMY) {
            self.y[b] += v;
            self.m[a * S + b] += v;
            self.m[b * S + a] += v;
        }
    }

    #[inline]
    fn at(&self, a: usize, b: usize) -> T {
        self.m[a * S + b]
    }

    /// Back to empty, given the hands that may have been added.
    fn clear(&mut self, cards: &[[u8; 2]], hands: &[u32]) {
        for &h in hands {
            let [a, b] = cards[h as usize];
            let (a, b) = (usize::from(a), usize::from(b));
            self.m[a * S + b] = T::ZERO;
            self.m[b * S + a] = T::ZERO;
        }
        self.y = [T::ZERO; S];
        self.tot = T::ZERO;
    }
}

/// Adds weight `v` of the hand `(a, b)` to `q`, keeping `sqr`, the sum over
/// hands of `q[h] · r[h]`, up to date.
#[inline]
fn add_paired<T: Real>(q: &mut Side<T>, r: &Side<T>, sqr: &mut T, a: usize, b: usize, v: T) {
    *sqr += v * r.at(a, b);
    q.add(a, b, v);
}

/// Lanes the card loops accumulate in: independent sums, so the loops are
/// bound by loads rather than by the latency of one running sum.
const L: usize = 8;

#[inline]
fn lanes<T: Real>(v: &[T; L]) -> T {
    ((v[0] + v[1]) + (v[2] + v[3])) + ((v[4] + v[5]) + (v[6] + v[7]))
}

/// The pair sum for the traverser's hand `(c, d)`, both sets as they are.
#[inline]
fn pair<T: Real>(q: &Side<T>, r: &Side<T>, sqr: T, c: usize, d: usize) -> T {
    let qc = &q.m[c * S..c * S + S];
    let qd = &q.m[d * S..d * S + S];
    let rc = &r.m[c * S..c * S + S];
    let rd = &r.m[d * S..d * S + S];
    let mut acc = [T::ZERO; L];
    let mut same1 = [T::ZERO; L];
    let mut same2 = [T::ZERO; L];
    for x in (0..S).step_by(L) {
        for l in 0..L {
            let k = x + l;
            let qx = q.y[k] - qc[k] - qd[k];
            let rx = r.y[k] - rc[k] - rd[k];
            acc[l] = qx.fma(rx, acc[l]);
            same1[l] = qc[k].fma(rc[k], same1[l]);
            same2[l] = qd[k].fma(rd[k], same2[l]);
        }
    }
    let term = |x: usize| (q.y[x] - qc[x] - qd[x]) * (r.y[x] - rc[x] - rd[x]);
    let shared = lanes(&acc) - term(c) - term(d);
    let same = lanes(&same1) + lanes(&same2);
    let qi = q.tot - q.y[c] - q.y[d] + qc[d];
    let ri = r.tot - r.y[c] - r.y[d] + rc[d];
    qi * ri - shared + sqr - same + qc[d] * rc[d]
}

/// What a set `Z` growing against a fixed set `R` keeps, so that a pair
/// sum reads three rows (`pair_fixed`): `dot = Σ_x Z_y[x]·R_y[x]`,
/// `gr[u] = Σ_x Z[u,x]·R_y[x]`, `h[u] = Σ_x Z[u,x]·R[u,x]`, and `sqr`.
#[derive(Debug, Clone)]
struct Fixed<T> {
    dot: T,
    sqr: T,
    gr: [T; S],
    h: [T; S],
}

impl<T: Real> Fixed<T> {
    fn new() -> Self {
        Self {
            dot: T::ZERO,
            sqr: T::ZERO,
            gr: [T::ZERO; S],
            h: [T::ZERO; S],
        }
    }

    fn reset(&mut self) {
        self.dot = T::ZERO;
        self.sqr = T::ZERO;
        self.gr = [T::ZERO; S];
        self.h = [T::ZERO; S];
    }

    /// Adds weight `v` of the hand `(a, b)` to `z`; `r` must be complete.
    #[inline(always)]
    fn add(&mut self, z: &mut Side<T>, r: &Side<T>, a: usize, b: usize, v: T) {
        z.add(a, b, v);
        self.dot += v * (r.y[a] + r.y[b]);
        if b != usize::from(DUMMY) {
            self.gr[a] += v * r.y[b];
            self.gr[b] += v * r.y[a];
            let rab = r.at(a, b);
            self.h[a] += v * rab;
            self.h[b] += v * rab;
            self.sqr += v * rab;
        }
    }
}

/// The pair sum for `(c, d)` of `z` against the fixed `r`.
#[inline]
fn pair_fixed<T: Real>(z: &Side<T>, r: &Side<T>, f: &Fixed<T>, c: usize, d: usize) -> T {
    let zc = &z.m[c * S..c * S + S];
    let zd = &z.m[d * S..d * S + S];
    let rc = &r.m[c * S..c * S + S];
    let rd = &r.m[d * S..d * S + S];
    let mut l1 = [T::ZERO; L];
    let mut x1 = [T::ZERO; L];
    let mut x2 = [T::ZERO; L];
    for x in (0..S).step_by(L) {
        for l in 0..L {
            let k = x + l;
            l1[l] = z.y[k].fma(rc[k] + rd[k], l1[l]);
            x1[l] = zc[k].fma(rd[k], x1[l]);
            x2[l] = zd[k].fma(rc[k], x2[l]);
        }
    }
    let l1 = lanes(&l1);
    let xx = lanes(&x1) + lanes(&x2);
    let fc = (z.y[c] - zc[d]) * (r.y[c] - rc[d]);
    let fd = (z.y[d] - zc[d]) * (r.y[d] - rc[d]);
    let zi = z.tot - z.y[c] - z.y[d] + zc[d];
    let ri = r.tot - r.y[c] - r.y[d] + rc[d];
    let h = f.h[c] + f.h[d];
    zi * ri - f.dot + l1 + f.gr[c] + f.gr[d] - (h + h) - xx + fc + fd + f.sqr + zc[d] * rc[d]
}

/// Whether hands `(a, b)` and `(c, d)` share a card (the dummy is no card).
#[inline]
fn meet(a: usize, b: usize, c: usize, d: usize) -> bool {
    let dummy = usize::from(DUMMY);
    a == c || (d != dummy && a == d) || (b != dummy && (b == c || b == d))
}

/// The weight of `r` compatible with both `(a, b)` and `(c, d)` (disjoint).
#[inline]
fn compatible_both<T: Real>(r: &Side<T>, a: usize, b: usize, c: usize, d: usize) -> T {
    r.tot - r.y[a] - r.y[b] - r.y[c] - r.y[d]
        + r.at(a, b)
        + r.at(c, d)
        + r.at(a, c)
        + r.at(a, d)
        + r.at(b, c)
        + r.at(b, d)
}

/// One opponent: the weight of `q` compatible with `(c, d)`.
#[inline]
fn single<T: Real>(q: &Side<T>, c: usize, d: usize) -> T {
    q.tot - q.y[c] - q.y[d] + q.at(c, d)
}

/// Per board and player: the hands that can be held on it, weakest first,
/// and their strengths in that order.
#[derive(Debug, Clone, Default)]
pub(crate) struct BoardTable {
    pub order: [Vec<u32>; MAX_PLAYERS],
    pub strength: [Vec<f64>; MAX_PLAYERS],
}

/// What the terminals read: the hands' cards and the boards' tables.
#[derive(Debug, Clone)]
pub(crate) struct Tables {
    pub players: usize,
    /// Per player: each hand's two cards (`DUMMY` for none).
    pub cards: Vec<Vec<[u8; 2]>>,
    pub boards: Vec<BoardTable>,
    /// Per player: every hand (the root, before any card is dealt).
    pub all: Vec<Vec<u32>>,
    pub dead: f64,
    pub rake: Option<Rake>,
}

impl Tables {
    pub fn new(game: &MultiGame) -> Self {
        let players = game.players;
        let cards: Vec<Vec<[u8; 2]>> = game
            .hands
            .iter()
            .map(|h| {
                h.cards
                    .iter()
                    .map(|&[a, b]| [a, if b == NO_CARD { DUMMY } else { b }])
                    .collect()
            })
            .collect();
        let boards = (0..game.boards.len())
            .map(|b| {
                let mut t = BoardTable::default();
                for p in 0..players {
                    let s = &game.strength[b][p];
                    let mut order: Vec<u32> = (0..game.hands[p].len())
                        .filter(|&h| game.possible(b as u32, p, h))
                        .map(|h| h as u32)
                        .collect();
                    order.sort_by(|&x, &y| s[x as usize].total_cmp(&s[y as usize]).then(x.cmp(&y)));
                    t.strength[p] = order.iter().map(|&h| s[h as usize]).collect();
                    t.order[p] = order;
                }
                t
            })
            .collect();
        let all = game
            .hands
            .iter()
            .map(|h| (0..h.len() as u32).collect())
            .collect();
        Self {
            players,
            cards,
            boards,
            all,
            dead: game.dead,
            rake: game.rake,
        }
    }

    /// Bytes the tables hold.
    pub fn bytes(&self) -> usize {
        let cards: usize = self.cards.iter().map(|c| c.len() * 2 + 4 * c.len()).sum();
        let boards: usize = self
            .boards
            .iter()
            .map(|b| b.order.iter().map(|o| o.len() * 12).sum::<usize>() + 48)
            .sum();
        cards + boards
    }
}

/// A worker's terminal scratch: six sets.
#[derive(Debug, Clone)]
pub(crate) struct TermScratch<T> {
    sides: [Side<T>; 6],
    fixed: Fixed<T>,
}

impl<T: Real> TermScratch<T> {
    pub fn new() -> Self {
        Self {
            sides: std::array::from_fn(|_| Side::new()),
            fixed: Fixed::new(),
        }
    }

    /// Bytes one scratch holds.
    pub const fn bytes() -> usize {
        (6 * (S * S + S + 1) + (2 * S + 2)) * std::mem::size_of::<T>()
    }
}

/// A worker's terminal scratch in the number type its solve uses.
#[derive(Debug, Clone)]
pub(crate) enum Terms {
    Exact(Box<TermScratch<f64>>),
    Fast(Box<TermScratch<f32>>),
}

impl Terms {
    pub fn new(exact: bool) -> Self {
        if exact {
            Self::Exact(Box::new(TermScratch::new()))
        } else {
            Self::Fast(Box::new(TermScratch::new()))
        }
    }

    pub const fn bytes(exact: bool) -> usize {
        if exact {
            TermScratch::<f64>::bytes()
        } else {
            TermScratch::<f32>::bytes()
        }
    }

    /// [`evaluate`] in this scratch's number type.
    pub fn evaluate(
        &mut self,
        t: &Tables,
        live: u8,
        contrib: &[f64; MAX_PLAYERS],
        board: u32,
        p: usize,
        reach: [&[f64]; MAX_PLAYERS],
        out: &mut [f64],
    ) {
        match self {
            Self::Exact(ts) => evaluate(t, ts, live, contrib, board, p, reach, out),
            Self::Fast(ts) => evaluate(t, ts, live, contrib, board, p, reach, out),
        }
    }

    /// [`fold_call`] in this scratch's number type.
    pub fn fold_call(
        &mut self,
        t: &Tables,
        fold: TermRef<'_>,
        call: TermRef<'_>,
        p: usize,
        q: usize,
        reach: [&[f64]; MAX_PLAYERS],
        fold_reach: &[f64],
        call_reach: &[f64],
        out: &mut [f64],
    ) {
        match self {
            Self::Exact(ts) => {
                fold_call(t, ts, fold, call, p, q, reach, fold_reach, call_reach, out);
            }
            Self::Fast(ts) => {
                fold_call(t, ts, fold, call, p, q, reach, fold_reach, call_reach, out);
            }
        }
    }

    /// [`compatible`] in this scratch's number type.
    pub fn compatible(
        &mut self,
        t: &Tables,
        lists: [&[u32]; MAX_PLAYERS],
        p: usize,
        reach: [&[f64]; MAX_PLAYERS],
        scale: f64,
        out: &mut [f64],
    ) {
        match self {
            Self::Exact(ts) => compatible(t, ts, lists, p, reach, scale, out),
            Self::Fast(ts) => compatible(t, ts, lists, p, reach, scale, out),
        }
    }
}

/// The opponents of `p`, in seat order (the second is `usize::MAX` heads-up).
fn opponents(players: usize, p: usize) -> (usize, usize) {
    let mut o = (0..players).filter(|&x| x != p);
    let q = o.next().unwrap_or(0);
    (q, o.next().unwrap_or(usize::MAX))
}

/// Adds every hand of `list` with weight `scale · reach[h]`.
fn fill<T: Real>(side: &mut Side<T>, cards: &[[u8; 2]], list: &[u32], reach: &[f64], scale: f64) {
    for &h in list {
        let v = reach[h as usize];
        if v != 0.0 {
            let [a, b] = cards[h as usize];
            side.add(usize::from(a), usize::from(b), T::of(scale * v));
        }
    }
}

/// `sqr` of two filled sets: the sum over `q`'s hands of `q[h] · r[h]`.
fn sqr_of<T: Real>(q: &Side<T>, r: &Side<T>, cards: &[[u8; 2]], list: &[u32]) -> T {
    let mut s = T::ZERO;
    for &h in list {
        let [a, b] = cards[h as usize];
        let (a, b) = (usize::from(a), usize::from(b));
        if b != usize::from(DUMMY) {
            s += q.at(a, b) * r.at(a, b);
        }
    }
    s
}

/// Adds every hand of `list` to `z` against the complete `r`, with weight
/// `scale · reach[h]`.
fn fill_fixed<T: Real>(
    f: &mut Fixed<T>,
    z: &mut Side<T>,
    r: &Side<T>,
    cards: &[[u8; 2]],
    list: &[u32],
    reach: &[f64],
    scale: f64,
) {
    for &h in list {
        let v = reach[h as usize];
        if v != 0.0 {
            let [a, b] = cards[h as usize];
            f.add(z, r, usize::from(a), usize::from(b), T::of(scale * v));
        }
    }
}

/// `out[i] = scale · P(i; all of q, all of r)` for the traverser's hands of
/// `lists[p]` (others untouched): the weight of every deal compatible with i.
pub(crate) fn compatible<T: Real>(
    t: &Tables,
    ts: &mut TermScratch<T>,
    lists: [&[u32]; MAX_PLAYERS],
    p: usize,
    reach: [&[f64]; MAX_PLAYERS],
    scale: f64,
    out: &mut [f64],
) {
    let (q, r) = opponents(t.players, p);
    let [sq, sr, ..] = &mut ts.sides;
    let mine = &t.cards[p];
    if r == usize::MAX {
        fill(sq, &t.cards[q], lists[q], reach[q], 1.0);
        for &i in lists[p] {
            let [c, d] = mine[i as usize];
            out[i as usize] = scale * single(sq, usize::from(c), usize::from(d)).get();
        }
        sq.clear(&t.cards[q], lists[q]);
        return;
    }
    let f = &mut ts.fixed;
    f.reset();
    fill(sr, &t.cards[r], lists[r], reach[r], 1.0);
    fill_fixed(f, sq, sr, &t.cards[q], lists[q], reach[q], scale);
    for &i in lists[p] {
        let [c, d] = mine[i as usize];
        out[i as usize] = pair_fixed(sq, sr, f, usize::from(c), usize::from(d)).get();
    }
    sq.clear(&t.cards[q], lists[q]);
    sr.clear(&t.cards[r], lists[r]);
}

/// Counterfactual values of the traverser `p`'s hands at a terminal: who is
/// still in (`live`), what each put in, the board. `reach` holds every
/// player's reach (p's own is not read); hands that cannot be held on the
/// board get 0.
pub(crate) fn evaluate<T: Real>(
    t: &Tables,
    ts: &mut TermScratch<T>,
    live: u8,
    contrib: &[f64; MAX_PLAYERS],
    board: u32,
    p: usize,
    reach: [&[f64]; MAX_PLAYERS],
    out: &mut [f64],
) {
    out.fill(0.0);
    let players = t.players;
    let pot = t.dead + contrib[..players].iter().sum::<f64>();
    let net = pot - rake_of(pot, t.rake.as_ref());
    let bt = &t.boards[board as usize];
    let lists: [&[u32]; MAX_PLAYERS] = std::array::from_fn(|x| {
        if x < players {
            bt.order[x].as_slice()
        } else {
            &[][..]
        }
    });
    let p_live = live & (1 << p) != 0;
    let lost = -contrib[p];
    if !p_live || live.count_ones() == 1 {
        let u = if p_live { net + lost } else { lost };
        if u != 0.0 {
            compatible(t, ts, lists, p, reach, u, out);
        }
        return;
    }
    let (q0, r0) = opponents(players, p);
    if live.count_ones() == 2 {
        // p and q are in; r (if any) folded and only blocks.
        let q = if live & (1 << q0) != 0 { q0 } else { r0 };
        two_way(
            t,
            ts,
            bt,
            lists,
            p,
            q,
            reach,
            &[(lost, reach[q])],
            reach[q],
            net,
            out,
        );
        return;
    }
    three_way(
        t,
        ts,
        bt,
        lists,
        p,
        q0,
        r0,
        reach[q0],
        reach[r0],
        (lost, net),
        None,
        out,
    );
}

/// A three-way showdown for p against q and r: the sum of `P(F_q, F_r·lost)`,
/// `P(S_q, X)` and `P(T_q, Y)` with `X = net·(R_S + ½R_T)` and
/// `Y = net·(½R_S + ⅓R_T)` (module header), the last over q's few hands of
/// i's strength one by one. With `fold` (r's reach into its fold, what p has put in there and
/// that pot less rake), r's sibling fold, a showdown of p and q with r's
/// hand blocking, is summed in the same sweep: by bilinearity it only adds
/// to R's sides.
fn three_way<T: Real>(
    t: &Tables,
    ts: &mut TermScratch<T>,
    bt: &BoardTable,
    lists: [&[u32]; MAX_PLAYERS],
    p: usize,
    q: usize,
    r: usize,
    rq: &[f64],
    rr: &[f64],
    call: (f64, f64),
    fold: Option<(&[f64], f64, f64)>,
    out: &mut [f64],
) {
    let [fq, fr, qs, rx, ry, qt] = &mut ts.sides;
    let f = &mut ts.fixed;
    f.reset();
    let mine = &t.cards[p];
    let sp = &bt.strength[p];
    let (qc, rc) = (&t.cards[q], &t.cards[r]);
    let (lq, lr) = (lists[q], lists[r]);
    let (sq, sr) = (&bt.strength[q], &bt.strength[r]);
    let (lost, net) = call;
    let mut sqr = T::ZERO;
    // R's fixed side: what p loses against it; with a fold of r, what p
    // loses against r's folding hands too.
    for &h in lr {
        let h = h as usize;
        let mut v = lost * rr[h];
        if let Some((fold_r, lost_f, _)) = fold {
            v += lost_f * fold_r[h];
        }
        if v != 0.0 {
            let [a, b] = rc[h];
            fr.add(usize::from(a), usize::from(b), T::of(v));
        }
    }
    fill_fixed(f, fq, fr, qc, lq, rq, 1.0);
    // r's folding hands: the pot against q's weaker hands, half against
    // equal ones, from the start.
    if let Some((fold_r, _, net_f)) = fold {
        for &h in lr {
            let h = h as usize;
            if fold_r[h] != 0.0 {
                let [a, b] = rc[h];
                let (a, b) = (usize::from(a), usize::from(b));
                add_paired(rx, qs, &mut sqr, a, b, T::of(net_f * fold_r[h]));
                ry.add(a, b, T::of(net_f / 2.0 * fold_r[h]));
            }
        }
    }
    let (half, third, sixth) = (net / 2.0, net / 3.0, net / 6.0);
    let (mut qlk, mut qsk, mut rlk, mut rsk) = (0, 0, 0, 0);
    // The tie class held in `qt` (for large ones), by its bounds.
    let mut held = (usize::MAX, usize::MAX);
    for (pos, &i) in lists[p].iter().enumerate() {
        let s = sp[pos];
        while qlk < lq.len() && sq[qlk] <= s {
            qlk += 1;
        }
        while qsk < lq.len() && sq[qsk] < s {
            let h = lq[qsk] as usize;
            if rq[h] != 0.0 {
                let [a, b] = qc[h];
                add_paired(
                    qs,
                    rx,
                    &mut sqr,
                    usize::from(a),
                    usize::from(b),
                    T::of(rq[h]),
                );
            }
            qsk += 1;
        }
        while rsk < lr.len() && sr[rsk] < s {
            // Weaker: X counts all of it, Y half; less what a tie counted.
            let h = lr[rsk] as usize;
            let (wx, wy) = if rsk < rlk {
                (half, sixth)
            } else {
                (net, half)
            };
            if rr[h] != 0.0 {
                let [a, b] = rc[h];
                let (a, b) = (usize::from(a), usize::from(b));
                add_paired(rx, qs, &mut sqr, a, b, T::of(wx * rr[h]));
                ry.add(a, b, T::of(wy * rr[h]));
            }
            rsk += 1;
            rlk = rlk.max(rsk);
        }
        while rlk < lr.len() && sr[rlk] <= s {
            let h = lr[rlk] as usize;
            if rr[h] != 0.0 {
                let [a, b] = rc[h];
                let (a, b) = (usize::from(a), usize::from(b));
                add_paired(rx, qs, &mut sqr, a, b, T::of(half * rr[h]));
                ry.add(a, b, T::of(third * rr[h]));
            }
            rlk += 1;
        }
        let [c, d] = mine[i as usize];
        let (c, d) = (usize::from(c), usize::from(d));
        let mut v = pair_fixed(fq, fr, f, c, d) + pair(qs, rx, sqr, c, d);
        let ties = &lq[qsk..qlk];
        if ties.len() <= BIG_TIE {
            for &h in ties {
                let w = rq[h as usize];
                let [a, b] = qc[h as usize];
                let (a, b) = (usize::from(a), usize::from(b));
                if w != 0.0 && !meet(a, b, c, d) {
                    v += T::of(w) * compatible_both(ry, a, b, c, d);
                }
            }
        } else {
            if held != (qsk, qlk) {
                if held.0 != usize::MAX {
                    qt.clear(qc, &lq[held.0..held.1]);
                }
                fill(qt, qc, ties, rq, 1.0);
                held = (qsk, qlk);
            }
            v += pair(qt, ry, sqr_of(qt, ry, qc, ties), c, d);
        }
        out[i as usize] = v.get();
    }
    if held.0 != usize::MAX {
        qt.clear(qc, &lq[held.0..held.1]);
    }
    fq.clear(qc, lq);
    fr.clear(rc, lr);
    qs.clear(qc, lq);
    rx.clear(rc, lr);
    ry.clear(rc, lr);
}

/// A showdown between p and q, the third player (if any) folded: its
/// reach only blocks cards. q's hands start at `Σ scale · weights` (what p
/// loses, or wins when q folds: `fold_call`), and as p's hands are swept
/// from weakest to strongest q's `sweep` reach counts `net` for each weaker
/// hand and half of it for each equal one.
fn two_way<T: Real>(
    t: &Tables,
    ts: &mut TermScratch<T>,
    bt: &BoardTable,
    lists: [&[u32]; MAX_PLAYERS],
    p: usize,
    q: usize,
    reach: [&[f64]; MAX_PLAYERS],
    start: &[(f64, &[f64])],
    sweep: &[f64],
    net: f64,
    out: &mut [f64],
) {
    let r = (0..t.players)
        .find(|&x| x != p && x != q)
        .unwrap_or(usize::MAX);
    // `empty` is always clear here (the three-way showdown clears it).
    let [z, sr, empty, ..] = &mut ts.sides;
    let f = &mut ts.fixed;
    f.reset();
    let mine = &t.cards[p];
    let sp = &bt.strength[p];
    let qc = &t.cards[q];
    let (lq, sq) = (lists[q], &bt.strength[q]);
    let half = net / 2.0;
    let blocker: &Side<T> = if r == usize::MAX {
        empty
    } else {
        fill(sr, &t.cards[r], lists[r], reach[r], 1.0);
        sr
    };
    for &h in lq {
        let h = h as usize;
        let v: f64 = start.iter().map(|(scale, w)| scale * w[h]).sum();
        if v != 0.0 {
            let [a, b] = qc[h];
            f.add(z, blocker, usize::from(a), usize::from(b), T::of(v));
        }
    }
    let (mut kl, mut ks) = (0, 0);
    for (pos, &i) in lists[p].iter().enumerate() {
        let s = sp[pos];
        // Weaker hands: the whole pot (half of it if already counted as a
        // tie); then equal ones, half.
        while ks < lq.len() && sq[ks] < s {
            let h = lq[ks] as usize;
            let share = if ks < kl { half } else { net };
            if sweep[h] != 0.0 {
                let [a, b] = qc[h];
                f.add(
                    z,
                    blocker,
                    usize::from(a),
                    usize::from(b),
                    T::of(share * sweep[h]),
                );
            }
            ks += 1;
            kl = kl.max(ks);
        }
        while kl < lq.len() && sq[kl] <= s {
            let h = lq[kl] as usize;
            if sweep[h] != 0.0 {
                let [a, b] = qc[h];
                f.add(
                    z,
                    blocker,
                    usize::from(a),
                    usize::from(b),
                    T::of(half * sweep[h]),
                );
            }
            kl += 1;
        }
        let [c, d] = mine[i as usize];
        let (c, d) = (usize::from(c), usize::from(d));
        out[i as usize] = if r == usize::MAX {
            single(z, c, d).get()
        } else {
            pair_fixed(z, blocker, f, c, d).get()
        };
    }
    z.clear(qc, lq);
    if r != usize::MAX {
        sr.clear(&t.cards[r], lists[r]);
    }
}

/// A terminal as `fold_call` reads it: what each put in, the board, who is in.
pub(crate) type TermRef<'a> = (&'a [f64; MAX_PLAYERS], u32, u8);

/// Two sibling terminals of q's node in one sweep: q folds or calls, both
/// terminals on the same board. Either the fold leaves p alone (it wins
/// the pot) and the call is a showdown of p and q, the third player (if
/// any) folded before; or the fold leaves p and the third player to show
/// down and the call is a three-way showdown. `fold_reach` and
/// `call_reach` are q's reach into each; `reach` holds the others'.
pub(crate) fn fold_call<T: Real>(
    t: &Tables,
    ts: &mut TermScratch<T>,
    fold: TermRef<'_>,
    call: TermRef<'_>,
    p: usize,
    q: usize,
    reach: [&[f64]; MAX_PLAYERS],
    fold_reach: &[f64],
    call_reach: &[f64],
    out: &mut [f64],
) {
    out.fill(0.0);
    let players = t.players;
    let net_of = |contrib: &[f64; MAX_PLAYERS]| {
        let pot = t.dead + contrib[..players].iter().sum::<f64>();
        pot - rake_of(pot, t.rake.as_ref())
    };
    let net = net_of(call.0);
    let bt = &t.boards[call.1 as usize];
    let lists: [&[u32]; MAX_PLAYERS] = std::array::from_fn(|x| {
        if x < players {
            bt.order[x].as_slice()
        } else {
            &[][..]
        }
    });
    if call.2.count_ones() == 3 {
        let o = (0..players).find(|&x| x != p && x != q).unwrap_or(0);
        three_way(
            t,
            ts,
            bt,
            lists,
            p,
            o,
            q,
            reach[o],
            call_reach,
            (-call.0[p], net),
            Some((fold_reach, -fold.0[p], net_of(fold.0))),
            out,
        );
    } else {
        let won = net_of(fold.0) - fold.0[p];
        two_way(
            t,
            ts,
            bt,
            lists,
            p,
            q,
            reach,
            &[(-call.0[p], call_reach), (won, fold_reach)],
            call_reach,
            net,
            out,
        );
    }
}

/// Tie classes up to this size are summed hand by hand.
const BIG_TIE: usize = 24;

/// The fast terminal values of `p`'s hands at a terminal of `game` (as
/// [`super::brute_terminal`] takes them): what the tests hold against the
/// brute force. Builds its tables on every call.
#[must_use]
pub fn fast_terminal(
    game: &MultiGame,
    live: u8,
    contrib: &[f64; MAX_PLAYERS],
    board: u32,
    p: usize,
    reach: &[Vec<f64>],
) -> Vec<f64> {
    let t = Tables::new(game);
    let mut ts = TermScratch::<f64>::new();
    let r: [&[f64]; MAX_PLAYERS] =
        std::array::from_fn(|x| reach.get(x).map_or(&[][..], Vec::as_slice));
    let mut out = vec![0.0; game.hands[p].len()];
    evaluate(&t, &mut ts, live, contrib, board, p, r, &mut out);
    out
}

#[cfg(test)]
mod speed {
    use super::*;

    #[test]
    #[ignore = "a timing, run by hand"]
    fn pair_speed() {
        let mut z = Side::<f64>::new();
        let mut r = Side::<f64>::new();
        let mut f = Fixed::<f64>::new();
        let mut k = 1_u64;
        let mut rnd = || {
            k = k.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (k >> 33) as usize
        };
        for _ in 0..200 {
            let (a, b) = (rnd() % 52, rnd() % 52);
            if a != b {
                r.add(a, b, 0.5);
            }
        }
        for _ in 0..200 {
            let (a, b) = (rnd() % 52, rnd() % 52);
            if a != b {
                f.add(&mut z, &r, a, b, 0.5);
            }
        }
        let hands: Vec<(usize, usize)> = (0..256).map(|_| (rnd() % 52, rnd() % 52)).collect();
        let t = std::time::Instant::now();
        let mut acc = 0.0;
        for _ in 0..20_000 {
            for &(c, d) in &hands {
                acc += pair_fixed(&z, &r, &f, c, d);
            }
        }
        let ns = t.elapsed().as_nanos() as f64 / (20_000.0 * 256.0);
        let t = std::time::Instant::now();
        for _ in 0..20_000 {
            for &(c, d) in &hands {
                acc += pair(&z, &r, 0.0, c, d);
            }
        }
        let ns2 = t.elapsed().as_nanos() as f64 / (20_000.0 * 256.0);
        let t = std::time::Instant::now();
        for _ in 0..2_000 {
            for _ in 0..256 {
                let (a, b) = (rnd() % 52, rnd() % 51);
                f.add(&mut z, &r, a, b, 0.0);
            }
        }
        let ns3 = t.elapsed().as_nanos() as f64 / (2_000.0 * 256.0);
        let mut z32 = Side::<f32>::new();
        let mut r32 = Side::<f32>::new();
        let mut f32s = Fixed::<f32>::new();
        for a in 0..52 {
            for b in a + 1..52 {
                let (x, y) = (z.at(a, b), r.at(a, b));
                if y != 0.0 {
                    r32.add(a, b, y as f32);
                }
                if x != 0.0 {
                    f32s.add(&mut z32, &r32, a, b, x as f32);
                }
            }
        }
        let t = std::time::Instant::now();
        let mut acc32 = 0.0_f32;
        for _ in 0..20_000 {
            for &(c, d) in &hands {
                acc32 += pair_fixed(&z32, &r32, &f32s, c, d);
            }
        }
        let ns4 = t.elapsed().as_nanos() as f64 / (20_000.0 * 256.0);
        eprintln!(
            "pair_fixed {ns:.1} ns, pair {ns2:.1} ns, add {ns3:.1} ns, pair_fixed f32 {ns4:.1} ns ({acc} {acc32})"
        );
    }
}
