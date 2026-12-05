//! The game: the `game` object of a `rail-aof/1` table set
//! (docs/AOF-DATA.md), plus the solver's optional extensions. Everything
//! about the room (stack, blinds, rake, jackpot fee, rakeback, promotions)
//! is here, none of it in the solver.
//!
//! Extensions (all optional, and only written back when given):
//! `rakebackAttribution` (`"contributed"` | `"dealt"`), `jackpotFee.fixedBb`,
//! `jackpotFee.noFlopNoDrop`. The bonus kinds and the jackpot condition are
//! documented in README.md.
//!
//! Table sizes: 4 (`CO`, `BTN`, `SB`, `BB`) or 3 (`BTN`, `SB`, `BB`: a 4-max
//! table with an empty seat, modelled as the 4-max game whose `CO` is not
//! dealt in).

use serde::{Deserialize, Serialize};
use serde_json::Value;

/// `game`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameConfig {
    #[serde(default = "default_players")]
    pub players: u32,
    /// Defaults to the table size's positions.
    #[serde(default)]
    pub positions: Vec<String>,
    pub stack_bb: f64,
    #[serde(default = "default_sb")]
    pub sb_bb: f64,
    #[serde(default = "default_bb")]
    pub bb_bb: f64,
    #[serde(default)]
    pub ante_bb: f64,
    /// Echoed, never read: amounts in the config are already in bb.
    #[serde(default)]
    pub stake: Option<Value>,
    #[serde(default)]
    pub rake: Option<RakeConfig>,
    #[serde(default)]
    pub jackpot_fee: Option<JackpotFeeConfig>,
    /// Fixed fees per player per hand dealt (GG AoF), folds included.
    #[serde(default)]
    pub fees: Option<FeesConfig>,
    /// Of the rake: pot rake and `fees.rakeBb`.
    #[serde(default)]
    pub rakeback_pct: Option<f64>,
    /// Kept as given (echoed verbatim), compiled by `bonus::compile`.
    #[serde(default)]
    pub bonuses: Vec<Value>,
    /// Extension: how rake (and the jackpot fee) is attributed to seats for
    /// rakeback, `perRake` and the summary. Default `contributed`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rakeback_attribution: Option<Attribution>,
}

fn default_players() -> u32 {
    4
}
/// The positions of a table size.
pub fn default_positions(players: u32) -> Vec<String> {
    let all = crate::tree::SEATS;
    let skip = if players == 3 { 1 } else { 0 };
    all.iter().skip(skip).map(|s| (*s).to_owned()).collect()
}
fn default_sb() -> f64 {
    0.5
}
fn default_bb() -> f64 {
    1.0
}
fn yes() -> bool {
    true
}

/// `game.rake`: `pct` of the pot, at most `capBb` (no cap when null).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RakeConfig {
    pub pct: f64,
    #[serde(default)]
    pub cap_bb: Option<f64>,
    /// An uncontested pot (no flop dealt) is not raked.
    #[serde(default = "yes")]
    pub no_flop_no_drop: bool,
}

/// `game.jackpotFee`: `fixedBb + pct` of the pot, at most `capBb`, taken
/// from pots of at least `minPotBb`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JackpotFeeConfig {
    pub pct: f64,
    #[serde(default)]
    pub cap_bb: Option<f64>,
    #[serde(default)]
    pub min_pot_bb: f64,
    /// Extension: a fixed part of the fee, in bb.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fixed_bb: Option<f64>,
    /// Extension: whether uncontested pots are exempt; default: the rake's
    /// `noFlopNoDrop` (true without rake).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub no_flop_no_drop: Option<bool>,
}

/// `game.fees`: what every dealt player pays per hand, whatever happens.
/// Constant, so it moves no decision: it is in `summary` only.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeesConfig {
    #[serde(default)]
    pub rake_bb: f64,
    #[serde(default)]
    pub jackpot_bb: f64,
    #[serde(default)]
    pub fortune_bb: f64,
}

/// Who a pot's rake is attributed to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Attribution {
    /// In proportion to what each player put in the pot.
    #[default]
    Contributed,
    /// Equally among the dealt players.
    Dealt,
}

/// A bonus as configured: `id`, `label`, `kind` and the kind's fields.
#[derive(Debug, Clone, Deserialize)]
pub struct BonusSpec {
    pub id: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(flatten)]
    pub kind: BonusKind,
}

