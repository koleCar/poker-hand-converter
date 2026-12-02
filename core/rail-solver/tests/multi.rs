//! The multiway engine against games with known answers, and the fast engine
//! (M2) against the brute-force reference (docs/MULTIWAY.md §3.5).

#![allow(
    clippy::unwrap_used,
    clippy::float_arithmetic,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation
)]

use std::sync::atomic::AtomicBool;

use rail_solver::betting::BetMenu;
use rail_solver::cards::{NUM_COMBOS, card_index, combo_index};
use rail_solver::cfr::{ChanceSampling, DEFAULT_DCFR};
use rail_solver::multi::toy::{kuhn, leduc};
use rail_solver::multi::{
    HoldemSpot, MultiConfig, MultiGame, MultiRunOptions, MultiSolver, MultiSpotInput,
    MultiStoppedBy, Node, RefSolver, Storage, brute_terminal, build_holdem, choose_storage,
    count_holdem, fast_terminal, iterations_to, plateaued,
};
use rail_solver::tree::Rake;

fn solver(game: &MultiGame, storage: Storage, threads: usize) -> MultiSolver {
    MultiSolver::new(
        game.clone(),
        DEFAULT_DCFR,
        MultiConfig {
            storage,
            threads,
            sampling: None,
        },
    )
}

/// The node reached from the root by these action labels.
fn walk(game: &MultiGame, path: &[&str]) -> usize {
    let mut at = game.root;
    for step in path {
        let Node::Action {
            children, labels, ..
        } = &game.nodes[at]
        else {
            panic!("{step}: not an action node");
        };
        let i = labels.iter().position(|l| l == step).unwrap();
        at = children[i];
    }
    at
}

#[test]
fn heads_up_kuhn_has_its_known_value() {
    // Player 1's value in two-player Kuhn poker is -1/18.
    let game = kuhn(2).unwrap();
    let mut s = solver(&game, Storage::F64, 1);
    s.iterate(2000);
    let nc = s.nash_conv();
    assert!(nc.total < 1e-3, "NashConv {}", nc.total);
    assert!((nc.values[0] + 1.0 / 18.0).abs() < 2e-3, "{:?}", nc.values);
    assert!((nc.values[0] + nc.values[1]).abs() < 1e-9, "zero-sum");
}

#[test]
fn heads_up_leduc_has_its_known_value() {
    // Player 1's value in two-player Leduc hold'em is about -0.0856.
    let game = leduc(2).unwrap();
    let mut s = solver(&game, Storage::F64, 1);
    s.iterate(1000);
    let nc = s.nash_conv();
    assert!(nc.total < 5e-3, "NashConv {}", nc.total);
    assert!((nc.values[0] + 0.0856).abs() < 5e-3, "{:?}", nc.values);
}

#[test]
fn three_player_kuhn_converges() {
    let game = kuhn(3).unwrap();
    let mut s = solver(&game, Storage::F64, 1);
    s.iterate(100);
    let early = s.nash_conv().total;
    s.iterate(2900);
    let nc = s.nash_conv();
    eprintln!("kuhn3 nashconv after 100: {early}, after 3000: {:?}", nc);
    assert!(nc.total < 2e-3, "NashConv {}", nc.total);
    assert!(nc.total < early);
    assert!(nc.values.iter().sum::<f64>().abs() < 1e-9, "zero-sum");
    // In every equilibrium the second player's value is -1/48.
    assert!((nc.values[1] + 1.0 / 48.0).abs() < 1e-4, "{:?}", nc.values);
    // A known feature of every equilibrium of three-player Kuhn (Szafron et
    // al., 2013): the first player never bets the lowest card (J).
    let root = s.average(game.root);
    let bet_j = root[game.hands[0].len()];
    assert!(bet_j < 0.02, "first player bets J {bet_j}");
}

#[test]
fn three_player_leduc_converges() {
    let game = leduc(3).unwrap();
    let mut s = solver(&game, Storage::F64, 1);
    s.iterate(20);
    let early = s.nash_conv();
    s.iterate(380);
    let nc = s.nash_conv();
    eprintln!(
        "leduc3: {:?} nodes, early {:.5}, after 400 {:.5} ({:.3}% pot) values {:?}",
        game.counts(),
        early.total,
        nc.total,
        nc.percent_pot,
        nc.values
    );
    assert!(
        nc.total < early.total / 4.0,
        "{} vs {}",
        nc.total,
        early.total
    );
    assert!(nc.percent_pot < 1.0, "{}% of the pot", nc.percent_pot);
    assert!(nc.values.iter().sum::<f64>().abs() < 1e-9, "zero-sum");
}

#[test]
fn a_fold_leaves_the_other_two_playing() {
    let game = kuhn(3).unwrap();
    // First bets, second folds: the third still decides.
    let at = walk(&game, &["B", "F"]);
    let Node::Action { player, labels, .. } = &game.nodes[at] else {
        panic!("not a decision");
    };
    assert_eq!(*player, 2);
    assert_eq!(labels, &["F", "C"]);
    // The third calls: a showdown between the first and the third only.
    let Node::Terminal { live, contrib, .. } = &game.nodes[walk(&game, &["B", "F", "C"])] else {
        panic!("not a terminal");
    };
    assert_eq!(*live, 0b101);
    assert_eq!(contrib[..3], [2.0, 1.0, 2.0]);
}

