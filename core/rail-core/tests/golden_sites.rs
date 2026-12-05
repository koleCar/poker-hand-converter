//! The Rust pipeline against the TypeScript oracle, site by site
//! (docs/RAIL-PLAN.md R0.5 onwards). Each parser step adds one line here; the
//! harness is `tests/golden/mod.rs`.

mod golden;

use golden::Selection;

/// The 24 files no TypeScript parser claims (the Boss Media and Merge
/// samples, which have no parser, plus one Winamax and one Full Tilt
/// fragment) are refused whole as `unknown-site`, with the same message,
/// stage and fingerprint (sha-256 of the decoded file with JavaScript's `\s`
/// collapsed).
/// They must stay unclaimed as parsers are added.
#[test]
fn unrecognised_files_are_refused_whole() {
    let report = golden::check(Selection::Unrecognised);
    assert_eq!(
        report.files, 24,
        "the set of unrecognised corpus files changed"
    );
    assert_eq!(report.refusals, 24);
    assert_eq!(report.hands, 0);
}

/// The harness itself: a golden that differs in one field is caught, at the
/// right path.
#[test]
fn the_harness_reports_a_changed_field() {
    let (path, mut golden) = golden::goldens()
        .into_iter()
        .find(|(_, golden)| golden["detected"]["top"].is_null())
        .expect("an unrecognised file");
    golden["refusals"][0]["fingerprint"] = "0".repeat(64).into();
    golden["stats"]["total"] = 2.into();
    let mut report = golden::Report::default();
    let paths = golden::compare_file(&path, golden, &mut report).expect_err("must differ");
    assert_eq!(paths.len(), 2, "{paths:?}");
    assert!(
        paths[0].starts_with("$.refusals[0].fingerprint: expected \"000"),
        "{paths:?}"
    );
    assert!(
        paths[1].starts_with("$.stats.total: expected 2, got 1"),
        "{paths:?}"
    );
}

