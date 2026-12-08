//! The pool we play against (docs/AOF-TRACKER.md §5): what the opponents at
//! one stake and table size do, against our equilibrium table there.
//!
//! The input is every preflop decision of the hands at that stake and size
//! (`rail_store`'s `aof_decisions`); only the **opponents'** decisions **on
//! the 8 bb tree** count. Heads-up has no table and is not analysed.
//!
//! - **Frequencies per spot** (a node of the table): chances `n`, all-ins
//!   `k` (jam or call), the pool's share `k / n` with a Wilson 95% interval,
//!   our table's share (combo-weighted over the actor's 169 classes, 6/4/12
//!   combos, before card removal: `jamShare` in
//!   `web/src/components/admin/aof/model.ts`, `nodeShare` in
//!   `tests/scripts/aof/hh/analyse.mjs`), the gap, and `differs` when the
//!   interval misses our share. `p` is `analyse.mjs`'s exact two-sided
//!   binomial test against our share, and the groups (first in, facing a
//!   jam) carry its `z`. Without a table for the stake only the frequencies
//!   are there.
//! - **The range the pool plays** at a spot: the top hands in our table's EV
//!   order (`ev.J - ev.F`, highest first), as wide as the measured share,
//!   the class at the edge partly ([`fill`]). This is `weaken` in
//!   `tests/scripts/aof/scenarios.mjs`, ported line for line ([`weaken`]).
//! - **Shown hands**: the classes opponents showed down at a spot that our
//!   table never plays there (`freq` under [`NEVER_PLAYED`]), with the hands.
//! - **Overall style**: one jam factor (first-in spots: nobody all in before
//!   the actor) and one call factor (facing a jam), each the maximum
//!   likelihood factor of the `weaken` model, under which a spot's all-in
//!   share is `min(1, f x our share)` ([`fit_factor`]; `scenarios.mjs
//!   --weak name:fJam:fCall`). Shown hands do not enter the fit: only
//!   showdowns show them, so they are not a fair sample of a range.
//! - **Type mix**: each opponent id's own two factors, shrunk toward the
//!   pool's by [`PRIOR_CHANCES`] pseudo-chances at the pool's rates, and the
//!   nearest of [`TYPES`] in log space; an id with fewer than
//!   [`MIN_CHANCES`] chances is "too few". **Only the counts and shares come
//!   out**: never an id, never a list of players (GG's Security & Ecology
//!   Policy §6.2-6.3 forbids targeting players; docs/AOF-TRACKER.md §9.2).
//!   Also the number of ids seen on more than one calendar day, which tells
//!   whether PokerCraft's hashed ids stay the same across downloads.
//! - **The model for the adjustments** ([`pool_profile`]): per spot the
//!   measured share where it has [`SPOT_MIN_CHANCES`] chances or more, else
//!   the overall factor's share, as a `weaken` range.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use serde::{Deserialize, Serialize};

use crate::cards::{CLASSES, class_index, class_name, combos_of};
use crate::config::GameConfig;
use crate::profile::Profile;
use crate::tree::{Layout, NODE_ACTOR, NODE_PREFIX, NODES, PLAYERS, SEATS};

/// Every combo: 52 choose 2.
pub const ALL_COMBOS: f64 = 1326.0;

/// A class our table plays under this frequency at a spot is "never played"
/// there: shown down by an opponent, it is listed.
pub const NEVER_PLAYED: f64 = 0.05;

/// The spot's measured share drives the adjustment model from this many
/// chances on; below, the overall factor does.
pub const SPOT_MIN_CHANCES: u64 = 30;

/// The type mix's prior: each id's factors are fitted with this many
/// pseudo-chances at the pool's rates added, spread over the id's own spots
/// (a conjugate prior worth ten decisions).
pub const PRIOR_CHANCES: f64 = 10.0;

/// An id with fewer on-tree chances than this (first in and facing a jam
/// together) is not classified: "too few".
pub const MIN_CHANCES: u64 = 20;

/// The factors the fit searches between.
pub const FACTOR_MIN: f64 = 0.1;
pub const FACTOR_MAX: f64 = 10.0;

/// The 95% two-sided normal quantile.
const Z95: f64 = 1.959_963_984_540_054;

