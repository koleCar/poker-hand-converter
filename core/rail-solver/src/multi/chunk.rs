//! The stored form of a multiway solve (docs/MULTIWAY.md §5 M3): a chunk the
//! app keeps (a `node_locks` row's `result`, a `.railsolve` entry) and the
//! web library decodes (`web/src/lib/solver/multiway.ts`).
//!
//! The envelope is the flop library chunk's (`flopLibrary.ts`) with its own
//! magic, so every heads-up reader refuses it at the first four bytes:
//!
//! ```text
//! 0   "RMWY"            magic
//! 4   u16 1             layout revision
//! 6   u16 P             players (2 or 3): readable before the header is
//! 8   u32 H             header length
//! 12  H bytes           header: UTF-8 JSON (`MultiChunkHeader`)
//!     pad to 4
//!     per seat: u16[n]  combo index of each hand (each padded to 4)
//!     per seat: f32[n]  initial weights
//!     per action node, in node order:
//!       u16[k*n_a]      the actor's average strategy `[action][hand]`,
//!                       1/65535 (renormalised on decode), padded to 4
//!       f32 s, i16[k*n_a]   the actor's EV per action and hand, `q * s`
//!                       (s = max |EV| / 32767), padded to 4
//!       per other seat still in, in seat order:
//!         f32 s, i16[n] its EV per hand at the node, padded to 4
//! ```
//!
//! Nodes are in pre-order from the root (node 0); the header leaves out
//! what a decoder derives (a node's parent, a deal's cards when they are
//! every card off the board in card order). An EV is net chips from
//! the root given the hand is held at the node (the heads-up chunk's
//! convention). Ranges are not stored: a seat's reach at a node is its
//! initial weight times its own strategy along the path, the hands holding a
//! dealt card removed. Only the first `streets` streets are stored: a deal
//! below them is listed with no children (`children: []`), its subtree
//! re-solved when wanted.

use std::fmt;

use crate::betting::BetMenu;
use crate::cards::{card_code, combo_index};
use crate::cfr::DcfrParams;
use crate::tree::Rake;

use super::game::{MAX_PLAYERS, MultiGame, NO_CARD, Node};
use super::solver::{MultiRunResult, MultiSolver, MultiStoppedBy, Storage};
use super::spot::MultiSpotInput;

pub const MULTIWAY_MAGIC: [u8; 4] = *b"RMWY";
pub const MULTIWAY_LAYOUT: u16 = 1;
/// The header's `version`: changes with the header or the layout.
pub const MULTIWAY_VERSION: &str = "multiway/1";

const STREETS: [&str; 3] = ["flop", "turn", "river"];

/// Why bytes are not a multiway chunk this build reads.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MultiChunkError(pub String);

impl fmt::Display for MultiChunkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for MultiChunkError {}

const fn minus_one() -> i64 {
    -1
}

fn fail<T>(message: impl Into<String>) -> Result<T, MultiChunkError> {
    Err(MultiChunkError(message.into()))
}

/// The tree a chunk was solved with: what a re-solve of a deal below the
/// stored streets needs besides the ranges (`MultiSpotInput`'s fields).
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiChunkTree {
    /// Per street from the root's, a menu per seat.
    pub menus: Vec<Vec<BetMenu>>,
    pub raise_caps: Vec<u32>,
    pub all_in_threshold: f64,
    pub min_bet: f64,
}

