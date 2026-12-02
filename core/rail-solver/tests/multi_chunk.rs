//! The multiway chunk (docs/MULTIWAY.md §5 M3): per-node EVs, the encoder
//! and decoder, the refusals, and the fixture the TypeScript decoder is
//! tested on (`tests/test/solver/multiwayChunk.test.ts`).
//!
//! `RAIL_MULTIWAY_FIXTURE=1 cargo test --release -p rail-solver --test
//! multi_chunk write_the_fixture -- --ignored` rewrites the fixture.

#![allow(
    clippy::unwrap_used,
    clippy::float_arithmetic,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    clippy::cast_possible_wrap
)]

use rail_solver::betting::BetMenu;
use rail_solver::cards::{CardInput, NUM_COMBOS, RangeInput, card_index, combo_index, split_cards};
use rail_solver::chunk::decode as decode_heads_up;
use rail_solver::multi::{
    MULTI_DCFR, MultiChunkInput, MultiConfig, MultiGame, MultiRunOptions, MultiSolver,
    MultiSpotInput, Node, Storage, decode_multi_chunk, encode_multi_chunk, multi_chunk_header,
    stored_nodes,
};
use rail_solver::tree::Rake;

fn range(codes: &[&str]) -> RangeInput {
    let mut r = vec![0.0; NUM_COMBOS];
    for (k, c) in codes.iter().enumerate() {
        let a = card_index(&c[0..2]).unwrap();
        let b = card_index(&c[2..4]).unwrap();
        // Uneven weights, so a range is not just a set.
        r[combo_index(a, b)] = 1.0 - 0.05 * (k % 4) as f64;
    }
    RangeInput::Weights(r)
}

fn menu(bet: &[f64], raise: &[f64]) -> BetMenu {
    BetMenu {
        bet: bet.to_vec(),
        raise: raise.to_vec(),
        all_in: true,
        all_in_max_pot: None,
    }
}

/// A three-way turn: BB, UTG, BTN; a bet and an all-in, one raise on the turn.
fn turn_spot() -> MultiSpotInput {
    MultiSpotInput {
        board: split_cards("Qs7h2d9c")
            .into_iter()
            .collect::<Vec<CardInput>>(),
        ranges: vec![
            range(&[
                "QhJh", "7c7d", "AhKh", "6h5h", "9h8h", "Ac3c", "JdTd", "4c4d",
            ]),
            range(&[
                "AdQd", "KcKd", "JcTc", "AcKs", "8d8c", "5c5d", "Th9h", "QcTc",
            ]),
            range(&[
                "QcJc", "TdTh", "AsJs", "9d9h", "KsQh", "6c6d", "8s8h", "Kh9s",
            ]),
        ],
        pot: 12.0,
        stack: 40.0,
        menus: vec![vec![menu(&[0.5], &[1.0]); 3], vec![menu(&[0.75], &[]); 3]],
        raise_caps: Some(vec![1, 0]),
        all_in_threshold: Some(0.1),
        min_bet: Some(1.0),
        rake: Some(Rake {
            percent: 0.05,
            cap: 3.0,
        }),
        folded: Vec::new(),
    }
}

fn seats() -> Vec<String> {
    ["BB", "UTG", "BTN"].map(str::to_owned).to_vec()
}

fn solved(spot: &MultiSpotInput, iterations: u32) -> MultiSolver {
    let mut s = MultiSolver::new(
        spot.build().unwrap(),
        MULTI_DCFR,
        MultiConfig {
            storage: Storage::F64,
            threads: 1,
            sampling: None,
        },
    );
    s.iterate(iterations);
    s
}

fn encode(s: &mut MultiSolver, spot: &MultiSpotInput, streets: usize) -> Vec<u8> {
    let seats = seats();
    encode_multi_chunk(
        s,
        &MultiChunkInput {
            spot,
            seats: &seats,
            run: None,
            streets,
            dcfr: MULTI_DCFR,
            source: None,
        },
    )
    .unwrap()
}