/// A player type: how many times the equilibrium's jams (nobody all in
/// yet) and calls (facing a jam) it plays, in the equilibrium's own order.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerType {
    pub id: &'static str,
    pub f_jam: f64,
    pub f_call: f64,
}

/// The types an opponent is put in.
pub const TYPES: [PlayerType; 5] = [
    PlayerType {
        id: "reg",
        f_jam: 1.0,
        f_call: 1.0,
    },
    PlayerType {
        id: "station",
        f_jam: 1.0,
        f_call: 2.0,
    },
    PlayerType {
        id: "loose",
        f_jam: 1.5,
        f_call: 1.5,
    },
    PlayerType {
        id: "jammer",
        f_jam: 2.0,
        f_call: 1.0,
    },
    PlayerType {
        id: "nit",
        f_jam: 0.6,
        f_call: 0.6,
    },
];

/// The weak types the adjustments play one of in a seat: [`TYPES`] without
/// the reg.
pub fn fish_types() -> Vec<PlayerType> {
    TYPES.iter().copied().filter(|t| t.id != "reg").collect()
}

// ------------------------------------------------------------ the table --

/// The order the scripts see a node's classes in: JavaScript lists the
/// keys that read as integers first (`22` ... `99`, ascending), then the
/// others as the document has them (class order). Sums and ties follow it,
/// so the port adds and sorts in the same order.
pub fn script_order() -> &'static [usize; CLASSES] {
    static ORDER: std::sync::LazyLock<[usize; CLASSES]> = std::sync::LazyLock::new(|| {
        let numeric = |c: usize| class_name(c).parse::<u32>().ok();
        let mut first: Vec<usize> = (0..CLASSES).filter(|&c| numeric(c).is_some()).collect();
        first.sort_by_key(|&c| numeric(c));
        let mut order = [0; CLASSES];
        for (slot, c) in order.iter_mut().zip(
            first
                .iter()
                .copied()
                .chain((0..CLASSES).filter(|&c| numeric(c).is_none())),
        ) {
            *slot = c;
        }
        order
    });
    &ORDER
}

/// An equilibrium table set (`rail-aof/1`, docs/AOF-DATA.md): every node of
/// its size with every class's `freq` and `ev`, and its game.
#[derive(Debug, Clone)]
pub struct EqTable {
    pub id: String,
    pub label: String,
    pub layout: Layout,
    /// The table's own `game`: the game the adjustments are evaluated in.
    pub game: GameConfig,
    /// The frequencies, 4-max nodes (seats not dealt in fold).
    pub profile: Profile,
    /// `ev.J`, `ev.F` per class and 4-max node.
    pub ev_j: Vec<[f64; NODES]>,
    pub ev_f: Vec<[f64; NODES]>,
    /// `summary.evBb` per seat, when the document has it.
    pub summary_ev: Option<[f64; PLAYERS]>,
}

#[derive(Debug, Deserialize)]
struct DocIn {
    format: Option<String>,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    label: Option<String>,
    #[serde(default)]
    nodes: Vec<NodeIn>,
    #[serde(default)]
    summary: Option<SummaryIn>,
}

#[derive(Debug, Deserialize)]
struct NodeIn {
    id: String,
    #[serde(default)]
    hands: BTreeMap<String, HandIn>,
}

#[derive(Debug, Deserialize)]
struct HandIn {
    freq: f64,
    #[serde(default)]
    ev: Option<EvIn>,
}