#[test]
fn chance_deals_each_compatible_card_equally() {
    // Three-player Leduc: 8 cards, three held, none on the board yet.
    let game = leduc(3).unwrap();
    for node in &game.nodes {
        if let Node::Chance {
            children, weight, ..
        } = node
        {
            assert_eq!(children.len(), 8);
            assert!((weight * 5.0 - 1.0).abs() < 1e-12);
        }
    }
}

fn range(codes: &[&str]) -> Vec<f64> {
    let mut w = vec![0.0; NUM_COMBOS];
    for c in codes {
        let a = card_index(&c[..2]).unwrap();
        let b = card_index(&c[2..]).unwrap();
        w[combo_index(a, b)] = 1.0;
    }
    w
}

fn river_spot() -> HoldemSpot {
    let board = ["Qs", "7h", "2d", "9c", "4s"]
        .iter()
        .map(|c| card_index(c).unwrap())
        .collect();
    let menu = BetMenu {
        bet: vec![0.75],
        raise: vec![],
        all_in: true,
        all_in_max_pot: None,
    };
    HoldemSpot {
        board,
        ranges: vec![
            // BB, UTG, BTN
            range(&["QhJh", "7c7d", "AhKh", "6h5h", "9h8h", "Ac3c"]),
            range(&["AdQd", "KcKd", "JcTc", "AcKs", "8d8c", "5c5d"]),
            range(&["QcJc", "TdTh", "AsJs", "9d9h", "KsQh", "6c6d"]),
        ],
        pot: 8.0,
        stack: 30.0,
        menus: vec![vec![menu.clone(), menu.clone(), menu]],
        raise_caps: vec![0],
        all_in_threshold: 0.1,
        min_bet: 1.0,
        rake: None,
        folded: 0,
    }
}

#[test]
fn a_three_way_river_converges_and_keeps_the_pot() {
    let game = build_holdem(&river_spot()).unwrap();
    // BB checks, UTG bets 6 (75% of 8): BTN may fold, call or shove.
    let at = walk(&game, &["X", "B6"]);
    let Node::Action { player, labels, .. } = &game.nodes[at] else {
        panic!("not a decision");
    };
    assert_eq!(
        (*player, labels.clone()),
        (2, vec!["F".to_owned(), "C".to_owned()])
    );
    let mut s = solver(&game, Storage::F64, 1);
    s.iterate(10);
    let early = s.nash_conv();
    s.iterate(290);
    let nc = s.nash_conv();
    eprintln!(
        "river3: {:?} nodes, early {:.3}% after 300 {:.3}% values {:?}",
        game.counts(),
        early.percent_pot,
        nc.percent_pot,
        nc.values
    );
    // No rake: the three values add up to the dead money.
    assert!((nc.values.iter().sum::<f64>() - 8.0).abs() < 1e-9);
    assert!(nc.percent_pot < 1.0, "{}% of the pot", nc.percent_pot);
    assert!(nc.percent_pot < early.percent_pot);
}

#[test]
fn a_bet_menu_merges_and_shoves_as_the_heads_up_builder() {
    // 75% of 8 is 6; with 7 behind, 6 leaves 1 < 10% of the called pot: all-in.
    let mut spot = river_spot();
    spot.stack = 7.0;
    let game = build_holdem(&spot).unwrap();
    let Node::Action { labels, .. } = &game.nodes[game.root] else {
        panic!("not a decision");
    };
    assert_eq!(labels, &["X", "A7"]);
}

/* ------------------------------------------------------------- M2 -- */

/// A small deterministic generator (xorshift64*), in [0, 1).
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 >> 12;
        self.0 ^= self.0 << 25;
        self.0 ^= self.0 >> 27;
        (self.0.wrapping_mul(0x2545_f491_4f6c_dd1d) >> 11) as f64 / (1_u64 << 53) as f64
    }
}

fn cards(codes: &[&str]) -> Vec<u8> {
    codes.iter().map(|c| card_index(c).unwrap()).collect()
}

/// A random range: each combo off the board kept with probability `share`.
fn random_range(rng: &mut Rng, board: &[u8], share: f64) -> Vec<f64> {
    let mut w = vec![0.0; NUM_COMBOS];
    for a in 0..52_u8 {
        for b in a + 1..52 {
            if board.contains(&a) || board.contains(&b) {
                continue;
            }
            if rng.next() < share {
                w[combo_index(a, b)] = if rng.next() < 0.3 { 1.0 } else { rng.next() };
            }
        }
    }
    w
}

fn menu(bet: &[f64], raise: &[f64]) -> BetMenu {
    BetMenu {
        bet: bet.to_vec(),
        raise: raise.to_vec(),
        all_in: true,
        all_in_max_pot: Some(3.0),
    }
}