/// Every seat's reach at each stored node, from the solver's own strategies.
fn true_ranges(s: &MultiSolver, order: &[usize]) -> Vec<Vec<Vec<f64>>> {
    let game = s.game();
    let mut reach: Vec<Option<Vec<Vec<f64>>>> = vec![None; game.nodes.len()];
    reach[game.root] = Some(game.hands.iter().map(|h| h.weights.clone()).collect());
    for &x in order {
        let here = reach[x].clone().unwrap();
        match &game.nodes[x] {
            Node::Action {
                player, children, ..
            } => {
                let a = usize::from(*player);
                let m = game.hands[a].len();
                let strat = s.average(x);
                for (c, &child) in children.iter().enumerate() {
                    let mut next = here.clone();
                    for i in 0..m {
                        next[a][i] *= strat[c * m + i];
                    }
                    reach[child] = Some(next);
                }
            }
            Node::Chance {
                children, cards, ..
            } => {
                for (&child, &card) in children.iter().zip(cards) {
                    let mut next = here.clone();
                    for (p, r) in next.iter_mut().enumerate() {
                        for (h, cs) in game.hands[p].cards.iter().enumerate() {
                            if cs.contains(&card) {
                                r[h] = 0.0;
                            }
                        }
                    }
                    reach[child] = Some(next);
                }
            }
            Node::Terminal { .. } => {}
        }
    }
    order.iter().map(|&x| reach[x].clone().unwrap()).collect()
}

fn max_abs(v: &[f64]) -> f64 {
    v.iter().fold(0.0, |m, x| m.max(x.abs()))
}

fn round_trip(streets: usize) {
    let spot = turn_spot();
    let mut s = solved(&spot, 150);
    let bytes = encode(&mut s, &spot, streets);
    // Deterministic.
    assert_eq!(bytes, encode(&mut s, &spot, streets));
    let chunk = decode_multi_chunk(&bytes).unwrap();
    let game: MultiGame = s.game().clone();
    let order = stored_nodes(&game, 4, streets);
    assert_eq!(chunk.header.nodes.len(), order.len());
    assert_eq!(chunk.header.players, 3);
    assert_eq!(chunk.header.seats, seats());
    assert_eq!(chunk.header.board, ["Qs", "7h", "2d", "9c"]);
    let keep: Vec<bool> = (0..game.nodes.len())
        .map(|x| order.contains(&x) && matches!(game.nodes[x], Node::Action { .. }))
        .collect();
    let values = s.node_values(&keep);
    let ranges = true_ranges(&s, &order);
    for (k, &x) in order.iter().enumerate() {
        let node = &chunk.header.nodes[k];
        // Reach within the strategies' quantisation along the path.
        let decoded = chunk.ranges(k);
        for p in 0..3 {
            for (h, (&a, &b)) in decoded[p].iter().zip(&ranges[k][p]).enumerate() {
                assert!(
                    (a - b).abs() < 1e-3,
                    "node {k} seat {p} hand {h}: {a} vs {b}"
                );
            }
        }
        let Node::Action {
            player,
            children,
            labels,
        } = &game.nodes[x]
        else {
            assert_eq!(node.kind, "chance");
            continue;
        };
        assert_eq!(&node.labels, labels);
        assert_eq!(node.children.len(), children.len());
        let a = usize::from(*player);
        let d = chunk.data[k].as_ref().unwrap();
        for (q, t) in d.strategy.iter().zip(s.average(x)) {
            assert!((f64::from(*q) - t).abs() < 5e-5, "strategy {q} vs {t}");
        }
        let truth = values.get(x, a).unwrap();
        let tol = max_abs(truth) / 32767.0 + 1e-6;
        for (q, t) in d.action_ev.iter().zip(truth) {
            assert!((f64::from(*q) - t).abs() <= tol, "action EV {q} vs {t}");
        }
        for p in 0..3 {
            if p == a {
                continue;
            }
            match (values.get(x, p), &d.ev[p]) {
                (Some(truth), Some(q)) => {
                    let tol = max_abs(truth) / 32767.0 + 1e-6;
                    for (q, t) in q.iter().zip(truth) {
                        assert!((f64::from(*q) - t).abs() <= tol, "EV {q} vs {t}");
                    }
                }
                (None, None) => assert_eq!(node.live & (1 << p), 0, "a live seat has an EV"),
                _ => panic!("node {k} seat {p}: EV stored for a folded seat or missing"),
            }
        }
    }
}

#[test]
fn a_chunk_round_trips_the_whole_game() {
    round_trip(2);
}

