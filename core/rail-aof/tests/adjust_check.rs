//! `rail_aof::adjust` against the scripts' runs (docs/AOF-TRACKER.md §6,
//! AT5), local only. Set `AOF_ADJUST_MATRIX` to a `matrix.mjs --br` output
//! (`matrix.json`) and `AOF_ADJUST_SCENARIOS` to a `scenarios.mjs` output
//! (`scenarios-*.json`) of the same table sets; the test reads every
//! expected number, field and table path from them, so none is in the repo:
//!
//! - `scenarios.mjs`: one weak player (`weaken` of our table) and the others
//!   on the equilibrium, hero's rotation means with our table and with the
//!   best response, and no weak player at all;
//! - `matrix.mjs --br`: a `weak` field (a `weaken` of another row's table)
//!   with a best-response row against it, our table's row in it and the
//!   best response, seat means;
//! - the table set's own `summary.evBb` at the equilibrium.
//!
//! Each table size runs whole at the app's deals and 8 threads, the pool's
//! best responses picked on ten times as many (as the scripts pick, at
//! 2·10⁸); with `AOF_ADJUST_DEALS` set every run takes that many. It prints
//! the numbers and the time each size took, and writes nothing. Run it
//! outside working hours: it is a minute of every core.

// Shares, EVs and counts: floating-point arithmetic and count casts, as in
// the crate itself (src/lib.rs).
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss
)]

use std::time::Instant;

use rail_aof::adjust::{AdjustOptions, DEFAULT_DEALS, Others, adjust};
use rail_aof::game::Game;
use rail_aof::pool::{EqTable, fish_types, weaken};
use serde_json::Value;

