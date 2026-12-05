//! `aof check`: the slow self-checks (README.md, "Accuracy"), kept out of
//! `cargo test`. Each section writes `<out-dir>/check-<section>.json`.
//!
//! - `accounting`: money is conserved (players + rake + fees = bonuses +
//!   rakeback), rake attribution adds up, folds are worth what they cost,
//!   the per-hand bonus kinds pay exactly their rate, 3-max leaves `CO` out;
//! - `equity`: the evaluator and the showdown logic against
//!   `rail_equity`'s exact enumeration (hands, and classes);
//! - `hu`: heads-up push/fold solved exactly (exact equities, CFR+) against
//!   the published HoldemResources chart and against the Monte Carlo solver
//!   and evaluator;
//! - `convergence`: two seeds, exploitability over the solve, where the
//!   two strategies differ.

use std::path::{Path, PathBuf};
use std::time::Instant;

use rayon::prelude::*;
use serde_json::{Value, json};

use rail_equity::{EquityGame, EquityMethod, EquityRequest, equity};

use crate::cards::{CLASSES, class_combos, class_index, class_name, combos_of, parse_card};
use crate::config::GameConfig;
use crate::eval7::{CARD_KEY, CARD_MASK, EVALUATOR, KEY_INIT};
use crate::evaluate::{EvalOptions, evaluate};
use crate::game::{Game, pattern_code, winners};
use crate::hu::{
    HRC_CALL, HRC_PUSH, combo_pct, differences, exact_equity, hrc_at, hu_equity, hu_values,
    solve_hu,
};
use crate::profile::{Locks, Profile};
use crate::solver::{SolveOptions, solve};
use crate::table::num;
use crate::tree::{LAYOUT4, NODE_ACTOR, NODES, PLAYERS, SEATS};

/// `aof check` settings.
#[derive(Debug, Clone)]
pub struct CheckOptions {
    pub out_dir: PathBuf,
    /// Sections to run (all when empty).
    pub only: Vec<String>,
    /// Fewer deals and sampled heads-up equities: minutes become seconds.
    pub quick: bool,
    pub threads: usize,
}

const SECTIONS: [&str; 4] = ["accounting", "equity", "hu", "convergence"];

/// Runs the checks; the report says which passed.
pub fn run(opts: &CheckOptions) -> Result<Value, String> {
    for s in &opts.only {
        if !SECTIONS.contains(&s.as_str()) {
            return Err(format!(
                "--only: unknown section {s} ({})",
                SECTIONS.join(", ")
            ));
        }
    }
    let pool = crate::solver::pool(opts.threads)?;
    let mut sections = serde_json::Map::new();
    let mut all = true;
    for name in SECTIONS {
        if !opts.only.is_empty() && !opts.only.iter().any(|s| s == name) {
            continue;
        }
        eprintln!("aof check: {name} ...");
        let t = Instant::now();
        let mut report = match name {
            "accounting" => accounting(opts, &pool)?,
            "equity" => equity_check(&pool)?,
            "hu" => hu(opts, &pool)?,
            _ => convergence(opts, &pool)?,
        };
        let seconds = t.elapsed().as_secs_f64();
        let pass = report.get("pass").and_then(Value::as_bool).unwrap_or(true);
        all &= pass;
        if let Some(m) = report.as_object_mut() {
            m.insert("seconds".into(), num(seconds, 1));
            m.insert("quick".into(), json!(opts.quick));
        }
        let path = opts.out_dir.join(format!("check-{name}.json"));
        write(
            &path,
            &serde_json::to_string_pretty(&report).unwrap_or_default(),
        )?;
        eprintln!(
            "aof check: {name} {} in {seconds:.0}s",
            if pass { "passed" } else { "FAILED" }
        );
        sections.insert(
            name.into(),
            json!({
                "pass": pass,
                "seconds": num(seconds, 1),
                "file": path.display().to_string(),
                "summary": report.get("summary").cloned().unwrap_or(Value::Null),
            }),
        );
    }
    Ok(json!({ "command": "check", "pass": all, "sections": sections }))
}

