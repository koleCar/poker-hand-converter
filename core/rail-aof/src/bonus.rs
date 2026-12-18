//! Bonuses: promotions paid by the room on top of the pot (`game.bonuses`).
//!
//! Each bonus adds an expected amount in bb to some seats' result at a
//! terminal. The solver only ever sees the sum, in the payoff tables
//! ([`crate::game::Game::totals`]), so a new kind or a new condition field
//! is a change here (and in `config.rs`), not in the solver:
//!
//! - kinds that depend only on the terminal and on who wins (`perHand`,
//!   `perAllIn`, `perShowdown`, `perRake`) answer [`Bonus::terminal_amounts`]
//!   and are folded into the per-pattern tables once;
//! - card-dependent kinds (`handOutcome`) answer [`Bonus::deal_amounts`] per
//!   deal, after a cheap [`Bonus::may_trigger`] filter.
//!
//! **Exact expectation for rare prizes.** A `handOutcome` whose condition
//! is "both hole cards and three board cards make a straight flush" (or a
//! royal flush), paid to the maker whatever the result, is worth hundreds of
//! bb with a chance of a few in ten thousand: sampled on the one board of
//! each deal it would swamp the Monte Carlo noise. Its chance given the dealt
//! hole cards is a closed form (inclusion-exclusion over the five-rank
//! windows that contain both hole cards, the other players' cards removed),
//! so that rule pays `payout × probability × P(make it | hole cards)` at
//! every showdown instead of `payout × probability` on the boards that
//! make it: the same expectation, none of the variance.

use crate::cards::{CLASSES, class_index, rank, suit};
use crate::config::{
    Attribution, BonusKind, BonusSpec, Condition, Recipients, ResultCondition, ShowdownWho, Split,
};
use crate::eval7::{Category, EVALUATOR, core_value, uses_both_hole_cards};
use crate::game::{Terminal, attribution_index};
use crate::tree::PLAYERS;

/// A compiled bonus.
#[derive(Debug, Clone)]
pub struct Bonus {
    pub id: String,
    pub label: String,
    pub rule: Rule,
}

/// What a bonus pays.
#[derive(Debug, Clone)]
pub enum Rule {
    PerHand {
        ev: f64,
    },
    PerAllIn {
        ev: f64,
    },
    PerShowdown {
        ev: f64,
        who: ShowdownWho,
        split: Split,
    },
    PerRake {
        ev: f64,
        attribution: Attribution,
    },
    HandOutcome(Box<Jackpot>),
}

/// A `handOutcome` prize.
#[derive(Debug, Clone)]
pub struct Jackpot {
    pub who: Recipients,
    pub split: Split,
    pub payout: f64,
    pub probability: f64,
    classes: Option<[bool; CLASSES]>,
    min_category: Option<Category>,
    max_category: Option<Category>,
    uses_both: Option<bool>,
    both_min_category: Option<Category>,
    result: ResultCondition,
    min_all_in: u32,
    max_all_in: u32,
    min_pot: Option<f64>,
    /// Paid as its exact chance given the hole cards (see the module).
    expected: bool,
}

/// What a jackpot needs to know about a deal.
#[derive(Debug, Clone, Copy)]
pub struct DealView<'a> {
    /// Hole cards `[2i], [2i+1]`, board `[8..13]`.
    pub cards: &'a [u8; 13],
    pub classes: [u8; 4],
    pub strengths: [u16; 4],
}

impl DealView<'_> {
    fn hole(&self, seat: usize) -> [u8; 2] {
        [self.cards[2 * seat], self.cards[2 * seat + 1]]
    }

    fn board(&self) -> [u8; 5] {
        [
            self.cards[8],
            self.cards[9],
            self.cards[10],
            self.cards[11],
            self.cards[12],
        ]
    }
}

/// Per-seat facts computed at most once per deal. One deal's cache serves
/// every bonus, so a fact that depends on the bonus is kept per variant:
/// `make_prob[royal][seat]`, the straight-flush chance (`[0]`) apart from the
/// royal-only one (`[1]`), which a game paying both (WPT's Big Hand Jackpot)
/// asks for on the same deal.
#[derive(Debug, Clone, Copy, Default)]
pub struct DealCache {
    uses_both: [Option<bool>; 4],
    both_category: [Option<Category>; 4],
    make_prob: [[Option<f64>; 4]; 2],
}