#[derive(Debug, Deserialize)]
struct EvIn {
    #[serde(rename = "J")]
    jam: Option<f64>,
    #[serde(rename = "F")]
    fold: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct SummaryIn {
    #[serde(default, rename = "evBb")]
    ev_bb: Option<BTreeMap<String, f64>>,
}

impl EqTable {
    /// Reads a table set: the format, a size of 3 or 4, every node of the
    /// size with all 169 classes' `freq` (0..1) and finite `ev.J`, `ev.F`.
    pub fn from_json(text: &str) -> Result<Self, String> {
        let doc: DocIn = serde_json::from_str(text).map_err(|e| format!("table: {e}"))?;
        if doc.format.as_deref() != Some(crate::doc::TABLE_FORMAT) {
            return Err(format!(
                "table: format {:?}, expected {}",
                doc.format.unwrap_or_default(),
                crate::doc::TABLE_FORMAT
            ));
        }
        let game = GameConfig::from_json(text)?;
        let layout = Layout::of(game.players)
            .ok_or_else(|| format!("table: game.players {}: not 3 or 4", game.players))?;
        let mut profile = Profile::uniform(0.0);
        let mut ev_j = vec![[0.0; NODES]; CLASSES];
        let mut ev_f = vec![[0.0; NODES]; CLASSES];
        for &(id, n) in layout.nodes {
            let node = doc
                .nodes
                .iter()
                .find(|x| x.id == id)
                .ok_or_else(|| format!("table: node {id:?} is missing"))?;
            let mut seen = [false; CLASSES];
            for (name, hand) in &node.hands {
                let c = class_index(name)
                    .ok_or_else(|| format!("table: node {id:?}: not a class: {name}"))?;
                let (j, f) = hand
                    .ev
                    .as_ref()
                    .and_then(|ev| ev.jam.zip(ev.fold))
                    .filter(|(j, f)| j.is_finite() && f.is_finite())
                    .ok_or_else(|| format!("table: node {id:?} {name}: no finite ev.J/ev.F"))?;
                if !(0.0..=1.0).contains(&hand.freq) {
                    return Err(format!("table: node {id:?} {name}: freq not in 0..1"));
                }
                profile.freq[c][n] = hand.freq;
                ev_j[c][n] = j;
                ev_f[c][n] = f;
                seen[c] = true;
            }
            let missing = seen.iter().filter(|&&s| !s).count();
            if missing > 0 {
                return Err(format!(
                    "table: node {id:?} misses {missing} of 169 classes"
                ));
            }
        }
        profile.restrict(&layout);
        let summary_ev = doc.summary.and_then(|s| s.ev_bb).and_then(|ev| {
            let mut out = [0.0; PLAYERS];
            for &seat in layout.seats {
                out[seat] = *ev.get(SEATS[seat])?;
            }
            Some(out)
        });
        let id = doc.id.unwrap_or_default();
        Ok(Self {
            label: doc.label.unwrap_or_else(|| id.clone()),
            id,
            layout,
            game,
            profile,
            ev_j,
            ev_f,
            summary_ev,
        })
    }

    /// The combos the table plays all in at a node (`scenarios.mjs`'s
    /// `eqCombos`), summed in the scripts' order ([`script_order`]).
    pub fn combos(&self, node: usize) -> f64 {
        script_order()
            .iter()
            .map(|&c| f64::from(combos_of(c)) * self.profile.freq[c][node])
            .sum()
    }

    /// The table's all-in share at a node: combo-weighted, before card
    /// removal.
    pub fn share(&self, node: usize) -> f64 {
        self.combos(node) / ALL_COMBOS
    }

    /// The classes in the table's EV order at a node: `ev.J - ev.F`, highest
    /// first, ties in the scripts' order ([`script_order`]), as the stable
    /// sort in `scenarios.mjs` keeps them.
    pub fn order(&self, node: usize) -> Vec<usize> {
        let gap = |c: usize| self.ev_j[c][node] - self.ev_f[c][node];
        let mut order = script_order().to_vec();
        order.sort_by(|&a, &b| gap(b).total_cmp(&gap(a)));
        order
    }

    /// The table's own summary: the mean `evBb` over the seats, bb/100.
    pub fn summary_bb100(&self) -> Option<f64> {
        let ev = self.summary_ev?;
        let seats = self.layout.seats;
        Some(100.0 * seats.iter().map(|&s| ev[s]).sum::<f64>() / seats.len() as f64)
    }

