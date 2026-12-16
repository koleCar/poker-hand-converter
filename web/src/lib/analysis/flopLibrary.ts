/**
 * The flop library in the analysis (phase A5b, `docs/ANALYSIS-PLAN.md` §3.2,
 * §10): what it solves, and how a hand reads it.
 *
 * ```
 * hand ─▶ its preflop line (charts) + its flop ─▶ a chunk: the exact canonical flop, else the representative (flopSet.ts)
 *      ─▶ the chunk read in the hand's own combos and pot (`FlopEntry.result`): combo for combo, or by hand category
 *         ├▶ flop narrowing: L(combo | action) = the solved strategy at the node (`libraryModel`), heuristic where it cannot follow
 *         └▶ flop grading: the hero's options, freq and EV at the node, grade() (§2), source "solver" (`gradeFlop`)
 * ```
 *
 * **On** (`FLOP_LIBRARY_ENABLED`, since `analysis/8`): the full library of
 * the 6-max 100bb set (12 lines × 100 flops) is in the public Storage bucket
 * `flop-library` (§10 A5b), with the 9-max 100bb set (13 lines, since
 * `analysis/21`) and the 6-max 150bb set (12 lines, since `analysis/25`)
 * beside it, and the heads-up 100bb and 150bb sets (the five
 * `FLOP_LINES_HU`, since `analysis/36` and `analysis/37`); a set is live
 * once its manifest is there. **Since `analysis/41` none is read**: that
 * library was solved on Rail's own preflop ranges, and the ranges are GTO
 * Wizard's now (`PUBLISHED_FLOP_LIBRARY` is empty until a library is solved
 * on them). The analysis reads the library only when it is
 * handed one (`AnalyzeOptions.flopLibrary`); the worker hands it one while the
 * flag is on and a Supabase URL is configured. Tests hand it the pilot's
 * chunks or a small solve of their own.
 *
 * **When a hand reads the library**: heads-up to the flop on one of
 * `FLOP_LINES` (both players' preflop ranges are the charts' for the line -
 * the ranges the library was solved from, checked by the chart set's hash),
 * stacks at the flop within `SPR_TOLERANCE` of the solve's. Anything else
 * keeps the heuristic, as before A5b.
 *
 * **Exact or mapped.** A flop whose canonical spelling has a chunk reads it
 * combo for combo through the suit relabelling (exact up to suits). Any
 * other flop reads its representative's chunk (`mapFlop`) **by hand
 * category**: each combo of the real flop takes the reach-weighted mean
 * strategy and EV of the combos in the same category on the representative
 * (`flopReadingBucket`: made hand × draw, finer than the teaching
 * `flopBucket` since `analysis/12`), with coarser categories when that one
 * is thin there (`readingChain`). Approximations `flop-mapped` and `library-bucketed`. A hero
 * combo the exact chunk does not hold (out of the chart range) is read by
 * category too (`library-bucketed`, `out-of-range`).
 *
 * **Units.** The chunk is solved at the chart line's own pot and stack; a
 * real hand's pot differs a little (a 2.2 bb open is not 2.5). Sizes are
 * fractions of the pot, so the tree carries over; amounts and EVs are scaled
 * by the real pot over the solved one, so EV loss is in the hand's own big
 * blinds and its share of the pot is unchanged.
 */

import type { ChartPosition, ChartSet } from "../charts";
import { fnv1a, isChartLibrary, lookupPreflop, preflopSpotFromHand, type PreflopActionInput, type PreflopSpot } from "../charts";
import { cardCode, categoryOf, evaluate } from "../equity/evaluator";
import type { PhfHand } from "../phf/types";
import {
  canonicalBoard,
  chunkPath,
  comboHi,
  comboIndex,
  comboLo,
  decodeChunk,
  FLOP_REPRESENTATIVES,
  flopKey,
  mapFlop,
  NUM_COMBOS,
  OFF_TREE_DISTANCE,
  permuteCombo,
  rangesAt,
  type BetMenu,
  type FlopChunk,
  type FlopChunkHeader,
  type FlopManifest,
  type SolvedNode,
  type SolveResult,
} from "../solver";
import { buildContext, type StatsContext } from "../stats/context";
import type { GradeResult } from "./grading";
import { comboRange, heuristicModel, type NarrowingModel, type NarrowInput } from "./narrowing";
import { chartRange } from "./preflop";
import { walkLine } from "./reports";
import {
  followSolvedLine,
  gradeMapped,
  mapAct,
  optionsAt,
  streetActs,
  studyAt,
  TRANSLATED_DISTANCE,
  type RiverStudy,
  type StreetAct,
} from "./river";
import { draws, madeHand, toIndices } from "./texture";
import { TURN_CATEGORIES, TURN_DCFR, TURN_MENU, TURN_RIVER_MENU, turnCategory } from "./turn";
import type { Approximation, FlopFacts, OptionAnalysis } from "./types";

/**
 * The worker loads the flop library and `analyzeHand` grades the flop from
 * it where a hand's line and flop are solved (the heuristic elsewhere).
 * Switching it is a grade change (`ANALYSIS_VERSION`).
 */
export const FLOP_LIBRARY_ENABLED = true;

/**
 * Where the worker fetches chunks from (`<base>/<set>/<tree>/<line>/<flop>.bin`):
 * the public, read-only Storage bucket `flop-library` of the configured
 * Supabase project (migration 20270331090000; uploaded by
 * `tests/scripts/flop-library/upload.sh`). Null without a Supabase URL - the
 * flop stays heuristic.
 */
export function flopLibraryBase(supabaseUrl: string | null | undefined): string | null {
  return supabaseUrl ? `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/flop-library` : null;
}

/* ---------------------------------------------------------- the lines - */

/** A heads-up preflop line the library solves: a chart line key, folds included. */
export interface FlopLine {
  id: string;
  pot: "srp" | "3bp" | "4bp" | "limped";
  key: string;
  /** The table the key is spelled for: heads-up, 6-max (six codes before the flop players) or full ring. */
  players: 2 | 6 | 9;
}

/**
 * The 6-max lines of the library: the river trainer's twelve heads-up pots
 * (`lib/training/river.ts`), every one reached by the charts with real
 * frequency - single raised pots of every opener against the big blind and
 * the button against the small blind, the common 3-bet pots, and the small
 * blind's limp. Most common first (the batch runner's order).
 */
export const FLOP_LINES: readonly FlopLine[] = [
  { id: "btn-bb", pot: "srp", key: "fffrfc", players: 6 },
  { id: "co-bb", pot: "srp", key: "ffrffc", players: 6 },
  { id: "sb-bb", pot: "srp", key: "ffffrc", players: 6 },
  { id: "hj-bb", pot: "srp", key: "frfffc", players: 6 },
  { id: "utg-bb", pot: "srp", key: "rffffc", players: 6 },
  { id: "btn-sb", pot: "srp", key: "fffrcf", players: 6 },
  { id: "btn-bb-3bet", pot: "3bp", key: "fffrfrc", players: 6 },
  { id: "btn-sb-3bet", pot: "3bp", key: "fffrrfc", players: 6 },
  { id: "co-btn-3bet", pot: "3bp", key: "ffrrffc", players: 6 },
  { id: "co-bb-3bet", pot: "3bp", key: "ffrffrc", players: 6 },
  { id: "sb-bb-3bet", pot: "3bp", key: "ffffrrc", players: 6 },
  { id: "sb-limp", pot: "limped", key: "ffffck", players: 6 },
];

/**
 * The full-ring lines (the 9-max sets, which also answer 7- and 8-handed
 * tables): the same twelve pots spelled over nine seats, plus the lojack
 * against the big blind, the seat 6-max does not have (§10, 2026-10-08).
 * An open limp from the button has no chart range (the charts' open limper
 * is the tremble), so it is not solved. Most common first.
 */
export const FLOP_LINES_9MAX: readonly FlopLine[] = [
  { id: "btn-bb", pot: "srp", key: "ffffffrfc", players: 9 },
  { id: "co-bb", pot: "srp", key: "fffffrffc", players: 9 },
  { id: "sb-bb", pot: "srp", key: "fffffffrc", players: 9 },
  { id: "hj-bb", pot: "srp", key: "ffffrfffc", players: 9 },
  { id: "lj-bb", pot: "srp", key: "fffrffffc", players: 9 },
  { id: "utg-bb", pot: "srp", key: "rfffffffc", players: 9 },
  { id: "btn-sb", pot: "srp", key: "ffffffrcf", players: 9 },
  { id: "btn-bb-3bet", pot: "3bp", key: "ffffffrfrc", players: 9 },
  { id: "btn-sb-3bet", pot: "3bp", key: "ffffffrrfc", players: 9 },
  { id: "co-btn-3bet", pot: "3bp", key: "fffffrrffc", players: 9 },
  { id: "co-bb-3bet", pot: "3bp", key: "fffffrffrc", players: 9 },
  { id: "sb-bb-3bet", pot: "3bp", key: "fffffffrrc", players: 9 },
  { id: "sb-limp", pot: "limped", key: "fffffffck", players: 9 },
];

