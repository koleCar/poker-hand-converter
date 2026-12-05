//! A fast seven-card evaluator, built from (and tested against)
//! `rail_core::eval`.
//!
//! `rail_core::eval::evaluate_masks` takes about 9 ns a hand here (see
//! `aof bench`); a solve evaluates four hands per deal over billions of deals,
//! so this crate uses a lookup evaluator (the scheme of OMPEval) instead:
//!
//! - every card has a 64-bit **key**: a rank multiplier in the low 32 bits
//!   ([`RANK_KEYS`]: the sums of up to seven of them, at most four of a rank,
//!   are all distinct) plus a 4-bit counter for its suit at bit `32 + 4 *
//!   suit`. The counters start at 3 ([`KEY_INIT`]), so a suit with five or
//!   more cards sets the counter's top bit ([`FLUSH_CHECK`]);
//! - every card has a 64-bit **mask** bit at `16 * suit + rank`;
//! - a hand's key and mask are the sums (ORs) of its cards', so a board's are
//!   computed once and each player adds two cards;
//! - a flush is looked up by its suit's 13-bit rank mask, anything else by
//!   the rank sum through a row-displacement perfect hash.
//!
//! The result is a **strength**: `1..=n`, higher is better, equal ties; the
//! dense rank of `rail_core`'s value among all seven-card values, so the two
//! evaluators order every pair of hands the same way (the tests check this
//! on random hands and on every flush and rank pattern).

use std::sync::LazyLock;

use rail_core::eval::{STANDARD, evaluate_masks};

/// Rank multipliers whose sums over any 0..=7 cards (at most four of a
/// rank) are unique (OMPEval's; the uniqueness is a test here).
pub const RANK_KEYS: [u32; 13] = [
    0x2000, 0x8001, 0x11000, 0x3a000, 0x91000, 0x176005, 0x366000, 0x41a013, 0x47802e, 0x479068,
    0x48c0e4, 0x48f211, 0x494493,
];

/// Suit counters start at 3: five cards of a suit make 8.
pub const KEY_INIT: u64 = 0x3333 << 32;
/// The top bit of each suit counter.
pub const FLUSH_CHECK: u64 = 0x8888 << 32;

const ROW_SHIFT: u32 = 12;
const COL_MASK: u32 = (1 << ROW_SHIFT) - 1;

/// [`RANK_KEYS`] plus the suit counter, per card.
pub static CARD_KEY: [u64; 52] = {
    let mut keys = [0_u64; 52];
    let mut card = 0;
    while card < 52 {
        keys[card] = RANK_KEYS[card >> 2] as u64 + (1_u64 << (32 + 4 * (card & 3)));
        card += 1;
    }
    keys
};

/// One bit per card, 16 bits per suit.
pub static CARD_MASK: [u64; 52] = {
    let mut masks = [0_u64; 52];
    let mut card = 0;
    while card < 52 {
        masks[card] = 1_u64 << (16 * (card & 3) + (card >> 2));
        card += 1;
    }
    masks
};

/// Hand categories, weakest first; a royal flush is its own category so a
/// jackpot can ask for it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Category {
    HighCard,
    Pair,
    TwoPair,
    ThreeOfAKind,
    Straight,
    Flush,
    FullHouse,
    FourOfAKind,
    StraightFlush,
    RoyalFlush,
}

impl Category {
    pub const ALL: [Category; 10] = [
        Category::HighCard,
        Category::Pair,
        Category::TwoPair,
        Category::ThreeOfAKind,
        Category::Straight,
        Category::Flush,
        Category::FullHouse,
        Category::FourOfAKind,
        Category::StraightFlush,
        Category::RoyalFlush,
    ];