    /// `game.rakebackPct` of a table set's text, if it reads (which tier the
    /// set was solved for).
    pub fn rakeback_pct(text: &str) -> Option<f64> {
        GameConfig::from_json(text).ok()?.rakeback_pct
    }
}

/// Which of a stake's table sets to use: the one solved for the rakeback
/// nearest `rakeback` (the Ocean Rewards tier in Settings), then the newest,
/// then the first id. `candidates` are `(rakebackPct, updated_at, id)`.
pub fn choose_table(candidates: &[(Option<f64>, i64, &str)], rakeback: f64) -> Option<usize> {
    let distance = |r: Option<f64>| r.map_or(f64::INFINITY, |r| (r - rakeback).abs());
    (0..candidates.len()).min_by(|&a, &b| {
        let (ra, ua, ia) = candidates[a];
        let (rb, ub, ib) = candidates[b];
        distance(ra)
            .total_cmp(&distance(rb))
            .then(ub.cmp(&ua))
            .then(ia.cmp(ib))
    })
}

// ---------------------------------------------------------- the model --

/// `weaken`'s fill of one node: up to `combos` combos (at most all 1326) in
/// `order`, each class whole until the edge, the class at the edge partly,
/// frequencies rounded to 6 decimals as `scenarios.mjs` writes them.
pub fn fill(order: &[usize], combos: f64) -> [f64; CLASSES] {
    let mut out = [0.0; CLASSES];
    let mut left = combos.min(ALL_COMBOS);
    for &c in order {
        let size = f64::from(combos_of(c));
        let take = left.min(size).max(0.0);
        out[c] = (take / size * 1e6).round() / 1e6;
        left -= take;
    }
    out
}

/// `scenarios.mjs`'s `weaken`: the table made `f_jam` times as loose where
/// nobody is all in yet and `f_call` times facing a jam, each node from the
/// top of its EV order.
pub fn weaken(table: &EqTable, f_jam: f64, f_call: f64) -> Profile {
    let mut out = table.profile.clone();
    for &(_, n) in table.layout.nodes {
        let f = if NODE_PREFIX[n] == 0 { f_jam } else { f_call };
        let row = fill(&table.order(n), f * table.combos(n));
        for (c, &p) in row.iter().enumerate() {
            out.freq[c][n] = p;
        }
    }
    out
}

/// `scenarios.mjs`'s `compose`: every node from `weak` where its actor is
/// one of `seats`, else from `good`.
pub fn compose(good: &Profile, weak: &Profile, seats: &[usize]) -> Profile {
    let mut out = good.clone();
    for n in 0..NODES {
        if seats.contains(&NODE_ACTOR[n]) {
            for c in 0..CLASSES {
                out.freq[c][n] = weak.freq[c][n];
            }
        }
    }
    out
}

/// The Wilson 95% interval of `k` in `n`.
pub fn wilson(k: f64, n: f64) -> Option<(f64, f64)> {
    if !(n > 0.0) {
        return None;
    }
    let p = k / n;
    let z2 = Z95 * Z95;
    let denom = 1.0 + z2 / n;
    let centre = (p + z2 / (2.0 * n)) / denom;
    let half = Z95 * (p * (1.0 - p) / n + z2 / (4.0 * n * n)).sqrt() / denom;
    Some(((centre - half).max(0.0), (centre + half).min(1.0)))
}

/// `ln` and `exp` from `libm`, not the platform's: the fits give the same
/// bits natively and in the web's WebAssembly build (docs/AOF-SYNC.md S4).
fn ln(x: f64) -> f64 {
    libm::log(x)
}

fn exp(x: f64) -> f64 {
    libm::exp(x)
}

/// `analyse.mjs`'s exact two-sided binomial test: P(an outcome at most as
/// likely as `k` | `n`, `p`).
pub fn binom_two_sided(k: u64, n: u64, p: f64) -> Option<f64> {
    if n == 0 {
        return None;
    }
    if p <= 0.0 {
        return Some(if k == 0 { 1.0 } else { 0.0 });
    }
    if p >= 1.0 {
        return Some(if k == n { 1.0 } else { 0.0 });
    }
    let n_f = n as f64;
    let mut pmf = Vec::with_capacity(usize::try_from(n).unwrap_or(0) + 1);
    let mut lp = n_f * ln(1.0 - p);
    pmf.push(exp(lp));
    for i in 1..=n {
        let i_f = i as f64;
        lp += ln((n_f - i_f + 1.0) / i_f) + ln(p / (1.0 - p));
        pmf.push(exp(lp));
    }
    let reference = pmf[usize::try_from(k).ok()?] * (1.0 + 1e-9);
    Some(
        pmf.iter()
            .filter(|&&x| x <= reference)
            .sum::<f64>()
            .min(1.0),
    )
}

/// The log-likelihood of factor `f` for `(chances, all-ins, our share)`
/// spots, a spot's all-in share being `min(1, f x ours)` (clamped off 0 and
/// 1 so that a spot no factor explains costs a constant, not infinity).
fn log_likelihood(spots: &[(f64, f64, f64)], f: f64) -> f64 {
    const EPS: f64 = 1e-9;
    spots
        .iter()
        .map(|&(n, k, o)| {
            let p = (f * o).clamp(EPS, 1.0 - EPS);
            k * ln(p) + (n - k) * ln(1.0 - p)
        })
        .sum()
}

/// The maximum-likelihood factor of the `weaken` model for `(chances,
/// all-ins, our share)` spots (fractional counts allowed), between
/// [`FACTOR_MIN`] and [`FACTOR_MAX`]; `None` without a chance. A grid in log
/// space, then a golden-section search around its best point.
pub fn fit_factor(spots: &[(f64, f64, f64)]) -> Option<f64> {
    if !(spots.iter().map(|s| s.0).sum::<f64>() > 0.0) {
        return None;
    }
    const STEPS: u32 = 4000;
    let (lo, hi) = (ln(FACTOR_MIN), ln(FACTOR_MAX));
    let step = (hi - lo) / f64::from(STEPS);
    let at = |x: f64| log_likelihood(spots, exp(x));
    let mut best = (lo, at(lo));
    for i in 1..=STEPS {
        let x = lo + step * f64::from(i);
        let v = at(x);
        if v > best.1 {
            best = (x, v);
        }
    }
    let (mut a, mut b) = ((best.0 - step).max(lo), (best.0 + step).min(hi));
    let g = (5.0_f64.sqrt() - 1.0) / 2.0;
    for _ in 0..60 {
        let c = b - g * (b - a);
        let d = a + g * (b - a);
        if at(c) >= at(d) {
            b = d;
        } else {
            a = c;
        }
    }
    let x = f64::midpoint(a, b);
    Some(exp(if at(x) >= best.1 { x } else { best.0 }))
}

/// The nearest type in log space.
pub fn classify(f_jam: f64, f_call: f64) -> &'static PlayerType {
    let distance =
        |t: &PlayerType| (ln(f_jam) - ln(t.f_jam)).powi(2) + (ln(f_call) - ln(t.f_call)).powi(2);
    TYPES
        .iter()
        .min_by(|a, b| distance(a).total_cmp(&distance(b)))
        .unwrap_or(&TYPES[0])
}

