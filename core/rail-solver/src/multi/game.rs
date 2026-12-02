//! A game for two or three players (docs/MULTIWAY.md §3.1): the public tree
//! with folds that leave the others playing on, the players' private hands,
//! the boards and every hand's strength on each.
//!
//! - **A fold does not end the hand** while two others are in: they play on,
//!   and the folder's hand still blocks cards (its reach weights every
//!   terminal below).
//! - **Terminals**: one player left, or a showdown among those still in.
//!   Each holds what every player has put in; the pot is that plus the dead
//!   money, less rake.
//! - **One stack**: every player has the same chips behind at the start, so
//!   an all-in leaves the others only call or fold, and there are no side pots.
//! - **Chance** deals one card per node, each with the same probability: one
//!   over the cards that are neither on the board nor in any player's hand.
//!   That is exact for every compatible deal of the hands, so a value below a
//!   chance node is an expectation and no correction is needed.

use std::collections::HashMap;

use crate::betting::{BetMenu, format_amount};
use crate::tree::Rake;
use crate::{SolverInputError, input_error};

/// The most players a game may have.
pub const MAX_PLAYERS: usize = 3;
/// The second card of a one-card hand (Kuhn, Leduc).
pub const NO_CARD: u8 = u8::MAX;
const EPS: f64 = 1e-9;

/// A node of the public tree.
#[derive(Debug, Clone, PartialEq)]
pub enum Node {
    /// A player's decision: one child per action.
    Action {
        player: u8,
        children: Vec<usize>,
        labels: Vec<String>,
    },
    /// A card dealt: one child per card, each `weight` likely.
    Chance {
        children: Vec<usize>,
        cards: Vec<u8>,
        weight: f64,
    },
    /// The end: who is still in (a bit per player) and what each put in.
    Terminal {
        live: u8,
        contrib: [f64; MAX_PLAYERS],
        board: u32,
    },
}

/// One player's private hands: their cards (`NO_CARD` for none), their
/// starting weights and a card mask each.
#[derive(Debug, Clone, PartialEq)]
pub struct Hands {
    pub cards: Vec<[u8; 2]>,
    pub weights: Vec<f64>,
    pub masks: Vec<u64>,
}

impl Hands {
    /// # Errors
    /// On a card past 63, a repeated card, or weights of another length.
    pub fn new(cards: Vec<[u8; 2]>, weights: Vec<f64>) -> Result<Self, SolverInputError> {
        if cards.len() != weights.len() {
            return input_error("hands and weights differ in length");
        }
        let mut masks = Vec::with_capacity(cards.len());
        for &[a, b] in &cards {
            if a >= 64 || (b != NO_CARD && (b >= 64 || b == a)) {
                return input_error(format!("bad hand {a},{b}"));
            }
            masks.push(card_bit(a) | if b == NO_CARD { 0 } else { card_bit(b) });
        }
        Ok(Self {
            cards,
            weights,
            masks,
        })
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.cards.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.cards.is_empty()
    }

    fn cards_each(&self) -> usize {
        self.cards
            .first()
            .map_or(0, |c| if c[1] == NO_CARD { 1 } else { 2 })
    }
}

#[must_use]
pub fn card_bit(card: u8) -> u64 {
    1_u64 << card
}

/// How one street's bets are sized.
#[derive(Debug, Clone, PartialEq)]
pub enum Betting {
    /// Fixed-size bets and raises (Kuhn, Leduc); no stack limit.
    Limit { bet: f64, raise_cap: u32 },
    /// Sizes from a menu per seat (pot fractions), as the heads-up builder:
    /// minimum bet and raise, sizes near the stack become all-in, sizes on
    /// the same amount merge.
    NoLimit {
        menus: Vec<BetMenu>,
        raise_cap: u32,
        all_in_threshold: f64,
        min_bet: f64,
    },
}

/// A street: the cards dealt before it, then its betting.
#[derive(Debug, Clone, PartialEq)]
pub struct Street {
    pub deal: usize,
    pub betting: Betting,
}

/// A hand's strength on a board (higher wins); only called for hands that
/// hold no board card, and only on the boards showdowns happen on.
pub type StrengthFn = fn(&[u8], [u8; 2]) -> f64;