/**
 * The heads-up lines (the heads-up sets, `charts/8` and `charts/9`): the
 * small blind is the button, acts first preflop and **last** after the flop,
 * so the big blind is out of position on every one (`flopPlayersOf`). The
 * pots the heads-up tree reaches with real frequency: the small blind's open
 * called (`rc`), its 3-bet pot (`rrc`) and 4-bet pot (`rrrc`), the limp
 * checked (`ck`) and the limp raised and called (`crc`). The limp-raise
 * re-raised (`crrc`) is left out (about 1% of hands). Most common first.
 */
export const FLOP_LINES_HU: readonly FlopLine[] = [
  { id: "sb-bb", pot: "srp", key: "rc", players: 2 },
  { id: "sb-limp", pot: "limped", key: "ck", players: 2 },
  { id: "sb-bb-3bet", pot: "3bp", key: "rrc", players: 2 },
  { id: "sb-limp-raise", pot: "srp", key: "crc", players: 2 },
  { id: "sb-bb-4bet", pot: "4bp", key: "rrrc", players: 2 },
];

/**
 * Whether a library line and a hand's placed line are the same pot: equal
 * once folds after the last voluntary action are dropped. A hand's line ends
 * at the later flop player's last decision (`chartLineOf`), so the big
 * blind folding behind the button-small-blind pot is not part of it, while
 * the library spells it (`fffrcf`).
 */
export function sameLine(libraryKey: string, placedKey: string): boolean {
  return libraryKey.replace(/f+$/, "") === placedKey.replace(/f+$/, "");
}

/**
 * A fingerprint of what a line's flop ranges are made of under a chart set:
 * the table (`game`) and every chart node the line passes through (each
 * proper prefix of its key: actor, options, cuts, frequencies). Null when the
 * set has no node for one of them (the line cannot be played on it).
 *
 * A chunk carries it (`FlopChunkHeader.lineHash`) so it stays readable when
 * its set is re-transcribed elsewhere: a GTO Wizard set filled in later (a
 * subtree that was `model.missing`) gets a new `model.hash`, yet the lines
 * it did not touch keep their ranges, and so their solves.
 */
export function chartLineHash(charts: ChartSet, key: string): string | null {
  const nodes: unknown[] = [];
  for (let at = 0; at < key.length; at += 1) {
    const node = charts.nodes.get(key.slice(0, at));
    if (!node) return null;
    nodes.push([node.line, node.actor, node.options, node.cut, Array.from(node.freq)]);
  }
  return fnv1a(JSON.stringify({ game: charts.game, nodes }));
}

/**
 * Whether a chunk was solved from the ranges this chart set gives its line:
 * the same set id and either the same model hash, or (a chunk that carries
 * one) the same `chartLineHash` of its line.
 */
export function chunkFromCharts(header: Pick<FlopChunkHeader, "charts" | "lineKey" | "lineHash">, charts: ChartSet): boolean {
  if (header.charts.id !== charts.id) return false;
  if (header.charts.hash === charts.model.hash) return true;
  return header.lineHash !== undefined && header.lineHash === chartLineHash(charts, header.lineKey);
}

/** The prefix of a line id the library gives a heads-up line outside its fixed lists (`libraryLine`). */
export const EXTRA_LINE_PREFIX = "x-";

/**
 * The library line of a heads-up preflop line under a chart set: one of the
 * fixed lines of its table (`flopLinesFor`, `sameLine`) or, since the GTO
 * Wizard sets (cold calls, squeezes, blind 3-bets the fixed lines lack), any
 * other line the charts play to a two-handed flop, as an extra line
 * `x-<key>`. The key is folded out to the end of preflop (the seats still to
 * act after the later flop player's last decision fold), so a hand, the
 * Solver's preflop walk and the nightly runner name the same line. Null when
 * the charts leave the line before the flop (a node missing, an all-in, a
 * fifth bet).
 */
export function libraryLine(charts: ChartSet, key: string): FlopLine | null {
  const fixed = flopLinesFor(charts.game.players);
  const known = fixed.find((line) => sameLine(line.key, key));
  if (known) return known;
  let full = key;
  for (let guard = 0; guard < 12 && charts.nodes.has(full); guard += 1) {
    if (!charts.nodes.get(full)?.options.some((o) => o.code === "f")) return null;
    full += "f";
  }
  if (charts.nodes.has(full) || /a/.test(full)) return null;
  const raises = (full.match(/r/g) ?? []).length;
  if (raises > 3) return null;
  const pot = raises === 0 ? "limped" : raises === 1 ? "srp" : raises === 2 ? "3bp" : "4bp";
  return { id: `${EXTRA_LINE_PREFIX}${full}`, pot, key: full, players: fixed[0].players };
}

/** A library line by id under a chart set: a fixed line of its table, or an extra `x-<key>` line it plays. */
export function libraryLineById(charts: ChartSet, id: string): FlopLine | null {
  const fixed = flopLinesFor(charts.game.players).find((line) => line.id === id);
  if (fixed) return fixed;
  if (!id.startsWith(EXTRA_LINE_PREFIX)) return null;
  const line = libraryLine(charts, id.slice(EXTRA_LINE_PREFIX.length));
  return line && line.id === id ? line : null;
}

/**
 * The chart sets the library is solved for, most common first (the Solver
 * library's tables, the flop trainer's), each with the chart set's
 * `model.hash` its chunks were solved from. Only these sets' manifests are
 * fetched (`FlopLibraryLoader`): a set not listed is an empty library.
 *
 * **Empty in `analysis/41` and `/42`**: the old library was solved on Rail's
 * own preflop ranges. **Since `analysis/43`** the GTO Wizard 6-max 100bb
 * sets are read, solved flop by flop every night on the owner's machine
 * (`tests/scripts/flop-library/nightly.sh`: the hands marked Review first,
 * then the flops most played) and uploaded as they finish, so a set's
 * manifest grows night by night; a flop not solved yet keeps the heuristic.
 * Chunks carry their line's `chartLineHash`, so a set re-transcribed later
 * (a `model.missing` subtree filled in) keeps the solves of the lines it did
 * not touch. The hash here is the one the set was published with.
 */
export const PUBLISHED_FLOP_LIBRARY: readonly { set: string; hash: string }[] = [
  { set: "nlhe-cash-6max-100bb", hash: "421ae9d1" },
  { set: "nlhe-cash-6max-100bb-ante", hash: "044afe9a" },
];

/** The ids of `PUBLISHED_FLOP_LIBRARY`, in its order. */
export const FLOP_LIBRARY_SETS: readonly string[] = PUBLISHED_FLOP_LIBRARY.map((entry) => entry.set);

/**
 * Whether there is a flop library to read at all: the flag is on and some
 * set is published. Off (`analysis/41`), the analysis is handed no library
 * (its "no library" path), the flop drills say they are unavailable.
 */
export const FLOP_LIBRARY_LIVE: boolean = FLOP_LIBRARY_ENABLED && FLOP_LIBRARY_SETS.length > 0;

/**
 * The library's lines for a chart set's table size (7-9 handed play on the
 * full-ring sets, two-handed on the heads-up sets).
 */
export function flopLinesFor(players: number): readonly FlopLine[] {
  if (players === 2) return FLOP_LINES_HU;
  return players > 6 ? FLOP_LINES_9MAX : FLOP_LINES;
}

/** Postflop order over every position a hand can name (a full ring's middle seat may be `MP`). */
const POSTFLOP: readonly string[] = ["SB", "BB", "UTG", "UTG+1", "UTG+2", "MP", "LJ", "HJ", "CO", "BTN"];

const SIX_SEATS: readonly ChartPosition[] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];
const NINE_SEATS: readonly ChartPosition[] = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO", "BTN", "SB", "BB"];
const TWO_SEATS: readonly ChartPosition[] = ["SB", "BB"];

/** The table a line is spelled over, in preflop order. */
export function lineSeats(line: Pick<FlopLine, "players">): readonly ChartPosition[] {
  return line.players === 9 ? NINE_SEATS : line.players === 2 ? TWO_SEATS : SIX_SEATS;
}

/** The two players who see the flop on a line, out of position first (6-max unless the seats are given). */
export function flopPlayersOf(key: string, seats: readonly ChartPosition[] = SIX_SEATS): [ChartPosition, ChartPosition] {
  const { steps } = walkLine(key, seats);
  const folded = new Set(steps.filter((s) => s.code === "f").map((s) => s.position));
  const live = seats.filter((p) => !folded.has(p));
  if (live.length !== 2) throw new RangeError(`line ${key} is not heads-up to the flop`);
  // Postflop the blinds act first, then the rest in preflop order. Heads-up
  // the small blind is the button: the big blind acts first.
  const order = seats.length === 2 ? ["BB", "SB"] : [...seats.slice(-2), ...seats.slice(0, -2)];
  live.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [live[0], live[1]];
}