// ------------------------------------------------------- the analysis --

/// One preflop decision of a hand at the stake and size analysed.
#[derive(Debug, Clone, PartialEq)]
pub struct PoolDecision {
    pub hand_key: String,
    /// When the hand was played (ms, the time as printed): its calendar day
    /// counts the days an id was seen on.
    pub played_at: Option<i64>,
    /// The node id of the table size (`""`, `"F"`, `"JJ"`, ...).
    pub node: String,
    /// GG's (hashed) name for the player.
    pub player: String,
    pub class: Option<u8>,
    pub jam: bool,
    pub on_tree: bool,
    /// Ours: left out.
    pub hero: bool,
}

/// The table a report was made against.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableRef {
    pub id: String,
    pub label: String,
}

/// A class shown down at a spot that our table never plays there.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub class: &'static str,
    /// How often it was shown there.
    pub count: u64,
    /// Our table's frequency for it there.
    pub ours: f64,
    /// The hands (store keys), for the replayer.
    pub hands: Vec<String>,
}

/// One spot: a node of the table size.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spot {
    /// The node id (`""` first in, `"FJ"` ...).
    pub id: String,
    /// The position to act.
    pub actor: &'static str,
    /// Opponents' chances and all-ins (jams or calls) here.
    pub n: u64,
    pub k: u64,
    /// `k / n` and its Wilson 95% interval; `None` without a chance.
    pub share: Option<f64>,
    pub low: Option<f64>,
    pub high: Option<f64>,
    /// Our table's all-in share; `None` without a table.
    pub ours: Option<f64>,
    /// `share - ours`.
    pub gap: Option<f64>,
    /// The interval misses our share.
    pub differs: bool,
    /// Exact two-sided binomial test of `k` in `n` against our share.
    pub p: Option<f64>,
    /// The share the adjustments model the pool with here, and where it
    /// comes from: `measured` (`n` >= [`SPOT_MIN_CHANCES`]) or `style` (the
    /// overall factor times our share).
    pub model: Option<f64>,
    pub model_from: Option<&'static str>,
    /// The range the pool plays at its measured share (169 frequencies in
    /// class order, `AA AKs AQs ...` by rows of the 13x13 grid); `None`
    /// without a chance or a table.
    pub range: Option<Vec<f64>>,
    /// Our table's range here, the same way.
    pub table: Option<Vec<f64>>,
    /// Classes shown here that our table never plays.
    pub shown: Vec<Shown>,
}

