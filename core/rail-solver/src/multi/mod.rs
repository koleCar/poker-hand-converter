//! Solving spots with three players (docs/MULTIWAY.md): the game and its
//! tree for two or three seats, discounted CFR with NashConv, and small
//! games to check it on.
//!
//! The app is its only user, so unlike the heads-up engine this has no
//! TypeScript twin and no parity rule; its reference is its own brute-force
//! terminals (`cfr.rs`) and the known answers of Kuhn and Leduc poker.

pub mod cfr;
pub mod game;
pub mod holdem;
pub mod toy;

pub use cfr::{MultiSolver, NashConv};
pub use game::{Betting, GameSpec, Hands, MAX_PLAYERS, MultiGame, NO_CARD, Node, Street, build};
pub use holdem::{HoldemSpot, build_holdem};