/// The bonus kinds (README.md, "Bonuses").
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum BonusKind {
    /// Every dealt player gets `evBb` per hand.
    PerHand { ev_bb: f64 },
    /// Players in an all-in showdown get `evBb`.
    PerShowdown {
        ev_bb: f64,
        #[serde(default)]
        who: ShowdownWho,
        #[serde(default)]
        split: Split,
    },
    /// Every player who goes all in (a jam or a call, called or not, won or
    /// lost) gets `evBb`; nobody on a walk.
    PerAllIn { ev_bb: f64 },
    /// `evBb` per bb of rake attributed to the player.
    PerRake {
        ev_bb: f64,
        #[serde(default)]
        attribution: Option<Attribution>,
    },
    /// A prize when a showdown matches a condition.
    HandOutcome {
        who: Recipients,
        condition: Condition,
        payout_bb: f64,
        #[serde(default = "one")]
        probability: f64,
        #[serde(default)]
        split: Split,
    },
}

fn one() -> f64 {
    1.0
}

/// `perShowdown.who`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ShowdownWho {
    #[default]
    All,
    Winner,
    Loser,
}

/// How an amount is divided when several players are paid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Split {
    /// Every recipient gets the full amount.
    #[default]
    Each,
    /// The amount is divided equally among the recipients.
    Shared,
}

/// `handOutcome.who`: who is paid when the condition holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Recipients {
    /// The all-in players whose own hand meets the condition.
    Qualifier,
    /// The showdown's winners (ties: all of them).
    Winner,
    /// The all-in players who win nothing.
    Loser,
    /// Every player in the showdown.
    AllInPlayers,
    /// Every dealt player.
    Table,
    /// The dealt players not in the showdown.
    Folded,
}

/// `handOutcome.condition`: what one all-in player's hand must meet; the
/// prize triggers (once per hand) when any all-in player meets it. Every
/// field is optional; an absent field does not constrain.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Condition {
    /// The player's starting hand is one of these classes.
    #[serde(default)]
    pub hole_classes: Option<Vec<String>>,
    /// The player's best five cards are at least this category.
    #[serde(default)]
    pub min_category: Option<String>,
    /// ... and at most this one.
    #[serde(default)]
    pub max_category: Option<String>,
    /// The best five cards can be made with both hole cards (`true`), or
    /// cannot (`false`).
    #[serde(default)]
    pub uses_both_hole_cards: Option<bool>,
    /// Some five cards made of **both** hole cards and three board cards
    /// are at least this category (Omaha-style), whatever the best hand is.
    #[serde(default)]
    pub both_hole_cards_min_category: Option<String>,
    /// The player's showdown result.
    #[serde(default)]
    pub result: Option<ResultCondition>,
    /// Players all in at the showdown, at least / at most.
    #[serde(default)]
    pub min_all_in: Option<u32>,
    #[serde(default)]
    pub max_all_in: Option<u32>,
    /// The pot (before rake), at least.
    #[serde(default)]
    pub min_pot_bb: Option<f64>,
}

/// `condition.result`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ResultCondition {
    /// Wins the pot or a share of it.
    Win,
    /// Wins nothing.
    Lose,
    /// Ties for the best hand with someone else.
    Split,
    #[default]
    Any,
}

impl GameConfig {
    /// Reads a game: a bare `game` object, or any document with a `game`
    /// member (a table set).
    pub fn from_json(text: &str) -> Result<Self, String> {
        let value: Value = serde_json::from_str(text).map_err(|e| format!("game: {e}"))?;
        let game = match value.get("game") {
            Some(game) if game.is_object() => game.clone(),
            _ => value,
        };
        let mut config: Self = serde_json::from_value(game).map_err(|e| format!("game: {e}"))?;
        if config.positions.is_empty() {
            config.positions = default_positions(config.players);
        }
        Ok(config)
    }

    /// The bonuses, parsed.
    pub fn bonus_specs(&self) -> Result<Vec<BonusSpec>, String> {
        self.bonuses
            .iter()
            .map(|b| {
                serde_json::from_value::<BonusSpec>(b.clone())
                    .map_err(|e| format!("bonus {b}: {e}"))
            })
            .collect()
    }

    /// A 4-max game with the stack and blinds and nothing else.
    pub fn plain(stack_bb: f64) -> Self {
        Self {
            players: 4,
            positions: default_positions(4),
            stack_bb,
            sb_bb: 0.5,
            bb_bb: 1.0,
            ante_bb: 0.0,
            stake: None,
            rake: None,
            jackpot_fee: None,
            fees: None,
            rakeback_pct: None,
            bonuses: Vec::new(),
            rakeback_attribution: None,
        }
    }

    /// The same game at another table size.
    pub fn with_players(mut self, players: u32) -> Self {
        self.players = players;
        self.positions = default_positions(players);
        self
    }
}
