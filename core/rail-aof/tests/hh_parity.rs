//! `rail_aof::hh` against `tests/scripts/aof/hh/parse.mjs` (docs/AOF-TRACKER.md
//! §4, parity).
//!
//! - **CI:** the repo's All-in or Fold fixtures (36-38) through the core's
//!   `convert` and [`rail_aof::hh::derive`], against `tests/hh/fixtures.json`,
//!   which `tests/hh/golden.mjs` prints from `parse.mjs`.
//! - **Local:** with `AOF_HH_DIR` set (folders or files, comma-separated), the
//!   same over real downloads: the test runs `node tests/hh/golden.mjs --hands
//!   $AOF_HH_DIR` and compares. It prints counts only, never a name, and
//!   writes nothing.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use rail_aof::cards::class_name;
use rail_aof::hh::{AofHand, derive, is_aof};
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

/// Every hand of `files` as the core converts it, deduplicated and sorted by
/// id; and how many chunks the core refused.
fn convert(files: &[PathBuf]) -> (Vec<PhfHand>, usize) {
    let mut by_id: BTreeMap<String, PhfHand> = BTreeMap::new();
    let mut refused = 0;
    for file in files {
        let bytes = std::fs::read(file).expect("hand file");
        let name = file.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let conversion = rail_core::convert::convert(&bytes, name);
        let Some(Ok(result)) = conversion.result else {
            refused += 1;
            continue;
        };
        refused += result.failures.len();
        for converted in result.hands {
            by_id
                .entry(converted.hand.meta.hand_id.clone())
                .or_insert(converted.hand);
        }
    }
    (by_id.into_values().collect(), refused)
}

fn text(value: &Value) -> Option<&str> {
    value.as_str()
}

