//! A hold'em spot for two or three players (docs/MULTIWAY.md §3.1): the
//! board, a range per player, the pot and one stack, a bet menu per street
//! and player. Streets after the board's are dealt one card at a time.

use rail_core::eval::{STANDARD, evaluate_masks};

use super::game::{Betting, GameSpec, Hands, MultiGame, Street, TreeCounts, build, count};
use crate::betting::BetMenu;
use crate::cards::{NUM_COMBOS, combo_cards};
use crate::tree::Rake;
use crate::{SolverInputError, input_error};

/// A spot as the window would send it.
#[derive(Debug, Clone, PartialEq)]
pub struct HoldemSpot {
    /// Three to five cards.
    pub board: Vec<u8>,
    /// 1,326 weights per player, first to act first.
    pub ranges: Vec<Vec<f64>>,
    /// The pot before this street: no one's.
    pub pot: f64,
    /// Chips behind for every player.
    pub stack: f64,
    /// Per street from the board's on, a menu per player.
    pub menus: Vec<Vec<BetMenu>>,
    /// Per street: raises after the first bet.
    pub raise_caps: Vec<u32>,
    pub all_in_threshold: f64,
    pub min_bet: f64,
    pub rake: Option<Rake>,
    /// Players already out at the root, a bit each (`GameSpec::folded`).
    pub folded: u8,
}

fn holdem_strength(board: &[u8], hand: [u8; 2]) -> f64 {
    let mut m = [0_u32; 4];
    for &c in board.iter().chain(&hand) {
        m[usize::from(c & 3)] |= 1 << (c >> 2);
    }
    f64::from(evaluate_masks(&STANDARD, m[0], m[1], m[2], m[3]))
}

/// Builds the spot's game.
///
/// # Errors
/// On a board of other than 3–5 cards, a menu or cap missing for a street,
/// a range of the wrong length, or one that is empty on the board.
pub fn build_holdem(spot: &HoldemSpot) -> Result<MultiGame, SolverInputError> {
    build(&spec_of(spot)?)
}

/// The spot's tree counted without building it, and each player's hands:
/// what [`super::memory_estimate`] reads.
///
/// # Errors
/// As [`build_holdem`].
pub fn count_holdem(spot: &HoldemSpot) -> Result<(TreeCounts, Vec<usize>), SolverInputError> {
    let spec = spec_of(spot)?;
    let hands = spec.hands.iter().map(Hands::len).collect();
    Ok((count(&spec)?, hands))
}

fn spec_of(spot: &HoldemSpot) -> Result<GameSpec, SolverInputError> {
    let players = spot.ranges.len();
    if !(3..=5).contains(&spot.board.len()) {
        return input_error("a hold'em spot starts on the flop, turn or river");
    }
    let streets_left = 6 - spot.board.len();
    if spot.menus.len() != streets_left || spot.raise_caps.len() != streets_left {
        return input_error(format!(
            "{streets_left} streets to play: a menu list and a raise cap each"
        ));
    }
    let board_mask = spot.board.iter().fold(0_u64, |m, &c| m | (1 << c));
    let mut hands = Vec::with_capacity(players);
    for (p, range) in spot.ranges.iter().enumerate() {
        if range.len() != NUM_COMBOS {
            return input_error(format!("player {p}: a range has {NUM_COMBOS} weights"));
        }
        let mut cards = Vec::new();
        let mut weights = Vec::new();
        for (i, &w) in range.iter().enumerate() {
            let (a, b) = combo_cards(i);
            if w > 0.0 && board_mask & ((1 << a) | (1 << b)) == 0 {
                cards.push([a, b]);
                weights.push(w);
            }
        }
        if cards.is_empty() {
            return input_error(format!(
                "player {p}: the range is empty once the board's cards are removed"
            ));
        }
        hands.push(Hands::new(cards, weights)?);
    }
    let streets = spot
        .menus
        .iter()
        .zip(&spot.raise_caps)
        .enumerate()
        .map(|(i, (menus, &raise_cap))| Street {
            deal: usize::from(i > 0),
            betting: Betting::NoLimit {
                menus: menus.clone(),
                raise_cap,
                all_in_threshold: spot.all_in_threshold,
                min_bet: spot.min_bet,
            },
        })
        .collect();
    Ok(GameSpec {
        players,
        deck: (0..52).collect(),
        hands,
        board: spot.board.clone(),
        streets,
        contrib: vec![0.0; players],
        dead: spot.pot,
        stack: spot.stack,
        rake: spot.rake,
        strength: holdem_strength,
        folded: spot.folded,
    })
}
