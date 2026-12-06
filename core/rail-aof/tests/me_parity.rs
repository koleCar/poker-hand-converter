//! `rail_aof::me` against `tests/scripts/aof/hh/analyse.mjs`
//! (docs/AOF-TRACKER.md §7, AT6): the hero's decisions (`evalDecision`,
//! `heroTotals`) and the hero's result per stake.
//!
//! - **CI:** the repo's All-in or Fold fixtures (36-38) against the
//!   committed solver tables (`core/rail-aof/out`), held to
//!   `tests/me/fixtures.json`, which `tests/me/golden.mjs` prints from the
//!   script. Every three- and four-handed hand is judged against those
//!   tables, as the script's "gtow" judgement does.
//! - **Local:** with `AOF_ME_HH` set (folders or files, comma-separated) and
//!   `AOF_ME_TABLES` (a folder of table sets; `AOF_ME_OURS4` and
//!   `AOF_ME_OURS3` name the files, by default the $0.50/$1 Crab ones), the
//!   same over real downloads: the test runs `golden.mjs` on them and
//!   compares. It prints counts and totals only, never a player, and writes
//!   nothing.
//!
//! The decisions match to the script's rounding (4 decimals). The all-in EV
//! is exact here (every board) and Monte Carlo there, so each showdown's is
//! held within four standard errors of the script's sample.

// EVs, bb and counts: floating-point arithmetic and count casts, as in the
// crate itself (src/lib.rs).
#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss
)]

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use rail_aof::hh::{derive, is_aof};
use rail_aof::me::{Judgement, MeDecision, MeHand, SizeRef, hero_all_in_ev, judge};
use rail_aof::pool::EqTable;
use rail_aof::stakes::GgStakes;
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