/// Compiles the configured bonuses; `default_attribution` is the game's.
pub fn compile(
    specs: &[BonusSpec],
    default_attribution: Attribution,
) -> Result<Vec<Bonus>, String> {
    let mut out = Vec::with_capacity(specs.len());
    for spec in specs {
        let fail = |what: String| format!("bonus {}: {what}", spec.id);
        if out.iter().any(|b: &Bonus| b.id == spec.id) {
            return Err(fail("duplicate id".into()));
        }
        let finite = |x: f64, name: &str| {
            if x.is_finite() {
                Ok(x)
            } else {
                Err(fail(format!("{name} is not a number")))
            }
        };
        let rule = match &spec.kind {
            BonusKind::PerHand { ev_bb } => Rule::PerHand {
                ev: finite(*ev_bb, "evBb")?,
            },
            BonusKind::PerAllIn { ev_bb } => Rule::PerAllIn {
                ev: finite(*ev_bb, "evBb")?,
            },
            BonusKind::PerShowdown { ev_bb, who, split } => Rule::PerShowdown {
                ev: finite(*ev_bb, "evBb")?,
                who: *who,
                split: *split,
            },
            BonusKind::PerRake { ev_bb, attribution } => Rule::PerRake {
                ev: finite(*ev_bb, "evBb")?,
                attribution: attribution.unwrap_or(default_attribution),
            },
            BonusKind::HandOutcome {
                who,
                condition,
                payout_bb,
                probability,
                split,
            } => {
                if !(0.0..=1.0).contains(probability) {
                    return Err(fail(format!("probability {probability} is not in 0..1")));
                }
                Rule::HandOutcome(Box::new(
                    Jackpot::new(
                        *who,
                        condition,
                        finite(*payout_bb, "payoutBb")?,
                        *probability,
                        *split,
                    )
                    .map_err(fail)?,
                ))
            }
        };
        out.push(Bonus {
            id: spec.id.clone(),
            label: spec.label.clone().unwrap_or_else(|| spec.id.clone()),
            rule,
        });
    }
    Ok(out)
}

/// Divides `amount` among the seats of `recipients`.
fn pay(recipients: u8, amount: f64, split: Split) -> ([f64; PLAYERS], u8) {
    let mut out = [0.0; PLAYERS];
    let n = recipients.count_ones();
    if n == 0 {
        return (out, 0);
    }
    let each = match split {
        Split::Each => amount,
        Split::Shared => amount / f64::from(n),
    };
    for (seat, slot) in out.iter_mut().enumerate() {
        if recipients & (1 << seat) != 0 {
            *slot = each;
        }
    }
    (out, recipients)
}

impl Bonus {
    /// Whether the amounts depend on the cards beyond who wins.
    pub fn is_card_dependent(&self) -> bool {
        matches!(self.rule, Rule::HandOutcome(_))
    }

    /// The amount each seat gets at a terminal whose winners are `winners`
    /// (the uncontested winner's bit when there is no showdown), and the
    /// seats paid; `present` are the seats dealt in. `None` for a
    /// card-dependent bonus.
    pub fn terminal_amounts(
        &self,
        t: &Terminal,
        winners: u8,
        present: u8,
    ) -> Option<([f64; PLAYERS], u8)> {
        match &self.rule {
            Rule::PerHand { ev } => Some(pay(present, *ev, Split::Each)),
            Rule::PerAllIn { ev } => Some(pay(t.members(), *ev, Split::Each)),
            Rule::PerShowdown { ev, who, split } => {
                if !t.showdown {
                    return Some(([0.0; PLAYERS], 0));
                }
                let recipients = match who {
                    ShowdownWho::All => t.members(),
                    ShowdownWho::Winner => winners,
                    ShowdownWho::Loser => t.members() & !winners,
                };
                Some(pay(recipients, *ev, *split))
            }
            Rule::PerRake { ev, attribution } => {
                let shares = &t.rake_share[attribution_index(*attribution)];
                let mut out = [0.0; PLAYERS];
                let mut paid = 0;
                for seat in 0..PLAYERS {
                    out[seat] = ev * shares[seat];
                    if shares[seat] > 0.0 {
                        paid |= 1 << seat;
                    }
                }
                Some((out, paid))
            }
            Rule::HandOutcome(_) => None,
        }
    }

