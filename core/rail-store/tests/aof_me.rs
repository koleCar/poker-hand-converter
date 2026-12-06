//! Our play and results in the store (docs/AOF-TRACKER.md §7, AT6): our
//! hands at a stake with our decision ([`Reader::aof_me_hands`]), the
//! all-in EVs of our all-in showdowns cached per hand
//! ([`aof_fill_all_in_evs`]), the Fortune wins entered by hand, and the
//! report `rail_aof::me` makes of them.
//!
//! - **CI:** the repo's AoF fixtures (36-38).
//! - **Local:** a real session reconciled with the owner's balance, to the
//!   cent: with `AOF_ME_SESSION` (a folder of one stake's hand files),
//!   `AOF_ME_FORTUNE_CENTS` (the Fortune won, entered on the session's day)
//!   and `AOF_ME_EXPECT` (`hands=…,net=…,fees=…,balance=…`, cents), and
//!   optionally `AOF_ME_STAKE` (default `0.5/1 USD`). Nothing of the
//!   session is in the repo: the expected figures come from the
//!   environment, and the scratch store is removed.

// bb from cents for the printout.
#![allow(clippy::float_arithmetic, clippy::cast_precision_loss)]

mod common;

use std::path::{Path, PathBuf};

use rail_aof::me::{FortuneWin, MeInput, MeReport, report};
use rail_aof::stakes::GgStakes;
use rail_store::aof::{EQUITY_KIND, aof_fill_all_in_evs};
use rail_store::import::ImportOptions;
use rail_store::{Store, background, import_file};

use common::{PARSED_AT, corpus_file, scratch_dir};

const AOF_FILES: [&str; 3] = [
    "fixtures/samples/ggpoker/36-pokercraft-cash-aof-GG20261205-1533 - AFHPurple10 - 0.25 - 0.5 - 4max.txt",
    "fixtures/samples/ggpoker/37-pokercraft-cash-aof-GG20261205-1533 - AFHPurple37 - 0.25 - 0.5 - 4max.txt",
    "fixtures/samples/ggpoker/38-pokercraft-cash-aof-GG20261205-1334 - AFHSilver5 - 1 - 2 - 4max.txt",
];

fn options() -> ImportOptions {
    ImportOptions {
        parsed_at: Some(PARSED_AT.to_owned()),
        source_id: None,
    }
}

fn store_with(name: &str, files: &[PathBuf]) -> (Store, PathBuf) {
    let dir = scratch_dir(name);
    let store = Store::open(dir.join("rail.db")).expect("open");
    for file in files {
        import_file(&store, file, &options()).expect("import");
    }
    background::drain(store.reader(), &store.writer().expect("writer")).expect("drain");
    (store, dir)
}

/// The report of a stake from the store, at Crab and 0.02 bb a point, every
/// Fortune win of the stake counted.
fn stake_report(store: &Store, stake: &str) -> MeReport {
    let reader = store.reader();
    let writer = store.writer().expect("writer");
    let mut hands = reader.aof_me_hands(stake, None).expect("hands");
    aof_fill_all_in_evs(reader, Some(&writer), stake, &mut hands).expect("all-in EVs");
    let table = GgStakes::bundled();
    let gg = table.stake_by_key(stake).expect("a GG stake");
    let rewards = table.hand_rewards(gg, table.tier("crab").expect("crab"), 0.02);
    let wins: Vec<FortuneWin> = reader
        .aof_fortune(Some(stake))
        .expect("fortune")
        .iter()
        .map(|row| row.win())
        .collect();
    let (_, big_blind, _) = rail_aof::stakes::parse_stake_key(stake).expect("stake key");
    report(&MeInput {
        players: None,
        big_blind,
        hands: &hands,
        sizes: &[],
        rewards: Some(&rewards),
        fortune: Some(&wins),
    })
}

