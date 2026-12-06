//! `rail_aof::pool` against the scripts (docs/AOF-TRACKER.md §5, AT4):
//! `weaken` of `tests/scripts/aof/scenarios.mjs` and "Opponents, pooled" of
//! `tests/scripts/aof/hh/analyse.mjs`.
//!
//! - **CI:** the repo's All-in or Fold fixtures (36-38) against the
//!   committed solver tables (`core/rail-aof/out`), held to
//!   `tests/pool/fixtures.json`, which `tests/pool/golden.mjs` prints from
//!   the scripts. `analyse.mjs` pools the stakes it is given, so the test
//!   pools them too.
//! - **Local:** with `AOF_POOL_HH` set (folders or files, comma-separated)
//!   and `AOF_POOL_TABLES` (a folder of table sets; `AOF_POOL_OURS4` and
//!   `AOF_POOL_OURS3` name the files, by default the $0.50/$1 Crab ones),
//!   the same over real downloads: the test runs `golden.mjs` on them and
//!   compares. It prints counts and shares only, never a player, and writes
//!   nothing.

// Shares, EVs and counts: floating-point arithmetic and count casts, as in
// the crate itself (src/lib.rs).
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss
)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use rail_aof::hh::{derive, is_aof};
use rail_aof::pool::{EqTable, PoolDecision, PoolReport, analyse, script_order, weaken};
use rail_aof::tree::{Layout, NODES};
use rail_core::phf::PhfHand;
use serde_json::Value;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn fixture_files() -> Vec<PathBuf> {
    let dir = root().join("fixtures/samples/ggpoker");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .expect("fixtures")
        .map(|entry| entry.expect("entry").path())
        .filter(|path| {
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            ["36-", "37-", "38-"].iter().any(|p| name.starts_with(p))
                && name.contains("aof")
                && name.ends_with(".txt")
        })
        .collect();
    files.sort();
    files
}

fn walk(path: &Path, out: &mut Vec<PathBuf>) {
    if path.is_dir() {
        let mut entries: Vec<PathBuf> = std::fs::read_dir(path)
            .expect("folder")
            .map(|entry| entry.expect("entry").path())
            .collect();
        entries.sort();
        for entry in entries {
            walk(&entry, out);
        }
    } else if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("txt"))
    {
        out.push(path.to_path_buf());
    }
}

/// Every AoF hand of `files` as the core converts it, deduplicated by id.
fn convert(files: &[PathBuf]) -> Vec<PhfHand> {
    let mut by_id: BTreeMap<String, PhfHand> = BTreeMap::new();
    for file in files {
        let bytes = std::fs::read(file).expect("hand file");
        let name = file.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let Some(Ok(result)) = rail_core::convert::convert(&bytes, name).result else {
            continue;
        };
        for converted in result.hands {
            by_id
                .entry(converted.hand.meta.hand_id.clone())
                .or_insert(converted.hand);
        }
    }
    by_id.into_values().filter(is_aof).collect()
}

/// The printed date as a day number (`20261205`), for the days an id was
/// seen on.
fn day_ms(played_at: Option<&str>) -> Option<i64> {
    let date = played_at?.get(..10)?.replace('-', "");
    date.parse::<i64>().ok().map(|d| d * 86_400_000)
}

/// Every decision per table size (3 and 4 dealt), the stakes pooled.
fn decisions(hands: &[PhfHand]) -> BTreeMap<u32, Vec<PoolDecision>> {
    let mut out: BTreeMap<u32, Vec<PoolDecision>> = BTreeMap::new();
    for hand in hands {
        let facts = derive(hand);
        let Ok(players) = u32::try_from(facts.players()) else {
            continue;
        };
        if !(3..=4).contains(&players) {
            continue;
        }
        let played_at = day_ms(facts.played_at.as_deref());
        for d in &facts.decisions {
            out.entry(players).or_default().push(PoolDecision {
                hand_key: format!("ggpoker:{}", facts.hand_id),
                played_at,
                node: d.node.clone(),
                player: d.player.clone(),
                class: d.class,
                jam: d.jam,
                on_tree: d.on_tree,
                hero: facts.hero.as_deref() == Some(d.player.as_str()),
            });
        }
    }
    out
}