    /// Card-dependent bonuses: whether some seat could qualify in some
    /// showdown of this deal (the cheap per-hand part of the condition).
    #[inline]
    pub fn may_trigger(&self, deal: &DealView<'_>, cache: &mut DealCache, present: u8) -> bool {
        match &self.rule {
            Rule::HandOutcome(j) => j.may_trigger(deal, cache, present),
            _ => false,
        }
    }

    /// Jackpots: whether the bonus can pay at terminal `t` at all (a
    /// showdown with the right number of players and pot).
    pub fn pays_at(&self, t: &Terminal) -> bool {
        match &self.rule {
            Rule::HandOutcome(j) => j.pays_at(t),
            _ => false,
        }
    }

    /// Jackpots paid as their exact chance (see the module): per seat, the
    /// amount and the chance of being paid at any showdown the seat is in
    /// (where [`pays_at`](Self::pays_at)); `None` for other bonuses.
    #[inline]
    pub fn seat_amounts(
        &self,
        deal: &DealView<'_>,
        cache: &mut DealCache,
        present: u8,
    ) -> Option<([f64; PLAYERS], [f64; PLAYERS])> {
        match &self.rule {
            Rule::HandOutcome(j) if j.expected => Some(j.seat_amounts(deal, cache, present)),
            _ => None,
        }
    }

    /// Card-dependent bonuses at showdown terminal `t` (winners
    /// `winners`): the amount each seat gets, and the chance each seat is
    /// paid (the jackpot's `probability` included).
    pub fn deal_amounts(
        &self,
        deal: &DealView<'_>,
        cache: &mut DealCache,
        t: &Terminal,
        winners: u8,
        present: u8,
    ) -> ([f64; PLAYERS], [f64; PLAYERS]) {
        match &self.rule {
            Rule::HandOutcome(j) => j.amounts(deal, cache, t, winners, present),
            _ => ([0.0; PLAYERS], [0.0; PLAYERS]),
        }
    }

    /// The kind's config name.
    pub fn kind(&self) -> &'static str {
        match self.rule {
            Rule::PerHand { .. } => "perHand",
            Rule::PerAllIn { .. } => "perAllIn",
            Rule::PerShowdown { .. } => "perShowdown",
            Rule::PerRake { .. } => "perRake",
            Rule::HandOutcome(_) => "handOutcome",
        }
    }

    /// Whether a jackpot is paid as its exact chance (see the module).
    pub fn is_expected(&self) -> bool {
        matches!(&self.rule, Rule::HandOutcome(j) if j.expected)
    }
}

/// `C(n, k)` for `n <= 52`, `k <= 5`.
static CHOOSE: [[u32; 6]; 53] = {
    let mut t = [[0_u32; 6]; 53];
    let mut n = 0;
    while n < 53 {
        t[n][0] = 1;
        let mut k = 1;
        while k < 6 && k <= n {
            t[n][k] = t[n - 1][k - 1] + if k < n { t[n - 1][k] } else { 0 };
            k += 1;
        }
        n += 1;
    }
    t
};

fn choose(n: u32, k: u32) -> f64 {
    if k > n {
        return 0.0;
    }
    f64::from(CHOOSE[n as usize][k as usize])
}

/// The ranks of every five-rank straight, the wheel first.
const WINDOWS: [[u8; 5]; 10] = [
    [12, 0, 1, 2, 3],
    [0, 1, 2, 3, 4],
    [1, 2, 3, 4, 5],
    [2, 3, 4, 5, 6],
    [3, 4, 5, 6, 7],
    [4, 5, 6, 7, 8],
    [5, 6, 7, 8, 9],
    [6, 7, 8, 9, 10],
    [7, 8, 9, 10, 11],
    [8, 9, 10, 11, 12],
];