fn holdem(board: &[u8], ranges: Vec<Vec<f64>>, rake: Option<Rake>, raise: &[f64]) -> HoldemSpot {
    let streets = 6 - board.len();
    let players = ranges.len();
    HoldemSpot {
        board: board.to_vec(),
        ranges,
        pot: 8.0,
        stack: 40.0,
        menus: vec![vec![menu(&[0.75], raise); players]; streets],
        raise_caps: vec![u32::from(!raise.is_empty()); streets],
        all_in_threshold: 0.1,
        min_bet: 1.0,
        rake,
        folded: 0,
    }
}

/// Every terminal of `game`, for every player, fast against brute force on
/// random reach.
fn check_terminals(game: &MultiGame, rng: &mut Rng) -> usize {
    let mut checked = 0;
    for node in &game.nodes {
        let Node::Terminal {
            live,
            contrib,
            board,
        } = node
        else {
            continue;
        };
        let reach: Vec<Vec<f64>> = game
            .hands
            .iter()
            .enumerate()
            .map(|(p, h)| {
                (0..h.len())
                    .map(|i| {
                        if game.possible(*board, p, i) && rng.next() < 0.9 {
                            rng.next()
                        } else {
                            0.0
                        }
                    })
                    .collect()
            })
            .collect();
        for p in 0..game.players {
            let fast = fast_terminal(game, *live, contrib, *board, p, &reach);
            let brute = brute_terminal(game, *live, contrib, *board, p, &reach);
            for (i, (f, b)) in fast.iter().zip(&brute).enumerate() {
                assert!(
                    (f - b).abs() <= 1e-9 * (1.0 + b.abs()),
                    "live {live:#b} contrib {contrib:?} p {p} hand {i}: fast {f} brute {b}"
                );
            }
            checked += 1;
        }
    }
    checked
}

#[test]
fn fast_terminals_match_brute_force_on_random_rivers() {
    let mut rng = Rng(0x5eed_1234_abcd_0001);
    let boards = [
        cards(&["Qs", "7h", "2d", "9c", "4s"]),
        // Everyone plays the board: every showdown is a three-way tie.
        cards(&["As", "Ks", "Qs", "Js", "Ts"]),
        // Paired boards: many ties among two pair and full houses.
        cards(&["7c", "7d", "7h", "2s", "2c"]),
        cards(&["8c", "8d", "5h", "5s", "Jc"]),
        // A straight on board.
        cards(&["6c", "7d", "8h", "9s", "Tc"]),
    ];
    let mut checked = 0;
    for (k, board) in boards.iter().enumerate() {
        let rake = (k % 2 == 1).then_some(Rake {
            percent: 0.05,
            cap: 3.0,
        });
        let ranges = (0..3)
            .map(|_| random_range(&mut rng, board, 0.05))
            .collect();
        let game = build_holdem(&holdem(board, ranges, rake, &[0.5])).unwrap();
        let (_, _, terminals) = game.counts();
        assert!(terminals > 10);
        checked += check_terminals(&game, &mut rng);
        // Heads-up on the same board.
        let ranges = (0..2)
            .map(|_| random_range(&mut rng, board, 0.08))
            .collect();
        let game = build_holdem(&holdem(board, ranges, rake, &[0.5])).unwrap();
        checked += check_terminals(&game, &mut rng);
    }
    eprintln!("{checked} terminal evaluations checked");
}

#[test]
fn fast_terminals_match_brute_force_on_toys_and_a_turn() {
    let mut rng = Rng(0x0dd_ba11);
    for game in [kuhn(2), kuhn(3), leduc(2), leduc(3)] {
        check_terminals(&game.unwrap(), &mut rng);
    }
    // A turn: fold terminals on the turn, showdowns and all-ins on 46 rivers.
    let board = cards(&["Kd", "9h", "4c", "2s"]);
    let ranges = (0..3)
        .map(|_| random_range(&mut rng, &board, 0.02))
        .collect();
    let mut spot = holdem(
        &board,
        ranges,
        Some(Rake {
            percent: 0.05,
            cap: 3.0,
        }),
        &[],
    );
    spot.menus = vec![vec![menu(&[], &[]); 3]; 2];
    let game = build_holdem(&spot).unwrap();
    check_terminals(&game, &mut rng);
}

fn small_turn(rng: &mut Rng) -> MultiGame {
    let board = cards(&["Kd", "9h", "4c", "2s"]);
    let ranges = (0..3).map(|_| random_range(rng, &board, 0.03)).collect();
    let mut spot = holdem(
        &board,
        ranges,
        Some(Rake {
            percent: 0.05,
            cap: 3.0,
        }),
        &[],
    );
    spot.menus = vec![vec![menu(&[0.75], &[]); 3]; 2];
    build_holdem(&spot).unwrap()
}