fn round(x: f64, digits: i32) -> f64 {
    let scale = 10_f64.powi(digits);
    (x * scale).round() / scale
}

fn opt(value: &Value) -> Option<f64> {
    value.as_f64()
}

/// Our numbers against the golden's, one line per difference.
fn compare(reports: &BTreeMap<u32, PoolReport>, golden: &Value, out: &mut Vec<String>) {
    let mut differ = |what: String, ours: String, theirs: String| {
        if ours != theirs {
            out.push(format!("{what}: ours {ours}, script {theirs}"));
        }
    };
    let mut first_in = (0_u64, 0_u64, 0.0, 0.0);
    let mut vs_jam = (0_u64, 0_u64, 0.0, 0.0);
    for g in golden["spots"].as_array().expect("spots") {
        let spot = g["spot"].as_str().expect("spot");
        let (players, id) = spot.split_once(':').expect("players:id");
        let players: u32 = players.parse().expect("players");
        let report = &reports[&players];
        let s = report
            .spots
            .iter()
            .find(|s| s.id == id)
            .unwrap_or_else(|| panic!("no spot {spot}"));
        differ(
            format!("{spot} n k"),
            format!("{} {}", s.n, s.k),
            format!("{} {}", g["n"], g["k"]),
        );
        differ(
            format!("{spot} share"),
            format!("{:?}", s.share.map(|x| round(100.0 * x, 1))),
            format!("{:?}", opt(&g["observedPct"])),
        );
        differ(
            format!("{spot} ours"),
            format!("{:?}", s.ours.map(|x| round(100.0 * x, 1))),
            format!("{:?}", opt(&g["oursPct"])),
        );
        differ(
            format!("{spot} p"),
            format!("{:?}", s.p.map(|x| round(x, 3))),
            format!("{:?}", opt(&g["pVsOurs"])),
        );
        let o = s.ours.unwrap_or(0.0);
        let group = if id.contains('J') {
            &mut vs_jam
        } else {
            &mut first_in
        };
        group.0 += s.n;
        group.1 += s.k;
        group.2 += s.n as f64 * o;
        group.3 += s.n as f64 * o * (1.0 - o);
    }
    // `analyse.mjs` rounds the expected count and its sd to 2 decimals
    // before it divides; so does the comparison (the engine keeps them whole).
    for (name, (n, k, e, v)) in [("firstIn", first_in), ("vsJam", vs_jam)] {
        let g = &golden[name];
        let (e, sd) = (round(e, 2), round(v.sqrt(), 2));
        differ(
            format!("{name} n k"),
            format!("{n} {k}"),
            format!("{} {}", g["n"], g["k"]),
        );
        differ(
            format!("{name} ours"),
            format!("{:?}", (n > 0).then(|| round(100.0 * e / n as f64, 1))),
            format!("{:?}", opt(&g["oursPct"])),
        );
        differ(
            format!("{name} z"),
            format!("{:?}", (sd > 0.0).then(|| round((k as f64 - e) / sd, 2))),
            format!("{:?}", opt(&g["zVsOurs"])),
        );
    }
    // The per-size groups add up to the same counts.
    let groups: (u64, u64) = reports
        .values()
        .fold((0, 0), |acc, r| (acc.0 + r.first_in.n, acc.1 + r.vs_jam.n));
    differ(
        "group sizes".into(),
        format!("{} {}", groups.0, groups.1),
        format!("{} {}", first_in.0, vs_jam.0),
    );
    let off: u64 = reports.values().map(|r| r.off_tree).sum();
    differ(
        "off tree".into(),
        off.to_string(),
        golden["offTreeLeftOut"].to_string(),
    );
    let mut ours: Vec<String> = Vec::new();
    for (players, report) in reports {
        for s in &report.spots {
            for x in &s.shown {
                let mut hands: Vec<&str> = x
                    .hands
                    .iter()
                    .map(|k| k.trim_start_matches("ggpoker:"))
                    .collect();
                hands.sort_unstable();
                ours.push(format!(
                    "{players}:{} {} {}",
                    s.id,
                    x.class,
                    hands.join(",")
                ));
            }
        }
    }
    ours.sort();
    let mut theirs: Vec<String> = golden["shown"]
        .as_array()
        .expect("shown")
        .iter()
        .map(|x| {
            let hands: Vec<&str> = x["hands"]
                .as_array()
                .expect("hands")
                .iter()
                .filter_map(Value::as_str)
                .collect();
            format!(
                "{} {} {}",
                x["spot"].as_str().unwrap_or(""),
                x["class"].as_str().unwrap_or(""),
                hands.join(",")
            )
        })
        .collect();
    theirs.sort();
    differ("shown".into(), ours.join(" | "), theirs.join(" | "));
}