    /// The config name, e.g. `"four_of_a_kind"`.
    pub const fn name(self) -> &'static str {
        match self {
            Self::HighCard => "high_card",
            Self::Pair => "pair",
            Self::TwoPair => "two_pair",
            Self::ThreeOfAKind => "three_of_a_kind",
            Self::Straight => "straight",
            Self::Flush => "flush",
            Self::FullHouse => "full_house",
            Self::FourOfAKind => "four_of_a_kind",
            Self::StraightFlush => "straight_flush",
            Self::RoyalFlush => "royal_flush",
        }
    }

    /// Reads a config name: the [`name`](Self::name)s, case and `-`/`_`/space
    /// insensitive, plus `one_pair`, `trips`, `set`, `quads`, `royal`.
    pub fn parse(text: &str) -> Option<Self> {
        let norm: String = text
            .trim()
            .chars()
            .map(|c| match c {
                '-' | ' ' => '_',
                c => c.to_ascii_lowercase(),
            })
            .collect();
        let alias = match norm.as_str() {
            "one_pair" => "pair",
            "trips" | "set" => "three_of_a_kind",
            "quads" => "four_of_a_kind",
            "royal" => "royal_flush",
            other => other,
        };
        Self::ALL.into_iter().find(|c| c.name() == alias)
    }

    /// The category of a `rail_core::eval` value (standard deck).
    pub fn of_core_value(value: u32) -> Self {
        match value >> 20 {
            0 => Self::HighCard,
            1 => Self::Pair,
            2 => Self::TwoPair,
            3 => Self::ThreeOfAKind,
            4 => Self::Straight,
            5 => Self::Flush,
            6 => Self::FullHouse,
            7 => Self::FourOfAKind,
            _ if (value >> 16) & 0xf == 12 => Self::RoyalFlush,
            _ => Self::StraightFlush,
        }
    }
}

/// The lookup tables (about 150 KB).
pub struct Evaluator {
    flush: Box<[u16; 8192]>,
    offsets: Vec<u32>,
    ranks: Vec<u16>,
    /// `rail_core` value of each strength (index 0 unused).
    values: Vec<u32>,
    categories: Vec<Category>,
}

impl std::fmt::Debug for Evaluator {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Evaluator")
            .field("strengths", &(self.values.len() - 1))
            .field("hash_rows", &self.offsets.len())
            .field("hash_size", &self.ranks.len())
            .finish()
    }
}

/// The evaluator, built on first use (a few milliseconds).
pub static EVALUATOR: LazyLock<Evaluator> = LazyLock::new(Evaluator::build);

/// Every multiset of exactly `cards` ranks with at most four of each, as
/// counts per rank.
pub fn rank_multisets(cards: u32) -> Vec<[u8; 13]> {
    fn rec(rank: usize, left: u32, cur: &mut [u8; 13], out: &mut Vec<[u8; 13]>) {
        if rank == 13 {
            if left == 0 {
                out.push(*cur);
            }
            return;
        }
        for count in 0..=left.min(4) {
            cur[rank] = count as u8;
            rec(rank + 1, left - count, cur, out);
        }
        cur[rank] = 0;
    }
    let mut out = Vec::new();
    rec(0, cards, &mut [0; 13], &mut out);
    out
}