/* --------------------------------------------------------- the profile - */

/** What the library solves per (line, flop): the tree, the target, the engine settings. */
export interface FlopProfile {
  /** Part of every chunk's header and path; a different tree is a different library. */
  tree: string;
  /**
   * The flop menu: both players' where `flopSizes` is absent, otherwise the
   * base the per-situation sizes replace the bets and raises of (all-in and
   * its cap stay). Also what a custom spot starts from.
   */
  flopMenu: BetMenu;
  /**
   * The flop sizes per situation (`flopMenusOf`): each flop player bets the
   * sizes of their class and raises the sizes of their side. Absent, both
   * players get `flopMenu` (`flop-m1`, the tests' small trees).
   */
  flopSizes?: FlopSizes;
  flopRaiseCap: number;
  turnMenu: BetMenu;
  turnRaiseCap: number;
  riverMenu: BetMenu;
  riverRaiseCap: number;
  allInThreshold: number;
  minBet: number;
  /** Exploitability target, % of the flop pot, measured exactly over the whole flop+turn+river tree. */
  targetPct: number;
  maxIterations: number;
  checkFrom: number;
  checkEvery: number;
  dcfr: { alpha: number; beta: number; gamma: number };
}

/**
 * A flop player's class for the library's sizes: the pot, the side and
 * whether they raised last preflop (the preflop raiser, `pfr`); a 4-bet or
 * limped pot by side only. Raises by side (`oop-raise` is a check-raise).
 */
export type FlopSizeClass =
  | "srp-oop-pfr"
  | "srp-oop-caller"
  | "srp-ip-pfr"
  | "srp-ip-caller"
  | "3bp-oop-pfr"
  | "3bp-oop-caller"
  | "3bp-ip-pfr"
  | "3bp-ip-caller"
  | "4bp-oop"
  | "4bp-ip"
  | "limped-oop"
  | "limped-ip"
  | "oop-raise"
  | "ip-raise";

/** Sizes per class: bets as fractions of the pot, raises of the pot after the call (`BetMenu`). */
export type FlopSizes = Readonly<Record<FlopSizeClass, readonly number[]>>;

/** What sets a line's flop sizes: its pot and which flop player raised last preflop (0 out of position, 1 in position, null when limped). */
export interface FlopSituation {
  pot: FlopLine["pot"];
  pfr: 0 | 1 | null;
}

/** A line's situation at the flop (`FlopSituation`). */
export function flopSituationOf(line: FlopLine): FlopSituation {
  const seats = lineSeats(line);
  const players = flopPlayersOf(line.key, seats);
  const raises = walkLine(line.key, seats).steps.filter((step) => step.code === "r");
  const at = raises.length ? players.indexOf(raises[raises.length - 1].position) : -1;
  return { pot: line.pot, pfr: at === 0 || at === 1 ? at : null };
}

/** The two flop players' bet classes, out of position first. */
export function flopSizeClasses(situation: FlopSituation): [FlopSizeClass, FlopSizeClass] {
  if (situation.pot === "limped") return ["limped-oop", "limped-ip"];
  if (situation.pot === "4bp") return ["4bp-oop", "4bp-ip"];
  return [`${situation.pot}-oop-${situation.pfr === 0 ? "pfr" : "caller"}`, `${situation.pot}-ip-${situation.pfr === 1 ? "pfr" : "caller"}`];
}

/** Both players' flop menus under a profile, out of position first: `flopMenu` twice without `flopSizes` (or a situation). */
export function flopMenusOf(profile: Pick<FlopProfile, "flopMenu" | "flopSizes">, situation: FlopSituation | undefined): [BetMenu, BetMenu] {
  const sizes = profile.flopSizes;
  if (!sizes || !situation) return [profile.flopMenu, profile.flopMenu];
  const [oop, ip] = flopSizeClasses(situation);
  return [
    { ...profile.flopMenu, bet: [...sizes[oop]], raise: [...sizes["oop-raise"]] },
    { ...profile.flopMenu, bet: [...sizes[ip]], raise: [...sizes["ip-raise"]] },
  ];
}

/**
 * The flop sizes of the library since `analysis/48`, from the bet-size test
 * (2026-11-19 to 2026-12-07, `rail-floplib-out/sizing`: 593 solves). Its
 * phase C solved every one of 45 tested nodes (SB-BB and BTN-BB single-raised
 * pots, the BTN-BB 3-bet pot, six flops) with candidate rules against the
 * node's full grid: one static size per class (S2 where one does not hold)
 * lost at most 0.1% of the pot on 44 of 45 nodes (worst +0.15%), `flop-m1`'s
 * 33/75 + 50 on 36 (worst +0.29%), GTO Wizard's single size on 36.
 *
 * Tested: `srp-oop-pfr`, `srp-oop-caller`, `srp-ip-pfr`, `srp-ip-caller`,
 * `3bp-oop-pfr`, `3bp-ip-caller` and both raises. **Not tested** (the
 * test's proposal, 2026-12-06, or the old menu's small size): the in
 * position 3-bettor and its caller (25+50 / 25), 4-bet pots (25 and the
 * all-in), limped pots (33).
 */
export const FLOP_SIZES: FlopSizes = {
  "srp-oop-pfr": [0.2],
  "srp-oop-caller": [0.25],
  "srp-ip-pfr": [0.33, 0.66],
  "srp-ip-caller": [0.66],
  "3bp-oop-pfr": [0.5],
  "3bp-oop-caller": [0.25],
  "3bp-ip-pfr": [0.25, 0.5],
  "3bp-ip-caller": [0.25],
  "4bp-oop": [0.25],
  "4bp-ip": [0.25],
  "limped-oop": [0.33],
  "limped-ip": [0.33],
  "oop-raise": [0.33, 1],
  "ip-raise": [0.33],
};

/**
 * The library's tree (`flop-v2`, since `analysis/48`):
 *
 * - flop: each player's sizes by situation (`FLOP_SIZES`), all-in up to
 *   three pots, one raise;
 * - turn: 75% and all-in up to three pots, **no raise** (a turn raise cost
 *   40% more time and memory on the widest line). The turn solved on demand
 *   from a chunk bets its situation's sizes instead (`TURN_SIZES`);
 * - river: 75% and all-in, no raise (A5a's).
 *
 * `flop-m1` (until `analysis/47`) offered both players 33% and 75% and a
 * raise of half the pot; its chunks were deleted with the switch.
 */
export const FLOP_PROFILE: Readonly<FlopProfile> = {
  tree: "flop-v2",
  flopMenu: { bet: [0.33, 0.75], raise: [0.5], allIn: true, allInMaxPot: 3 },
  flopSizes: FLOP_SIZES,
  flopRaiseCap: 1,
  turnMenu: TURN_MENU,
  turnRaiseCap: 0,
  riverMenu: TURN_RIVER_MENU,
  riverRaiseCap: 0,
  allInThreshold: 0.1,
  minBet: 1,
  targetPct: 1,
  maxIterations: 300,
  checkFrom: 40,
  checkEvery: 20,
  dcfr: TURN_DCFR,
};

/** A hand reads the library only when its stack-to-pot ratio at the flop is within this factor of the solve's. */
export const SPR_TOLERANCE = 0.3;
/** A hand category with less reach than this (combos) at a node is too thin to stand for anything; a coarser one is used. */
export const MIN_BUCKET_COMBOS = 0.5;

/* ---------------------------------------------------------- the source - */

/**
 * Chunks for `analyzeHand`, synchronously: the worker fetches ahead
 * (`FlopLibraryLoader`). Keyed by chart set id, line and canonical flop: a
 * chunk is solved from one set's ranges (the 6-max 100bb set's in the
 * pilot), and a hand reads only chunks of the set its own preflop line was
 * answered from.
 */
export interface FlopLibrary {
  /** The tree the chunks were solved with. */
  readonly tree: string;
  /** Whether a chunk exists for (set, line, canonical flop), loaded or not. */
  has(set: string, line: string, flop: string): boolean;
  /** The chunk, if it exists and is loaded. */
  get(set: string, line: string, flop: string): FlopChunk | null;
}

/** A library held in memory (tests, scripts). */
export function memoryLibrary(chunks: readonly FlopChunk[], tree?: string): FlopLibrary {
  const byKey = new Map(chunks.map((c) => [`${c.header.charts.id}/${c.header.line}/${c.header.flop}`, c]));
  return {
    tree: tree ?? chunks[0]?.header.tree ?? FLOP_PROFILE.tree,
    has: (set, line, flop) => byKey.has(`${set}/${line}/${flop}`),
    get: (set, line, flop) => byKey.get(`${set}/${line}/${flop}`) ?? null,
  };
}

