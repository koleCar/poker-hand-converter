/**
 * GGPoker parser, driven over the whole reference corpus.
 *
 * The ground truth is `gg-hh/` - 431 real hands from the GG client - plus
 * `fixtures/samples/ggpoker/` files 01-32, which are real and byte-verified,
 * and 36-38, real All-in or Fold exports with the player names replaced.
 * Because GG's export is the same grammar this project's standard text was
 * modelled on, the strongest check available is *parity*: on the cash dialect
 * this parser and `parseStandardHand` must produce the same PHF for the same
 * bytes, and `toStandardText` must give the source text back byte for byte.
 *
 * There are no skin fixtures. The skins were investigated and the answer is
 * that only GGPoker itself can be vouched for - see the header of
 * `parsers/ggpoker.ts`.
 */

import { beforeAll, describe, expect, it } from "vitest";

import {
  convertAny,
  detectSite,
  getParser,
  ggpokerParser,
  pokerstarsParser,
} from "../../web/src/lib/parsers/index.js";
import { ParseSkip } from "../../web/src/lib/phf/detect.js";
import { parseStandardHand, toStandardText } from "../../web/src/lib/phf/serialize.js";
import { toDisplayNumber, type PhfAction, type PhfHand } from "../../web/src/lib/phf/types.js";
import { validateHand } from "../../web/src/lib/phf/validate.js";
import { buildReplay } from "../../web/src/lib/replay.js";
import {
  FOREIGN_SITES,
  ggCorpusFiles,
  ownFixtures,
  sampleFiles,
} from "./support/psggCorpus.js";
import { allInvariants, roundTripsThroughStandardText } from "./support/psggInvariants.js";

const CTX = { sourceFilename: null, options: {} };

/**
 * Fixtures whose provenance does not support asserting on them.
 *
 * `fixtures/samples/ggpoker/` files 01-32 are real and byte-verified. 33-35 are
 * fpdb-3's own *unit-test* fixtures rather than captured exports, and
 * `SOURCES.md` marks them unverified: one puts the `TM` tournament prefix on a
 * plain cash hand, one uses transparently sequential fake anonymisation ids
 * (`1a2b3c4d`, `2b3c4d5e`, ...) and a `X: collected` colon nothing else in the
 * corpus writes, and one carries a `*** PREFLOP ***` marker seen nowhere else.
 * Hardening a grammar against a hand-written test fixture is how a parser
 * acquires rules the real site never emits, so they are excluded from the
 * assertions and exercised only as "must not crash" input. 36-38 are real
 * again: All-in or Fold hands from the GG client, excerpted and anonymised but
 * otherwise as exported.
 *
 * The numbering has a gap at 20: that fixture was empty in the fpdb-3
 * repository itself, so it was deleted rather than carried as a stub.
 */
const UNVERIFIED = /^(?:33|34|35)-/;

/** `gg-hh/` plus the verified GGPoker samples. */
const ALL_FILES = [...ggCorpusFiles(), ...sampleFiles("ggpoker"), ...ownFixtures("ggpoker")];
const FILES = ALL_FILES.filter((file) => !UNVERIFIED.test(file.name));

interface Parsed {
  file: string;
  raw: string;
  hand: PhfHand | null;
  skip: ParseSkip | null;
}

const PARSED: Parsed[] = FILES.flatMap((file) =>
  ggpokerParser.splitHands(file.text).map((chunk): Parsed => {
    try {
      return { file: file.name, raw: chunk, hand: ggpokerParser.parseHand(chunk, CTX), skip: null };
    } catch (error) {
      return {
        file: file.name,
        raw: chunk,
        hand: null,
        skip: error instanceof ParseSkip ? error : null,
      };
    }
  }),
);
const HANDS = PARSED.filter((entry) => entry.hand).map((entry) => entry.hand!);

function handById(id: string): PhfHand {
  const hand = HANDS.find((entry) => entry.meta.handId === id);
  if (!hand) {
    throw new Error(`hand ${id} is not in the corpus`);
  }
  return hand;
}

describe("GGPoker detection", () => {
  it.each(FILES.map((file) => [file.relativePath, file] as const))(
    "%s is recognised as GG",
    (_name, file) => {
      expect(ggpokerParser.detect(file.text)).toBeGreaterThanOrEqual(0.86);
    },
  );

  it("never crashes on the unverified fpdb-3 unit-test fixtures", () => {
    // Not asserted on - see `UNVERIFIED` - but they still have to be safe input.
    for (const file of ALL_FILES.filter((entry) => UNVERIFIED.test(entry.name))) {
      expect(() => ggpokerParser.detect(file.text)).not.toThrow();
      for (const chunk of ggpokerParser.splitHands(file.text)) {
        try {
          ggpokerParser.parseHand(chunk, CTX);
        } catch (error) {
          // A refusal is fine; an unhandled crash is not.
          expect(error).toBeInstanceOf(ParseSkip);
        }
      }
    }
  });

  it("yields the plain cash dialect to the standard parser", () => {
    // `parsers/standard.ts` was written against this exact corpus and claims
    // `Poker Hand #` at 0.9. Outranking it here would silently re-route every
    // stored GG hand through a second implementation for no gain, so the plain
    // dialect is deliberately claimed at 0.86.
    for (const file of ggCorpusFiles()) {
      expect(ggpokerParser.detect(file.text)).toBe(0.86);
      expect(detectSite(file.text)[0]?.parser.id).toBe("standard");
    }
  });

  it("outranks the standard parser on GG products it cannot read", () => {
    const rushAndCash = [
      "Poker Hand #RC2600000001: Hold'em No Limit ($0.05/$0.1) - 2026/03/01 10:00:00",
      "Table 'Rush & Cash 40' 6-max Seat #1 is the button",
    ].join("\n");
    expect(ggpokerParser.detect(rushAndCash)).toBe(0.95);
    expect(detectSite(rushAndCash)[0]?.parser.id).toBe("ggpoker");
  });

  it.each(FOREIGN_SITES.map((site) => [site] as const))(
    "does not claim a single file from fixtures/samples/%s",
    (site) => {
      const claimed = sampleFiles(site).filter((file) => ggpokerParser.detect(file.text) > 0);
      expect(claimed.map((file) => file.relativePath)).toEqual([]);
    },
  );

  it("does not claim PokerStars, even when the file looks GG shaped", () => {
    for (const file of sampleFiles("pokerstars")) {
      expect(ggpokerParser.detect(file.text)).toBe(0);
    }
  });

  it("never throws, whatever it is handed", () => {
    for (const text of ["", "hello", " ", "Poker Hand #", "GG"]) {
      expect(() => ggpokerParser.detect(text)).not.toThrow();
    }
  });
});

