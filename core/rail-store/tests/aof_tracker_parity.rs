//! The web's AoF tracker gives the app's numbers (docs/AOF-SYNC.md S4).
//!
//! The app answers from its store: the hands imported into `aof_hands` and
//! `aof_decisions`, read by `Reader::aof_pool_decisions` and
//! `Reader::aof_me_hands` (all-in EVs from `aof_fill_all_in_evs`). The web
//! answers from the PHF it reads from `public.aof_hands`: each hand's facts
//! (`rail_aof::tracker::facts`), read by `tracker::pool_decisions` and
//! `tracker::me_hands` (`core/rail-core-wasm/src/aof.rs`). Both then call
//! the same `rail_aof::tracker` functions. Here the two inputs are made from
//! the same hands - the repo's AoF fixtures, imported, and each hand's
//! stored PHF (what the app uploads) - and must be equal, and so must every
//! answer: Pool, Adjust, Me and a spot's decisions.
//!
//! The answers are also kept as a golden, `testdata/aof-tracker/golden.json`
//! (`AOF_TRACKER_GOLDEN=write` writes it): `tests/scripts/wasm/aof.test.ts`
//! holds the WebAssembly build to it, so the browser's numbers are these.

#![allow(clippy::float_arithmetic)]

mod common;

use std::path::PathBuf;

use rail_aof::tracker::{
    self, CachedAdjust, FortuneEntry, HandFacts, MeSizes, Settings, SizeInput, TableDoc,
};
use rail_core::phf::PhfHand;
use rail_store::aof::aof_fill_all_in_evs;
use rail_store::import::ImportOptions;
use rail_store::{Store, background, import_file};
use serde_json::{Value, json};

use common::{PARSED_AT, corpus_file, repo_root, scratch_dir};

const AOF_FILES: [&str; 3] = [
    "fixtures/samples/ggpoker/36-pokercraft-cash-aof-GG20261205-1533 - AFHPurple10 - 0.25 - 0.5 - 4max.txt",
    "fixtures/samples/ggpoker/37-pokercraft-cash-aof-GG20261205-1533 - AFHPurple37 - 0.25 - 0.5 - 4max.txt",
    "fixtures/samples/ggpoker/38-pokercraft-cash-aof-GG20261205-1334 - AFHSilver5 - 1 - 2 - 4max.txt",
];

/// The stake the answers are compared at (the fixtures' 4-max and 3-handed
/// hands).
const STAKE: &str = "0.25/0.5 USD";

/// Deals a run of the adjustment here (the app's is 2·10⁷): the answer
/// is the same function's, so a few suffice.
const DEALS: u64 = 20_000;

/// A committed equilibrium table set (`core/rail-aof/out`), as kept.
fn table(name: &str, players: u32) -> TableDoc {
    let path = repo_root().join("core/rail-aof/out").join(name);
    let data = std::fs::read_to_string(&path).expect("a committed table");
    TableDoc {
        id: format!("test-{players}max"),
        label: format!("Test {players}-max"),
        updated_at: 1_765_000_000_000,
        data,
    }
}

fn tables(players: u32) -> Vec<TableDoc> {
    match players {
        4 => vec![table("aof-4max-8bb-gg-high-lb.json", 4)],
        3 => vec![table("aof-3max-8bb-gg-high-lb.json", 3)],
        _ => Vec::new(),
    }
}

fn imported() -> (Store, PathBuf) {
    let dir = scratch_dir("aof-tracker-parity");
    let store = Store::open(dir.join("rail.db")).expect("open");
    let options = ImportOptions {
        parsed_at: Some(PARSED_AT.to_owned()),
        source_id: None,
    };
    for file in AOF_FILES {
        import_file(&store, &corpus_file(file), &options).expect("import");
    }
    background::drain(store.reader(), &store.writer().expect("writer")).expect("drain");
    (store, dir)
}

/// Each stored hand's PHF, as the app uploads it and the web reads it,
/// oldest first.
fn stored_phfs(store: &Store) -> Vec<PhfHand> {
    let reader = store.reader();
    let mut keys: Vec<String> = reader
        .aof_hands(10_000)
        .expect("hands")
        .into_iter()
        .map(|row| row.hand_key)
        .collect();
    keys.sort();
    keys.iter()
        .map(|key| {
            let json = reader.aof_phf(key).expect("read").expect("a PHF");
            serde_json::from_str(&json).expect("PHF")
        })
        .collect()
}

/// The adjustment kept for a size, as both sides keep it.
fn kept(result: &Value, doc: &TableDoc) -> CachedAdjust {
    CachedAdjust {
        data_mark: "mark".to_owned(),
        table_version: tracker::adjust_key(doc),
        result: result.to_string(),
        computed_at: 1_765_000_000_001,
    }
}

