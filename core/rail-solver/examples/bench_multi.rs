//! Wall time to a target NashConv on real three-way spots (docs/MULTIWAY.md
//! §4, M2).
//!
//! ```text
//! cargo run --release -p rail-solver --example bench_multi -- \
//!     core/rail-solver/tests/fixtures/multiway-utg-btn-bb-srp.json \
//!     [--board Ks5h3s] [--preset fast|standard] [--storage f32|i16] \
//!     [--threads 9] [--target 1] [--max 1000] [--check-every 20] \
//!     [--limit-s 1200] [--count-only] [--gamma 3] \
//!     [--chunk out.bin [--streets 2]]
//! ```
//!
//! The spot files are what `npm run solver:fixtures` writes from the 6-max
//! 100bb chart set (`tests/scripts/rail-solver/multiway.test.ts`): each seat's
//! preflop range, the pot and the stack. Presets (§4): **fast** bets 33% on
//! the flop and 75% on the turn and river, **standard** 33% and 75% on the
//! flop; all-in on every street (at most 3 pots), no raises, all-in threshold
//! 0.1, minimum bet 1, the chart set's rake. DCFR is `MULTI_DCFR` (γ 3)
//! unless `--gamma` says otherwise. `--chunk` writes the solve's chunk
//! (`multi::chunk`, M3) with `--streets` streets (default 2: flop and turn)
//! and prints its size and what encoding it took.

#![allow(
    clippy::float_arithmetic,
    clippy::cast_precision_loss,
    clippy::unwrap_used,
    clippy::print_stdout
)]

use std::sync::atomic::AtomicBool;
use std::time::Instant;

use rail_solver::betting::BetMenu;
use rail_solver::cards::{CardInput, RangeInput, split_cards};
use rail_solver::cfr::{ChanceSampling, DcfrParams};
use rail_solver::multi::{
    MULTI_DCFR, MultiChunkInput, MultiConfig, MultiRunOptions, MultiSolver, MultiSpotInput,
    Storage, encode_multi_chunk, memory_estimate,
};
use rail_solver::tree::Rake;

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter()
        .position(|a| a == name)
        .and_then(|k| args.get(k + 1).cloned())
}

