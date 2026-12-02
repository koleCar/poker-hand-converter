//! The multiway engine the app runs (docs/MULTIWAY.md §3.2–3.4, M2):
//! discounted CFR for two or three players over a flat tree, with the fast
//! terminals of `terminal.rs`, `f64`, `f32` or 16-bit storage (scaled per
//! node, `f64` scratch), the turn subtrees solved in parallel, NashConv,
//! and a run loop with a target, a plateau stop, a cap and a cancel flag.
//!
//! **A traversal for player p** carries every player's reach: the two
//! opponents' (their product is the weight of a deal; card conflicts are
//! settled at the terminals) and p's own, which only weighs p's average
//! strategy. A subtree in which an opponent can no longer be is not valued
//! (its values are 0), but the traverser's decisions in it are still
//! discounted and averaged (`sums_only`).
//! Regrets are discounted when a node is next updated (as the heads-up
//! engine), the average strategy weighs iteration t by `t^γ`.
//!
//! **Parallel, deterministic** (as `crate::cfr`): the reach arriving at a
//! *split* chance node (one with no chance node above it: the turn deals of
//! a flop spot, the river deals of a turn spot) depends only on strategies
//! above it, which a traversal does not change before it gets there. So a
//! traversal (1) walks the part above the split nodes to record each one's
//! reach and its edges as tasks, (2) solves the tasks on the thread pool,
//! each subtree writing its values into its own slot, (3) walks the top
//! part again, reading the slots in edge order. The same three steps run for
//! any thread count, one included, so the result is bit-identical whatever
//! the pool's size (a test).

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

use crate::cfr::{ChanceSampling, DcfrParams};

use super::game::{MAX_PLAYERS, MultiGame, Node, TreeCounts};
use super::terminal::{Tables, Terms};

/// The multiway engine's DCFR parameters: the library's turn solve's
/// (`TURN_DCFR`, γ 3), 12–15% lower NashConv than γ 2 at every check on a
/// three-way flop (docs/MULTIWAY.md §4.1).
pub const MULTI_DCFR: DcfrParams = DcfrParams {
    alpha: 1.5,
    beta: 0.0,
    gamma: 3.0,
};

/// How regrets and average strategies are stored.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Storage {
    /// Exact (tests, small games): 16 bytes an entry.
    F64,
    /// 8 bytes an entry.
    F32,
    /// 16-bit, scaled per node: 4 bytes an entry.
    I16,
}