/// The chance that `hole` and three of the five board cards make a
/// straight flush (only the ace-high one when `royal`), the board being
/// five cards drawn from the `52 - dead.count_ones()` cards not in `dead`
/// (`dead` holds every hole card dealt, `hole` included).
pub fn straight_flush_with_both_chance(hole: [u8; 2], dead: u64, royal: bool) -> f64 {
    if suit(hole[0]) != suit(hole[1]) {
        return 0.0;
    }
    let s = suit(hole[0]);
    let (ra, rb) = (rank(hole[0]), rank(hole[1]));
    // The three missing cards of every window that holds both hole cards
    // and none of whose missing cards is dead (two ranks share at most four
    // windows).
    let mut needs = [0_u64; 4];
    let mut count = 0;
    for (w, window) in WINDOWS.iter().enumerate() {
        if royal && w != WINDOWS.len() - 1 {
            continue;
        }
        if !window.contains(&ra) || !window.contains(&rb) {
            continue;
        }
        let mut need = 0_u64;
        for &r in window {
            if r != ra && r != rb {
                need |= 1 << (r * 4 + s);
            }
        }
        if need & dead == 0 && count < needs.len() {
            needs[count] = need;
            count += 1;
        }
    }
    if count == 0 {
        return 0.0;
    }
    let needs = &needs[..count];
    let live = 52 - dead.count_ones();
    let all = choose(live, 5);
    let mut p = 0.0;
    for subset in 1_u32..(1 << count) {
        let union = needs
            .iter()
            .enumerate()
            .filter(|(i, _)| subset & (1 << i) != 0)
            .fold(0_u64, |m, (_, n)| m | n);
        let k = union.count_ones();
        if k > 5 {
            continue;
        }
        let term = choose(live - k, 5 - k) / all;
        if subset.count_ones() % 2 == 1 {
            p += term;
        } else {
            p -= term;
        }
    }
    p.max(0.0)
}

/// The best category of five cards made of both hole cards and three board
/// cards.
pub fn both_hole_cards_category(hole: [u8; 2], board: &[u8; 5]) -> Category {
    let mut best = 0;
    for a in 0..5 {
        for b in a + 1..5 {
            for c in b + 1..5 {
                best = best.max(core_value(&[
                    hole[0], hole[1], board[a], board[b], board[c],
                ]));
            }
        }
    }
    Category::of_core_value(best)
}

impl Jackpot {
    fn new(
        who: Recipients,
        c: &Condition,
        payout: f64,
        probability: f64,
        split: Split,
    ) -> Result<Self, String> {
        let classes = match &c.hole_classes {
            None => None,
            Some(names) => {
                let mut set = [false; CLASSES];
                for name in names {
                    let i = class_index(name)
                        .ok_or_else(|| format!("holeClasses: not a class: {name}"))?;
                    set[i] = true;
                }
                Some(set)
            }
        };
        let category = |name: &Option<String>, field: &str| -> Result<Option<Category>, String> {
            name.as_deref()
                .map(|n| Category::parse(n).ok_or_else(|| format!("{field}: not a category: {n}")))
                .transpose()
        };
        let min_all_in = c.min_all_in.unwrap_or(2).max(2);
        let max_all_in = c.max_all_in.unwrap_or(4).min(4);
        if min_all_in > max_all_in {
            return Err(format!("minAllIn {min_all_in} > maxAllIn {max_all_in}"));
        }
        let min_category = category(&c.min_category, "minCategory")?;
        let max_category = category(&c.max_category, "maxCategory")?;
        let both_min_category =
            category(&c.both_hole_cards_min_category, "bothHoleCardsMinCategory")?;
        let result = c.result.unwrap_or_default();
        let expected = result == ResultCondition::Any
            && min_category.is_none()
            && max_category.is_none()
            && c.uses_both_hole_cards.is_none()
            && matches!(
                both_min_category,
                Some(Category::StraightFlush | Category::RoyalFlush)
            )
            && who == Recipients::Qualifier
            && split == Split::Each;
        Ok(Self {
            who,
            split,
            payout,
            probability,
            classes,
            min_category,
            max_category,
            uses_both: c.uses_both_hole_cards,
            both_min_category,
            result,
            min_all_in,
            max_all_in,
            min_pot: c.min_pot_bb,
            expected,
        })
    }