fn menu(bet: &[f64]) -> BetMenu {
    BetMenu {
        bet: bet.to_vec(),
        raise: Vec::new(),
        all_in: true,
        all_in_max_pot: Some(3.0),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let path = args.get(1).expect("spot file");
    let fx: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let board = arg(&args, "--board").unwrap_or_else(|| "Ks5h3s".into());
    let preset = arg(&args, "--preset").unwrap_or_else(|| "fast".into());
    let storage = match arg(&args, "--storage").as_deref() {
        Some("i16") => Storage::I16,
        Some("f64") => Storage::F64,
        _ => Storage::F32,
    };
    let threads: usize = arg(&args, "--threads").map_or(9, |s| s.parse().unwrap());
    let target: f64 = arg(&args, "--target").map_or(1.0, |s| s.parse().unwrap());
    let max: u32 = arg(&args, "--max").map_or(1000, |s| s.parse().unwrap());
    let every: u32 = arg(&args, "--check-every").map_or(20, |s| s.parse().unwrap());
    let limit_s: f64 = arg(&args, "--limit-s").map_or(1200.0, |s| s.parse().unwrap());
    let gamma: f64 = arg(&args, "--gamma").map_or(MULTI_DCFR.gamma, |s| s.parse().unwrap());
    // `--sample 4` or `--sample 4,200`: river strata, sampled up to an iteration.
    let sampling = arg(&args, "--sample").map(|s| {
        let mut it = s.split(',').map(|x| x.parse::<u32>().unwrap());
        ChanceSampling {
            groups: it.next().unwrap(),
            seed: Some(7),
            until: it.next(),
        }
    });
    let flop: Vec<f64> = match preset.as_str() {
        "standard" => vec![0.33, 0.75],
        _ => vec![0.33],
    };
    let ranges: Vec<RangeInput> = fx["ranges"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            RangeInput::Weights(
                r.as_array()
                    .unwrap()
                    .iter()
                    .map(|x| x.as_f64().unwrap())
                    .collect(),
            )
        })
        .collect();
    let seats = ranges.len();
    let board_cards = split_cards(&board).into_iter().collect::<Vec<CardInput>>();
    let streets = 6 - board_cards.len();
    // `--bets 0.33,0.75,1.25:0.33,0.75` and `--raises 0.75:`: a street each
    // from the board's (a turn board: the turn's and the river's), a raise
    // cap of 1 where a street has raise sizes (M7's live turns).
    let parse_street = |text: &str| -> Vec<f64> {
        text.split(',')
            .filter(|x| !x.is_empty())
            .map(|x| x.parse().unwrap())
            .collect()
    };
    let (menus, raise_caps) = if let Some(bets) = arg(&args, "--bets") {
        let bets: Vec<Vec<f64>> = bets.split(':').map(parse_street).collect();
        let raises: Vec<Vec<f64>> = arg(&args, "--raises").map_or_else(
            || vec![Vec::new(); streets],
            |r| r.split(':').map(parse_street).collect(),
        );
        assert_eq!(bets.len(), streets, "--bets: a list per street");
        let menus = (0..streets)
            .map(|k| {
                let mut m = menu(&bets[k]);
                m.raise = raises.get(k).cloned().unwrap_or_default();
                vec![m; seats]
            })
            .collect::<Vec<_>>();
        let caps = (0..streets)
            .map(|k| u32::from(raises.get(k).is_some_and(|r| !r.is_empty())))
            .collect::<Vec<_>>();
        (menus, caps)
    } else {
        (
            vec![
                vec![menu(&flop); seats],
                vec![menu(&[0.75]); seats],
                vec![menu(&[0.75]); seats],
            ][3 - streets..]
                .to_vec(),
            vec![0; streets],
        )
    };
    let input = MultiSpotInput {
        board: board_cards,
        ranges,
        pot: fx["pot"].as_f64().unwrap(),
        stack: fx["stack"].as_f64().unwrap(),
        menus,
        raise_caps: Some(raise_caps),
        all_in_threshold: Some(0.1),
        min_bet: Some(1.0),
        rake: Some(Rake {
            percent: fx["rake"]["percent"].as_f64().unwrap_or(0.05),
            cap: fx["rake"]["cap"].as_f64().unwrap_or(3.0),
        }),
        folded: Vec::new(),
    };
    let started = Instant::now();
    let (counts, hands) = input.counts().unwrap();
    let count_s = started.elapsed().as_secs_f64();
    let estimate = memory_estimate(&counts, &hands, storage, threads);
    println!(
        "spot {} {board} {preset} {storage:?} {threads} threads, sampling {sampling:?}: pot {} stack {} hands {hands:?}",
        fx["name"].as_str().unwrap_or("?"),
        input.pot,
        input.stack
    );
    println!(
        "tree: {} nodes ({} action, {} chance, {} terminal), {} entries, {} boards; counted in {count_s:.2}s; estimate {:.2} GB",
        counts.nodes,
        counts.actions,
        counts.chance,
        counts.terminals,
        counts.entries,
        counts.boards,
        estimate as f64 / 1e9
    );
    if args.iter().any(|a| a == "--count-only") {
        return;
    }
    let started = Instant::now();
    let game = input.build().unwrap();
    let built_s = started.elapsed().as_secs_f64();
    let mut solver = MultiSolver::new(
        game,
        DcfrParams {
            alpha: 1.5,
            beta: 0.0,
            gamma,
        },
        MultiConfig {
            storage,
            threads,
            sampling,
        },
    );
    let ready_s = started.elapsed().as_secs_f64();
    println!(
        "built in {built_s:.1}s, solver ready in {ready_s:.1}s, holds {:.2} GB",
        solver.bytes() as f64 / 1e9
    );
    let options = MultiRunOptions {
        target_percent: target,
        max_iterations: max,
        check_every: every,
        check_from: Some(every),
        plateau_window: 60,
        plateau_gain: 0.05,
    };
    let cancel = AtomicBool::new(false);
    let run_started = Instant::now();
    let mut crossed: Vec<(f64, u32, f64)> = Vec::new();
    let mut last_report: Option<f64> = None;
    let result = solver.run(
        &options,
        |e| {
            if e.elapsed_s > limit_s {
                cancel.store(true, std::sync::atomic::Ordering::Relaxed);
            }
            if let Some(pct) = e.percent_pot
                && last_report != Some(pct)
            {
                last_report = Some(pct);
                println!(
                    "  it {:5}  {:8.3}% pot  {:7.1}s  eta {}",
                    e.iteration,
                    pct,
                    e.elapsed_s,
                    e.eta_s.map_or("-".into(), |s| format!("{s:.0}s"))
                );
                for mark in [2.5, 1.0] {
                    if pct <= mark && !crossed.iter().any(|c| c.0 == mark) {
                        crossed.push((mark, e.iteration, e.elapsed_s));
                    }
                }
            }
        },
        &cancel,
    );
    let total_s = run_started.elapsed().as_secs_f64();
    let per_iter = total_s / f64::from(result.iterations.max(1));
    println!(
        "stopped by {:?} at {} iterations, {:.3}% pot, {total_s:.1}s ({per_iter:.2}s an iteration with checks)",
        result.stopped_by,
        result.iterations,
        result
            .nash_conv
            .as_ref()
            .map_or(f64::NAN, |n| n.percent_pot)
    );
    for (mark, it, s) in &crossed {
        println!("  reached {mark}% at iteration {it}, {s:.1}s");
    }
    for mark in [2.5, 1.0] {
        if !crossed.iter().any(|c| c.0 == mark)
            && let Some(t) = rail_solver::multi::iterations_to(&result.history, mark)
        {
            println!(
                "  {mark}%: extrapolated iteration {t:.0}, ~{:.0}s",
                t * per_iter
            );
        }
    }
    let history: Vec<String> = result
        .history
        .iter()
        .map(|(t, p)| format!("{t}:{p:.3}"))
        .collect();
    println!("history {}", history.join(" "));
    if let Some(out) = arg(&args, "--chunk") {
        // `--streets 1,2`: a chunk each (`out.1.bin`, `out.2.bin` when more than one).
        let list: Vec<usize> = arg(&args, "--streets").map_or(vec![2], |s| {
            s.split(',').map(|x| x.parse().unwrap()).collect()
        });
        let seats: Vec<String> = fx["players"].as_array().map_or_else(
            || (0..seats).map(|p| format!("P{p}")).collect(),
            |a| {
                a.iter()
                    .map(|x| x.as_str().unwrap_or("?").to_owned())
                    .collect()
            },
        );
        for &streets in &list {
            let out = if list.len() > 1 {
                out.replace(".bin", &format!(".{streets}.bin"))
            } else {
                out.clone()
            };
            let started = Instant::now();
            let bytes = encode_multi_chunk(
                &mut solver,
                &MultiChunkInput {
                    spot: &input,
                    seats: &seats,
                    run: Some(&result),
                    streets,
                    dcfr: DcfrParams {
                        alpha: 1.5,
                        beta: 0.0,
                        gamma,
                    },
                    source: None,
                },
            )
            .unwrap();
            let header = u32::from_le_bytes(bytes[8..12].try_into().unwrap());
            println!(
                "chunk {out}: {streets} streets, {:.2} MB ({:.2} MB header JSON), encoded in {:.1}s",
                bytes.len() as f64 / 1e6,
                f64::from(header) / 1e6,
                started.elapsed().as_secs_f64()
            );
            std::fs::write(&out, &bytes).unwrap();
        }
    }
}