#[test]
fn a_chunk_of_the_first_street_cuts_the_deals() {
    round_trip(1);
    let spot = turn_spot();
    let mut s = solved(&spot, 20);
    let chunk = decode_multi_chunk(&encode(&mut s, &spot, 1)).unwrap();
    assert_eq!(chunk.header.streets, ["turn"]);
    let deals: Vec<_> = chunk
        .header
        .nodes
        .iter()
        .filter(|n| n.kind == "chance")
        .collect();
    assert!(!deals.is_empty());
    for d in deals {
        assert!(d.children.is_empty(), "a deal below the stored street");
        assert_eq!(d.street, "river");
        assert_eq!(d.cards.len(), 2 * 48, "every card not on the board");
    }
    assert!(
        chunk
            .header
            .nodes
            .iter()
            .all(|n| n.kind == "chance" || n.street == "turn")
    );
}

#[test]
fn node_values_are_consistent() {
    let spot = turn_spot();
    let mut s = solved(&spot, 150);
    let game = s.game().clone();
    let order = stored_nodes(&game, 4, 2);
    let keep: Vec<bool> = (0..game.nodes.len())
        .map(|x| order.contains(&x) && matches!(game.nodes[x], Node::Action { .. }))
        .collect();
    let values = s.node_values(&keep);
    let live = s.live();
    let ranges = true_ranges(&s, &order);
    let reach_of = |x: usize| ranges[order.iter().position(|&y| y == x).unwrap()].clone();
    // The seats' EVs of the game add up to the pot, less the rake.
    let game_values = s.values();
    let total: f64 = game_values.iter().sum();
    assert!((9.0..=12.0).contains(&total), "{total}");
    for (p, &v) in values.root.iter().enumerate() {
        assert!((v - game_values[p]).abs() < 1e-9);
    }
    let mut folds = 0;
    let mut chained = 0;
    for &x in &order {
        let Node::Action {
            player,
            children,
            labels,
        } = &game.nodes[x]
        else {
            continue;
        };
        let a = usize::from(*player);
        let n = game.hands[a].len();
        let per_action = values.get(x, a).unwrap();
        for (c, (&child, label)) in children.iter().zip(labels).enumerate() {
            // A fold loses what the actor has put in, whatever the hand.
            if label == "F" {
                let lost = match &game.nodes[child] {
                    Node::Terminal { contrib, .. } => contrib[a],
                    _ => {
                        let mut y = child;
                        loop {
                            match &game.nodes[y] {
                                Node::Terminal { contrib, .. } => break contrib[a],
                                Node::Action { children, .. } | Node::Chance { children, .. } => {
                                    y = children[0];
                                }
                            }
                        }
                    }
                };
                let reach = reach_of(x);
                for i in 0..n {
                    if reach[a][i] > 0.0 && per_action[c * n + i] != 0.0 {
                        assert!(
                            (per_action[c * n + i] + lost).abs() < 1e-6 * lost,
                            "fold EV {} vs -{lost}",
                            per_action[c * n + i]
                        );
                        folds += 1;
                    }
                }
            }
            // The actor's EV of an action is its EV at the decision below
            // (the opponents' reach is the same there).
            if let Some(below) = values.get(child, a)
                && let Node::Action { player: q, .. } = &game.nodes[child]
                && usize::from(*q) != a
            {
                for i in 0..n {
                    assert!(
                        (below[i] - per_action[c * n + i]).abs() < 1e-9,
                        "EV of an action vs below"
                    );
                }
                chained += 1;
            }
        }
        // Folded seats have none; live ones do.
        for p in 0..3 {
            assert_eq!(
                values.get(x, p).is_some(),
                p == a || live[x] & (1 << p) != 0
            );
        }
    }
    assert!(folds > 0 && chained > 0, "{folds} {chained}");
}

#[test]
fn bad_bytes_are_refused_with_a_reason() {
    let spot = turn_spot();
    let mut s = solved(&spot, 10);
    let bytes = encode(&mut s, &spot, 1);
    let err = |b: &[u8]| decode_multi_chunk(b).unwrap_err().0;
    assert!(err(&bytes[..bytes.len() - 2]).contains("cut short"));
    let mut longer = bytes.clone();
    longer.extend_from_slice(&[0, 0, 0, 0]);
    assert!(err(&longer).contains("runs on"));
    let mut layout = bytes.clone();
    layout[4] = 2;
    assert_eq!(err(&layout), "multiway chunk layout 2, this build reads 1");
    let mut four = bytes.clone();
    four[6] = 4;
    assert_eq!(
        err(&four),
        "a 4-player chunk: this build reads 2 or 3 players"
    );
    assert_eq!(
        err(b"RFLB\x01\x00\x00\x00"),
        "a heads-up solve, not a multiway chunk"
    );
    assert_eq!(err(b"hello world!"), "not a multiway chunk");
    // A newer header version.
    let len = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
    let json = String::from_utf8(bytes[12..12 + len].to_vec()).unwrap();
    let newer = json.replacen("multiway/1", "multiway/9", 1);
    let mut v = bytes[..12].to_vec();
    v.extend_from_slice(newer.as_bytes());
    v.extend_from_slice(&bytes[12 + len..]);
    assert_eq!(
        multi_chunk_header(&v).unwrap_err().0,
        "chunk is multiway/9, this build reads multiway/1"
    );
    // The heads-up decoder (what reads a nodelock's or the library's chunk)
    // refuses it by name.
    assert_eq!(
        decode_heads_up(&bytes).unwrap_err(),
        "a 3-player multiway chunk, not a heads-up solve"
    );
}