    /// The condition's per-seat part that needs no board: the class, and
    /// the made category.
    #[inline]
    fn hand_ok(&self, deal: &DealView<'_>, seat: usize) -> bool {
        if let Some(set) = &self.classes
            && !set[usize::from(deal.classes[seat])]
        {
            return false;
        }
        if self.min_category.is_some() || self.max_category.is_some() {
            let cat = EVALUATOR.category(deal.strengths[seat]);
            if self.min_category.is_some_and(|m| cat < m)
                || self.max_category.is_some_and(|m| cat > m)
            {
                return false;
            }
        }
        if let Some(min) = self.both_min_category {
            // Both hole cards in a straight need ranks at most four apart
            // (the wheel's ace counts low); in a flush, one suit.
            let (x, y) = (deal.cards[2 * seat], deal.cards[2 * seat + 1]);
            let (a, b) = (rank(x), rank(y));
            let in_window =
                a != b && (a.abs_diff(b) <= 4 || (a == 12 && b <= 3) || (b == 12 && a <= 3));
            let suited = suit(x) == suit(y);
            let ok = match min {
                Category::StraightFlush | Category::RoyalFlush => suited && in_window,
                Category::Flush => suited,
                Category::Straight => in_window,
                _ => true,
            };
            if !ok {
                return false;
            }
        }
        true
    }

    /// The exact chance (expected mode) that `seat` makes the hand, given
    /// the hole cards of the seats dealt in (`present`).
    fn make_prob(
        &self,
        deal: &DealView<'_>,
        cache: &mut DealCache,
        seat: usize,
        present: u8,
    ) -> f64 {
        let royal = self.both_min_category == Some(Category::RoyalFlush);
        *cache.make_prob[usize::from(royal)][seat].get_or_insert_with(|| {
            let dead = (0..PLAYERS)
                .filter(|s| present & (1 << s) != 0)
                .fold(0_u64, |m, s| {
                    m | (1 << deal.cards[2 * s]) | (1 << deal.cards[2 * s + 1])
                });
            straight_flush_with_both_chance(deal.hole(seat), dead, royal)
        })
    }

    fn pays_at(&self, t: &Terminal) -> bool {
        t.showdown
            && t.count >= self.min_all_in
            && t.count <= self.max_all_in
            && self.min_pot.is_none_or(|m| t.pot >= m)
    }

    fn seat_amounts(
        &self,
        deal: &DealView<'_>,
        cache: &mut DealCache,
        present: u8,
    ) -> ([f64; PLAYERS], [f64; PLAYERS]) {
        let mut amounts = [0.0; PLAYERS];
        let mut paid = [0.0; PLAYERS];
        for seat in 0..PLAYERS {
            if present & (1 << seat) != 0 && self.hand_ok(deal, seat) {
                let p = self.make_prob(deal, cache, seat, present) * self.probability;
                paid[seat] = p;
                amounts[seat] = p * self.payout;
            }
        }
        (amounts, paid)
    }

    #[inline]
    fn may_trigger(&self, deal: &DealView<'_>, cache: &mut DealCache, present: u8) -> bool {
        (0..PLAYERS).any(|seat| {
            present & (1 << seat) != 0
                && self.hand_ok(deal, seat)
                && (!self.expected || self.make_prob(deal, cache, seat, present) > 0.0)
        })
    }

