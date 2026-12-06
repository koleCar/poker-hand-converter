//! A GG All-in or Fold hand as the AoF tracker's facts (docs/AOF-TRACKER.md
//! §4): the port of `derive()` in `tests/scripts/aof/hh/parse.mjs`, read off
//! the `PhfHand` the GG parser already gives instead of the text.
//!
//! - **Seats and positions.** The seats dealt in (a `Dealt to` line), and
//!   their positions clockwise from the button: four dealt `CO BTN SB BB`,
//!   three `BTN SB BB`, two `BTN BB` (heads-up the button posts the small
//!   blind and is named `BTN`, as `parse.mjs` names it; PHF calls it `SB`).
//!   The preflop order is the positions' order, [`crate::tree::SEATS`]
//!   without the seats not dealt in.
//! - **Decisions.** Every preflop fold (`F`) and call, bet or raise (`J`: in
//!   All-in or Fold every voluntary action is all the chips) in order, each
//!   at the node named by the actions before it in this hand - the node ids
//!   of [`crate::tree::NODE_IDS`] four-handed and of
//!   [`crate::tree::LAYOUT3`] three-handed. A preflop actor missing or out
//!   of order makes the hand [`AofHand::irregular`], as in `parse.mjs`.
//! - **Stacks.** At each decision the players not yet folded are live; a
//!   live player's effective stack is the smaller of his own and the biggest
//!   other live stack (starting stacks, blinds included). A decision is
//!   [`AofDecision::on_tree`] when the hand is three- or four-handed, regular,
//!   the actor has a position, and every live effective stack is within
//!   [`TREE_STACK_BB`] ± [`TREE_TOLERANCE_BB`] big blinds (`analyse.mjs`'s
//!   rule, plus the conditions without which no table has the node).
//! - **Hand classes.** Ours from the deal (always known); an opponent's only
//!   when he showed, in [`crate::cards::CLASSES`] order.
//! - **Money.** The hero's net and what he put in, from the PHF's results
//!   (cents of the stake's currency). GG's fixed fee per hand is charged
//!   outside the pot and never printed, so it is not here: the analysis adds
//!   it from the stake table.
//! - **Showdown and jackpot.** A showdown is two or more hands shown (every
//!   All-in or Fold showdown is all in). The AoF Jackpot condition is a
//!   straight flush that uses both hole cards on a full board
//!   ([`straight_flush_with_both_hole_cards`]), checked for every hand shown.

use rail_core::phf::{ActionType, PhfHand, PhfPlayer};
use serde::Serialize;

use crate::cards::{class_of, parse_card, rank, suit};

/// The stack of the equilibrium tables, in big blinds.
pub const TREE_STACK_BB: f64 = 8.0;

/// How far a live effective stack may be from [`TREE_STACK_BB`] for a
/// decision to count as on the tree (`analyse.mjs`'s `STACK_TOL_BB`).
pub const TREE_TOLERANCE_BB: f64 = 0.5;

/// Whether a hand with this site and id is a GG All-in or Fold hand: the id
/// is `AF` and digits, read by the GG parser (`ggpoker`) or, in builds before
/// 2026-12-05 or under a forced parser, by the generic reader (`standard`).
pub fn is_aof_id(site: &str, hand_id: &str) -> bool {
    let site = site.trim();
    (site.eq_ignore_ascii_case("ggpoker") || site.eq_ignore_ascii_case("standard"))
        && hand_id
            .strip_prefix("AF")
            .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
}

/// Whether `hand` is a GG All-in or Fold hand ([`is_aof_id`]).
pub fn is_aof(hand: &PhfHand) -> bool {
    is_aof_id(&hand.meta.site_id, &hand.meta.hand_id)
}