/**
 * What the loader needs of `fetch`: a test passes one that reads files.
 * `status` and `headers` are optional (a test fetcher may leave them out):
 * without a status, a response that is not ok is a file that is not there.
 */
export type LibraryFetch = (url: string) => Promise<{
  ok: boolean;
  status?: number;
  headers?: { get(name: string): string | null };
  arrayBuffer(): Promise<ArrayBuffer>;
  json(): Promise<unknown>;
}>;

/** How the loader rides out a rate-limited or failing bucket. */
export interface LoaderOptions {
  /** Tries per file before giving up for now (default 4). */
  attempts?: number;
  /** The first retry's delay; each next one doubles, with jitter (default 250 ms). */
  baseDelayMs?: number;
  /** Fetches in flight at once, manifests and chunks together (default 2). */
  concurrency?: number;
  /** Waits between tries (tests pass one that does not wait). */
  sleep?: (ms: number) => Promise<void>;
  /**
   * The sets whose manifests may be fetched (default `FLOP_LIBRARY_SETS`):
   * any other set is an empty library, never asked of the bucket.
   */
  sets?: readonly string[];
}

/** The longest a `Retry-After` is honoured: a later hand tries again anyway. */
const MAX_RETRY_AFTER_MS = 10_000;

/** Too many requests or a server error: worth trying again. Anything else not ok is a file that is not there. */
function transientStatus(status: number | undefined): boolean {
  return status === 429 || (status !== undefined && status >= 500);
}

/** A `Retry-After` header (seconds or an HTTP date) in milliseconds, if there is one. */
function retryAfterMs(headers: { get(name: string): string | null } | undefined): number {
  const value = headers?.get("retry-after");
  if (!value) return 0;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), MAX_RETRY_AFTER_MS) : 0;
}

/** Retries ran out on a 429, a 5xx or a failed request: not cached, a later hand tries again. */
class TransientFetchError extends Error {}

/**
 * Fetches chunks on demand from a base URL: a set's manifest the first time
 * a hand on that set needs it, then each chunk the first time a hand reads
 * it (`prefetch`), kept for the worker's life. Never bundled into a page: a
 * chunk is a separate request. A set with no manifest is an empty library.
 *
 * The public bucket answers HTTP 429 to six parallel fetches (2026-10-18),
 * so at most `concurrency` fetches are in flight, and a 429, a 5xx or a
 * failed request is retried with backoff. When the retries run out nothing
 * is cached: that hand reads the heuristic, the next one fetches again.
 * Only a file that is not there (404) is remembered as absent.
 */
export class FlopLibraryLoader implements FlopLibrary {
  readonly base: string;
  readonly tree: string;
  private readonly fetcher: LibraryFetch;
  private readonly attempts: number;
  private readonly baseDelayMs: number;
  private readonly concurrency: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly sets: readonly string[];
  /** Per set id: the (line/flop) keys its manifest lists; empty when it has none. */
  private readonly manifests = new Map<string, Set<string>>();
  private readonly chunks = new Map<string, FlopChunk | null>();
  /** Per chunk key: its fetch, shared by every caller while it is in flight. */
  private readonly fetching = new Map<string, Promise<void>>();
  /** Fetches in flight, and the ones waiting for a slot. */
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(base: string, fetcher: LibraryFetch, tree: string = FLOP_PROFILE.tree, options: LoaderOptions = {}) {
    this.base = base;
    this.tree = tree;
    this.fetcher = fetcher;
    this.attempts = Math.max(1, options.attempts ?? 4);
    this.baseDelayMs = options.baseDelayMs ?? 250;
    this.concurrency = Math.max(1, options.concurrency ?? 2);
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.sets = options.sets ?? FLOP_LIBRARY_SETS;
  }

  private url(path: string): string {
    return `${this.base.replace(/\/$/, "")}/${path}`;
  }

  /** Runs `work` once a fetch slot is free. A finished fetch hands its slot to the next in the queue. */
  private async slot<T>(work: () => Promise<T>): Promise<T> {
    if (this.active < this.concurrency) this.active += 1;
    else await new Promise<void>((resolve) => this.queue.push(resolve));
    try {
      return await work();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.active -= 1;
    }
  }

  /**
   * One file, its body read by `read`: null when it is not there. Retries a
   * 429, a 5xx or a failed request (the slot is given up while it waits);
   * throws `TransientFetchError` when the tries run out.
   */
  private async fetchFile<T>(url: string, read: (response: Awaited<ReturnType<LibraryFetch>>) => Promise<T>): Promise<T | null> {
    for (let attempt = 1; ; attempt += 1) {
      let wait = 0;
      try {
        const outcome = await this.slot(async (): Promise<{ body: T | null } | { retryAfter: number }> => {
          const response = await this.fetcher(url);
          if (response.ok) return { body: await read(response) };
          if (!transientStatus(response.status)) return { body: null };
          return { retryAfter: retryAfterMs(response.headers) };
        });
        if ("body" in outcome) return outcome.body;
        wait = outcome.retryAfter;
      } catch {
        // A failed request (or body): transient.
      }
      if (attempt >= this.attempts) throw new TransientFetchError(url);
      const backoff = this.baseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random());
      await this.sleep(Math.max(wait, backoff));
    }
  }

  /** Per set id: the manifest's fetch, shared by every caller while it is in flight. */
  private readonly loading = new Map<string, Promise<void>>();

  /**
   * Loads a set's manifest (once). False when there is none. Callers that
   * arrive while the manifest is still being fetched wait for the same fetch
   * (the trainer worker answers several jobs at once, Learn L2). A manifest
   * the bucket would not serve (retries spent) is forgotten, so the next
   * caller fetches it again rather than reading the set as empty for good.
   */
  async ready(set: string): Promise<boolean> {
    // A set not published (`FLOP_LIBRARY_SETS`) is never fetched: nothing of it is read.
    if (!this.sets.includes(set)) return false;
    let pending = this.loading.get(set);
    if (!pending) {
      const keys = new Set<string>();
      this.manifests.set(set, keys);
      pending = (async () => {
        try {
          const manifest = (await this.fetchFile(this.url(`${set}/${this.tree}/manifest.json`), (r) => r.json())) as FlopManifest | null;
          for (const entry of manifest?.entries ?? []) keys.add(`${entry.line}/${entry.flop}`);
        } catch (error) {
          // No manifest: nothing of this set is in the library. Unless it was transient: try again later.
          if (error instanceof TransientFetchError && this.loading.get(set) === pending) {
            this.loading.delete(set);
            this.manifests.delete(set);
          }
        }
      })();
      this.loading.set(set, pending);
    }
    await pending;
    return (this.manifests.get(set)?.size ?? 0) > 0;
  }

  /**
   * What a set's manifest lists, loading it first (the Solver library tab
   * browses it). Empty when the set has no manifest yet. Never throws.
   */
  async listed(set: string): Promise<Array<{ line: string; flop: string }>> {
    if (!(await this.ready(set))) return [];
    return [...(this.manifests.get(set) ?? [])].map((key) => {
      const cut = key.indexOf("/");
      return { line: key.slice(0, cut), flop: key.slice(cut + 1) };
    });
  }

  has(set: string, line: string, flop: string): boolean {
    return this.manifests.get(set)?.has(`${line}/${flop}`) ?? false;
  }

  get(set: string, line: string, flop: string): FlopChunk | null {
    return this.chunks.get(`${set}/${line}/${flop}`) ?? null;
  }

  /**
   * Fetches a chunk the manifest lists, once; callers of one still in flight
   * wait for it. A chunk that is not there or does not decode is cached as
   * null; one the bucket would not serve (retries spent) is not cached.
   */
  private fetchChunk(set: string, line: string, flop: string): Promise<void> {
    const key = `${set}/${line}/${flop}`;
    if (this.chunks.has(key)) return Promise.resolve();
    let pending = this.fetching.get(key);
    if (!pending) {
      pending = (async () => {
        try {
          const bytes = await this.fetchFile(this.url(chunkPath(set, this.tree, line, flop)), (r) => r.arrayBuffer());
          this.chunks.set(key, bytes ? decodeChunk(bytes) : null);
        } catch (error) {
          if (!(error instanceof TransientFetchError)) this.chunks.set(key, null);
        } finally {
          this.fetching.delete(key);
        }
      })();
      this.fetching.set(key, pending);
    }
    return pending;
  }

  /**
   * Fetches one chunk by name (the Learn flop drills, which deal from a
   * chunk rather than read a hand's), loading its set's manifest first.
   * Null when the library does not hold it or it cannot be fetched. Never throws.
   */
  async load(set: string, line: string, flop: string): Promise<FlopChunk | null> {
    if (!(await this.ready(set)) || !this.has(set, line, flop)) return null;
    await this.fetchChunk(set, line, flop);
    return this.get(set, line, flop);
  }

  /** Fetches the chunk a hand would read, if any. Never throws: a missing chunk is the heuristic. */
  async prefetch(hand: PhfHand, charts: ChartSet | null): Promise<void> {
    if (!charts) return;
    let want: ReturnType<typeof chunkFor> = null;
    try {
      const context = buildContext(hand);
      const pair = flopPair(context);
      const placed = pair ? chartLineOf(hand, pair, charts) : null;
      if (!placed || !(await this.ready(placed.set.id))) return;
      want = chunkFor(hand, context, charts, this);
    } catch {
      return;
    }
    if (want) await this.fetchChunk(want.set, want.line.id, want.flop);
  }
}