/// One node of the stored tree.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiChunkNode {
    /// `"action"` or `"chance"`.
    pub kind: String,
    /// The seat acting; -1 for a chance node.
    pub player: i32,
    /// The street of the decision, or the street a chance node's card starts.
    pub street: String,
    /// Chunk index of the parent, -1 at the root, and which of its edges:
    /// not stored (the children say it), filled on decode.
    #[serde(skip, default = "minus_one")]
    pub parent: i64,
    #[serde(skip, default = "minus_one")]
    pub parent_edge: i64,
    /// An action node's labels (`F`, `X`, `C`, `B6.6`, `R20`, `A97.5`: a
    /// bet's street total).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub labels: Vec<String>,
    /// A chance node's cards, their codes run together (`"2s2h2d…"`).
    /// Stored only when they are not every card off the board in card order
    /// (they always are today); filled on decode.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub cards: String,
    /// Chunk index of each edge's node; -1 where the edge ends the hand. A
    /// chance node below the stored streets has none (`[]`).
    pub children: Vec<i64>,
    /// What each seat has put in since the root.
    pub contrib: Vec<f64>,
    /// Who is still in, a bit per seat.
    pub live: u8,
}

/// Everything that is not per hand.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiChunkHeader {
    pub version: String,
    pub players: usize,
    /// Seat names, first to act first (`players[0]` acts first postflop).
    pub seats: Vec<String>,
    pub board: Vec<String>,
    /// The pot at the root (no one's) and the chips behind every seat.
    pub pot: f64,
    pub stack: f64,
    pub rake: Option<Rake>,
    pub tree: MultiChunkTree,
    /// The streets stored, from the root's (`["flop", "turn"]`).
    pub streets: Vec<String>,
    pub iterations: u32,
    pub stopped_by: Option<MultiStoppedBy>,
    /// NashConv in % of the pot at the last measurement.
    pub nash_conv_pct: Option<f64>,
    /// Each seat's best-response gain at that measurement, chips.
    pub gains: Vec<f64>,
    /// Each seat's EV of the game under the stored profile, chips.
    pub values: Vec<f64>,
    pub storage: Storage,
    pub dcfr: DcfrParams,
    /// Hands per seat.
    pub n: Vec<usize>,
    /// What the app solved it from (chart set, line, names): free-form.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<serde_json::Value>,
    pub nodes: Vec<MultiChunkNode>,
}

/// What a chunk is made from besides the solver.
#[derive(Debug, Clone, Copy)]
pub struct MultiChunkInput<'a> {
    /// The spot the solver's game was built from.
    pub spot: &'a MultiSpotInput,
    /// A name per seat, first to act first.
    pub seats: &'a [String],
    /// The run (none: iterated by hand).
    pub run: Option<&'a MultiRunResult>,
    /// Streets to store from the root's: 1 the root's only, 2 with the next
    /// (the app's: flop and turn), 3 all.
    pub streets: usize,
    pub dcfr: DcfrParams,
    pub source: Option<&'a serde_json::Value>,
}

fn pad4(x: usize) -> usize {
    (x + 3) & !3
}

fn round6(x: f64) -> f64 {
    (x * 1e6).round() / 1e6
}

/// The street index (0 flop, 1 turn, 2 river) of every node, from the
/// root's: one more below each chance node.
fn streets_of(nodes: &[Node], root: usize, root_street: usize) -> Vec<usize> {
    let mut street = vec![root_street; nodes.len()];
    let mut stack = vec![root];
    while let Some(x) = stack.pop() {
        match &nodes[x] {
            Node::Action { children, .. } => {
                for &c in children {
                    street[c] = street[x];
                    stack.push(c);
                }
            }
            Node::Chance { children, .. } => {
                for &c in children {
                    street[c] = street[x] + 1;
                    stack.push(c);
                }
            }
            Node::Terminal { .. } => {}
        }
    }
    street
}

/// What each player has put in at every node: what it has at the terminal
/// reached by always taking the first edge (a fold, a check or a card, none
/// of which puts chips in). Children come before parents in `nodes`.
fn contrib_of(nodes: &[Node]) -> Vec<[f64; MAX_PLAYERS]> {
    let mut out = vec![[0.0; MAX_PLAYERS]; nodes.len()];
    for (i, node) in nodes.iter().enumerate() {
        out[i] = match node {
            Node::Terminal { contrib, .. } => *contrib,
            Node::Action { children, .. } | Node::Chance { children, .. } => out[children[0]],
        };
    }
    out
}