    fn amounts(
        &self,
        deal: &DealView<'_>,
        cache: &mut DealCache,
        t: &Terminal,
        winners: u8,
        present: u8,
    ) -> ([f64; PLAYERS], [f64; PLAYERS]) {
        let none = ([0.0; PLAYERS], [0.0; PLAYERS]);
        if !self.pays_at(t) {
            return none;
        }
        if self.expected {
            // Every dealt hand is dead for the board, in the showdown or not.
            let (mut amounts, mut paid) = self.seat_amounts(deal, cache, present);
            for seat in 0..PLAYERS {
                if t.members() & (1 << seat) == 0 {
                    amounts[seat] = 0.0;
                    paid[seat] = 0.0;
                }
            }
            return (amounts, paid);
        }
        let mut qualifiers = 0_u8;
        for seat in 0..PLAYERS {
            if t.members() & (1 << seat) == 0 || !self.hand_ok(deal, seat) {
                continue;
            }
            let won = winners & (1 << seat) != 0;
            let result_ok = match self.result {
                ResultCondition::Win => won,
                ResultCondition::Lose => !won,
                ResultCondition::Split => won && winners.count_ones() > 1,
                ResultCondition::Any => true,
            };
            if !result_ok {
                continue;
            }
            if let Some(need) = self.uses_both {
                let both = *cache.uses_both[seat]
                    .get_or_insert_with(|| uses_both_hole_cards(deal.hole(seat), &deal.board()));
                if both != need {
                    continue;
                }
            }
            if let Some(min) = self.both_min_category {
                let cat = *cache.both_category[seat].get_or_insert_with(|| {
                    both_hole_cards_category(deal.hole(seat), &deal.board())
                });
                if cat < min {
                    continue;
                }
            }
            qualifiers |= 1 << seat;
        }
        if qualifiers == 0 {
            return none;
        }
        let recipients = match self.who {
            Recipients::Qualifier => qualifiers,
            Recipients::Winner => winners,
            Recipients::Loser => t.members() & !winners,
            Recipients::AllInPlayers => t.members(),
            Recipients::Table => present,
            Recipients::Folded => present & !t.members(),
        };
        let (amounts, mask) = pay(recipients, self.payout * self.probability, self.split);
        let mut paid = [0.0; PLAYERS];
        for (seat, slot) in paid.iter_mut().enumerate() {
            if mask & (1 << seat) != 0 {
                *slot = self.probability;
            }
        }
        (amounts, paid)
    }