#[test]
fn the_engine_values_a_profile_as_the_reference_does() {
    // Before any iteration both play uniformly: the values and best
    // responses of a whole game must agree, chance nodes and card removal
    // included.
    let mut rng = Rng(42);
    let board = cards(&["8c", "8d", "5h", "5s", "Jc"]);
    let ranges = (0..3)
        .map(|_| random_range(&mut rng, &board, 0.06))
        .collect();
    let river = build_holdem(&holdem(
        &board,
        ranges,
        Some(Rake {
            percent: 0.05,
            cap: 3.0,
        }),
        &[0.5],
    ))
    .unwrap();
    let ranges = (0..2)
        .map(|_| random_range(&mut rng, &board, 0.1))
        .collect();
    let heads_up = build_holdem(&holdem(&board, ranges, None, &[0.5])).unwrap();
    for game in [
        leduc(3).unwrap(),
        small_turn(&mut rng),
        river,
        heads_up,
        leduc(2).unwrap(),
    ] {
        let reference = RefSolver::new(&game, DEFAULT_DCFR).nash_conv();
        let mut s = solver(&game, Storage::F64, 3);
        let fast = s.nash_conv();
        for p in 0..game.players {
            assert!(
                (fast.values[p] - reference.values[p]).abs() < 1e-9,
                "{:?} vs {:?}",
                fast.values,
                reference.values
            );
            assert!(
                (fast.gains[p] - reference.gains[p]).abs() < 1e-9,
                "{:?} vs {:?}",
                fast.gains,
                reference.gains
            );
        }
    }
}

#[test]
fn threads_do_not_change_a_single_bit() {
    let mut rng = Rng(7);
    let game = small_turn(&mut rng);
    let mut runs = Vec::new();
    for threads in [1, 3, 9] {
        for storage in [Storage::F32, Storage::I16] {
            let mut s = solver(&game, storage, threads);
            s.iterate(12);
            let strategies: Vec<u64> = (0..game.nodes.len())
                .flat_map(|n| s.average(n))
                .map(f64::to_bits)
                .collect();
            let nc = s.nash_conv();
            runs.push((threads, storage, strategies, nc.total.to_bits()));
        }
    }
    for (threads, storage, strategies, total) in &runs[2..] {
        let (_, _, first, first_total) = runs.iter().find(|r| r.1 == *storage).unwrap();
        assert!(
            strategies == first,
            "{threads} threads, {storage:?}: strategies differ"
        );
        assert_eq!(
            total, first_total,
            "{threads} threads, {storage:?}: NashConv differs"
        );
    }
}

#[test]
fn every_storage_solves_a_three_way_river() {
    let game = build_holdem(&river_spot()).unwrap();
    let mut finals = Vec::new();
    for storage in [Storage::F64, Storage::F32, Storage::I16] {
        let mut s = solver(&game, storage, 2);
        s.iterate(300);
        let nc = s.nash_conv();
        eprintln!("{storage:?}: {:.4}% of the pot", nc.percent_pot);
        assert!(nc.percent_pot < 1.0, "{storage:?}: {}%", nc.percent_pot);
        // f32 and 16-bit solves sum their terminals in f32.
        let exact = if storage == Storage::F64 { 1e-9 } else { 1e-4 };
        assert!((nc.values.iter().sum::<f64>() - 8.0).abs() < exact);
        finals.push(nc.values);
    }
    for v in &finals[1..] {
        for p in 0..3 {
            assert!(
                (v[p] - finals[0][p]).abs() < 0.05,
                "{v:?} vs {:?}",
                finals[0]
            );
        }
    }
}

#[test]
fn the_reference_still_solves_three_player_kuhn() {
    let game = kuhn(3).unwrap();
    let mut s = RefSolver::new(&game, DEFAULT_DCFR);
    s.iterate(1000);
    assert!(s.nash_conv().total < 5e-3);
}

#[test]
fn a_run_stops_on_target_plateau_cap_and_cancel() {
    let game = build_holdem(&river_spot()).unwrap();
    let never = AtomicBool::new(false);
    let mut events = Vec::new();
    let mut s = solver(&game, Storage::F32, 1);
    let options = MultiRunOptions {
        target_percent: 2.0,
        max_iterations: 400,
        check_every: 10,
        check_from: Some(10),
        plateau_window: 0,
        plateau_gain: 0.05,
    };
    let r = s.run(&options, |e| events.push(*e), &never);
    assert_eq!(r.stopped_by, MultiStoppedBy::Target);
    assert!(r.nash_conv.unwrap().percent_pot <= 2.0);
    assert_eq!(events[0].iteration, 1);
    assert!(
        events[0].percent_pot.is_none(),
        "no figure before the first check"
    );
    assert!(events.iter().any(|e| e.percent_pot.is_some()));
    assert!(events[0].memory_bytes > 0);

    let mut s = solver(&game, Storage::F32, 1);
    let capped = MultiRunOptions {
        target_percent: 0.0,
        max_iterations: 25,
        ..options
    };
    let r = s.run(&capped, |_| {}, &never);
    assert_eq!(
        (r.stopped_by, r.iterations),
        (MultiStoppedBy::MaxIterations, 25)
    );
    assert_eq!(r.history.last().unwrap().0, 25);

    let mut s = solver(&game, Storage::F32, 1);
    let cancel = AtomicBool::new(true);
    let r = s.run(&options, |_| {}, &cancel);
    assert_eq!((r.stopped_by, r.iterations), (MultiStoppedBy::Cancelled, 0));

    // A plateau: the figure no longer falls by 5% over 60 iterations.
    assert!(plateaued(
        &[(20, 1.0), (40, 0.99), (60, 0.98), (80, 0.97)],
        60,
        0.05
    ));
    assert!(!plateaued(
        &[(20, 1.0), (40, 0.9), (60, 0.8), (80, 0.7)],
        60,
        0.05
    ));
    assert!(!plateaued(&[(20, 1.0), (40, 1.0)], 60, 0.05), "too early");
    let mut s = solver(&game, Storage::I16, 1);
    let flat = MultiRunOptions {
        target_percent: 0.0,
        max_iterations: 5000,
        plateau_window: 60,
        ..options
    };
    let r = s.run(&flat, |_| {}, &never);
    assert_eq!(r.stopped_by, MultiStoppedBy::Plateau, "{:?}", r.history);
}