fn put_u16(out: &mut Vec<u8>, x: u16) {
    out.extend_from_slice(&x.to_le_bytes());
}

fn put_f32(out: &mut Vec<u8>, x: f32) {
    out.extend_from_slice(&x.to_le_bytes());
}

fn pad(out: &mut Vec<u8>) {
    out.resize(pad4(out.len()), 0);
}

/// `f32` scale, then `i16` values (`round(v / scale)`), padded to 4.
fn put_i16_block(out: &mut Vec<u8>, values: &[f64]) {
    let max = values.iter().fold(0.0_f64, |m, v| m.max(v.abs()));
    let scale = if max > 0.0 && max.is_finite() {
        max / 32767.0
    } else {
        0.0
    };
    put_f32(out, scale as f32);
    for &v in values {
        let q = if scale > 0.0 {
            (v / scale).round().clamp(-32767.0, 32767.0) as i16
        } else {
            0
        };
        out.extend_from_slice(&q.to_le_bytes());
    }
    pad(out);
}

/// The game nodes a chunk holds, in its order (pre-order from the root):
/// every action and chance node of the first `streets` streets from the
/// board's (`board_len` cards), the deals that start the next street
/// included, with nothing below them; no terminal.
#[must_use]
pub fn stored_nodes(game: &MultiGame, board_len: usize, streets: usize) -> Vec<usize> {
    let root_street = board_len.saturating_sub(3);
    let street = streets_of(&game.nodes, game.root, root_street);
    let last = root_street + streets;
    let mut order = Vec::new();
    let mut stack = vec![game.root];
    while let Some(x) = stack.pop() {
        let children: &[usize] = match &game.nodes[x] {
            Node::Action { children, .. } => children,
            Node::Chance { children, .. } if street[x] + 1 < last => children,
            Node::Chance { .. } => &[],
            Node::Terminal { .. } => continue,
        };
        order.push(x);
        for &c in children.iter().rev() {
            if !matches!(game.nodes[c], Node::Terminal { .. }) {
                stack.push(c);
            }
        }
    }
    order
}