/* ------------------------------------------------------- hand → chunk - */

const DECISIONS = new Set(["fold", "check", "call", "bet", "raise"]);

/** The two seats that saw the flop, if exactly two did. */
export function flopPair(context: StatsContext): [number, number] | null {
  if (!context.dealt.has("flop")) return null;
  const seats = context.dealtInSeats.filter((seat) => context.foldedOn.get(seat) !== "preflop");
  return seats.length === 2 ? [seats[0], seats[1]] : null;
}

/**
 * The hand's preflop line as a chart line key (`"fffrfc"`) and the chart set
 * that answered it (a chart library picks one per table and depth), read the
 * way `chartRange` reads each player's line: the chart node of each flop
 * player's last preflop decision plus the action taken there; the longer of
 * the two is the whole line. When a chart library answers the two players
 * from sets of different depths (each judged against its own deepest
 * opponent), both are placed on the set nearest the pair's own effective
 * stack (`analysis/9`). Null when the charts cannot place it.
 */
export function chartLineOf(hand: PhfHand, seats: readonly number[], charts: ChartSet): { line: string; set: ChartSet } | null {
  type Placed = { line: string; set: ChartSet; spot: PreflopSpot; action: PreflopActionInput };
  const place = (seat: number, within: ChartSet): Placed | null => {
    let nth = -1;
    for (const action of hand.actions) {
      if (action.street !== "preflop") continue;
      if (action.seat === seat && DECISIONS.has(action.type)) nth += 1;
    }
    if (nth < 0) return null;
    const found = preflopSpotFromHand(hand, nth, seat);
    if (!found.ok) return null;
    const lookup = lookupPreflop(within, found.spot, null, found.heroAction);
    if (!lookup.ok || lookup.chosen === null || lookup.chosen < 0) return null;
    return { line: lookup.node.line + lookup.node.options[lookup.chosen].code, set: lookup.set, spot: found.spot, action: found.heroAction };
  };
  let placed: Placed[] = [];
  for (const seat of seats) {
    const one = place(seat, charts);
    if (!one) return null;
    placed.push(one);
  }
  if (new Set(placed.map((p) => p.set.id)).size > 1) {
    // Each lookup judged depth by its own player against the deepest opponent
    // still in at that decision, so the two flop players can land on sets of
    // different depths (100bb and 150bb). The flop is played between these two:
    // place both on the set nearest their own effective stack.
    if (!isChartLibrary(charts)) return null;
    const stack = (p: Placed) => p.spot.stacksBb?.[p.spot.hero] ?? p.set.game.stackBb;
    const pairBb = Math.min(...placed.map(stack));
    const target = [...placed].sort((a, b) => Math.abs(a.set.game.stackBb - pairBb) - Math.abs(b.set.game.stackBb - pairBb))[0].set;
    const again: Placed[] = [];
    for (const p of placed) {
      if (p.set.id === target.id) {
        again.push(p);
        continue;
      }
      // Judged at the pair's effective stack (analysis/24): the player's own
      // effective stack is against the deepest opponent still in at their
      // decision - often a third player who folds later - and re-judging it
      // on the target set refused every pair with one deep player in it.
      // Every stack capped at the pair's makes the lookup's effective stack
      // the pair's, so the target set still refuses a pair 20% off its depth.
      const atPair: PreflopSpot = {
        ...p.spot,
        stacksBb: Object.fromEntries(Object.entries(p.spot.stacksBb ?? {}).map(([at, bb]) => [at, Math.min(bb as number, pairBb)])),
      };
      const lookup = lookupPreflop(target, atPair, null, p.action);
      if (!lookup.ok || lookup.chosen === null || lookup.chosen < 0) return null;
      again.push({ ...p, line: lookup.node.line + lookup.node.options[lookup.chosen].code, set: target });
    }
    placed = again;
  }
  const best = placed.reduce((a, b) => (b.line.length > a.line.length ? b : a));
  return { line: best.line, set: best.set };
}

/** The (set, line, flop) chunk a hand would read, with how: the exact canonical flop or its representative. */
export function chunkFor(
  hand: PhfHand,
  context: StatsContext,
  charts: ChartSet,
  library: Pick<FlopLibrary, "has">,
): { set: string; line: FlopLine; flop: string; exact: boolean; distance: number; key: string } | null {
  const pair = flopPair(context);
  const flop = hand.board.runouts[0]?.flop;
  if (!pair || !flop || flop.length !== 3) return null;
  let cards: number[];
  try {
    cards = toIndices(flop);
  } catch {
    return null;
  }
  const placed = chartLineOf(hand, pair, charts);
  const line = placed ? libraryLine(placed.set, placed.line) : null;
  if (!placed || !line) return null;
  const set = placed.set.id;
  const key = flopKey(cards);
  if (library.has(set, line.id, key)) return { set, line, flop: key, exact: true, distance: 0, key };
  const mapped = mapFlop(cards, FLOP_REPRESENTATIVES);
  if (library.has(set, line.id, mapped.representative)) {
    return { set, line, flop: mapped.representative, exact: false, distance: mapped.distance, key };
  }
  return null;
}

/* ------------------------------------------------------ hand categories - */

/**
 * A combo's hand category on a flop, for reading a representative's chunk:
 * the made hand (the nuts down to nothing, top pair split by kicker) and
 * the draw (flush and straight, combo draws, backdoors), `made/draw`.
 * Suit-blind and rank-relative, so the same category means the same thing
 * on the real flop and on its representative.
 */
export function flopBucket(hole: readonly [number, number], board: readonly number[]): string {
  const made = madeHand(hole, board);
  let m: string;
  switch (made?.class) {
    case "straight-flush":
    case "quads":
    case "full-house":
      m = "fh+";
      break;
    case "flush":
    case "straight":
    case "set":
    case "trips":
    case "two-pair":
    case "overpair":
      m = made.class;
      break;
    case "top-pair":
      m = `tp-${made.kicker ?? "weak"}`;
      break;
    case "pocket-pair-below-top":
    case "second-pair":
      m = "middle";
      break;
    case "weak-pair":
    case "underpair":
      m = "weak";
      break;
    case "ace-high":
      m = "ace-high";
      break;
    default:
      m = "nothing";
  }
  const found = draws(hole, board);
  const flush = found.includes("flush-draw") || found.includes("nut-flush-draw");
  const straight = found.includes("oesd");
  const gut = found.includes("gutshot");
  const back = found.includes("backdoor-flush") || found.includes("backdoor-straight");
  const d = flush && (straight || gut) ? "combo" : flush ? (found.includes("nut-flush-draw") ? "nfd" : "fd") : straight ? "oesd" : gut ? "gut" : back ? "bd" : "none";
  return `${m}/${d}`;
}

/* -------------------------------------------- the reading categories - */

const rankOf = (card: number) => card >> 2;
const suitOf = (card: number) => card & 3;

/** Per board (sorted cards): the value of the best straight two hole cards can make on it, or -1. */
const nutStraights = new Map<string, number>();

function nutStraight(board: readonly number[]): number {
  const key = [...board].sort((a, b) => a - b).join(",");
  let best = nutStraights.get(key);
  if (best !== undefined) return best;
  best = -1;
  for (let a = 0; a < 52; a += 1) {
    if (board.includes(a)) continue;
    for (let b = a + 1; b < 52; b += 1) {
      // Two suits apart: a straight, never a flush (a straight's value is suit-blind).
      if (board.includes(b) || suitOf(a) === suitOf(b)) continue;
      const value = evaluate([a, b, ...board]);
      if (categoryOf(value) === "straight" && value > best) best = value;
    }
  }
  nutStraights.set(key, best);
  return best;
}

/** As `texture.ts`'s kicker of a one-card pair: the best rank left is `top`, the next two `good`. */
function kickerOf(kicker: number, pairRank: number, boardRanks: ReadonlySet<number>): "top" | "good" | "weak" {
  let better = 0;
  for (let rank = 12; rank > kicker; rank -= 1) if (rank !== pairRank && !boardRanks.has(rank)) better += 1;
  return better === 0 ? "top" : better <= 2 ? "good" : "weak";
}

/**
 * The made half of `flopReadingBucket`: `flopBucket`'s made hand split where
 * the two halves play differently, every split rank-relative to the board:
 * the nut straight from a lower one, a set by the board card it pairs (top,
 * middle, bottom), trips by kicker, two pair by which two (top two, top and
 * bottom, bottom two), a pocket pair between the top two board ranks
 * (`pp-mid`) apart from a second pair by kicker, third pair apart from an
 * underpair, and unpaired hands by their overcards to the board (0-2) and
 * whether a hole card is under the bottom board rank (`u`).
 */