/// The spots where nobody is all in yet, or those facing a jam, together.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    pub n: u64,
    pub k: u64,
    pub share: Option<f64>,
    pub low: Option<f64>,
    pub high: Option<f64>,
    /// What our table expects over these chances (the mean of our share per
    /// chance), and `analyse.mjs`'s `z` of `k` against it.
    pub ours: Option<f64>,
    pub z: Option<f64>,
    /// The fitted factor ([`fit_factor`]): the jam factor first in, the call
    /// factor facing a jam.
    pub factor: Option<f64>,
}

/// One type's count.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeShare {
    pub id: &'static str,
    pub f_jam: f64,
    pub f_call: f64,
    pub count: u64,
    /// Of the classified ids.
    pub share: f64,
}

/// What kinds of players the pool holds: counts and shares only.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeMix {
    pub prior_chances: f64,
    pub min_chances: u64,
    /// Opponent ids with a decision on the tree.
    pub ids: u64,
    /// Of them, with fewer than `minChances`.
    pub too_few: u64,
    pub classified: u64,
    pub types: Vec<TypeShare>,
}

/// The pool at one stake and table size.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolReport {
    pub players: u32,
    /// Hands in the input.
    pub hands: u64,
    /// Opponents' decisions counted (on the tree), and those left out.
    pub decisions: u64,
    pub off_tree: u64,
    pub table: Option<TableRef>,
    pub spots: Vec<Spot>,
    pub first_in: Group,
    pub vs_jam: Group,
    /// `None` without a table.
    pub types: Option<TypeMix>,
    /// Opponent ids seen, and of them those seen on two or more calendar
    /// days.
    pub opponents: u64,
    pub opponents_on_several_days: u64,
    pub spot_min_chances: u64,
}

/// `x` rounded to 4 decimals (ranges: a smaller JSON).
fn r4(x: f64) -> f64 {
    (x * 1e4).round() / 1e4
}

/// Per spot, first in or facing a jam: `(4-max node, chances, all-ins)`.
type Counts = BTreeMap<usize, (u64, u64)>;

/// The factor fitted over one group's spots, with our shares.
fn group_factor(counts: &Counts, table: &EqTable, first_in: bool) -> Option<f64> {
    let spots: Vec<(f64, f64, f64)> = counts
        .iter()
        .filter(|&(&n, _)| (NODE_PREFIX[n] == 0) == first_in)
        .map(|(&n, &(chances, k))| (chances as f64, k as f64, table.share(n)))
        .collect();
    fit_factor(&spots)
}

/// One id's factor for a group: its own spots plus [`PRIOR_CHANCES`]
/// pseudo-chances spread like its own chances, at the pool factor's rates.
fn shrunk_factor(own: &Counts, table: &EqTable, first_in: bool, pool: f64) -> f64 {
    let spots: Vec<(usize, u64, u64)> = own
        .iter()
        .filter(|&(&n, _)| (NODE_PREFIX[n] == 0) == first_in)
        .map(|(&n, &(c, k))| (n, c, k))
        .collect();
    let total: u64 = spots.iter().map(|s| s.1).sum();
    if total == 0 {
        return pool;
    }
    let total = total as f64;
    let augmented: Vec<(f64, f64, f64)> = spots
        .iter()
        .map(|&(n, c, k)| {
            let o = table.share(n);
            let w = PRIOR_CHANCES * c as f64 / total;
            (c as f64 + w, k as f64 + w * (pool * o).min(1.0), o)
        })
        .collect();
    fit_factor(&augmented).unwrap_or(pool)
}