    /// Sampled mode only: whether `seat` qualifies on this deal's board at
    /// terminal `t` (for tests).
    pub fn qualifies(&self, deal: &DealView<'_>, t: &Terminal, winners: u8, seat: usize) -> bool {
        let mut cache = DealCache::default();
        let mut sampled = self.clone();
        sampled.expected = false;
        sampled.amounts(deal, &mut cache, t, winners, 0b1111).1[seat] > 0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::{Dealer, Rng, class_of, parse_card};
    use crate::config::{GameConfig, Recipients};
    use crate::eval7::EVALUATOR;
    use crate::game::{Game, pattern_code, winners};

    fn aof_jackpot() -> Jackpot {
        let condition = Condition {
            both_hole_cards_min_category: Some("straight_flush".into()),
            ..Condition::default()
        };
        Jackpot::new(Recipients::Qualifier, &condition, 736.0, 1.0, Split::Each)
            .unwrap_or_else(|e| panic!("{e}"))
    }

    fn deal(holes: [&str; 8], board: [&str; 5]) -> ([u8; 13], [u8; 4], [u16; 4]) {
        let mut cards = [0_u8; 13];
        for (i, c) in holes.iter().chain(board.iter()).enumerate() {
            cards[i] = parse_card(c).unwrap_or_else(|| panic!("{c}"));
        }
        let mut classes = [0; 4];
        let mut strengths = [0; 4];
        for s in 0..4 {
            classes[s] = class_of(cards[2 * s], cards[2 * s + 1]);
            let seven = [
                cards[2 * s],
                cards[2 * s + 1],
                cards[8],
                cards[9],
                cards[10],
                cards[11],
                cards[12],
            ];
            strengths[s] = EVALUATOR.eval_cards(&seven);
        }
        (cards, classes, strengths)
    }

    /// Seat 0 (CO) and seat 3 (BB) all in; the jackpot condition for CO.
    fn co_qualifies(holes: [&str; 8], board: [&str; 5]) -> bool {
        let game = Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"));
        let (cards, classes, strengths) = deal(holes, board);
        let view = DealView {
            cards: &cards,
            classes,
            strengths,
        };
        let t = &game.terminals[0b1001];
        let w = winners(pattern_code(strengths), 0b1001);
        aof_jackpot().qualifies(&view, t, w, 0)
    }

    #[test]
    fn the_aof_jackpot_needs_both_hole_cards_in_a_straight_flush() {
        let others = ["2c", "2d", "3c", "3d", "4c", "4d"];
        let h = |a: &'static str, b: &'static str| -> [&'static str; 8] {
            [
                a, b, others[0], others[1], others[2], others[3], others[4], others[5],
            ]
        };
        // 9h8h with 7h6h5h: a straight flush of both hole cards: paid.
        assert!(co_qualifies(h("9h", "8h"), ["7h", "6h", "5h", "Kc", "Ad"]));
        // The wheel: Ah2h with 3h4h5h.
        assert!(co_qualifies(h("Ah", "2h"), ["3h", "4h", "5h", "Kc", "Kd"]));
        // Royal: AsKs with QsJsTs.
        assert!(co_qualifies(h("As", "Ks"), ["Qs", "Js", "Ts", "2h", "7d"]));
        // Only one hole card in the straight flush (9h with 8h..5h on the
        // board): not paid, though the best hand is a straight flush.
        assert!(!co_qualifies(h("9h", "Kc"), ["8h", "7h", "6h", "5h", "Ad"]));
        // A straight flush on the board, the hole cards making none: not paid.
        assert!(!co_qualifies(h("As", "Ad"), ["9h", "8h", "7h", "6h", "5h"]));
        // A higher straight flush on the board, the hole cards making a
        // lower one with three board cards: paid (the rule asks for a
        // straight flush of both hole cards, not the best hand).
        assert!(co_qualifies(h("3h", "4h"), ["5h", "6h", "7h", "8h", "9h"]));
        // A flush and a straight but no straight flush: not paid.
        assert!(!co_qualifies(h("9h", "8h"), ["7h", "6c", "5h", "2h", "Kd"]));
        // Both hole cards in the best straight flush (7-J), with a lower one
        // also there: paid once.
        assert!(co_qualifies(h("9h", "8h"), ["7h", "6h", "5h", "Th", "Jh"]));
    }

    #[test]
    fn the_exact_chance_is_the_enumeration() {
        // 7h6h against three other hands, one of them holding 8h (which
        // kills two of the four windows): enumerate every board.
        let holes = ["7h", "6h", "8h", "Kd", "As", "Ac", "2d", "2c"];
        let cards: Vec<u8> = holes.iter().map(|c| parse_card(c).unwrap_or(0)).collect();
        let dead = cards.iter().fold(0_u64, |m, &c| m | (1 << c));
        let live: Vec<u8> = (0..52).filter(|c| dead & (1 << c) == 0).collect();
        let mut hits = 0_u64;
        let mut boards = 0_u64;
        let hole = [cards[0], cards[1]];
        for a in 0..live.len() {
            for b in a + 1..live.len() {
                for c in b + 1..live.len() {
                    for d in c + 1..live.len() {
                        for e in d + 1..live.len() {
                            let board = [live[a], live[b], live[c], live[d], live[e]];
                            boards += 1;
                            // Fewer than three hearts on the board: no
                            // straight flush with the two hearts in hand.
                            let hearts =
                                board.iter().filter(|&&x| suit(x) == suit(hole[0])).count();
                            if hearts >= 3
                                && both_hole_cards_category(hole, &board) >= Category::StraightFlush
                            {
                                hits += 1;
                            }
                        }
                    }
                }
            }
        }
        let exact = hits as f64 / boards as f64;
        let closed = straight_flush_with_both_chance(hole, dead, false);
        assert!((exact - closed).abs() < 1e-12, "{exact} vs {closed}");
        assert!(closed > 0.0);
        // Offsuit, a pair, too far apart: never.
        let c = |s: &str| parse_card(s).unwrap_or(0);
        assert_eq!(
            straight_flush_with_both_chance([c("7h"), c("6d")], 0, false),
            0.0
        );
        assert_eq!(
            straight_flush_with_both_chance([c("Kh"), c("5h")], 0, false),
            0.0
        );
        let wheel = straight_flush_with_both_chance([c("Ah"), c("5h")], 0, false);
        let royal_only = straight_flush_with_both_chance([c("Ah"), c("Kh")], 0, true);
        assert!(wheel > 0.0 && royal_only > 0.0);
        assert_eq!(
            straight_flush_with_both_chance([c("9h"), c("8h")], 0, true),
            0.0
        );
    }

    #[test]
    fn a_royal_jackpot_next_to_a_straight_flush_one_keeps_its_own_chance() {
        // WPT's Big Hand Jackpot pays a straight flush and, more, a royal:
        // two exact jackpots asked on one deal's cache.
        let royal = {
            let condition = Condition {
                both_hole_cards_min_category: Some("royal_flush".into()),
                ..Condition::default()
            };
            Jackpot::new(Recipients::Qualifier, &condition, 400.0, 1.0, Split::Each)
                .unwrap_or_else(|e| panic!("{e}"))
        };
        let straight = aof_jackpot();
        assert!(royal.expected && straight.expected);
        // CO holds JhTh (four straight-flush windows, one of them royal).
        let (cards, classes, strengths) = deal(
            ["Jh", "Th", "2c", "3d", "4s", "5c", "7d", "8c"],
            ["2d", "3s", "4c", "9s", "Kd"],
        );
        let view = DealView {
            cards: &cards,
            classes,
            strengths,
        };
        let mut cache = DealCache::default();
        let (_, p_straight) = straight.seat_amounts(&view, &mut cache, 0b1111);
        let (_, p_royal) = royal.seat_amounts(&view, &mut cache, 0b1111);
        let dead = cards[..8].iter().fold(0_u64, |m, &c| m | (1 << c));
        let hole = [cards[0], cards[1]];
        assert_eq!(
            p_straight[0],
            straight_flush_with_both_chance(hole, dead, false)
        );
        assert_eq!(
            p_royal[0],
            straight_flush_with_both_chance(hole, dead, true)
        );
        assert!(p_royal[0] > 0.0 && p_royal[0] < p_straight[0] / 2.0);
        // Asked the other way round on a fresh cache: the same answers.
        let mut cache = DealCache::default();
        assert_eq!(
            royal.seat_amounts(&view, &mut cache, 0b1111).1[0],
            p_royal[0]
        );
        assert_eq!(
            straight.seat_amounts(&view, &mut cache, 0b1111).1[0],
            p_straight[0]
        );
    }

    #[test]
    fn exact_mode_pays_the_sampled_mean() {
        // Over random deals the expected-mode amount and the sampled
        // indicator agree on average (to the sampling error).
        let game = Game::new(GameConfig::plain(8.0)).unwrap_or_else(|e| panic!("{e}"));
        let j = aof_jackpot();
        assert!(j.expected);
        let t = &game.terminals[0b1111];
        let mut rng = Rng::new(17);
        let mut dealer = Dealer::new();
        let (mut sampled, mut expected) = (0.0, 0.0);
        let mut cards = [0_u8; 13];
        let n = 40_000;
        for _ in 0..n {
            dealer.deal(&mut rng, &mut cards);
            let (classes, strengths) = {
                let mut cl = [0; 4];
                let mut st = [0; 4];
                for s in 0..4 {
                    cl[s] = class_of(cards[2 * s], cards[2 * s + 1]);
                    let seven = [
                        cards[2 * s],
                        cards[2 * s + 1],
                        cards[8],
                        cards[9],
                        cards[10],
                        cards[11],
                        cards[12],
                    ];
                    st[s] = EVALUATOR.eval_cards(&seven);
                }
                (cl, st)
            };
            let view = DealView {
                cards: &cards,
                classes,
                strengths,
            };
            let w = winners(pattern_code(strengths), 0b1111);
            let mut cache = DealCache::default();
            expected += j
                .amounts(&view, &mut cache, t, w, 0b1111)
                .0
                .iter()
                .sum::<f64>();
            for s in 0..4 {
                if j.qualifies(&view, t, w, s) {
                    sampled += 736.0;
                }
            }
        }
        let (e, s) = (expected / f64::from(n), sampled / f64::from(n));
        // Four random hands: about 0.17 bb each (one hand in 4,300 makes
        // it); the sampled mean's standard error is 736 sqrt(hits) / n.
        assert!(e > 0.4 && e < 1.0, "{e}");
        let se = 736.0 * (s * f64::from(n) / 736.0).sqrt() / f64::from(n);
        assert!((e - s).abs() < 4.0 * se.max(0.05), "{e} vs {s} (se {se})");
    }
}