fn read(path: &str) -> String {
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn json(path: &str) -> Value {
    serde_json::from_str(&read(path)).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn table(path: &str) -> EqTable {
    EqTable::from_json(&read(path)).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn text<'a>(v: &'a Value, what: &str) -> &'a str {
    v.as_str()
        .unwrap_or_else(|| panic!("{what} is not a string"))
}

/// bb a hand in the scripts' files, bb/100 here.
fn bb100(v: &Value, what: &str) -> f64 {
    100.0
        * v.as_f64()
            .unwrap_or_else(|| panic!("{what} is not a number"))
}

/// What the scripts printed for one table size.
struct Expected {
    ours: String,
    /// The matrix's field: the table it weakens and the factors.
    base: String,
    f_jam: f64,
    f_call: f64,
    /// Our table and the best response against that field.
    matrix: (f64, f64),
    /// No weak player, then per type: our table, the best response.
    none: f64,
    types: Vec<(String, f64, f64)>,
}

fn expected(matrix: &Value, scenarios: &Value, players: usize) -> Expected {
    let n = players.to_string();
    let ours = text(&scenarios["tables"][format!("table{n}")], "table").to_owned();
    assert_eq!(
        text(&scenarios["tables"][format!("weak{n}")], "weak"),
        ours,
        "the scenarios weaken our own table, as the adjustment does"
    );
    let rows = matrix["rows"].as_array().expect("rows");
    let fields = matrix["fields"].as_array().expect("fields");
    let our_row = rows
        .iter()
        .find(|r| r["kind"] == "set" && r["files"][&n] == ours.as_str())
        .expect("our table's row in the matrix");
    let br = rows
        .iter()
        .find(|r| {
            r["kind"] == "br"
                && fields
                    .iter()
                    .any(|f| f["id"] == r["field"] && f["kind"] == "weak")
        })
        .expect("a best response to a weakened field");
    let field_id = text(&br["field"], "field");
    let field = fields
        .iter()
        .find(|f| f["id"] == field_id)
        .expect("the field");
    let base_id = text(&field["base"], "base");
    let base_row = rows
        .iter()
        .find(|r| r["id"] == base_id)
        .expect("the field's base row");
    let cell = |r: &Value| {
        let id = text(&r["id"], "id");
        bb100(&matrix["cells"][id][field_id][&n]["heroBb"], "heroBb")
    };
    let size = scenarios["sizes"][&n]["scenarios"]
        .as_array()
        .expect("scenarios");
    let scenario = |weak: Option<&str>, k: u64| {
        size.iter()
            .find(|x| x["k"].as_u64() == Some(k) && x["weak"].as_str() == weak)
            .unwrap_or_else(|| panic!("no scenario {weak:?} k={k}"))
    };
    let types = fish_types()
        .iter()
        .map(|t| {
            let declared = scenarios["weak"]
                .as_array()
                .and_then(|w| w.iter().find(|x| x["name"] == t.id))
                .unwrap_or_else(|| panic!("the scenarios have no {}", t.id));
            assert_eq!(declared["fJam"].as_f64(), Some(t.f_jam), "{} jams", t.id);
            assert_eq!(declared["fCall"].as_f64(), Some(t.f_call), "{} calls", t.id);
            let s = scenario(Some(t.id), 1);
            (
                t.id.to_owned(),
                bb100(&s["table"]["evBb"], "evBb"),
                bb100(&s["exploit"]["evBb"], "evBb"),
            )
        })
        .collect();
    Expected {
        ours,
        base: text(&base_row["files"][&n], "files").to_owned(),
        f_jam: field["fJam"].as_f64().expect("fJam"),
        f_call: field["fCall"].as_f64().expect("fCall"),
        matrix: (cell(our_row), cell(br)),
        none: bb100(&scenario(None, 0)["table"]["evBb"], "evBb"),
        types,
    }
}

#[test]
fn adjustments_match_the_scripts() {
    let (Ok(matrix), Ok(scenarios)) = (
        std::env::var("AOF_ADJUST_MATRIX"),
        std::env::var("AOF_ADJUST_SCENARIOS"),
    ) else {
        return;
    };
    let (matrix, scenarios) = (json(&matrix), json(&scenarios));
    let deals = std::env::var("AOF_ADJUST_DEALS")
        .ok()
        .and_then(|d| d.parse::<f64>().ok())
        .map_or(DEFAULT_DEALS, |d| d as u64);
    let threads = rail_aof::solver::pool(8).expect("threads");
    let mut differences = Vec::new();
    for players in [4, 3] {
        let expected = expected(&matrix, &scenarios, players);
        let ours = table(&expected.ours);
        let field = weaken(&table(&expected.base), expected.f_jam, expected.f_call);
        let game = Game::new(ours.game.clone()).expect("game");
        let mut opts = AdjustOptions::new(deals, 8);
        opts.others = Others::Equilibrium;
        if deals != DEFAULT_DEALS {
            // The scripts' setup: every run on the same deals.
            opts.pool_pick_deals = deals;
        }
        let started = Instant::now();
        let a = adjust(
            &game,
            &ours,
            &field,
            &fish_types(),
            &opts,
            &threads,
            &mut |_, _| {},
        )
        .expect("adjust");
        let seconds = started.elapsed().as_secs_f64();
        let mut check = |what: String, ours: f64, script: f64, tolerance: f64| {
            let line = format!("{players}-max {what}: ours {ours:+.2}, script {script:+.2}");
            println!("{line}");
            if (ours - script).abs() > tolerance {
                differences.push(line);
            }
        };
        check(
            "equilibrium vs summary".into(),
            a.equilibrium_bb100,
            a.table_summary_bb100.expect("summary"),
            0.1,
        );
        let (table_bb100, best_bb100) = expected.matrix;
        check(
            "table vs the pool".into(),
            a.pool.table_bb100,
            table_bb100,
            0.15,
        );
        check(
            "best response vs the pool".into(),
            a.pool.best_bb100,
            best_bb100,
            0.15,
        );
        check(
            "best response gain vs the pool".into(),
            a.pool.gain_bb100,
            best_bb100 - table_bb100,
            0.05,
        );
        for (row, (id, table_bb100, best_bb100)) in a.types.iter().zip(&expected.types) {
            assert_eq!(row.id, id);
            check(
                format!("{id} no fish"),
                row.no_fish_bb100,
                expected.none,
                0.15,
            );
            check(format!("{id} table"), row.table_bb100, *table_bb100, 0.3);
            check(
                format!("{id} best response"),
                row.best_bb100,
                *best_bb100,
                0.3,
            );
            check(
                format!("{id} gain"),
                row.gain_bb100,
                best_bb100 - table_bb100,
                0.15,
            );
        }
        let pool_spots: Vec<String> = a
            .pool
            .spots
            .iter()
            .filter(|s| s.gain_bb100.abs() >= 0.005)
            .map(|s| {
                format!(
                    "{} {:?} {:+.3} (+{} −{})",
                    s.actor,
                    s.id,
                    s.gain_bb100,
                    s.added.len(),
                    s.dropped.len()
                )
            })
            .collect();
        println!("{players}-max pool spots worth 0.005+: {pool_spots:?}");
        println!(
            "{players}-max: {} runs of {deals} deals (the pool picked on {}) in {seconds:.1} s",
            rail_aof::adjust::steps(players, 4),
            opts.pool_pick_deals
        );
    }
    assert_eq!(differences, Vec::<String>::new());
}