impl Storage {
    /// Bytes one strategy entry takes (its regret and its strategy sum).
    #[must_use]
    pub const fn entry_bytes(self) -> u64 {
        match self {
            Self::F64 => 16,
            Self::F32 => 8,
            Self::I16 => 4,
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub struct MultiConfig {
    pub storage: Storage,
    /// Worker threads for the split subtrees.
    pub threads: usize,
    /// Public chance sampling below the split (the river deals of a flop
    /// spot), as the heads-up engine's: an iteration up to `until` walks one
    /// of `groups` strata of the cards, weighted up. Off by default.
    pub sampling: Option<ChanceSampling>,
}

impl Default for MultiConfig {
    fn default() -> Self {
        Self {
            storage: Storage::F32,
            threads: 1,
            sampling: None,
        }
    }
}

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

const ACTION: u8 = 0;
const CHANCE: u8 = 1;
const TERMINAL: u8 = 2;
const NONE: u32 = u32::MAX;

#[derive(Debug, Clone, Copy)]
struct Term {
    contrib: [f64; MAX_PLAYERS],
    board: u32,
    live: u8,
}

/// The public tree as flat arrays.
#[derive(Debug, Default)]
struct Flat {
    kind: Vec<u8>,
    /// Action: the player; terminal: who is still in.
    who: Vec<u8>,
    first: Vec<u32>,
    count: Vec<u8>,
    children: Vec<u32>,
    edge_card: Vec<u8>,
    /// Action: its index among action nodes; chance: among chance nodes;
    /// terminal: among terminals.
    index: Vec<u32>,
    chance_weight: Vec<f64>,
    terms: Vec<Term>,
    /// Per action node: where its block starts.
    offset: Vec<u64>,
    /// Per edge of an action node: when it is a fold by the actor, the
    /// index of what the folder has put in (`losses`); else `NONE`.
    fold: Vec<u32>,
    losses: Vec<f64>,
    /// Per action node: its fold and call children when both are terminals
    /// on one board that a traverser can sum in one sweep (`fold_call`):
    /// the fold leaves one player and the call a two-way showdown, or the
    /// fold a two-way and the call a three-way one. The fold's edge in the
    /// low byte, the call's in the next; else `NONE`.
    merge: Vec<u32>,
    depth: usize,
    max_children: usize,
    root: usize,
}

impl Flat {
    fn new(game: &MultiGame) -> Self {
        let n = game.nodes.len();
        let mut f = Self {
            kind: vec![0; n],
            who: vec![0; n],
            first: vec![0; n],
            count: vec![0; n],
            index: vec![NONE; n],
            root: game.root,
            ..Self::default()
        };
        let mut entries = 0_u64;
        for (i, node) in game.nodes.iter().enumerate() {
            f.first[i] = f.children.len() as u32;
            match node {
                Node::Action {
                    player,
                    children,
                    labels,
                } => {
                    f.kind[i] = ACTION;
                    f.who[i] = *player;
                    f.count[i] = children.len() as u8;
                    f.index[i] = f.offset.len() as u32;
                    f.offset.push(entries);
                    entries += (children.len() * game.hands[usize::from(*player)].len()) as u64;
                    f.children.extend(children.iter().map(|&c| c as u32));
                    f.edge_card.extend(std::iter::repeat_n(0, children.len()));
                    f.max_children = f.max_children.max(children.len());
                    f.merge.push(merge_of(game, children, labels));
                    for (&c, label) in children.iter().zip(labels) {
                        if label == "F" {
                            f.fold.push(f.losses.len() as u32);
                            f.losses.push(folder_loss(game, c, usize::from(*player)));
                        } else {
                            f.fold.push(NONE);
                        }
                    }
                }
                Node::Chance {
                    children,
                    cards,
                    weight,
                } => {
                    f.kind[i] = CHANCE;
                    f.count[i] = children.len() as u8;
                    f.index[i] = f.chance_weight.len() as u32;
                    f.chance_weight.push(*weight);
                    f.children.extend(children.iter().map(|&c| c as u32));
                    f.edge_card.extend(cards.iter().copied());
                    f.fold.extend(std::iter::repeat_n(NONE, children.len()));
                }
                Node::Terminal {
                    live,
                    contrib,
                    board,
                } => {
                    f.kind[i] = TERMINAL;
                    f.who[i] = *live;
                    f.index[i] = f.terms.len() as u32;
                    f.terms.push(Term {
                        contrib: *contrib,
                        board: *board,
                        live: *live,
                    });
                }
            }
        }
        f.offset.push(entries);
        // Depth: levels of action and chance nodes on the longest path.
        let mut stack = vec![(f.root, 1_usize)];
        while let Some((node, d)) = stack.pop() {
            if f.kind[node] == TERMINAL {
                continue;
            }
            f.depth = f.depth.max(d);
            for e in f.edges(node) {
                stack.push((f.children[e] as usize, d + 1));
            }
        }
        f
    }

    fn edges(&self, node: usize) -> std::ops::Range<usize> {
        let s = self.first[node] as usize;
        s..s + usize::from(self.count[node])
    }

    fn bytes(&self) -> usize {
        self.kind.len() * (1 + 1 + 4 + 1 + 4)
            + self.children.len() * 9
            + self.losses.len() * 8
            + self.merge.len() * 4
            + self.chance_weight.len() * 8
            + self.terms.len() * std::mem::size_of::<Term>()
            + self.offset.len() * 8
    }
}

/// The fold and call children of an action node, when they can be summed in
/// one sweep (`Flat::merge`).
fn merge_of(game: &MultiGame, children: &[usize], labels: &[String]) -> u32 {
    let at = |l: &str| labels.iter().position(|x| x == l);
    let (Some(fe), Some(ce)) = (at("F"), at("C")) else {
        return NONE;
    };
    match (&game.nodes[children[fe]], &game.nodes[children[ce]]) {
        (
            Node::Terminal {
                live: lf,
                board: bf,
                ..
            },
            Node::Terminal {
                live: lc,
                board: bc,
                ..
            },
        ) if bf == bc
            && lc & lf == *lf
            && ((lf.count_ones() == 1 && lc.count_ones() == 2)
                || (lf.count_ones() == 2 && lc.count_ones() == 3)) =>
        {
            (fe | (ce << 8)) as u32
        }
        _ => NONE,
    }
}

/// What `player`, folding into `node`, has put in: the same at every
/// terminal below.
fn folder_loss(game: &MultiGame, mut node: usize, player: usize) -> f64 {
    loop {
        match &game.nodes[node] {
            Node::Terminal { contrib, .. } => return contrib[player],
            Node::Action { children, .. } | Node::Chance { children, .. } => node = children[0],
        }
    }
}

/// Regrets and strategy sums.
#[derive(Debug, Default)]
struct Store {
    r64: Vec<f64>,
    s64: Vec<f64>,
    r32: Vec<f32>,
    s32: Vec<f32>,
    r16: Vec<i16>,
    s16: Vec<u16>,
    r_scale: Vec<f32>,
    s_scale: Vec<f32>,
}

impl Store {
    fn new(storage: Storage, entries: usize, actions: usize) -> Self {
        let mut s = Self::default();
        match storage {
            Storage::F64 => {
                s.r64 = vec![0.0; entries];
                s.s64 = vec![0.0; entries];
            }
            Storage::F32 => {
                s.r32 = vec![0.0; entries];
                s.s32 = vec![0.0; entries];
            }
            Storage::I16 => {
                s.r16 = vec![0; entries];
                s.s16 = vec![0; entries];
                s.r_scale = vec![0.0; actions];
                s.s_scale = vec![0.0; actions];
            }
        }
        s
    }

    fn raw(&mut self, storage: Storage) -> Raw {
        Raw {
            storage,
            r64: self.r64.as_mut_ptr(),
            s64: self.s64.as_mut_ptr(),
            r32: self.r32.as_mut_ptr(),
            s32: self.s32.as_mut_ptr(),
            r16: self.r16.as_mut_ptr(),
            s16: self.s16.as_mut_ptr(),
            r_scale: self.r_scale.as_mut_ptr(),
            s_scale: self.s_scale.as_mut_ptr(),
        }
    }

    fn bytes(&self) -> usize {
        self.r64.len() * 8
            + self.s64.len() * 8
            + self.r32.len() * 4
            + self.s32.len() * 4
            + self.r16.len() * 2
            + self.s16.len() * 2
            + self.r_scale.len() * 4
            + self.s_scale.len() * 4
    }
}

/// Raw views of `Store` for the walk. Tasks touch disjoint subtrees, hence
/// disjoint blocks; the top walk runs alone.
#[derive(Debug, Clone, Copy)]
struct Raw {
    storage: Storage,
    r64: *mut f64,
    s64: *mut f64,
    r32: *mut f32,
    s32: *mut f32,
    r16: *mut i16,
    s16: *mut u16,
    r_scale: *mut f32,
    s_scale: *mut f32,
}

// SAFETY: a `Raw` is only used while the `Store` it points into is borrowed
// mutably by the solver, and the walk writes through it only at the nodes of
// the subtree it owns (see the module header).
unsafe impl Send for Raw {}
unsafe impl Sync for Raw {}

/// A block of a raw array as a slice.
///
/// # Safety
/// `off .. off + len` lies inside the array, and nothing else accesses it
/// while the slice lives.
#[allow(clippy::mut_from_ref)]
unsafe fn block<'x, T>(ptr: *mut T, off: usize, len: usize) -> &'x mut [T] {
    // SAFETY: the caller's contract.
    unsafe { std::slice::from_raw_parts_mut(ptr.add(off), len) }
}

impl Raw {
    /// The node's regrets into `out`.
    ///
    /// # Safety
    /// The block is the node's (`ai`, `off`, `len`) and no one writes it meanwhile.
    unsafe fn load_regrets(&self, ai: usize, off: usize, out: &mut [f64]) {
        let len = out.len();
        // SAFETY: the caller's contract.
        unsafe {
            match self.storage {
                Storage::F64 => out.copy_from_slice(block(self.r64, off, len)),
                Storage::F32 => {
                    for (o, &x) in out.iter_mut().zip(block(self.r32, off, len).iter()) {
                        *o = f64::from(x);
                    }
                }
                Storage::I16 => {
                    let scale = f64::from(*self.r_scale.add(ai));
                    for (o, &x) in out.iter_mut().zip(block(self.r16, off, len).iter()) {
                        *o = f64::from(x) * scale;
                    }
                }
            }
        }
    }

    /// # Safety
    /// As `load_regrets`, and the walk owns the node.
    unsafe fn store_regrets(&self, ai: usize, off: usize, values: &[f64]) {
        let len = values.len();
        // SAFETY: the caller's contract.
        unsafe {
            match self.storage {
                Storage::F64 => block(self.r64, off, len).copy_from_slice(values),
                Storage::F32 => {
                    for (o, &x) in block(self.r32, off, len).iter_mut().zip(values) {
                        *o = x as f32;
                    }
                }
                Storage::I16 => {
                    let scale = encode_i16(values, block(self.r16, off, len));
                    *self.r_scale.add(ai) = scale as f32;
                }
            }
        }
    }

    /// # Safety
    /// As `load_regrets`.
    unsafe fn load_sums(&self, ai: usize, off: usize, out: &mut [f64]) {
        let len = out.len();
        // SAFETY: the caller's contract.
        unsafe {
            match self.storage {
                Storage::F64 => out.copy_from_slice(block(self.s64, off, len)),
                Storage::F32 => {
                    for (o, &x) in out.iter_mut().zip(block(self.s32, off, len).iter()) {
                        *o = f64::from(x);
                    }
                }
                Storage::I16 => {
                    let scale = f64::from(*self.s_scale.add(ai));
                    for (o, &x) in out.iter_mut().zip(block(self.s16, off, len).iter()) {
                        *o = f64::from(x) * scale;
                    }
                }
            }
        }
    }

    /// # Safety
    /// As `store_regrets`.
    unsafe fn store_sums(&self, ai: usize, off: usize, values: &[f64]) {
        let len = values.len();
        // SAFETY: the caller's contract.
        unsafe {
            match self.storage {
                Storage::F64 => block(self.s64, off, len).copy_from_slice(values),
                Storage::F32 => {
                    for (o, &x) in block(self.s32, off, len).iter_mut().zip(values) {
                        *o = x as f32;
                    }
                }
                Storage::I16 => {
                    let scale = encode_u16(values, block(self.s16, off, len));
                    *self.s_scale.add(ai) = scale as f32;
                }
            }
        }
    }
}

/// One level of the walk's scratch.
#[derive(Debug, Clone)]
struct Level {
    /// `[action][hand]` of the acting player.
    strat: Vec<f64>,
    /// `[action][hand]` of the traverser.
    cfv: Vec<f64>,
    /// Stored values read and written back (`[action][hand]`).
    buf: Vec<f64>,
    /// One reach vector per player.
    reach: Vec<f64>,
}

#[derive(Debug, Clone)]
struct Scratch {
    levels: Vec<Level>,
    term: Terms,
    sum: Vec<f64>,
}

impl Scratch {
    fn new(depth: usize, slab: usize, max_hands: usize, exact: bool) -> Self {
        let level = Level {
            strat: vec![0.0; slab],
            cfv: vec![0.0; slab],
            buf: vec![0.0; slab],
            reach: vec![0.0; MAX_PLAYERS * max_hands],
        };
        Self {
            levels: vec![level; depth + 1],
            term: Terms::new(exact),
            sum: vec![0.0; max_hands],
        }
    }

    fn bytes(depth: usize, slab: usize, max_hands: usize, exact: bool) -> usize {
        (depth + 1) * (3 * slab + MAX_PLAYERS * max_hands) * 8 + Terms::bytes(exact) + max_hands * 8
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Mode {
    Cfr,
    Eval,
    Best,
}

#[derive(Debug, Clone, Copy)]
struct Pass {
    trav: usize,
    mode: Mode,
    d_pos: f64,
    d_neg: f64,
    w_strat: f64,
    /// The stratum walked below the split (`groups` when not sampling).
    group: u8,
}

/// A split chance node's slot.
#[derive(Debug, Clone, Copy)]
struct Slot {
    node: u32,
    /// Where its edges' results start (`max_hands` each).
    results: usize,
    /// Where the reach arriving at it starts (`MAX_PLAYERS * max_hands`).
    reach: usize,
}

/// Everything the walk reads and never writes.
#[derive(Debug)]
struct Shared {
    players: usize,
    n: [usize; MAX_PLAYERS],
    flat: Flat,
    tables: Tables,
    split_slot: Vec<u32>,
    slots: Vec<Slot>,
    /// Per edge below a split node: how many nodes its subtree has.
    task_weight: Vec<u32>,
    max_hands: usize,
    /// Per player and card: the hands that hold it.
    holding: Vec<Vec<Vec<u32>>>,
    /// Chance sampling: the strata and each card's.
    groups: u8,
    card_group: [u8; 64],
}

/// Slot buffers, written by the collect step and the tasks.
#[derive(Debug, Default)]
struct Slots {
    results: Vec<f64>,
    valid: Vec<u8>,
    reach: Vec<f64>,
}

#[derive(Debug, Clone, Copy)]
struct SlotRaw {
    results: *mut f64,
    valid: *mut u8,
    reach: *mut f64,
}

// SAFETY: as `Raw`: each task writes its own result block and flag.
unsafe impl Send for SlotRaw {}
unsafe impl Sync for SlotRaw {}

/// The multiway solver.
pub struct MultiSolver {
    game: MultiGame,
    sh: Shared,
    st: Store,
    storage: Storage,
    params: DcfrParams,
    /// Iterations run (each updates every player once).
    pub iterations: u32,
    norm: f64,
    scratch: Scratch,
    workers: Vec<Mutex<Scratch>>,
    pool: Option<rayon::ThreadPool>,
    slots: Slots,
    tasks: Vec<(u32, u32)>,
    root_out: Vec<f64>,
    sampling: Option<ChanceSampling>,
    rng: u32,
    cycle: Vec<u8>,
    /// While `node_values` runs: where each kept node's values go.
    rec: Option<Recording>,
}

/// Per action node and player, where its values start in `buf` (`NONE_AT`
/// where none are kept); `node_values` fills it.
#[derive(Debug, Default)]
struct Recording {
    off: Vec<usize>,
    buf: Vec<f64>,
}

const NONE_AT: usize = usize::MAX;

#[derive(Debug, Clone, Copy)]
struct RecRaw {
    off: *const usize,
    buf: *mut f64,
}

// SAFETY: as `Raw`: a walk writes only the blocks of the nodes it owns.
unsafe impl Send for RecRaw {}
unsafe impl Sync for RecRaw {}

/// Each player's EV per hand at the action nodes `node_values` kept, under
/// the average profile.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct NodeValues {
    /// `(node, player)` to its values: the actor's per action
    /// (`[action][hand]`), every other player still in at the node
    /// (`[hand]`). A folded player has none.
    pub values: std::collections::HashMap<(usize, usize), Vec<f64>>,
    /// Each player's EV of the game (as `values`).
    pub root: Vec<f64>,
}

impl NodeValues {
    #[must_use]
    pub fn get(&self, node: usize, player: usize) -> Option<&[f64]> {
        self.values.get(&(node, player)).map(Vec::as_slice)
    }
}

impl std::fmt::Debug for MultiSolver {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("MultiSolver")
            .field("iterations", &self.iterations)
            .field("storage", &self.storage)
            .field("threads", &self.workers.len())
            .finish_non_exhaustive()
    }
}

/// Bytes a solve of a tree with these counts takes, before building it: the
/// game (nodes, labels, strengths), the flat tree, the storage, the slots and
/// the scratch. `hands` is each player's hand count.
#[must_use]
pub fn memory_estimate(
    counts: &TreeCounts,
    hands: &[usize],
    storage: Storage,
    threads: usize,
) -> u64 {
    let players = hands.len();
    let max_hands = hands.iter().copied().max().unwrap_or(1).max(1);
    let total_hands: usize = hands.iter().sum();
    let nodes = counts.nodes as u64;
    let edges = counts.edges as u64;
    // `MultiGame::nodes`: the enum, each child's index, label (heap string)
    // and card, as allocated.
    let game_nodes = nodes * std::mem::size_of::<Node>() as u64 + edges * (8 + 24 + 16 + 1);
    let boards = counts.boards as u64 * (total_hands as u64 * (8 + 12) + 64);
    let flat = nodes * 11 + edges * 9 + counts.terminals as u64 * 40 + counts.actions as u64 * 16;
    let store = counts.entries * storage.entry_bytes()
        + if storage == Storage::I16 {
            counts.actions as u64 * 8
        } else {
            0
        };
    // Slots: generously, every chance node of the first street splits.
    let slots = (counts.chance as u64).min(4096) * 52 * (max_hands as u64 * 8) / 8
        + (counts.chance as u64).min(4096) * (players * max_hands) as u64 * 8 / 8;
    let slab = counts.max_children.max(1) * max_hands;
    let depth = 64;
    let scratch = (threads as u64 + 1)
        * Scratch::bytes(depth, slab, max_hands, storage == Storage::F64) as u64;
    game_nodes + boards + flat + store + slots + scratch
}

impl MultiSolver {
    /// # Panics
    /// When the thread pool cannot be built.
    #[must_use]
    pub fn new(game: MultiGame, params: DcfrParams, config: MultiConfig) -> Self {
        let players = game.players;
        let mut n = [0; MAX_PLAYERS];
        for p in 0..players {
            n[p] = game.hands[p].len();
        }
        let flat = Flat::new(&game);
        let tables = Tables::new(&game);
        let max_hands = n.iter().copied().max().unwrap_or(1).max(1);
        let slab = flat.max_children.max(1) * max_hands;
        let entries = *flat.offset.last().unwrap_or(&0) as usize;
        let actions = flat.offset.len().saturating_sub(1);

        // Split chance nodes: no chance node above them.
        let mut split_slot = vec![NONE; flat.kind.len()];
        let mut slots = Vec::new();
        let (mut results_len, mut reach_len) = (0, 0);
        let mut stack = vec![flat.root];
        while let Some(node) = stack.pop() {
            match flat.kind[node] {
                CHANCE => {
                    split_slot[node] = slots.len() as u32;
                    slots.push(Slot {
                        node: node as u32,
                        results: results_len,
                        reach: reach_len,
                    });
                    results_len += usize::from(flat.count[node]) * max_hands;
                    reach_len += MAX_PLAYERS * max_hands;
                }
                ACTION => {
                    for e in flat.edges(node) {
                        stack.push(flat.children[e] as usize);
                    }
                }
                _ => {}
            }
        }
        // Subtree sizes below split edges, for the task order.
        let mut task_weight = vec![0_u32; flat.children.len()];
        {
            let mut size = vec![1_u32; flat.kind.len()];
            let mut order = Vec::with_capacity(flat.kind.len());
            let mut st = vec![flat.root];
            while let Some(node) = st.pop() {
                order.push(node);
                for e in flat.edges(node) {
                    st.push(flat.children[e] as usize);
                }
            }
            for &node in order.iter().rev() {
                let mut s = 1_u32;
                for e in flat.edges(node) {
                    s = s.saturating_add(size[flat.children[e] as usize]);
                }
                size[node] = s;
            }
            for slot in &slots {
                for e in flat.edges(slot.node as usize) {
                    task_weight[e] = size[flat.children[e] as usize];
                }
            }
        }
        let mut holding = Vec::with_capacity(players);
        for p in 0..players {
            let mut by_card = vec![Vec::new(); 53];
            for (h, cards) in tables.cards[p].iter().enumerate() {
                for &c in cards {
                    if usize::from(c) < 52 {
                        by_card[usize::from(c)].push(h as u32);
                    }
                }
            }
            holding.push(by_card);
        }
        let threads = config.threads.max(1);
        let edge_count = flat.children.len();
        let depth = flat.depth;
        let sh = Shared {
            players,
            n,
            flat,
            tables,
            split_slot,
            slots,
            task_weight,
            max_hands,
            holding,
            groups: config.sampling.map_or(1, |c| c.groups.clamp(1, 16) as u8),
            card_group: std::array::from_fn(|c| {
                let g = config.sampling.map_or(1, |c| c.groups.clamp(1, 16)) as usize;
                (((c >> 2) + (c & 3)) % g) as u8
            }),
        };
        let pool = (threads > 1).then(|| {
            rayon::ThreadPoolBuilder::new()
                .num_threads(threads)
                .build()
                .expect("thread pool")
        });
        // The card sums in f64 for f64 storage, else in f32.
        let exact = config.storage == Storage::F64;
        let workers = (0..threads)
            .map(|_| Mutex::new(Scratch::new(depth, slab, max_hands, exact)))
            .collect();
        let mut solver = Self {
            st: Store::new(config.storage, entries, actions),
            storage: config.storage,
            params,
            iterations: 0,
            norm: 0.0,
            scratch: Scratch::new(depth, slab, max_hands, exact),
            workers,
            pool,
            slots: Slots {
                results: vec![0.0; results_len],
                valid: vec![0; edge_count],
                reach: vec![0.0; reach_len],
            },
            tasks: Vec::new(),
            root_out: vec![0.0; max_hands],
            sampling: config.sampling,
            rng: config.sampling.and_then(|c| c.seed).unwrap_or(0x5a17),
            cycle: Vec::new(),
            rec: None,
            sh,
            game,
        };
        solver.norm = solver.root_norm();
        solver
    }

    #[must_use]
    pub fn game(&self) -> &MultiGame {
        &self.game
    }

    #[must_use]
    pub fn storage(&self) -> Storage {
        self.storage
    }

    #[must_use]
    pub fn threads(&self) -> usize {
        self.workers.len()
    }

    /// Strategy entries (regrets), for sizing.
    #[must_use]
    pub fn entries(&self) -> u64 {
        *self.sh.flat.offset.last().unwrap_or(&0)
    }

    /// The tree's counts (as `count` gives them before building).
    #[must_use]
    pub fn counts(&self) -> TreeCounts {
        let (actions, chance, terminals) = self.game.counts();
        TreeCounts {
            nodes: self.game.nodes.len(),
            actions,
            chance,
            terminals,
            edges: self.sh.flat.children.len(),
            entries: self.entries(),
            boards: self.game.boards.len(),
            max_children: self.sh.flat.max_children,
        }
    }

    /// Bytes this solver holds: the game, the flat tree, the tables, the
    /// storage, the slots and the scratch.
    #[must_use]
    pub fn bytes(&self) -> u64 {
        let counts = self.counts();
        let game_nodes = counts.nodes as u64 * std::mem::size_of::<Node>() as u64
            + counts.edges as u64 * (8 + 24 + 16 + 1);
        let strengths: usize = self
            .game
            .strength
            .iter()
            .map(|b| b.iter().map(|p| p.len() * 8 + 24).sum::<usize>())
            .sum();
        let slab = self.sh.flat.max_children.max(1) * self.sh.max_hands;
        let scratch = (self.workers.len() + 1)
            * Scratch::bytes(
                self.sh.flat.depth,
                slab,
                self.sh.max_hands,
                self.storage == Storage::F64,
            );
        let slots =
            self.slots.results.len() * 8 + self.slots.valid.len() + self.slots.reach.len() * 8;
        game_nodes
            + (strengths
                + self.sh.flat.bytes()
                + self.sh.tables.bytes()
                + self.st.bytes()
                + slots
                + scratch) as u64
    }

    /// The weight of every compatible deal at the root.
    fn root_norm(&mut self) -> f64 {
        let sh = &self.sh;
        let reach: [&[f64]; MAX_PLAYERS] = std::array::from_fn(|x| {
            if x < sh.players {
                self.game.hands[x].weights.as_slice()
            } else {
                &[][..]
            }
        });
        let lists: [&[u32]; MAX_PLAYERS] = std::array::from_fn(|x| {
            if x < sh.players {
                sh.tables.all[x].as_slice()
            } else {
                &[][..]
            }
        });
        let n = sh.n[0];
        let out = &mut self.root_out[..n];
        Terms::new(true).compatible(&sh.tables, lists, 0, reach, 1.0, out);
        let w = &self.game.hands[0].weights;
        out.iter().zip(w).map(|(x, w)| x * w).sum()
    }

    /// Runs `count` iterations.
    pub fn iterate(&mut self, count: u32) {
        let DcfrParams { alpha, beta, gamma } = self.params;
        for _ in 0..count {
            self.iterations += 1;
            let t = f64::from(self.iterations);
            let pa = (t - 1.0).powf(alpha);
            let pb = (t - 1.0).powf(beta);
            let groups = self.sh.groups;
            let sampling = groups > 1
                && self
                    .sampling
                    .is_some_and(|c| c.until.is_none_or(|u| self.iterations <= u));
            let group = if sampling {
                if self.cycle.is_empty() {
                    self.cycle = shuffled(groups, &mut self.rng);
                }
                self.cycle.pop().unwrap_or(0)
            } else {
                groups
            };
            for p in 0..self.sh.players {
                // A player out at the root has no decision to learn.
                if self.game.root_live & (1 << p) == 0 {
                    continue;
                }
                self.traverse(Pass {
                    trav: p,
                    mode: Mode::Cfr,
                    d_pos: pa / (pa + 1.0),
                    d_neg: pb / (pb + 1.0),
                    w_strat: t.powf(gamma),
                    group,
                });
            }
        }
    }

    /// The average strategy at an action node, `[action][hand]`.
    #[must_use]
    pub fn average(&self, node: usize) -> Vec<f64> {
        let f = &self.sh.flat;
        if f.kind[node] != ACTION {
            return Vec::new();
        }
        let a = usize::from(f.who[node]);
        let k = usize::from(f.count[node]);
        let n = self.sh.n[a];
        let ai = f.index[node] as usize;
        let off = f.offset[ai] as usize;
        let mut buf = vec![0.0; k * n];
        let mut out = vec![0.0; k * n];
        let mut sum = vec![0.0; n];
        // SAFETY: a read of the node's block; `&self` keeps writers out.
        unsafe {
            let raw = Raw {
                storage: self.storage,
                r64: self.st.r64.as_ptr().cast_mut(),
                s64: self.st.s64.as_ptr().cast_mut(),
                r32: self.st.r32.as_ptr().cast_mut(),
                s32: self.st.s32.as_ptr().cast_mut(),
                r16: self.st.r16.as_ptr().cast_mut(),
                s16: self.st.s16.as_ptr().cast_mut(),
                r_scale: self.st.r_scale.as_ptr().cast_mut(),
                s_scale: self.st.s_scale.as_ptr().cast_mut(),
            };
            raw.load_sums(ai, off, &mut buf);
        }
        normalise(&buf, k, n, &mut out, &mut sum);
        out
    }

    fn root_value(&mut self, p: usize, mode: Mode) -> f64 {
        if self.game.root_live & (1 << p) == 0 {
            // Out at the root: it loses what it put in, whatever follows.
            return -folder_loss(&self.game, self.game.root, p);
        }
        self.traverse(Pass {
            trav: p,
            mode,
            d_pos: 0.0,
            d_neg: 0.0,
            w_strat: 0.0,
            group: self.sh.groups,
        });
        let w = &self.game.hands[p].weights;
        let n = self.sh.n[p];
        let v: f64 = self.root_out[..n].iter().zip(w).map(|(x, w)| x * w).sum();
        if self.norm > 0.0 { v / self.norm } else { 0.0 }
    }

    /// Each player's expected value under the average profile.
    pub fn values(&mut self) -> Vec<f64> {
        (0..self.sh.players)
            .map(|p| self.root_value(p, Mode::Eval))
            .collect()
    }

    /// NashConv of the average profile.
    pub fn nash_conv(&mut self) -> NashConv {
        let values = self.values();
        // A player out at the root has nothing to change: it gains nothing.
        let gains: Vec<f64> = (0..self.sh.players)
            .map(|p| {
                if self.game.root_live & (1 << p) == 0 {
                    0.0
                } else {
                    (self.root_value(p, Mode::Best) - values[p]).max(0.0)
                }
            })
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

    /// Who is still in at every node (a bit per player): everyone in at the
    /// root (`MultiGame::root_live`), less each player that folded on the way.
    #[must_use]
    pub fn live(&self) -> Vec<u8> {
        let f = &self.sh.flat;
        let mut live = vec![0_u8; f.kind.len()];
        live[f.root] = self.game.root_live;
        let mut stack = vec![f.root];
        while let Some(node) = stack.pop() {
            for e in f.edges(node) {
                let child = f.children[e] as usize;
                live[child] = if f.fold[e] == NONE {
                    live[node]
                } else {
                    live[node] & !(1 << f.who[node])
                };
                stack.push(child);
            }
        }
        live
    }

    /// Each player's EV per hand at the action nodes `keep` selects (indexed
    /// by node), under the average profile: the actor's per action, every
    /// other player still in at the node. An EV is net chips from the root
    /// given that the hand is held here: the counterfactual value over the
    /// weight of the opponents' deals compatible with it, 0 where there is
    /// none (a node no opponent's range reaches is never walked: all 0).
    /// One evaluation walk per player.
    ///
    /// # Panics
    /// When `keep` is not one flag per node.
    pub fn node_values(&mut self, keep: &[bool]) -> NodeValues {
        let f = &self.sh.flat;
        assert_eq!(keep.len(), f.kind.len(), "one flag per node");
        let live = self.live();
        let players = self.sh.players;
        let actions = f.offset.len().saturating_sub(1);
        let mut off = vec![NONE_AT; actions * MAX_PLAYERS];
        let mut len = 0;
        let mut kept = Vec::new();
        for (node, &k) in keep.iter().enumerate() {
            if !k || f.kind[node] != ACTION {
                continue;
            }
            let ai = f.index[node] as usize;
            let a = usize::from(f.who[node]);
            for p in 0..players {
                let size = if p == a {
                    usize::from(f.count[node]) * self.sh.n[p]
                } else if live[node] & (1 << p) != 0 {
                    self.sh.n[p]
                } else {
                    continue;
                };
                off[ai * MAX_PLAYERS + p] = len;
                kept.push((node, p, len, size));
                len += size;
            }
        }
        self.rec = Some(Recording {
            off,
            buf: vec![0.0; len],
        });
        let root = (0..players)
            .map(|p| self.root_value(p, Mode::Eval))
            .collect();
        let rec = self.rec.take().unwrap_or_default();
        NodeValues {
            root,
            values: kept
                .into_iter()
                .map(|(node, p, at, size)| ((node, p), rec.buf[at..at + size].to_vec()))
                .collect(),
        }
    }

    /// One traversal from the root into `root_out`.
    fn traverse(&mut self, pass: Pass) {
        let rec = self.rec.as_mut().map(|r| RecRaw {
            off: r.off.as_ptr(),
            buf: r.buf.as_mut_ptr(),
        });
        let raw = self.st.raw(self.storage);
        let sraw = SlotRaw {
            results: self.slots.results.as_mut_ptr(),
            valid: self.slots.valid.as_mut_ptr(),
            reach: self.slots.reach.as_mut_ptr(),
        };
        let sh = &self.sh;
        let walker = Walker {
            sh,
            raw,
            slots: sraw,
            ps: pass,
            rec,
        };
        let reach0: [&[f64]; MAX_PLAYERS] = std::array::from_fn(|x| {
            if x < sh.players {
                self.game.hands[x].weights.as_slice()
            } else {
                &[][..]
            }
        });
        let scratch = &mut self.scratch;
        // 1. Collect the split nodes' reach and the tasks.
        let tasks = &mut self.tasks;
        tasks.clear();
        if !sh.slots.is_empty() {
            walker.collect(
                sh.flat.root,
                &mut scratch.levels,
                &mut scratch.sum,
                reach0,
                tasks,
            );
            // 2. Solve the subtrees, largest first, each worker taking the next.
            let f = &sh.flat;
            tasks.sort_unstable_by_key(|&(slot, edge)| {
                let e = f.first[sh.slots[slot as usize].node as usize] as usize + edge as usize;
                (std::cmp::Reverse(sh.task_weight[e]), slot, edge)
            });
            let tasks = &*tasks;
            let next = AtomicUsize::new(0);
            let work = |worker: &Mutex<Scratch>| {
                let mut guard = match worker.lock() {
                    Ok(g) => g,
                    Err(poisoned) => poisoned.into_inner(),
                };
                loop {
                    let k = next.fetch_add(1, Ordering::Relaxed);
                    let Some(&(slot, edge)) = tasks.get(k) else {
                        break;
                    };
                    walker.task(slot as usize, edge as usize, &mut guard);
                }
            };
            match &self.pool {
                Some(pool) => pool.scope(|scope| {
                    for worker in &self.workers {
                        scope.spawn(|_| work(worker));
                    }
                }),
                None => work(&self.workers[0]),
            }
        }
        // 3. Back up (the whole walk when nothing splits).
        let n = sh.n[pass.trav];
        walker.walk(
            sh.flat.root,
            &mut scratch.levels,
            &mut scratch.term,
            &mut scratch.sum,
            reach0,
            &mut self.root_out[..n],
            true,
        );
    }
}

/* ---------------------------------------------------------------- walk - */

struct Walker<'a> {
    sh: &'a Shared,
    raw: Raw,
    slots: SlotRaw,
    ps: Pass,
    rec: Option<RecRaw>,
}

impl Walker<'_> {
    /// `node_values`: the traverser's values at a kept node (`k` blocks of
    /// `[hand]` counterfactual values), each over the weight of the
    /// opponents' deals compatible with the hand.
    fn record(&self, node: usize, term: &mut Terms, reach: [&[f64]; MAX_PLAYERS], cfv: &[f64]) {
        let Some(rec) = self.rec else {
            return;
        };
        if self.ps.mode != Mode::Eval {
            return;
        }
        let sh = self.sh;
        let p = self.ps.trav;
        let ai = sh.flat.index[node] as usize;
        // SAFETY: `off` has a slot per action node and player, read only.
        let at = unsafe { *rec.off.add(ai * MAX_PLAYERS + p) };
        if at == NONE_AT {
            return;
        }
        let n = sh.n[p];
        let mut norm = vec![0.0; n];
        let lists: [&[u32]; MAX_PLAYERS] = std::array::from_fn(|x| {
            if x < sh.players {
                sh.tables.all[x].as_slice()
            } else {
                &[][..]
            }
        });
        term.compatible(&sh.tables, lists, p, reach, 1.0, &mut norm);
        // SAFETY: this node's block for p, written by this walk alone.
        let out = unsafe { block(rec.buf, at, cfv.len()) };
        for (k, (o, &v)) in out.iter_mut().zip(cfv).enumerate() {
            let w = norm[k % n];
            *o = if w > 0.0 { v / w } else { 0.0 };
        }
    }

    fn opponents_reach(&self, reach: &[&[f64]; MAX_PLAYERS]) -> bool {
        (0..self.sh.players)
            .filter(|&q| q != self.ps.trav)
            .all(|q| reach[q].iter().any(|&x| x != 0.0))
    }

    /// The acting player's strategy at an action node (`[action][hand]`):
    /// regret matched while solving, else the average.
    fn strategy(
        &self,
        node: usize,
        k: usize,
        m: usize,
        buf: &mut [f64],
        strat: &mut [f64],
        sum: &mut [f64],
    ) {
        let f = &self.sh.flat;
        let ai = f.index[node] as usize;
        let off = f.offset[ai] as usize;
        let buf = &mut buf[..k * m];
        // SAFETY: the node's block; only its owner writes it, later.
        unsafe {
            if self.ps.mode == Mode::Cfr {
                self.raw.load_regrets(ai, off, buf);
                regret_match(buf, k, m, strat, sum);
            } else {
                self.raw.load_sums(ai, off, buf);
                normalise(buf, k, m, strat, sum);
            }
        }
    }

    /// Step 1: the reach at every split node, and the tasks below them.
    fn collect(
        &self,
        node: usize,
        levels: &mut [Level],
        sum: &mut [f64],
        reach: [&[f64]; MAX_PLAYERS],
        tasks: &mut Vec<(u32, u32)>,
    ) {
        let sh = self.sh;
        let f = &sh.flat;
        match f.kind[node] {
            TERMINAL => {}
            CHANCE => {
                let slot = sh.split_slot[node];
                debug_assert!(slot != NONE, "a chance node above the split");
                let s = sh.slots[slot as usize];
                for x in 0..sh.players {
                    let m = sh.n[x];
                    // SAFETY: this slot's reach, written only here.
                    unsafe { block(self.slots.reach, s.reach + x * sh.max_hands, m) }
                        .copy_from_slice(&reach[x][..m]);
                }
                for e in 0..usize::from(f.count[node]) {
                    tasks.push((slot, e as u32));
                }
            }
            _ => {
                let a = usize::from(f.who[node]);
                let k = usize::from(f.count[node]);
                let m = sh.n[a];
                let start = f.first[node] as usize;
                let Some((lvl, deeper)) = levels.split_first_mut() else {
                    return;
                };
                self.strategy(node, k, m, &mut lvl.buf, &mut lvl.strat, sum);
                let own = a == self.ps.trav;
                for c in 0..k {
                    let nr = &mut lvl.reach[..m];
                    let mut any = false;
                    for j in 0..m {
                        let v = reach[a][j] * lvl.strat[c * m + j];
                        nr[j] = v;
                        any |= v != 0.0;
                    }
                    if !own && !any || own && f.fold[start + c] != NONE {
                        continue;
                    }
                    let mut next = reach;
                    // The traverser's own reach only weighs its average, while solving.
                    if !own || self.ps.mode == Mode::Cfr {
                        next[a] = &lvl.reach[..m];
                    }
                    self.collect(f.children[start + c] as usize, deeper, sum, next, tasks);
                }
            }
        }
    }

    /// Step 2: one split node's edge, on a worker.
    fn task(&self, slot: usize, edge: usize, scratch: &mut Scratch) {
        let sh = self.sh;
        let f = &sh.flat;
        let s = sh.slots[slot];
        let node = s.node as usize;
        let e = f.first[node] as usize + edge;
        let card = f.edge_card[e];
        let Some((lvl, deeper)) = scratch.levels.split_first_mut() else {
            return;
        };
        let mh = sh.max_hands;
        for x in 0..sh.players {
            let m = sh.n[x];
            // SAFETY: the slot's reach is only read in step 2.
            let from = unsafe { block(self.slots.reach, s.reach + x * mh, m) };
            let to = &mut lvl.reach[x * mh..x * mh + m];
            to.copy_from_slice(from);
            for &h in &sh.holding[x][usize::from(card)] {
                to[h as usize] = 0.0;
            }
        }
        let reach: [&[f64]; MAX_PLAYERS] = std::array::from_fn(|x| {
            if x < sh.players {
                &lvl.reach[x * mh..x * mh + sh.n[x]]
            } else {
                &[][..]
            }
        });
        let any = self.opponents_reach(&reach);
        // SAFETY: this task's own flag and result block.
        unsafe {
            *self.slots.valid.add(e) = u8::from(any);
        }
        if !any {
            if self.ps.mode == Mode::Cfr {
                self.sums_only(
                    f.children[e] as usize,
                    deeper,
                    &mut scratch.sum,
                    reach[self.ps.trav],
                );
            }
            return;
        }
        let n = sh.n[self.ps.trav];
        let out = unsafe { block(self.slots.results, s.results + edge * mh, n) };
        self.walk(
            f.children[e] as usize,
            deeper,
            &mut scratch.term,
            &mut scratch.sum,
            reach,
            out,
            false,
        );
    }

    /// A subtree no opponent reaches this iteration: its values are all 0, so
    /// the walk skips it, but the traverser's decisions in it still get what
    /// a full walk gives them - their regrets discounted (plus 0 - 0) and
    /// their strategy sums the current strategy weighted by its own reach.
    /// Without it the average leaves out every iteration in which an
    /// opponent did not reach the node, and a solve stalls (a heads-up turn
    /// with raises at 0.9% of the pot, `two_seats_value_a_spot_as_the_heads_up_engine`).
    /// No terminal is evaluated.
    fn sums_only(&self, node: usize, levels: &mut [Level], sum: &mut [f64], own: &[f64]) {
        let sh = self.sh;
        let f = &sh.flat;
        let ps = &self.ps;
        let p = ps.trav;
        let n = sh.n[p];
        match f.kind[node] {
            TERMINAL => {}
            CHANCE => {
                let Some((lvl, deeper)) = levels.split_first_mut() else {
                    return;
                };
                // Sampled below the split, as `chance`.
                let sample = sh.split_slot[node] == NONE && ps.group < sh.groups;
                for e in f.edges(node) {
                    let card = f.edge_card[e];
                    if sample && sh.card_group[usize::from(card)] != ps.group {
                        continue;
                    }
                    let to = &mut lvl.reach[..n];
                    to.copy_from_slice(&own[..n]);
                    for &h in &sh.holding[p][usize::from(card)] {
                        to[h as usize] = 0.0;
                    }
                    self.sums_only(f.children[e] as usize, deeper, sum, &lvl.reach[..n]);
                }
            }
            _ => {
                let start = f.first[node] as usize;
                let k = usize::from(f.count[node]);
                if usize::from(f.who[node]) != p {
                    for c in 0..k {
                        self.sums_only(f.children[start + c] as usize, levels, sum, own);
                    }
                    return;
                }
                let Some((lvl, deeper)) = levels.split_first_mut() else {
                    return;
                };
                let ai = f.index[node] as usize;
                let off = f.offset[ai] as usize;
                let buf = &mut lvl.buf[..k * n];
                // SAFETY: the node's own block, owned by this walk.
                unsafe {
                    self.raw.load_regrets(ai, off, buf);
                    regret_match(buf, k, n, &mut lvl.strat, sum);
                    for r in buf.iter_mut() {
                        *r = if *r > 0.0 {
                            *r * ps.d_pos
                        } else {
                            *r * ps.d_neg
                        };
                    }
                    self.raw.store_regrets(ai, off, buf);
                    self.raw.load_sums(ai, off, buf);
                    for c in 0..k {
                        for i in 0..n {
                            buf[c * n + i] += ps.w_strat * own[i] * lvl.strat[c * n + i];
                        }
                    }
                    self.raw.store_sums(ai, off, buf);
                }
                for c in 0..k {
                    if f.fold[start + c] != NONE {
                        continue;
                    }
                    for i in 0..n {
                        lvl.reach[i] = own[i] * lvl.strat[c * n + i];
                    }
                    self.sums_only(f.children[start + c] as usize, deeper, sum, &lvl.reach[..n]);
                }
            }
        }
    }

    fn walk(
        &self,
        node: usize,
        levels: &mut [Level],
        term: &mut Terms,
        sum: &mut [f64],
        reach: [&[f64]; MAX_PLAYERS],
        out: &mut [f64],
        top: bool,
    ) {
        let sh = self.sh;
        let f = &sh.flat;
        match f.kind[node] {
            TERMINAL => {
                let t = &f.terms[f.index[node] as usize];
                term.evaluate(
                    &sh.tables,
                    t.live,
                    &t.contrib,
                    t.board,
                    self.ps.trav,
                    reach,
                    out,
                );
            }
            CHANCE => self.chance(node, levels, term, sum, reach, out, top),
            _ => self.action(node, levels, term, sum, reach, out, top),
        }
    }

    fn chance(
        &self,
        node: usize,
        levels: &mut [Level],
        term: &mut Terms,
        sum: &mut [f64],
        reach: [&[f64]; MAX_PLAYERS],
        out: &mut [f64],
        top: bool,
    ) {
        let sh = self.sh;
        let f = &sh.flat;
        let p = self.ps.trav;
        let n = sh.n[p];
        let slot = if top { sh.split_slot[node] } else { NONE };
        // Below the split, a sampled iteration walks one stratum, weighted up.
        let sample = slot == NONE && self.ps.group < sh.groups;
        let w = f.chance_weight[f.index[node] as usize]
            * if sample { f64::from(sh.groups) } else { 1.0 };
        let out = &mut out[..n];
        out.fill(0.0);
        let mine = &sh.tables.cards[p];
        let Some((lvl, deeper)) = levels.split_first_mut() else {
            return;
        };
        let mh = sh.max_hands;
        let start = f.first[node] as usize;
        for e in f.edges(node) {
            let card = f.edge_card[e];
            if sample && sh.card_group[usize::from(card)] != self.ps.group {
                continue;
            }
            let cfv: &[f64] = if slot == NONE {
                for x in 0..sh.players {
                    let m = sh.n[x];
                    let to = &mut lvl.reach[x * mh..x * mh + m];
                    to.copy_from_slice(&reach[x][..m]);
                    for &h in &sh.holding[x][usize::from(card)] {
                        to[h as usize] = 0.0;
                    }
                }
                let next: [&[f64]; MAX_PLAYERS] = std::array::from_fn(|x| {
                    if x < sh.players {
                        &lvl.reach[x * mh..x * mh + sh.n[x]]
                    } else {
                        &[][..]
                    }
                });
                if !self.opponents_reach(&next) {
                    if self.ps.mode == Mode::Cfr {
                        self.sums_only(f.children[e] as usize, deeper, sum, next[p]);
                    }
                    continue;
                }
                self.walk(
                    f.children[e] as usize,
                    deeper,
                    term,
                    sum,
                    next,
                    &mut lvl.cfv[..n],
                    false,
                );
                &lvl.cfv[..n]
            } else {
                // SAFETY: written by this edge's task in step 2.
                if unsafe { *self.slots.valid.add(e) } == 0 {
                    continue;
                }
                let s = sh.slots[slot as usize];
                unsafe { block(self.slots.results, s.results + (e - start) * mh, n) }
            };
            for i in 0..n {
                let [a, b] = mine[i];
                if a != card && b != card {
                    out[i] += w * cfv[i];
                }
            }
        }
    }

    fn action(
        &self,
        node: usize,
        levels: &mut [Level],
        term: &mut Terms,
        sum: &mut [f64],
        reach: [&[f64]; MAX_PLAYERS],
        out: &mut [f64],
        top: bool,
    ) {
        let sh = self.sh;
        let f = &sh.flat;
        let ps = &self.ps;
        let p = ps.trav;
        let n = sh.n[p];
        let a = usize::from(f.who[node]);
        let k = usize::from(f.count[node]);
        let m = sh.n[a];
        let start = f.first[node] as usize;
        let Some((lvl, deeper)) = levels.split_first_mut() else {
            return;
        };
        let out = &mut out[..n];

        if a == p {
            if ps.mode != Mode::Best {
                self.strategy(node, k, n, &mut lvl.buf, &mut lvl.strat, sum);
            }
            for c in 0..k {
                let loss = f.fold[start + c];
                if loss != NONE {
                    // The traverser folds: whatever the others do below, it
                    // loses what it put in, on every deal still possible.
                    let lists: [&[u32]; MAX_PLAYERS] = std::array::from_fn(|x| {
                        if x < sh.players {
                            sh.tables.all[x].as_slice()
                        } else {
                            &[][..]
                        }
                    });
                    term.compatible(
                        &sh.tables,
                        lists,
                        p,
                        reach,
                        -f.losses[loss as usize],
                        &mut lvl.cfv[c * n..(c + 1) * n],
                    );
                    continue;
                }
                let mut next = reach;
                if ps.mode == Mode::Cfr {
                    let nr = &mut lvl.reach[..n];
                    for i in 0..n {
                        nr[i] = reach[p][i] * lvl.strat[c * n + i];
                    }
                    next[p] = &lvl.reach[..n];
                }
                self.walk(
                    f.children[start + c] as usize,
                    deeper,
                    term,
                    sum,
                    next,
                    &mut lvl.cfv[c * n..(c + 1) * n],
                    top,
                );
            }
            let cfv = &lvl.cfv[..k * n];
            if ps.mode == Mode::Best {
                for i in 0..n {
                    let mut best = cfv[i];
                    for c in 1..k {
                        best = best.max(cfv[c * n + i]);
                    }
                    out[i] = best;
                }
                return;
            }
            let strat = &lvl.strat[..k * n];
            for i in 0..n {
                out[i] = strat[i] * cfv[i];
            }
            for c in 1..k {
                for i in 0..n {
                    out[i] += strat[c * n + i] * cfv[c * n + i];
                }
            }
            self.record(node, term, reach, cfv);
            if ps.mode == Mode::Cfr {
                let ai = f.index[node] as usize;
                let off = f.offset[ai] as usize;
                let buf = &mut lvl.buf[..k * n];
                // SAFETY: the node's own block, owned by this walk.
                unsafe {
                    // `buf` still holds the regrets `strategy` read.
                    let (d_pos, d_neg) = (ps.d_pos, ps.d_neg);
                    for c in 0..k {
                        for i in 0..n {
                            let r = buf[c * n + i];
                            buf[c * n + i] = (if r > 0.0 { r * d_pos } else { r * d_neg })
                                + cfv[c * n + i]
                                - out[i];
                        }
                    }
                    self.raw.store_regrets(ai, off, buf);
                    self.raw.load_sums(ai, off, buf);
                    let w = ps.w_strat;
                    let own = reach[p];
                    for c in 0..k {
                        for i in 0..n {
                            buf[c * n + i] += w * own[i] * strat[c * n + i];
                        }
                    }
                    self.raw.store_sums(ai, off, buf);
                }
            }
            return;
        }

        // An opponent's node.
        self.strategy(node, k, m, &mut lvl.buf, &mut lvl.strat, sum);
        out.fill(0.0);
        let merge = f.merge[f.index[node] as usize];
        let (mf, mc) = if merge == NONE {
            (usize::MAX, usize::MAX)
        } else {
            ((merge & 0xff) as usize, (merge >> 8) as usize)
        };
        if merge != NONE {
            // The fold leaves the traverser alone, the call shows down:
            // one sweep for both.
            let (rf, rc) = (&mut lvl.reach[..m], &mut lvl.buf[..m]);
            let mut any = false;
            for j in 0..m {
                rf[j] = reach[a][j] * lvl.strat[mf * m + j];
                rc[j] = reach[a][j] * lvl.strat[mc * m + j];
                any |= rf[j] != 0.0 || rc[j] != 0.0;
            }
            if any {
                let tf = &f.terms[f.index[f.children[start + mf] as usize] as usize];
                let tc = &f.terms[f.index[f.children[start + mc] as usize] as usize];
                term.fold_call(
                    &sh.tables,
                    (&tf.contrib, tf.board, tf.live),
                    (&tc.contrib, tc.board, tc.live),
                    p,
                    a,
                    reach,
                    &lvl.reach[..m],
                    &lvl.buf[..m],
                    &mut lvl.cfv[..n],
                );
                for i in 0..n {
                    out[i] += lvl.cfv[i];
                }
            }
        }
        for c in 0..k {
            if c == mf || c == mc {
                continue;
            }
            let mut any = false;
            {
                let nr = &mut lvl.reach[..m];
                for j in 0..m {
                    let v = reach[a][j] * lvl.strat[c * m + j];
                    nr[j] = v;
                    any |= v != 0.0;
                }
            }
            if !any {
                if ps.mode == Mode::Cfr {
                    self.sums_only(f.children[start + c] as usize, deeper, sum, reach[p]);
                }
                continue;
            }
            let mut next = reach;
            next[a] = &lvl.reach[..m];
            self.walk(
                f.children[start + c] as usize,
                deeper,
                term,
                sum,
                next,
                &mut lvl.cfv[..n],
                top,
            );
            for i in 0..n {
                out[i] += lvl.cfv[i];
            }
        }
        self.record(node, term, reach, out);
    }
}

/// Regret matching: `strat[a][h]` from `regrets[a][h]`.
fn regret_match(regrets: &[f64], k: usize, n: usize, strat: &mut [f64], sum: &mut [f64]) {
    let sum = &mut sum[..n];
    sum.fill(0.0);
    for a in 0..k {
        for i in 0..n {
            let r = regrets[a * n + i];
            if r > 0.0 {
                sum[i] += r;
            }
        }
    }
    let uniform = 1.0 / k as f64;
    for a in 0..k {
        for i in 0..n {
            let r = regrets[a * n + i];
            let s = sum[i];
            strat[a * n + i] = if s > 0.0 {
                if r > 0.0 { r / s } else { 0.0 }
            } else {
                uniform
            };
        }
    }
}

/// The average strategy from strategy sums.
fn normalise(sums: &[f64], k: usize, n: usize, strat: &mut [f64], sum: &mut [f64]) {
    let sum = &mut sum[..n];
    sum.fill(0.0);
    for a in 0..k {
        for i in 0..n {
            sum[i] += sums[a * n + i];
        }
    }
    let uniform = 1.0 / k as f64;
    for a in 0..k {
        for i in 0..n {
            let s = sum[i];
            strat[a * n + i] = if s > 0.0 {
                sums[a * n + i] / s
            } else {
                uniform
            };
        }
    }
}

#[inline]
fn round_half_up(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

/// int16 at the block's own scale; returns the scale.
fn encode_i16(values: &[f64], out: &mut [i16]) -> f64 {
    let mut max = 0.0_f64;
    for &v in values {
        max = max.max(v.abs());
    }
    if !(max > 0.0) || !max.is_finite() {
        out.fill(0);
        return 0.0;
    }
    let inv = 32767.0 / max;
    for (o, &v) in out.iter_mut().zip(values) {
        *o = round_half_up(v * inv) as i16;
    }
    max / 32767.0
}

/// uint16 for non-negative values; returns the scale.
fn encode_u16(values: &[f64], out: &mut [u16]) -> f64 {
    let mut max = 0.0_f64;
    for &v in values {
        max = max.max(v);
    }
    if !(max > 0.0) || !max.is_finite() {
        out.fill(0);
        return 0.0;
    }
    let inv = 65535.0 / max;
    for (o, &v) in out.iter_mut().zip(values) {
        *o = if v > 0.0 {
            round_half_up(v * inv) as u16
        } else {
            0
        };
    }
    max / 65535.0
}

/* ----------------------------------------------------------------- run - */

/// When a run stops (docs/MULTIWAY.md §3.4).
#[derive(Debug, Clone, Copy, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct MultiRunOptions {
    /// Stop at this NashConv, % of the pot.
    pub target_percent: f64,
    pub max_iterations: u32,
    /// Measure every this many iterations (a measurement costs about two).
    pub check_every: u32,
    /// The first measurement (default: `check_every`).
    pub check_from: Option<u32>,
    /// Plateau: stop when this many iterations passed with less than
    /// `plateau_gain` relative improvement; 0 never stops on a plateau.
    pub plateau_window: u32,
    pub plateau_gain: f64,
}

impl Default for MultiRunOptions {
    fn default() -> Self {
        Self {
            target_percent: 1.0,
            max_iterations: 1000,
            check_every: 20,
            check_from: None,
            plateau_window: 60,
            plateau_gain: 0.05,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MultiStoppedBy {
    Target,
    Plateau,
    MaxIterations,
    Cancelled,
}

/// What a run reports after each iteration and each measurement.
#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiProgress {
    pub iteration: u32,
    /// NashConv in % of the pot at the last measurement; none before the first.
    pub percent_pot: Option<f64>,
    pub elapsed_s: f64,
    /// Seconds to the target, once two measurements show the figure falling.
    pub eta_s: Option<f64>,
    pub memory_bytes: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MultiRunResult {
    pub iterations: u32,
    /// The last measurement (none when cancelled before the first).
    pub nash_conv: Option<NashConv>,
    pub stopped_by: MultiStoppedBy,
    pub elapsed_s: f64,
    /// Every measurement: (iteration, % of the pot).
    pub history: Vec<(u32, f64)>,
}

/// Whether the figure stopped falling: the best of the last `window`
/// iterations is not `gain` below the best before them.
#[must_use]
pub fn plateaued(history: &[(u32, f64)], window: u32, gain: f64) -> bool {
    let Some(&(now, _)) = history.last() else {
        return false;
    };
    if window == 0 || now < window {
        return false;
    }
    let cut = now - window;
    let before = history
        .iter()
        .filter(|(t, _)| *t <= cut)
        .map(|&(_, v)| v)
        .fold(f64::INFINITY, f64::min);
    if !before.is_finite() {
        return false;
    }
    let recent = history
        .iter()
        .filter(|(t, _)| *t > cut)
        .map(|&(_, v)| v)
        .fold(f64::INFINITY, f64::min);
    recent > before * (1.0 - gain)
}

/// Iterations at which the figure reaches `target`, fitting a power law
/// through the last measurements; none while it does not fall.
#[must_use]
pub fn iterations_to(history: &[(u32, f64)], target: f64) -> Option<f64> {
    let len = history.len();
    if len < 2 {
        return None;
    }
    let (t1, p1) = history[len.saturating_sub(3)];
    let (t2, p2) = history[len - 1];
    if t2 <= t1 || !(p1 > p2) || !(p2 > 0.0) || !(target > 0.0) {
        return None;
    }
    if p2 <= target {
        return Some(f64::from(t2));
    }
    let k = (p1 / p2).ln() / (f64::from(t2) / f64::from(t1)).ln();
    (k > 0.0).then(|| f64::from(t2) * (p2 / target).powf(1.0 / k))
}

impl MultiSolver {
    /// Iterates until the target, a plateau, the cap or `cancel`, reporting
    /// progress after each iteration and each measurement.
    pub fn run(
        &mut self,
        options: &MultiRunOptions,
        mut on_progress: impl FnMut(&MultiProgress),
        cancel: &AtomicBool,
    ) -> MultiRunResult {
        let started = Instant::now();
        let memory_bytes = self.bytes();
        let every = options.check_every.max(1);
        let from = options.check_from.unwrap_or(every).max(1);
        let max = options.max_iterations;
        let mut history: Vec<(u32, f64)> = Vec::new();
        let mut last: Option<NashConv> = None;
        let first_iteration = self.iterations;
        let progress = |solver: &Self, history: &[(u32, f64)], last: &Option<NashConv>| {
            let elapsed_s = started.elapsed().as_secs_f64();
            let done = solver.iterations.saturating_sub(first_iteration);
            let eta_s = iterations_to(history, options.target_percent).and_then(|t| {
                (done > 0).then(|| {
                    let left = t.min(f64::from(max)) - f64::from(solver.iterations);
                    left.max(0.0) * elapsed_s / f64::from(done)
                })
            });
            MultiProgress {
                iteration: solver.iterations,
                percent_pot: last.as_ref().map(|n| n.percent_pot),
                elapsed_s,
                eta_s,
                memory_bytes,
            }
        };
        let stop =
            |solver: &Self, last: Option<NashConv>, by, history: Vec<(u32, f64)>| MultiRunResult {
                iterations: solver.iterations,
                nash_conv: last,
                stopped_by: by,
                elapsed_s: started.elapsed().as_secs_f64(),
                history,
            };
        while self.iterations < max {
            let next = if self.iterations < from {
                from
            } else {
                self.iterations + every
            };
            let step = next.min(max) - self.iterations;
            for _ in 0..step {
                if cancel.load(Ordering::Relaxed) {
                    return stop(self, last, MultiStoppedBy::Cancelled, history);
                }
                self.iterate(1);
                on_progress(&progress(self, &history, &last));
            }
            if cancel.load(Ordering::Relaxed) {
                return stop(self, last, MultiStoppedBy::Cancelled, history);
            }
            let nc = self.nash_conv();
            history.push((self.iterations, nc.percent_pot));
            let pct = nc.percent_pot;
            last = Some(nc);
            on_progress(&progress(self, &history, &last));
            if pct <= options.target_percent {
                return stop(self, last, MultiStoppedBy::Target, history);
            }
            if plateaued(&history, options.plateau_window, options.plateau_gain) {
                return stop(self, last, MultiStoppedBy::Plateau, history);
            }
        }
        if last.is_none() {
            let nc = self.nash_conv();
            history.push((self.iterations, nc.percent_pot));
            last = Some(nc);
        }
        let by = if last
            .as_ref()
            .is_some_and(|n| n.percent_pot <= options.target_percent)
        {
            MultiStoppedBy::Target
        } else {
            MultiStoppedBy::MaxIterations
        };
        stop(self, last, by, history)
    }
}

/// mulberry32, as the heads-up engine seeds its sampling order.
fn mulberry32(state: &mut u32) -> f64 {
    *state = state.wrapping_add(0x6d2b_79f5);
    let mut t = *state;
    t = (t ^ (t >> 15)).wrapping_mul(t | 1);
    t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
    f64::from(t ^ (t >> 14)) / 4_294_967_296.0
}

/// The strata in a random order, to be popped one per iteration.
fn shuffled(count: u8, rng: &mut u32) -> Vec<u8> {
    let mut out: Vec<u8> = (0..count).collect();
    for k in (1..usize::from(count)).rev() {
        let j = (mulberry32(rng) * (k as f64 + 1.0)).floor() as usize;
        out.swap(k, j);
    }
    out
}
