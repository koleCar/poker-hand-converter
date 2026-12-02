//! A three-way hold'em spot as the app sends it (docs/MULTIWAY.md §5 M4):
//! JSON, camelCase, and the memory a solve of it takes, known before the
//! tree is built (the setup's memory line).
//!
//! ```json
//! {
//!   "board": ["Ks", "5h", "3s"],
//!   "ranges": [[...1326 weights...], "base64 of 1326 f64", [...]],
//!   "pot": 8, "stack": 97.5,
//!   "menus": [
//!     [{"bet": [0.33], "raise": [], "allIn": true, "allInMaxPot": 3}, ...one per seat],
//!     [...turn...], [...river...]
//!   ],
//!   "raiseCaps": [0, 0, 0],
//!   "allInThreshold": 0.1, "minBet": 1,
//!   "rake": {"percent": 0.05, "cap": 3}
//! }
//! ```
//!
//! Seats are in postflop order, first to act first (BB, UTG, BTN). A river
//! re-solved below a fold adds `"folded": [0]` (the seats already out).

use crate::betting::BetMenu;
use crate::cards::{CardInput, RangeInput, parse_cards, to_range};
use crate::tree::Rake;
use crate::{SolverInputError, input_error};

use super::game::{MultiGame, TreeCounts};
use super::holdem::{HoldemSpot, build_holdem, count_holdem};
use super::solver::{Storage, memory_estimate};

#[derive(Debug, Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiSpotInput {
    /// Three to five cards.
    pub board: Vec<CardInput>,
    /// One per seat, first to act first: 1,326 weights or their base64.
    pub ranges: Vec<RangeInput>,
    /// The pot at the start: no one's.
    pub pot: f64,
    /// Chips behind for every player (one effective stack).
    pub stack: f64,
    /// Per street from the board's on, a menu per seat.
    pub menus: Vec<Vec<BetMenu>>,
    /// Per street: raises after the first bet (default none).
    #[serde(default)]
    pub raise_caps: Option<Vec<u32>>,
    /// A bet leaving less than this share of the called pot behind is all-in
    /// (default 0.1, the library's).
    #[serde(default)]
    pub all_in_threshold: Option<f64>,
    /// The smallest bet (default 1).
    #[serde(default)]
    pub min_bet: Option<f64>,
    #[serde(default)]
    pub rake: Option<Rake>,
    /// Seats already out (folded before the root): they never act, their
    /// range (the reach where they folded) only blocks cards. Two seats or
    /// more must be left. A river re-solved below a fold (§5 M6); empty for
    /// a solve from the flop, and then not written (a spot's hash is as before).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub folded: Vec<usize>,
}

impl MultiSpotInput {
    /// The spot, checked.
    ///
    /// # Errors
    /// On a bad board or range, a seat count other than 2 or 3, a pot or
    /// stack that is not a positive number.
    pub fn holdem(&self) -> Result<HoldemSpot, SolverInputError> {
        let board = parse_cards(&self.board)?;
        if !(2..=3).contains(&self.ranges.len()) {
            return input_error("a multiway spot has 2 or 3 seats");
        }
        if !(self.pot > 0.0 && self.pot.is_finite())
            || !(self.stack >= 0.0 && self.stack.is_finite())
        {
            return input_error("pot and stack must be positive numbers");
        }
        let ranges = self
            .ranges
            .iter()
            .map(to_range)
            .collect::<Result<Vec<_>, _>>()?;
        let mut folded = 0_u8;
        for &seat in &self.folded {
            if seat >= self.ranges.len() {
                return input_error(format!("folded seat {seat}: there is no such seat"));
            }
            folded |= 1 << seat;
        }
        let streets = 6_usize.saturating_sub(board.len());
        let raise_caps = self.raise_caps.clone().unwrap_or_else(|| vec![0; streets]);
        Ok(HoldemSpot {
            board,
            ranges,
            pot: self.pot,
            stack: self.stack,
            menus: self.menus.clone(),
            raise_caps,
            all_in_threshold: self.all_in_threshold.unwrap_or(0.1),
            min_bet: self.min_bet.unwrap_or(1.0),
            rake: self.rake,
            folded,
        })
    }

    /// Builds the game.
    ///
    /// # Errors
    /// As [`Self::holdem`] and [`build_holdem`].
    pub fn build(&self) -> Result<MultiGame, SolverInputError> {
        build_holdem(&self.holdem()?)
    }

    /// The tree's counts and each seat's hands, without building it.
    ///
    /// # Errors
    /// As [`Self::build`].
    pub fn counts(&self) -> Result<(TreeCounts, Vec<usize>), SolverInputError> {
        count_holdem(&self.holdem()?)
    }

    /// Bytes a solve takes in `storage` on `threads` workers, before anything
    /// is allocated (a fraction of a second: the tree is counted, not built).
    ///
    /// # Errors
    /// As [`Self::build`].
    pub fn memory_estimate(
        &self,
        storage: Storage,
        threads: usize,
    ) -> Result<u64, SolverInputError> {
        let (counts, hands) = self.counts()?;
        Ok(memory_estimate(&counts, &hands, storage, threads))
    }
}

/// `f32` when a solve in it fits two fifths of the computer's `memory`
/// (as the nodelock chooses), else 16-bit.
#[must_use]
pub fn choose_storage(f32_bytes: u64, memory: u64) -> Storage {
    if f32_bytes <= memory / 5 * 2 {
        Storage::F32
    } else {
        Storage::I16
    }
}
