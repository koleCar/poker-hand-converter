//! Solving spots with three players (docs/MULTIWAY.md): the game and its
//! tree for two or three seats, discounted CFR with NashConv, and small
//! games to check it on.
//!
//! The app is its only user, so unlike the heads-up engine this has no
//! TypeScript twin and no parity rule. Its references are the brute-force
//! solver of M1 (`reference.rs`, whose terminals the fast ones of
//! `terminal.rs` are tested against) and the known answers of Kuhn and
//! Leduc poker.

pub mod chunk;
pub mod game;
pub mod holdem;
pub mod reference;
pub mod solver;
pub mod spot;
pub(crate) mod terminal;
pub mod toy;

pub use chunk::{
    MULTIWAY_VERSION, MultiChunk, MultiChunkError, MultiChunkHeader, MultiChunkInput,
    MultiChunkNode, MultiChunkTree, MultiNodeData, decode_multi_chunk, encode_multi_chunk,
    multi_chunk_header, stored_nodes,
};
pub use game::{
    Betting, GameSpec, Hands, MAX_PLAYERS, MultiGame, NO_CARD, Node, Street, TreeCounts, build,
    count,
};
pub use holdem::{HoldemSpot, build_holdem, count_holdem};
pub use reference::{RefSolver, brute_terminal};
pub use solver::{
    MULTI_DCFR, MultiConfig, MultiProgress, MultiRunOptions, MultiRunResult, MultiSolver,
    MultiStoppedBy, NashConv, NodeValues, Storage, iterations_to, memory_estimate, plateaued,
};
pub use spot::{MultiSpotInput, choose_storage};
pub use terminal::fast_terminal;