/// What a game is built from.
#[derive(Debug, Clone)]
pub struct GameSpec {
    pub players: usize,
    /// Every card of the game (what chance can deal).
    pub deck: Vec<u8>,
    pub hands: Vec<Hands>,
    pub board: Vec<u8>,
    pub streets: Vec<Street>,
    /// What each player has put in already (antes); theirs, not dead.
    pub contrib: Vec<f64>,
    /// Money in the pot that is no one's (an earlier street's pot).
    pub dead: f64,
    /// Chips behind for every player at the start.
    pub stack: f64,
    pub rake: Option<Rake>,
    pub strength: StrengthFn,
    /// Players already out at the root, a bit each (0: everyone in): a
    /// river re-solved below an earlier fold (docs/MULTIWAY.md §5 M6). Such
    /// a player never acts; its hands still block cards, weighted by its
    /// `hands` (its reach where it folded), as below a fold in the tree.
    pub folded: u8,
}

/// A built game.
#[derive(Debug, Clone)]
pub struct MultiGame {
    pub players: usize,
    pub nodes: Vec<Node>,
    pub root: usize,
    pub hands: Vec<Hands>,
    pub boards: Vec<Vec<u8>>,
    pub board_masks: Vec<u64>,
    /// `[board][player][hand]`: strength, NaN where the hand holds a board card.
    pub strength: Vec<Vec<Vec<f64>>>,
    pub dead: f64,
    pub rake: Option<Rake>,
    /// The pot at the root (dead money and what the players put in).
    pub root_pot: f64,
    /// Who is in at the root, a bit per player (`GameSpec::folded` cleared).
    pub root_live: u8,
}

impl MultiGame {
    /// Whether `hand` of `player` can be held on `board`.
    #[must_use]
    pub fn possible(&self, board: u32, player: usize, hand: usize) -> bool {
        self.hands[player].masks[hand] & self.board_masks[board as usize] == 0
    }

    /// Action nodes, chance nodes and terminals.
    #[must_use]
    pub fn counts(&self) -> (usize, usize, usize) {
        let mut out = (0, 0, 0);
        for node in &self.nodes {
            match node {
                Node::Action { .. } => out.0 += 1,
                Node::Chance { .. } => out.1 += 1,
                Node::Terminal { .. } => out.2 += 1,
            }
        }
        out
    }
}

/// What a tree holds, counted without building it (`count`): what a solve's
/// memory is estimated from before anything is allocated.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct TreeCounts {
    pub nodes: usize,
    pub actions: usize,
    pub chance: usize,
    pub terminals: usize,
    /// Children of action and chance nodes.
    pub edges: usize,
    /// Strategy entries: each action node's children times its player's hands.
    pub entries: u64,
    pub boards: usize,
    pub max_children: usize,
}

/// Builds the game.
///
/// # Errors
/// On two players or fewer than two, hands that do not match the players,
/// a street list that is empty, or a board card that is not in the deck.
pub fn build(spec: &GameSpec) -> Result<MultiGame, SolverInputError> {
    let held = check(spec)?;
    let mut b = Builder::new(spec, held, false);
    let p = spec.players;
    let root = b.street_start(root_state(spec));
    let mut hands = spec.hands.clone();
    // Hands that hold a root board card can never be dealt.
    let root_mask = spec.board.iter().fold(0, |m, &c| m | card_bit(c));
    for h in &mut hands {
        for (w, m) in h.weights.iter_mut().zip(&h.masks) {
            if m & root_mask != 0 {
                *w = 0.0;
            }
        }
    }
    let root_pot = spec.dead + spec.contrib.iter().sum::<f64>();
    Ok(MultiGame {
        players: p,
        nodes: b.nodes,
        root,
        hands,
        boards: b.boards,
        board_masks: b.board_masks,
        strength: b.strength,
        dead: spec.dead,
        rake: spec.rake,
        root_pot,
        root_live: root_state(spec).live,
    })
}

/// Counts the game's tree without building it (no nodes kept, no hand
/// scored): fast, and small in memory.
///
/// # Errors
/// As [`build`].
pub fn count(spec: &GameSpec) -> Result<TreeCounts, SolverInputError> {
    let held = check(spec)?;
    let mut b = Builder::new(spec, held, true);
    b.street_start(root_state(spec));
    let mut counts = b.counting.unwrap_or_default();
    counts.boards = b.boards.len();
    Ok(counts)
}