#[test]
fn a_run_is_recorded_in_the_header() {
    let spot = turn_spot();
    let mut s = MultiSolver::new(spot.build().unwrap(), MULTI_DCFR, MultiConfig::default());
    let run = s.run(
        &MultiRunOptions {
            target_percent: 0.0,
            max_iterations: 40,
            check_every: 20,
            ..MultiRunOptions::default()
        },
        |_| {},
        &std::sync::atomic::AtomicBool::new(false),
    );
    let seats = seats();
    let source = serde_json::json!({ "set": "nlhe-cash-6max-100bb", "line": "ffrcfc" });
    let bytes = encode_multi_chunk(
        &mut s,
        &MultiChunkInput {
            spot: &spot,
            seats: &seats,
            run: Some(&run),
            streets: 2,
            dcfr: MULTI_DCFR,
            source: Some(&source),
        },
    )
    .unwrap();
    let h = multi_chunk_header(&bytes).unwrap();
    assert_eq!(h.iterations, 40);
    assert_eq!(h.storage, Storage::F32);
    assert_eq!(
        h.nash_conv_pct,
        run.nash_conv.as_ref().map(|n| n.percent_pot)
    );
    assert_eq!(h.gains.len(), 3);
    assert_eq!(h.source, Some(source));
    assert_eq!(h.dcfr.gamma, 3.0);
    assert_eq!(h.tree.menus.len(), 2);
}

/* ------------------------------------------------------------- fixture - */

const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/multiway-chunk");

/// The fixture's spot: a three-way flop, small ranges and a small tree
/// (check or shove on the flop and the river, check or bet half the pot on
/// the turn, no raises), stored as the app stores a solve: flop and turn,
/// the river deals cut.
fn fixture_spot() -> MultiSpotInput {
    let street = |bet: &[f64], all_in: bool| {
        vec![
            BetMenu {
                bet: bet.to_vec(),
                raise: vec![],
                all_in,
                all_in_max_pot: None,
            };
            3
        ]
    };
    MultiSpotInput {
        board: split_cards("Ks5h3s")
            .into_iter()
            .collect::<Vec<CardInput>>(),
        ranges: vec![
            range(&["5c5d", "AsTs", "Kd9d", "7c6c", "4d4c"]),
            range(&["AhKh", "QsQd", "KcJc", "TcTd", "Ac5c"]),
            range(&["AdKd", "JhJd", "9s8s", "6d6c", "KhQh"]),
        ],
        pot: 8.0,
        stack: 30.0,
        menus: vec![street(&[], true), street(&[0.5], false), street(&[], true)],
        raise_caps: Some(vec![0, 0, 0]),
        all_in_threshold: Some(0.1),
        min_bet: Some(1.0),
        rake: Some(Rake {
            percent: 0.05,
            cap: 3.0,
        }),
        folded: Vec::new(),
    }
}

fn round(x: f64) -> f64 {
    (x * 1e7).round() / 1e7
}

fn floats(v: &[f64]) -> serde_json::Value {
    serde_json::Value::Array(v.iter().map(|&x| serde_json::json!(round(x))).collect())
}