/// One seat dealt in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AofSeat {
    pub seat: u32,
    /// GG's name for the player: a hashed id in a PokerCraft download
    /// (`4305dec4`), `Hero` for us.
    pub player: String,
    /// `CO`, `BTN`, `SB` or `BB`; `None` when the positions could not be
    /// worked out (button not dealt in, more than four dealt, ...).
    pub position: Option<&'static str>,
    /// The starting stack, cents (before the blinds are posted).
    pub stack: i64,
    pub hero: bool,
    /// The hand class, when the cards are known (ours always, an
    /// opponent's when shown).
    pub class: Option<u8>,
}

/// One preflop decision.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AofDecision {
    /// The node: the actions before the actor (`""`, `"F"`, `"JJ"`, ...).
    pub node: String,
    pub player: String,
    pub position: Option<&'static str>,
    /// The actor's hand class, when known.
    pub class: Option<u8>,
    /// `J` (all in: a call, bet or raise) or `F`.
    pub jam: bool,
    /// The actor's effective stack, cents.
    pub eff: i64,
    /// [`AofDecision::eff`] in big blinds.
    pub eff_bb: f64,
    /// On the 8 bb tree (see the module docs).
    pub on_tree: bool,
}

impl AofDecision {
    /// `'J'` or `'F'`.
    pub fn action(&self) -> char {
        if self.jam { 'J' } else { 'F' }
    }
}

/// A GG All-in or Fold hand's facts.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AofHand {
    /// GG's id, `AF…`.
    pub hand_id: String,
    /// The PHF's `playedAt`: the time as printed, written as UTC.
    pub played_at: Option<String>,
    /// The stake's currency (`USD`) and blinds, cents.
    pub currency: String,
    pub small_blind: i64,
    pub big_blind: i64,
    pub table: Option<String>,
    pub button_seat: Option<u32>,
    /// Every seat dealt in, in seat order.
    pub dealt: Vec<AofSeat>,
    /// The hero's name, when the hand has one.
    pub hero: Option<String>,
    /// The hero's net result and what he put in (net of an uncalled bet
    /// returned), cents; `None` without a hero.
    pub hero_net: Option<i64>,
    pub hero_contributed: Option<i64>,
    /// Every preflop decision, in order.
    pub decisions: Vec<AofDecision>,
    /// Two or more hands were shown: an all-in showdown.
    pub showdown: bool,
    /// The players whose shown hand meets the AoF Jackpot condition.
    pub jackpot: Vec<String>,
    /// A preflop actor was missing or out of order: the node ids may not be
    /// the tree's.
    pub irregular: bool,
    /// Exactly one small blind and one big blind were posted, by the seats
    /// whose positions post them.
    pub blinds_ok: bool,
    /// What did not add up, in words (as `parse.mjs`'s `warnings`).
    pub warnings: Vec<String>,
}

impl AofHand {
    /// Seats dealt in.
    pub fn players(&self) -> usize {
        self.dealt.len()
    }

    /// The hero's seat, when he was dealt in.
    pub fn hero_seat(&self) -> Option<&AofSeat> {
        self.dealt.iter().find(|seat| seat.hero)
    }

    /// The hero's position, when known.
    pub fn hero_position(&self) -> Option<&'static str> {
        self.hero_seat().and_then(|seat| seat.position)
    }

    /// The hero's shown hand meets the AoF Jackpot condition.
    pub fn hero_jackpot(&self) -> bool {
        self.hero
            .as_ref()
            .is_some_and(|hero| self.jackpot.contains(hero))
    }
}

/// The class of two card codes, `None` unless exactly two valid cards.
pub fn class_of_codes(cards: &[String]) -> Option<u8> {
    match cards {
        [a, b] => Some(class_of(parse_card(a)?, parse_card(b)?)),
        _ => None,
    }
}