fn check(spec: &GameSpec) -> Result<usize, SolverInputError> {
    let p = spec.players;
    if !(2..=MAX_PLAYERS).contains(&p) {
        return input_error(format!("{p} players: a game has 2 or 3"));
    }
    if spec.hands.len() != p || spec.contrib.len() != p {
        return input_error("one hand set and one contribution per player");
    }
    if spec.streets.is_empty() {
        return input_error("a game needs a street");
    }
    if spec.hands.iter().any(Hands::is_empty) {
        return input_error("a player has no hands");
    }
    let all = (1_u16 << p) - 1;
    if u16::from(spec.folded) & !all != 0 {
        return input_error("a folded player that is not in the game");
    }
    if (all & !u16::from(spec.folded)).count_ones() < 2 {
        return input_error("two players or more are in at the root");
    }
    let held = spec.hands[0].cards_each();
    if spec.hands.iter().any(|h| h.cards_each() != held) {
        return input_error("every hand holds the same number of cards");
    }
    for &c in &spec.board {
        if !spec.deck.contains(&c) {
            return input_error(format!("board card {c} is not in the deck"));
        }
    }
    for s in &spec.streets {
        if let Betting::NoLimit { menus, .. } = &s.betting
            && menus.len() != p
        {
            return input_error("one bet menu per player");
        }
    }
    Ok(held)
}

fn root_state(spec: &GameSpec) -> State {
    let p = spec.players;
    let mut contrib = [0.0; MAX_PLAYERS];
    contrib[..p].copy_from_slice(&spec.contrib);
    let all = u8::try_from((1_u16 << p) - 1).unwrap_or(u8::MAX);
    State {
        street: 0,
        board: spec.board.clone(),
        total: contrib,
        put: [0.0; MAX_PLAYERS],
        live: all & !spec.folded,
        pending: 0,
        raises: 0,
        last_inc: 0.0,
        to_act: 0,
    }
}

#[derive(Debug, Clone)]
struct State {
    street: usize,
    board: Vec<u8>,
    /// Everything each player has put in, antes included.
    total: [f64; MAX_PLAYERS],
    /// This street's bets.
    put: [f64; MAX_PLAYERS],
    live: u8,
    /// Who still has to act on this street.
    pending: u8,
    raises: u32,
    last_inc: f64,
    to_act: usize,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Act {
    Fold,
    Check,
    Call(f64),
    /// To this street total.
    BetTo(f64, char),
}

struct Builder<'s> {
    spec: &'s GameSpec,
    held: usize,
    nodes: Vec<Node>,
    boards: Vec<Vec<u8>>,
    board_masks: Vec<u64>,
    board_ids: HashMap<Vec<u8>, u32>,
    strength: Vec<Vec<Vec<f64>>>,
    scored: Vec<bool>,
    /// Count the tree instead of building it (`count`).
    counting: Option<TreeCounts>,
}

impl<'s> Builder<'s> {
    fn new(spec: &'s GameSpec, held: usize, counting: bool) -> Self {
        Self {
            spec,
            held,
            nodes: Vec::new(),
            boards: Vec::new(),
            board_masks: Vec::new(),
            board_ids: HashMap::new(),
            strength: Vec::new(),
            scored: Vec::new(),
            counting: counting.then(TreeCounts::default),
        }
    }

    fn players(&self) -> usize {
        self.spec.players
    }

    fn push(&mut self, node: Node) -> usize {
        if let Some(c) = &mut self.counting {
            c.nodes += 1;
            match &node {
                Node::Action {
                    player, children, ..
                } => {
                    c.actions += 1;
                    c.edges += children.len();
                    c.entries +=
                        (children.len() * self.spec.hands[usize::from(*player)].len()) as u64;
                    c.max_children = c.max_children.max(children.len());
                }
                Node::Chance { children, .. } => {
                    c.chance += 1;
                    c.edges += children.len();
                }
                Node::Terminal { .. } => c.terminals += 1,
            }
            return c.nodes - 1;
        }
        self.nodes.push(node);
        self.nodes.len() - 1
    }

    fn cap(&self, p: usize) -> f64 {
        self.spec.contrib[p] + self.spec.stack
    }

    fn all_in_mask(&self, st: &State) -> u8 {
        let mut m = 0;
        for p in 0..self.players() {
            if st.live & bit(p) != 0
                && matches!(
                    self.spec.streets[st.street].betting,
                    Betting::NoLimit { .. }
                )
                && self.cap(p) - st.total[p] <= EPS
            {
                m |= bit(p);
            }
        }
        m
    }