/// One hand as the store gives it to `rail_aof::me`, its all-in EV filled,
/// with its blinds.
fn me_hand(hand: &PhfHand) -> Option<(i64, i64, MeHand)> {
    let facts = derive(hand);
    let hero = facts.hero.clone()?;
    let mut me = MeHand {
        hand_key: format!("ggpoker:{}", facts.hand_id),
        // The time as printed, its digits (`20261205143733`): the script's
        // order (time, then id), in which it sums.
        played_at: facts.played_at.as_deref().and_then(|t| {
            t.chars()
                .filter(char::is_ascii_digit)
                .collect::<String>()
                .parse()
                .ok()
        }),
        players: u32::try_from(facts.players()).ok()?,
        hero_net: facts.hero_net?,
        showdown: facts.showdown,
        hero_jackpot: facts.hero_jackpot(),
        decision: facts
            .decisions
            .iter()
            .find(|d| d.player == hero)
            .map(|d| MeDecision {
                node: d.node.clone(),
                class: d.class,
                jam: d.jam,
                on_tree: d.on_tree,
            }),
        all_in_ev: None,
    };
    if me.all_in_showdown() {
        me.all_in_ev = hero_all_in_ev(hand);
    }
    Some((facts.small_blind, facts.big_blind, me))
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

fn round(x: f64, digits: i32) -> f64 {
    let scale = 10_f64.powi(digits);
    (x * scale).round() / scale
}

fn id(key: &str) -> &str {
    key.trim_start_matches("ggpoker:")
}

/// A difference, unless the two agree.
fn differ(out: &mut Vec<String>, what: String, ours: String, theirs: String) {
    if ours != theirs {
        out.push(format!("{what}: ours {ours}, script {theirs}"));
    }
}

/// Our numbers against the golden's, one line per difference; the
/// judgement and the per-stake hands for the summary.
fn compare(
    hands: &[(i64, i64, MeHand)],
    tables: &BTreeMap<u32, EqTable>,
    golden: &Value,
    out: &mut Vec<String>,
) -> Judgement {
    let sizes: Vec<SizeRef> = tables
        .iter()
        .map(|(&players, table)| SizeRef {
            players,
            table: Some(table),
            pool: None,
        })
        .collect();
    let mut all: Vec<&MeHand> = hands.iter().map(|(_, _, h)| h).collect();
    all.sort_by(|a, b| (a.played_at, &a.hand_key).cmp(&(b.played_at, &b.hand_key)));
    let judgement = judge(all.iter().copied(), &sizes);

    // Each decision.
    let by_hand: BTreeMap<&str, _> = judgement
        .judged
        .iter()
        .map(|d| (id(&d.hand_key), d))
        .collect();
    let r4 = |x: f64| format!("{}", round(x, 4));
    let mut off = 0;
    for g in golden["decisions"].as_array().expect("decisions") {
        let hand = g["hand"].as_str().expect("hand");
        if g["off"].as_bool() == Some(true) {
            off += 1;
            differ(
                out,
                format!("{hand} judged"),
                by_hand.contains_key(hand).to_string(),
                "false".into(),
            );
            continue;
        }
        let Some(d) = by_hand.get(hand) else {
            out.push(format!("{hand}: not judged here"));
            continue;
        };
        let num = |v: &Value| format!("{}", v.as_f64().unwrap_or(f64::NAN));
        differ(
            out,
            format!("{hand} spot"),
            format!("{}:{} {} {}", d.players, d.spot, d.class, d.action),
            format!(
                "{}:{} {} {}",
                g["players"],
                g["node"].as_str().unwrap_or(""),
                g["class"].as_str().unwrap_or(""),
                g["action"].as_str().unwrap_or("")
            ),
        );
        for (what, ours, theirs) in [
            ("freq", d.freq, &g["freq"]),
            ("evJ", d.ev_j, &g["evJ"]),
            ("evF", d.ev_f, &g["evF"]),
            ("actionFreq", d.action_freq, &g["actionFreq"]),
            ("evLoss", d.ev_lost_bb, &g["evLoss"]),
        ] {
            differ(out, format!("{hand} {what}"), r4(ours), num(theirs));
        }
        differ(
            out,
            format!("{hand} mismatch"),
            d.mismatch.to_string(),
            g["mismatch"].to_string(),
        );
    }

    // The totals: the script sums the rounded losses.
    let t = &golden["totals"];
    let loss: f64 = judgement
        .judged
        .iter()
        .map(|d| round(d.ev_lost_bb, 4))
        .sum();
    let n = all.len();
    differ(
        out,
        "totals".into(),
        format!(
            "{} hands, {} decisions, {} mismatches, {} bb, {} bb/100, {} off the tree",
            n,
            judgement.judged.len(),
            judgement.judged.iter().filter(|d| d.mismatch).count(),
            round(loss, 3),
            round(100.0 * loss / n as f64, 2),
            judgement.off_tree
        ),
        format!(
            "{} hands, {} decisions, {} mismatches, {} bb, {} bb/100, {} off the tree",
            t["hands"],
            t["decisions"],
            t["mismatches"],
            t["evLossBb"],
            t["evLossBbPer100"],
            t["offTree"]
        ),
    );
    differ(
        out,
        "off the tree (listed)".into(),
        judgement.off_tree.to_string(),
        off.to_string(),
    );

    // The result per stake.
    let samples = golden["samples"].as_f64().unwrap_or(1e5);
    // Four standard errors of a sampled equity in the largest pot (four
    // players' 8 bb), and the script's rounding.
    let tolerance = 4.0 * 0.5 * 32.0 / samples.sqrt() + 0.01;
    let stakes = GgStakes::bundled();
    for (label, g) in golden["result"].as_object().expect("result") {
        let bb = (g["bbUsd"].as_f64().expect("bb") * 100.0).round() as i64;
        let of: Vec<&MeHand> = hands
            .iter()
            .filter(|(_, big, _)| *big == bb)
            .map(|(_, _, h)| h)
            .collect();
        let sb = hands
            .iter()
            .find(|(_, big, _)| *big == bb)
            .map_or(0, |(s, _, _)| *s);
        let fee_bb = stakes
            .stake_by_blinds(sb, bb, "USD")
            .map_or(f64::NAN, |s| s.fee_bb());
        let net: i64 = of.iter().map(|h| h.hero_net).sum();
        let count = |f: &dyn Fn(&MeHand) -> bool| of.iter().filter(|h| f(h)).count();
        differ(
            out,
            format!("{label} result"),
            format!(
                "{} hands, {} bb, fees {} bb, {} all-ins, {} showdowns, {} jackpots",
                of.len(),
                round(net as f64 / bb as f64, 2),
                round(of.len() as f64 * fee_bb, 2),
                count(&|h| h.all_in()),
                count(&|h| h.all_in_showdown()),
                count(&|h| h.hero_jackpot)
            ),
            format!(
                "{} hands, {} bb, fees {} bb, {} all-ins, {} showdowns, {} jackpots",
                g["hands"],
                g["netBb"],
                g["feesBb"],
                g["allInActions"],
                g["showdowns"],
                g["jackpotHits"]
            ),
        );
        let ours: BTreeMap<&str, &MeHand> = of
            .iter()
            .filter(|h| h.all_in_showdown())
            .map(|h| (id(&h.hand_key), *h))
            .collect();
        let rows = g["showdownRows"].as_array().expect("rows");
        let mut sum_ours = 0.0;
        let mut sum_theirs = 0.0;
        for row in rows {
            let hand = row["hand"].as_str().expect("hand");
            let Some(h) = ours.get(hand) else {
                out.push(format!("{label} {hand}: no all-in showdown here"));
                continue;
            };
            let theirs = row["allInEv"].as_f64().unwrap_or(f64::NAN);
            let ev = h.ev_net() as f64 / bb as f64;
            sum_ours += ev;
            sum_theirs += theirs;
            differ(
                out,
                format!("{label} {hand} net"),
                format!("{}", round(h.hero_net as f64 / bb as f64, 2)),
                format!("{}", row["net"].as_f64().unwrap_or(f64::NAN)),
            );
            if h.all_in_ev.is_none() || (ev - theirs).abs() > tolerance {
                out.push(format!(
                    "{label} {hand} all-in EV: ours {ev:.4} ({:?}), script {theirs}",
                    h.all_in_ev
                ));
            }
        }
        differ(
            out,
            format!("{label} all-in showdowns"),
            ours.len().to_string(),
            rows.len().to_string(),
        );
        let all_in_ev: i64 = of.iter().map(|h| h.ev_net()).sum();
        let total = all_in_ev as f64 / bb as f64;
        let theirs = g["allInEvBb"].as_f64().unwrap_or(f64::NAN);
        if (total - theirs).abs() > tolerance * (rows.len().max(1) as f64).sqrt() + 0.01 {
            out.push(format!(
                "{label} all-in EV: ours {total:.2} bb, script {theirs}"
            ));
        }
        println!(
            "{label}: {} hands, net {:.2} bb, all-in EV {total:.2} bb exact (script {theirs} by Monte Carlo, {} boards a hand; showdown sums {sum_ours:.2} vs {sum_theirs:.2})",
            of.len(),
            net as f64 / bb as f64,
            samples
        );
    }
    judgement
}

#[test]
fn the_fixtures_play_as_analyse_mjs_judges_them() {
    let golden: Value = serde_json::from_str(
        &std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/me/fixtures.json"),
        )
        .expect("golden"),
    )
    .expect("golden json");
    let tables = tables(
        &root().join("core/rail-aof/out"),
        "aof-4max-8bb-gg-high-lb.json",
        "aof-3max-8bb-gg-high-lb.json",
    );
    let hands: Vec<(i64, i64, MeHand)> = convert(&fixture_files())
        .iter()
        .filter_map(me_hand)
        .collect();
    assert_eq!(hands.len(), 12);
    let mut differences = Vec::new();
    let judgement = compare(&hands, &tables, &golden, &mut differences);
    assert_eq!(differences, Vec::<String>::new());
    // Some decisions judged, a mismatch, one off the tree, and every all-in
    // showdown's EV computed over every board.
    assert!(judgement.judged.len() >= 8 && judgement.off_tree == 1);
    assert!(judgement.judged.iter().any(|d| d.mismatch && d.mistake));
    let showdowns: Vec<&MeHand> = hands
        .iter()
        .map(|(_, _, h)| h)
        .filter(|h| h.all_in_showdown())
        .collect();
    assert_eq!(showdowns.len(), 5);
    assert!(
        showdowns
            .iter()
            .all(|h| h.all_in_ev.is_some_and(|e| e.exact))
    );
}