/// The AoF Jackpot rule (`straightFlushWithBothHoleCards` in `parse.mjs`):
/// the two hole cards are suited, and some five consecutive ranks of that
/// suit (the wheel A-5 counts) are all among the hole cards and the board,
/// both hole cards among them.
pub fn straight_flush_with_both_hole_cards(hole: &[String], board: &[String]) -> bool {
    let (Some(hole), Some(board)) = (cards_of(hole), cards_of(board)) else {
        return false;
    };
    if hole.len() != 2 || board.len() < 3 || suit(hole[0]) != suit(hole[1]) {
        return false;
    }
    let colour = suit(hole[0]);
    let mut have = 0_u16;
    for &card in hole.iter().chain(&board) {
        if suit(card) == colour {
            have |= 1 << rank(card);
        }
    }
    let hole_ranks = [rank(hole[0]), rank(hole[1])];
    // Windows of five ranks: A-5 (the wheel, top rank 3) up to T-A.
    (3_u8..=12).any(|top| {
        let window: [u8; 5] = if top == 3 {
            [12, 0, 1, 2, 3]
        } else {
            [top - 4, top - 3, top - 2, top - 1, top]
        };
        window.iter().all(|&r| have & (1 << r) != 0)
            && hole_ranks.iter().all(|r| window.contains(r))
    })
}

fn cards_of(codes: &[String]) -> Option<Vec<u8>> {
    codes.iter().map(|code| parse_card(code)).collect()
}

/// The positions clockwise from the button, by the number dealt in (none
/// for another count).
fn labels(dealt: usize) -> Option<&'static [&'static str]> {
    match dealt {
        2 => Some(&["BTN", "BB"]),
        3 => Some(&["BTN", "SB", "BB"]),
        4 => Some(&["BTN", "SB", "BB", "CO"]),
        _ => None,
    }
}

/// The preflop order of the positions (the tree's seat order).
const ORDER: [&str; 4] = ["CO", "BTN", "SB", "BB"];

