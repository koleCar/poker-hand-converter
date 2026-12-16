/**
 * The river spot trainer: a realistic heads-up river, solved on demand, the
 * hero dealt a combo from their own range at the node, the answer graded
 * exactly as the analysis grades a real hand there (A4).
 *
 * ```
 * a preflop line from the charts (heads-up to the flop) ─▶ a random board
 *   ─▶ flop and turn lines from a small set of common patterns
 *   ─▶ the hand as text (handText.ts) ─▶ walkRanges: both ranges narrowed (narrowing.ts)
 *   ─▶ solveRiverSpot (the analysis' own river solve)
 *   ─▶ out of position first: the villain's action drawn from the solve's own frequencies
 *   ─▶ the hero's combo drawn from the hero's range at the node (reach-weighted)
 * answer ─▶ the hand plus the hero's action ─▶ gradeAnswer (analyzeHand, grade.ts)
 * ```
 *
 * **Why the solve the hero sees is the one that grades.** The walk does not
 * read the hero's cards and the solve adds the hero's combo only when it is
 * not already in the range, so dealing a combo from the range at the node
 * leaves both unchanged: `analyzeHand` on the finished hand re-runs the same
 * walk and the same solve and lands on the same node. The trainer never
 * grades with anything the analysis does not.
 *
 * **The ranges are the analysis' ranges**: the charts' preflop ranges,
 * narrowed through the flop and turn by the heuristic model (`heuristic/2`),
 * with every caveat that carries (`narrowing-heuristic`). The screen says so.
 */

import type { ChartPosition, ChartSet } from "../charts";
import {
  flopPlayersOf,
  followLine,
  riverStartFromTurn,
  solveRiverSpot,
  streetActs,
  walkLine,
  walkRanges,
  type FlopLibrary,
  type PlayerRanges,
  type RiverAct,
  type RiverSolve,
} from "../analysis";
import { cardCode, cardIndex } from "../equity/evaluator";
import type { PhfHand } from "../phf/types";
import { comboHi, comboLo, NUM_COMBOS, rangesAt, type ActionKind, type SolvedNode } from "../solver";
import { buildContext } from "../stats/context";
import {
  handUpTo,
  lastHeroDecision,
  scriptHand,
  scriptMoney,
  seatOf,
  type HandScript,
  type ScriptAct,
} from "./handText";
import { betBucket, keepClasses, type DealFocus } from "./focusDeal";
import { HEADS_UP_SEATS, lineActs, PREFLOP_SEATS, PURE_FREQ, trainerSet, type DealBias } from "./preflop";
import { drawClosedLine, laterFlopOptions, plannedChunk, solvedStart, stepAct, type SolvedFlop } from "./flop";
import { pickOne, pickWeighted, seeded, type Rng } from "./rng";
import { solveToTurn } from "./turn";

export const RIVER_POTS = ["srp", "3bp", "limped"] as const;
export type RiverPot = (typeof RIVER_POTS)[number];
export const RIVER_SEATS = ["ip", "oop"] as const;
export type RiverSeat = (typeof RIVER_SEATS)[number];

/** A heads-up preflop line as a chart line key (one letter per action, folds included). */
export interface RiverLine {
  id: string;
  pot: RiverPot;
  line: string;
  /** The table the key is spelled over, in preflop order: the heads-up sets' `SB, BB`; 6-max when absent. */
  seats?: readonly ChartPosition[];
}

/**
 * The preflop lines a river spot starts from: the common heads-up pots, all
 * reached by the charts with real frequency. A flat the charts almost never
 * make (the button calling a cutoff open, 0.2%) is left out: its range would
 * be a handful of combos.
 */
export const RIVER_LINES: readonly RiverLine[] = [
  { id: "utg-bb", pot: "srp", line: "rffffc" },
  { id: "hj-bb", pot: "srp", line: "frfffc" },
  { id: "co-bb", pot: "srp", line: "ffrffc" },
  { id: "btn-bb", pot: "srp", line: "fffrfc" },
  { id: "btn-sb", pot: "srp", line: "fffrcf" },
  { id: "sb-bb", pot: "srp", line: "ffffrc" },
  { id: "co-btn-3bet", pot: "3bp", line: "ffrrffc" },
  { id: "co-bb-3bet", pot: "3bp", line: "ffrffrc" },
  { id: "btn-sb-3bet", pot: "3bp", line: "fffrrfc" },
  { id: "btn-bb-3bet", pot: "3bp", line: "fffrfrc" },
  { id: "sb-bb-3bet", pot: "3bp", line: "ffffrrc" },
  { id: "sb-limp", pot: "limped", line: "ffffck" },
];

/**
 * The heads-up sets' lines (`charts/8`, `charts/9`; the flop library's
 * `FLOP_LINES_HU` without the 4-bet pot): the small blind's open called, its
 * 3-bet pot, the limp checked and the limp raised and called. The small
 * blind is the button, so the big blind is out of position on every one.
 * Their ids say `hu-`, so a kept answer (`trainer_results.spot`,
 * `<line id>:<hero seat>`) never reads as a 6-max line's.
 */
