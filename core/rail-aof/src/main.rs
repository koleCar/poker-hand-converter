//! `aof`: the All-in or Fold solver's command line (README.md).
//!
//! ```text
//! aof solve   --game game.json --out table.json [--deals N] [--threads T] [--seed S]
//!             [--target BB] [--id ID] [--label LABEL] [--eval-deals N] [--lock profile.json]
//! aof eval    --game game.json --profile profile.json --out table.json [--deals N]
//! aof br      --game game.json --profile profile.json --seat CO|BTN|SB|BB --out table.json
//! aof compare --game game.json --profile a.json --baseline b.json [--deals N] [--threshold 0.1]
//!             [--out report.json]
//! aof check   [--out-dir DIR] [--only accounting,equity,hu,convergence] [--quick]
//! aof bench
//! ```
//!
//! JSON in, JSON out: tables go to `--out`, a report of the run to stdout,
//! progress to stderr.

#![allow(
    clippy::float_arithmetic,
    clippy::cast_possible_truncation,
    clippy::cast_possible_wrap,
    clippy::cast_sign_loss,
    clippy::cast_precision_loss,
    clippy::too_many_lines
)]

use std::collections::BTreeMap;
use std::process::ExitCode;
use std::time::Instant;

use serde_json::{Value, json};

use rail_aof::cards::{CLASSES, class_name};
use rail_aof::config::GameConfig;
use rail_aof::evaluate::{EvalOptions, Evaluation, Gains, evaluate};
use rail_aof::game::Game;
use rail_aof::profile::{Profile, read_locks, read_profile};
use rail_aof::solver::{SolveOptions, pool, solve};
use rail_aof::table::{Meta, SolveInfo, num, table_json};
use rail_aof::tree::{Layout, NODE_ACTOR, PLAYERS, SEAT_NODES, SEATS};

struct Args {
    command: String,
    values: BTreeMap<String, String>,
    flags: Vec<String>,
}

impl Args {
    fn parse() -> Result<Self, String> {
        let mut it = std::env::args().skip(1);
        let command = it.next().ok_or_else(usage)?;
        let mut values = BTreeMap::new();
        let mut flags = Vec::new();
        let rest: Vec<String> = it.collect();
        let mut i = 0;
        while i < rest.len() {
            let a = &rest[i];
            let Some(key) = a.strip_prefix("--") else {
                return Err(format!("unexpected argument {a}\n{}", usage()));
            };
            if let Some((k, v)) = key.split_once('=') {
                values.insert(k.to_owned(), v.to_owned());
            } else if i + 1 < rest.len() && !rest[i + 1].starts_with("--") {
                values.insert(key.to_owned(), rest[i + 1].clone());
                i += 1;
            } else {
                flags.push(key.to_owned());
            }
            i += 1;
        }
        Ok(Self {
            command,
            values,
            flags,
        })
    }

    fn get(&self, key: &str) -> Option<&str> {
        self.values.get(key).map(String::as_str)
    }

    fn need(&self, key: &str) -> Result<&str, String> {
        self.get(key)
            .ok_or_else(|| format!("--{key} is required\n{}", usage()))
    }

    fn flag(&self, key: &str) -> bool {
        self.flags.iter().any(|f| f == key)
    }

    /// A count: `4000000000`, `4e9`, `4_000_000_000`.
    fn count(&self, key: &str, default: u64) -> Result<u64, String> {
        match self.get(key) {
            None => Ok(default),
            Some(v) => {
                let clean = v.replace('_', "");
                let x: f64 = clean
                    .parse()
                    .map_err(|_| format!("--{key}: not a number: {v}"))?;
                if x.is_nan() || x < 1.0 || x > 1e15 || x.fract() != 0.0 {
                    return Err(format!("--{key}: {v}"));
                }
                Ok(x as u64)
            }
        }
    }

    fn float(&self, key: &str) -> Result<Option<f64>, String> {
        self.get(key)
            .map(|v| {
                v.parse::<f64>()
                    .map_err(|_| format!("--{key}: not a number: {v}"))
            })
            .transpose()
    }
}

fn usage() -> String {
    "usage: aof solve|eval|br|compare|check|bench [options] (see core/rail-aof/README.md)"
        .to_owned()
}

fn read(path: &str) -> Result<String, String> {
    std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))
}