function readingMade(hole: readonly [number, number], board: readonly number[]): string {
  const made = madeHand(hole, board);
  const ranks = [...new Set(board.map(rankOf))].sort((a, b) => b - a);
  const boardRanks = new Set(ranks);
  const [h1, h2] = [rankOf(hole[0]), rankOf(hole[1])].sort((a, b) => b - a);
  switch (made?.class) {
    case "straight-flush":
    case "quads":
    case "full-house":
      return "fh+";
    case "flush":
    case "overpair":
      return made.class;
    case "straight":
      return evaluate([...hole, ...board]) >= nutStraight(board) ? "straight-nut" : "straight-low";
    case "set": {
      const at = ranks.indexOf(h1);
      return at === 0 ? "set-top" : at === ranks.length - 1 ? "set-bottom" : "set-middle";
    }
    case "trips": {
      const paired = boardRanks.has(h1) ? h1 : h2;
      return `trips-${kickerOf(paired === h1 ? h2 : h1, paired, boardRanks)}`;
    }
    case "two-pair": {
      const at = [ranks.indexOf(h1), ranks.indexOf(h2)].sort((a, b) => a - b);
      return at[0] === 0 && at[1] === 1 ? "two-top" : at[0] === 0 ? "two-top-bottom" : "two-bottom";
    }
    case "top-pair":
      return `tp-${made.kicker ?? "weak"}`;
    case "pocket-pair-below-top":
      return "pp-mid";
    case "second-pair":
      return made.kicker === "weak" ? "second-weak" : "second-good";
    case "weak-pair":
      return "third";
    case "underpair":
      return "underpair";
    default: {
      const overs = (h1 > ranks[0] ? 1 : 0) + (h2 > ranks[0] && h2 !== h1 ? 1 : 0);
      const under = h2 < ranks[ranks.length - 1] ? "u" : "";
      return `${made?.class === "ace-high" ? "ah" : "hc"}-${overs}${under}`;
    }
  }
}

/**
 * The draw half of `flopReadingBucket`: the flush part (nut or other flush
 * draw; else a backdoor flush, nut or not) and the straight part (open-ended,
 * gutshot, or a backdoor straight) apart, `flush.straight` (`nfd.gut`,
 * `bdf.bds`, `.` for none).
 */
function readingDraw(hole: readonly [number, number], board: readonly number[]): string {
  const found = draws(hole, board);
  let flush = found.includes("nut-flush-draw") ? "nfd" : found.includes("flush-draw") ? "fd" : "";
  if (!flush && found.includes("backdoor-flush")) {
    const counts = [0, 0, 0, 0];
    for (const card of [...hole, ...board]) counts[suitOf(card)] += 1;
    const suit = counts.findIndex((n, s) => n === 3 && hole.some((card) => suitOf(card) === s));
    let best = 12;
    while (best >= 0 && board.some((card) => suitOf(card) === suit && rankOf(card) === best)) best -= 1;
    flush = hole.some((card) => suitOf(card) === suit && rankOf(card) === best) ? "bdnf" : "bdf";
  }
  const straight = found.includes("oesd") ? "oesd" : found.includes("gutshot") ? "gut" : found.includes("backdoor-straight") ? "bds" : "";
  return `${flush}.${straight}`;
}

/**
 * The finer category the analysis reads a mapped flop by (`analysis/12`, §10
 * 2026-10-09): `made/draw` of `readingMade` and `readingDraw`, e.g.
 * `set-bottom/bdnf.` or `hc-2/nfd.gut`. Teaching keeps the coarse
 * `flopBucket` (the Learn range split); this one is for reading a
 * representative, where the coarse categories pooled hands that play apart
 * (a nut straight with a low one, a bottom set with a top one, two
 * overcards with none, a nut backdoor with no draw at all).
 */
export function flopReadingBucket(hole: readonly [number, number], board: readonly number[]): string {
  return `${readingMade(hole, board)}/${readingDraw(hole, board)}`;
}

/**
 * The categories a combo reads, finest first: the reading bucket, its made
 * half with the coarse draw, the coarse bucket (`flopBucket`), the made half
 * alone, the coarse made hand alone, everything. A combo reads the first
 * with enough reach (`MIN_BUCKET_COMBOS`), so a thin fine category falls
 * back to its nearest coarser neighbour. Coarse keys carry a `~`.
 */
export function readingChain(hole: readonly [number, number], board: readonly number[]): string[] {
  const coarse = flopBucket(hole, board);
  const [made, draw] = coarse.split("/");
  const fine = readingMade(hole, board);
  return [`${fine}/${readingDraw(hole, board)}`, `${fine}/~${draw}`, `~${coarse}`, `${fine}/*`, `~${made}/*`, "*"];
}

/** Per node of a result: reach-weighted mean strategy and EV per category, for the acting player. */
interface BucketTable {
  /** key -> [reach, ...strategy per action, ...ev per action] */
  rows: Map<string, Float64Array>;
}

/** How a combo is read by category: its keys, finest first (`readingChain`; `coarseChain` was the reading before `analysis/12`). */
export type CategoryChain = (hole: readonly [number, number], board: readonly number[]) => string[];

/** The reading before `analysis/12`: `flopBucket`, its made hand alone, everything (kept for `--validate`'s comparison). */
export const coarseChain: CategoryChain = (hole, board) => {
  const bucket = flopBucket(hole, board);
  return [bucket, `${bucket.split("/")[0]}/*`, "*"];
};

function bucketTables(result: SolveResult, boardCards: readonly number[], chain: CategoryChain = readingChain): (BucketTable | null)[] {
  const keyOf = [0, 1].map((p) => Array.from(result.hands[p], (combo) => chain([comboHi(combo), comboLo(combo)], boardCards)));
  return result.nodes.map((node, index) => {
    if (node.kind !== "action") return null;
    const p = node.player;
    const n = result.hands[p].length;
    const count = node.actions.length;
    const reach = rangesAt(result, index)[p];
    const rows = new Map<string, Float64Array>();
    for (let i = 0; i < n; i += 1) {
      const w = reach[i];
      if (!(w > 0)) continue;
      for (const key of keyOf[p][i]) {
        let row = rows.get(key);
        if (!row) {
          row = new Float64Array(1 + 2 * count);
          rows.set(key, row);
        }
        row[0] += w;
        for (let a = 0; a < count; a += 1) {
          row[1 + a] += w * node.strategy[a * n + i];
          row[1 + count + a] += w * node.ev[a * n + i];
        }
      }
    }
    return { rows };
  });
}

/** The category row a combo reads (its keys, finest first): the finest with enough reach. */
function bucketRow(table: BucketTable, keys: readonly string[]): Float64Array | null {
  for (const key of keys) {
    const row = table.rows.get(key);
    if (row && row[0] >= MIN_BUCKET_COMBOS) return row;
  }
  for (const key of keys) {
    const row = table.rows.get(key);
    if (row && row[0] > 0) return row;
  }
  return null;
}

/**
 * Reading a flop solve by hand category, as a mapped flop reads its
 * representative: for a node (result index) and a combo's category keys
 * (`chain`, `readingChain` by default), the reach-weighted mean strategy and
 * EV per action of the combos in its finest category with enough reach
 * there, or null. For the validation of the mapping
 * (`tests/scripts/flop-library/validate.ts`).
 */
export function categoryReader(
  result: SolveResult,
  board: readonly number[],
  chain: CategoryChain = readingChain,
): (node: number, keys: readonly string[]) => { strategy: number[]; ev: number[] } | null {
  const tables = bucketTables(result, board, chain);
  return (node, keys) => {
    const table = tables[node];
    const row = table ? bucketRow(table, keys) : null;
    if (!row) return null;
    const count = (row.length - 1) / 2;
    return {
      strategy: Array.from(row.subarray(1, 1 + count), (x) => x / row[0]),
      ev: Array.from(row.subarray(1 + count), (x) => x / row[0]),
    };
  };
}

/* ------------------------------------------------------- the entry - */

/** Why a hand does not read the library (it keeps the heuristic). Never stored. */
export type FlopMiss =
  | "no-library"
  | "not-heads-up"
  | "line"
  | "ranges"
  | "charts-differ"
  | "no-chunk"
  | "depth";