export const RIVER_LINES_HU: readonly RiverLine[] = [
  { id: "hu-sb-bb", pot: "srp", line: "rc", seats: HEADS_UP_SEATS },
  { id: "hu-sb-limp-raise", pot: "srp", line: "crc", seats: HEADS_UP_SEATS },
  { id: "hu-sb-bb-3bet", pot: "3bp", line: "rrc", seats: HEADS_UP_SEATS },
  { id: "hu-sb-limp", pot: "limped", line: "ck", seats: HEADS_UP_SEATS },
];

/** One flop or turn line, by who acts: `o` out of position, `i` in position. */
export interface StreetPattern {
  id: string;
  steps: ReadonlyArray<readonly ["o" | "i", "check" | "call" | "bet", number?]>;
}

const PATTERNS: Record<string, StreetPattern> = {
  xx: { id: "xx", steps: [["o", "check"], ["i", "check"]] },
  xb33: { id: "xb33", steps: [["o", "check"], ["i", "bet", 0.33], ["o", "call"]] },
  xb75: { id: "xb75", steps: [["o", "check"], ["i", "bet", 0.75], ["o", "call"]] },
  b33: { id: "b33", steps: [["o", "bet", 0.33], ["i", "call"]] },
  b75: { id: "b75", steps: [["o", "bet", 0.75], ["i", "call"]] },
};

/**
 * The flop and turn lines a picked spot can name, out of position first:
 * checked through, a check then a bet called, a bet called (33% or 75%).
 */
export const STREET_LINES = ["xx", "xb33", "xb75", "b33", "b75"] as const;
export type StreetLineId = (typeof STREET_LINES)[number];

/** A named street line's pattern; null for a name it does not know. */
export function streetPattern(id: string | null | undefined): StreetPattern | null {
  return id && (STREET_LINES as readonly string[]).includes(id) ? PATTERNS[id] : null;
}

/**
 * `n` board cards: the fixed ones where they are given, the rest taken from
 * the shuffled deck in order (skipping the fixed ones). With nothing fixed,
 * exactly the deck's first `n`, so an unpicked seed deals what it always
 * did. Null when a fixed card is not a card or is given twice.
 */
export function boardFrom(deck: readonly number[], n: number, fixed?: ReadonlyArray<string | null> | null): number[] | null {
  const pinned = (fixed ?? []).slice(0, n);
  if (!pinned.some(Boolean)) return deck.slice(0, n);
  const taken = new Set<number>();
  const out: Array<number | null> = [];
  for (let i = 0; i < n; i += 1) {
    const code = pinned[i];
    if (!code) {
      out.push(null);
      continue;
    }
    let index: number;
    try {
      index = cardIndex(code);
    } catch {
      return null;
    }
    if (!(index >= 0 && index < 52) || taken.has(index)) return null;
    taken.add(index);
    out.push(index);
  }
  const rest = deck.filter((card) => !taken.has(card));
  let k = 0;
  return out.map((card) => card ?? rest[k++]);
}

/** How often each pattern is played, by who has the initiative (the preflop raiser). */
export const PATTERN_WEIGHTS: Record<"ip" | "oop" | "none", Record<"flop" | "turn", Array<[string, number]>>> = {
  // The preflop raiser in position: c-bets or checks back; the caller rarely leads.
  ip: {
    flop: [["xb33", 0.45], ["xb75", 0.15], ["xx", 0.32], ["b33", 0.06], ["b75", 0.02]],
    turn: [["xb75", 0.3], ["xb33", 0.15], ["xx", 0.4], ["b75", 0.1], ["b33", 0.05]],
  },
  // The preflop raiser out of position: leads or checks; the caller stabs after a check.
  oop: {
    flop: [["b33", 0.4], ["b75", 0.12], ["xx", 0.3], ["xb33", 0.13], ["xb75", 0.05]],
    turn: [["b75", 0.3], ["b33", 0.12], ["xx", 0.35], ["xb75", 0.15], ["xb33", 0.08]],
  },
  none: {
    flop: [["xx", 0.4], ["xb33", 0.25], ["b33", 0.25], ["xb75", 0.05], ["b75", 0.05]],
    turn: [["xx", 0.4], ["xb75", 0.2], ["b75", 0.2], ["xb33", 0.1], ["b33", 0.1]],
  },
};

