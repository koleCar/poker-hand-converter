//! The multiway engine against games with known answers
//! (docs/MULTIWAY.md §3.5, M1).

#![allow(
    clippy::unwrap_used,
    clippy::float_arithmetic,
    clippy::cast_precision_loss,
    clippy::cast_possible_truncation
)]

use rail_solver::betting::BetMenu;
use rail_solver::cards::{NUM_COMBOS, card_index, combo_index};
use rail_solver::cfr::DEFAULT_DCFR;
use rail_solver::multi::toy::{kuhn, leduc};
use rail_solver::multi::{HoldemSpot, MultiGame, MultiSolver, Node, build_holdem};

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
    let mut s = MultiSolver::new(&game, DEFAULT_DCFR);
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
    let mut s = MultiSolver::new(&game, DEFAULT_DCFR);
    s.iterate(1000);
    let nc = s.nash_conv();
    assert!(nc.total < 5e-3, "NashConv {}", nc.total);
    assert!((nc.values[0] + 0.0856).abs() < 5e-3, "{:?}", nc.values);
}

#[test]
fn three_player_kuhn_converges() {
    let game = kuhn(3).unwrap();
    let mut s = MultiSolver::new(&game, DEFAULT_DCFR);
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
    let mut s = MultiSolver::new(&game, DEFAULT_DCFR);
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
    let mut s = MultiSolver::new(&game, DEFAULT_DCFR);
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