/// Encodes a solved spot. Deterministic: the same solver state and input
/// give the same bytes.
///
/// # Errors
/// A seat count that is not the game's, or `streets` out of 1..=3.
pub fn encode_multi_chunk(
    solver: &mut MultiSolver,
    input: &MultiChunkInput<'_>,
) -> Result<Vec<u8>, MultiChunkError> {
    let game = solver.game();
    let players = game.players;
    if input.seats.len() != players {
        return fail(format!(
            "{} seat names for {players} players",
            input.seats.len()
        ));
    }
    if !(1..=3).contains(&input.streets) {
        return fail("store 1 to 3 streets");
    }
    let board = crate::cards::parse_cards(&input.spot.board)
        .map_err(|e| MultiChunkError(format!("{e:?}")))?;
    let root_street = board.len().saturating_sub(3);
    let last = root_street + input.streets; // first street not stored
    let street = streets_of(&game.nodes, game.root, root_street);
    let contrib = contrib_of(&game.nodes);
    let live = solver.live();
    let order = stored_nodes(game, board.len(), input.streets);
    let mut index = vec![-1_i64; game.nodes.len()];
    for (k, &x) in order.iter().enumerate() {
        index[x] = k as i64;
    }
    let mut nodes: Vec<MultiChunkNode> = Vec::with_capacity(order.len());
    let mut parent_of = vec![(-1_i64, -1_i64); game.nodes.len()];
    for &x in &order {
        let (kind, player, labels, cards, children) = match &game.nodes[x] {
            Node::Action {
                player,
                children,
                labels,
            } => (
                "action",
                i32::from(*player),
                labels.clone(),
                String::new(),
                children.as_slice(),
            ),
            Node::Chance {
                children, cards, ..
            } => (
                "chance",
                -1,
                Vec::new(),
                {
                    // Every card off the board, in card order: implied.
                    let on_board = board.len() + street[x] - root_street;
                    if cards.windows(2).all(|w| w[0] < w[1]) && cards.len() + on_board == 52 {
                        String::new()
                    } else {
                        cards.iter().map(|&c| card_code(c)).collect::<String>()
                    }
                },
                if street[x] + 1 < last {
                    children.as_slice()
                } else {
                    &[][..]
                },
            ),
            Node::Terminal { .. } => unreachable!("terminals are not stored"),
        };
        for (e, &c) in children.iter().enumerate() {
            parent_of[c] = (index[x], e as i64);
        }
        let shown = if kind == "chance" {
            street[x] + 1
        } else {
            street[x]
        };
        nodes.push(MultiChunkNode {
            kind: kind.to_owned(),
            player,
            street: STREETS.get(shown).copied().unwrap_or("river").to_owned(),
            parent: parent_of[x].0,
            parent_edge: parent_of[x].1,
            labels,
            cards,
            children: children.iter().map(|&c| index[c]).collect(),
            contrib: contrib[x][..players].iter().map(|&c| round6(c)).collect(),
            live: live[x],
        });
    }

    // Values at the stored action nodes.
    let mut keep = vec![false; game.nodes.len()];
    for &x in &order {
        keep[x] = matches!(game.nodes[x], Node::Action { .. });
    }
    let values = solver.node_values(&keep);
    let game = solver.game();
    let n: Vec<usize> = game.hands.iter().map(|h| h.len()).collect();

    let nash = input.run.and_then(|r| r.nash_conv.as_ref());
    let spot = input.spot;
    let header = MultiChunkHeader {
        version: MULTIWAY_VERSION.to_owned(),
        players,
        seats: input.seats.to_vec(),
        board: board.iter().map(|&c| card_code(c)).collect(),
        pot: spot.pot,
        stack: spot.stack,
        rake: spot.rake,
        tree: MultiChunkTree {
            menus: spot.menus.clone(),
            raise_caps: spot
                .raise_caps
                .clone()
                .unwrap_or_else(|| vec![0; spot.menus.len()]),
            all_in_threshold: spot.all_in_threshold.unwrap_or(0.1),
            min_bet: spot.min_bet.unwrap_or(1.0),
        },
        streets: (root_street..last.min(3))
            .map(|s| STREETS[s].to_owned())
            .collect(),
        iterations: solver.iterations,
        stopped_by: input.run.map(|r| r.stopped_by),
        nash_conv_pct: nash.map(|n| n.percent_pot),
        gains: nash.map(|n| n.gains.clone()).unwrap_or_default(),
        values: values.root.clone(),
        storage: solver.storage(),
        dcfr: input.dcfr,
        n: n.clone(),
        source: input.source.cloned(),
        nodes,
    };
    let json = serde_json::to_vec(&header).map_err(|e| MultiChunkError(e.to_string()))?;

    let mut out = Vec::with_capacity(pad4(12 + json.len()) + 1024);
    out.extend_from_slice(&MULTIWAY_MAGIC);
    put_u16(&mut out, MULTIWAY_LAYOUT);
    put_u16(&mut out, players as u16);
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(&json);
    pad(&mut out);
    for hands in &game.hands {
        for &[a, b] in &hands.cards {
            let combo = if b == NO_CARD { 0 } else { combo_index(a, b) };
            put_u16(&mut out, combo as u16);
        }
        pad(&mut out);
    }
    for hands in &game.hands {
        for &w in &hands.weights {
            put_f32(&mut out, w as f32);
        }
    }
    for &x in &order {
        let Node::Action {
            player, children, ..
        } = &game.nodes[x]
        else {
            continue;
        };
        let a = usize::from(*player);
        for v in solver.average(x) {
            put_u16(&mut out, (v.clamp(0.0, 1.0) * 65535.0).round() as u16);
        }
        pad(&mut out);
        let zeros = vec![0.0; children.len() * n[a]];
        put_i16_block(&mut out, values.get(x, a).unwrap_or(&zeros));
        for p in 0..players {
            if p != a && live[x] & (1 << p) != 0 {
                let zeros = vec![0.0; n[p]];
                put_i16_block(&mut out, values.get(x, p).unwrap_or(&zeros));
            }
        }
    }
    Ok(out)
}