/// What differs between our facts and the golden's, one line each (the
/// hand's id and the field; names only for the fixtures' anonymised hands,
/// so a local run prints only counts).
fn compare(ours: &AofHand, golden: &Value, out: &mut Vec<String>) {
    let id = &ours.hand_id;
    let mut differ = |field: &str, a: String, b: String| {
        if a != b {
            out.push(format!("{id} {field}: ours {a}, parse.mjs {b}"));
        }
    };
    differ(
        "time",
        format!("{:?}", ours.played_at.as_deref().and_then(|t| t.get(..19))),
        format!("{:?}", text(&golden["time"])),
    );
    differ(
        "stake",
        format!("{}/{}", ours.small_blind, ours.big_blind),
        format!("{}/{}", golden["stake"]["sb"], golden["stake"]["bb"]),
    );
    differ(
        "table",
        format!("{:?}", ours.table.as_deref()),
        format!("{:?}", text(&golden["table"])),
    );
    differ(
        "button",
        format!("{:?}", ours.button_seat),
        format!("{:?}", golden["buttonSeat"].as_u64()),
    );
    let class = |c: Option<u8>| c.map(|c| class_name(usize::from(c)).to_owned());
    let seats: Vec<String> = ours
        .dealt
        .iter()
        .map(|s| {
            format!(
                "{} {} {:?} {} {:?}",
                s.seat,
                s.player,
                s.position,
                s.stack,
                class(s.class)
            )
        })
        .collect();
    let golden_seats: Vec<String> = golden["seats"]
        .as_array()
        .expect("seats")
        .iter()
        .map(|s| {
            format!(
                "{} {} {:?} {} {:?}",
                s["seat"],
                text(&s["name"]).unwrap_or(""),
                text(&s["position"]),
                s["stack"],
                text(&s["class"]).map(str::to_owned)
            )
        })
        .collect();
    differ("seats", seats.join(" | "), golden_seats.join(" | "));
    differ(
        "hero",
        format!("{:?}", ours.hero.as_deref()),
        format!("{:?}", text(&golden["hero"])),
    );
    differ(
        "hero put",
        format!("{:?}", ours.hero_contributed),
        format!("{:?}", golden["heroPut"].as_i64()),
    );
    differ(
        "hero net",
        format!("{:?}", ours.hero_net),
        format!("{:?}", golden["heroNet"].as_i64()),
    );
    differ(
        "showdown",
        ours.showdown.to_string(),
        golden["showdown"].to_string(),
    );
    let jackpot: Vec<&str> = golden["jackpot"]
        .as_array()
        .expect("jackpot")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    differ("jackpot", ours.jackpot.join(","), jackpot.join(","));
    differ(
        "irregular",
        ours.irregular.to_string(),
        golden["irregular"].to_string(),
    );
    differ(
        "blinds",
        ours.blinds_ok.to_string(),
        golden["blindsOk"].to_string(),
    );
    // The golden's effective stack is the actor's live one; an actor with
    // none (no positions) has no stack to compare.
    let golden_eff: Vec<bool> = golden["decisions"]
        .as_array()
        .expect("decisions")
        .iter()
        .map(|g| g["eff"].as_i64().is_some())
        .collect();
    let decisions: Vec<String> = ours
        .decisions
        .iter()
        .enumerate()
        .map(|(index, d)| {
            let eff = if golden_eff.get(index).copied().unwrap_or(true) {
                d.eff.to_string()
            } else {
                "-".to_owned()
            };
            format!(
                "{} {:?} {:?} {} {:?} {} {}",
                d.player,
                d.position,
                d.node,
                d.action(),
                class(d.class),
                eff,
                d.on_tree
            )
        })
        .collect();
    let golden_decisions: Vec<String> = golden["decisions"]
        .as_array()
        .expect("decisions")
        .iter()
        .map(|g| {
            format!(
                "{} {:?} {:?} {} {:?} {} {}",
                text(&g["name"]).unwrap_or(""),
                text(&g["position"]),
                text(&g["node"]).unwrap_or(""),
                text(&g["act"]).unwrap_or(""),
                text(&g["class"]).map(str::to_owned),
                g["eff"]
                    .as_i64()
                    .map_or_else(|| "-".to_owned(), |e| e.to_string()),
                g["onTree"]
            )
        })
        .collect();
    differ(
        "decisions",
        decisions.join(" | "),
        golden_decisions.join(" | "),
    );
}

/// Our facts for `hands` against the golden: the differences, and the
/// counts (hands, decisions, on the tree).
fn parity(hands: &[PhfHand], golden: &Value) -> (Vec<String>, [usize; 3]) {
    let golden: BTreeMap<&str, &Value> = golden["hands"]
        .as_array()
        .expect("hands")
        .iter()
        .map(|h| (h["id"].as_str().expect("id"), h))
        .collect();
    let mut out = Vec::new();
    let mut counts = [0; 3];
    let ours: Vec<AofHand> = hands.iter().filter(|h| is_aof(h)).map(derive).collect();
    let ids: Vec<&str> = ours.iter().map(|h| h.hand_id.as_str()).collect();
    let golden_ids: Vec<&str> = golden.keys().copied().collect();
    if ids != golden_ids {
        out.push(format!(
            "hands: ours {}, parse.mjs {}; only ours {}, only parse.mjs {}",
            ids.len(),
            golden_ids.len(),
            ids.iter().filter(|id| !golden.contains_key(*id)).count(),
            golden_ids.iter().filter(|id| !ids.contains(id)).count()
        ));
    }
    for hand in &ours {
        counts[0] += 1;
        counts[1] += hand.decisions.len();
        counts[2] += hand.decisions.iter().filter(|d| d.on_tree).count();
        if let Some(g) = golden.get(hand.hand_id.as_str()) {
            compare(hand, g, &mut out);
        }
    }
    (out, counts)
}

