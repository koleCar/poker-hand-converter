//! WebAssembly facade over `rail-core` (docs/RAIL-PLAN.md R0.13): `convert`,
//! `detect`, `split` (R4.1), `serialize` and `anonymise`, bytes and JSON text in, JSON text
//! out, for the web app's worker (R4.1) and the TypeScript harness's shadow
//! mode (`tests/scripts/wasm/`).
//!
//! The logic is [`api`], plain Rust, testable natively. This file is only
//! the `#[wasm_bindgen]` shims. The crate forbids `unsafe` like the other
//! core crates: the attribute does expand to `unsafe` ABI glue (`extern "C"`
//! exports, raw pointers into linear memory), but the `unsafe_code` lint
//! does not look inside an external macro's expansion, so `forbid` holds
//! every line written here to it and nothing else.
//!
//! The All-in or Fold tracker (docs/AOF-SYNC.md S4) is [`aof`]: `aofFacts`,
//! `aofConfig`, `aofAdjustSteps` and the class `AofHands` (the web's worker
//! holds one), the desktop app's `aof_*` answers from `rail_aof::tracker`.
//!
//! The typed TypeScript wrapper (`JSON.parse` and the result types over the
//! generated `types/phf.d.ts`) is `js/index.ts`; build with
//! `npm run wasm:build` in `tests/`.

#![forbid(unsafe_code)]

pub mod aof;
pub mod api;

use wasm_bindgen::prelude::*;

/// `convert(bytes, filename, optionsJson)`: one dropped file through the
/// whole pipeline; returns the `rail-convert/1` document as JSON text.
/// Throws on bad options. `optionsJson` must carry `parsedAt`.
#[wasm_bindgen]
pub fn convert(bytes: &[u8], filename: &str, options: &str) -> Result<String, JsError> {
    api::convert(bytes, filename, options).map_err(|message| JsError::new(&message))
}

/// `detect(bytes)`: decoding and the detection ranking, as JSON text.
#[wasm_bindgen]
pub fn detect(bytes: &[u8]) -> String {
    api::detect(bytes)
}

/// `split(bytes)`: decoding, the detection ranking, the top parser's name
/// and its split of the file into hand chunks, as JSON text (the web's
/// batched conversion, R4.1).
#[wasm_bindgen]
pub fn split(bytes: &[u8]) -> String {
    api::split(bytes)
}

/// `serialize(phfJson)`: the standard text of one PHF hand, or of an array
/// of hands (a file). Throws when the JSON is not PHF.
#[wasm_bindgen]
pub fn serialize(phf: &str) -> Result<String, JsError> {
    api::serialize(phf).map_err(|message| JsError::new(&message))
}

/// `anonymise(bytes)`: the shareable sample of a file, as JSON text.
#[wasm_bindgen]
pub fn anonymise(bytes: &[u8]) -> String {
    api::anonymise(bytes)
}

/// The facade's document format and the PHF schema it writes, as JSON text:
/// `{ "convert": "rail-convert/1", "phf": "phf/1" }`.
#[wasm_bindgen]
pub fn formats() -> String {
    format!(
        "{{\"convert\":\"{}\",\"phf\":\"{}\"}}",
        api::CONVERT_FORMAT,
        rail_core::PHF_SCHEMA
    )
}

// ------------------------------------------------------ All-in or Fold --

/// `aofFacts(phfsJson)`: each PHF hand's tracker facts (`null` for one that
/// is no AoF hand), as JSON text. Slow for an all-in showdown of ours (every
/// board is enumerated for its EV): the web caches the answer per hand.
#[wasm_bindgen(js_name = aofFacts)]
pub fn aof_facts(phfs: &str) -> Result<String, JsError> {
    aof::facts(phfs).map_err(|message| JsError::new(&message))
}

/// `aofTableSets(askJson)`: the served `aof_tables` rows (`{ rows: [{ id,
/// label, updatedAt, data }], settings? }`) checked as the app checks a
/// download, each with its stake, size, tier and whether the tracker uses
/// it, as JSON text.
#[wasm_bindgen(js_name = aofTableSets)]
pub fn aof_table_sets(ask: &str) -> Result<String, JsError> {
    aof::table_sets(ask).map_err(|message| JsError::new(&message))
}

/// `aofConfig()`: GG's stakes and tiers, as JSON text.
#[wasm_bindgen(js_name = aofConfig)]
pub fn aof_config() -> Result<String, JsError> {
    aof::config().map_err(|message| JsError::new(&message))
}

/// `aofAdjustSteps(players)`: the runs an adjustment takes at a table size.
#[wasm_bindgen(js_name = aofAdjustSteps)]
pub fn aof_adjust_steps(players: u32) -> u32 {
    u32::try_from(aof::adjust_steps(players)).unwrap_or(u32::MAX)
}

#[wasm_bindgen]
extern "C" {
    /// A JavaScript function, called with two numbers (`progress`) or none
    /// (`stop`, whose answer is read as a boolean).
    #[wasm_bindgen(typescript_type = "Function")]
    pub type Callback;

    #[wasm_bindgen(method, js_name = call)]
    fn call0(this: &Callback, context: &JsValue) -> JsValue;

    #[wasm_bindgen(method, js_name = call)]
    fn call2(this: &Callback, context: &JsValue, a: &JsValue, b: &JsValue) -> JsValue;
}

/// The tracker's hands in the web's worker, and its answers over them.
#[wasm_bindgen(js_name = AofHands)]
#[derive(Debug, Default)]
pub struct AofHands {
    inner: aof::Hands,
}

#[wasm_bindgen(js_class = AofHands)]
impl AofHands {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Add facts (`aofFacts`' JSON); returns how many hands are held.
    pub fn add(&mut self, facts: &str) -> Result<u32, JsError> {
        self.inner
            .add(facts)
            .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
            .map_err(|message| JsError::new(&message))
    }

    pub fn clear(&mut self) {
        self.inner.clear();
    }

    #[wasm_bindgen(getter)]
    pub fn size(&self) -> u32 {
        u32::try_from(self.inner.len()).unwrap_or(u32::MAX)
    }

    /// The hands per stake and table size, as JSON text.
    #[wasm_bindgen(js_name = stakeCounts)]
    pub fn stake_counts(&self) -> Result<String, JsError> {
        self.inner
            .stake_counts()
            .map_err(|message| JsError::new(&message))
    }

    pub fn pool(&self, ask: &str) -> Result<String, JsError> {
        self.inner
            .pool(ask)
            .map_err(|message| JsError::new(&message))
    }

    /// The adjustment, on this thread (a worker's): `progress(done, total)`
    /// after each run, `stop()` asked between waves of deals.
    pub fn adjust(
        &self,
        ask: &str,
        progress: &Callback,
        stop: &Callback,
    ) -> Result<String, JsError> {
        let mut tell = |done: usize, total: usize| {
            let _ = progress.call2(
                &JsValue::NULL,
                &JsValue::from(u32::try_from(done).unwrap_or(u32::MAX)),
                &JsValue::from(u32::try_from(total).unwrap_or(u32::MAX)),
            );
        };
        let asked_stop = || stop.call0(&JsValue::NULL).is_truthy();
        self.inner
            .adjust(ask, &mut tell, &asked_stop)
            .map_err(|message| JsError::new(&message))
    }

    pub fn me(&self, ask: &str) -> Result<String, JsError> {
        self.inner.me(ask).map_err(|message| JsError::new(&message))
    }

    pub fn spot(&self, ask: &str) -> Result<String, JsError> {
        self.inner
            .spot(ask)
            .map_err(|message| JsError::new(&message))
    }
}