#[test]
fn memory_is_known_before_the_tree_is_built() {
    let mut rng = Rng(9);
    let board = cards(&["Kd", "9h", "4c", "2s"]);
    let ranges: Vec<Vec<f64>> = (0..3)
        .map(|_| random_range(&mut rng, &board, 0.1))
        .collect();
    let spot = holdem(&board, ranges, None, &[0.5]);
    let (counts, hands) = count_holdem(&spot).unwrap();
    let game = build_holdem(&spot).unwrap();
    for storage in [Storage::F32, Storage::I16] {
        let s = solver(&game, storage, 4);
        assert_eq!(s.counts(), counts);
        let estimate = rail_solver::multi::memory_estimate(&counts, &hands, storage, 4);
        let held = s.bytes();
        let ratio = estimate as f64 / held as f64;
        eprintln!("{storage:?}: estimate {estimate}, held {held}");
        assert!((0.8..1.5).contains(&ratio), "{storage:?}: {ratio}");
    }
}

#[test]
fn a_spot_reads_from_json() {
    let menu = r#"{"bet": [0.75], "raise": [], "allIn": true, "allInMaxPot": 3}"#;
    let mut w = vec!["0".to_owned(); NUM_COMBOS];
    for i in [0, 5, 77, 300, 1000] {
        w[i] = "1".to_owned();
    }
    let range = format!("[{}]", w.join(","));
    let json = format!(
        r#"{{"board": ["Qs", "7h", "2d", "9c", "4s"], "ranges": [{range}, {range}, {range}],
            "pot": 8, "stack": 30, "menus": [[{menu}, {menu}, {menu}]],
            "raiseCaps": [0], "allInThreshold": 0.1, "minBet": 1,
            "rake": {{"percent": 0.05, "cap": 3}}}}"#
    );
    let input: MultiSpotInput = serde_json::from_str(&json).unwrap();
    let game = input.build().unwrap();
    assert_eq!(game.players, 3);
    assert!(input.memory_estimate(Storage::I16, 2).unwrap() > 0);
    let bad = json.replace(r#""pot": 8"#, r#""pot": -1"#);
    let input: MultiSpotInput = serde_json::from_str(&bad).unwrap();
    assert!(input.build().is_err());
}

#[test]
fn sampled_rivers_stay_deterministic_and_converge() {
    // A flop checked to the river: the river deals lie below the split (the
    // turn deals), where sampling walks one stratum an iteration.
    let mut rng = Rng(11);
    let board = cards(&["Kd", "9h", "4c"]);
    let ranges = (0..3)
        .map(|_| random_range(&mut rng, &board, 0.012))
        .collect();
    let mut spot = holdem(&board, ranges, None, &[]);
    let check = BetMenu {
        bet: vec![],
        raise: vec![],
        all_in: false,
        all_in_max_pot: None,
    };
    spot.menus = vec![
        vec![check.clone(); 3],
        vec![check; 3],
        vec![menu(&[0.75], &[]); 3],
    ];
    let game = build_holdem(&spot).unwrap();
    let sampling = Some(ChanceSampling {
        groups: 4,
        seed: Some(3),
        until: None,
    });
    let mut runs = Vec::new();
    for threads in [1, 3] {
        let mut s = MultiSolver::new(
            game.clone(),
            DEFAULT_DCFR,
            MultiConfig {
                storage: Storage::F32,
                threads,
                sampling,
            },
        );
        s.iterate(4);
        let early = s.nash_conv().percent_pot;
        s.iterate(76);
        let nc = s.nash_conv();
        eprintln!(
            "sampled: {early:.3}% after 4, {:.3}% after 80",
            nc.percent_pot
        );
        assert!(nc.percent_pot < early / 2.0);
        runs.push(nc.total.to_bits());
    }
    assert_eq!(runs[0], runs[1]);
}

#[test]
fn storage_and_eta_follow_the_figures() {
    // f32 while it fits two fifths of the computer's memory (16 GB here).
    let gb = 1_000_000_000_u64;
    assert_eq!(choose_storage(5 * gb, 16 * gb), Storage::F32);
    assert_eq!(choose_storage(8 * gb, 16 * gb), Storage::I16);
    // A power law through the last measurements.
    let history = [(20, 27.5), (40, 6.5), (60, 3.2)];
    let at = iterations_to(&history, 1.0).unwrap();
    assert!(at > 60.0 && at < 200.0, "{at}");
    assert_eq!(iterations_to(&history, 5.0), Some(60.0));
    assert!(
        iterations_to(&[(20, 1.0), (40, 2.0)], 0.5).is_none(),
        "not falling"
    );
}