fn group(counts: &Counts, table: Option<&EqTable>, first_in: bool) -> Group {
    let mut n = 0;
    let mut k = 0;
    let mut expected = 0.0;
    let mut variance = 0.0;
    for (&node, &(chances, all_in)) in counts {
        if (NODE_PREFIX[node] == 0) != first_in {
            continue;
        }
        n += chances;
        k += all_in;
        if let Some(t) = table {
            let o = t.share(node);
            expected += chances as f64 * o;
            variance += chances as f64 * o * (1.0 - o);
        }
    }
    let interval = wilson(k as f64, n as f64);
    let has = table.is_some() && n > 0;
    Group {
        n,
        k,
        share: (n > 0).then(|| k as f64 / n as f64),
        low: interval.map(|i| i.0),
        high: interval.map(|i| i.1),
        ours: has.then(|| expected / n as f64),
        z: (has && variance > 0.0).then(|| (k as f64 - expected) / variance.sqrt()),
        factor: table.and_then(|t| group_factor(counts, t, first_in)),
    }
}

/// The pool at one table size from every decision of its hands
/// (`players`: 3 or 4), against `table` when the stake has one.
pub fn analyse(
    players: u32,
    decisions: &[PoolDecision],
    table: Option<&EqTable>,
) -> Result<PoolReport, String> {
    let layout = Layout::of(players).ok_or_else(|| format!("{players} players: no table size"))?;
    if let Some(t) = table
        && t.layout != layout
    {
        return Err(format!(
            "the table {} is {}-max, the hands {players}-handed",
            t.id, t.layout.players
        ));
    }
    let hands: BTreeSet<&str> = decisions.iter().map(|d| d.hand_key.as_str()).collect();
    let mut counts: Counts = BTreeMap::new();
    let mut per_id: HashMap<&str, Counts> = HashMap::new();
    let mut days: HashMap<&str, BTreeSet<i64>> = HashMap::new();
    let mut shown: BTreeMap<(usize, usize), Vec<&str>> = BTreeMap::new();
    let mut counted = 0;
    let mut off_tree = 0;
    for d in decisions.iter().filter(|d| !d.hero) {
        let seen = days.entry(d.player.as_str()).or_default();
        if let Some(at) = d.played_at {
            seen.insert(at.div_euclid(86_400_000));
        }
        let node = if d.on_tree {
            layout.node(&d.node)
        } else {
            None
        };
        let Some(node) = node else {
            off_tree += 1;
            continue;
        };
        counted += 1;
        let jam = u64::from(d.jam);
        let spot = counts.entry(node).or_default();
        spot.0 += 1;
        spot.1 += jam;
        let own = per_id.entry(d.player.as_str()).or_default();
        let own_spot = own.entry(node).or_default();
        own_spot.0 += 1;
        own_spot.1 += jam;
        if let (Some(class), true) = (d.class, d.jam) {
            shown
                .entry((node, usize::from(class)))
                .or_default()
                .push(d.hand_key.as_str());
        }
    }
    let first_in = group(&counts, table, true);
    let vs_jam = group(&counts, table, false);
    let spots = layout
        .nodes
        .iter()
        .map(|&(id, node)| {
            let (n, k) = counts.get(&node).copied().unwrap_or((0, 0));
            let share = (n > 0).then(|| k as f64 / n as f64);
            let interval = wilson(k as f64, n as f64);
            let ours = table.map(|t| t.share(node));
            let factor = if NODE_PREFIX[node] == 0 {
                first_in.factor
            } else {
                vs_jam.factor
            };
            let (model, model_from) = match (share, ours) {
                (Some(s), Some(_)) if n >= SPOT_MIN_CHANCES => (Some(s), Some("measured")),
                (_, Some(o)) => (Some((factor.unwrap_or(1.0) * o).min(1.0)), Some("style")),
                _ => (None, None),
            };
            let range = table.zip(share).map(|(t, s)| {
                fill(&t.order(node), s * ALL_COMBOS)
                    .iter()
                    .map(|&p| r4(p))
                    .collect()
            });
            let shown_here = table.map_or_else(Vec::new, |t| {
                shown
                    .range((node, 0)..(node, CLASSES))
                    .filter(|&(&(_, c), _)| t.profile.freq[c][node] < NEVER_PLAYED)
                    .map(|(&(_, c), keys)| Shown {
                        class: class_name(c),
                        count: keys.len() as u64,
                        ours: t.profile.freq[c][node],
                        hands: keys.iter().map(|k| (*k).to_owned()).collect(),
                    })
                    .collect()
            });
            Spot {
                id: id.to_owned(),
                actor: SEATS[NODE_ACTOR[node]],
                n,
                k,
                share,
                low: interval.map(|i| i.0),
                high: interval.map(|i| i.1),
                ours,
                gap: share.zip(ours).map(|(s, o)| s - o),
                differs: interval
                    .zip(ours)
                    .is_some_and(|((lo, hi), o)| o < lo || o > hi),
                p: ours.and_then(|o| binom_two_sided(k, n, o)),
                model,
                model_from,
                range,
                table: table.map(|t| (0..CLASSES).map(|c| r4(t.profile.freq[c][node])).collect()),
                shown: shown_here,
            }
        })
        .collect();
    let types = table.map(|t| type_mix(&per_id, t, &first_in, &vs_jam));
    Ok(PoolReport {
        players,
        hands: hands.len() as u64,
        decisions: counted,
        off_tree,
        table: table.map(|t| TableRef {
            id: t.id.clone(),
            label: t.label.clone(),
        }),
        spots,
        first_in,
        vs_jam,
        types,
        opponents: days.len() as u64,
        opponents_on_several_days: days.values().filter(|d| d.len() > 1).count() as u64,
        spot_min_chances: SPOT_MIN_CHANCES,
    })
}