fn write(path: &str, text: &str) -> Result<(), String> {
    if let Some(dir) = std::path::Path::new(path).parent()
        && !dir.as_os_str().is_empty()
    {
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    }
    std::fs::write(path, text).map_err(|e| format!("{path}: {e}"))
}

fn load_game(args: &Args) -> Result<Game, String> {
    let path = args.need("game")?;
    Game::new(GameConfig::from_json(&read(path)?)?)
}

fn threads(args: &Args) -> Result<usize, String> {
    let default = std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .min(8);
    Ok(args.count("threads", default as u64)? as usize)
}

/// `{"CO": .., ...}` over the table size's seats.
fn seats_json(x: [f64; PLAYERS], digits: i32, layout: &Layout) -> Value {
    let mut m = serde_json::Map::new();
    for &i in layout.seats {
        m.insert(SEATS[i].to_owned(), num(x[i], digits));
    }
    Value::Object(m)
}

/// `CO 0.00012, BTN 0.00034, ...` over the table size's seats.
fn seats_text(x: [f64; PLAYERS], layout: &Layout) -> String {
    layout
        .seats
        .iter()
        .map(|&i| format!("{} {:.5}", SEATS[i], x[i]))
        .collect::<Vec<_>>()
        .join(", ")
}

fn gains_json(g: &Gains, layout: &Layout) -> Value {
    json!({
        "plugIn": seats_json(g.plug_in, 6, layout),
        "crossFit": seats_json(g.cross_fit, 6, layout),
        "totalPlugIn": num(g.total_plug_in(), 6),
        "totalCrossFit": num(g.total_cross_fit(), 6),
    })
}

/// A node id for a report key (the first-in node's id is empty).
fn node_key(id: &str) -> String {
    if id.is_empty() {
        "(first in)".to_owned()
    } else {
        id.to_owned()
    }
}

/// Combo-weighted `J` % per node of the table size.
fn jam_pcts(p: &Profile, layout: &Layout) -> Value {
    let mut m = serde_json::Map::new();
    for &(id, n) in layout.nodes {
        m.insert(node_key(id), num(100.0 * p.jam_pct(n), 2));
    }
    Value::Object(m)
}

fn eval_report(e: &Evaluation, game: &Game) -> Value {
    let s = e.summary(game);
    let l = &game.layout;
    let bonuses: Vec<Value> = s
        .bonuses
        .iter()
        .map(|(id, v)| {
            let mut seats = serde_json::Map::new();
            for &i in l.seats {
                seats.insert(
                    SEATS[i].to_owned(),
                    json!({"prob": num(v[i].0, 7), "evBb": num(v[i].1, 6)}),
                );
            }
            json!({"id": id, "seats": seats})
        })
        .collect();
    json!({
        "deals": e.deals(),
        "evBb": seats_json(s.ev, 5, l),
        "chipEvBb": seats_json(s.chip_ev, 5, l),
        "rakeBb": num(s.rake, 5),
        "allInPct": seats_json(s.all_in, 4, l),
        "allInShowdownPct": seats_json(s.all_in_showdown, 4, l),
        "bonuses": bonuses,
        "gains": gains_json(&e.gains(), l),
        "jamPct": jam_pcts(&e.profile, l),
        "trembled": e.tremble.is_some(),
    })
}

/// The id and label of a profile document.
fn doc_names(text: &str) -> (String, String) {
    let src: Value = serde_json::from_str(text).unwrap_or(Value::Null);
    let id = src
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("profile")
        .to_owned();
    let label = src
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or(&id)
        .to_owned();
    (id, label)
}

