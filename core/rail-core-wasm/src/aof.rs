//! The All-in or Fold tracker for the web (docs/AOF-SYNC.md S4): the same
//! answers as the desktop app's `aof_*` commands, from the same
//! `rail_aof::tracker` functions, over the rows the web reads
//! (`public.aof_hands`, `public.aof_tables`). JSON text in, JSON text out,
//! like [`crate::api`]; plain Rust, so the native tests see it.
//!
//! The web keeps one [`Hands`] in its worker: each hand's facts are made
//! once ([`facts`], with our all-in EV, the slow part) and cached by the
//! browser, then added; every answer reads them.

#![forbid(unsafe_code)]

use rail_aof::tracker::{
    self, CachedAdjust, FortuneEntry, HandFacts, MeSizes, Settings, SizeInput, TableDoc,
};
use rail_core::phf::PhfHand;
use serde::Deserialize;

/// The facts of each PHF hand of a JSON array (`null` for one that is not
/// PHF or not an AoF hand), as a JSON array: what `aof_hands` and
/// `aof_decisions` keep of it in the app, with our all-in EV.
pub fn facts(phfs: &str) -> Result<String, String> {
    let values: Vec<serde_json::Value> =
        serde_json::from_str(phfs).map_err(|error| format!("not a JSON array: {error}"))?;
    let out: Vec<Option<HandFacts>> = values
        .into_iter()
        .map(|value| {
            let hand: PhfHand = serde_json::from_value(value).ok()?;
            rail_aof::hh::is_aof(&hand).then(|| tracker::facts(&hand))
        })
        .collect();
    serde_json::to_string(&out).map_err(|error| error.to_string())
}

/// The hands the answers read.
#[derive(Debug, Default)]
pub struct Hands {
    hands: Vec<HandFacts>,
    /// Each key's place in `hands`.
    index: std::collections::HashMap<String, usize>,
}

/// What every answer is asked with.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Ask {
    stake: String,
    #[serde(default)]
    players: Option<u32>,
    #[serde(default)]
    settings: Option<Settings>,
}

/// One table size's table sets and kept adjustment (`me`, `spot`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SizeAsk {
    players: u32,
    #[serde(default)]
    tables: Vec<TableDoc>,
    #[serde(default)]
    cached: Option<CachedAdjust>,
    #[serde(default)]
    mark: String,
}

fn read<T: for<'de> Deserialize<'de>>(json: &str) -> Result<T, String> {
    serde_json::from_str(json).map_err(|error| format!("bad input: {error}"))
}

fn json<T: serde::Serialize>(value: &T) -> Result<String, String> {
    serde_json::to_string(value).map_err(|error| error.to_string())
}

fn sizes(asked: Vec<SizeAsk>, settings: &Settings) -> Result<MeSizes, String> {
    let mut inputs = Vec::with_capacity(asked.len());
    for size in asked {
        inputs.push(SizeInput {
            players: size.players,
            table: tracker::load_table(size.tables, settings)?,
            cached: size.cached,
            mark: size.mark,
        });
    }
    Ok(MeSizes::new(inputs))
}

impl Hands {
    pub fn new() -> Self {
        Self::default()
    }

    /// Add hands' facts (a JSON array, as [`facts`] makes them; `null`s
    /// skipped). A key already held is replaced. Returns how many are held.
    pub fn add(&mut self, facts: &str) -> Result<usize, String> {
        let more: Vec<Option<HandFacts>> = read(facts)?;
        for hand in more.into_iter().flatten() {
            match self.index.get(&hand.hand_key) {
                Some(&at) => self.hands[at] = hand,
                None => {
                    self.index.insert(hand.hand_key.clone(), self.hands.len());
                    self.hands.push(hand);
                }
            }
        }
        Ok(self.hands.len())
    }

    /// Forget every hand.
    pub fn clear(&mut self) {
        self.hands.clear();
        self.index.clear();
    }

    pub fn len(&self) -> usize {
        self.hands.len()
    }

    pub fn is_empty(&self) -> bool {
        self.hands.is_empty()
    }

    /// The hands per stake and table size (`aof_status`'s `stakes`).
    pub fn stake_counts(&self) -> Result<String, String> {
        json(&tracker::stake_counts(&self.hands))
    }