describe("GGPoker corpus", () => {
  it("has the whole reference corpus to work with", () => {
    expect(HANDS.length).toBeGreaterThanOrEqual(431);
  });

  it("converts every hand, or refuses it with a machine readable reason", () => {
    const crashed = PARSED.filter((entry) => !entry.hand && !entry.skip);
    expect(crashed.map((entry) => entry.file)).toEqual([]);
  });

  it("emits no hand the validator rejects", () => {
    const problems = HANDS.flatMap((hand) => {
      const report = validateHand(hand);
      return report.ok
        ? []
        : [`${hand.meta.handId}: ${report.errors.map((error) => error.code).join(",")}`];
    });
    expect(problems).toEqual([]);
  });

  it("understands every line it is given", () => {
    const problems = HANDS.flatMap((hand) =>
      hand.meta.warnings
        .filter((warning) => warning.code.startsWith("unknown"))
        .map((warning) => `${hand.meta.handId} line ${warning.line}: ${warning.message}`),
    );
    expect(problems).toEqual([]);
  });

  it("holds every invariant on every hand", () => {
    const problems = HANDS.flatMap((hand) => allInvariants(hand));
    expect(problems.slice(0, 10)).toEqual([]);
  });

  it("re-serializes every hand byte for byte", () => {
    // GG's text *is* the standard text, so this is an exact equality rather
    // than the semantic comparison the other rooms get. Holdem Manager import
    // is byte sensitive and this is what protects it.
    //
    // ONE ACCEPTED DIFFERENCE: `all-in insurance`.
    //
    // The two insurance lines are a side bet settled with GG outside the pot.
    // The parser deliberately does not turn them into actions - doing so would
    // put one product's money into another product's arithmetic - and records
    // each as an `all-in-insurance` warning instead, so the standard text comes
    // back without them. The pot, the stacks and the results are unaffected,
    // and no tracker reads the lines anyway.
    //
    // It surfaced here only when the Omaha lock lifted: the corpus's single
    // real insurance hand is a PLO hand, and the Hold'em test for the same
    // behaviour further down is built from a synthetic hand that never round
    // trips. The exception is written as "the diff is exactly the insurance
    // lines" rather than "skip this hand", so it cannot quietly grow.
    const problems: string[] = [];
    for (const entry of PARSED) {
      if (!entry.hand) {
        continue;
      }
      const expected = entry.raw
        .trim()
        .split("\n")
        .filter((line) => !/: (?:get an all-in insurance|pay premium of all-in insurance)\b/.test(line))
        .join("\n");
      if (toStandardText(entry.hand).trim() !== expected) {
        problems.push(entry.hand.meta.handId);
      }
      const insuranceLines = entry.raw
        .trim()
        .split("\n")
        .filter((line) => /all-in insurance/.test(line)).length;
      const insuranceWarnings = entry.hand.meta.warnings.filter(
        (warning) => warning.code === "all-in-insurance",
      ).length;
      if (insuranceLines !== insuranceWarnings) {
        problems.push(`${entry.hand.meta.handId}: insurance line dropped without a warning`);
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
  });

  it("keeps the flop in the order GG dealt it, even when GG restates it sorted", () => {
    // Fixture 30 prints the same flop two ways in the same hand:
    //
    //   `*** FLOP *** [Ad 7d 9d]`          <- the order it was dealt
    //   `*** TURN *** [7d 9d Ad] [2s]`     <- restated, re-ordered
    //   `Board [7d 9d Ad 2s 4h]`           <- summary, same re-ordering
    //
    // `PhfRunout.flop` holds the deal order, because that is what actually
    // happened at the table and what the replayer animates. The restatement
    // order is not lost either: it is already captured verbatim in
    // `summaryCards`, which is what lets `toStandardText` reproduce both
    // spellings and keeps the hand above byte-exact.
    const hand = handById("TM316262814");
    expect(hand.board.runouts[0].flop).toEqual(["Ad", "7d", "9d"]);
    expect(hand.board.runouts[0].summaryCards).toEqual(["7d", "9d", "Ad", "2s", "4h"]);
    // Same three cards either way; only the print order ever differed.
    expect([...hand.board.runouts[0].flop!].sort()).toEqual(
      hand.board.runouts[0].summaryCards!.slice(0, 3).sort(),
    );
    expect(allInvariants(hand)).toEqual([]);
  });

  it("agrees with the standard parser on every cash hand", () => {
    // Two independent readers of the same bytes; a disagreement is a bug in one
    // of them and this is the cheapest way to find out which.
    //
    // Cash only, because the two readers are not *meant* to agree on
    // tournaments: `standard`'s header grammar is PokerStars' `Level VII
    // (75/150)` with no tournament name, and GG writes
    // `Daily Special $250 Hold'em No Limit - Level2 (60/120)`. `standard` falls
    // through to its cash branch on those and produces a hand with no
    // tournament block at all - which is precisely the gap this parser exists
    // to close, and is checked directly further down rather than here.
    const project = (hand: PhfHand) =>
      JSON.stringify({
        actions: hand.actions.map((a) => [a.street, a.type, a.amount, a.streetTotal, a.player, a.runoutIndex]),
        players: hand.players.map((p) => [p.seat, p.name, p.startingStack, p.holeCards]),
        pot: hand.results.totalPot,
        fees: hand.results.fees,
        board: hand.board,
      });
    const problems: string[] = [];
    let compared = 0;
    for (const entry of PARSED) {
      if (!entry.hand || entry.hand.tournament) {
        continue;
      }
      compared += 1;
      const standard = parseStandardHand(entry.raw, {
        siteId: "standard",
        siteName: "standard",
        originalFilename: null,
      });
      if (!standard || project(entry.hand) !== project(standard)) {
        problems.push(entry.hand.meta.handId);
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
    expect(compared).toBeGreaterThan(400);
  });

  it("reads every GG tournament header, including the hardest one in the corpus", () => {
    // The hardest is fixture 30, whose *name* contains the phrase
    // "No Limit Hold'em" and a second money amount:
    //
    //   `Tournament #9364957, WSOP #77: $5,000 No Limit Hold'em Main Event [Flight W], $25M GTD Hold'em No Limit - Level10 (1,000/2,000)`
    //
    // Splitting it on the first money token puts most of the name into the game
    // label. Matching the game label from the *end* - it is a closed vocabulary
    // and always sits last - gets both right. The generic reader used to fail
    // this and has since adopted the same approach (`GAME_LABEL_EXACT` in
    // `phf/serialize.ts`), so the two now agree; the assertion below is kept
    // pointing at the header that proved the rule.
    const tournaments = PARSED.filter((entry) => entry.hand?.tournament);
    expect(tournaments.length).toBeGreaterThan(50);
    for (const entry of tournaments) {
      // The label is the tail of the header and is a closed vocabulary; the
      // point of the assertion is that none of the tournament *name* leaked
      // into it. Omaha is in the vocabulary now that the variant lock lists it.
      expect(entry.hand!.game.label, entry.hand!.meta.handId).toMatch(
        /^(?:Hold'em|Omaha|PLO)/,
      );
      expect(entry.hand!.tournament!.id).toMatch(/^\d+$/);
    }

    const wsop = handById("TM316262814");
    expect(wsop.game.label).toBe("Hold'em No Limit");
    expect(wsop.tournament!.name).toBe(
      "WSOP #77: $5,000 No Limit Hold'em Main Event [Flight W], $25M GTD",
    );
    const standard = parseStandardHand(
      PARSED.find((entry) => entry.hand?.meta.handId === "TM316262814")!.raw,
      { siteId: "standard", siteName: "standard", originalFilename: null },
    );
    expect(standard!.game.label).toBe(wsop.game.label);
  });

  it("still has to win detection on GG hands, for the variant policy", () => {
    // The two readers agree on every hand they both accept, so parsing alone is
    // not the reason GG uploads route here. The reason is what happens to the
    // hands this parser *refuses*: the generic reader has no variant policy,
    // so on the same bytes it emits hands that validate cleanly and would be
    // stored as if they were supported.
    //
    // The verified corpus no longer holds one. Omaha went first, then short
    // deck and the two PLO-5 straddles that restate a street total (#47) - each
    // read once its own files came out clean. What the policy still guards is
    // what the corpus does not hold, and PLO-6 is the product GG really spreads
    // with no fixture behind it.
    expect(PARSED.filter((entry) => !entry.hand).map((entry) => entry.skip?.reason)).toEqual([]);
    expect(PARSED.length).toBeGreaterThan(400);

    const plo6 = [
      "Poker Hand #OM2600000012: PLO-6 ($0.25/$0.5) - 2026/03/01 10:00:00",
      "Table 'PLO6Blue1' 6-max Seat #1 is the button",
      "Seat 1: aaaaaaaa ($50 in chips)",
      "Seat 2: Hero ($50 in chips)",
      "aaaaaaaa: posts small blind $0.25",
      "Hero: posts big blind $0.5",
      "*** HOLE CARDS ***",
      "Dealt to aaaaaaaa ",
      "Dealt to Hero [Ah Kh Qd Jd Tc 9c]",
      "aaaaaaaa: folds",
      "Uncalled bet ($0.25) returned to Hero",
      "*** SHOWDOWN ***",
      "Hero collected $0.5 from pot",
      "*** SUMMARY ***",
      "Total pot $0.5 | Rake $0",
      "Seat 1: aaaaaaaa (button) (small blind) folded before Flop",
      "Seat 2: Hero (big blind) collected ($0.5)",
    ].join("\n");
    const standard = parseStandardHand(plo6, {
      siteId: "standard",
      siteName: "standard",
      originalFilename: null,
    })!;
    // The generic reader would store it...
    expect(standard.game.variant).toBe("omaha6");
    expect(validateHand(standard).ok).toBe(true);
    // ...so GG has to claim it, and refuse it.
    expect(detectSite(plo6)[0]?.parser.id).toBe("ggpoker");
    expect(() => ggpokerParser.parseHand(plo6, CTX)).toThrow(ParseSkip);
  });

  it("replays every hand without a negative stack and pays the pot out", () => {
    const problems: string[] = [];
    for (const hand of HANDS) {
      const frames = buildReplay(hand);
      for (const frame of frames) {
        for (const seat of frame.seats) {
          if (seat.stack < -0.005) {
            problems.push(`${hand.meta.handId}: ${seat.name} at ${seat.stack}`);
          }
        }
      }
      if (hand.results.winners.length === 0) {
        continue;
      }
      const final = frames[frames.length - 1];
      if (final.pot !== 0) {
        problems.push(`${hand.meta.handId}: ${final.pot} left in the pot`);
      }
      const awarded = final.seats.reduce((sum, seat) => sum + seat.winAmount, 0);
      const expected = hand.results.winners.reduce(
        (sum, winner) => sum + toDisplayNumber(winner.amount, hand.game.unit),
        0,
      );
      if (Math.abs(awarded - expected) > 0.011) {
        problems.push(`${hand.meta.handId}: awarded ${awarded} of ${expected}`);
      }
    }
    expect(problems.slice(0, 5)).toEqual([]);
  });

  it("stamps provenance and keeps the hand key equal to the GG id", () => {
    for (const hand of HANDS) {
      expect(hand.meta.siteId).toBe("ggpoker");
      expect(hand.meta.parserVersion).toBe(ggpokerParser.version);
      // Rows stored before this parser existed keyed on the bare GG id, so a
      // re-upload has to dedupe against them.
      expect(hand.meta.handKey).toBe(hand.meta.handId);
    }
  });
});

describe("GGPoker specifics", () => {
  it("names the observer Hero and leaves every villain anonymous", () => {
    const hand = handById("HD2735913251");
    expect(hand.players.find((player) => player.isHero)?.name).toBe("Hero");
    expect(hand.players.filter((player) => player.isHero)).toHaveLength(1);
    // GG anonymises everybody else to eight hex characters.
    for (const player of hand.players) {
      if (!player.isHero) {
        expect(player.name).toMatch(/^[0-9a-f]{8}$/);
      }
    }
  });

  it("keeps a villain's empty deal line apart from their hole cards", () => {
    // GG prints `Dealt to <villain> ` with a trailing space and no cards. That
    // is "dealt in", not "we know the cards", and the summary can still reveal
    // them later; conflating the two breaks the replayer's face-up logic.
    const hand = handById("HD2735913251");
    const villain = hand.players.find((player) => player.name === "d971c0c0")!;
    expect(villain.dealtAnnounced).toBe(true);
    expect(villain.dealtCards).toEqual([]);
    expect(villain.holeCards).toEqual(["3d", "2h"]);
    expect(hand.meta.textStyle.dealtLinesForAllPlayers).toBe(true);
  });

  it("reads a run-it-twice hand as two runouts that share the flop", () => {
    const hand = handById("HD2735913251");
    expect(hand.board.runouts).toHaveLength(2);
    expect(hand.board.runouts[0].flop).toEqual(["3s", "6s", "2d"]);
    // `*** SECOND FLOP ***` was never printed, so the second runout inherits it.
    expect(hand.board.runouts[1].flop).toBeNull();
    expect(hand.board.runouts[1].turn).toBe("5d");
    expect(hand.board.runouts[1].river).toBe("Kh");
    // The SUMMARY only lists the cards that differ; that is faithful output,
    // never data.
    expect(hand.board.runouts[1].summaryCards).toEqual(["5d", "Kh"]);
    expect(hand.meta.textStyle.showdownLabels).toEqual(["FIRST", "SECOND"]);
    expect(hand.meta.textStyle.runItTwiceNote).toBe(true);
    const winners = hand.results.winners;
    expect(winners.map((winner) => winner.runoutIndex)).toEqual([0, 1]);
  });

  it("settles an EV cashout outside the pot", () => {
    const hand = handById("HD2735972142");
    const choose = hand.actions.find((action) => action.type === "cashout-choose")!;
    const pay = hand.actions.find((action) => action.type === "cashout-pay")!;
    expect(choose.amount).toBe(0);
    expect(pay.amount).toBe(0);
    // The events happen on the streets they were printed on, not at showdown.
    expect(choose.street).toBe("turn");
    expect(pay.street).toBe("river");
    // The risk is reported on the seat, and the pot is untouched by it.
    const seat = hand.results.players.find((player) => player.player === "d31522d6")!;
    expect(seat.cashoutRisk).toBe(1900);
    expect(hand.results.totalPot).toBe(8899);
    expect(validateHand(hand).ok).toBe(true);
  });

  it("breaks the fee line out into every column GG reports", () => {
    const hand = handById("HD2735972142");
    expect(hand.results.fees).toEqual({
      rake: 400,
      jackpot: 50,
      bingo: 0,
      fortune: 0,
      tax: 0,
      other: 0,
    });
    // GG deducts the fees from the pot it reports, so the collect is short of it.
    const collected = hand.results.winners.reduce((sum, winner) => sum + winner.amount, 0);
    expect(collected + 450).toBe(hand.results.totalPot);
  });

  it("uses GG's minimal decimal style", () => {
    const hand = handById("HD2735972142");
    expect(hand.meta.textStyle.decimals).toBe("minimal");
  });
});

/**
 * Products `gg-hh/` does not contain.
 *
 * The reference corpus is 6-max NLHE cash only, so the hands below are written
 * from the documented GG grammar rather than harvested. They live in the test
 * file, not in a fixtures directory, so that nobody mistakes them for ground
 * truth.
 */
describe("GGPoker products not covered by the reference corpus", () => {
  // The header is a real one, quoted verbatim from a PokerTracker support
  // thread about GG tournament detection; only the body below it is written.
  // https://www.pokertracker.com/forums/viewtopic.php?p=359068
  const TOURNAMENT = [
    "Poker Hand #TM299841990: Tournament #8205074, Daily Special $55 Hold'em No Limit - Level7 (150/300) - 2020/08/13 16:29:44",
    "Table '5' 9-max Seat #1 is the button",
    "Seat 1: aaaaaaaa (12000 in chips)",
    "Seat 2: bbbbbbbb (9500 in chips)",
    "Seat 3: Hero (30100 in chips)",
    "aaaaaaaa: posts the ante 40",
    "bbbbbbbb: posts the ante 40",
    "Hero: posts the ante 40",
    "bbbbbbbb: posts small blind 150",
    "Hero: posts big blind 300",
    "*** HOLE CARDS ***",
    "Dealt to aaaaaaaa ",
    "Dealt to bbbbbbbb ",
    "Dealt to Hero [Ah Kd]",
    "aaaaaaaa: folds",
    "bbbbbbbb: folds",
    "Uncalled bet (150) returned to Hero",
    "*** SHOWDOWN ***",
    "Hero: doesn't show hand",
    "Hero collected 420 from pot",
    "*** SUMMARY ***",
    "Total pot 420 | Rake 0 | Jackpot 0 | Bingo 0 | Fortune 0 | Tax 0",
    "Seat 1: aaaaaaaa (button) folded before Flop (didn't bet)",
    "Seat 2: bbbbbbbb (small blind) folded before Flop",
    "Seat 3: Hero (big blind) collected (420)",
  ].join("\n");

  it("reads GG's own tournament header, which numbers the level", () => {
    // GG writes `Level7 (150/300)` and, on other builds, `Level3(150/300)`.
    // PokerStars writes `Level VII (150/300)`. The generic reader only knows
    // the roman-numeral-with-a-space form, misses GG's entirely and falls
    // through to its cash branch - which is why this parser has to outrank it
    // on tournaments.
    const hand = ggpokerParser.parseHand(TOURNAMENT, CTX);
    expect(validateHand(hand).ok).toBe(true);
    expect(hand.game.format).toBe("tournament");
    expect(hand.game.unit.minorUnits).toBe(1);
    expect(hand.tournament).toMatchObject({
      id: "8205074",
      // GG puts the tournament name between the id and the game label, where
      // PokerStars prints no name at all. The buy-in is part of the printed
      // name and is kept in it verbatim; `buyIn` carries the parsed number.
      name: "Daily Special $55",
      buyIn: 5500,
      levelLabel: "7",
      levelNumber: 7,
      levelSmallBlind: 150,
      levelBigBlind: 300,
    });
    expect(hand.tournament?.buyInUnit.code).toBe("USD");
    expect(hand.game.anteModel).toBe("posted-per-player");
    expect(allInvariants(hand)).toEqual([]);
    expect(ggpokerParser.detect(TOURNAMENT)).toBe(0.95);
    expect(detectSite(TOURNAMENT)[0]?.parser.id).toBe("ggpoker");
  });

  it("reads the level with no space after the word, which GG also emits", () => {
    const squashed = TOURNAMENT.replace("- Level7 (150/300) -", "- Level7(150/300) -");
    const hand = ggpokerParser.parseHand(squashed, CTX);
    expect(hand.tournament?.levelNumber).toBe(7);
    expect(validateHand(hand).ok).toBe(true);
  });

  it("reads a freeroll buy-in as zero rather than as junk", () => {
    const freeroll = TOURNAMENT.replace(
      "Daily Special $55 Hold'em No Limit",
      "Freeroll Hold'em No Limit",
    );
    const hand = ggpokerParser.parseHand(freeroll, CTX);
    expect(hand.tournament?.buyIn).toBe(0);
    expect(hand.game.label).toBe("Hold'em No Limit");
    expect(validateHand(hand).ok).toBe(true);
  });

  it("reads a Rush & Cash hand and claims it over the generic reader", () => {
    const rushAndCash = [
      "Poker Hand #RC2600000001: Hold'em No Limit ($0.05/$0.1) - 2026/03/01 10:00:00",
      "Table 'Rush & Cash 40' 6-max Seat #1 is the button",
      "Seat 1: aaaaaaaa ($10 in chips)",
      "Seat 2: bbbbbbbb ($9.5 in chips)",
      "Seat 3: Hero ($12.34 in chips)",
      "bbbbbbbb: posts small blind $0.05",
      "Hero: posts big blind $0.1",
      "*** HOLE CARDS ***",
      "Dealt to aaaaaaaa ",
      "Dealt to bbbbbbbb ",
      "Dealt to Hero [Ah Kd]",
      "aaaaaaaa: folds",
      "bbbbbbbb: folds",
      "Uncalled bet ($0.05) returned to Hero",
      "*** SHOWDOWN ***",
      "Hero: doesn't show hand",
      "Hero collected $0.1 from pot",
      "*** SUMMARY ***",
      "Total pot $0.1 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0",
      "Seat 1: aaaaaaaa (button) folded before Flop (didn't bet)",
      "Seat 2: bbbbbbbb (small blind) folded before Flop",
      "Seat 3: Hero (big blind) collected ($0.1)",
    ].join("\n");
    const hand = ggpokerParser.parseHand(rushAndCash, CTX);
    expect(validateHand(hand).ok).toBe(true);
    expect(hand.game.format).toBe("cash");
    expect(hand.table.name).toBe("Rush & Cash 40");
    expect(detectSite(rushAndCash)[0]?.parser.id).toBe("ggpoker");
    expect(allInvariants(hand)).toEqual([]);
  });

  it("reads a named straddle without treating it as a raise", () => {
    const straddled = [
      "Poker Hand #HD2600000002: Hold'em No Limit ($0.25/$0.5) - 2026/03/01 10:00:00",
      "Table 'NLHPurple1' 6-max Seat #1 is the button",
      "Seat 1: aaaaaaaa ($50 in chips)",
      "Seat 2: bbbbbbbb ($50 in chips)",
      "Seat 3: Hero ($50 in chips)",
      "bbbbbbbb: posts small blind $0.25",
      "Hero: posts big blind $0.5",
      "aaaaaaaa: posts straddle $1",
      "*** HOLE CARDS ***",
      "Dealt to aaaaaaaa ",
      "Dealt to bbbbbbbb ",
      "Dealt to Hero [Ah Kd]",
      "bbbbbbbb: folds",
      "Hero: folds",
      "Uncalled bet ($0.5) returned to aaaaaaaa",
      "*** SHOWDOWN ***",
      "aaaaaaaa: doesn't show hand",
      "aaaaaaaa collected $1.25 from pot",
      "*** SUMMARY ***",
      "Total pot $1.25 | Rake $0 | Jackpot $0 | Bingo $0 | Fortune $0 | Tax $0",
      "Seat 1: aaaaaaaa (button) collected ($1.25)",
      "Seat 2: bbbbbbbb (small blind) folded before Flop",
      "Seat 3: Hero (big blind) folded before Flop",
    ].join("\n");
    const hand = ggpokerParser.parseHand(straddled, CTX);
    expect(validateHand(hand).ok).toBe(true);
    expect(hand.game.straddles).toEqual([
      { seat: 1, player: "aaaaaaaa", amount: 100, order: 1 },
    ]);
    const straddle = hand.actions.find((action) => action.type === "straddle")!;
    expect(straddle.streetTotal).toBe(100);
    expect(straddle.verb).toBe("posts straddle");
    expect(allInvariants(hand)).toEqual([]);
  });
});

/**
 * Line shapes and header shapes found only in the real fpdb corpus (files
 * 11-32), every one of which a parser built against `gg-hh/` alone gets wrong.
 */
describe("GGPoker shapes the reference corpus does not contain", () => {
  const CASH_DROP_HAND = [
      "Poker Hand #RC58843004: Hold'em No Limit ($0.01/$0.02) - 2021/04/12 07:43:21",
      "Table 'RushAndCash328990' 6-max Seat #1 is the button",
      "Seat 1: 9d7f4cb8 ($3.26 in chips)",
      "Seat 2: 8d962552 ($2 in chips)",
      "Cash Drop to Pot : total $0.2",
      "8d962552: posts small blind $0.01",
      "9d7f4cb8: posts big blind $0.02",
      "*** HOLE CARDS ***",
      "Dealt to 9d7f4cb8 ",
      "Dealt to 8d962552 ",
      "8d962552: folds",
      "Uncalled bet ($0.01) returned to 9d7f4cb8",
      "9d7f4cb8 collected $0.22 from pot",
      "*** SUMMARY ***",
      "Total pot $0.22 | Rake $0",
      "Seat 1: 9d7f4cb8 (big blind) collected ($0.22)",
      "Seat 2: 8d962552 (small blind) folded before Flop",
    ].join("\n");

  function firstHandOf(prefix: string): string {
    const file = sampleFiles("ggpoker").find((entry) => entry.name.startsWith(prefix));
    if (!file) {
      throw new Error(`fixture ${prefix} is missing from fixtures/samples/ggpoker/`);
    }
    return ggpokerParser.splitHands(file.text)[0];
  }

  it("splits the tournament name from the game label by the label, not the buy-in", () => {
    // The killer is file 30: the *name* contains the phrase "No Limit Hold'em"
    // and a second money amount, so splitting the header on its first money
    // token reads the name as `WSOP #77:` and the game label as
    // `No Limit Hold'em Main Event [Flight W], $25M GTD Hold'em No Limit`.
    // The game label is a closed vocabulary and always sits last, so it is
    // matched from the end instead.
    const wsop = ggpokerParser.parseHand(firstHandOf("30-"), CTX);
    expect(wsop.game.label).toBe("Hold'em No Limit");
    expect(wsop.tournament).toMatchObject({
      id: "9364957",
      name: "WSOP #77: $5,000 No Limit Hold'em Main Event [Flight W], $25M GTD",
      buyIn: 500000,
      levelLabel: "10",
      // Comma-grouped blind levels: `Level10 (1,000/2,000)`.
      levelSmallBlind: 1000,
      levelBigBlind: 2000,
    });

    // File 27: a colon inside the name, a comma inside the buy-in, and a
    // confirmed triple space before the `- Level14(...)` clause.
    const ggMasters = ggpokerParser.parseHand(firstHandOf("27-"), CTX);
    expect(ggMasters.game.label).toBe("Hold'em No Limit");
    expect(ggMasters.tournament).toMatchObject({
      name: "H-04: $1,050 GGMasters High Rollers",
      buyIn: 105000,
      levelLabel: "14",
    });
  });

  it("reads comma-grouped chip counts", () => {
    const hand = ggpokerParser.parseHand(firstHandOf("27-"), CTX);
    // `Seat 2: e15d8ef6 (21,929 in chips)`
    expect(hand.players.find((player) => player.name === "e15d8ef6")?.startingStack).toBe(21929);
    expect(allInvariants(hand)).toEqual([]);
  });

  it("survives a fee line with no Rake column at all", () => {
    // Every hand in file 28 ends `Total pot N` with nothing after it. Code that
    // requires the six-column shape `gg-hh/` always prints reads no pot here.
    const hand = ggpokerParser.parseHand(firstHandOf("28-"), CTX);
    expect(hand.results.totalPot).toBeGreaterThan(0);
    expect(hand.results.fees).toEqual({
      rake: 0,
      jackpot: 0,
      bingo: 0,
      fortune: 0,
      tax: 0,
      other: 0,
    });
    expect(validateHand(hand).ok).toBe(true);
  });

  it("recognises a GG export whose hand id carries no product prefix", () => {
    // `Poker Hand #1171217378123557259: ShortDeck No Limit ($100)` - the id is
    // a bare number, so the prefix test cannot place it. `ShortDeck` as one
    // word is GG's own spelling (PokerStars calls it `6+ Hold'em`) and is
    // enough on its own.
    const file = sampleFiles("ggpoker").find((entry) => entry.name.startsWith("12-"))!;
    expect(ggpokerParser.detect(file.text)).toBe(0.95);
    // ...and it is then read as what it is: a 36-card game, not Hold'em.
    const hand = ggpokerParser.parseHand(firstHandOf("12-"), CTX);
    expect(hand.game.variant).toBe("shortdeck");
    expect(hand.meta.warnings).toEqual([]);
  });

  it("accounts for a house-funded cash drop instead of refusing the hand", () => {
    // `Cash Drop to Pot : total $0.2` puts money in the pot that came from no
    // player. It can be neither a contribution - that corrupts a seat's `net` -
    // nor a negative fee, which would have the replayer pay out more than the
    // pot holds, so this hand used to be refused outright. `PhfChipMovement`
    // gave it an honest home: chip conservation counts house-into-pot money and
    // the replayer seeds the pot with it, so the hand converts.
    const text = CASH_DROP_HAND;
    const hand = ggpokerParser.parseHand(text, CTX);
    expect(validateHand(hand).ok).toBe(true);
    expect(hand.chipMovements).toEqual([
      {
        kind: "cash-drop",
        fromSeat: null,
        fromPlayer: null,
        toPot: true,
        amount: 20,
        raw: "Cash Drop to Pot : total $0.2",
        anchor: "before-postings",
      },
    ]);
    // $0.01 small blind + $0.01 called big blind + $0.20 from the house. The
    // seats put in 2 between them; the pot is 22 and the winner collects it.
    expect(hand.results.totalPot).toBe(22);
    expect(hand.results.winners[0].amount).toBe(22);
    // It stays off the action stream, so no seat is credited with house money.
    expect(hand.actions.some((action) => /Cash Drop/.test(action.rawLine))).toBe(false);
    expect(hand.meta.warnings).toEqual([]);
    expect(toStandardText(hand).trim()).toBe(text.trim());
    expect(allInvariants(hand)).toEqual([]);
  });

  it("records Rush & Cash as a fast-fold pool", () => {
    // The pool is announced by the `RC` product code in the hand id, never by
    // the pretty table name (`NLHPurple70` says nothing about it), and
    // `game.label` drops the distinction on the way through canonicalisation -
    // hence `PhfTable.fastFold`.
    //
    // Asserted on the reconstruction above rather than the corpus because the
    // only real `RC` fixture is Omaha and is refused before a table line is
    // read. The `RC` prefix itself is quoted from that fixture.
    const rushAndCash = ggpokerParser.parseHand(CASH_DROP_HAND, CTX);
    expect(rushAndCash.meta.handId.startsWith("RC")).toBe(true);
    expect(rushAndCash.table.fastFold).toBe("Rush & Cash");

    // An ordinary GG cash table is not a fast-fold pool and must not claim to
    // be - the whole corpus of `HD` hands has to stay clean of the label.
    const ordinary = PARSED.filter((entry) => entry.hand?.meta.handId.startsWith("HD"));
    expect(ordinary.length).toBeGreaterThan(400);
    expect(ordinary.every((entry) => (entry.hand!.table.fastFold ?? null) === null)).toBe(true);
  });

  it("reads GG's bare straddle verb, which has no 'posts'", () => {
    // Real GG writes `27925b27: straddle $0.04`, not PokerStars'
    // `X: posts straddle $4`. Every straddle in the fpdb corpus is on a PLO-5
    // or ShortDeck table, so the Hold'em hand below is a reconstruction of that
    // verb - but the verb itself is quoted from fixtures 11 and 19.
    const hand = ggpokerParser.parseHand(
      [
        "Poker Hand #RC2600000011: Hold'em No Limit ($0.01/$0.02) - 2021/03/01 10:00:00",
        "Table 'RushAndCash1' 6-max Seat #1 is the button",
        "Seat 1: 27925b27 ($2 in chips)",
        "Seat 2: 8d962552 ($2 in chips)",
        "Seat 3: Hero ($2 in chips)",
        "8d962552: posts small blind $0.01",
        "Hero: posts big blind $0.02",
        "27925b27: straddle $0.04",
        "*** HOLE CARDS ***",
        "Dealt to 27925b27 ",
        "Dealt to 8d962552 ",
        "Dealt to Hero [Ac Kh]",
        "8d962552: folds",
        "Hero: folds",
        "Uncalled bet ($0.02) returned to 27925b27",
        "*** SHOWDOWN ***",
        "27925b27: doesn't show hand",
        "27925b27 collected $0.05 from pot",
        "*** SUMMARY ***",
        "Total pot $0.05 | Rake $0",
        "Seat 1: 27925b27 (button) collected ($0.05)",
        "Seat 2: 8d962552 (small blind) folded before Flop",
        "Seat 3: Hero (big blind) folded before Flop",
      ].join("\n"),
      CTX,
    );
    expect(validateHand(hand).ok).toBe(true);
    // The money has to reach the pot; a parser that only knows `posts straddle`
    // drops the line entirely and the hand fails chip conservation instead.
    expect(hand.game.straddles).toEqual([
      { seat: 1, player: "27925b27", amount: 4, order: 1 },
    ]);
    const straddle = hand.actions.find((action) => action.type === "straddle")!;
    expect(straddle.amount).toBe(4);
    expect(straddle.streetTotal).toBe(4);
    expect(straddle.verb).toBe("straddle");
    expect(hand.meta.warnings).toEqual([]);

    // The full round trip holds too, now that the serializer reads the bare
    // verb back. `toStandardText` always wrote it correctly (it emits
    // `verb ?? "posts"`), but `parseStandardHand` used to accept only
    // `^(.+?): posts (straddle )?N$` and so could not read its own output -
    // which dropped the straddle and its chips. Closed in `phf/serialize.ts`
    // by widening that alternation to `(posts straddle|straddle|posts)`.
    expect(roundTripsThroughStandardText(hand)).toEqual([]);
    expect(allInvariants(hand)).toEqual([]);
  });

  it("records all-in insurance without pretending it is an EV cashout", () => {
    // Real GG, verified by inspection in fixture 15 (a PLO hand, hence the
    // reconstruction here on Hold'em). Insurance is a different product from
    // EV Cashout - the player keeps their equity and pays a premium to hedge
    // it - and `ActionType` has no member for it, so it is recorded verbatim
    // rather than reported under the cashout vocabulary. Either way the pot is
    // untouched, because the premium settles with GG.
    const hand = ggpokerParser.parseHand(
      [
        "Poker Hand #HD2600000010: Hold'em No Limit ($0.5/$1) - 2020/04/14 07:58:23",
        "Table 'NLHBronze12' 6-max Seat #2 is the button",
        "Seat 1: 23aca38f ($17 in chips)",
        "Seat 2: Hero ($90 in chips)",
        "23aca38f: posts small blind $0.5",
        "Hero: posts big blind $1",
        "*** HOLE CARDS ***",
        "Dealt to 23aca38f ",
        "Dealt to Hero [Ac Kh]",
        "23aca38f: raises $16 to $17 and is all-in",
        "Hero: calls $16",
        "23aca38f: shows [6s Jd]",
        "Hero: shows [Ac Kh]",
        "23aca38f: get an all-in insurance (premium ($0/$4/$0) for ($0/$10.8/$0) - (Mandatory/Main/Sub))",
        "*** FLOP *** [6c Kd Qc]",
        "23aca38f: pay premium of all-in insurance ($4)",
        "*** TURN *** [6c Kd Qc] [3s]",
        "*** RIVER *** [6c Kd Qc 3s] [6h]",
        "*** SHOWDOWN ***",
        "23aca38f collected $34 from pot",
        "*** SUMMARY ***",
        "Total pot $34",
        "Board [6c Kd Qc 3s 6h]",
        "Seat 1: 23aca38f (small blind) showed [6s Jd] and won ($34) with two pair",
        "Seat 2: Hero (button) (big blind) showed [Ac Kh] and lost with a pair of Kings",
      ].join("\n"),
      CTX,
    );
    expect(validateHand(hand).ok).toBe(true);
    // Not folded into the cashout path: no cashout action, no cashout risk.
    expect(hand.actions.some((action) => action.type.startsWith("cashout"))).toBe(false);
    expect(hand.results.players.every((seat) => seat.cashoutRisk === null)).toBe(true);
    // Recorded, attributable, and visible rather than silently dropped.
    const insurance = hand.meta.warnings.filter(
      (warning) => warning.code === "all-in-insurance",
    );
    expect(insurance).toHaveLength(2);
    expect(insurance[0].message).toContain("get an all-in insurance");
    expect(insurance[1].message).toContain("pay premium of all-in insurance");
    // The premium settles with GG, so the pot arithmetic is untouched.
    expect(hand.results.totalPot).toBe(3400);
    expect(allInvariants(hand)).toEqual([]);
  });
});

describe("GGPoker refusals", () => {
  it("refuses six-card Omaha, which is on no list until a fixture exists", () => {
    // The allowlist is per variant, not per family. GG genuinely spreads PLO-6
    // and the shared label reader recognises the word, but nothing in this
    // repository has ever shown this parser a six-card deal block, so the label
    // alone is an assumption rather than evidence. Four- and five-card Omaha
    // are on the list because fifteen files of their own put them there.
    const plo6 = [
      "Poker Hand #OM2600000009: PLO-6 ($0.25/$0.5) - 2026/03/01 10:00:00",
      "Table 'PLO6Blue1' 6-max Seat #1 is the button",
      "Seat 1: aaaaaaaa ($50 in chips)",
      "Seat 2: bbbbbbbb ($50 in chips)",
    ].join("\n");
    try {
      ggpokerParser.parseHand(plo6, CTX);
      throw new Error("six-card Omaha was converted");
    } catch (error) {
      expect((error as ParseSkip).reason).toBe("unsupported-variant");
      expect((error as ParseSkip).message).toContain("six-card Omaha");
    }
  });

  it("refuses a hi/lo hand on its own terms, not as an unreadable variant", () => {
    const hiLo = [
      "Poker Hand #OM2600000010: Omaha Hi/Lo Pot Limit ($0.25/$0.5) - 2026/03/01 10:00:00",
      "Table 'PLO8Blue1' 6-max Seat #1 is the button",
      "Seat 1: aaaaaaaa ($50 in chips)",
      "Seat 2: bbbbbbbb ($50 in chips)",
    ].join("\n");
    try {
      ggpokerParser.parseHand(hiLo, CTX);
      throw new Error("a split-pot hand was converted");
    } catch (error) {
      expect((error as ParseSkip).reason).toBe("unsupported-hi-lo");
    }
  });

  it("reads Short Deck under its 6+ Hold'em name as short deck, never as Hold'em", () => {
    // The label contains "Hold'em", so a variant test that looks for that word
    // first happily converts a 36-card game as if it were a 52-card one.
    const shortDeck = (holeCards: string) =>
      [
        "Poker Hand #SD2600000009: 6+ Hold'em No Limit ($0.25/$0.5) - 2026/03/01 10:00:00",
        "Table 'ShortDeck1' 6-max Seat #1 is the button",
        "Seat 1: aaaaaaaa ($50 in chips)",
        "Seat 2: Hero ($50 in chips)",
        "aaaaaaaa: posts small blind $0.25",
        "Hero: posts big blind $0.5",
        "*** HOLE CARDS ***",
        "Dealt to aaaaaaaa ",
        `Dealt to Hero [${holeCards}]`,
        "aaaaaaaa: folds",
        "Uncalled bet ($0.25) returned to Hero",
        "*** SHOWDOWN ***",
        "Hero collected $0.5 from pot",
        "*** SUMMARY ***",
        "Total pot $0.5 | Rake $0",
        "Seat 1: aaaaaaaa (button) (small blind) folded before Flop",
        "Seat 2: Hero (big blind) collected ($0.5)",
      ].join("\n");
    // Claimed, so it reaches the parser with a short-deck policy.
    expect(ggpokerParser.detect(shortDeck("Ah Kh"))).toBe(0.95);
    const hand = ggpokerParser.parseHand(shortDeck("Ah Kh"), CTX);
    expect(hand.game.variant).toBe("shortdeck");
    expect(validateHand(hand).ok).toBe(true);
    // A deuce-to-five cannot be dealt from 36 cards, so a hand holding one is
    // not a short-deck hand, whatever its label says.
    const impossible = ggpokerParser.parseHand(shortDeck("Ah 5h"), CTX);
    expect(validateHand(impossible).errors.map((problem) => problem.code)).toEqual([
      "card-not-in-deck",
    ]);
  });

  it("refuses a hand with no seat block rather than inventing one", () => {
    const headerOnly = "Poker Hand #HD1: Hold'em No Limit ($0.25/$0.5) - 2026/03/01 10:00:00";
    expect(() => ggpokerParser.parseHand(headerOnly, CTX)).toThrow();
  });
});

/**
 * All-in or Fold, from real exports: fixtures 36-38, anonymised excerpts
 * (`fixtures/samples/ggpoker/SOURCES.md`).
 *
 * GG writes AoF in its ordinary cash layout - `*** HOLE CARDS ***`, the usual
 * street markers, a SUMMARY with a bare `Total pot` - and prints no fee
 * column, no branding and no GG-only label. The `AF` hand-id prefix is the
 * only thing that names GG, so until it was listed the generic reader won
 * detection and filed these hands under Rail standard.
 *
 * Every number below was read off the hand history, not recorded from the
 * parser.
 */
describe("GGPoker All-in or Fold", () => {
  const AOF_FILES = sampleFiles("ggpoker").filter((file) => /^3[678]-/.test(file.name));

  interface AofHand {
    id: string;
    table: string;
    blinds: [number, number];
    button: number;
    /** `<seat> <name> <position> <starting stack>`, in seat order. */
    seats: string[];
    /** Every action, blinds and collects included (`aofAction`). */
    actions: string[];
    pot: number;
    /** `<name> <amount>`, one per collect. */
    winners: string[];
    /** `<name> <net>` for every seat, folders included, in seat order. */
    nets: string[];
    heroNet: number;
    showdown: string[];
  }

  /** `Player1: raise 375 to 400 all-in`; a show lists its cards. */
  function aofAction(action: PhfAction): string {
    const head = `${action.player}: ${action.type}`;
    if (action.type === "show") {
      return `${head} [${(action.cards ?? []).join(" ")}]`;
    }
    const to = action.type === "raise" || action.type === "call" ? ` to ${action.streetTotal}` : "";
    return `${head} ${action.amount}${to}${action.allIn ? " all-in" : ""}`;
  }

  const AOF_HANDS: AofHand[] = [
    {
      // 4-handed; Hero folds; the blinds go all-in against each other.
      id: "AF1398813201",
      table: "AFHPurple10",
      blinds: [25, 50],
      button: 4,
      seats: ["1 Player1 SB 400", "2 Player2 BB 400", "3 Hero CO 400", "4 Player3 BTN 400"],
      actions: [
        "Player1: small-blind 25",
        "Player2: big-blind 50",
        "Hero: fold 0",
        "Player3: fold 0",
        "Player1: raise 375 to 400 all-in",
        "Player2: call 350 to 400 all-in",
        "Player1: show [6d 7s]",
        "Player2: show [Qd 9s]",
        "Player1: collect 800",
      ],
      pot: 800,
      winners: ["Player1 800"],
      nets: ["Player1 400", "Player2 -400", "Hero 0", "Player3 0"],
      heroNet: 0,
      showdown: ["Player1", "Player2"],
    },
    {
      // Folded round to the big blind, who gets the small blind back.
      id: "AF1398813044",
      table: "AFHPurple10",
      blinds: [25, 50],
      button: 3,
      seats: ["1 Player1 BB 400", "2 Player2 CO 400", "3 Hero BTN 400", "4 Player3 SB 400"],
      actions: [
        "Player3: small-blind 25",
        "Player1: big-blind 50",
        "Player2: fold 0",
        "Hero: fold 0",
        "Player3: fold 0",
        "Player1: uncalled -25",
        "Player1: collect 50",
      ],
      pot: 50,
      winners: ["Player1 50"],
      nets: ["Player1 25", "Player2 0", "Hero 0", "Player3 -25"],
      heroNet: 0,
      showdown: [],
    },
    {
      // Hero shoves the button, the small blind calls, the big blind folds.
      id: "AF1398812758",
      table: "AFHPurple10",
      blinds: [25, 50],
      button: 3,
      seats: ["1 Player1 BB 400", "2 Player2 CO 400", "3 Hero BTN 400", "4 Player3 SB 400"],
      actions: [
        "Player3: small-blind 25",
        "Player1: big-blind 50",
        "Player2: fold 0",
        "Hero: raise 400 to 400 all-in",
        "Player3: call 375 to 400 all-in",
        "Player1: fold 0",
        "Hero: show [6s 7s]",
        "Player3: show [6c 9c]",
        "Hero: collect 850",
      ],
      pot: 850,
      winners: ["Hero 850"],
      nets: ["Player1 -50", "Player2 0", "Hero 450", "Player3 -400"],
      heroNet: 450,
      showdown: ["Hero", "Player3"],
    },
    {
      // 3-handed; Hero shoves the small blind and loses to the big blind.
      id: "AF1398802668",
      table: "AFHPurple37",
      blinds: [25, 50],
      button: 2,
      seats: ["2 Player1 BTN 400", "3 Hero SB 400", "4 Player2 BB 400"],
      actions: [
        "Hero: small-blind 25",
        "Player2: big-blind 50",
        "Player1: fold 0",
        "Hero: raise 375 to 400 all-in",
        "Player2: call 350 to 400 all-in",
        "Hero: show [5c Qc]",
        "Player2: show [6c Tc]",
        "Player2: collect 800",
      ],
      pot: 800,
      winners: ["Player2 800"],
      nets: ["Player1 0", "Hero -400", "Player2 400"],
      heroNet: -400,
      showdown: ["Hero", "Player2"],
    },
    {
      // 3-handed, folded round to Hero in the big blind.
      id: "AF1398802655",
      table: "AFHPurple37",
      blinds: [25, 50],
      button: 4,
      seats: ["2 Player1 SB 400", "3 Hero BB 400", "4 Player2 BTN 400"],
      actions: [
        "Player1: small-blind 25",
        "Hero: big-blind 50",
        "Player2: fold 0",
        "Player1: fold 0",
        "Hero: uncalled -25",
        "Hero: collect 50",
      ],
      pot: 50,
      winners: ["Hero 50"],
      nets: ["Player1 -25", "Hero 25", "Player2 0"],
      heroNet: 25,
      showdown: [],
    },
    {
      // Hero folds; the button and the small blind chop the pot.
      id: "AF1398802416",
      table: "AFHPurple37",
      blinds: [25, 50],
      button: 4,
      seats: ["1 Player3 SB 400", "2 Player1 BB 400", "3 Hero CO 400", "4 Player2 BTN 400"],
      actions: [
        "Player3: small-blind 25",
        "Player1: big-blind 50",
        "Hero: fold 0",
        "Player2: raise 400 to 400 all-in",
        "Player3: call 375 to 400 all-in",
        "Player1: fold 0",
        "Player2: show [Qs Ac]",
        "Player3: show [Ad Qh]",
        "Player3: collect 425",
        "Player2: collect 425",
      ],
      pot: 850,
      winners: ["Player3 425", "Player2 425"],
      nets: ["Player3 25", "Player1 -50", "Hero 0", "Player2 25"],
      heroNet: 0,
      showdown: ["Player3", "Player2"],
    },
    {
      // Three players all in to a showdown.
      id: "AF1398802403",
      table: "AFHPurple37",
      blinds: [25, 50],
      button: 3,
      seats: ["1 Player3 BB 400", "2 Player1 CO 400", "3 Hero BTN 400", "4 Player2 SB 400"],
      actions: [
        "Player2: small-blind 25",
        "Player3: big-blind 50",
        "Player1: fold 0",
        "Hero: raise 400 to 400 all-in",
        "Player2: call 375 to 400 all-in",
        "Player3: call 350 to 400 all-in",
        "Hero: show [Ah As]",
        "Player2: show [8d Td]",
        "Player3: show [Ac Qs]",
        "Hero: collect 1200",
      ],
      pot: 1200,
      winners: ["Hero 1200"],
      nets: ["Player3 -400", "Player1 0", "Hero 800", "Player2 -400"],
      heroNet: 800,
      showdown: ["Player3", "Hero", "Player2"],
    },
    {
      // A stack over the buy-in re-shoves; the excess comes back uncalled
      // and Hero's folded big blind stays in the pot.
      id: "AF1398802372",
      table: "AFHPurple37",
      blinds: [25, 50],
      button: 1,
      seats: ["1 Player3 BTN 400", "2 Player1 SB 1193", "3 Hero BB 400", "4 Player2 CO 400"],
      actions: [
        "Player1: small-blind 25",
        "Hero: big-blind 50",
        "Player2: fold 0",
        "Player3: raise 400 to 400 all-in",
        "Player1: raise 1168 to 1193 all-in",
        "Hero: fold 0",
        "Player1: uncalled -793",
        "Player1: show [8h Kh]",
        "Player3: show [Qd 9d]",
        "Player3: collect 850",
      ],
      pot: 850,
      winners: ["Player3 850"],
      nets: ["Player3 450", "Player1 -400", "Hero -50", "Player2 0"],
      heroNet: -50,
      showdown: ["Player3", "Player1"],
    },
    {
      // $1/$2, 3-handed: all three in, Hero wins.
      id: "AF1398688203",
      table: "AFHSilver5",
      blinds: [100, 200],
      button: 1,
      seats: ["1 Player1 BTN 1600", "2 Hero SB 1600", "4 Player2 BB 1600"],
      actions: [
        "Hero: small-blind 100",
        "Player2: big-blind 200",
        "Player1: raise 1600 to 1600 all-in",
        "Hero: call 1500 to 1600 all-in",
        "Player2: call 1400 to 1600 all-in",
        "Player1: show [As 3d]",
        "Hero: show [7s 7d]",
        "Player2: show [Tc 8c]",
        "Hero: collect 4800",
      ],
      pot: 4800,
      winners: ["Hero 4800"],
      nets: ["Player1 -1600", "Hero 3200", "Player2 -1600"],
      heroNet: 3200,
      showdown: ["Player1", "Hero", "Player2"],
    },
    {
      // $1/$2: Hero folds the button; the small blind's shove covers the
      // short stack and the difference comes back.
      id: "AF1398688174",
      table: "AFHSilver5",
      blinds: [100, 200],
      button: 2,
      seats: ["1 Player1 CO 1528", "2 Hero BTN 1600", "3 Player3 SB 1600", "4 Player2 BB 1600"],
      actions: [
        "Player3: small-blind 100",
        "Player2: big-blind 200",
        "Player1: raise 1528 to 1528 all-in",
        "Hero: fold 0",
        "Player3: raise 1500 to 1600 all-in",
        "Player2: fold 0",
        "Player3: uncalled -72",
        "Player3: show [Td Jh]",
        "Player1: show [Kd 5d]",
        "Player1: collect 3256",
      ],
      pot: 3256,
      winners: ["Player1 3256"],
      nets: ["Player1 1728", "Hero 0", "Player3 -1528", "Player2 -200"],
      heroNet: 0,
      showdown: ["Player1", "Player3"],
    },
    {
      // $1/$2: the big blind calls a short shove without being all in.
      id: "AF1398688164",
      table: "AFHSilver5",
      blinds: [100, 200],
      button: 1,
      seats: ["1 Player1 BTN 729", "2 Hero SB 1600", "3 Player3 BB 1600", "4 Player2 CO 1600"],
      actions: [
        "Hero: small-blind 100",
        "Player3: big-blind 200",
        "Player2: fold 0",
        "Player1: raise 729 to 729 all-in",
        "Hero: fold 0",
        "Player3: call 529 to 729",
        "Player1: show [Jc Ac]",
        "Player3: show [6s Ks]",
        "Player1: collect 1558",
      ],
      pot: 1558,
      winners: ["Player1 1558"],
      nets: ["Player1 829", "Hero -100", "Player3 -729", "Player2 0"],
      heroNet: -100,
      showdown: ["Player1", "Player3"],
    },
    {
      // $1/$2: Hero calls a shove from the big blind and wins.
      id: "AF1398688155",
      table: "AFHSilver5",
      blinds: [100, 200],
      button: 4,
      seats: ["1 Player1 SB 859", "2 Hero BB 1600", "3 Player3 CO 1600", "4 Player2 BTN 1600"],
      actions: [
        "Player1: small-blind 100",
        "Hero: big-blind 200",
        "Player3: raise 1600 to 1600 all-in",
        "Player2: fold 0",
        "Player1: fold 0",
        "Hero: call 1400 to 1600 all-in",
        "Player3: show [2s 3s]",
        "Hero: show [Jc Qd]",
        "Hero: collect 3300",
      ],
      pot: 3300,
      winners: ["Hero 3300"],
      nets: ["Player1 -100", "Hero 1700", "Player3 -1600", "Player2 0"],
      heroNet: 1700,
      showdown: ["Hero", "Player3"],
    },
  ];

  const NO_FEES = { rake: 0, jackpot: 0, bingo: 0, fortune: 0, tax: 0, other: 0 };

  /**
   * Each file as `convertAny` delivers it, which is what the web and the app
   * store. Positions are resolved there (`assignPositions`), not by the parser.
   */
  const CONVERTED: Array<Awaited<ReturnType<typeof convertAny>>> = [];
  const STORED = new Map<string, PhfHand>();
  beforeAll(async () => {
    for (const file of AOF_FILES) {
      const result = await convertAny(file.text, { sourceFilename: file.name });
      CONVERTED.push(result);
      for (const hand of result.hands) {
        STORED.set(hand.meta.handId, hand);
      }
    }
  });

  it("claims every AoF file and files its hands under GGPoker", () => {
    expect(AOF_FILES.map((file) => file.name.slice(0, 3))).toEqual(["36-", "37-", "38-"]);
    for (const file of AOF_FILES) {
      expect(ggpokerParser.detect(file.text), file.name).toBe(0.95);
      expect(detectSite(file.text)[0]?.parser.id, file.name).toBe("ggpoker");
    }
    for (const result of CONVERTED) {
      expect(result.failures).toEqual([]);
      expect(result.stats.bySite).toEqual({ ggpoker: result.hands.length });
      for (const hand of result.hands) {
        expect(hand.meta.parserId).toBe("ggpoker");
        expect(`${hand.meta.siteId}/${hand.meta.siteName}`).toBe("ggpoker/GGPoker");
        expect(hand.meta.handKey).toBe(hand.meta.handId);
      }
    }
    // Newest first, as GG writes them; every hand is in the table below.
    expect(CONVERTED.flatMap((result) => result.hands.map((hand) => hand.meta.handId))).toEqual(
      AOF_HANDS.map((expected) => expected.id),
    );
  });

  it.each(AOF_HANDS.map((expected) => [expected.id, expected] as const))(
    "reads %s: positions, actions, pot, fees, winners and every net",
    (_id, expected) => {
      const hand = STORED.get(expected.id)!;
      expect(hand.game.variant).toBe("holdem");
      expect(hand.game.label).toBe("Hold'em No Limit");
      expect([hand.game.smallBlind, hand.game.bigBlind]).toEqual(expected.blinds);
      expect(hand.game.ante).toBe(0);
      expect(hand.tournament).toBeNull();
      expect(hand.table.name).toBe(expected.table);
      expect(hand.table.maxSeats).toBe(4);
      expect(hand.table.buttonSeat).toBe(expected.button);
      expect(
        hand.players.map((player) => `${player.seat} ${player.name} ${player.position} ${player.startingStack}`),
      ).toEqual(expected.seats);
      expect(hand.players.filter((player) => player.isHero).map((player) => player.name)).toEqual(["Hero"]);
      expect(hand.actions.map(aofAction)).toEqual(expected.actions);
      expect(hand.results.totalPot).toBe(expected.pot);
      expect(hand.results.pots).toEqual([]);
      expect(hand.results.fees).toEqual(NO_FEES);
      expect(hand.results.winners.map((winner) => `${winner.player} ${winner.amount}`)).toEqual(
        expected.winners,
      );
      expect(hand.results.players.map((seat) => `${seat.player} ${seat.net}`)).toEqual(expected.nets);
      expect(hand.results.heroNet).toBe(expected.heroNet);
      expect(
        hand.results.players.filter((seat) => seat.wentToShowdown).map((seat) => seat.player),
      ).toEqual(expected.showdown);
      expect(validateHand(hand).ok).toBe(true);
      expect(allInvariants(hand)).toEqual([]);
      expect(roundTripsThroughStandardText(hand)).toEqual([]);
    },
  );

  it("takes no fee inside the hand: the winners collect the whole pot", () => {
    // GG charges AoF a fixed fee per player per hand dealt, outside the pot,
    // and the hand history never prints it: the SUMMARY is a bare `Total pot`
    // with no `| Rake` column and there is no jackpot or Fortune line. So the
    // fees are zero, the collects add up to the pot and the nets to nothing -
    // the pre-fee result PokerCraft shows for these hands as well.
    for (const expected of AOF_HANDS) {
      const hand = STORED.get(expected.id)!;
      expect(hand.meta.rawText).toMatch(/^Total pot \$[\d.]+$/m);
      expect(hand.meta.rawText).not.toMatch(/Rake|Jackpot|Fortune/);
      expect(hand.results.fees).toEqual(NO_FEES);
      const collected = hand.results.winners.reduce((sum, winner) => sum + winner.amount, 0);
      expect(collected).toBe(hand.results.totalPot);
      expect(hand.results.players.reduce((sum, seat) => sum + seat.net, 0)).toBe(0);
    }
  });

  it("leaves the fee to the stacks between hands, the only place it shows", () => {
    // Player1 at AFHSilver5 ($1/$2, $16 buy-in) is the one stack in these
    // files that GG neither topped up nor trimmed between hands, so the fee
    // shows there: each next hand starts $0.30 (0.15 bb) below where the
    // last one ended. AF1398688155, AF1398688164 and AF1398688174 are
    // consecutive at that table.
    const started = (id: string) =>
      STORED.get(id)!.players.find((player) => player.name === "Player1")!.startingStack;
    const ended = (id: string) =>
      started(id) + STORED.get(id)!.results.players.find((seat) => seat.player === "Player1")!.net;
    expect(ended("AF1398688155") - started("AF1398688164")).toBe(30);
    expect(ended("AF1398688164") - started("AF1398688174")).toBe(30);
  });

  it("refuses the unverified `*** PREFLOP ***` layout, which now reaches it", () => {
    // `33-fpdb3-cash-aof-omaha.txt` writes AoF with a `*** PREFLOP ***`
    // marker and no flop marker, a layout no captured export has. Claiming
    // `AF` sends it here instead of to the generic reader, which stored it
    // with the marker as an unknown line and the board taken from the
    // SUMMARY. Rebuilt on Hold'em, so that it is the layout being refused.
    const preflop = [
      "Poker Hand #AF2600000001: Hold'em No Limit ($0.25/$0.5) - 2026/03/01 10:00:00",
      "Table 'AFHPurple1' 4-max Seat #3 is the button",
      "Seat 1: Player1 ($4 in chips)",
      "Seat 2: Player2 ($4 in chips)",
      "Seat 3: Hero ($4 in chips)",
      "Player1: posts small blind $0.25",
      "Player2: posts big blind $0.5",
      "*** HOLE CARDS ***",
      "Dealt to Player1 ",
      "Dealt to Player2 ",
      "Dealt to Hero [Ah Ad]",
      "*** PREFLOP ***",
      "Hero: raises $3.5 to $4 and is all-in",
      "Player1: folds",
      "Player2: calls $3.5 and is all-in",
      "Hero: shows [Ah Ad]",
      "Player2: shows [Kc Qc]",
      "*** TURN *** [2c 7d 9h] [Ts]",
      "*** RIVER *** [2c 7d 9h Ts] [3s]",
      "*** SHOWDOWN ***",
      "Hero collected $8.25 from pot",
      "*** SUMMARY ***",
      "Total pot $8.25",
      "Board [2c 7d 9h Ts 3s]",
      "Seat 1: Player1 (small blind) folded before Flop",
      "Seat 2: Player2 (big blind) showed [Kc Qc] and lost with King high",
      "Seat 3: Hero (button) showed [Ah Ad] and won ($8.25) with a pair of Aces",
    ].join("\n");
    expect(detectSite(preflop)[0]?.parser.id).toBe("ggpoker");
    try {
      ggpokerParser.parseHand(preflop, CTX);
      throw new Error("the PREFLOP layout was converted");
    } catch (error) {
      expect(error).toBeInstanceOf(ParseSkip);
      expect((error as ParseSkip).reason).toBe("unsupported-format");
      expect((error as ParseSkip).message).toContain("*** PREFLOP ***");
    }
  });
});

describe("GGPoker through the pipeline", () => {
  it("is registered", () => {
    expect(getParser("ggpoker")?.name).toBe("GGPoker");
  });

  it("converts a forced GG upload end to end", async () => {
    const file = ggCorpusFiles()[0];
    const result = await convertAny(file.text, {
      sourceFilename: file.name,
      siteId: "ggpoker",
    });
    expect(result.failures).toEqual([]);
    expect(result.stats.bySite).toEqual({ ggpoker: result.hands.length });
    expect(result.hands.length).toBeGreaterThan(50);
  });

  it("files a detected plain GG cash upload under GGPoker, not Rail standard", async () => {
    // The standard parser reads these on purpose (see "yields the plain cash
    // dialect"), but the room is what the Hands screen filters by.
    for (const file of ggCorpusFiles().slice(0, 5)) {
      const result = await convertAny(file.text, { sourceFilename: file.name });
      expect(result.failures).toEqual([]);
      expect(result.hands.length).toBeGreaterThan(0);
      expect(result.hands.map((hand) => hand.meta.parserId)).toEqual(
        result.hands.map(() => "standard"),
      );
      expect(new Set(result.hands.map((hand) => `${hand.meta.siteId}/${hand.meta.siteName}`))).toEqual(
        new Set(["ggpoker/GGPoker"]),
      );
      for (const hand of result.hands) {
        expect(hand.meta.handKey).toBe(hand.meta.handId);
      }
    }
  });

  it("does not disturb the PokerStars corpus", () => {
    // Fixture 29 is a headerless fragment that nobody claims; every other
    // PokerStars sample has to reach the PokerStars parser, not this one.
    const misrouted = sampleFiles("pokerstars")
      .filter((file) => pokerstarsParser.detect(file.text) > 0)
      .filter((file) => detectSite(file.text)[0]?.parser.id !== "pokerstars");
    expect(misrouted.map((file) => file.relativePath)).toEqual([]);
  });
});