    /// The board's id; with `score`, every hand's strength on it too.
    fn board_id(&mut self, board: &[u8], score: bool) -> u32 {
        let id = if let Some(&id) = self.board_ids.get(board) {
            id
        } else {
            let id = u32::try_from(self.boards.len()).unwrap_or(u32::MAX);
            self.board_ids.insert(board.to_vec(), id);
            self.boards.push(board.to_vec());
            self.board_masks
                .push(board.iter().fold(0, |m, &c| m | card_bit(c)));
            if self.counting.is_none() {
                self.strength
                    .push(self.spec.hands.iter().map(|h| vec![0.0; h.len()]).collect());
            }
            self.scored.push(false);
            id
        };
        let i = id as usize;
        let mask = self.board_masks[i];
        if self.counting.is_none() && !self.scored[i] {
            for (p, hands) in self.spec.hands.iter().enumerate() {
                for (h, (&cards, &m)) in hands.cards.iter().zip(&hands.masks).enumerate() {
                    self.strength[i][p][h] = if m & mask != 0 {
                        f64::NAN
                    } else if score {
                        (self.spec.strength)(board, cards)
                    } else {
                        0.0
                    };
                }
            }
            self.scored[i] = score;
        }
        id
    }

    fn terminal(&mut self, st: &State, showdown: bool) -> usize {
        let board = self.board_id(&st.board.clone(), showdown);
        self.push(Node::Terminal {
            live: st.live,
            contrib: st.total,
            board,
        })
    }

    /// A street begins: deal nothing more, find who acts first.
    fn street_start(&mut self, mut st: State) -> usize {
        let acting = st.live & !self.all_in_mask(&st);
        if acting.count_ones() <= 1 {
            return self.runout(st);
        }
        st.pending = acting;
        st.put = [0.0; MAX_PLAYERS];
        st.raises = 0;
        st.last_inc = 0.0;
        st.to_act = (0..self.players())
            .find(|&p| acting & bit(p) != 0)
            .unwrap_or(0);
        self.action(st)
    }

    /// Nobody can bet any more: deal what is left, then the showdown.
    fn runout(&mut self, st: State) -> usize {
        let left: usize = self.spec.streets[st.street + 1..]
            .iter()
            .map(|s| s.deal)
            .sum();
        self.deal(st, left, &mut |b, s| b.terminal(&s, true))
    }

    /// Deals `n` cards one chance node each, then `then`.
    fn deal(
        &mut self,
        st: State,
        n: usize,
        then: &mut dyn FnMut(&mut Self, State) -> usize,
    ) -> usize {
        if n == 0 {
            return then(self, st);
        }
        let unseen = self.spec.deck.len() - st.board.len() - self.players() * self.held;
        let weight = 1.0 / unseen as f64;
        let mut children = Vec::new();
        let mut cards = Vec::new();
        let spec = self.spec;
        for &c in &spec.deck {
            if st.board.contains(&c) {
                continue;
            }
            let mut next = st.clone();
            next.board.push(c);
            children.push(self.deal(next, n - 1, then));
            cards.push(c);
        }
        self.push(Node::Chance {
            children,
            cards,
            weight,
        })
    }

    fn close_street(&mut self, st: State) -> usize {
        let next = st.street + 1;
        if next >= self.spec.streets.len() {
            return self.terminal(&st, true);
        }
        let acting = st.live & !self.all_in_mask(&st);
        if acting.count_ones() <= 1 {
            return self.runout(st);
        }
        let n = self.spec.streets[next].deal;
        let mut s = st;
        s.street = next;
        self.deal(s, n, &mut |b, s| b.street_start(s))
    }

    fn next(&mut self, st: State) -> usize {
        if st.live.count_ones() == 1 {
            return self.terminal(&st, false);
        }
        if st.pending == 0 {
            return self.close_street(st);
        }
        let p = self.players();
        let mut s = st;
        s.to_act = (1..=p)
            .map(|k| (s.to_act + k) % p)
            .find(|&q| s.pending & bit(q) != 0)
            .unwrap_or(s.to_act);
        self.action(s)
    }