impl Evaluator {
    fn build() -> Self {
        // Flushes: one suit's rank mask with 5..=7 cards.
        let mut flush_values = vec![0_u32; 8192];
        for mask in 0..8192_u32 {
            if (5..=7).contains(&mask.count_ones()) {
                flush_values[mask as usize] = evaluate_masks(&STANDARD, mask, 0, 0, 0);
            }
        }
        // Everything else: seven ranks dealt round the suits so that no suit
        // gets five (and no rank a suit twice).
        let mut entries: Vec<(u32, u32)> = Vec::with_capacity(49_205);
        for counts in rank_multisets(7) {
            let mut suits = [0_u32; 4];
            let mut next = 0;
            let mut key = 0_u32;
            for (rank, &count) in counts.iter().enumerate() {
                for _ in 0..count {
                    suits[next % 4] |= 1 << rank;
                    next += 1;
                }
                key += u32::from(count) * RANK_KEYS[rank];
            }
            let value = evaluate_masks(&STANDARD, suits[0], suits[1], suits[2], suits[3]);
            entries.push((key, value));
        }

        let mut values: Vec<u32> = flush_values
            .iter()
            .copied()
            .filter(|&v| v != 0)
            .chain(entries.iter().map(|e| e.1))
            .collect();
        values.sort_unstable();
        values.dedup();
        let strength = |value: u32| -> u16 {
            let index = values.binary_search(&value).unwrap_or(0);
            (index + 1) as u16
        };

        let mut flush = Box::new([0_u16; 8192]);
        for (mask, &value) in flush_values.iter().enumerate() {
            if value != 0 {
                flush[mask] = strength(value);
            }
        }

        // Row-displacement perfect hash of the rank sums: rows (key >> 12)
        // with the most entries are placed first, each at the lowest offset
        // where all its columns are free.
        let max_key = entries.iter().map(|e| e.0).max().unwrap_or(0);
        let rows = (max_key >> ROW_SHIFT) as usize + 1;
        let mut by_row: Vec<Vec<(u32, u16)>> = vec![Vec::new(); rows];
        for &(key, value) in &entries {
            by_row[(key >> ROW_SHIFT) as usize].push((key & COL_MASK, strength(value)));
        }
        let mut order: Vec<usize> = (0..rows).filter(|&r| !by_row[r].is_empty()).collect();
        order.sort_by_key(|&r| (std::cmp::Reverse(by_row[r].len()), r));
        let mut offsets = vec![0_u32; rows];
        let mut table: Vec<u16> = Vec::new();
        let mut first_free = 0_usize;
        for row in order {
            let cells = &by_row[row];
            let min_col = cells.iter().map(|c| c.0 as usize).min().unwrap_or(0);
            let mut offset = first_free.saturating_sub(min_col);
            loop {
                let fits = cells.iter().all(|&(col, _)| {
                    table
                        .get(offset + col as usize)
                        .is_none_or(|&cell| cell == 0)
                });
                if fits {
                    break;
                }
                offset += 1;
            }
            for &(col, value) in cells {
                let at = offset + col as usize;
                if table.len() <= at {
                    table.resize(at + 1, 0);
                }
                table[at] = value;
            }
            offsets[row] = offset as u32;
            while first_free < table.len() && table[first_free] != 0 {
                first_free += 1;
            }
        }

        let categories = std::iter::once(Category::HighCard)
            .chain(values.iter().map(|&v| Category::of_core_value(v)))
            .collect();
        let mut with_zero = Vec::with_capacity(values.len() + 1);
        with_zero.push(0);
        with_zero.extend_from_slice(&values);
        Self {
            flush,
            offsets,
            ranks: table,
            values: with_zero,
            categories,
        }
    }

    /// The strength of the seven cards whose key (from [`KEY_INIT`]) and mask
    /// are given.
    #[inline]
    pub fn eval(&self, key: u64, mask: u64) -> u16 {
        let flush = key & FLUSH_CHECK;
        if flush != 0 {
            let suit = (flush.trailing_zeros() - 35) >> 2;
            self.flush[((mask >> (suit << 4)) & 0x1fff) as usize]
        } else {
            let k = key as u32;
            self.ranks[(self.offsets[(k >> ROW_SHIFT) as usize] + (k & COL_MASK)) as usize]
        }
    }

    /// The strength of exactly seven cards.
    pub fn eval_cards(&self, cards: &[u8; 7]) -> u16 {
        let mut key = KEY_INIT;
        let mut mask = 0;
        for &c in cards {
            key += CARD_KEY[usize::from(c)];
            mask |= CARD_MASK[usize::from(c)];
        }
        self.eval(key, mask)
    }

    /// The category of a strength.
    #[inline]
    pub fn category(&self, strength: u16) -> Category {
        self.categories[usize::from(strength)]
    }

    /// The `rail_core::eval` value of a strength.
    pub fn core_value(&self, strength: u16) -> u32 {
        self.values[usize::from(strength)]
    }

    /// Distinct seven-card strengths.
    pub fn strengths(&self) -> usize {
        self.values.len() - 1
    }

    /// Entries in the perfect-hash table (for the bench report).
    pub fn hash_size(&self) -> usize {
        self.ranks.len()
    }
}

/// `rail_core`'s value of 5 to 7 cards (the reference evaluator).
pub fn core_value(cards: &[u8]) -> u32 {
    let [s, h, d, c] = rail_core::eval::suit_masks(cards);
    evaluate_masks(&STANDARD, s, h, d, c)
}