fn cmd_solve(args: &Args) -> Result<Value, String> {
    let game = load_game(args)?;
    let layout = game.layout;
    let out = args.need("out")?.to_owned();
    let threads = threads(args)?;
    let defaults = SolveOptions::default();
    let mut opts = SolveOptions {
        deals: args.count("deals", defaults.deals)?,
        batch: args.count("batch", defaults.batch)?,
        chunk: args.count("chunk", defaults.chunk)?,
        threads,
        seed: args.count("seed", defaults.seed)?,
        target: args.float("target")?.or(defaults.target),
        check_every: args.count("check-every", defaults.check_every)?,
        check_deals: args.count("check-deals", defaults.check_deals)?,
        max_seconds: args.float("max-seconds")?,
        alpha: args.float("alpha")?.unwrap_or(defaults.alpha),
        beta: args.float("beta")?.unwrap_or(defaults.beta),
        gamma: args.float("gamma")?.unwrap_or(defaults.gamma),
        locks: None,
        log: !args.flag("quiet"),
    };
    if args.flag("no-target") {
        opts.target = None;
    }
    if let Some(path) = args.get("lock") {
        opts.locks = Some(read_locks(&read(path)?, &layout)?);
    }
    let eval_deals = args.count("eval-deals", 2_000_000_000)?;
    let pool = pool(threads)?;
    let outcome = solve(&game, &opts, &pool);
    let t = Instant::now();
    let eval_opts = EvalOptions::new(eval_deals, threads, opts.seed ^ 0x5eed_e7a1_0000_0001);
    let e = evaluate(&game, &outcome.profile, &eval_opts, &pool, true);
    let eval_seconds = t.elapsed().as_secs_f64();
    let gains = e.gains();
    let id = args
        .get("id")
        .map_or_else(|| format!("rail-aof-{}max", layout.players), str::to_owned);
    let label = args.get("label").unwrap_or("Rail AoF solve").to_owned();
    let notes = format!(
        "Rail AoF solver (core/rail-aof): chance-sampled DCFR (alpha {}, beta {}, gamma {}), {} iterations of {} deals, seed {}; stopped by {}. \
EVs and summary from {} fresh deals of the average strategy. Exploitability = sum over seats of the best-response gain, bb/hand: \
plug-in {:.5} ({}), cross-fit {:.5}; the truth lies between the two. Rakeback attribution: {:?}.",
        opts.alpha,
        opts.beta,
        opts.gamma,
        outcome.iterations,
        opts.batch,
        opts.seed,
        outcome.stopped_by,
        e.deals(),
        gains.total_plug_in(),
        seats_text(gains.plug_in, &layout),
        gains.total_cross_fit(),
        game.attribution
    );
    let meta = Meta {
        id,
        label,
        source: "solve".into(),
        notes: Some(notes),
    };
    let info = SolveInfo {
        iterations: outcome.iterations,
        deals: outcome.deals,
        exploitability: gains.total_plug_in(),
        seconds: outcome.seconds,
    };
    write(
        &out,
        &table_json(&meta, &game, Some(info), &e, &outcome.profile),
    )?;
    let history: Vec<Value> = outcome
        .history
        .iter()
        .map(|c| {
            json!({
                "iteration": c.iteration,
                "deals": c.deals,
                "seconds": num(c.seconds, 1),
                "plugIn": num(c.gains.total_plug_in(), 6),
                "crossFit": num(c.gains.total_cross_fit(), 6),
                "seats": seats_json(c.gains.plug_in, 6, &layout),
            })
        })
        .collect();
    Ok(json!({
        "command": "solve",
        "out": out,
        "threads": threads,
        "iterations": outcome.iterations,
        "deals": outcome.deals,
        "seconds": num(outcome.seconds, 1),
        "dealsPerSecond": num(outcome.deals as f64 / outcome.seconds, 0),
        "stoppedBy": outcome.stopped_by,
        "evalSeconds": num(eval_seconds, 1),
        "history": history,
        "final": eval_report(&e, &game),
    }))
}

fn cmd_eval(args: &Args) -> Result<Value, String> {
    let game = load_game(args)?;
    let layout = game.layout;
    let profile_path = args.need("profile")?;
    let profile_text = read(profile_path)?;
    let profile = read_profile(&profile_text, &layout)?;
    let out = args.need("out")?.to_owned();
    let threads = threads(args)?;
    let deals = args.count("deals", 1_000_000_000)?;
    let seed = args.count("seed", 1)?;
    let pool = pool(threads)?;
    let t = Instant::now();
    let e = evaluate(
        &game,
        &profile,
        &EvalOptions::new(deals, threads, seed),
        &pool,
        true,
    );
    let seconds = t.elapsed().as_secs_f64();
    let gains = e.gains();
    let (src_id, src_label) = doc_names(&profile_text);
    let id = args
        .get("id")
        .map_or_else(|| format!("{src_id}-eval"), str::to_owned);
    let label = args
        .get("label")
        .map_or_else(|| format!("{src_label} (eval)"), str::to_owned);
    let notes = format!(
        "Evaluation of {src_id} (frequencies as given) under this game by the Rail AoF evaluator over {} deals. \
Best-response gain per seat, bb/hand: {} (plug-in, total {:.5}; cross-fit total {:.5}). Rakeback attribution: {:?}.",
        e.deals(),
        seats_text(gains.plug_in, &layout),
        gains.total_plug_in(),
        gains.total_cross_fit(),
        game.attribution
    );
    let meta = Meta {
        id,
        label,
        source: "eval".into(),
        notes: Some(notes),
    };
    let info = SolveInfo {
        iterations: 0,
        deals: e.deals(),
        exploitability: gains.total_plug_in(),
        seconds,
    };
    write(&out, &table_json(&meta, &game, Some(info), &e, &profile))?;
    Ok(json!({
        "command": "eval",
        "out": out,
        "profile": profile_path,
        "seconds": num(seconds, 1),
        "result": eval_report(&e, &game),
    }))
}