/// §3.5: two seats of the multiway engine are the heads-up engine. A river
/// and a turn, the same ranges, pot, stack and menus: both solved close to
/// equilibrium, each player's value of the game (unique in a two-player
/// constant-sum game) is the same.
#[test]
fn two_seats_value_a_spot_as_the_heads_up_engine() {
    use rail_solver::cards::{CardInput, RangeInput, split_cards};
    use rail_solver::cfr::{RunOptions, Storage as HuStorage};
    use rail_solver::multi::MULTI_DCFR;
    use rail_solver::spot::{SolveOptions, solve};
    use rail_solver::subgame::SpotInput;

    let ranges = [
        range(&[
            "QhJh", "7c7d", "AhKh", "6h5h", "9h8h", "Ac3c", "JdTd", "4c4d", "KdQc", "Th9h",
        ]),
        range(&[
            "AdQd", "KcKd", "JcTc", "AcKs", "8d8c", "5c5d", "QcJc", "TdTh", "AsJs", "6c6d",
        ]),
    ];
    for (board, pot, stack) in [("Qs7h2d9c4s", 10.0, 25.0), ("Qs7h2d9c", 8.0, 20.0)] {
        let menu = |bet: f64| BetMenu {
            bet: vec![bet],
            raise: vec![1.0],
            all_in: true,
            all_in_max_pot: None,
        };
        let streets = 6 - board.len() / 2;
        let hu = SpotInput {
            board: split_cards(board).into_iter().collect::<Vec<CardInput>>(),
            ranges: [
                RangeInput::Weights(ranges[0].clone()),
                RangeInput::Weights(ranges[1].clone()),
            ],
            pot,
            stack,
            first_to_act: None,
            menus: [menu(0.5), menu(0.5)],
            raise_cap: Some(1),
            all_in_threshold: Some(0.1),
            min_bet: Some(1.0),
            rake: None,
            big_blind: None,
            turn_menus: None,
            river_menus: (streets == 2).then(|| [menu(0.75), menu(0.75)]),
            turn_raise_cap: None,
            river_raise_cap: (streets == 2).then_some(0),
            isomorphism: None,
            node_actions: None,
            deep_info: None,
            symmetry: None,
        };
        let solved = solve(
            &hu,
            &SolveOptions {
                run: RunOptions {
                    max_iterations: 1000,
                    target_exploitability: 0.02,
                    check_every: 50,
                    check_from: None,
                },
                storage: HuStorage::F32,
                ..SolveOptions::default()
            },
            None,
            None,
            |_| true,
        )
        .unwrap();
        let multi = MultiSpotInput {
            board: split_cards(board).into_iter().collect::<Vec<CardInput>>(),
            ranges: vec![
                RangeInput::Weights(ranges[0].clone()),
                RangeInput::Weights(ranges[1].clone()),
            ],
            pot,
            stack,
            menus: if streets == 1 {
                vec![vec![menu(0.5); 2]]
            } else {
                vec![vec![menu(0.5); 2], vec![menu(0.75); 2]]
            },
            raise_caps: Some(if streets == 1 { vec![1] } else { vec![1, 0] }),
            all_in_threshold: Some(0.1),
            min_bet: Some(1.0),
            rake: None,
            folded: Vec::new(),
        };
        let mut s = MultiSolver::new(
            multi.build().unwrap(),
            MULTI_DCFR,
            MultiConfig {
                storage: Storage::F64,
                threads: 1,
                sampling: None,
            },
        );
        s.iterate(600);
        let nc = s.nash_conv();
        assert!(
            nc.percent_pot < 0.1,
            "{board}: NashConv {}% of the pot",
            nc.percent_pot
        );
        for p in 0..2 {
            assert!(
                (nc.values[p] - solved.result.value[p]).abs() < 0.002 * pot,
                "{board} player {p}: multiway {} vs heads-up {}",
                nc.values[p],
                solved.result.value[p]
            );
        }
    }
}

/* --------------------------------------------- a seat out at the root (M6) - */