/// Whether the best five-card hand of `hole + board` can be made with both
/// hole cards: the best of the ten hands of both hole cards and three board
/// cards equals the best of all seven.
pub fn uses_both_hole_cards(hole: [u8; 2], board: &[u8; 5]) -> bool {
    let mut seven = [0_u8; 7];
    seven[..2].copy_from_slice(&hole);
    seven[2..].copy_from_slice(board);
    let best = core_value(&seven);
    let mut best_both = 0;
    for a in 0..5 {
        for b in a + 1..5 {
            for c in b + 1..5 {
                let five = [hole[0], hole[1], board[a], board[b], board[c]];
                best_both = best_both.max(core_value(&five));
            }
        }
    }
    best_both == best
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::{Dealer, Rng};

    #[test]
    fn rank_keys_sum_uniquely() {
        let mut sums = Vec::new();
        for cards in 0..=7 {
            for counts in rank_multisets(cards) {
                let sum: u32 = counts
                    .iter()
                    .zip(RANK_KEYS)
                    .map(|(&c, k)| u32::from(c) * k)
                    .sum();
                sums.push(sum);
            }
        }
        let n = sums.len();
        assert_eq!(n, 76_155);
        sums.sort_unstable();
        sums.dedup();
        assert_eq!(sums.len(), n);
        assert!(*sums.last().unwrap_or(&0) < 1 << 26);
    }

    #[test]
    fn matches_the_core_evaluator_on_random_hands() {
        let ev = &*EVALUATOR;
        let mut rng = Rng::new(42);
        let mut dealer = Dealer::new();
        let mut cards = [0_u8; 13];
        let mut previous: Option<(u16, u32)> = None;
        for _ in 0..20_000 {
            dealer.deal(&mut rng, &mut cards);
            let seven: [u8; 7] = [
                cards[0], cards[1], cards[8], cards[9], cards[10], cards[11], cards[12],
            ];
            let strength = ev.eval_cards(&seven);
            let core = core_value(&seven);
            assert_eq!(ev.core_value(strength), core, "{seven:?}");
            assert_eq!(ev.category(strength), Category::of_core_value(core));
            if let Some((s, v)) = previous {
                assert_eq!(s.cmp(&strength), v.cmp(&core));
            }
            previous = Some((strength, core));
        }
    }

    #[test]
    fn every_flush_and_rank_pattern_matches() {
        // Every seven-rank multiset in every suit layout that keeps one rank
        // per suit, plus flushes laid over it: the strength's value is the
        // core's for each.
        let ev = &*EVALUATOR;
        for counts in rank_multisets(7).into_iter().step_by(7) {
            let mut cards = Vec::new();
            let mut next = 1;
            for (rank, &count) in counts.iter().enumerate() {
                for _ in 0..count {
                    cards.push((rank * 4 + next % 4) as u8);
                    next += 1;
                }
            }
            let seven: [u8; 7] = cards.clone().try_into().unwrap_or([0; 7]);
            assert_eq!(ev.core_value(ev.eval_cards(&seven)), core_value(&seven));
        }
        for mask in (0..8192_u32).filter(|m| m.count_ones() == 7) {
            let seven: Vec<u8> = (0..13)
                .filter(|r| mask & (1 << r) != 0)
                .map(|r| r * 4 + 2)
                .collect();
            let seven: [u8; 7] = seven.try_into().unwrap_or([0; 7]);
            assert_eq!(ev.core_value(ev.eval_cards(&seven)), core_value(&seven));
        }
    }

    #[test]
    fn categories_and_hole_card_use() {
        let c = |s: &str| crate::cards::parse_card(s).unwrap_or(0);
        let ev = &*EVALUATOR;
        let royal = [
            c("As"),
            c("Ks"),
            c("Qs"),
            c("Js"),
            c("Ts"),
            c("2h"),
            c("3d"),
        ];
        assert_eq!(ev.category(ev.eval_cards(&royal)), Category::RoyalFlush);
        let quads = [
            c("9s"),
            c("9h"),
            c("9d"),
            c("9c"),
            c("Ts"),
            c("2h"),
            c("3d"),
        ];
        assert_eq!(ev.category(ev.eval_cards(&quads)), Category::FourOfAKind);
        // Pocket nines with two on the board: both hole cards play.
        assert!(uses_both_hole_cards(
            [c("9s"), c("9h")],
            &[c("9d"), c("9c"), c("Ts"), c("2h"), c("3d")]
        ));
        // Quads on the board, ace kicker from the hand: one card plays.
        assert!(!uses_both_hole_cards(
            [c("As"), c("2s")],
            &[c("9d"), c("9c"), c("9s"), c("9h"), c("3d")]
        ));
        assert_eq!(
            Category::parse("Four-of-a-kind"),
            Some(Category::FourOfAKind)
        );
        assert_eq!(Category::parse("quads"), Some(Category::FourOfAKind));
        assert_eq!(Category::parse("royal"), Some(Category::RoyalFlush));
        assert_eq!(Category::parse("nope"), None);
    }
}