#[test]
fn our_hands_their_all_in_evs_and_the_fortune_wins() {
    let files: Vec<PathBuf> = AOF_FILES.iter().map(|f| corpus_file(f)).collect();
    let (store, _dir) = store_with("aof-me", &files);
    let reader = store.reader();
    let writer = store.writer().expect("writer");

    // Our hands, oldest first, each with our decision where we had one.
    let low = reader.aof_me_hands("0.25/0.5 USD", None).expect("hands");
    let high = reader.aof_me_hands("1/2 USD", None).expect("hands");
    assert_eq!((low.len(), high.len()), (8, 4));
    assert!(low.windows(2).all(|w| w[0].played_at <= w[1].played_at));
    let four = reader.aof_me_hands("0.25/0.5 USD", Some(4)).expect("hands");
    let three = reader.aof_me_hands("0.25/0.5 USD", Some(3)).expect("hands");
    assert_eq!(four.len() + three.len(), 8);
    assert!(four.iter().all(|h| h.players == 4));
    // One hand's facts (aof.rs holds the same hand): we jammed the button
    // and won $8.
    let one = low
        .iter()
        .find(|h| h.hand_key == "ggpoker:AF1398802403")
        .expect("the hand");
    let d = one.decision.as_ref().expect("our decision");
    assert_eq!((d.node.as_str(), d.jam, one.hero_net), ("F", true, 800));

    // The all-in EVs: computed once, then read from the cache.
    let mut hands = reader.aof_me_hands("1/2 USD", None).expect("hands");
    let first = aof_fill_all_in_evs(reader, Some(&writer), "1/2 USD", &mut hands).expect("fill");
    assert_eq!((first.hands, first.cached, first.computed), (2, 0, 2));
    assert!(
        hands
            .iter()
            .filter(|h| h.all_in_showdown())
            .all(|h| h.all_in_ev.is_some_and(|e| e.exact))
    );
    let mut again = reader.aof_me_hands("1/2 USD", None).expect("hands");
    let second = aof_fill_all_in_evs(reader, Some(&writer), "1/2 USD", &mut again).expect("fill");
    assert_eq!((second.hands, second.cached, second.computed), (2, 2, 0));
    assert_eq!(again, hands);
    let cached = reader
        .aof_result(EQUITY_KIND, "1/2 USD", 0)
        .expect("read")
        .expect("cached");
    assert_eq!(cached.table_version, rail_aof::me::EQUITY_VERSION);
    assert_eq!(
        cached.data_mark,
        reader.aof_stake_mark("1/2 USD").expect("mark")
    );
    // Without a writer nothing is kept, the EVs are still filled.
    let mut low_hands = reader.aof_me_hands("0.25/0.5 USD", None).expect("hands");
    let fill = aof_fill_all_in_evs(reader, None, "0.25/0.5 USD", &mut low_hands).expect("fill");
    assert_eq!((fill.hands, fill.computed), (3, 3));
    assert!(
        reader
            .aof_result(EQUITY_KIND, "0.25/0.5 USD", 0)
            .expect("read")
            .is_none()
    );

    // Fortune wins: entered, listed newest first, deleted.
    let day = one.played_at.expect("time").div_euclid(86_400_000) * 86_400_000;
    let a = writer
        .aof_fortune_add(day, 120, "0.25/0.5 USD", Some("  mega? no ".into()))
        .expect("add");
    let b = writer
        .aof_fortune_add(day + 1, 280, "0.25/0.5 USD", Some("   ".into()))
        .expect("add");
    let c = writer
        .aof_fortune_add(day, 50, "1/2 USD", None)
        .expect("add");
    assert_eq!(
        (a.currency.as_str(), a.note.as_deref(), b.note.as_deref()),
        ("USD", Some("mega? no"), None)
    );
    assert!(
        writer
            .aof_fortune_add(day, 0, "0.25/0.5 USD", None)
            .is_err()
    );
    assert!(
        writer
            .aof_fortune_add(day, 10, "half a dollar", None)
            .is_err()
    );
    let listed = reader.aof_fortune(Some("0.25/0.5 USD")).expect("list");
    assert_eq!(
        listed.iter().map(|r| r.id).collect::<Vec<_>>(),
        [b.id, a.id]
    );
    assert_eq!(reader.aof_fortune(None).expect("list").len(), 3);

    // The report: net − fees + entered Fortune is the balance.
    let r = stake_report(&store, "0.25/0.5 USD");
    let net: i64 = low.iter().map(|h| h.hero_net).sum();
    assert_eq!(r.results.hands, 8);
    assert_eq!(r.results.net.cents, net);
    // nl50: 0.14 bb = 7 cents a hand.
    assert_eq!(r.results.fees.map(|m| m.cents), Some(8 * 7));
    assert_eq!(r.results.fortune.entered.map(|m| m.cents), Some(400));
    assert_eq!(r.results.balance.map(|m| m.cents), Some(net - 56 + 400));
    assert_eq!(r.results.all_in_showdowns, 3);
    assert_eq!(r.sessions.iter().map(|s| s.results.hands).sum::<u64>(), 8);
    assert_eq!(r.series.winnings.last().copied(), Some(net));

    assert!(writer.aof_fortune_delete(a.id).expect("delete"));
    assert!(!writer.aof_fortune_delete(a.id).expect("delete"));
    let r = stake_report(&store, "0.25/0.5 USD");
    assert_eq!(r.results.fortune.entered.map(|m| m.cents), Some(280));
    assert!(writer.aof_fortune_delete(c.id).expect("delete"));
}