/// The answers from one side's inputs.
struct Side {
    pool4: Value,
    pool3: Value,
    adjust4: Value,
    me_all: Value,
    me4: Value,
    spot4: Value,
}

fn json_of<T: serde::Serialize>(value: &T) -> Value {
    serde_json::to_value(value).expect("JSON")
}

fn answers(
    decisions: &dyn Fn(u32) -> Vec<rail_aof::pool::PoolDecision>,
    me_hands: &dyn Fn(Option<u32>) -> Vec<rail_aof::me::MeHand>,
    equity: &dyn Fn(&[rail_aof::me::MeHand]) -> tracker::EquityDto,
) -> Side {
    let settings = Settings::default();
    let load = |p: u32| tracker::load_table(tables(p), &settings).expect("table");
    let (doc4, table4) = load(4).expect("a 4-max table");
    let (_, table3) = load(3).expect("a 3-max table");
    let pool4 = json_of(&tracker::pool(STAKE, 4, &decisions(4), Some(&table4)).expect("pool"));
    let pool3 = json_of(&tracker::pool(STAKE, 3, &decisions(3), Some(&table3)).expect("pool"));
    let adjust4 = json_of(
        &tracker::adjust(
            STAKE,
            4,
            &doc4,
            &table4,
            &decisions(4),
            "mark",
            DEALS,
            2,
            &mut |_, _| {},
            &|| false,
        )
        .expect("adjust"),
    );
    let sizes = |asked: Option<u32>| {
        MeSizes::new(
            tracker::sizes_asked(asked)
                .into_iter()
                .map(|p| {
                    let table = load(p);
                    let cached = (p == 4).then(|| kept(&adjust4, &doc4));
                    SizeInput {
                        players: p,
                        table,
                        cached,
                        mark: "mark".to_owned(),
                    }
                })
                .collect(),
        )
    };
    let fortune: Vec<rail_aof::me::FortuneWin> = vec![
        FortuneEntry {
            id: 1,
            won_at: 1_796_486_400_000,
            amount: 250,
        }
        .into(),
    ];
    let me = |asked: Option<u32>| {
        let hands = me_hands(asked);
        json_of(
            &tracker::me(
                STAKE,
                asked,
                &hands,
                &sizes(asked),
                &settings,
                Some(&fortune),
                equity(&hands),
            )
            .expect("me"),
        )
    };
    let spot4 = json_of(&tracker::spot_decisions(
        &me_hands(Some(4)),
        &sizes(Some(4)),
        "",
    ));
    let (me_all, me4) = (me(None), me(Some(4)));
    Side {
        pool4,
        pool3,
        adjust4: adjust4.clone(),
        me_all,
        me4,
        spot4,
    }
}

/// The adjustment as the golden keeps it: without each hero seat's spots
/// under a type (three quarters of its size; the pool's spots and every
/// figure stay).
fn projected(adjust: &Value) -> Value {
    let mut out = adjust.clone();
    if let Some(types) = out["types"].as_array_mut() {
        for fish in types
            .iter_mut()
            .filter_map(|t| t["fishSeats"].as_array_mut())
        {
            for heroes in fish.iter_mut().filter_map(|f| f["heroes"].as_array_mut()) {
                for hero in heroes.iter_mut().filter_map(Value::as_object_mut) {
                    hero.remove("spots");
                }
            }
        }
    }
    out
}

/// Numbers equal to 1e-9 (relative): the WebAssembly build's floating
/// point is IEEE's, but its `exp` and `ln` are not the platform's.
fn close(a: &Value, b: &Value, path: &str) -> Result<(), String> {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            let (x, y) = (
                x.as_f64().unwrap_or(f64::NAN),
                y.as_f64().unwrap_or(f64::NAN),
            );
            if (x - y).abs() <= 1e-9 * x.abs().max(y.abs()).max(1.0) {
                Ok(())
            } else {
                Err(format!("{path}: {x} vs {y}"))
            }
        }
        (Value::Array(x), Value::Array(y)) => {
            if x.len() != y.len() {
                return Err(format!("{path}: {} vs {} items", x.len(), y.len()));
            }
            x.iter()
                .zip(y)
                .enumerate()
                .try_for_each(|(i, (x, y))| close(x, y, &format!("{path}[{i}]")))
        }
        (Value::Object(x), Value::Object(y)) => {
            let mut keys: Vec<&String> = x.keys().chain(y.keys()).collect();
            keys.sort();
            keys.dedup();
            keys.into_iter().try_for_each(|k| {
                close(
                    x.get(k).unwrap_or(&Value::Null),
                    y.get(k).unwrap_or(&Value::Null),
                    &format!("{path}.{k}"),
                )
            })
        }
        _ if a == b => Ok(()),
        _ => Err(format!("{path}: {a} vs {b}")),
    }
}