fn cmd_br(args: &Args) -> Result<Value, String> {
    let game = load_game(args)?;
    let layout = game.layout;
    let profile_path = args.need("profile")?;
    let profile_text = read(profile_path)?;
    let profile = read_profile(&profile_text, &layout)?;
    let seat_name = args.need("seat")?;
    let seat = layout.seat(seat_name).ok_or_else(|| {
        let names: Vec<&str> = layout.seats.iter().map(|&s| SEATS[s]).collect();
        format!("--seat: {seat_name} ({})", names.join(", "))
    })?;
    let out = args.need("out")?.to_owned();
    let threads = threads(args)?;
    let deals = args.count("deals", 1_000_000_000)?;
    let seed = args.count("seed", 1)?;
    let pool = pool(threads)?;
    let base = evaluate(
        &game,
        &profile,
        &EvalOptions::new(deals, threads, seed),
        &pool,
        true,
    );
    let br = base.best_response(seat);
    let e = evaluate(
        &game,
        &br,
        &EvalOptions::new(deals, threads, seed ^ 0xb7),
        &pool,
        true,
    );
    let gain_plug = base.gains().plug_in[seat];
    let s0 = base.summary(&game);
    let s1 = e.summary(&game);
    let realised = s1.ev[seat] - s0.ev[seat];
    let (src_id, _) = doc_names(&profile_text);
    let seat_tag = SEATS[seat].to_lowercase();
    let id = args
        .get("id")
        .map_or_else(|| format!("{src_id}-br-{seat_tag}"), str::to_owned);
    let label = args.get("label").map_or_else(
        || format!("{} exploit vs {src_id}", SEATS[seat]),
        str::to_owned,
    );
    let notes = format!(
        "{} best response (exploit) to {src_id}: the other seats keep its frequencies. Gain {:.5} bb/hand \
(estimated on the deals that chose it; replayed on fresh deals {:.5}). EVs over {} deals.",
        SEATS[seat],
        gain_plug,
        realised,
        e.deals()
    );
    let meta = Meta {
        id,
        label,
        source: "eval".into(),
        notes: Some(notes),
    };
    write(&out, &table_json(&meta, &game, None, &e, &br))?;
    Ok(json!({
        "command": "br",
        "out": out,
        "seat": SEATS[seat],
        "gainBb": num(gain_plug, 6),
        "replayedGainBb": num(realised, 6),
        "profileEvBb": seats_json(s0.ev, 5, &layout),
        "exploitEvBb": seats_json(s1.ev, 5, &layout),
        "jamPct": jam_pcts(&br, &layout),
    }))
}