/// `AOF_ME_EXPECT`'s `name=cents` pairs.
fn expected(spec: &str, name: &str) -> i64 {
    spec.split(',')
        .find_map(|pair| {
            let (k, v) = pair.split_once('=')?;
            (k.trim() == name).then(|| v.trim().parse().ok()).flatten()
        })
        .unwrap_or_else(|| panic!("AOF_ME_EXPECT has no {name}"))
}

fn dollars(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "+" };
    format!("{sign}${}.{:02}", cents.abs() / 100, cents.abs() % 100)
}

#[test]
fn a_real_session_reconciles_with_the_balance() {
    let Ok(folder) = std::env::var("AOF_ME_SESSION") else {
        return;
    };
    let fortune: i64 = std::env::var("AOF_ME_FORTUNE_CENTS")
        .expect("AOF_ME_FORTUNE_CENTS")
        .parse()
        .expect("cents");
    let expect = std::env::var("AOF_ME_EXPECT").expect("AOF_ME_EXPECT");
    let stake = std::env::var("AOF_ME_STAKE").unwrap_or_else(|_| "0.5/1 USD".to_owned());
    let mut files: Vec<PathBuf> = std::fs::read_dir(Path::new(&folder))
        .expect("folder")
        .map(|entry| entry.expect("entry").path())
        .filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt")))
        .collect();
    files.sort();
    let (store, dir) = store_with("aof-me-session", &files);
    let started = std::time::Instant::now();
    let first = stake_report(&store, &stake);
    let cold = started.elapsed();
    let day = first
        .sessions
        .first()
        .and_then(|s| s.start)
        .expect("a session")
        .div_euclid(86_400_000)
        * 86_400_000;
    // The Fortune won that day, entered with its date.
    store
        .writer()
        .expect("writer")
        .aof_fortune_add(day, fortune, &stake, None)
        .expect("add");
    let started = std::time::Instant::now();
    let r = stake_report(&store, &stake);
    let warm = started.elapsed();
    let x = &r.results;
    let cents = |m: Option<rail_aof::me::Money>| m.map_or(0, |m| m.cents);
    println!(
        "{} files, {} hands at {stake}: report {cold:?} with the all-in EVs computed, {warm:?} cached",
        files.len(),
        x.hands
    );
    println!(
        "  net {} - fees {} ({} hands x {}) + Fortune entered {} + Jackpot {} = balance {}",
        dollars(x.net.cents),
        dollars(cents(x.fees)),
        x.hands,
        dollars(cents(x.fee_per_hand)),
        dollars(cents(x.fortune.entered)),
        dollars(cents(x.jackpot.value)),
        dollars(cents(x.balance))
    );
    println!(
        "  balance + leaderboard {} ({} points) + rakeback {} = after everything {} (with Fortune expected, {} for {} all-ins: {})",
        dollars(cents(x.leaderboard.value)),
        x.leaderboard.points,
        dollars(cents(x.rakeback)),
        dollars(cents(x.after_everything.entered)),
        dollars(cents(x.fortune.expected)),
        x.all_ins,
        dollars(cents(x.after_everything.expected))
    );
    println!(
        "  all-in EV {} ({} all-in showdowns, {} exact); showdown {} / non-showdown {}; {} sessions",
        dollars(x.all_in_ev.cents),
        x.all_in_showdowns,
        x.equity_exact,
        dollars(x.showdown.cents),
        dollars(x.non_showdown.cents),
        r.sessions.len()
    );
    for s in &r.sessions {
        println!(
            "    session: {} hands, net {}, all-in EV {}, fees {}, Fortune {}, after everything {}",
            s.results.hands,
            dollars(s.results.net.cents),
            dollars(s.results.all_in_ev.cents),
            dollars(cents(s.results.fees)),
            dollars(cents(s.results.fortune.entered)),
            dollars(cents(s.results.after_everything.entered))
        );
    }
    let balance = cents(x.balance);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(
        x.hands,
        u64::try_from(expected(&expect, "hands")).expect("hands")
    );
    assert_eq!(x.net.cents, expected(&expect, "net"));
    assert_eq!(cents(x.fees), expected(&expect, "fees"));
    assert_eq!(cents(x.fortune.entered), fortune);
    assert_eq!(balance, expected(&expect, "balance"));
    assert_eq!(
        balance,
        x.net.cents - cents(x.fees) + cents(x.fortune.entered) + cents(x.jackpot.value)
    );
    assert_eq!(
        cents(x.after_everything.entered),
        balance + cents(x.leaderboard.value) + cents(x.rakeback)
    );
    let per_session: i64 = r.sessions.iter().map(|s| cents(s.results.balance)).sum();
    assert_eq!(per_session, balance, "the sessions add up to the balance");
}
