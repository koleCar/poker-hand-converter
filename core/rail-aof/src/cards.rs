//! Cards, the 169 starting-hand classes and the deal sampler.
//!
//! A card is `rank * 4 + suit` (rank 0..=12 for deuce..ace, suit 0..=3), the
//! index `rail_core::eval` uses. A class is the chart's grid index
//! (`row * 13 + col` over `AKQJT98765432`, pairs on the diagonal, suited above
//! it, offsuit below), the order of `CLASS_NAMES` in
//! `packages/ui/charts/model.ts`, so `CLASS_NAMES[c]` is [`class_name`]`(c)`.

use std::sync::LazyLock;

/// Starting-hand classes.
pub const CLASSES: usize = 169;

/// Rank characters, deuce to ace (`rail_core::cards::RANKS`).
pub const RANK_CHARS: [char; 13] = [
    '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A',
];

/// Suit characters in card-index order (`rail_core::cards::SUITS`).
pub const SUIT_CHARS: [char; 4] = ['s', 'h', 'd', 'c'];

/// The rank of a card, 0 (deuce) to 12 (ace).
#[inline]
pub const fn rank(card: u8) -> u8 {
    card >> 2
}

/// The suit of a card, 0..=3.
#[inline]
pub const fn suit(card: u8) -> u8 {
    card & 3
}

/// A card code like `"Ah"`.
pub fn card_code(card: u8) -> String {
    let mut code = String::with_capacity(2);
    code.push(RANK_CHARS[usize::from(rank(card))]);
    code.push(SUIT_CHARS[usize::from(suit(card))]);
    code
}

/// The card of a code like `"Ah"` (case-insensitive), or `None`.
pub fn parse_card(code: &str) -> Option<u8> {
    let mut chars = code.trim().chars();
    let r = chars.next()?.to_ascii_uppercase();
    let s = chars.next()?.to_ascii_lowercase();
    if chars.next().is_some() {
        return None;
    }
    let r = RANK_CHARS.iter().position(|&c| c == r)?;
    let s = SUIT_CHARS.iter().position(|&c| c == s)?;
    Some((r * 4 + s) as u8)
}

/// The class of two distinct cards.
#[inline]
pub fn class_of(a: u8, b: u8) -> u8 {
    CLASS_OF[usize::from(a) * 52 + usize::from(b)]
}

const fn class_of_slow(a: u8, b: u8) -> u8 {
    let (ra, rb) = (rank(a), rank(b));
    let (hi, lo) = if ra >= rb { (ra, rb) } else { (rb, ra) };
    let (gh, gl) = (12 - hi, 12 - lo);
    if hi == lo {
        gh * 13 + gh
    } else if suit(a) == suit(b) {
        gh * 13 + gl
    } else {
        gl * 13 + gh
    }
}

static CLASS_OF: [u8; 52 * 52] = {
    let mut table = [0_u8; 52 * 52];
    let mut a = 0;
    while a < 52 {
        let mut b = 0;
        while b < 52 {
            table[a * 52 + b] = class_of_slow(a as u8, b as u8);
            b += 1;
        }
        a += 1;
    }
    table
};

/// The chart name of a class: `AA`, `AKs`, `AKo`.
pub fn class_name(class: usize) -> &'static str {
    CLASS_NAMES[class].as_str()
}

/// Every class name in class order.
pub static CLASS_NAMES: LazyLock<Vec<String>> = LazyLock::new(|| {
    const GRID: [char; 13] = [
        'A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3', '2',
    ];
    (0..CLASSES)
        .map(|i| {
            let (row, col) = (i / 13, i % 13);
            let (a, b) = (GRID[row], GRID[col]);
            if row == col {
                format!("{a}{a}")
            } else if row < col {
                format!("{a}{b}s")
            } else {
                format!("{b}{a}o")
            }
        })
        .collect()
});

/// The class of a chart name (`KAs` reads as `AKs`), or `None`.
pub fn class_index(name: &str) -> Option<usize> {
    let name = name.trim();
    if let Some(i) = CLASS_NAMES.iter().position(|n| n == name) {
        return Some(i);
    }
    let chars: Vec<char> = name.chars().collect();
    if chars.len() == 3 && (chars[2] == 's' || chars[2] == 'o') {
        let swapped: String = [chars[1], chars[0], chars[2]].iter().collect();
        return CLASS_NAMES.iter().position(|n| *n == swapped);
    }
    None
}

/// Combos of a class before card removal: 6 for a pair, 4 suited, 12 offsuit.
pub const fn combos_of(class: usize) -> u32 {
    let (row, col) = (class / 13, class % 13);
    if row == col {
        6
    } else if row < col {
        4
    } else {
        12
    }
}

/// Every combo of a class (low card first).
pub fn class_combos(class: usize) -> Vec<[u8; 2]> {
    let mut out = Vec::new();
    for a in 0..52_u8 {
        for b in a + 1..52 {
            if usize::from(class_of(a, b)) == class {
                out.push([a, b]);
            }
        }
    }
    out
}

/* ------------------------------------------------------------------ rng - */