/** A bet that would put in more than this share of what is behind is played as a check instead: no all-ins before the river. */
const MAX_BET_SHARE = 0.6;
/** The villain's river action is drawn only from actions the solve takes at least this often (the analysis remapped sizes under 1% until analysis/38; it now uses `MIN_LINE_REACH`). */
export const MIN_VILLAIN_FREQ = 0.01;
/** Attempts before giving up on a seed (a line the solve never reaches, a range emptied by the board). */
export const MAX_ATTEMPTS = 12;
/** `borderline`: the floor every combo keeps. */
const BORDERLINE_FLOOR = 0.1;
/**
 * `borderline`: a pure play (`PURE_FREQ`) that earns at least this share of
 * the pot over the next best option is an obvious one, never dealt (calling
 * a jam with a made flush, folding air to a bet). Measured on 40 river
 * spots: about 30% of the range facing a bet, 6% otherwise.
 */
export const OBVIOUS_GAP_POT = 0.1;

/** The hero's preflop role on a river line: the last raiser, or the one who called. */
export const RIVER_ROLES = ["pfr", "caller"] as const;
export type RiverRole = (typeof RIVER_ROLES)[number];

export interface RiverSpotOptions extends DealFocus {
  /**
   * Chart set id: the default (6-max) set when absent, or a heads-up set
   * (`RIVER_LINES_HU`): the set the preflop is dealt from. The ranges are
   * the analysis' own, from the set it picks for the hand.
   */
  set?: string | null;
  pot?: RiverPot | "any";
  seat?: RiverSeat | "any";
  /** Only lines where the hero raised preflop last (`pfr`) or called (`caller`); a limped pot is neither. */
  role?: RiverRole | "any";
  bias?: DealBias;
  /**
   * In position only (the villain acts first there): deal only spots where
   * the villain checked (`check`) or bet (`bet`). Asking for either makes the
   * hero the in-position player. Additive (Learn, L1); absent means any.
   * `check-bet`: out of position, the hero checked and the villain bet
   * (Analytics, Step 9).
   */
  facing?: "check" | "bet" | "check-bet" | "any";
  /** Only lines where the hero sits in this seat (Analytics' spot); any when absent. */
  hero?: ChartPosition | null;
  /** Only lines against this villain; any when absent. */
  villain?: ChartPosition | null;
  /** Only this line, by id (`btn-bb`): the Trainer's picked spot. Any that fits when absent. */
  line?: string | null;
  /** Cards the board must hold, by position (null: drawn); the rest are dealt as always. */
  board?: ReadonlyArray<string | null> | null;
  /** The flop played this way (`STREET_LINES`) rather than drawn from the common patterns. */
  flopLine?: StreetLineId | null;
  /** The turn played this way. */
  turnLine?: StreetLineId | null;
}

/** The seat a spot filter pins: a `facing` filter is an in-position spot by definition. */
export function filterSeat(options: Pick<RiverSpotOptions, "seat" | "facing">): RiverSeat | "any" {
  if (options.facing === "check-bet") return "oop";
  if (options.facing === "check" || options.facing === "bet") return "ip";
  return options.seat ?? "any";
}

/**
 * The villain's first actions a `facing` filter allows, as weights over the
 * root's actions. With a `size` bucket, a bet faced (`bet`, `check-bet`) is
 * one of that bucket.
 */
export function facingWeights(
  actions: ReadonlyArray<{ kind: ActionKind; sizePot?: number }>,
  frequency: ArrayLike<number>,
  facing: RiverSpotOptions["facing"],
  minFreq: number,
  size: string | null = null,
): number[] {
  const betting = facing === "bet" || facing === "check-bet";
  return actions.map((action, i) => {
    const f = frequency[i];
    if (!(f >= minFreq)) return 0;
    if (facing === "check" && action.kind !== "check") return 0;
    if (betting && action.kind === "check") return 0;
    if (betting && size && betBucket(action.sizePot ?? 0) !== size) return 0;
    return f;
  });
}

/** The seatings a filter's hero and villain seats allow (none asked: all). */
export function pinnedSeatings<S extends { hero: ChartPosition; villain: ChartPosition }>(
  seatings: readonly S[],
  options: Pick<RiverSpotOptions, "hero" | "villain">,
): S[] {
  return seatings.filter((s) => (!options.hero || s.hero === options.hero) && (!options.villain || s.villain === options.villain));
}

export interface RiverMenuItem {
  kind: ActionKind;
  /** Bet / raise / all-in: the hero's river total after it, bb. */
  to: number;
  /** Chips it puts in, bb. */
  amount: number;
  /** Fraction of the pot (a raise: its increment over the pot after the call). */
  sizePot: number;
}

export interface RiverTrainerSpot {
  kind: "river";
  seed: number;
  set: string;
  lineId: string;
  pot: RiverPot;
  hero: ChartPosition;
  villain: ChartPosition;
  seat: RiverSeat;
  board: string[];
  /** The library's canonical flop the spot was dealt on (its chunk); null for one dealt without the library. */
  flop: string | null;
  cards: [string, string];
  /** The hand up to the hero's river decision. */
  script: HandScript;
  hand: PhfHand;
  menu: RiverMenuItem[];
  /** Pot at the decision and the bet to call, bb. */
  potBb: number;
  toCallBb: number;
  /** Effective stack at the start of the river, bb. */
  stackBb: number;
  /** The villain's river action before the hero's, if the villain acts first. */
  facing: { kind: ActionKind; to: number; sizePot: number } | null;
  /** Where each preflop range came from (`chart` or the labelled `placeholder`). */
  sources: { hero: "chart" | "placeholder"; villain: "chart" | "placeholder" };
  model: string;
  iterations: number;
  exploitabilityPct: number;
}