/// Every id's factors shrunk toward the pool's, classified; counts only.
fn type_mix(
    per_id: &HashMap<&str, Counts>,
    table: &EqTable,
    first_in: &Group,
    vs_jam: &Group,
) -> TypeMix {
    let pool_jam = first_in.factor.unwrap_or(1.0);
    let pool_call = vs_jam.factor.unwrap_or(1.0);
    let mut counts = [0_u64; TYPES.len()];
    let mut too_few = 0;
    for own in per_id.values() {
        let chances: u64 = own.values().map(|c| c.0).sum();
        if chances < MIN_CHANCES {
            too_few += 1;
            continue;
        }
        let f_jam = shrunk_factor(own, table, true, pool_jam);
        let f_call = shrunk_factor(own, table, false, pool_call);
        let t = classify(f_jam, f_call);
        if let Some(i) = TYPES.iter().position(|x| x.id == t.id) {
            counts[i] += 1;
        }
    }
    let ids = per_id.len() as u64;
    let classified = ids - too_few;
    TypeMix {
        prior_chances: PRIOR_CHANCES,
        min_chances: MIN_CHANCES,
        ids,
        too_few,
        classified,
        types: TYPES
            .iter()
            .zip(counts)
            .map(|(t, count)| TypeShare {
                id: t.id,
                f_jam: t.f_jam,
                f_call: t.f_call,
                count,
                share: if classified > 0 {
                    count as f64 / classified as f64
                } else {
                    0.0
                },
            })
            .collect(),
    }
}

/// The pool as a profile for the adjustments: every spot a `weaken` range
/// at its model share ([`Spot::model`]); a spot without one keeps the
/// table's.
pub fn pool_profile(table: &EqTable, report: &PoolReport) -> Profile {
    let mut out = table.profile.clone();
    for spot in &report.spots {
        let (Some(node), Some(share)) = (table.layout.node(&spot.id), spot.model) else {
            continue;
        };
        let row = fill(&table.order(node), share * ALL_COMBOS);
        for (c, &p) in row.iter().enumerate() {
            out.freq[c][node] = p;
        }
    }
    out
}
