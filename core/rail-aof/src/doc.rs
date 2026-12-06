//! Checking the documents the tracker downloads from `public.aof_tables`
//! (docs/AOF-DATA.md) before it keeps them: a table set (`rail-aof/1`) must
//! be a complete profile of its table size with both EVs for every class at
//! every node, a rewards summary (`rail-aof-rewards/1`) must have its
//! `perHand`. What the store files them under comes back with them.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use crate::cards::{CLASSES, class_index};
use crate::profile::read_profile;
use crate::stakes::stake_key_major;
use crate::tree::Layout;

/// The table set format.
pub const TABLE_FORMAT: &str = "rail-aof/1";
/// The rewards format.
pub const REWARDS_FORMAT: &str = "rail-aof-rewards/1";

/// What a checked table set is filed under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableSetFacts {
    /// `game.players`: 3 or 4.
    pub players: u32,
    /// `game.stake` as a stake key ([`crate::stakes::stake_key`]); `None`
    /// when the set has no stake (a chip-EV set).
    pub stake: Option<String>,
    /// `source`: `solve`, `gtow`, `eval`.
    pub source: Option<String>,
}

/// What a checked rewards summary is filed under.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RewardsFacts {
    /// `stake` as a stake key.
    pub stake: Option<String>,
    /// `table`: the id of the table set whose strategy was played.
    pub table: Option<String>,
}

#[derive(Debug, Deserialize)]
struct StakeIn {
    sb: f64,
    bb: f64,
    #[serde(default)]
    currency: Option<String>,
}

impl StakeIn {
    fn key(&self) -> Option<String> {
        let currency = self.currency.as_deref()?.trim();
        let finite = self.sb.is_finite() && self.bb.is_finite() && self.bb > 0.0 && self.sb > 0.0;
        (finite && !currency.is_empty()).then(|| stake_key_major(self.sb, self.bb, currency))
    }
}

#[derive(Debug, Deserialize)]
struct GameIn {
    players: Option<u32>,
    #[serde(default)]
    stake: Option<StakeIn>,
}