    fn action(&mut self, st: State) -> usize {
        let me = st.to_act;
        let acts = self.options(&st);
        let mut children = Vec::with_capacity(acts.len());
        let mut labels = Vec::with_capacity(acts.len());
        let max_put = st.put.iter().copied().fold(0.0, f64::max);
        for act in acts {
            let mut s = st.clone();
            let label = match act {
                Act::Fold => {
                    s.live &= !bit(me);
                    s.pending &= !bit(me);
                    "F".to_owned()
                }
                Act::Check => {
                    s.pending &= !bit(me);
                    "X".to_owned()
                }
                Act::Call(amount) => {
                    s.total[me] += amount;
                    s.put[me] += amount;
                    s.pending &= !bit(me);
                    "C".to_owned()
                }
                Act::BetTo(to, letter) => {
                    let amount = to - s.put[me];
                    s.total[me] += amount;
                    s.put[me] = to;
                    if max_put > EPS {
                        s.raises += 1;
                    }
                    s.last_inc = to - max_put;
                    s.pending = s.live & !bit(me);
                    s.pending &= !self.all_in_mask(&s);
                    match self.spec.streets[s.street].betting {
                        Betting::Limit { .. } => letter.to_string(),
                        Betting::NoLimit { .. } => format!("{letter}{}", format_amount(to)),
                    }
                }
            };
            children.push(self.next(s));
            labels.push(label);
        }
        self.push(Node::Action {
            player: u8::try_from(me).unwrap_or(0),
            children,
            labels,
        })
    }

    fn options(&self, st: &State) -> Vec<Act> {
        let me = st.to_act;
        let max_put = st.put.iter().copied().fold(0.0, f64::max);
        let to_call = max_put - st.put[me];
        let others_can_act = (st.live & !self.all_in_mask(st) & !bit(me)) != 0;
        match &self.spec.streets[st.street].betting {
            Betting::Limit { bet, raise_cap } => {
                if to_call > EPS {
                    let mut out = vec![Act::Fold, Act::Call(to_call)];
                    if st.raises < *raise_cap {
                        out.push(Act::BetTo(max_put + bet, 'R'));
                    }
                    out
                } else {
                    vec![Act::Check, Act::BetTo(*bet, 'B')]
                }
            }
            Betting::NoLimit {
                menus,
                raise_cap,
                all_in_threshold,
                min_bet,
            } => {
                let menu = &menus[me];
                let behind = self.cap(me) - st.total[me];
                let pot_now = self.spec.dead + st.total.iter().sum::<f64>();
                let max_other = (0..self.players())
                    .filter(|&q| q != me && st.live & bit(q) != 0)
                    .map(|q| st.put[q])
                    .fold(0.0, f64::max);
                let sized = |fractions: &[f64],
                             amount_of: &dyn Fn(f64) -> f64,
                             floor: f64,
                             pots_of: &dyn Fn(f64) -> f64|
                 -> Vec<f64> {
                    let mut out: Vec<(String, f64)> = Vec::new();
                    let mut push = |amount: f64| {
                        let a = amount.max(floor).min(behind);
                        let to = st.put[me] + a;
                        let after_call = pot_now + a + (to - max_other);
                        let all_in =
                            behind - a <= EPS || behind - a < all_in_threshold * after_call;
                        let fin = if all_in { behind } else { a };
                        let key = format_amount(st.put[me] + fin);
                        if let Some(slot) = out.iter_mut().find(|(k, _)| *k == key) {
                            slot.1 = fin;
                        } else {
                            out.push((key, fin));
                        }
                    };
                    for &x in fractions {
                        push(amount_of(x));
                    }
                    if menu.all_in
                        && !(pots_of(behind) > menu.all_in_max_pot.unwrap_or(f64::INFINITY) + EPS)
                    {
                        push(behind);
                    }
                    let mut v: Vec<f64> = out.into_iter().map(|(_, a)| a).collect();
                    v.sort_by(f64::total_cmp);
                    v
                };
                let letter = |amount: f64, base: char| {
                    if behind - amount <= EPS { 'A' } else { base }
                };
                if to_call > EPS {
                    let mut out = vec![Act::Fold, Act::Call(to_call.min(behind))];
                    if st.raises < *raise_cap && others_can_act && behind > to_call + EPS {
                        let pot_after_call = pot_now + to_call;
                        let floor = to_call + st.last_inc.max(*min_bet);
                        for a in sized(
                            &menu.raise,
                            &|x| to_call + x * pot_after_call,
                            floor,
                            &|a| (a - to_call) / pot_after_call,
                        ) {
                            out.push(Act::BetTo(st.put[me] + a, letter(a, 'R')));
                        }
                    }
                    out
                } else {
                    let mut out = vec![Act::Check];
                    if behind > EPS && others_can_act {
                        for a in sized(&menu.bet, &|x| x * pot_now, *min_bet, &|a| a / pot_now) {
                            out.push(Act::BetTo(st.put[me] + a, letter(a, 'B')));
                        }
                    }
                    out
                }
            }
        }
    }
}

fn bit(p: usize) -> u8 {
    1 << p
}