/// A decoded action node's numbers.
#[derive(Debug, Clone, PartialEq)]
pub struct MultiNodeData {
    /// The actor's strategy `[action][hand]`, each hand's column summing to 1.
    pub strategy: Vec<f32>,
    /// The actor's EV `[action][hand]`.
    pub action_ev: Vec<f32>,
    /// Per seat, its EV per hand at the node: the actor's is its strategy
    /// times `action_ev`; none for a seat that has folded.
    pub ev: Vec<Option<Vec<f32>>>,
}

/// A decoded chunk.
#[derive(Debug, Clone, PartialEq)]
pub struct MultiChunk {
    pub header: MultiChunkHeader,
    /// Per seat: each hand's combo index and initial weight.
    pub hands: Vec<Vec<u16>>,
    pub weights: Vec<Vec<f32>>,
    /// Per node: its numbers (none for a chance node).
    pub data: Vec<Option<MultiNodeData>>,
}

struct Reader<'b> {
    bytes: &'b [u8],
    at: usize,
}

impl Reader<'_> {
    fn take(&mut self, len: usize) -> Result<&[u8], MultiChunkError> {
        let Some(s) = self.bytes.get(self.at..self.at + len) else {
            return fail("multiway chunk cut short");
        };
        self.at += len;
        Ok(s)
    }

    fn u16s(&mut self, count: usize) -> Result<Vec<u16>, MultiChunkError> {
        let s = self.take(2 * count)?;
        let out = s
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&c| u16::from_le_bytes(c))
            .collect();
        self.at = pad4(self.at);
        Ok(out)
    }

    fn f32s(&mut self, count: usize) -> Result<Vec<f32>, MultiChunkError> {
        let s = self.take(4 * count)?;
        Ok(s.as_chunks::<4>()
            .0
            .iter()
            .map(|&c| f32::from_le_bytes(c))
            .collect())
    }

    fn i16_block(&mut self, count: usize) -> Result<Vec<f32>, MultiChunkError> {
        let scale = self.f32s(1)?[0];
        let s = self.take(2 * count)?;
        let out = s
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&c| f32::from(i16::from_le_bytes(c)) * scale)
            .collect();
        self.at = pad4(self.at);
        Ok(out)
    }
}

/// Reads a chunk's header (cheap: no per-hand arrays), refusing anything
/// that is not a multiway chunk this build reads.
///
/// # Errors
/// Another format (a heads-up chunk included), another layout or version,
/// a player count other than 2 or 3, a header that does not parse.
pub fn multi_chunk_header(bytes: &[u8]) -> Result<MultiChunkHeader, MultiChunkError> {
    match bytes.get(0..4) {
        Some(m) if m == MULTIWAY_MAGIC => {}
        Some(b"RFLB" | b"RSLV") => {
            return fail("a heads-up solve, not a multiway chunk");
        }
        _ => return fail("not a multiway chunk"),
    }
    if bytes.len() < 12 {
        return fail("multiway chunk cut short");
    }
    let layout = u16::from_le_bytes([bytes[4], bytes[5]]);
    if layout != MULTIWAY_LAYOUT {
        return fail(format!(
            "multiway chunk layout {layout}, this build reads {MULTIWAY_LAYOUT}"
        ));
    }
    let players = usize::from(u16::from_le_bytes([bytes[6], bytes[7]]));
    if !(2..=MAX_PLAYERS).contains(&players) {
        return fail(format!(
            "a {players}-player chunk: this build reads 2 or 3 players"
        ));
    }
    let len = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
    let Some(json) = bytes.get(12..12 + len) else {
        return fail("multiway chunk cut short");
    };
    let version = serde_json::from_slice::<serde_json::Value>(json)
        .ok()
        .and_then(|v| v["version"].as_str().map(str::to_owned))
        .unwrap_or_default();
    if version != MULTIWAY_VERSION {
        return fail(format!(
            "chunk is {version}, this build reads {MULTIWAY_VERSION}"
        ));
    }
    let mut header: MultiChunkHeader =
        serde_json::from_slice(json).map_err(|e| MultiChunkError(e.to_string()))?;
    fill_derived(&mut header)?;
    if header.players != players || header.n.len() != players || header.seats.len() != players {
        return fail("multiway chunk header disagrees with its player count");
    }
    Ok(header)
}