#[derive(Debug, Deserialize)]
struct EvIn {
    #[serde(rename = "J")]
    jam: Option<f64>,
    #[serde(rename = "F")]
    fold: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct HandIn {
    #[serde(default)]
    ev: Option<EvIn>,
}

#[derive(Debug, Deserialize)]
struct NodeIn {
    id: String,
    #[serde(default)]
    hands: BTreeMap<String, HandIn>,
}

#[derive(Debug, Deserialize)]
struct TableIn {
    format: Option<String>,
    #[serde(default)]
    source: Option<String>,
    game: Option<GameIn>,
    #[serde(default)]
    nodes: Vec<NodeIn>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RewardsIn {
    format: Option<String>,
    #[serde(default)]
    stake: Option<StakeIn>,
    #[serde(default)]
    table: Option<String>,
    per_hand: Option<Value>,
}

/// Check a table set: the format, a table size of 3 or 4, every node of
/// that size with all 169 classes' `freq` in 0..1
/// ([`crate::profile::read_profile`]) and finite `ev.J` and `ev.F`.
pub fn check_table_set(text: &str) -> Result<TableSetFacts, String> {
    let doc: TableIn = serde_json::from_str(text).map_err(|e| format!("not a table set: {e}"))?;
    if doc.format.as_deref() != Some(TABLE_FORMAT) {
        return Err(format!(
            "format {:?}, expected {TABLE_FORMAT}",
            doc.format.unwrap_or_default()
        ));
    }
    let game = doc.game.ok_or("no game")?;
    let players = game.players.ok_or("no game.players")?;
    let layout =
        Layout::of(players).ok_or_else(|| format!("game.players {players}: not 3 or 4"))?;
    read_profile(text, &layout)?;
    for &(id, _) in layout.nodes {
        let node = doc
            .nodes
            .iter()
            .find(|n| n.id == id)
            .ok_or_else(|| format!("node {id:?} is missing"))?;
        let mut seen = [false; CLASSES];
        for (name, hand) in &node.hands {
            let class =
                class_index(name).ok_or_else(|| format!("node {id:?}: not a class: {name}"))?;
            let ev = hand.ev.as_ref();
            let finite = |x: Option<f64>| x.is_some_and(f64::is_finite);
            if !(finite(ev.and_then(|e| e.jam)) && finite(ev.and_then(|e| e.fold))) {
                return Err(format!("node {id:?} {name}: no ev.J and ev.F"));
            }
            seen[class] = true;
        }
        let missing = seen.iter().filter(|s| !**s).count();
        if missing > 0 {
            return Err(format!("node {id:?}: {missing} of 169 classes without EVs"));
        }
    }
    Ok(TableSetFacts {
        players,
        stake: game.stake.as_ref().and_then(StakeIn::key),
        source: doc.source,
    })
}

/// Check a rewards summary: the format and a `perHand` object.
pub fn check_rewards(text: &str) -> Result<RewardsFacts, String> {
    let doc: RewardsIn =
        serde_json::from_str(text).map_err(|e| format!("not a rewards summary: {e}"))?;
    if doc.format.as_deref() != Some(REWARDS_FORMAT) {
        return Err(format!(
            "format {:?}, expected {REWARDS_FORMAT}",
            doc.format.unwrap_or_default()
        ));
    }
    if !doc.per_hand.as_ref().is_some_and(Value::is_object) {
        return Err("no perHand".to_owned());
    }
    Ok(RewardsFacts {
        stake: doc.stake.as_ref().and_then(StakeIn::key),
        table: doc.table,
    })
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    const PLAIN3: &str = include_str!("../out/aof-3max-8bb-plain.json");
    const PLAIN4: &str = include_str!("../out/aof-4max-8bb-plain.json");
    const GG4: &str = include_str!("../out/aof-4max-8bb-gg-high.json");

    #[test]
    fn the_solvers_tables_pass() {
        let three = check_table_set(PLAIN3).unwrap();
        assert_eq!(three.players, 3);
        assert_eq!(three.stake, None, "a chip-EV set has no stake");
        assert_eq!(three.source.as_deref(), Some("solve"));
        assert_eq!(check_table_set(PLAIN4).unwrap().players, 4);
        let gg = check_table_set(GG4).unwrap();
        assert_eq!(gg.players, 4);
        assert!(gg.stake.is_some());
    }

    #[test]
    fn a_broken_table_is_refused() {
        let mut doc: Value = serde_json::from_str(PLAIN3).unwrap();
        doc["format"] = Value::from("rail-aof/2");
        assert!(
            check_table_set(&doc.to_string())
                .unwrap_err()
                .contains("format")
        );

        let mut doc: Value = serde_json::from_str(PLAIN3).unwrap();
        doc["game"]["players"] = Value::from(6);
        assert!(check_table_set(&doc.to_string()).is_err());

        let mut doc: Value = serde_json::from_str(PLAIN3).unwrap();
        doc["nodes"].as_array_mut().unwrap().pop();
        assert!(check_table_set(&doc.to_string()).is_err());

        let mut doc: Value = serde_json::from_str(PLAIN3).unwrap();
        doc["nodes"][0]["hands"]["AA"]["ev"] = Value::Null;
        let error = check_table_set(&doc.to_string()).unwrap_err();
        assert!(error.contains("AA"), "{error}");

        let mut doc: Value = serde_json::from_str(PLAIN3).unwrap();
        doc["nodes"][1]["hands"]["72o"]["freq"] = Value::from(1.5);
        assert!(check_table_set(&doc.to_string()).is_err());

        assert!(check_table_set("not json").is_err());
        assert!(check_table_set("{}").is_err());
    }

    #[test]
    fn a_stake_is_filed_by_its_key() {
        let mut doc: Value = serde_json::from_str(PLAIN4).unwrap();
        doc["game"]["stake"] = serde_json::json!({ "sb": 0.25, "bb": 0.5, "currency": "USD" });
        assert_eq!(
            check_table_set(&doc.to_string()).unwrap().stake.as_deref(),
            Some("0.25/0.5 USD")
        );
    }

    #[test]
    fn rewards_need_their_format_and_per_hand() {
        let ok = serde_json::json!({
            "format": "rail-aof-rewards/1",
            "id": "rewards-nl100-x",
            "table": "rail-4max-8bb-nl100-crab",
            "stake": { "sb": 0.5, "bb": 1, "currency": "USD" },
            "perHand": { "items": [], "totalBb": -0.1 },
            "horizons": []
        });
        let facts = check_rewards(&ok.to_string()).unwrap();
        assert_eq!(facts.stake.as_deref(), Some("0.5/1 USD"));
        assert_eq!(facts.table.as_deref(), Some("rail-4max-8bb-nl100-crab"));
        let mut bad = ok.clone();
        bad["perHand"] = Value::Null;
        assert!(check_rewards(&bad.to_string()).is_err());
        let mut bad = ok;
        bad["format"] = Value::from("rail-aof/1");
        assert!(check_rewards(&bad.to_string()).is_err());
    }
}