/// `standard` (R0.6): our own text read back - the `gg-hh/` reference files,
/// their copies under `fixtures/samples/ggpoker/` and the stats fixtures.
/// Detection, chunks, every hand's PHF, standard text and warnings, the
/// per-file text, refusals and stats. Since R0.7a the ranking is compared
/// whole: `ggpoker`'s 0.86 under `standard`'s 0.9 on all 38 of these files,
/// which all carry a GG fee line. GG's AoF Omaha sample left this set when
/// `ggpoker` began claiming the `AF` prefix.
#[test]
fn standard() {
    let report = golden::check(Selection::Parsers(&["standard"]));
    assert_eq!(report.files, 38, "the set of files `standard` wins changed");
    assert_eq!(report.hands, 880);
    assert_eq!(report.refusals, 0);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `pokerstars` (R0.7a): PokerStars cash, Zoom, Home Games, play money,
/// tournaments, hi/lo, run-it-twice; refusals for stud, razz, badugi, stud
/// hi/lo and a cancelled hand.
#[test]
fn pokerstars() {
    let report = golden::check(Selection::Parsers(&["pokerstars"]));
    assert_eq!(
        report.files, 45,
        "the set of files `pokerstars` wins changed"
    );
    assert_eq!(report.hands, 108);
    assert_eq!(report.refusals, 5);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `ggpoker` (R0.7a): the GG samples `standard` does not win - tournaments,
/// Omaha, PLO-5, short deck, Rush & Cash, straddles, cash drops, all-in
/// insurance, run-it-twice, All-in or Fold; two `unseated-actor` refusals and
/// the `unsupported-format` refusal of the AoF Omaha sample's
/// `*** PREFLOP ***` layout.
#[test]
fn ggpoker() {
    let report = golden::check(Selection::Parsers(&["ggpoker"]));
    assert_eq!(report.files, 28, "the set of files `ggpoker` wins changed");
    assert_eq!(report.hands, 227);
    assert_eq!(report.refusals, 3);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// Whole-file detection over the entire corpus (562 files), restricted to the
/// parsers ported so far: every ported parser scores every file exactly as
/// the golden ranking says - claiming no file of a site not yet ported, and
/// ranked in the same order. This is what kept the files of later sites from
/// being misrouted as their parsers arrived; since R0.10d the registry is
/// complete and the ranking is compared whole.
#[test]
fn ported_parsers_rank_every_corpus_file_as_the_goldens_do() {
    let registry = rail_core::parsers::builtin();
    let mut files = 0;
    let mut problems = Vec::new();
    for (path, golden) in golden::goldens() {
        let bytes = golden::input_bytes(&path, &golden);
        let decoded = rail_core::decode::decode_source(&bytes);
        if decoded.problem.is_some() {
            continue;
        }
        files += 1;
        let expected: Vec<(String, u64)> = golden["detected"]["candidates"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| Some((c["parser"].as_str()?.to_owned(), c["permille"].as_u64()?)))
            .filter(|(id, _)| registry.get(id).is_some())
            .collect();
        let actual: Vec<(String, u64)> = registry
            .detect_site(&decoded.text)
            .iter()
            .map(|c| (c.parser.id().to_owned(), u64::from(c.permille)))
            .collect();
        if expected != actual {
            problems.push(format!("{path}: expected {expected:?}, got {actual:?}"));
        }
    }
    assert!(files > 500, "{files}");
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

/// `weplay` (R0.7b): the `weplay-hh/` exports of both accounts, the WePlay
/// samples and the regression fixtures - cash, tournaments, bomb pots,
/// straddles, run-it-twice, hidden `##` cards, dead small blinds; refusals
/// for an uncalled bet over the commitment, a ghost ante, Omaha, a zero-stack
/// actor, and two hands the validator refuses (`chip-mismatch`, one of them
/// a short all-in small blind whose export misstates the pot); short all-in
/// blinds and calls are hands.
#[test]
fn weplay() {
    let report = golden::check(Selection::Parsers(&["weplay"]));
    assert_eq!(report.files, 131, "the set of files `weplay` wins changed");
    assert_eq!(report.hands, 6817);
    assert_eq!(report.refusals, 8);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `coinpoker` (R0.7b): the 16 CoinPoker samples - USDT cash, MTT, PKO,
/// satellite, freeroll, straddle, the all-in raise without `to`, dead blinds,
/// a side pot; one refusal (`hand-cancelled`).
#[test]
fn coinpoker() {
    let report = golden::check(Selection::Parsers(&["coinpoker"]));
    assert_eq!(
        report.files, 16,
        "the set of files `coinpoker` wins changed"
    );
    assert_eq!(report.hands, 21);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `partypoker` (R0.8): NL, PL and FL Hold'em, PL Omaha, the `PL Omaha
/// Hi-Lo` split pot with partypoker's own `wins Lo (...)`, dead blinds,
/// sit-outs, timebank lines, a five-hand file; one refusal (`no-winner`, a
/// hand cut off before it was settled).
#[test]
fn partypoker() {
    let report = golden::check(Selection::Parsers(&["partypoker"]));
    assert_eq!(
        report.files, 15,
        "the set of files `partypoker` wins changed"
    );
    assert_eq!(report.hands, 18);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `888poker` (R0.8): 888poker, LuckyAcePoker and Cassava skins - NL and FL
/// Hold'em, NL Omaha, `Pot Limit OmahaHL` (a scoop, a pot with no low), a
/// dead blind, thousands separators; one refusal (`truncated-hand`).
#[test]
fn poker888() {
    let report = golden::check(Selection::Parsers(&["888poker"]));
    assert_eq!(report.files, 14, "the set of files `888poker` wins changed");
    assert_eq!(report.hands, 13);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `pokerbros` (R0.8): the one hand in both converter dialects - the party
/// dialect (derived pot and rake, the hero mis-attribution, the 12-hour
/// clock) and the PokerStars dialect (the button on an empty seat).
#[test]
fn pokerbros() {
    let report = golden::check(Selection::Parsers(&["pokerbros"]));
    assert_eq!(report.files, 2, "the set of files `pokerbros` wins changed");
    assert_eq!(report.hands, 2);
    assert_eq!(report.refusals, 0);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `ipoker` (R0.9): the iPoker XML samples - PL Omaha (EUR, GBP), a hand
/// whose hero is masked, antes, the single-line and data-miner variants, a
/// concatenated miner export, a ten-hand session, fixed-limit Hold'em,
/// heads-up tables; one refusal (`unseated-actor`, the truncated file with
/// an action by a player it never seated). Every hand's `meta.rawText` is
/// the session the split assembles.
#[test]
fn ipoker() {
    let report = golden::check(Selection::Parsers(&["ipoker"]));
    assert_eq!(report.files, 15, "the set of files `ipoker` wins changed");
    assert_eq!(report.hands, 26);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `microgaming` (R0.9): NL and FL Hold'em, PL Omaha, `Omaha H/L` split
/// pots, an all-in with `MoneyReturned`, a 3-bet, the bad-beat jackpot drop
/// and a disconnect, a full ring, a seat sitting out, a ten-hand file, show
/// and muck at showdown.
#[test]
fn microgaming() {
    let report = golden::check(Selection::Parsers(&["microgaming"]));
    assert_eq!(
        report.files, 12,
        "the set of files `microgaming` wins changed"
    );
    assert_eq!(report.hands, 21);
    assert_eq!(report.refusals, 0);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `winamax` (R0.10a): the `hhsmithy-corpus` cash hands - NL and PL Omaha,
/// 3-bets, all-ins with a showdown, heads-up and 6-max tables, a ten-hand
/// file, a hero without hole cards, the Windows-1252 euro files (decoded by
/// the app, so they convert); one refusal (`board-mismatch`, the street file
/// whose markers and summary deal different flops). The negative fragment
/// stays unclaimed (`unrecognised_files_are_refused_whole`).
#[test]
fn winamax() {
    let report = golden::check(Selection::Parsers(&["winamax"]));
    assert_eq!(report.files, 26, "the set of files `winamax` wins changed");
    assert_eq!(report.hands, 34);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `chico` (R0.10a): BetOnline, PayNoRake, ActionPoker and Gear Poker - cash,
/// play money, tournaments, `post dead` / `post now`, zero antes, run-outs
/// from the summary board, best-five shown cards; the four-card Omaha file
/// headed `Hold'em Pot Limit` (4 hands, 13 refused `rake-mismatch`); refusals
/// for an unknown player, a 3-way all-in without its side pot, a truncated
/// hand, a dead stack's unnamed seat, two players in one seat, and the
/// validator's `negative-stack`.
#[test]
fn chico() {
    let report = golden::check(Selection::Parsers(&["chico"]));
    assert_eq!(report.files, 16, "the set of files `chico` wins changed");
    assert_eq!(report.hands, 48);
    assert_eq!(report.refusals, 20);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `ignition` (R0.10b): Ignition, Bovada and Bodog, 2012-2022 - cash, Zone
/// Poker, tournaments with stale level blinds, `[MVS]` headers with their
/// per-seat hashes, a lone live ante, dead buttons and dead small blinds,
/// the 2012 exports without street markers (streets recovered from betting
/// closure), four-card Omaha and Omaha Hi/Lo with the summary's `HI` / `LOW`
/// totals; refusals for stud (high and hi/lo) and two spliced hands.
#[test]
fn ignition() {
    let report = golden::check(Selection::Parsers(&["ignition"]));
    assert_eq!(report.files, 56, "the set of files `ignition` wins changed");
    assert_eq!(report.hands, 96);
    assert_eq!(report.refusals, 12);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `acrwpn` (R0.10b): all three WPN dialects - legacy (increment raises,
/// the `Bets:` column cross-check, `Collects:` totals, unprinted jackpot
/// drops, the UTF-16LE files), modern and the data-mined numeric ids -,
/// four-card Omaha and Six Plus Hold'em; refusals for Omaha Hi/Lo, stud,
/// run-it-twice, lost names, cancelled hands and a truncated summary.
#[test]
fn acrwpn() {
    let report = golden::check(Selection::Parsers(&["acrwpn"]));
    assert_eq!(report.files, 76, "the set of files `acrwpn` wins changed");
    assert_eq!(report.hands, 144);
    assert_eq!(report.refusals, 25);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `fulltilt` (R0.10c): both header generations (2011 and 2014), the
/// `of`-phrased uncalled return, `and is capped`, run-it-twice with its
/// numbered markers and per-runout SUMMARY blocks, fixed-limit blinds from
/// what was posted, a seat sitting out, table chat, a ten-hand file, PL Omaha
/// Hi and both Omaha H/L tables with the room's own `high` / `low` labels;
/// one refusal (`no-seat-block`, the summary-only fragment). The headerless
/// fragment stays unclaimed (`unrecognised_files_are_refused_whole`).
#[test]
fn fulltilt() {
    let report = golden::check(Selection::Parsers(&["fulltilt"]));
    assert_eq!(report.files, 13, "the set of files `fulltilt` wins changed");
    assert_eq!(report.hands, 21);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `runitonce` (R0.10c): the cash hand with Splash The Pot (house money and
/// the inflated uncalled return), the 3-max tournament hand (a name and no
/// level, `[hero]`, `*** SHOWDOWN ***`, the uncalled return hoisted above the
/// showdown), the Omaha splash hand refused `unsupported-variant`, and the
/// tournament summary file claimed with no hands.
#[test]
fn runitonce() {
    let report = golden::check(Selection::Parsers(&["runitonce"]));
    assert_eq!(report.files, 4, "the set of files `runitonce` wins changed");
    assert_eq!(report.hands, 2);
    assert_eq!(report.refusals, 2);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `ongame` (R0.10d): NL and FL Hold'em, Omaha (a showdown and a pot-limit
/// table), the increment-then-total raise, the all-in whose uncalled return
/// the room never prints, a name that looks like a street separator, the
/// euro table, heads-up, a full ring, a ten-hand session and the Italian
/// skin; one refusal (`unsupported-hi-lo`, the `OMAHA_HI_LO` table). Every
/// sample opens with a UTF-8 BOM.
#[test]
fn ongame() {
    let report = golden::check(Selection::Parsers(&["ongame"]));
    assert_eq!(report.files, 13, "the set of files `ongame` wins changed");
    assert_eq!(report.hands, 21);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `entraction` (R0.10d): NL, FL and PL Hold'em, PL Omaha, the one
/// five-card Omaha hand, three of the four Omaha Hi/Lo files with their
/// halves from the cards, `Payback` against the derived return, cumulative
/// boards, `Game ended` with its GMT offset, heads-up with the big blind
/// printed first, a full ring, a ten-hand file; one refusal - the
/// validator's `hi-lo-payout-contradiction` on `07-allin-showdown.txt`,
/// which shares its hand number with `08-euro-table.txt` but not its cards.
/// Every sample opens with a UTF-8 BOM.
#[test]
fn entraction() {
    let report = golden::check(Selection::Parsers(&["entraction"]));
    assert_eq!(
        report.files, 13,
        "the set of files `entraction` wins changed"
    );
    assert_eq!(report.hands, 21);
    assert_eq!(report.refusals, 1);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// `unibet` (R0.10d): both header generations - the 2021 Banzai hand in
/// UTF-8 and in Windows-1252 (decoded by the app, so it converts; the
/// TypeScript suite's UTF-8 reading is refused `lossy-encoding`), the 2026
/// PL Omaha cash file and the 2026 tournament (session token stripped,
/// chips, the rewritten tournament header, `Total prize`); refusals
/// `no-winner` (the PLO hand Unibet printed without a `wins` line) and
/// `tournament-summary`.
#[test]
fn unibet() {
    let report = golden::check(Selection::Parsers(&["unibet"]));
    assert_eq!(report.files, 5, "the set of files `unibet` wins changed");
    assert_eq!(report.hands, 4);
    assert_eq!(report.refusals, 2);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}

/// The Phase 0 exit check, minus WASM (R0.13): with all 19 parsers ported,
/// the whole Rust pipeline over every corpus file - decoding, detection with
/// the complete registry, splitting, every hand's PHF, standard text and
/// warnings, the per-file text, every refusal with its stage, reason,
/// message and fingerprint, and the stats - equals the TypeScript goldens.
#[test]
fn every_corpus_file_matches_its_golden() {
    let report = golden::check(Selection::All);
    assert_eq!(report.files, 562, "the corpus changed");
    assert_eq!(report.hands, 8524);
    assert_eq!(report.refusals, 109);
    assert_eq!(report.pending_text_hashes, 0);
    assert_eq!(report.unported_candidates, 0);
}