    /// `{ stake, players, settings?, tables }`: the pool (`aof_pool`).
    pub fn pool(&self, ask: &str) -> Result<String, String> {
        #[derive(Deserialize)]
        struct PoolAsk {
            #[serde(flatten)]
            ask: Ask,
            #[serde(default)]
            tables: Vec<TableDoc>,
        }
        let PoolAsk { ask, tables } = read(ask)?;
        let players = tracker::table_size(ask.players.unwrap_or(0))?;
        let settings = ask.settings.unwrap_or_default();
        let decisions = tracker::pool_decisions(&self.hands, &ask.stake, players);
        let table = tracker::load_table(tables, &settings)?;
        json(&tracker::pool(
            &ask.stake,
            players,
            &decisions,
            table.as_ref().map(|(_, t)| t),
        )?)
    }

    /// `{ stake, players, settings?, tables, dataMark, deals? }`: the
    /// adjustment (`aof_adjust`'s job), on this thread; `progress(done,
    /// total)` hears every run, and `stop()` is asked between runs and
    /// inside them. Errs `noTable` without a table, `cancelled` when
    /// stopped. `millis` is the caller's to set.
    pub fn adjust(
        &self,
        ask: &str,
        progress: &mut dyn FnMut(usize, usize),
        stop: &dyn Fn() -> bool,
    ) -> Result<String, String> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct AdjustAsk {
            #[serde(flatten)]
            ask: Ask,
            #[serde(default)]
            tables: Vec<TableDoc>,
            #[serde(default)]
            data_mark: String,
            #[serde(default)]
            deals: Option<u64>,
        }
        let AdjustAsk {
            ask,
            tables,
            data_mark,
            deals,
        } = read(ask)?;
        let players = tracker::table_size(ask.players.unwrap_or(0))?;
        let settings = ask.settings.unwrap_or_default();
        let Some((doc, table)) = tracker::load_table(tables, &settings)? else {
            return Err("noTable".to_owned());
        };
        let decisions = tracker::pool_decisions(&self.hands, &ask.stake, players);
        let result = tracker::adjust(
            &ask.stake,
            players,
            &doc,
            &table,
            &decisions,
            &data_mark,
            deals.unwrap_or(tracker::ADJUST_DEALS),
            1,
            progress,
            stop,
        )?;
        json(&result)
    }

    /// `{ stake, players (null: every size), settings?, sizes, fortune? }`:
    /// our play and results (`aof_me`). `sizes` are
    /// [`tracker::sizes_asked`]'s, each with its table sets, kept
    /// adjustment and mark.
    pub fn me(&self, ask: &str) -> Result<String, String> {
        #[derive(Deserialize)]
        struct MeAsk {
            #[serde(flatten)]
            ask: Ask,
            #[serde(default)]
            sizes: Vec<SizeAsk>,
            #[serde(default)]
            fortune: Option<Vec<FortuneEntry>>,
        }
        let MeAsk {
            ask,
            sizes: asked,
            fortune,
        } = read(ask)?;
        tracker::me_players(ask.players)?;
        let settings = ask.settings.unwrap_or_default();
        let hands = tracker::me_hands(&self.hands, &ask.stake, ask.players);
        let sizes = sizes(asked, &settings)?;
        let wins: Option<Vec<rail_aof::me::FortuneWin>> =
            fortune.map(|entries| entries.into_iter().map(Into::into).collect());
        json(&tracker::me(
            &ask.stake,
            ask.players,
            &hands,
            &sizes,
            &settings,
            wins.as_deref(),
            tracker::equity_of(&hands),
        )?)
    }

    /// `{ stake, players, spot, settings?, sizes }`: our decisions at one
    /// spot (`aof_spot_decisions`).
    pub fn spot(&self, ask: &str) -> Result<String, String> {
        #[derive(Deserialize)]
        struct SpotAsk {
            #[serde(flatten)]
            ask: Ask,
            spot: String,
            #[serde(default)]
            sizes: Vec<SizeAsk>,
        }
        let SpotAsk {
            ask,
            spot,
            sizes: asked,
        } = read(ask)?;
        let players = tracker::table_size(ask.players.unwrap_or(0))?;
        let settings = ask.settings.unwrap_or_default();
        let hands = tracker::me_hands(&self.hands, &ask.stake, Some(players));
        let sizes = sizes(asked, &settings)?;
        json(&tracker::spot_decisions(&hands, &sizes, &spot))
    }
}

/// GG's stakes and tiers (`aof_config`).
pub fn config() -> Result<String, String> {
    json(&tracker::config())
}

/// The runs an adjustment takes at a table size (the progress's total).
pub fn adjust_steps(players: u32) -> usize {
    tracker::adjust_steps(players)
}