fn write(path: &Path, text: &str) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    std::fs::write(path, text).map_err(|e| format!("{}: {e}", path.display()))
}

fn game_of(json: &str) -> Result<Game, String> {
    Game::new(GameConfig::from_json(json)?)
}

/// The GG-style test game: fixed fees, rakeback, and one bonus of every
/// kind but `perRake` (which needs pot rake: see `rake-bonus`).
fn gg_style(players: u32) -> String {
    format!(
        r#"{{"players": {players}, "stackBb": 8,
        "fees": {{"rakeBb": 0.05, "jackpotBb": 0.05, "fortuneBb": 0.05}}, "rakebackPct": 0.3,
        "bonuses": [
          {{"id": "hand", "kind": "perHand", "evBb": 0.01}},
          {{"id": "allin", "kind": "perAllIn", "evBb": 0.15}},
          {{"id": "leaderboard", "kind": "perShowdown", "evBb": 0.05, "who": "all"}},
          {{"id": "aof-jackpot", "kind": "handOutcome", "who": "qualifier",
            "condition": {{"bothHoleCardsMinCategory": "straight_flush"}}, "payoutBb": 736}}
        ]}}"#
    )
}

fn accounting(opts: &CheckOptions, pool: &rayon::ThreadPool) -> Result<Value, String> {
    let deals = if opts.quick { 1 << 20 } else { 1 << 24 };
    let rake = r#""rake": {"pct": 0.05, "capBb": 1, "noFlopNoDrop": true},
        "jackpotFee": {"pct": 0.01, "capBb": 0.5, "minPotBb": 2}, "rakebackPct": 0.3"#;
    let games: Vec<(&str, String)> = vec![
        ("plain", r#"{"stackBb": 8}"#.into()),
        ("rake-contributed", format!(r#"{{"stackBb": 8, {rake}}}"#)),
        (
            "rake-dealt",
            format!(r#"{{"stackBb": 8, {rake}, "rakebackAttribution": "dealt"}}"#),
        ),
        (
            "ante",
            format!(r#"{{"stackBb": 8, "anteBb": 0.125, {rake}}}"#),
        ),
        (
            "rake-bonus",
            format!(
                r#"{{"stackBb": 8, {rake}, "bonuses": [{{"id": "rake", "kind": "perRake", "evBb": 0.2}}]}}"#
            ),
        ),
        ("gg-style", gg_style(4)),
        ("gg-style-3max", gg_style(3)),
        ("plain-3max", r#"{"players": 3, "stackBb": 8}"#.into()),
    ];
    // A profile with some shape: jam/call the better half of the classes
    // by combos order, a little of the rest.
    let mut profile = Profile::uniform(0.1);
    for c in 0..CLASSES {
        let strong = c % 13 <= 6 || c / 13 <= 3;
        for n in 0..NODES {
            profile.freq[c][n] = if strong { 0.6 } else { 0.1 };
        }
    }
    let mut out = Vec::new();
    let mut pass = true;
    for (name, text) in &games {
        let game = game_of(text)?;
        let e = evaluate(
            &game,
            &profile,
            &EvalOptions::new(deals, opts.threads, 3),
            pool,
            true,
        );
        let s = e.summary(&game);
        let seats = game.layout.seats;
        let dealt = seats.len() as f64;
        let sum = |x: &[f64; PLAYERS]| seats.iter().map(|&i| x[i]).sum::<f64>();
        // Money: what the players end with, plus what the house took, is
        // what the house paid back.
        let conservation = sum(&s.ev) + s.rake + s.fee + dealt * game.fees_per_player()
            - sum(&s.rakeback)
            - sum(&s.bonus);
        let rake_attr = sum(&s.rake_contrib) - s.rake;
        let fee_attr = sum(&s.fee_contrib) - s.fee;
        let p_total: f64 = s.terminals.iter().sum::<f64>() - 1.0;
        let mut checks: Vec<(String, f64, f64)> = vec![
            ("conservation".into(), conservation, 2e-5),
            ("rake attribution".into(), rake_attr, 1e-9),
            ("fee attribution".into(), fee_attr, 1e-9),
            // Terminal probabilities come from the walk's f32 reach.
            ("terminal probabilities".into(), p_total, 1e-6),
        ];
        // Folds: worth exactly the blind (no ante, no rake): fold EVs.
        if game.config.rake.is_none() && game.ante == 0.0 {
            let mut worst: f64 = 0.0;
            for &(_, n) in game.layout.nodes {
                for c in 0..CLASSES {
                    let (_, f, _) = e.node_ev(n, c);
                    let expect = game.fold_result(NODE_ACTOR[n]) + bonus_on_fold(&game);
                    if f.is_finite() {
                        worst = worst.max((f - expect).abs());
                    }
                }
            }
            checks.push(("fold EVs".into(), worst, 2e-5));
        }
        // Rate bonuses pay exactly their rate.
        for (b, (id, v)) in game.bonuses.iter().zip(&s.bonuses) {
            let mut worst: f64 = 0.0;
            for &i in seats {
                let expect = match b.kind() {
                    "perHand" => Some(0.01),
                    "perAllIn" => Some(0.15 * s.all_in[i]),
                    "perShowdown" => Some(0.05 * s.all_in_showdown[i]),
                    _ => None,
                };
                if let Some(x) = expect {
                    worst = worst.max((v[i].1 - x).abs());
                }
            }
            if matches!(b.kind(), "perHand" | "perAllIn" | "perShowdown") {
                checks.push((format!("bonus {id}"), worst, 1e-8));
            }
        }
        if game.layout.players == 3 {
            // The empty seat: no chips, no bonus, never all in.
            let n = e.total.deals as f64;
            let co =
                (e.total.value[0] / n).abs() + (e.total.value_bonus[0] / n).abs() + s.all_in[0];
            checks.push(("3-max: CO absent".into(), co, 1e-12));
        }
        let mut items = serde_json::Map::new();
        let mut ok = true;
        for (what, value, tol) in &checks {
            let good = value.abs() <= *tol;
            ok &= good;
            items.insert(
                what.clone(),
                json!({"value": value, "tolerance": tol, "pass": good}),
            );
        }
        pass &= ok;
        let ev: serde_json::Map<String, Value> = seats
            .iter()
            .map(|&i| (SEATS[i].to_owned(), num(s.ev[i], 5)))
            .collect();
        out.push(json!({
            "game": name,
            "pass": ok,
            "deals": deals,
            "evBb": ev,
            "rakeBb": num(s.rake, 6),
            "checks": items,
        }));
    }
    Ok(json!({
        "pass": pass,
        "summary": format!("{} games, {}", out.len(), if pass { "all identities hold" } else { "some identity FAILED" }),
        "games": out,
    }))
}

/// `perHand` pays every dealt seat, folded or not.
fn bonus_on_fold(game: &Game) -> f64 {
    game.bonuses
        .iter()
        .filter(|b| b.kind() == "perHand")
        .count() as f64
        * 0.01
}

/// Exact showdown shares of up to four hands with the game's own showdown
/// logic: every board.
fn shares(hands: &[[u8; 2]]) -> Vec<f64> {
    let ev = &*EVALUATOR;
    let k = hands.len();
    let dead = hands
        .iter()
        .fold(0_u64, |m, h| m | (1 << h[0]) | (1 << h[1]));
    let live: Vec<usize> = (0..52).filter(|&c| dead & (1 << c) == 0).collect();
    let mask = ((1_u16 << k) - 1) as u8;
    let mut won = vec![0.0; k];
    let mut boards = 0_u64;
    let n = live.len();
    let mut rec = |b: &[usize; 5]| {
        let (mut key, mut m) = (KEY_INIT, 0_u64);
        for &c in b {
            key += CARD_KEY[c];
            m |= CARD_MASK[c];
        }
        let mut v = [0_u16; 4];
        for (i, h) in hands.iter().enumerate() {
            v[i] = ev.eval(
                key + CARD_KEY[usize::from(h[0])] + CARD_KEY[usize::from(h[1])],
                m | CARD_MASK[usize::from(h[0])] | CARD_MASK[usize::from(h[1])],
            );
        }
        let w = winners(pattern_code(v), mask);
        let each = 1.0 / f64::from(w.count_ones());
        for (i, slot) in won.iter_mut().enumerate() {
            if w & (1 << i) != 0 {
                *slot += each;
            }
        }
        boards += 1;
    };
    for a in 0..n {
        for b in a + 1..n {
            for c in b + 1..n {
                for d in c + 1..n {
                    for e in d + 1..n {
                        rec(&[live[a], live[b], live[c], live[d], live[e]]);
                    }
                }
            }
        }
    }
    won.iter().map(|x| x / boards as f64).collect()
}

fn rail_shares(hands: &[[u8; 2]]) -> Result<Vec<f64>, String> {
    let codes = hands
        .iter()
        .map(|h| h.iter().map(|&c| crate::cards::card_code(c)).collect())
        .collect();
    let mut req = EquityRequest::new(EquityGame::Holdem, codes);
    req.options.method = EquityMethod::Exhaustive;
    let res = equity(&req).map_err(|e| e.message().to_owned())?;
    Ok(res.equity().iter().map(|x| x.to_f64()).collect())
}

fn equity_check(pool: &rayon::ThreadPool) -> Result<Value, String> {
    let hand = |s: &str| -> Result<[u8; 2], String> {
        let a = parse_card(&s[..2]).ok_or(format!("card {s}"))?;
        let b = parse_card(&s[2..]).ok_or(format!("card {s}"))?;
        Ok([a, b])
    };
    let cases: [(&str, &[&str]); 6] = [
        ("AA vs KK", &["AsAh", "KdKc"]),
        ("AA vs KK, a shared suit", &["AsAh", "KsKd"]),
        ("AKs vs QQ", &["AhKh", "QsQd"]),
        ("3-way", &["AsKs", "QhQd", "JcTc"]),
        ("4-way", &["AhAd", "KsKc", "QhJh", "7d6d"]),
        (
            "4-way, a chop-heavy board set",
            &["AsKd", "AhKc", "QsQh", "2c2d"],
        ),
    ];
    let mut rows = Vec::new();
    let mut worst: f64 = 0.0;
    for (label, hs) in cases {
        let hands: Vec<[u8; 2]> = hs.iter().map(|h| hand(h)).collect::<Result<_, _>>()?;
        let mine = shares(&hands);
        let rail = rail_shares(&hands)?;
        let diff = mine
            .iter()
            .zip(&rail)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0, f64::max);
        worst = worst.max(diff);
        rows.push(json!({
            "case": label, "hands": hs,
            "aof": mine.iter().map(|x| num(*x, 9)).collect::<Vec<_>>(),
            "railEquity": rail.iter().map(|x| num(*x, 9)).collect::<Vec<_>>(),
            "maxDiff": diff,
        }));
    }
    // Classes: every combo pair, exact, against rail_equity per pair.
    let mut classes = Vec::new();
    for (a, b) in [("AA", "KK"), ("AKs", "QQ"), ("AKo", "22"), ("T9s", "AKo")] {
        let (ca, cb) = (
            class_index(a).ok_or("class")?,
            class_index(b).ok_or("class")?,
        );
        let pairs: Vec<([u8; 2], [u8; 2])> = class_combos(ca)
            .into_iter()
            .flat_map(|x| class_combos(cb).into_iter().map(move |y| (x, y)))
            .filter(|(x, y)| x.iter().all(|c| !y.contains(c)))
            .collect();
        let results: Vec<Result<(f64, f64), String>> = pool.install(|| {
            pairs
                .par_iter()
                .map(|&(x, y)| Ok((exact_equity(x, y), rail_shares(&[x, y])?[0])))
                .collect()
        });
        let (mut mine, mut rail) = (0.0, 0.0);
        for r in results {
            let (m, q) = r?;
            mine += m;
            rail += q;
        }
        let n = pairs.len() as f64;
        let diff = ((mine - rail) / n).abs();
        worst = worst.max(diff);
        classes.push(json!({
            "case": format!("{a} vs {b}"), "comboPairs": pairs.len(),
            "aof": num(mine / n, 9), "railEquity": num(rail / n, 9), "diff": diff,
        }));
    }
    let pass = worst < 1e-9;
    Ok(json!({
        "pass": pass,
        "summary": format!("{} hand cases and {} class cases, exhaustive; largest difference {worst:.1e}", rows.len(), classes.len()),
        "hands": rows,
        "classes": classes,
    }))
}

fn hu(opts: &CheckOptions, pool: &rayon::ThreadPool) -> Result<Value, String> {
    let stack = 8.0;
    let eq = hu_equity(pool, if opts.quick { Some(2000) } else { None });
    eprintln!(
        "aof check: hu equities: {} matchups in {:.0}s",
        eq.matchups, eq.seconds
    );
    let exact = solve_hu(&eq, stack, 1e-7, 100_000);
    let hrc_push = hrc_at(&HRC_PUSH, stack);
    let hrc_call = hrc_at(&HRC_CALL, stack);
    let hrc = hu_values(&eq, stack, &hrc_push, &hrc_call);
    // The whole chart: the exact solution at every 0.1 bb from 1 to 20 bb
    // against the chart's thresholds.
    let stacks: Vec<f64> = (10..=200).map(|k| f64::from(k) / 10.0).collect();
    let chart = if opts.quick {
        None
    } else {
        Some(crate::hu::Chart::solve(&eq, &stacks, pool))
    };
    // Where the exact solution and the chart part: the chart's stack, and
    // what the action is worth over folding against the exact solution and
    // against the chart's own strategies.
    let disagree = |mine: &[f64; CLASSES],
                    published: &[f64; CLASSES],
                    thresholds: &[f64; CLASSES],
                    is_push: bool,
                    margin: &dyn Fn(&crate::hu::HuValues, usize) -> f64|
     -> Vec<Value> {
        differences(mine, published, 0.5)
            .into_iter()
            .map(|(name, m, c)| {
                let k = class_index(name).unwrap_or(0);
                json!({
                    "hand": name, "exact": num(m, 3), "hrc": c, "hrcStackBb": thresholds[k],
                    "marginVsExactBb": num(margin(&exact.values, k), 5),
                    "marginVsHrcBb": num(margin(&hrc, k), 5),
                    "exactBandsBb": chart.as_ref().map(|ch| ch.bands(is_push, k)),
                })
            })
            .collect()
    };
    let mixed = |s: &[f64; CLASSES]| -> Vec<Value> {
        (0..CLASSES)
            .filter(|&c| s[c] > 0.02 && s[c] < 0.98)
            .map(|c| json!({"hand": class_name(c), "freq": num(s[c], 3)}))
            .collect()
    };

    // The Monte Carlo solver on the 4-max game, CO and BTN held to fold.
    let game = Game::new(GameConfig::plain(stack))?;
    let mc_deals: u64 = if opts.quick {
        200_000_000
    } else {
        4_000_000_000
    };
    let so = SolveOptions {
        deals: mc_deals,
        threads: opts.threads,
        target: None,
        check_every: 0,
        locks: Some(Locks::seats(&[0, 1], 0.0)),
        ..SolveOptions::default()
    };
    let t = Instant::now();
    let outcome = solve(&game, &so, pool);
    let mc_seconds = t.elapsed().as_secs_f64();
    let (mut mc_push, mut mc_call) = ([0.0; CLASSES], [0.0; CLASSES]);
    for c in 0..CLASSES {
        mc_push[c] = outcome.profile.freq[c][3];
        mc_call[c] = outcome.profile.freq[c][7];
    }
    let mc = hu_values(&eq, stack, &mc_push, &mc_call);
    let listed = |a: &[f64; CLASSES], b: &[f64; CLASSES], by: f64| -> Vec<Value> {
        differences(a, b, by)
            .into_iter()
            .map(|(n, x, y)| json!({"hand": n, "monteCarlo": num(x, 3), "exact": num(y, 3)}))
            .collect()
    };

    // The Monte Carlo evaluator on the exact strategy: its EVs against the
    // exact ones.
    let mut p = Profile::uniform(0.0);
    for c in 0..CLASSES {
        p.freq[c][3] = exact.push[c];
        p.freq[c][7] = exact.call[c];
    }
    let eval_deals: u64 = if opts.quick {
        100_000_000
    } else {
        2_000_000_000
    };
    let e = evaluate(
        &game,
        &p,
        &EvalOptions::new(eval_deals, opts.threads, 11),
        pool,
        true,
    );
    let s = e.summary(&game);
    let (mut sb_abs, mut sb_w, mut sb_max, mut sb_at) = (0.0, 0.0, 0.0_f64, "");
    let (mut bb_abs, mut bb_w, mut bb_max, mut bb_at) = (0.0, 0.0, 0.0_f64, "");
    for c in 0..CLASSES {
        let w = f64::from(combos_of(c));
        let d = (e.node_ev(3, c).0 - exact.values.push_ev[c]).abs();
        sb_abs += w * d;
        sb_w += w;
        if d > sb_max {
            sb_max = d;
            sb_at = class_name(c);
        }
        let d = (e.node_ev(7, c).0 - exact.values.call_ev[c]).abs();
        if d.is_finite() {
            bb_abs += w * d;
            bb_w += w;
            if d > bb_max {
                bb_max = d;
                bb_at = class_name(c);
            }
        }
    }
    let gains = e.gains();

    let chart_rows = |chart: &crate::hu::Chart, push: bool, theirs: &[f64; CLASSES]| -> Value {
        let mine = chart.top(push);
        let mut within = [0_usize; 3];
        let mut far = Vec::new();
        let mut gaps = Vec::new();
        for c in 0..CLASSES {
            let d = (mine[c] - theirs[c]).abs();
            for (k, lim) in [0.051, 0.151, 0.501].iter().enumerate() {
                if d <= *lim {
                    within[k] += 1;
                }
            }
            if d > 0.151 {
                far.push(json!({"hand": class_name(c), "exactStackBb": mine[c], "hrcStackBb": theirs[c]}));
            }
            let bands = chart.bands(push, c);
            if bands.len() > 1 {
                gaps.push(json!({"hand": class_name(c), "exactBandsBb": bands}));
            }
        }
        json!({"within0.05": within[0], "within0.15": within[1], "within0.5": within[2], "furtherApart": far, "handsWithGaps": gaps})
    };
    let chart_report = chart.as_ref().map_or(Value::Null, |ch| {
        json!({
            "note": "per class the largest stack (1 to 20 bb, 0.1 bb steps) at which the exact solution pushes / calls with probability above 1/2, against the chart (20 = 20+); handsWithGaps: hands that play in more than one band of stacks",
            "push": chart_rows(ch, true, &HRC_PUSH),
            "call": chart_rows(ch, false, &HRC_CALL),
        })
    });
    let push_vs_hrc = disagree(&exact.push, &hrc_push, &HRC_PUSH, true, &|v, k| {
        v.push_ev[k] + 0.5
    });
    let call_vs_hrc = disagree(&exact.call, &hrc_call, &HRC_CALL, false, &|v, k| {
        v.call_ev[k] + 1.0
    });
    let exploit = exact.values.sb_gain + exact.values.bb_gain;
    let mc_exploit = mc.sb_gain + mc.bb_gain;
    // Pass: the exact solve converged; where it parts from the chart at
    // 8 bb the hand is near indifference (under 0.005 bb either way) or
    // within 0.3 bb of its chart stack; over 1-20 bb at least 165 of 169
    // chart stacks are matched to 0.15 bb; the Monte Carlo solver is within
    // 0.002 bb/hand of the equilibrium.
    let near = |v: &[Value]| {
        v.iter().all(|x| {
            let close = x
                .get("hrcStackBb")
                .and_then(Value::as_f64)
                .is_some_and(|t| (t - stack).abs() <= 0.3);
            let flat = x
                .get("marginVsExactBb")
                .and_then(Value::as_f64)
                .is_some_and(|m| m.abs() < 0.005);
            close || flat
        })
    };
    let matched = |side: &str| {
        chart_report
            .get(side)
            .and_then(|r| r.get("within0.15"))
            .and_then(Value::as_u64)
            .is_none_or(|n| n >= 165)
    };
    // Sampled equities (--quick) move the hands near indifference.
    let chart_ok = opts.quick
        || (near(&push_vs_hrc) && near(&call_vs_hrc) && matched("push") && matched("call"));
    let pass = exploit < 1e-5 && chart_ok && mc_exploit < 0.002;
    Ok(json!({
        "pass": pass,
        "summary": format!(
            "exact HU 8bb: SB pushes {:.1}% (HRC {:.1}%), BB calls {:.1}% (HRC {:.1}%), {} / {} hands differ from HRC; Monte Carlo solver {:.0}M deals: exploitability {:.5} bb/hand (exact solve {:.1e}), push/call classes off by >5%: {} / {}",
            100.0 * combo_pct(&exact.push), 100.0 * combo_pct(&hrc_push),
            100.0 * combo_pct(&exact.call), 100.0 * combo_pct(&hrc_call),
            push_vs_hrc.len(), call_vs_hrc.len(), mc_deals as f64 / 1e6, mc_exploit, exploit,
            differences(&mc_push, &exact.push, 0.05).len(), differences(&mc_call, &exact.call, 0.05).len()
        ),
        "stackBb": stack,
        "equities": {
            "exact": eq.exact, "matchups": eq.matchups, "boardsPerMatchup": eq.boards,
            "seconds": num(eq.seconds, 1),
            "AAvsKK": num(eq.eq[class_index("AA").unwrap_or(0)][class_index("KK").unwrap_or(0)], 6),
        },
        "exact": {
            "iterations": exact.iterations,
            "exploitabilityBb": exploit,
            "sbEvBb": num(exact.values.sb_ev, 6),
            "bbEvBb": num(exact.values.bb_ev, 6),
            "pushPct": num(100.0 * combo_pct(&exact.push), 2),
            "callPct": num(100.0 * combo_pct(&exact.call), 2),
            "mixedPush": mixed(&exact.push),
            "mixedCall": mixed(&exact.call),
            "push": (0..CLASSES).map(|c| (class_name(c).to_owned(), num(exact.push[c], 4))).collect::<serde_json::Map<_, _>>(),
            "call": (0..CLASSES).map(|c| (class_name(c).to_owned(), num(exact.call[c], 4))).collect::<serde_json::Map<_, _>>(),
        },
        "hrc": {
            "source": "holdemresources.net/h/poker-theory/hune/usage.html (No Ante charts), read 2026-12-05",
            "pushPct": num(100.0 * combo_pct(&hrc_push), 2),
            "callPct": num(100.0 * combo_pct(&hrc_call), 2),
            "exploitabilityInThisModelBb": num(hrc.sb_gain + hrc.bb_gain, 6),
            "pushDiffers": push_vs_hrc,
            "callDiffers": call_vs_hrc,
            "chart": chart_report,
        },
        "monteCarloSolver": {
            "deals": mc_deals,
            "seconds": num(mc_seconds, 1),
            "exploitabilityBb": num(mc_exploit, 6),
            "sbGainBb": num(mc.sb_gain, 6),
            "bbGainBb": num(mc.bb_gain, 6),
            "pushPct": num(100.0 * combo_pct(&mc_push), 2),
            "callPct": num(100.0 * combo_pct(&mc_call), 2),
            "pushOffBy5pct": listed(&mc_push, &exact.push, 0.05),
            "callOffBy5pct": listed(&mc_call, &exact.call, 0.05),
        },
        "monteCarloEvaluator": {
            "deals": e.deals(),
            "sbEvBb": num(s.ev[2], 6),
            "bbEvBb": num(s.ev[3], 6),
            "exactSbEvBb": num(exact.values.sb_ev, 6),
            "exactBbEvBb": num(exact.values.bb_ev, 6),
            "pushEvMeanAbsDiff": num(sb_abs / sb_w, 6),
            "pushEvMaxDiff": num(sb_max, 6),
            "pushEvMaxDiffHand": sb_at,
            "callEvMeanAbsDiff": num(bb_abs / bb_w, 6),
            "callEvMaxDiff": num(bb_max, 6),
            "callEvMaxDiffHand": bb_at,
            "gainSbPlugIn": num(gains.plug_in[2], 6),
            "gainBbPlugIn": num(gains.plug_in[3], 6),
        },
    }))
}

fn convergence(opts: &CheckOptions, pool: &rayon::ThreadPool) -> Result<Value, String> {
    let game = Game::new(GameConfig::plain(8.0))?;
    let deals: u64 = if opts.quick {
        200_000_000
    } else {
        4_000_000_000
    };
    let mut runs = Vec::new();
    let mut profiles = Vec::new();
    for seed in [1_u64, 2] {
        let so = SolveOptions {
            deals,
            seed,
            threads: opts.threads,
            target: None,
            check_every: deals / 8,
            check_deals: if opts.quick { 50_000_000 } else { 400_000_000 },
            ..SolveOptions::default()
        };
        let outcome = solve(&game, &so, pool);
        let e = evaluate(
            &game,
            &outcome.profile,
            &EvalOptions::new(
                if opts.quick {
                    100_000_000
                } else {
                    1_000_000_000
                },
                opts.threads,
                99,
            ),
            pool,
            true,
        );
        let g = e.gains();
        let history: Vec<Value> = outcome
            .history
            .iter()
            .map(|c| {
                json!({
                    "deals": c.deals, "seconds": num(c.seconds, 1),
                    "plugIn": num(c.gains.total_plug_in(), 6),
                    "crossFit": num(c.gains.total_cross_fit(), 6),
                })
            })
            .collect();
        runs.push(json!({
            "seed": seed,
            "deals": outcome.deals,
            "seconds": num(outcome.seconds, 1),
            "history": history,
            "final": {
                "deals": e.deals(),
                "plugIn": num(g.total_plug_in(), 6),
                "crossFit": num(g.total_cross_fit(), 6),
                "seats": (0..PLAYERS).map(|i| (SEATS[i].to_owned(), num(g.plug_in[i], 6))).collect::<serde_json::Map<_, _>>(),
            },
        }));
        profiles.push((outcome.profile, e));
    }
    let (a, b) = (&profiles[0].0, &profiles[1].0);
    let mut nodes = Vec::new();
    let mut total5 = 0;
    for &(id, n) in LAYOUT4.nodes {
        let mut diffs = Vec::new();
        for c in 0..CLASSES {
            if (a.freq[c][n] - b.freq[c][n]).abs() > 0.05 {
                diffs.push(json!({"hand": class_name(c), "seed1": num(a.freq[c][n], 3), "seed2": num(b.freq[c][n], 3)}));
            }
        }
        total5 += diffs.len();
        nodes.push(json!({
            "id": id,
            "reach": num(profiles[0].1.node_reach(n), 5),
            "jamPct": [num(100.0 * a.jam_pct(n), 2), num(100.0 * b.jam_pct(n), 2)],
            "differBy5pct": diffs,
        }));
    }
    Ok(json!({
        "pass": true,
        "summary": format!("two seeds of {:.1e} deals: final exploitability (plug-in) {} and {}; {total5} (node, class) cells differ by more than 5%",
            deals as f64,
            runs[0]["final"]["plugIn"], runs[1]["final"]["plugIn"]),
        "runs": runs,
        "nodes": nodes,
    }))
}