#[test]
fn real_downloads_play_as_analyse_mjs_judges_them() {
    let Ok(spec) = std::env::var("AOF_ME_HH") else {
        return;
    };
    let dir = PathBuf::from(std::env::var("AOF_ME_TABLES").expect("AOF_ME_TABLES"));
    let four = std::env::var("AOF_ME_OURS4")
        .unwrap_or_else(|_| "rail-4max-8bb-nl100-crab.json".to_owned());
    let three = std::env::var("AOF_ME_OURS3")
        .unwrap_or_else(|_| "rail-3max-8bb-nl100-crab.json".to_owned());
    let samples = std::env::var("AOF_ME_SAMPLES").unwrap_or_else(|_| "1000000".to_owned());
    let tables = tables(&dir, &four, &three);
    let mut files = Vec::new();
    for part in spec.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        walk(Path::new(part), &mut files);
    }
    let started = std::time::Instant::now();
    let hands: Vec<(i64, i64, MeHand)> = convert(&files).iter().filter_map(me_hand).collect();
    let took = started.elapsed();
    let output = std::process::Command::new("node")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/me/golden.mjs"))
        .args(["--hands", &spec, "--tables"])
        .arg(&dir)
        .args(["--ours4", &four, "--ours3", &three, "--samples", &samples])
        .output()
        .expect("node");
    assert!(output.status.success(), "golden.mjs failed");
    let golden: Value = serde_json::from_slice(&output.stdout).expect("golden json");
    let mut differences = Vec::new();
    let judgement = compare(&hands, &tables, &golden, &mut differences);
    let loss: f64 = judgement.judged.iter().map(|d| d.ev_lost_bb).sum();
    println!(
        "me parity on {} files: {} hands ({} all-in showdowns, read and computed in {took:?}); {} decisions judged, {} mismatches, {} mistakes, {loss:.3} bb lost, {} off the tree; {} differences",
        files.len(),
        hands.len(),
        hands.iter().filter(|(_, _, h)| h.all_in_showdown()).count(),
        judgement.judged.len(),
        judgement.judged.iter().filter(|d| d.mismatch).count(),
        judgement.judged.iter().filter(|d| d.mistake).count(),
        judgement.off_tree,
        differences.len()
    );
    for line in &differences {
        println!("  {line}");
    }
    assert_eq!(differences, Vec::<String>::new());
}