#[test]
fn the_fixtures_read_as_parse_mjs_reads_them() {
    let files = fixture_files();
    assert_eq!(files.len(), 3, "{files:?}");
    let (hands, refused) = convert(&files);
    assert_eq!(refused, 0);
    let golden: Value = serde_json::from_str(
        &std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/hh/fixtures.json"),
        )
        .expect("golden"),
    )
    .expect("golden json");
    let (differences, counts) = parity(&hands, &golden);
    assert_eq!(differences, Vec::<String>::new());
    // 12 hands; every decision of these 8 bb tables, heads-up and the
    // 16 bb / 4.3 bb stacks of AFHSilver5 aside, is on the tree.
    assert_eq!(counts[0], 12);
    assert!(counts[1] > 30, "{counts:?}");
    assert!(counts[2] > 0 && counts[2] < counts[1], "{counts:?}");
}

#[test]
fn the_fixtures_facts_hold_what_the_tracker_stores() {
    let (hands, _) = convert(&fixture_files());
    let hand = hands
        .iter()
        .find(|h| h.meta.hand_id == "AF1398802403")
        .expect("AF1398802403");
    let facts = derive(hand);
    // BTN Hero jams AA, SB and BB call: a three-way all-in, Hero wins $12.
    assert_eq!(facts.players(), 4);
    assert_eq!(facts.hero_position(), Some("BTN"));
    assert_eq!(
        (facts.hero_net, facts.hero_contributed),
        (Some(800), Some(400))
    );
    assert!(facts.showdown && !facts.irregular && facts.blinds_ok);
    let nodes: Vec<(&str, Option<&str>, char)> = facts
        .decisions
        .iter()
        .map(|d| (d.node.as_str(), d.position, d.action()))
        .collect();
    assert_eq!(
        nodes,
        [
            ("", Some("CO"), 'F'),
            ("F", Some("BTN"), 'J'),
            ("FJ", Some("SB"), 'J'),
            ("FJJ", Some("BB"), 'J'),
        ]
    );
    let hero = &facts.decisions[1];
    assert_eq!(hero.class.map(|c| class_name(usize::from(c))), Some("AA"));
    assert!((hero.eff_bb - 8.0).abs() < 1e-9 && hero.on_tree);
    // CO folded without showing: no class.
    assert_eq!(facts.decisions[0].class, None);
}

#[test]
fn real_downloads_read_as_parse_mjs_reads_them() {
    let Ok(spec) = std::env::var("AOF_HH_DIR") else {
        return;
    };
    let mut files = Vec::new();
    for part in spec.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        walk(Path::new(part), &mut files);
    }
    let (hands, refused) = convert(&files);
    let output = std::process::Command::new("node")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/hh/golden.mjs"))
        .arg("--hands")
        .arg(&spec)
        .output()
        .expect("node");
    assert!(output.status.success(), "golden.mjs failed");
    let golden: Value = serde_json::from_slice(&output.stdout).expect("golden json");
    let (differences, counts) = parity(&hands, &golden);
    let differing = {
        let mut ids: Vec<&str> = differences
            .iter()
            .filter_map(|line| line.split_whitespace().next())
            .collect();
        ids.dedup();
        ids.len()
    };
    let fields: BTreeMap<&str, usize> =
        differences.iter().fold(BTreeMap::new(), |mut acc, line| {
            let field = line
                .split_once(' ')
                .and_then(|(_, rest)| rest.split_once(':'))
                .map_or("?", |(field, _)| field);
            *acc.entry(field).or_default() += 1;
            acc
        });
    let irregular = hands
        .iter()
        .filter(|h| is_aof(h))
        .filter(|h| derive(h).irregular)
        .count();
    println!(
        "AoF parity on {} files: {} hands read by the core ({} chunks refused), \
         {} hands, {} decisions, {} on the tree, {} irregular hands; \
         {} hands differ from parse.mjs {fields:?}",
        files.len(),
        hands.len(),
        refused,
        counts[0],
        counts[1],
        counts[2],
        irregular,
        differing
    );
    assert_eq!(differing, 0, "{fields:?}");
}