/// A seat folded before the root never acts and its hand only blocks cards:
/// when it blocks none of the others' hands on a river, the other two play
/// exactly the two-seat game - the same tree, strategies and values.
#[test]
fn a_seat_out_at_the_root_that_blocks_nothing_leaves_the_two_seat_game() {
    let three = {
        let mut spot = river_spot();
        // The folder holds 3c3h: no hand of the other two holds either card.
        spot.ranges[0] = range(&["3c3h"]);
        spot.folded = 1;
        build_holdem(&spot).unwrap()
    };
    let two = {
        let mut spot = river_spot();
        spot.ranges.remove(0);
        spot.menus[0].pop();
        build_holdem(&spot).unwrap()
    };
    assert_eq!(three.root_live, 0b110);
    assert_eq!(three.nodes.len(), two.nodes.len(), "the same tree");
    let mut a = solver(&three, Storage::F64, 1);
    let mut b = solver(&two, Storage::F64, 1);
    a.iterate(200);
    b.iterate(200);
    for (k, (x, y)) in three.nodes.iter().zip(&two.nodes).enumerate() {
        match (x, y) {
            (
                Node::Action {
                    player: p3,
                    labels: l3,
                    ..
                },
                Node::Action {
                    player: p2,
                    labels: l2,
                    ..
                },
            ) => {
                assert_eq!((*p3, l3), (p2 + 1, l2), "node {k}");
                for (s3, s2) in a.average(k).iter().zip(b.average(k)) {
                    assert!((s3 - s2).abs() < 1e-9, "node {k}: {s3} vs {s2}");
                }
            }
            (Node::Terminal { live: l3, .. }, Node::Terminal { live: l2, .. }) => {
                assert_eq!(*l3, l2 << 1, "node {k}");
            }
            _ => panic!("node {k}: the trees differ"),
        }
    }
    let (n3, n2) = (a.nash_conv(), b.nash_conv());
    assert_eq!(n3.values[0], 0.0, "the folder put nothing in at the root");
    assert_eq!(n3.gains[0], 0.0);
    for p in 0..2 {
        assert!(
            (n3.values[p + 1] - n2.values[p]).abs() < 1e-9,
            "{n3:?} vs {n2:?}"
        );
        assert!(
            (n3.gains[p + 1] - n2.gains[p]).abs() < 1e-9,
            "{n3:?} vs {n2:?}"
        );
    }
    // The folder is out at every node.
    assert!(a.live().iter().all(|&l| l & 1 == 0));
}

/// A folder whose hands do block cards: the fast engine values a profile
/// (the uniform one, before any iteration, as
/// `the_engine_values_a_profile_as_the_reference_does`) and best-responds to
/// it as the brute-force reference does, which walks every seat and
/// brute-forces the folder's terminals; then it solves the spot, the folder
/// never acting.
#[test]
fn a_seat_out_at_the_root_blocks_cards_as_the_reference_says() {
    let mut rng = Rng(7);
    let board = cards(&["8c", "8d", "5h", "5s", "Jc"]);
    let ranges = (0..3)
        .map(|_| random_range(&mut rng, &board, 0.08))
        .collect();
    let mut spot = holdem(
        &board,
        ranges,
        Some(Rake {
            percent: 0.05,
            cap: 3.0,
        }),
        &[0.5],
    );
    for folded in [0b001, 0b010, 0b100] {
        spot.folded = folded;
        let game = build_holdem(&spot).unwrap();
        let r = RefSolver::new(&game, DEFAULT_DCFR).nash_conv();
        let mut fast = solver(&game, Storage::F64, 1);
        let f = fast.nash_conv();
        for p in 0..3 {
            assert!(
                (f.values[p] - r.values[p]).abs() < 1e-9,
                "{folded:b}: {f:?} vs {r:?}"
            );
            assert!(
                (f.gains[p] - r.gains[p]).abs() < 1e-9,
                "{folded:b}: {f:?} vs {r:?}"
            );
        }
        for (k, node) in game.nodes.iter().enumerate() {
            if let Node::Action { player, .. } = node {
                assert_eq!(folded & (1 << player), 0, "the folder acts at {k}");
            }
        }
        fast.iterate(400);
        let solved = fast.nash_conv();
        assert!(solved.percent_pot < 0.5, "{folded:b}: {solved:?}");
        let live: f64 = (0..3)
            .filter(|p| folded & (1 << p) == 0)
            .map(|p| solved.values[p])
            .sum();
        let pot = 8.0;
        // The two seats in share the pot less rake (the folder put nothing in here).
        assert!(
            live <= pot + 1e-9 && live >= pot - 3.0 - 1e-9,
            "{folded:b}: {solved:?}"
        );
    }
}

/// A seat folded at the root is refused when it leaves fewer than two in or
/// is not a seat.
#[test]
fn a_root_fold_leaves_two_seats_in() {
    let mut spot = river_spot();
    spot.folded = 0b011;
    assert!(build_holdem(&spot).is_err());
    spot.folded = 0b1000;
    assert!(build_holdem(&spot).is_err());
    let json = serde_json::json!({
        "board": ["Qs", "7h", "2d", "9c", "4s"],
        "ranges": [range(&["3c3h"]), range(&["AdQd"]), range(&["QcJc"])],
        "pot": 8, "stack": 30,
        "menus": [[{"bet": [0.75], "raise": [], "allIn": true}, {"bet": [0.75], "raise": [], "allIn": true}, {"bet": [0.75], "raise": [], "allIn": true}]],
        "folded": [3]
    });
    let input: MultiSpotInput = serde_json::from_value(json.clone()).unwrap();
    assert!(input.build().is_err(), "no seat 3");
    let mut json = json;
    json["folded"] = serde_json::json!([0]);
    let input: MultiSpotInput = serde_json::from_value(json).unwrap();
    assert_eq!(input.build().unwrap().root_live, 0b110);
    // An empty list is not written: a flop solve's spot (and its hash) is as before.
    let mut flop = input;
    flop.folded.clear();
    assert!(!serde_json::to_string(&flop).unwrap().contains("folded"));
}