/** A hand's view of its chunk: the solve in the hand's own combos, suits and pot. */
export interface FlopEntry {
  ok: true;
  chunk: FlopChunk;
  line: FlopLine;
  /** The real flop's canonical key, and the chunk's (its representative when mapped). */
  key: string;
  flop: string;
  exact: boolean;
  distance: number;
  /** The solve read in the hand's combos (player 0 out of position), amounts and EVs in the hand's bb. */
  result: SolveResult;
  /** Per player, per hand of `result`: read by category (not combo for combo). */
  bucketed: [Uint8Array, Uint8Array];
  /** Real pot over the solved pot. */
  scale: number;
  heroSeat: number;
  villainSeat: number;
  heroFirst: boolean;
  /** Real pot and effective stack at the flop, bb. */
  potBb: number;
  stackBb: number;
  board: number[];
  /** The hand's flop decisions, both players', in order. */
  acts: StreetAct[];
}

function scaleNode(node: SolvedNode, k: number): SolvedNode {
  return {
    ...node,
    pot: node.pot * k,
    toCall: node.toCall * k,
    behind: node.behind * k,
    actions: node.actions.map((a) => ({ ...a, amount: a.amount * k, to: a.to * k })),
  };
}

/**
 * Whether the first of two positions acts before the second after the flop:
 * the blinds first, then the rest in preflop order, except on a heads-up
 * table, where the small blind is the button and the big blind acts first.
 */
export function postflopFirst(context: Pick<StatsContext, "dealtInSeats">, a: string | undefined, b: string | undefined): boolean {
  if (a === undefined || b === undefined) return true;
  if (context.dealtInSeats.length === 2) return a === "BB";
  return POSTFLOP.indexOf(a) < POSTFLOP.indexOf(b);
}

/** Pot and each seat's stack behind at the flop, bb. */
function flopMoney(hand: PhfHand, context: StatsContext, seats: readonly number[]): { pot: number; behind: number[] } | null {
  const bb = Math.max(1, hand.game.bigBlind);
  const acts = streetActs(hand, "flop");
  let pot = acts[0]?.pot ?? null;
  const put = new Map<number, number>();
  let potChips = 0;
  for (const action of hand.actions) {
    if (action.street !== "preflop") continue;
    if (action.seat === null || ["collect", "cashout-pay", "cashout-choose", "show", "muck"].includes(action.type)) continue;
    potChips += action.amount;
    put.set(action.seat, (put.get(action.seat) ?? 0) + (action.type === "uncalled" ? -Math.abs(action.amount) : action.amount));
  }
  pot ??= potChips / bb;
  const behind = seats.map((seat) => ((context.players.get(seat)?.startingStack ?? 0) - (put.get(seat) ?? 0)) / bb);
  return pot > 0 ? { pot, behind } : null;
}

/**
 * A hand's entry into the library: the chunk it reads and the solve in the
 * hand's own terms, or why not. `hero` is the hero's seat.
 */
export function libraryEntry(
  hand: PhfHand,
  context: StatsContext,
  hero: number,
  charts: ChartSet | null,
  library: FlopLibrary | null | undefined,
): FlopEntry | { ok: false; reason: FlopMiss } {
  if (!library || !charts) return { ok: false, reason: "no-library" };
  const pair = flopPair(context);
  if (!pair || !pair.includes(hero)) return { ok: false, reason: "not-heads-up" };
  const villain = pair[0] === hero ? pair[1] : pair[0];
  const want = chunkFor(hand, context, charts, library);
  if (!want) return { ok: false, reason: chartLineOf(hand, pair, charts) ? "no-chunk" : "line" };
  const chunk = library.get(want.set, want.line.id, want.flop);
  if (!chunk) return { ok: false, reason: "no-chunk" };
  const { header } = chunk;
  // The ranges the chunk was solved from must be the ones this hand's set gives (its model hash, or the line's).
  const answered = chartLineOf(hand, pair, charts)?.set;
  if (!answered || !chunkFromCharts(header, answered)) {
    return { ok: false, reason: "charts-differ" };
  }

  // Both preflop ranges, as the walk reads them (`rangeWalk.ts`): the charts' for each line.
  const firstPostflop = hand.actions.find((a) => a.street !== "preflop" && a.street !== "showdown");
  const cut = firstPostflop?.index ?? Number.MAX_SAFE_INTEGER;
  const heroChart = chartRange(hand, hero, cut, charts);
  const villainChart = chartRange(hand, villain, cut, charts);
  if (!heroChart || !villainChart) return { ok: false, reason: "ranges" };

  const heroPos = context.position.get(hero) ?? undefined;
  const villainPos = context.position.get(villain) ?? undefined;
  const heroFirst = postflopFirst(context, heroPos, villainPos);
  const money = flopMoney(hand, context, [hero, villain]);
  if (!money) return { ok: false, reason: "depth" };
  const stackBb = Math.min(money.behind[0], money.behind[1]);
  const spr = stackBb / money.pot;
  const solvedSpr = header.stack / header.pot;
  if (!(spr > 0) || Math.abs(spr / solvedSpr - 1) > SPR_TOLERANCE) return { ok: false, reason: "depth" };

  const board = toIndices(hand.board.runouts[0]?.flop ?? []);
  const lib = chunk.result;
  const libBoard = toIndices(lib.board);
  const k = money.pot / header.pot;
  // Real suits -> the chunk's (exact) and back.
  const perm = canonicalBoard(board).perm;
  const tables = bucketTables(lib, libBoard);
  const libIndex = [0, 1].map((p) => {
    const at = new Int32Array(NUM_COMBOS).fill(-1);
    lib.hands[p].forEach((combo, i) => {
      at[combo] = i;
    });
    return at;
  });

  // Each player's hands: the real range on the real flop (player 0 out of position).
  const realRanges = [comboRange(heroChart.range), comboRange(villainChart.range)];
  const ordered = heroFirst ? realRanges : [realRanges[1], realRanges[0]];
  const heroIndex = heroFirst ? 0 : 1;
  const heroCards = context.players.get(hero)?.holeCards ?? [];
  let heroCombo = -1;
  try {
    const cards = toIndices(heroCards);
    if (cards.length === 2) heroCombo = comboIndex(cards[0], cards[1]);
  } catch {
    heroCombo = -1;
  }
  const hands: [Uint16Array, Uint16Array] = [new Uint16Array(0), new Uint16Array(0)];
  const weights: [Float32Array, Float32Array] = [new Float32Array(0), new Float32Array(0)];
  const source: [Int32Array, Int32Array] = [new Int32Array(0), new Int32Array(0)];
  const buckets: [string[][], string[][]] = [[], []];
  const bucketed: [Uint8Array, Uint8Array] = [new Uint8Array(0), new Uint8Array(0)];
  for (const p of [0, 1] as const) {
    const combos: number[] = [];
    for (let c = 0; c < NUM_COMBOS; c += 1) {
      const blocked = board.includes(comboHi(c)) || board.includes(comboLo(c));
      if (blocked) continue;
      if (ordered[p][c] > 0 || (p === heroIndex && c === heroCombo)) combos.push(c);
    }
    hands[p] = Uint16Array.from(combos);
    weights[p] = Float32Array.from(combos, (c) => ordered[p][c]);
    source[p] = Int32Array.from(combos, (c) => (want.exact ? libIndex[p][permuteCombo(c, perm)] : -1));
    buckets[p] = combos.map((c) => readingChain([comboHi(c), comboLo(c)], board));
    bucketed[p] = Uint8Array.from(source[p], (s) => (s < 0 ? 1 : 0));
  }

  const nodes: SolvedNode[] = lib.nodes.map((node, index) => {
    if (node.kind !== "action") return { ...scaleNode(node, k), labels: [], children: node.children.map(() => -1) };
    const p = node.player;
    const n = hands[p].length;
    const m = lib.hands[p].length;
    const count = node.actions.length;
    const strategy = new Float32Array(count * n);
    const ev = new Float32Array(count * n);
    const table = tables[index] as BucketTable;
    for (let i = 0; i < n; i += 1) {
      const j = source[p][i];
      if (j >= 0) {
        for (let a = 0; a < count; a += 1) {
          strategy[a * n + i] = node.strategy[a * m + j];
          ev[a * n + i] = node.ev[a * m + j] * k;
        }
        continue;
      }
      const row = bucketRow(table, buckets[p][i]);
      for (let a = 0; a < count; a += 1) {
        strategy[a * n + i] = row ? row[1 + a] / row[0] : 1 / count;
        ev[a * n + i] = row ? (row[1 + count + a] / row[0]) * k : 0;
      }
    }
    return { ...scaleNode(node, k), strategy, ev };
  });

  const result: SolveResult = {
    ...lib,
    board: board.map(cardCode),
    pot: money.pot,
    stack: stackBb,
    hands,
    weights,
    value: [lib.value[0] * k, lib.value[1] * k],
    rootEv: [new Float32Array(hands[0].length), new Float32Array(hands[1].length)],
    nodes,
    scope: "flop",
  };
  return {
    ok: true,
    chunk,
    line: want.line,
    key: want.key,
    flop: want.flop,
    exact: want.exact,
    distance: want.distance,
    result,
    bucketed,
    scale: k,
    heroSeat: hero,
    villainSeat: villain,
    heroFirst,
    potBb: money.pot,
    stackBb,
    board,
    acts: streetActs(hand, "flop"),
  };
}