/** The lines the chart set can play: its table's lines (heads-up or 6-max), every raise and call in its tree. */
export function riverLines(charts: ChartSet, pot: RiverPot | "any" = "any"): RiverLine[] {
  return (charts.game.players === 2 ? RIVER_LINES_HU : RIVER_LINES).filter((line) => {
    if (pot !== "any" && line.pot !== pot) return false;
    try {
      lineActs(charts, line.line);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * The two players who see the flop on a line, out of position first: the
 * blinds first, then the rest in preflop order (6-max unless `seats` is
 * given); heads-up the big blind, the small blind being the button.
 */
export function flopPlayers(line: string, seats: readonly ChartPosition[] = PREFLOP_SEATS): [ChartPosition, ChartPosition] {
  return flopPlayersOf(line, seats);
}

/** The last raiser on a preflop line, or null for a limped pot. */
export function raiserOf(line: string, seats: readonly ChartPosition[] = PREFLOP_SEATS): ChartPosition | null {
  let last: ChartPosition | null = null;
  for (const step of walkLine(line, seats).steps) if (step.code === "r" || step.code === "a") last = step.position;
  return last;
}

/** One way a river spot can be dealt: a line, the hero's side, and who that makes the hero. */
export interface RiverSeating {
  line: RiverLine;
  seat: RiverSeat;
  hero: ChartPosition;
  villain: ChartPosition;
  /** The hero's preflop role; `limped` in a limped pot. */
  role: RiverRole | "limped";
}

/**
 * Every (line, side) the river trainer can deal under a filter, from
 * {@link RIVER_LINES} alone (no chart set needed): what a study plan links to,
 * and — as `<line id>:<hero seat>` — what it counts the trainer's answers by
 * (`trainer_results.spot` and `.position`).
 */
export function riverSeatings(filter: Pick<RiverSpotOptions, "pot" | "seat" | "role"> = {}, lines: readonly RiverLine[] = RIVER_LINES): RiverSeating[] {
  const out: RiverSeating[] = [];
  for (const line of lines) {
    if (filter.pot && filter.pot !== "any" && line.pot !== filter.pot) continue;
    const [oop, ip] = flopPlayers(line.line, line.seats);
    const raiser = raiserOf(line.line, line.seats);
    for (const seat of RIVER_SEATS) {
      if (filter.seat && filter.seat !== "any" && seat !== filter.seat) continue;
      const hero = seat === "ip" ? ip : oop;
      const role: RiverSeating["role"] = raiser === null ? "limped" : raiser === hero ? "pfr" : "caller";
      if (filter.role && filter.role !== "any" && role !== filter.role) continue;
      out.push({ line, seat, hero, villain: seat === "ip" ? oop : ip, role });
    }
  }
  return out;
}

export const round2 = (value: number) => Math.round(value * 100) / 100;

/** A line's table in a script: its seats when it names them (heads-up), else nothing (6-max). */
export const scriptSeats = (line: Pick<RiverLine, "seats">): Pick<HandScript, "seats"> => (line.seats ? { seats: line.seats } : {});

/** A line's table in a script, with its stacks and, on an ante set, the ante every seat posts (so the hand reads that set). */
export const scriptTable = (set: ChartSet, line: Pick<RiverLine, "seats">): Pick<HandScript, "seats" | "ante" | "stackBb"> => ({
  ...scriptSeats(line),
  ...(set.game.ante ? { ante: set.game.ante } : {}),
  stackBb: set.game.stackBb,
});

/** A street pattern as script actions, sized against the pot; a bet too big for the stacks becomes a check. */
export function patternActs(
  pattern: StreetPattern,
  oop: ChartPosition,
  ip: ChartPosition,
  pot: number,
  behind: number,
): ScriptAct[] {
  const bet = pattern.steps.find((step) => step[1] === "bet");
  if (bet && (bet[2] ?? 0) * pot > MAX_BET_SHARE * behind) return patternActs(PATTERNS.xx, oop, ip, pot, behind);
  return pattern.steps.map(([who, type, size]) => {
    const position = who === "o" ? oop : ip;
    return type === "bet" ? { position, type, to: round2((size ?? 0) * pot) } : { position, type };
  });
}

export function drawPattern(weights: Array<[string, number]>, rng: Rng): StreetPattern {
  return PATTERNS[weights[pickWeighted(weights.map(([, w]) => w), rng)][0]];
}

/** Which flop lines a turn spot may follow (Learn L3): the flop checked through, or a bet called; any when absent. */
export type FlopLineFilter = "checked" | "bet" | "any";

/**
 * The flop pattern under a filter: `checked` is the check-through (nothing
 * drawn), `bet` one of the patterns with a bet, drawn by the same weights; no
 * filter draws as always, so an unfiltered seed deals what it always did.
 */
export function drawFlopPattern(weights: Array<[string, number]>, filter: FlopLineFilter | undefined, rng: Rng): StreetPattern {
  if (filter === "checked") return PATTERNS.xx;
  if (filter === "bet") return drawPattern(weights.filter(([id]) => id !== "xx"), rng);
  return drawPattern(weights, rng);
}

export function menuOf(solve: Pick<RiverSolve, "result">, node: number): RiverMenuItem[] {
  return solve.result.nodes[node].actions.map((action) => ({
    kind: action.kind,
    to: round2(action.to),
    amount: round2(action.amount),
    sizePot: Math.round(action.sizePot * 1000) / 1000,
  }));
}

export function shuffled(rng: Rng): number[] {
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Whether hand `i` (of `n`) plays one option purely at `at` and it wins clearly over every other (`OBVIOUS_GAP_POT`). */
export function obviousHand(at: SolvedNode, n: number, i: number): boolean {
  const count = at.actions.length;
  if (count < 2 || at.ev.length < count * n || !(at.pot > 0)) return false;
  let pure = false;
  let best = -Infinity;
  let second = -Infinity;
  for (let a = 0; a < count; a += 1) {
    if (at.strategy[a * n + i] >= PURE_FREQ) pure = true;
    const ev = at.ev[a * n + i];
    if (ev > best) {
      second = best;
      best = ev;
    } else if (ev > second) {
      second = ev;
    }
  }
  return pure && best - second >= OBVIOUS_GAP_POT * at.pot;
}

/**
 * `borderline`: the dealing weights without the obvious hands at the node
 * (`obviousHand`), after any narrowing to hand classes; unchanged when that
 * would leave nothing to deal, so a board where every hand is obvious still
 * deals. Changes nothing for `range`.
 */
export function dropObvious(weights: Float64Array, solve: Pick<RiverSolve, "result" | "hero">, node: number, bias: DealBias = "range"): Float64Array {
  if (bias !== "borderline") return weights;
  const at = solve.result.nodes[node];
  const n = solve.result.hands[solve.hero].length;
  const kept = weights.map((w, i) => (w > 0 && obviousHand(at, n, i) ? 0 : w));
  return kept.some((w) => w > 0) ? kept : weights;
}

/** Per hand of the hero at the node: how often it is dealt (reach, × interest when `borderline`; `dropObvious` then drops the obvious ones). */
export function riverDealingWeights(solve: Pick<RiverSolve, "result" | "hero">, node: number, bias: DealBias = "range"): Float64Array {
  const result = solve.result;
  const reach = rangesAt(result, node)[solve.hero];
  const at = result.nodes[node];
  const n = result.hands[solve.hero].length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    if (!(reach[i] > 0)) continue;
    if (bias === "borderline") {
      let max = 0;
      for (let a = 0; a < at.actions.length; a += 1) max = Math.max(max, at.strategy[a * n + i]);
      out[i] = reach[i] * (BORDERLINE_FLOOR + 1 - max);
    } else {
      out[i] = reach[i];
    }
  }
  return out;
}

/** A river solved for a seed's line, seat and board, before anything is dealt to the hero. */
export interface RiverSetup {
  /** The chart set the preflop was dealt from. */
  set: string;
  line: RiverLine;
  seat: RiverSeat;
  hero: ChartPosition;
  villain: ChartPosition;
  /** Five cards. */
  board: string[];
  /** The hand through the turn, the river dealt and empty. */
  toRiver: HandScript;
  heroFirst: boolean;
  potBb: number;
  stack: number;
  villainSeat: number;
  solve: RiverSolve;
  /** The library's canonical flop it starts from; null without the library. */
  flop: string | null;
  sources: { hero: "chart" | "placeholder"; villain: "chart" | "placeholder" };
  model: string;
}

/** One of the lines and sides the filters allow, drawn: who the hero and the villain are. Null when none does. */
export function drawSeating(
  lines: readonly RiverLine[],
  options: Pick<RiverSpotOptions, "seat" | "facing" | "role" | "hero" | "villain" | "line">,
  rng: Rng,
): Pick<RiverSeating, "line" | "seat" | "hero" | "villain"> | null {
  const held = lines.filter((l) => !options.line || l.id === options.line);
  if (held.length === 0) return null;
  const wantSeat = filterSeat(options);
  if ((options.role && options.role !== "any") || options.hero || options.villain) {
    // A role (or a seat) pins who the hero is on each line: draw among the seatings that fit.
    const seatings = pinnedSeatings(riverSeatings({ seat: wantSeat, role: options.role }, held), options);
    return seatings.length > 0 ? pickOne(seatings, rng) : null;
  }
  const line = pickOne(held, rng);
  const seat = wantSeat !== "any" ? wantSeat : rng() < 0.5 ? "ip" : "oop";
  const [oop, ip] = flopPlayers(line.line, line.seats);
  return { line, seat, hero: seat === "ip" ? ip : oop, villain: seat === "ip" ? oop : ip };
}

/** Who has the initiative on a line: the last preflop raiser's side, or nobody in a limped pot. */
export function initiativeOf(line: RiverLine): "ip" | "oop" | "none" {
  const raiser = raiserOf(line.line, line.seats);
  if (raiser === null) return "none";
  return raiser === flopPlayers(line.line, line.seats)[1] ? "ip" : "oop";
}

/** A river's hand up to its deal, with both ranges as the card comes. */
interface ToRiver {
  board: number[];
  toRiver: HandScript;
  ranges: PlayerRanges;
  narrowing: "heuristic" | "turn-solver";
  sources: RiverSetup["sources"];
  model: string;
}

/**
 * The road to a river from a solved flop (the Trainer's): the flop played as
 * its solve plays it, the turn solved from there and played the same way
 * (the sizes are the solves' own), both ranges read off the solved turn - as
 * the analysis narrows a played hand's river. Null when the turn is not
 * played the way asked for, or nothing is left to bet.
 */
function solvedToRiver(
  charts: ChartSet,
  set: ChartSet,
  base: Omit<HandScript, "board">,
  seating: Pick<RiverSeating, "line" | "seat" | "hero" | "villain">,
  options: RiverSpotOptions,
  from: SolvedFlop,
  rng: Rng,
): ToRiver | null {
  const start = solvedStart(from, options, 5, rng);
  if (!start) return null;
  const [oop, ip] = flopPlayers(seating.line.line, seating.line.seats);
  const toTurn: HandScript = { ...base, board: start.board.map(cardCode), flop: start.flop, turn: [] };
  const turn = solveToTurn(charts, set, toTurn, seating, from, start.board.slice(0, 4));
  if (!turn) return null;
  const played = drawClosedLine(turn.solve.result, { line: options.turnLine }, rng);
  if (!played) return null;
  const toRiver: HandScript = {
    ...toTurn,
    turn: played.steps.map((step) => stepAct(turn.solve.result, step, step.player === 0 ? oop : ip)),
    river: [],
  };
  // The turn as the hand has it, followed as the grade follows it.
  const hand = scriptHand({ ...toRiver, river: [{ position: oop, type: "check" }] });
  const arrived = riverStartFromTurn(turn.solve, streetActs(hand, "turn"), start.board[4]);
  if (!arrived.ok) return null;
  return { board: start.board, toRiver, ranges: arrived.ranges, narrowing: "turn-solver", sources: turn.sources, model: turn.model };
}

/** The road to a river without the library (the Learn exercises): a random board, common patterns at 33% and 75%, the heuristic narrowing. */
function drawnToRiver(
  charts: ChartSet,
  base: Omit<HandScript, "board">,
  seating: Pick<RiverSeating, "line" | "hero" | "villain">,
  options: RiverSpotOptions,
  rng: Rng,
): ToRiver | null {
  const { line, hero, villain } = seating;
  const [oop, ip] = flopPlayers(line.line, line.seats);
  const boardIdx = boardFrom(shuffled(rng), 5, options.board);
  if (!boardIdx) return null;
  const dealt: HandScript = { ...base, board: boardIdx.map(cardCode) };
  const weights = PATTERN_WEIGHTS[initiativeOf(line)];

  // Flop and turn, sized against the pot as it stands.
  const afterPre = scriptMoney(dealt);
  const flopPattern = streetPattern(options.flopLine) ?? drawPattern(weights.flop, rng);
  const flop = patternActs(flopPattern, oop, ip, afterPre.pot, Math.min(afterPre.behind[oop], afterPre.behind[ip]));
  const afterFlop = scriptMoney({ ...dealt, flop });
  const turnPattern = streetPattern(options.turnLine) ?? drawPattern(weights.turn, rng);
  const turn = patternActs(turnPattern, oop, ip, afterFlop.pot, Math.min(afterFlop.behind[oop], afterFlop.behind[ip]));
  const toRiver: HandScript = { ...dealt, flop, turn, river: [] };

  // Both ranges as the river comes, exactly as the analysis walks them. The
  // walk records them at the river's first action (before narrowing by it),
  // so the hand it reads carries a placeholder first river action.
  const hand = scriptHand({ ...toRiver, river: [{ position: oop, type: "check" }] });
  const walk = walkRanges(hand, buildContext(hand), seatOf(hero, line.seats), seatOf(villain, line.seats), charts);
  if (!walk.ok || !walk.riverStart) return null;
  return { board: boardIdx, toRiver, ranges: walk.riverStart, narrowing: "heuristic", sources: walk.sources, model: walk.model };
}

/**
 * A line, a board, flop and turn lines and the river solved from both
 * narrowed ranges: the first half of a river spot, and what the river split
 * and paint read (Learn L3). Null when the attempt does not reach a solve.
 * Draws from `rng` in the order a river spot always has, so a seed deals the
 * same spot it did before the split existed.
 *
 * `from`: a flop of the library (the Trainer, always): {@link solvedToRiver}.
 */
export function riverSetup(charts: ChartSet, options: RiverSpotOptions, rng: Rng, seed: number, from: SolvedFlop | null = null): RiverSetup | null {
  // The set the preflop is dealt from; `charts` (the library) is what the walk and the solve read, as the analysis does.
  const set = trainerSet(charts, options.set);
  const seating = from ? from.plan : drawSeating(riverLines(set, options.pot ?? "any"), options, rng);
  if (!seating) return null;
  const { line, seat, hero, villain } = seating;
  const [oop] = flopPlayers(line.line, line.seats);
  const base: Omit<HandScript, "board"> = { id: `TR${seed.toString(36)}`, hero, heroCards: null, ...scriptTable(set, line), preflop: lineActs(set, line.line) };
  const road = from ? solvedToRiver(charts, set, base, seating, options, from, rng) : drawnToRiver(charts, base, seating, options, rng);
  if (!road) return null;
  const { board: boardIdx, toRiver, ranges } = road;
  const money = scriptMoney(toRiver);
  const potBb = money.streetPot.river ?? 0;
  const behind = money.streetBehind.river ?? {};
  const stack = Math.min(behind[hero] ?? 0, behind[villain] ?? 0);
  if (!(potBb > 0) || !(stack > 0)) return null;

  // Solve with a stand-in hero combo from the range itself (the heaviest), so
  // the solve is the one any combo of the range gets.
  let standIn = -1;
  for (let c = 0; c < NUM_COMBOS; c += 1) {
    if (standIn < 0 || ranges.hero[c] > ranges.hero[standIn]) standIn = c;
  }
  if (standIn < 0 || !(ranges.hero[standIn] > 0)) return null;
  const heroFirst = seat === "oop";
  const heroSeat = seatOf(hero, line.seats);
  const villainSeat = seatOf(villain, line.seats);
  const solve = solveRiverSpot({
    hand: scriptHand({ ...toRiver, river: [{ position: oop, type: "check" }] }),
    heroSeat,
    villainSeat,
    heroFirst,
    heroCards: [comboHi(standIn), comboLo(standIn)],
    board: boardIdx,
    potBb,
    stackBb: stack,
    ranges,
    narrowing: road.narrowing,
    charts,
    model: road.model,
    key: {
      players: set.game.players,
      stackBucket: `${set.game.stackBb}bb`,
      preflopLine: line.pot,
      positions: heroFirst ? [hero, villain] : [villain, hero],
    },
  });
  if (!solve.ok) return null;
  return {
    set: set.id,
    line,
    seat,
    hero,
    villain,
    board: boardIdx.map(cardCode),
    toRiver,
    heroFirst,
    potBb,
    stack,
    villainSeat,
    solve,
    flop: from?.plan.flop ?? null,
    sources: road.sources,
    model: road.model,
  };
}

function attempt(charts: ChartSet, options: RiverSpotOptions, rng: Rng, seed: number, from: SolvedFlop | null): RiverTrainerSpot | null {
  const setup = riverSetup(charts, options, rng, seed, from);
  if (!setup) return null;
  const { line, seat, hero, villain, board, toRiver, heroFirst, potBb, stack, villainSeat, solve } = setup;

  // In position: the villain acts first, as the solve plays its range.
  const acts: RiverAct[] = [];
  let facing: RiverTrainerSpot["facing"] = null;
  const riverActs: ScriptAct[] = [];
  if (heroFirst && options.facing === "check-bet") {
    // Out of position facing a bet: the hero checks, the villain bets as the solve plays its range.
    const root = solve.result.nodes[0];
    const check = root.actions.findIndex((action) => action.kind === "check");
    const after = check >= 0 ? solve.result.nodes[root.children[check]] : undefined;
    if (!after || after.kind !== "action") return null;
    const pick = pickWeighted(facingWeights(after.actions, after.frequency, "check-bet", MIN_VILLAIN_FREQ, options.size ?? null), rng);
    if (pick < 0) return null;
    const action = after.actions[pick];
    const to = round2(action.to);
    const heroSeat = seatOf(hero, line.seats);
    riverActs.push({ position: hero, type: "check" }, { position: villain, type: "bet", to });
    acts.push(
      { index: 0, seat: heroSeat, type: "check", to: 0, allIn: false, pot: potBb, toCall: 0, sizePot: null },
      { index: 1, seat: villainSeat, type: "bet", to, allIn: action.kind === "allin", pot: potBb, toCall: 0, sizePot: potBb > 0 ? to / potBb : null },
    );
    facing = { kind: action.kind, to, sizePot: Math.round(action.sizePot * 1000) / 1000 };
  } else if (!heroFirst) {
    const root = solve.result.nodes[0];
    const pick = pickWeighted(facingWeights(root.actions, root.frequency, options.facing, MIN_VILLAIN_FREQ, options.size ?? null), rng);
    if (pick < 0) return null;
    const action = root.actions[pick];
    const to = round2(action.to);
    if (action.kind === "check") {
      riverActs.push({ position: villain, type: "check" });
      acts.push({ index: 0, seat: villainSeat, type: "check", to: 0, allIn: false, pot: potBb, toCall: 0, sizePot: null });
    } else {
      riverActs.push({ position: villain, type: "bet", to });
      acts.push({
        index: 0,
        seat: villainSeat,
        type: "bet",
        to,
        allIn: action.kind === "allin",
        pot: potBb,
        toCall: 0,
        sizePot: potBb > 0 ? to / potBb : null,
      });
      facing = { kind: action.kind, to, sizePot: Math.round(action.sizePot * 1000) / 1000 };
    }
  }
  const found = followLine(solve, acts);
  if (!found.ok) return null;

  // The hero's combo, from the hero's range at the node (of the classes asked for).
  const weights = dropObvious(
    keepClasses(riverDealingWeights(solve, found.node, options.bias ?? "range"), solve.result.hands[solve.hero], board.map(cardIndex), options),
    solve,
    found.node,
    options.bias,
  );
  const i = pickWeighted(weights, rng);
  if (i < 0) return null;
  const combo = solve.result.hands[solve.hero][i];
  const cards: [string, string] = [cardCode(comboHi(combo)), cardCode(comboLo(combo))];
  const script: HandScript = { ...toRiver, heroCards: cards, river: riverActs };
  const node = solve.result.nodes[found.node];

  return {
    kind: "river",
    seed,
    set: setup.set,
    lineId: line.id,
    pot: line.pot,
    hero,
    villain,
    seat,
    board,
    flop: setup.flop,
    cards,
    script,
    hand: handUpTo(scriptHand(script), Number.MAX_SAFE_INTEGER),
    menu: menuOf(solve, found.node),
    potBb: round2(node.pot),
    toCallBb: round2(node.toCall),
    stackBb: round2(stack),
    facing,
    sources: setup.sources,
    model: setup.model,
    iterations: solve.result.iterations,
    exploitabilityPct: Math.round(solve.result.exploitabilityPct * 1000) / 1000,
  };
}

/**
 * Generates a river spot from `seed`. Deterministic: the same chart set,
 * options and seed give the same spot. Null when no attempt produced a spot
 * the solve reaches (rare; the caller tries another seed). With the flop
 * library (the Trainer, always), only from a flop it holds, the seed's chunk
 * loaded (`laterChunkFor`): null when it holds none the options allow.
 */
export function generateRiverSpot(charts: ChartSet, options: RiverSpotOptions, seed: number, library: FlopLibrary | null = null): RiverTrainerSpot | null {
  const rng = seeded(seed);
  const from = library ? plannedChunk(charts, library, laterFlopOptions(options), rng) : null;
  if (library && !from) return null;
  for (let tries = 0; tries < MAX_ATTEMPTS; tries += 1) {
    const spot = attempt(charts, options, rng, seed, from);
    if (spot) return spot;
  }
  return null;
}

/** The hero's script action for a menu item. */
function riverAct(spot: RiverTrainerSpot, item: RiverMenuItem): ScriptAct {
  const position = spot.hero;
  switch (item.kind) {
    case "fold":
      return { position, type: "fold" };
    case "check":
      return { position, type: "check" };
    case "call":
      return { position, type: "call" };
    case "bet":
      return { position, type: "bet", to: item.to };
    case "raise":
      return { position, type: "raise", to: item.to };
    default:
      // All-in: everything behind.
      return { position, type: spot.toCallBb > 0 ? "raise" : "bet", to: spot.script.stackBb };
  }
}

/** The spot's hand with the hero's answer appended, and the answer's action index. */
export function riverAnswer(spot: RiverTrainerSpot, menuIndex: number): { hand: PhfHand; actionIndex: number } {
  const item = spot.menu[menuIndex];
  if (!item) throw new RangeError(`no menu item ${menuIndex}`);
  const hand = scriptHand({ ...spot.script, river: [...(spot.script.river ?? []), riverAct(spot, item)] });
  const decision = lastHeroDecision(hand);
  if (!decision || decision.street !== "river") throw new RangeError("the answer did not parse as a hero river decision");
  return { hand, actionIndex: decision.index };
}