/// The facts of one GG All-in or Fold hand. Never fails: what does not add up
/// is in [`AofHand::warnings`] and [`AofHand::irregular`].
pub fn derive(hand: &PhfHand) -> AofHand {
    let mut warnings = Vec::new();

    // The seats dealt in, in seat order, with their known cards: the deal's
    // (ours), else the first hand shown.
    let mut dealt: Vec<&PhfPlayer> = hand
        .players
        .iter()
        .filter(|player| player.dealt_announced)
        .collect();
    dealt.sort_by_key(|player| player.seat);
    let shows: Vec<(&str, &[String])> = hand
        .actions
        .iter()
        .filter(|action| action.kind == ActionType::Show)
        .filter_map(|action| {
            action
                .cards
                .as_deref()
                .filter(|cards| cards.len() == 2)
                .map(|cards| (action.player.as_str(), cards))
        })
        .collect();
    fn cards_of_player<'a>(
        player: &'a PhfPlayer,
        shows: &[(&str, &'a [String])],
    ) -> Option<&'a [String]> {
        if player.dealt_cards.is_empty() {
            shows
                .iter()
                .find(|(name, _)| *name == player.name)
                .map(|(_, cards)| *cards)
        } else {
            Some(player.dealt_cards.as_slice())
        }
    }

    // Positions: clockwise from the button.
    let n = dealt.len();
    let mut positions: Vec<Option<&'static str>> = vec![None; n];
    let button = hand.table.button_seat;
    match button.and_then(|seat| dealt.iter().position(|player| player.seat == seat)) {
        None => warnings.push(format!(
            "button seat {} not dealt in",
            button.map_or_else(|| "?".to_owned(), |seat| seat.to_string())
        )),
        Some(at) => match labels(n) {
            None => warnings.push(format!("{n} players dealt in")),
            Some(labels) => {
                for (k, label) in labels.iter().enumerate() {
                    positions[(at + k) % n] = Some(*label);
                }
            }
        },
    }
    let seats: Vec<AofSeat> = dealt
        .iter()
        .zip(&positions)
        .map(|(player, position)| AofSeat {
            seat: player.seat,
            player: player.name.clone(),
            position: *position,
            stack: player.starting_stack,
            hero: player.is_hero,
            class: cards_of_player(player, &shows).and_then(class_of_codes),
        })
        .collect();
    // The preflop order: the seats with a position, in the tree's order.
    let order: Vec<&AofSeat> = ORDER
        .iter()
        .filter_map(|label| seats.iter().find(|seat| seat.position == Some(*label)))
        .collect();
    let position_of = |name: &str| {
        seats
            .iter()
            .find(|seat| seat.player == name)
            .and_then(|seat| seat.position)
    };

    // The blinds agree with the positions.
    let posted = |kind: ActionType| -> Vec<&str> {
        hand.actions
            .iter()
            .filter(|action| action.kind == kind)
            .map(|action| action.player.as_str())
            .collect()
    };
    let (small, big) = (posted(ActionType::SmallBlind), posted(ActionType::BigBlind));
    let named = |label: &str| {
        seats
            .iter()
            .find(|seat| seat.position == Some(label))
            .map(|seat| seat.player.as_str())
    };
    let blinds_ok = small.len() == 1
        && big.len() == 1
        && Some(small[0]) == named(if n == 2 { "BTN" } else { "SB" })
        && Some(big[0]) == named("BB");
    if !blinds_ok {
        warnings.push(format!(
            "blinds do not match positions (SB {}, BB {})",
            small.join(","),
            big.join(",")
        ));
    }

    // Preflop decisions: every voluntary action is all the chips (J) or a
    // fold (F).
    let mut irregular = false;
    let mut node = String::new();
    let mut expected = 0;
    let mut steps: Vec<(String, &str, bool)> = Vec::new();
    for action in hand
        .actions
        .iter()
        .filter(|action| action.street == rail_core::phf::Street::Preflop)
    {
        let jam = match action.kind {
            ActionType::Fold => false,
            ActionType::Call | ActionType::Bet | ActionType::Raise => true,
            ActionType::Check => {
                warnings.push(format!("preflop action check by {}", action.player));
                continue;
            }
            _ => continue,
        };
        while expected < order.len() && order[expected].player != action.player {
            warnings.push(format!(
                "no preflop action for {}",
                order[expected].position.unwrap_or("?")
            ));
            irregular = true;
            expected += 1;
        }
        if expected >= order.len() {
            warnings.push(format!("out-of-order preflop action by {}", action.player));
            irregular = true;
        }
        steps.push((node.clone(), action.player.as_str(), jam));
        node.push(if jam { 'J' } else { 'F' });
        expected += 1;
    }

    // Effective stacks of the players still in at each decision.
    let big_blind = hand.game.big_blind;
    let tree_size = n == 3 || n == 4;
    let mut decisions = Vec::with_capacity(steps.len());
    for (index, (node, name, jam)) in steps.iter().enumerate() {
        let folded: Vec<&str> = steps[..index]
            .iter()
            .filter(|(_, _, jam)| !jam)
            .map(|(_, name, _)| *name)
            .collect();
        let live: Vec<&AofSeat> = order
            .iter()
            .copied()
            .filter(|seat| !folded.contains(&seat.player.as_str()))
            .collect();
        let effective = |own_name: &str, own: i64| {
            let others = live
                .iter()
                .filter(|seat| seat.player != own_name)
                .map(|seat| seat.stack)
                .max()
                .unwrap_or(0)
                .max(0);
            own.min(others)
        };
        let stack = |name: &str| {
            hand.players
                .iter()
                .find(|player| player.name == name)
                .map_or(0, |player| player.starting_stack)
        };
        let eff = effective(name, stack(name));
        let position = position_of(name);
        let near = |cents: i64| {
            big_blind > 0
                && (cents as f64 / big_blind as f64 - TREE_STACK_BB).abs() <= TREE_TOLERANCE_BB
        };
        let on_tree = tree_size
            && !irregular
            && position.is_some()
            && !live.is_empty()
            && live
                .iter()
                .all(|seat| near(effective(&seat.player, seat.stack)));
        decisions.push(AofDecision {
            node: node.clone(),
            player: (*name).to_owned(),
            position,
            class: seats
                .iter()
                .find(|seat| seat.player == *name)
                .and_then(|seat| seat.class),
            jam: *jam,
            eff,
            eff_bb: if big_blind > 0 {
                eff as f64 / big_blind as f64
            } else {
                0.0
            },
            on_tree,
        });
    }

    // Showdown: two or more hands shown. The jackpot: a shown hand that
    // makes a straight flush with both its hole cards on a full board.
    let showdown = shows.len() >= 2;
    let board = rail_core::phf::hand::primary_board(hand);
    let mut jackpot: Vec<String> = Vec::new();
    if board.len() >= 5 {
        for (name, cards) in &shows {
            if straight_flush_with_both_hole_cards(cards, &board)
                && !jackpot.iter().any(|known| known == name)
            {
                jackpot.push((*name).to_owned());
            }
        }
    }

    let hero = hand.players.iter().find(|player| player.is_hero);
    let hero_result = hero.and_then(|hero| {
        hand.results
            .players
            .iter()
            .find(|result| result.seat == hero.seat)
    });
    AofHand {
        hand_id: hand.meta.hand_id.clone(),
        played_at: hand.played_at.clone(),
        currency: hand.game.unit.code.clone(),
        small_blind: hand.game.small_blind,
        big_blind,
        table: hand.table.name.clone(),
        button_seat: button,
        dealt: seats,
        hero: hero.map(|hero| hero.name.clone()),
        hero_net: hero_result.map(|result| result.net),
        hero_contributed: hero_result.map(|result| result.contributed),
        decisions,
        showdown,
        jackpot,
        irregular,
        blinds_ok,
        warnings,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cards::class_name;

    fn codes(text: &str) -> Vec<String> {
        text.split_whitespace().map(str::to_owned).collect()
    }

    #[test]
    fn only_gg_and_generic_af_ids_are_aof() {
        assert!(is_aof_id("ggpoker", "AF1398802668"));
        assert!(is_aof_id(" GGPoker ", "AF1"));
        assert!(is_aof_id("standard", "AF443780601"));
        assert!(!is_aof_id("ggpoker", "HD1398802668"));
        assert!(!is_aof_id("ggpoker", "AF"));
        assert!(!is_aof_id("ggpoker", "AFx12"));
        assert!(!is_aof_id("pokerstars", "AF1398802668"));
    }

    #[test]
    fn the_jackpot_needs_both_hole_cards_in_the_straight_flush() {
        let sf = |hole: &str, board: &str| {
            straight_flush_with_both_hole_cards(&codes(hole), &codes(board))
        };
        assert!(sf("9h Th", "Jh Qh Kh 2c 3d"));
        assert!(sf("Ah 2h", "3h 4h 5h Kc Kd")); // the wheel
        assert!(sf("5s 7s", "3s 4s 6s 2c 2d"));
        // A straight flush on the board with one hole card: no.
        assert!(!sf("9h 2c", "Th Jh Qh Kh 3d"));
        // Suited hole cards, one of them outside the straight flush.
        assert!(!sf("9h 2h", "Th Jh Qh Kh 3d"));
        // A flush, no straight.
        assert!(!sf("9h Th", "Jh Qh 2h 2c 3d"));
        // Offsuit hole cards.
        assert!(!sf("9h Td", "Jh Qh Kh Th 3d"));
    }

    #[test]
    fn classes_are_the_chart_classes() {
        assert_eq!(
            class_of_codes(&codes("As Kd"))
                .map(usize::from)
                .map(class_name),
            Some("AKo")
        );
        assert_eq!(
            class_of_codes(&codes("5c Qc"))
                .map(usize::from)
                .map(class_name),
            Some("Q5s")
        );
        assert_eq!(
            class_of_codes(&codes("7s 7d"))
                .map(usize::from)
                .map(class_name),
            Some("77")
        );
        assert_eq!(class_of_codes(&codes("As")), None);
        assert_eq!(class_of_codes(&codes("As Kd Qh Jc")), None);
    }
}