/** The entry as a solve the line-following code reads (`followSolvedLine`). */
function lineSolve(entry: FlopEntry) {
  return {
    result: entry.result,
    hero: (entry.heroFirst ? 0 : 1) as 0 | 1,
    input: { heroFirst: entry.heroFirst, heroSeat: entry.heroSeat, villainSeat: entry.villainSeat, stackBb: entry.stackBb },
  };
}

/* ------------------------------------------------------- narrowing - */

/** The narrowing model id of a hand whose flop reads the library. */
export const LIBRARY_MODEL = `floplib:${FLOP_PROFILE.tree}`;

export interface LibraryModel extends NarrowingModel {
  /** How the flop's actions were narrowed: every one by the library, some, or none. */
  flopSource(): "library" | "mixed" | "heuristic";
}

/**
 * The narrowing model of a hand that reads the library: on the flop, the
 * likelihood of an action is the solved strategy at the node the line has
 * reached (`L(c) = strategy[edge][c]`, the translation's mix for a size
 * between two of the tree's); where the line leaves the tree (a size more
 * than `OFF_TREE_DISTANCE` from any, a re-raise the tree has not), and on
 * later streets, `fallback`.
 */
export function libraryModel(entry: FlopEntry, fallback: NarrowingModel = heuristicModel): LibraryModel {
  const acts = entry.acts;
  let library = 0;
  let heuristic = 0;
  const id = `${LIBRARY_MODEL}+${fallback.id}`;
  const likelihood = (input: NarrowInput): Float64Array => {
    if (input.street !== "flop" || input.actionIndex === undefined) return fallback.likelihood(input);
    const k = acts.findIndex((a) => a.index === input.actionIndex);
    const at = k < 0 ? null : nodeOfAct(entry, acts, k);
    if (at === null) {
      heuristic += 1;
      return fallback.likelihood(input);
    }
    const node = entry.result.nodes[at];
    const mapped = mapAct(node, acts[k], entry.stackBb);
    if (!mapped || mapped.distance > OFF_TREE_DISTANCE) {
      heuristic += 1;
      return fallback.likelihood(input);
    }
    library += 1;
    const p = node.player;
    const n = entry.result.hands[p].length;
    const out = new Float64Array(NUM_COMBOS);
    entry.result.hands[p].forEach((combo, i) => {
      let l = 0;
      mapped.edges.forEach((edge, e) => {
        l += mapped.weights[e] * node.strategy[edge * n + i];
      });
      out[combo] = l;
    });
    return out;
  };
  return {
    id,
    likelihood,
    flopSource: () => (heuristic === 0 ? (library > 0 ? "library" : "heuristic") : library > 0 ? "mixed" : "heuristic"),
  };
}

/**
 * The node where the actor of `acts[k]` decides, followed exactly as grading
 * follows a line (`followSolvedLine`: sizes to the likelier side, an
 * opponent's size the solve hardly uses to one it does), or null: off the
 * tree, further than `OFF_TREE_DISTANCE` from it, or a line one of the two
 * ranges reaches under 2% of the time (a strategy there answers a sliver).
 */
function nodeOfAct(entry: FlopEntry, acts: readonly StreetAct[], k: number): number | null {
  const firstSeat = entry.heroFirst ? entry.heroSeat : entry.villainSeat;
  const actor: 0 | 1 = acts[k].seat === firstSeat ? 0 : 1;
  const found = followSolvedLine({ ...lineSolve(entry), hero: actor }, acts.slice(0, k), "flop");
  return found.ok && found.distance <= OFF_TREE_DISTANCE ? found.node : null;
}

/* ---------------------------------------------------------- grading - */

export interface FlopGrade extends GradeResult {
  ok: true;
  options: OptionAnalysis[];
  chosen: number;
  approximations: Approximation[];
  flop: FlopFacts;
}

export type FlopGradeMiss = { ok: false; reason: "flop-off-tree" | "flop-unreached"; detail: string };

const round2 = (value: number) => Math.round(value * 100) / 100;
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

/**
 * Grades the hero's flop decision with action index `actionIndex` from the
 * library: the line before it followed onto the tree, the hero's combo's
 * strategy and EV per option there (combo for combo, or by category), the
 * hero's own size graded as the better of its neighbours, §2's grade.
 */
export function gradeFlop(entry: FlopEntry, actionIndex: number, heroCards: readonly [number, number]): FlopGrade | FlopGradeMiss {
  const acts = entry.acts;
  const at = acts.findIndex((a) => a.index === actionIndex);
  if (at < 0) return { ok: false, reason: "flop-off-tree", detail: "the decision is not on the flop" };
  const solve = lineSolve(entry);
  const found = followSolvedLine(solve, acts.slice(0, at), "flop");
  if (!found.ok) return found;
  const { result } = entry;
  const node = result.nodes[found.node];
  const heroCombo = comboIndex(heroCards[0], heroCards[1]);
  const heroHand = result.hands[solve.hero].indexOf(heroCombo);
  if (heroHand < 0) return { ok: false, reason: "flop-off-tree", detail: "the hero's combo is not in the entry" };
  const options = optionsAt(result, node, heroHand);
  const act = acts[at];
  const mapped = mapAct(node, act, entry.stackBb);
  if (!mapped) return { ok: false, reason: "flop-off-tree", detail: `no ${act.type} for the hero at ${node.path}` };
  const distance = Math.max(found.distance, mapped.distance);
  const offTree = distance > OFF_TREE_DISTANCE;
  const best = gradeMapped(options, mapped, act.pot, offTree);
  if (!best) return { ok: false, reason: "flop-off-tree", detail: "nothing to grade against" };
  const { chosen, graded } = best;

  const bucketedHero = entry.bucketed[solve.hero][heroHand] === 1;
  const outOfRange = !(result.weights[solve.hero][heroHand] > 0);
  const approximations = new Set<Approximation>(["rake-profile", "coarse-river"]);
  if (!entry.exact) approximations.add("flop-mapped");
  if (!entry.exact || bucketedHero) approximations.add("library-bucketed");
  if (outOfRange) approximations.add("out-of-range");
  if (offTree) approximations.add("off-tree-size");
  else if (distance > TRANSLATED_DISTANCE) approximations.add("size-translated");
  if (result.exploitabilityPct > entry.chunk.header.targetPct) approximations.add("solver-unconverged");

  const flop: FlopFacts = {
    source: "library",
    line: entry.line.id,
    flop: entry.flop,
    mapped: !entry.exact,
    distance: round2(entry.distance),
    tree: entry.chunk.header.tree,
    path: node.path,
    iterations: result.iterations,
    exploitabilityPct: round3(result.exploitabilityPct),
    bucket: bucketedHero ? flopReadingBucket(heroCards, entry.board) : null,
    translated: distance > TRANSLATED_DISTANCE ? round3(distance) : null,
    reach: { hero: round3(found.reach.hero), villain: round3(found.reach.villain) },
  };
  return {
    ok: true,
    options,
    chosen,
    approximations: [...approximations].sort(),
    flop,
    grade: graded.grade,
    evLoss: round3(graded.evLoss),
    evLossPot: Number.isFinite(graded.evLossPot) ? round4(graded.evLossPot) : 1,
    freqDiff: round4(graded.freqDiff),
    score: round2(graded.score),
  };
}

/* ------------------------------------------------------------ study - */

/**
 * The study view of the hero's flop decision with action index
 * `actionIndex`, read from the entry (no solving): the node `gradeFlop`
 * reaches (the same `followSolvedLine`), the hero's whole range there as the
 * chunk plays it. The entry is already in the hand's own combos, suits and
 * pot (`libraryEntry`: combo for combo when the chunk is the hand's
 * canonical flop, whatever its suits; by category on a representative), so
 * the grid shows the real board's combos. Categories are the turn study's
 * (made hands, draws, nothing), which read a three-card board the same way.
 * Null where `gradeFlop` would not grade: the decision is not on the flop,
 * the line leaves the tree, or the hero's combo is not in the entry.
 */
export function flopStudyAt(entry: FlopEntry, actionIndex: number, heroCards: readonly [number, number]): RiverStudy | null {
  const at = entry.acts.findIndex((a) => a.index === actionIndex);
  if (at < 0) return null;
  const solve = lineSolve(entry);
  const found = followSolvedLine(solve, entry.acts.slice(0, at), "flop");
  if (!found.ok || entry.result.nodes[found.node]?.kind !== "action") return null;
  const heroCombo = comboIndex(heroCards[0], heroCards[1]);
  const heroHand = entry.result.hands[solve.hero].indexOf(heroCombo);
  if (heroHand < 0) return null;
  return studyAt(
    { result: entry.result, hero: solve.hero, heroCombo, heroHand, input: { board: entry.board, heroCards } },
    found.node,
    "flop",
    TURN_CATEGORIES,
    turnCategory,
  );
}