/// The river below a fold, re-solved from the ranges where it is dealt
/// with the folder out at the root, values the two seats left as the whole
/// tree's solve does at the same river decision (both near an equilibrium
/// of the same two-seat river: within a small share of the pot).
#[test]
fn a_river_below_a_fold_resolved_matches_the_whole_tree() {
    let board = cards(&["Qs", "7h", "2d", "9c"]);
    let turn = HoldemSpot {
        board: board.clone(),
        ranges: vec![
            range(&[
                "QhJh", "7c7d", "AhKh", "6h5h", "9h8h", "Ac3c", "JdTd", "4c4d", "KdQc", "Th9h",
            ]),
            range(&[
                "AdQd", "KcKd", "JcTc", "AcKs", "8d8c", "5c5d", "QcTc", "TdTh", "AsJs", "6c6d",
            ]),
            range(&[
                "QdJc", "9d9h", "KsQh", "8s8h", "Kh9s", "AcJd", "Td8d", "3s3d", "5s4s", "JhJs",
            ]),
        ],
        pot: 12.0,
        stack: 40.0,
        menus: vec![vec![menu(&[0.5], &[]); 3], vec![menu(&[0.75], &[]); 3]],
        raise_caps: vec![0, 0],
        all_in_threshold: 0.1,
        min_bet: 1.0,
        rake: None,
        folded: 0,
    };
    let game = build_holdem(&turn).unwrap();
    let mut whole = solver(&game, Storage::F64, 1);
    whole.iterate(1500);
    assert!(whole.nash_conv().percent_pot < 0.5);
    // BB checks, UTG bets 6, BTN folds, BB calls: the river is dealt.
    let path = ["X", "B6", "F", "C"];
    let mut reach: Vec<Vec<f64>> = game.hands.iter().map(|h| h.weights.clone()).collect();
    let mut at = game.root;
    for step in path {
        let Node::Action {
            player,
            children,
            labels,
        } = &game.nodes[at]
        else {
            panic!("{step}");
        };
        let a = usize::from(*player);
        let edge = labels.iter().position(|l| l == step).unwrap();
        let n = game.hands[a].len();
        let avg = whole.average(at);
        for (h, r) in reach[a].iter_mut().enumerate() {
            *r *= avg[edge * n + h];
        }
        at = children[edge];
    }
    let Node::Chance {
        children,
        cards: dealt,
        ..
    } = &game.nodes[at]
    else {
        panic!("not the river's deal");
    };
    let river_card = card_index("3h").unwrap();
    let k = dealt.iter().position(|&c| c == river_card).unwrap();
    let below = children[k];
    let contrib = [6.0, 6.0, 0.0];

    let mut spot = turn.clone();
    spot.board.push(river_card);
    spot.ranges = (0..3)
        .map(|p| {
            let mut w = vec![0.0; NUM_COMBOS];
            for (h, &[x, y]) in game.hands[p].cards.iter().enumerate() {
                w[combo_index(x, y)] = reach[p][h];
            }
            w
        })
        .collect();
    spot.pot = turn.pot + contrib.iter().sum::<f64>();
    spot.stack = turn.stack - contrib[0];
    spot.menus = vec![turn.menus[1].clone()];
    spot.raise_caps = vec![0];
    spot.folded = 0b100;
    let river = build_holdem(&spot).unwrap();
    let mut part = solver(&river, Storage::F64, 1);
    part.iterate(1500);
    assert!(part.nash_conv().percent_pot < 0.1);

    let mut keep = vec![false; game.nodes.len()];
    keep[below] = true;
    let tree = whole.node_values(&keep);
    let mut keep = vec![false; river.nodes.len()];
    keep[river.root] = true;
    let resolved = part.node_values(&keep);
    // Each live seat's EV over its own reach at the river's first decision.
    let mean = |g: &MultiGame, s: &MultiSolver, v: &[f64], node: usize, p: usize, offset: f64| {
        let n = g.hands[p].len();
        let actor =
            matches!(g.nodes[node], Node::Action { player, .. } if usize::from(player) == p);
        let avg = s.average(node);
        let (mut sum, mut weight) = (0.0, 0.0);
        for (h, &[x, y]) in g.hands[p].cards.iter().enumerate() {
            if x == river_card || y == river_card {
                continue;
            }
            let r = reach[p][game.hands[p]
                .cards
                .iter()
                .position(|&c| c == [x, y])
                .unwrap()];
            let ev = if actor {
                (0..v.len() / n)
                    .map(|a| avg[a * n + h] * v[a * n + h])
                    .sum()
            } else {
                v[h]
            };
            sum += r * (ev + offset);
            weight += r;
        }
        sum / weight
    };
    for (p, &put) in contrib.iter().enumerate().take(2) {
        let a = mean(&game, &whole, tree.get(below, p).unwrap(), below, p, 0.0);
        let b = mean(
            &river,
            &part,
            resolved.get(river.root, p).unwrap(),
            river.root,
            p,
            -put,
        );
        assert!(
            (a - b).abs() < 0.02 * spot.pot,
            "seat {p}: the tree {a:.3} vs re-solved {b:.3} (pot {})",
            spot.pot
        );
    }
    assert!(
        resolved.get(river.root, 2).is_none(),
        "the folder has no EV"
    );
}