/// `aof compare`: a profile against a baseline under one game. Every
/// evaluation runs on the same deals (the same seed), so differences carry
/// little noise.
fn cmd_compare(args: &Args) -> Result<Value, String> {
    let game = load_game(args)?;
    let layout = game.layout;
    let a_text = read(args.need("profile")?)?;
    let b_text = read(args.need("baseline")?)?;
    let a = read_profile(&a_text, &layout)?;
    let b = read_profile(&b_text, &layout)?;
    let (a_id, _) = doc_names(&a_text);
    let (b_id, _) = doc_names(&b_text);
    let threads = threads(args)?;
    let deals = args.count("deals", 1_000_000_000)?;
    let seed = args.count("seed", 1)?;
    let threshold = args.float("threshold")?.unwrap_or(0.10);
    let pool = pool(threads)?;
    let opts = EvalOptions::new(deals, threads, seed);
    let t = Instant::now();
    let eb = evaluate(&game, &b, &opts, &pool, true);
    let ea = evaluate(&game, &a, &opts, &pool, true);
    let (sb, sa) = (eb.summary(&game), ea.summary(&game));
    let (gb, ga) = (eb.gains(), ea.gains());
    let mut swaps = serde_json::Map::new();
    for &seat in layout.seats {
        let mut mixed = b.clone();
        for &n in SEAT_NODES[seat] {
            for c in 0..CLASSES {
                mixed.freq[c][n] = a.freq[c][n];
            }
        }
        let e = evaluate(&game, &mixed, &opts, &pool, false);
        let s = e.summary(&game);
        swaps.insert(
            SEATS[seat].to_owned(),
            json!({
                "evBb": num(s.ev[seat], 6),
                "baselineEvBb": num(sb.ev[seat], 6),
                "gainBb": num(s.ev[seat] - sb.ev[seat], 6),
                "bestResponseGainBb": num(gb.plug_in[seat], 6),
            }),
        );
    }
    let mut nodes = Vec::new();
    for &(id, n) in layout.nodes {
        let mut changed = Vec::new();
        for c in 0..CLASSES {
            let (pa, pb) = (a.freq[c][n], b.freq[c][n]);
            if (pa - pb).abs() > threshold {
                let (ja, fa, ba) = ea.node_ev(n, c);
                let (jb, fb, _) = eb.node_ev(n, c);
                changed.push(json!({
                    "hand": class_name(c),
                    "freq": num(pa, 3),
                    "baselineFreq": num(pb, 3),
                    "jMinusF": num(ja - fa, 4),
                    "baselineJMinusF": num(jb - fb, 4),
                    "bonusJ": num(ba, 4),
                }));
            }
        }
        nodes.push(json!({
            "id": id,
            "actor": SEATS[NODE_ACTOR[n]],
            "reach": num(ea.node_reach(n), 5),
            "baselineReach": num(eb.node_reach(n), 5),
            "jamPct": num(100.0 * a.jam_pct(n), 2),
            "baselineJamPct": num(100.0 * b.jam_pct(n), 2),
            "changed": changed,
        }));
    }
    let report = json!({
        "command": "compare",
        "game": args.need("game")?,
        "profile": a_id,
        "baseline": b_id,
        "deals": deals,
        "threshold": threshold,
        "seconds": num(t.elapsed().as_secs_f64(), 1),
        "note": "seatSwap: the seat plays the profile, every other seat the baseline; gainBb is that seat's evBb minus its evBb when every seat plays the baseline (same deals). bestResponseGainBb: the most any strategy of that seat gains against the baseline. jMinusF: ev.J - ev.F of the hand under the profile (bonusJ: the bonus part of its ev.J); baselineJMinusF under the baseline.",
        "evBb": seats_json(sa.ev, 6, &layout),
        "baselineEvBb": seats_json(sb.ev, 6, &layout),
        "gains": gains_json(&ga, &layout),
        "baselineGains": gains_json(&gb, &layout),
        "seatSwap": swaps,
        "nodes": nodes,
    });
    if let Some(path) = args.get("out") {
        write(
            path,
            &serde_json::to_string_pretty(&report).unwrap_or_default(),
        )?;
    }
    Ok(report)
}

fn cmd_check(args: &Args) -> Result<Value, String> {
    let only: Vec<String> = args
        .get("only")
        .map(|s| {
            s.split(',')
                .map(|x| x.trim().to_owned())
                .filter(|x| !x.is_empty())
                .collect()
        })
        .unwrap_or_default();
    let opts = rail_aof::check::CheckOptions {
        out_dir: args
            .get("out-dir")
            .unwrap_or("core/rail-aof/out/check")
            .into(),
        only,
        quick: args.flag("quick"),
        threads: threads(args)?,
    };
    rail_aof::check::run(&opts)
}

fn cmd_bench(args: &Args) -> Result<Value, String> {
    let threads = threads(args)?;
    Ok(rail_aof::solver::bench(threads))
}

fn run() -> Result<Value, String> {
    let args = Args::parse()?;
    match args.command.as_str() {
        "solve" => cmd_solve(&args),
        "eval" => cmd_eval(&args),
        "br" => cmd_br(&args),
        "compare" => cmd_compare(&args),
        "check" => cmd_check(&args),
        "bench" => cmd_bench(&args),
        "help" | "--help" | "-h" => Ok(json!({ "usage": usage() })),
        other => Err(format!("unknown command {other}\n{}", usage())),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(report) => {
            println!(
                "{}",
                serde_json::to_string_pretty(&report).unwrap_or_default()
            );
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("aof: {e}");
            ExitCode::FAILURE
        }
    }
}