/// `weaken` against `scenarios.mjs`'s, node by node.
fn compare_weaken(tables: &BTreeMap<u32, EqTable>, golden: &Value, out: &mut Vec<String>) {
    for (players, table) in tables {
        let layout = Layout::of(*players).expect("size");
        for case in golden[players.to_string()].as_array().expect("cases") {
            let (f_jam, f_call) = (
                case["fJam"].as_f64().expect("fJam"),
                case["fCall"].as_f64().expect("fCall"),
            );
            let w = weaken(table, f_jam, f_call);
            for node in case["nodes"].as_array().expect("nodes") {
                let id = node["id"].as_str().expect("id");
                let n = layout.node(id).expect("node");
                assert!(n < NODES);
                // In the order the script lists them.
                let row: Vec<(usize, f64)> =
                    script_order().iter().map(|&c| (c, w.freq[c][n])).collect();
                let sum: f64 = row.iter().map(|x| x.1).sum();
                let weighted: f64 = row
                    .iter()
                    .enumerate()
                    .map(|(i, x)| (i + 1) as f64 * x.1)
                    .sum();
                let edge = row
                    .iter()
                    .filter(|&&(_, f)| f > 0.0 && f < 1.0)
                    .map(|&(c, f)| format!("{} {f}", rail_aof::cards::class_name(c)))
                    .next_back();
                let golden_edge = node["edge"]
                    .as_object()
                    .map(|e| format!("{} {}", e["class"].as_str().unwrap_or(""), e["freq"]));
                let what = format!("weaken {players}-max {f_jam}:{f_call} {id:?}");
                if (round(sum, 6) - node["sum"].as_f64().unwrap_or(f64::NAN)).abs() > 1e-9
                    || (round(weighted, 4) - node["weighted"].as_f64().unwrap_or(f64::NAN)).abs()
                        > 1e-6
                    || edge != golden_edge
                {
                    out.push(format!(
                        "{what}: ours {sum} {weighted} {edge:?}, script {} {} {golden_edge:?}",
                        node["sum"], node["weighted"]
                    ));
                }
            }
        }
    }
}

fn tables(dir: &Path, four: &str, three: &str) -> BTreeMap<u32, EqTable> {
    [(4, four), (3, three)]
        .into_iter()
        .map(|(players, file)| {
            let text = std::fs::read_to_string(dir.join(file)).expect("table");
            (players, EqTable::from_json(&text).expect("table set"))
        })
        .collect()
}

fn reports(hands: &[PhfHand], tables: &BTreeMap<u32, EqTable>) -> BTreeMap<u32, PoolReport> {
    let by_size = decisions(hands);
    [4, 3]
        .into_iter()
        .map(|players| {
            let ds = by_size.get(&players).cloned().unwrap_or_default();
            let report = analyse(players, &ds, tables.get(&players)).expect("analyse");
            (players, report)
        })
        .collect()
}