/// `splitmix64`: seeds the generator and mixes stream ids.
#[inline]
pub fn splitmix64(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

/// The seed of one deterministic stream: a run seed and two stream ids (an
/// iteration and a chunk, say), mixed so neighbouring ids are unrelated.
pub fn stream_seed(seed: u64, a: u64, b: u64) -> u64 {
    let mut s = seed ^ 0x6a09_e667_f3bc_c908;
    let x = splitmix64(&mut s);
    let mut s = x ^ a.wrapping_mul(0xd6e8_feb8_6659_fd93);
    let y = splitmix64(&mut s);
    let mut s = y ^ b.wrapping_mul(0xa076_1d64_78bd_642f);
    splitmix64(&mut s)
}

/// `xoshiro256++`: fast, 256 bits of state, good enough for Monte Carlo.
#[derive(Debug, Clone)]
pub struct Rng {
    s: [u64; 4],
}

impl Rng {
    pub fn new(seed: u64) -> Self {
        let mut st = seed;
        let s = [
            splitmix64(&mut st),
            splitmix64(&mut st),
            splitmix64(&mut st),
            splitmix64(&mut st),
        ];
        Self { s }
    }

    #[inline]
    pub fn next_u64(&mut self) -> u64 {
        let s = &mut self.s;
        let result = s[0].wrapping_add(s[3]).rotate_left(23).wrapping_add(s[0]);
        let t = s[1] << 17;
        s[2] ^= s[0];
        s[3] ^= s[1];
        s[1] ^= s[2];
        s[0] ^= s[3];
        s[2] ^= t;
        s[3] = s[3].rotate_left(45);
        result
    }

    /// Uniform in `0..n` (`n` small): Lemire's multiply-shift; the bias is
    /// below `n / 2^64`.
    #[inline]
    pub fn below(&mut self, n: u32) -> u32 {
        ((u128::from(self.next_u64()) * u128::from(n)) >> 64) as u32
    }

    /// Uniform in `[0, 1)`.
    #[inline]
    pub fn unit(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 * (1.0 / (1_u64 << 53) as f64)
    }
}

/// Deals 13 distinct cards (four hole pairs and a board) by a partial
/// Fisher-Yates shuffle of a deck it keeps between deals: from any order of
/// the deck the 13 cards drawn are a uniform sample.
#[derive(Debug, Clone)]
pub struct Dealer {
    deck: [u8; 52],
}

impl Default for Dealer {
    fn default() -> Self {
        Self::new()
    }
}

impl Dealer {
    pub fn new() -> Self {
        let mut deck = [0_u8; 52];
        for (i, card) in deck.iter_mut().enumerate() {
            *card = i as u8;
        }
        Self { deck }
    }

    /// `out[2i], out[2i+1]`: seat `i`'s hole cards; `out[8..13]`: the board.
    #[inline]
    pub fn deal(&mut self, rng: &mut Rng, out: &mut [u8; 13]) {
        for (i, slot) in out.iter_mut().enumerate() {
            let j = i + rng.below((52 - i) as u32) as usize;
            self.deck.swap(i, j);
            *slot = self.deck[i];
        }
    }

    /// Deals `n` cards (at most 52) into `out[..n]`, skipping `dead` cards
    /// (a bit mask): used by the equity checks with fixed hole cards.
    pub fn deal_excluding(&mut self, rng: &mut Rng, dead: u64, out: &mut [u8]) {
        let mut live = [0_u8; 52];
        let mut count = 0;
        for card in 0..52_u8 {
            if dead & (1 << card) == 0 {
                live[count] = card;
                count += 1;
            }
        }
        for (i, slot) in out.iter_mut().enumerate() {
            let j = i + rng.below((count - i) as u32) as usize;
            live.swap(i, j);
            *slot = live[i];
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn class_names_follow_the_chart_grid() {
        assert_eq!(class_name(0), "AA");
        assert_eq!(class_name(1), "AKs");
        assert_eq!(class_name(13), "AKo");
        assert_eq!(class_name(14), "KK");
        assert_eq!(class_name(168), "22");
        assert_eq!(class_name(12), "A2s");
        assert_eq!(class_name(156), "A2o");
        assert_eq!(class_index("KAs"), Some(1));
        assert_eq!(class_index("72o"), class_index("27o"));
    }

    #[test]
    fn classes_count_every_combo_once() {
        let mut total = 0;
        for c in 0..CLASSES {
            let combos = class_combos(c);
            assert_eq!(combos.len() as u32, combos_of(c), "{}", class_name(c));
            total += combos.len();
        }
        assert_eq!(total, 1326);
        let ah = parse_card("Ah").unwrap_or(0);
        let kh = parse_card("Kh").unwrap_or(0);
        let ks = parse_card("Ks").unwrap_or(0);
        assert_eq!(class_name(usize::from(class_of(ah, kh))), "AKs");
        assert_eq!(class_name(usize::from(class_of(ks, ah))), "AKo");
        assert_eq!(card_code(ah), "Ah");
    }

    #[test]
    fn deals_are_distinct_cards() {
        let mut rng = Rng::new(7);
        let mut dealer = Dealer::new();
        let mut out = [0_u8; 13];
        let mut seen = [0_u32; 52];
        for _ in 0..2000 {
            dealer.deal(&mut rng, &mut out);
            let mut mask = 0_u64;
            for &c in &out {
                assert!(c < 52);
                assert_eq!(mask & (1 << c), 0);
                mask |= 1 << c;
                seen[usize::from(c)] += 1;
            }
        }
        // 26000 cards over 52: every card about 500 times.
        assert!(seen.iter().all(|&n| (380..=620).contains(&n)), "{seen:?}");
    }
}