#[test]
fn the_web_gives_the_apps_numbers() {
    let (store, _dir) = imported();
    let reader = store.reader();
    let facts: Vec<HandFacts> = stored_phfs(&store).iter().map(tracker::facts).collect();
    assert_eq!(facts.len(), 12, "the fixtures' AoF hands");

    // The inputs: the store's reads and the facts' reads are the same.
    for players in [3, 4] {
        assert_eq!(
            reader
                .aof_pool_decisions(STAKE, players)
                .expect("decisions"),
            tracker::pool_decisions(&facts, STAKE, players),
            "{players}-handed pool decisions"
        );
    }
    let app_me = |asked: Option<u32>| {
        let mut hands = reader.aof_me_hands(STAKE, asked).expect("hands");
        aof_fill_all_in_evs(reader, None, STAKE, &mut hands).expect("all-in EVs");
        hands
    };
    for asked in [None, Some(4), Some(3), Some(2)] {
        let web = tracker::me_hands(&facts, STAKE, asked);
        assert_eq!(app_me(asked), web, "our hands, {asked:?}");
    }
    assert!(
        app_me(None).iter().any(|h| h.all_in_ev.is_some()),
        "an all-in EV is compared"
    );
    let counts: Vec<(String, u32, u64)> = reader
        .aof_stake_counts()
        .expect("counts")
        .into_iter()
        .map(|c| (c.stake, c.players, c.hands))
        .collect();
    let web_counts: Vec<(String, u32, u64)> = tracker::stake_counts(&facts)
        .into_iter()
        .map(|c| (c.stake, c.players, c.hands))
        .collect();
    assert_eq!(counts, web_counts, "the hands per stake and size");

    // The answers.
    let app = answers(
        &|p| reader.aof_pool_decisions(STAKE, p).expect("decisions"),
        &app_me,
        &|hands| {
            let n = hands.iter().filter(|h| h.all_in_showdown()).count() as u64;
            tracker::EquityDto {
                hands: n,
                cached: n,
                computed: 0,
            }
        },
    );
    let web = answers(
        &|p| tracker::pool_decisions(&facts, STAKE, p),
        &|asked| tracker::me_hands(&facts, STAKE, asked),
        &tracker::equity_of,
    );
    for (name, a, b) in [
        ("pool4", &app.pool4, &web.pool4),
        ("pool3", &app.pool3, &web.pool3),
        ("adjust4", &app.adjust4, &web.adjust4),
        ("meAll", &app.me_all, &web.me_all),
        ("me4", &app.me4, &web.me4),
        ("spot4", &app.spot4, &web.spot4),
    ] {
        assert_eq!(a, b, "{name}: the app's and the web's");
    }
    assert!(
        web.me_all["decisions"]["spots"]
            .as_array()
            .is_some_and(|s| !s.is_empty()),
        "Me judged decisions"
    );
    assert!(
        web.me4["sizes"][0]["pool"]["state"] == "ready",
        "Me judged against the pool"
    );

    // The golden the WebAssembly build is held to.
    let golden = json!({
        "//": "Written by core/rail-store/tests/aof_tracker_parity.rs (AOF_TRACKER_GOLDEN=write). \
               tests/scripts/wasm/aof.test.ts holds the WebAssembly build to it.",
        "stake": STAKE,
        "deals": DEALS,
        "fortune": [{ "id": 1, "wonAt": 1_796_486_400_000_i64, "amount": 250 }],
        "facts": facts,
        "pool4": web.pool4,
        "pool3": web.pool3,
        "adjust4": projected(&web.adjust4),
        "meAll": web.me_all,
        "me4": web.me4,
        "spot4": web.spot4,
    });
    let path = repo_root().join("testdata/aof-tracker/golden.json");
    if std::env::var("AOF_TRACKER_GOLDEN").as_deref() == Ok("write") {
        std::fs::create_dir_all(path.parent().expect("dir")).expect("mkdir");
        let text = serde_json::to_string(&golden).expect("JSON");
        std::fs::write(&path, format!("{text}\n")).expect("write the golden");
    } else {
        let text = std::fs::read_to_string(&path)
            .expect("testdata/aof-tracker/golden.json (AOF_TRACKER_GOLDEN=write)");
        let kept: Value = serde_json::from_str(&text).expect("the golden");
        if let Err(diff) = close(&golden, &kept, "$") {
            panic!("the golden differs (AOF_TRACKER_GOLDEN=write): {diff}");
        }
    }
}