#[test]
fn the_fixtures_pool_as_analyse_mjs_pools_them() {
    let golden: Value = serde_json::from_str(
        &std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/pool/fixtures.json"),
        )
        .expect("golden"),
    )
    .expect("golden json");
    let tables = tables(
        &root().join("core/rail-aof/out"),
        "aof-4max-8bb-gg-high-lb.json",
        "aof-3max-8bb-gg-high-lb.json",
    );
    let mut differences = Vec::new();
    compare_weaken(&tables, &golden["weaken"], &mut differences);
    let hands = convert(&fixture_files());
    assert_eq!(hands.len(), 12);
    let reports = reports(&hands, &tables);
    compare(&reports, &golden["pool"], &mut differences);
    assert_eq!(differences, Vec::<String>::new());
    // Some decisions counted, some off the tree (AFHSilver5's stacks), and
    // a shown hand our table never plays.
    let r4 = &reports[&4];
    assert!(r4.decisions > 10 && r4.off_tree > 0, "{r4:?}");
    assert!(r4.spots.iter().any(|s| !s.shown.is_empty()));
    // No id leaves the report: the type mix is counts only.
    let json = serde_json::to_string(&reports).expect("json");
    for hand in &hands {
        for d in derive(hand).decisions {
            if d.player != "Hero" {
                assert!(!json.contains(&format!("\"{}\"", d.player)), "an id leaked");
            }
        }
    }
}

#[test]
fn real_downloads_pool_as_analyse_mjs_pools_them() {
    let Ok(spec) = std::env::var("AOF_POOL_HH") else {
        return;
    };
    let dir = PathBuf::from(std::env::var("AOF_POOL_TABLES").expect("AOF_POOL_TABLES"));
    let four = std::env::var("AOF_POOL_OURS4")
        .unwrap_or_else(|_| "rail-4max-8bb-nl100-crab.json".to_owned());
    let three = std::env::var("AOF_POOL_OURS3")
        .unwrap_or_else(|_| "rail-3max-8bb-nl100-crab.json".to_owned());
    let tables = tables(&dir, &four, &three);
    let mut files = Vec::new();
    for part in spec.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        walk(Path::new(part), &mut files);
    }
    let hands = convert(&files);
    let reports = reports(&hands, &tables);
    let output = std::process::Command::new("node")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/pool/golden.mjs"))
        .args(["--hands", &spec, "--tables"])
        .arg(&dir)
        .args(["--ours4", &four, "--ours3", &three])
        .output()
        .expect("node");
    assert!(output.status.success(), "golden.mjs failed");
    let golden: Value = serde_json::from_slice(&output.stdout).expect("golden json");
    let mut differences = Vec::new();
    compare_weaken(&tables, &golden["weaken"], &mut differences);
    compare(&reports, &golden["pool"], &mut differences);
    for (players, r) in &reports {
        let types = r.types.as_ref().map(|t| {
            let shares: Vec<String> = t
                .types
                .iter()
                .map(|x| format!("{} {} ({:.0}%)", x.id, x.count, 100.0 * x.share))
                .collect();
            format!(
                "{} ids, {} too few: {}",
                t.ids,
                t.too_few,
                shares.join(", ")
            )
        });
        let differ: Vec<String> = r
            .spots
            .iter()
            .filter(|s| s.differs)
            .map(|s| format!("{:?} {}/{}", s.id, s.k, s.n))
            .collect();
        println!(
            "{players}-handed: {} hands, {} decisions ({} off the tree); jam factor {:?}, call factor {:?}; \
             spots that differ {differ:?}; types {types:?}; {} opponents, {} on several days; {} shown off-range",
            r.hands,
            r.decisions,
            r.off_tree,
            r.first_in.factor.map(|f| round(f, 3)),
            r.vs_jam.factor.map(|f| round(f, 3)),
            r.opponents,
            r.opponents_on_several_days,
            r.spots.iter().map(|s| s.shown.len()).sum::<usize>()
        );
    }
    println!(
        "pool parity on {} files: {} hands; {} differences",
        files.len(),
        hands.len(),
        differences.len()
    );
    assert_eq!(differences, Vec::<String>::new());
}
