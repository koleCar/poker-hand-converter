//! All-in or Fold (GGPoker's push/fold game, 4-max and 3-max): equilibrium
//! tables, profile evaluation under rake, fees and promotions, best
//! responses.
//!
//! ```text
//! cards      cards, the 169 classes, the deal sampler
//! eval7      a lookup 7-card evaluator, tested against rail_core::eval
//! tree       the 14 decision nodes and 15 terminals; 3-max as a layout
//! config     the `game` object of docs/AOF-DATA.md (JSON)
//! game       the game compiled: money per terminal, payoffs per outcome pattern
//! bonus      promotions: per hand, per all-in, per showdown, per rake, jackpots
//! sim        one deal: cards, payoff table, the tree walks
//! solver     chance-sampled discounted CFR, parallel and deterministic
//! evaluate   EVs, summary, best responses and exploitability of a profile
//! profile    strategy profiles and locks, read from `rail-aof/1` tables
//! pool       the pool we play against: frequencies, ranges, style, type mix
//! adjust     best responses to the pool and to one type in one seat
//! me         our play against the table and the pool, results, sessions
//! table      the `rail-aof/1` table set writer
//! doc        checking downloaded table sets and rewards summaries
//! stakes     GG's stakes: fees, Fortune, Jackpot, leaderboard, tiers' rakeback
//! hh         a GG All-in or Fold hand (PHF) as the tracker's facts
//! tracker    the tracker's answers from rows: the app and the web call it
//! hu         the heads-up check: exact 169x169 equities, exact CFR+
//! check      the slow self-checks behind `aof check`
//! ```
//!
//! See README.md for the model, the config and the accuracy.

// Probabilities, EVs and indexes: floating-point arithmetic and index casts
// throughout. The workspace denies both for money in minor units
// (docs/PHF-SPEC.md §1), which this crate never handles.
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    clippy::too_many_arguments,
    clippy::too_many_lines,
    clippy::needless_range_loop,
    clippy::neg_cmp_op_on_partial_ord
)]

pub mod adjust;
pub mod bonus;
pub mod cards;
pub mod check;
pub mod config;
pub mod doc;
pub mod eval7;
pub mod evaluate;
pub mod game;
pub mod hh;
pub mod hu;
pub mod me;
pub mod pool;
pub mod profile;
pub mod sim;
pub mod solver;
pub mod stakes;
pub mod table;
pub mod tracker;
pub mod tree;