/// Fills what the header leaves out: each node's parent, and a deal's cards
/// (every card off the board at it, in card order).
fn fill_derived(header: &mut MultiChunkHeader) -> Result<(), MultiChunkError> {
    let count = header.nodes.len();
    let mut seen = vec![false; count];
    for k in 0..count {
        for e in 0..header.nodes[k].children.len() {
            let c = header.nodes[k].children[e];
            if c < 0 {
                continue;
            }
            let c = c as usize;
            if c <= k || c >= count || seen[c] {
                return fail("multiway chunk tree is not in pre-order");
            }
            seen[c] = true;
            header.nodes[c].parent = k as i64;
            header.nodes[c].parent_edge = e as i64;
        }
    }
    let mut board_of: Vec<Vec<u8>> = vec![Vec::new(); count];
    let mut root_board = Vec::new();
    for code in &header.board {
        root_board.push(
            crate::cards::card_index(code)
                .ok_or_else(|| MultiChunkError(format!("bad board card {code}")))?,
        );
    }
    for k in 0..count {
        let parent = header.nodes[k].parent;
        let mut board = if parent < 0 {
            root_board.clone()
        } else {
            board_of[parent as usize].clone()
        };
        if parent >= 0 {
            let p = &header.nodes[parent as usize];
            if p.kind == "chance" {
                let e = header.nodes[k].parent_edge as usize;
                let card = p
                    .cards
                    .get(2 * e..2 * e + 2)
                    .and_then(crate::cards::card_index)
                    .ok_or_else(|| MultiChunkError("a deal without its card".into()))?;
                board.push(card);
            }
        }
        let node = &mut header.nodes[k];
        if node.kind == "chance" && node.cards.is_empty() {
            node.cards = (0..52_u8)
                .filter(|c| !board.contains(c))
                .map(card_code)
                .collect();
        }
        board_of[k] = board;
    }
    Ok(())
}

