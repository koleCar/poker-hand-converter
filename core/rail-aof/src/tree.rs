//! The 4-max all-in-or-fold tree: 14 decision nodes, 15 terminals.
//!
//! Seats in action order: `CO` (0), `BTN` (1), `SB` (2), `BB` (3). A node is
//! named by the actions before its actor (docs/AOF-DATA.md): `J` all in, `F`
//! fold. A **terminal** is the set of players who went all in, as a 4-bit
//! mask (bit `i` = seat `i`): mask 0 is the walk (`FFF`), a one-bit mask is
//! an uncontested jam, two or more bits a showdown; a lone `BB` (mask 8)
//! cannot happen, so tables indexed by mask have 16 entries, 15 used. Every player acts at most
//! once, so a node is reached by exactly one history and a seat's own reach
//! of its node is always 1.

/// Seats, in action order.
pub const SEATS: [&str; 4] = ["CO", "BTN", "SB", "BB"];
pub const PLAYERS: usize = 4;
pub const CO: usize = 0;
pub const BTN: usize = 1;
pub const SB: usize = 2;
pub const BB: usize = 3;

/// Decision nodes.
pub const NODES: usize = 14;

/// Node ids in the table's order.
pub const NODE_IDS: [&str; NODES] = [
    "", "F", "J", "FF", "FJ", "JF", "JJ", "FFJ", "FJF", "FJJ", "JFF", "JFJ", "JJF", "JJJ",
];

/// The seat that acts at each node (the id's length).
pub const NODE_ACTOR: [usize; NODES] = [0, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3];

/// The mask of the seats that went all in before the node.
pub const NODE_PREFIX: [u8; NODES] = [0, 0, 1, 0, 2, 1, 3, 4, 2, 6, 1, 5, 3, 7];

/// The nodes each seat acts at.
pub const SEAT_NODES: [&[usize]; PLAYERS] =
    [&[0], &[1, 2], &[3, 4, 5, 6], &[7, 8, 9, 10, 11, 12, 13]];

/// A table size: which seats of the 4-max game are dealt in and which of
/// its nodes are decisions, under the size's own node ids. 3-max is the
/// 4-max game whose `CO` is not dealt in (it folds every hand, posts and
/// pays nothing), so its nodes are the 4-max nodes after `CO` folds, with
/// the leading `F` dropped (docs/AOF-DATA.md).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Layout {
    pub players: usize,
    /// The 4-max seats dealt in, in action order.
    pub seats: &'static [usize],
    /// `(id, 4-max node)` in the table's order.
    pub nodes: &'static [(&'static str, usize)],
    /// Mask of the seats dealt in.
    pub present: u8,
}

pub const LAYOUT4: Layout = Layout {
    players: 4,
    seats: &[CO, BTN, SB, BB],
    nodes: &[
        ("", 0),
        ("F", 1),
        ("J", 2),
        ("FF", 3),
        ("FJ", 4),
        ("JF", 5),
        ("JJ", 6),
        ("FFJ", 7),
        ("FJF", 8),
        ("FJJ", 9),
        ("JFF", 10),
        ("JFJ", 11),
        ("JJF", 12),
        ("JJJ", 13),
    ],
    present: 0b1111,
};

pub const LAYOUT3: Layout = Layout {
    players: 3,
    seats: &[BTN, SB, BB],
    nodes: &[("", 1), ("F", 3), ("J", 4), ("FJ", 7), ("JF", 8), ("JJ", 9)],
    present: 0b1110,
};

impl Layout {
    /// The layout of a table size (3 or 4).
    pub fn of(players: u32) -> Option<Self> {
        match players {
            4 => Some(LAYOUT4),
            3 => Some(LAYOUT3),
            _ => None,
        }
    }

    /// The 4-max node of one of this size's node ids.
    pub fn node(&self, id: &str) -> Option<usize> {
        self.nodes.iter().find(|(i, _)| *i == id).map(|&(_, n)| n)
    }

    /// The 4-max nodes this size decides at.
    pub fn decides(&self, node: usize) -> bool {
        self.nodes.iter().any(|&(_, n)| n == node)
    }

    /// The seat of a position name, if dealt in at this size.
    pub fn seat(&self, name: &str) -> Option<usize> {
        seat_index(name).filter(|s| self.seats.contains(s))
    }
}

/// What follows an action: another node, or a terminal (all-in mask).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Next {
    Node(usize),
    Terminal(u8),
}

/// The node or terminal after the actor at `node` jams/calls (`jam`) or
/// folds.
pub fn next(node: usize, jam: bool) -> Next {
    let id = NODE_IDS[node];
    let child = format!("{id}{}", if jam { 'J' } else { 'F' });
    if let Some(n) = NODE_IDS.iter().position(|&x| x == child) {
        return Next::Node(n);
    }
    // Four actions, or the walk after three folds.
    let mask = child
        .chars()
        .enumerate()
        .filter(|&(_, c)| c == 'J')
        .fold(0_u8, |m, (i, _)| m | (1 << i));
    Next::Terminal(mask)
}

/// The node with an id, or `None`.
pub fn node_index(id: &str) -> Option<usize> {
    NODE_IDS.iter().position(|&x| x == id)
}

/// The seat index of a position name.
pub fn seat_index(name: &str) -> Option<usize> {
    SEATS
        .iter()
        .position(|&s| s.eq_ignore_ascii_case(name.trim()))
}

/// Whether a mask is a reachable terminal: anything but a lone `BB` (the
/// big blind only acts facing a jam).
pub const fn terminal_reachable(mask: u8) -> bool {
    mask != 8 && mask < 16
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_tree_is_the_contracts() {
        for n in 0..NODES {
            assert_eq!(NODE_ACTOR[n], NODE_IDS[n].len());
            let prefix = NODE_IDS[n]
                .chars()
                .enumerate()
                .filter(|&(_, c)| c == 'J')
                .fold(0_u8, |m, (i, _)| m | (1 << i));
            assert_eq!(NODE_PREFIX[n], prefix, "{}", NODE_IDS[n]);
        }
        assert_eq!(next(3, false), Next::Terminal(0)); // FFF: the walk
        assert_eq!(next(3, true), Next::Node(7)); // FF J -> FFJ
        assert_eq!(next(13, true), Next::Terminal(15));
        assert_eq!(next(7, false), Next::Terminal(4)); // SB jam, BB folds
        assert_eq!(next(0, true), Next::Node(2));
        // 15 terminals: the walk and every non-empty mask but the lone BB.
        let reachable = (0..16).filter(|&m| terminal_reachable(m)).count();
        assert_eq!(reachable, 15);
        for (seat, nodes) in SEAT_NODES.iter().enumerate() {
            for &n in *nodes {
                assert_eq!(NODE_ACTOR[n], seat);
            }
        }
    }

    #[test]
    fn three_max_is_the_tree_after_co_folds() {
        for &(id, n) in LAYOUT3.nodes {
            assert_eq!(NODE_IDS[n], format!("F{id}"));
        }
        for &(id, n) in LAYOUT4.nodes {
            assert_eq!(NODE_IDS[n], id);
        }
        assert_eq!(LAYOUT3.node("J"), Some(4));
        assert_eq!(LAYOUT3.seat("CO"), None);
        assert_eq!(LAYOUT3.seat("btn"), Some(BTN));
    }
}