/// What the TypeScript decoder must read off the fixture: the solver's own
/// numbers (not the chunk's), for every flop node and the turn nodes after
/// the first turn card.
fn expected(s: &mut MultiSolver, bytes: &[u8]) -> serde_json::Value {
    let chunk = decode_multi_chunk(bytes).unwrap();
    let game = s.game().clone();
    let order = stored_nodes(&game, 3, 2);
    let keep: Vec<bool> = (0..game.nodes.len())
        .map(|x| order.contains(&x) && matches!(game.nodes[x], Node::Action { .. }))
        .collect();
    let values = s.node_values(&keep);
    let ranges = true_ranges(s, &order);
    let first_turn = chunk
        .header
        .nodes
        .iter()
        .find(|n| n.kind == "chance")
        .and_then(|n| n.children.first().copied())
        .unwrap();
    let mut nodes = Vec::new();
    for (k, &x) in order.iter().enumerate() {
        let path = chunk.path(k);
        let n = &chunk.header.nodes[k];
        let sampled = n.street == "flop" && n.kind == "action"
            || path.starts_with(&chunk.path(first_turn as usize)) && n.kind == "action";
        let mut entry = serde_json::json!({ "index": k, "path": path, "kind": n.kind });
        if sampled && let Node::Action { player, .. } = &game.nodes[x] {
            let a = usize::from(*player);
            entry["strategy"] = floats(&s.average(x));
            entry["actionEv"] = floats(values.get(x, a).unwrap());
            let ev: Vec<serde_json::Value> = (0..3)
                .map(|p| {
                    if p == a {
                        let m = game.hands[a].len();
                        let st = s.average(x);
                        let pa = values.get(x, a).unwrap();
                        let k = st.len() / m;
                        floats(
                            &(0..m)
                                .map(|i| (0..k).map(|c| st[c * m + i] * pa[c * m + i]).sum())
                                .collect::<Vec<f64>>(),
                        )
                    } else {
                        values.get(x, p).map_or(serde_json::Value::Null, floats)
                    }
                })
                .collect();
            entry["ev"] = serde_json::Value::Array(ev);
            entry["ranges"] =
                serde_json::Value::Array(ranges[k].iter().map(|r| floats(r)).collect());
        }
        nodes.push(entry);
    }
    serde_json::json!({
        "seats": seats(),
        "board": ["Ks", "5h", "3s"],
        "streets": ["flop", "turn"],
        "n": game.hands.iter().map(|h| h.len()).collect::<Vec<_>>(),
        "values": floats(&values.root),
        "nodes": nodes,
    })
}

fn fixture_solver() -> MultiSolver {
    let spot = fixture_spot();
    let mut s = MultiSolver::new(
        spot.build().unwrap(),
        MULTI_DCFR,
        MultiConfig {
            storage: Storage::F32,
            threads: 4,
            sampling: None,
        },
    );
    s.iterate(60);
    s
}

#[test]
#[ignore = "writes the fixture: RAIL_MULTIWAY_FIXTURE=1, release"]
fn write_the_fixture() {
    if std::env::var("RAIL_MULTIWAY_FIXTURE").is_err() {
        return;
    }
    let spot = fixture_spot();
    let mut s = fixture_solver();
    let bytes = encode(&mut s, &spot, 2);
    let json = expected(&mut s, &bytes);
    std::fs::write(format!("{FIXTURE}.bin"), &bytes).unwrap();
    std::fs::write(
        format!("{FIXTURE}.json"),
        serde_json::to_string(&json).unwrap() + "\n",
    )
    .unwrap();
}

#[test]
fn the_fixture_decodes_to_the_solvers_numbers() {
    let bytes = std::fs::read(format!("{FIXTURE}.bin")).unwrap();
    let json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(format!("{FIXTURE}.json")).unwrap()).unwrap();
    let chunk = decode_multi_chunk(&bytes).unwrap();
    assert_eq!(chunk.header.streets, ["flop", "turn"]);
    let nodes = json["nodes"].as_array().unwrap();
    assert_eq!(nodes.len(), chunk.header.nodes.len());
    let mut checked = 0;
    for e in nodes {
        let k = e["index"].as_u64().unwrap() as usize;
        assert_eq!(chunk.path(k), e["path"].as_str().unwrap());
        let Some(strategy) = e["strategy"].as_array() else {
            continue;
        };
        let d = chunk.data[k].as_ref().unwrap();
        for (q, t) in d.strategy.iter().zip(strategy) {
            assert!((f64::from(*q) - t.as_f64().unwrap()).abs() < 5e-5);
        }
        let ranges = chunk.ranges(k);
        for (p, r) in e["ranges"].as_array().unwrap().iter().enumerate() {
            for (a, b) in ranges[p].iter().zip(r.as_array().unwrap()) {
                assert!((a - b.as_f64().unwrap()).abs() < 1e-3);
            }
        }
        checked += 1;
    }
    assert!(checked > 20, "{checked} nodes checked");
}