/// Decodes a chunk from [`encode_multi_chunk`].
///
/// # Errors
/// As [`multi_chunk_header`], and bytes that are cut short or run on.
pub fn decode_multi_chunk(bytes: &[u8]) -> Result<MultiChunk, MultiChunkError> {
    let header = multi_chunk_header(bytes)?;
    let len = u32::from_le_bytes([bytes[8], bytes[9], bytes[10], bytes[11]]) as usize;
    let mut r = Reader {
        bytes,
        at: pad4(12 + len),
    };
    let players = header.players;
    let mut hands = Vec::with_capacity(players);
    for p in 0..players {
        hands.push(r.u16s(header.n[p])?);
    }
    let mut weights = Vec::with_capacity(players);
    for p in 0..players {
        weights.push(r.f32s(header.n[p])?);
    }
    let mut data = Vec::with_capacity(header.nodes.len());
    for node in &header.nodes {
        if node.kind != "action" {
            data.push(None);
            continue;
        }
        let a = usize::try_from(node.player).unwrap_or(usize::MAX);
        if a >= players {
            return fail("an action node of no seat");
        }
        let k = node.labels.len();
        let m = header.n[a];
        let mut strategy: Vec<f32> = r
            .u16s(k * m)?
            .into_iter()
            .map(|q| (f64::from(q) / 65535.0) as f32)
            .collect();
        for i in 0..m {
            let sum: f64 = (0..k).map(|c| f64::from(strategy[c * m + i])).sum();
            for c in 0..k {
                strategy[c * m + i] = if sum > 0.0 {
                    (f64::from(strategy[c * m + i]) / sum) as f32
                } else {
                    (1.0 / k as f64) as f32
                };
            }
        }
        let action_ev = r.i16_block(k * m)?;
        let mut ev = vec![None; players];
        for (p, slot) in ev.iter_mut().enumerate() {
            if p == a {
                *slot = Some(
                    (0..m)
                        .map(|i| {
                            (0..k)
                                .map(|c| {
                                    f64::from(strategy[c * m + i]) * f64::from(action_ev[c * m + i])
                                })
                                .sum::<f64>() as f32
                        })
                        .collect(),
                );
            } else if node.live & (1 << p) != 0 {
                *slot = Some(r.i16_block(header.n[p])?);
            }
        }
        data.push(Some(MultiNodeData {
            strategy,
            action_ev,
            ev,
        }));
    }
    if r.at != bytes.len() {
        return fail("multiway chunk runs on past its last node");
    }
    Ok(MultiChunk {
        header,
        hands,
        weights,
        data,
    })
}

impl MultiChunk {
    /// The node's path: action labels joined by `-`, a dealt card as `|Td|`
    /// (the heads-up chunk's paths); `""` at the root.
    #[must_use]
    pub fn path(&self, node: usize) -> String {
        let mut steps = Vec::new();
        let mut at = node;
        while let Some(n) = self.header.nodes.get(at) {
            let Ok(parent) = usize::try_from(n.parent) else {
                break;
            };
            steps.push((parent, n.parent_edge as usize));
            at = parent;
        }
        let mut path = String::new();
        for (parent, edge) in steps.into_iter().rev() {
            let p = &self.header.nodes[parent];
            if p.kind == "chance" {
                path.push('|');
                path.push_str(p.cards.get(2 * edge..2 * edge + 2).unwrap_or("??"));
                path.push('|');
            } else {
                if !(path.is_empty() || path.ends_with('|')) {
                    path.push('-');
                }
                path.push_str(&p.labels[edge]);
            }
        }
        path
    }

    /// Every seat's reach at the node (its range there, unnormalised): the
    /// initial weights times its own strategy along the path, the hands
    /// holding a dealt card removed.
    #[must_use]
    pub fn ranges(&self, node: usize) -> Vec<Vec<f64>> {
        let mut steps = Vec::new();
        let mut at = node;
        while let Some(n) = self.header.nodes.get(at) {
            let Ok(parent) = usize::try_from(n.parent) else {
                break;
            };
            steps.push((parent, n.parent_edge as usize));
            at = parent;
        }
        let mut reach: Vec<Vec<f64>> = self
            .weights
            .iter()
            .map(|w| w.iter().map(|&x| f64::from(x)).collect())
            .collect();
        for (parent, edge) in steps.into_iter().rev() {
            let p = &self.header.nodes[parent];
            if p.kind == "chance" {
                let code = p.cards.get(2 * edge..2 * edge + 2).unwrap_or("");
                let Some(card) = crate::cards::card_index(code) else {
                    continue;
                };
                for (seat, r) in reach.iter_mut().enumerate() {
                    for (h, &combo) in self.hands[seat].iter().enumerate() {
                        let (x, y) = crate::cards::combo_cards(usize::from(combo));
                        if x == card || y == card {
                            r[h] = 0.0;
                        }
                    }
                }
            } else if let Some(d) = &self.data[parent] {
                let a = p.player as usize;
                let m = self.hands[a].len();
                for i in 0..m {
                    reach[a][i] *= f64::from(d.strategy[edge * m + i]);
                }
            }
        }
        reach
    }
}
