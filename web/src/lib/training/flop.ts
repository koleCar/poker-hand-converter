/**
 * The flop spot trainer (Learn L2): a heads-up flop from Rail's flop library
 * (A5b), the hero dealt a combo from their range at the node, the answer
 * graded exactly as the analysis grades a real hand's flop there.
 *
 * ```
 * a line of the set's table (`flopLinesFor`: 6-max, or the heads-up sets' FLOP_LINES_HU)
 *   and a flop the library holds (`flopPlan`)
 *   ─▶ the chunk, with its suits relabelled at random (the same canonical flop: exact, never mapped)
 *   ─▶ the line's flop actions before the hero's decision, drawn from the solve's own frequencies (`heroNode`)
 *   ─▶ the hero's combo drawn from the hero's range at the node
 * answer ─▶ the hand plus the hero's action ─▶ gradeAnswer(…, { flopLibrary }) — analyzeHand reads the same chunk
 * ```
 *
 * **The solve the hero sees is the one that grades.** The spot's preflop is
 * the chart line the chunk was solved from, at the chart's own sizes and
 * 100bb, so the hand reads the same chunk combo for combo (`flop-mapped`
 * never applies), its pot is the solved pot and its flop sizes are the
 * tree's own: `analyzeHand` lands on the node the hero was dealt at.
 *
 * Pure and synchronous: the library is handed in with the chunk already
 * loaded. The worker loads it first (`flopChunkFor`, then
 * `FlopLibraryLoader.load`).
 */

import type { ChartPosition, ChartSet } from "../charts";
import { chartLineOf, chunkFromCharts, flopLinesFor, lineSeats, sameLine, LIBRARY_MODEL, type FlopLibrary, type FlopLine } from "../analysis";
import { cardCode, cardIndex } from "../equity/evaluator";
import type { PhfHand } from "../phf/types";
import {
  comboHi,
  comboLo,
  FLOP_REPRESENTATIVES,
  flopCards,
  mapFlop,
  permuteCard,
  pickedFlop,
  rangesAt,
  SUIT_PERMUTATIONS,
  type ActionInfo,
  type FlopChunk,
  type SolveResult,
} from "../solver";
import { handUpTo, lastHeroDecision, scriptHand, seatOf, type HandScript, type ScriptAct } from "./handText";
import { facingBucket, keepClasses, type DealFocus } from "./focusDeal";
import { lineActs, trainerSet, type DealBias } from "./preflop";
import {
  MAX_ATTEMPTS,
  MIN_VILLAIN_FREQ,
  flopPlayers,
  menuOf,
  dropObvious,
  riverDealingWeights,
  riverSeatings,
  round2,
  scriptSeats,
  type RiverLine,
  type RiverMenuItem,
  type RiverPot,
  type RiverRole,
  type RiverSeat,
} from "./river";
import { pickOne, pickWeighted, seeded, type Rng } from "./rng";

/**
 * What the hero faces at the node:
 * - `check`: in position, the opponent checked;
 * - `bet`: a bet to answer (in position: a lead; out of position: a bet after the hero's check);
 * - `raise`: the hero bet and was raised;
 * - `any` (or absent): the hero's first flop decision.
 */
export type FlopFacing = "check" | "bet" | "raise" | "any";

/** The facings a filter can pin (the trainer's setting; `any` besides). */
export const FLOP_FACINGS = ["check", "bet", "raise"] as const;

export interface FlopSpotOptions extends DealFocus {
  /**
   * Chart set id: the default (6-max 100bb) set when absent, or another set
   * the library holds - the heads-up 100bb and 150bb sets (`FLOP_LINES_HU`).
   * A set whose manifest is not in the bucket holds no flop, so it deals
   * nothing.
   */
  set?: string | null;
  pot?: RiverPot | "any";
  seat?: RiverSeat | "any";
  role?: RiverRole | "any";
  facing?: FlopFacing;
  /** One of the set's lines by id (`btn-bb`; heads-up `sb-bb`); any that fits when absent. */
  line?: string | null;
  /** Only where the hero sits in this seat (`BB`); any seat when absent (the study plan's flop target, §10 2026-10-31). */
  hero?: ChartPosition | null;
  /** Only against a villain in this seat; any when absent. */
  villain?: ChartPosition | null;
  bias?: DealBias;
  /**
   * The flop to deal (three cards, the Trainer's picked spot): in its own
   * suits when the library solved it on the line, else the library's nearest
   * solved flop (`mapFlop`), as the analysis reads a real hand's. Any held
   * flop when absent.
   */
  cards?: readonly string[] | null;
}

export interface FlopTrainerSpot {
  kind: "flop";
  seed: number;
  set: string;
  lineId: string;
  pot: RiverPot;
  hero: ChartPosition;
  villain: ChartPosition;
  seat: RiverSeat;
  /** Three cards, in the spot's own suits. */
  board: string[];
  /** The library's canonical flop the spot was dealt on (its chunk). */
  flop: string;
  cards: [string, string];
  script: HandScript;
  /** The hand up to the hero's flop decision. */
  hand: PhfHand;
  menu: RiverMenuItem[];
  potBb: number;
  toCallBb: number;
  /** Effective stack at the start of the flop, bb. */
  stackBb: number;
  facing: { kind: RiverMenuItem["kind"]; to: number; sizePot: number } | null;
  /** The node's path in the solve (`X-B1.8`). */
  path: string;
  sources: { hero: "chart"; villain: "chart" };
  model: string;
  iterations: number;
  exploitabilityPct: number;
}

/* ------------------------------------------------------------ the plan - */

/**
 * A library line as the river trainer's: the river trainer's pots stop at
 * 3-bet, so a 4-bet pot (heads-up's `sb-bb-4bet`) files as one; a line
 * of another table than 6-max carries its seats.
 */
const asRiverLine = (line: FlopLine): RiverLine => ({
  id: line.id,
  pot: line.pot === "4bp" ? "3bp" : line.pot,
  line: line.key,
  ...(line.players !== 6 ? { seats: lineSeats(line) } : {}),
});

/** A chart set table's library lines, as the river trainer's lines (no chart set needed: the study plan reads them). */
export function flopTableLines(players: number): RiverLine[] {
  return flopLinesFor(players).map(asRiverLine);
}

/** The seat a flop filter pins: facing a check is in position by definition. */
export function flopFilterSeat(options: Pick<FlopSpotOptions, "seat" | "facing">): RiverSeat | "any" {
  if (options.facing === "check") return "ip";
  return options.seat ?? "any";
}

const readable = new Map<string, boolean>();

/**
 * Whether a real hand on this line reads the library, as the analysis
 * places it (`chartLineOf` on a scripted hand gives the line's own key). A
 * drill is only dealt where the analysis would grade the same hand from the
 * library (`sameLine`: a placed `fffrc` reads the `fffrcf` chunks since
 * `analysis/9`).
 */
export function analysisReadsLine(charts: ChartSet, line: FlopLine): boolean {
  const key = `${charts.id}:${charts.model.hash}:${line.id}`;
  let ok = readable.get(key);
  if (ok === undefined) {
    try {
      const table = asRiverLine(line);
      const [oop, ip] = flopPlayers(line.key, table.seats);
      const hand = scriptHand({
        id: "LINE",
        hero: oop,
        heroCards: null,
        ...scriptSeats(table),
        stackBb: charts.game.stackBb,
        preflop: lineActs(charts, line.key),
        board: ["2c", "7d", "Kh"],
        flop: [],
      });
      const seats = [seatOf(oop, table.seats), seatOf(ip, table.seats)];
      const placed = chartLineOf(hand, seats, charts)?.line;
      ok = placed !== undefined && sameLine(line.key, placed);
    } catch {
      ok = false;
    }
    readable.set(key, ok);
  }
  return ok;
}

/** The (line, seat) pairs a filter allows on the chart set (`options.set`), whatever the library holds. */
export function flopSeatings(charts: ChartSet, options: FlopSpotOptions) {
  const set = trainerSet(charts, options.set);
  const lines = flopLinesFor(set.game.players).filter((line) => {
    if (options.line && line.id !== options.line) return false;
    if (options.pot && options.pot !== "any" && line.pot !== options.pot) return false;
    return analysisReadsLine(set, line);
  }).map(asRiverLine);
  return riverSeatings({ pot: options.pot, seat: flopFilterSeat(options), role: options.role }, lines).filter(
    (s) => (!options.hero || s.hero === options.hero) && (!options.villain || s.villain === options.villain),
  );
}

/** The library's flops for a line of a chart set, in the representatives' order. */
export function libraryFlops(library: Pick<FlopLibrary, "has">, set: string, line: string): string[] {
  return FLOP_REPRESENTATIVES.filter((flop) => library.has(set, line, flop));
}

export interface FlopPlan {
  set: string;
  line: RiverLine;
  seat: RiverSeat;
  hero: ChartPosition;
  villain: ChartPosition;
  flop: string;
  /** A picked flop the library holds exactly: its canonical suits back to the picked ones (`permuteCard`). */
  suits?: readonly number[];
}

/**
 * The library flop a picked flop is dealt as: its own canonical key with the
 * suits back to the picked ones, else the nearest representative the line
 * holds (random suits). Null when the cards are not a flop or neither is held.
 */
export function pickedLibraryFlop(
  library: Pick<FlopLibrary, "has">,
  set: string,
  line: string,
  cards: readonly string[],
): { flop: string; suits?: number[] } | null {
  if (cards.length !== 3 || new Set(cards).size !== 3) return null;
  let picked: ReturnType<typeof pickedFlop>;
  try {
    picked = pickedFlop(cards);
  } catch {
    return null;
  }
  if (library.has(set, line, picked.key)) {
    const suits = [0, 1, 2, 3];
    picked.perm.forEach((to, from) => {
      suits[to] = from;
    });
    return { flop: picked.key, suits };
  }
  const mapped = mapFlop(cards, FLOP_REPRESENTATIVES);
  return library.has(set, line, mapped.representative) ? { flop: mapped.representative } : null;
}

/**
 * The line, seat and library flop a seed deals, drawn first from the seed's
 * generator (so the worker can fetch the chunk before generating). Null
 * when the library holds nothing the filter allows.
 */
export function planFlop(charts: ChartSet, library: Pick<FlopLibrary, "has">, options: FlopSpotOptions, rng: Rng): FlopPlan | null {
  const set = trainerSet(charts, options.set).id;
  const cards = options.cards && options.cards.length === 3 ? options.cards : null;
  if (cards) {
    // A picked flop: the seatings whose line holds it (or its nearest solved flop).
    const seatings = flopSeatings(charts, options).filter((s) => pickedLibraryFlop(library, set, s.line.id, cards));
    if (seatings.length === 0) return null;
    const seating = pickOne(seatings, rng);
    const held = pickedLibraryFlop(library, set, seating.line.id, cards)!;
    return { set, line: seating.line, seat: seating.seat, hero: seating.hero, villain: seating.villain, flop: held.flop, ...(held.suits ? { suits: held.suits } : {}) };
  }
  const seatings = flopSeatings(charts, options).filter((s) => libraryFlops(library, set, s.line.id).length > 0);
  if (seatings.length === 0) return null;
  const seating = pickOne(seatings, rng);
  const flop = pickOne(libraryFlops(library, set, seating.line.id), rng);
  return { set, line: seating.line, seat: seating.seat, hero: seating.hero, villain: seating.villain, flop };
}

/** The chunk a seed's spot (or split) is dealt from, for the worker to load first. */
export function flopChunkFor(
  charts: ChartSet,
  library: Pick<FlopLibrary, "has">,
  options: FlopSpotOptions,
  seed: number,
): { set: string; line: string; flop: string } | null {
  const plan = planFlop(charts, library, options, seeded(seed));
  return plan ? { set: plan.set, line: plan.line.id, flop: plan.flop } : null;
}

/* ---------------------------------------------------- walking the tree - */

/** One edge taken on the way to the hero's node. */
export interface TreeStep {
  node: number;
  edge: number;
  /** 0: out of position, 1: in position. */
  player: 0 | 1;
}

const isBet = (a: ActionInfo) => a.kind === "bet" || a.kind === "raise" || a.kind === "allin";

/**
 * An edge at `node`, drawn by how often the actor's range takes it, among
 * the edges `allow` accepts (given the action and the node it leads to) and
 * the range takes at least 1% of the time.
 */
function drawEdge(result: SolveResult, node: number, allow: (a: ActionInfo, child: number) => boolean, rng: Rng): number {
  const at = result.nodes[node];
  const weights = at.actions.map((action, i) =>
    at.children[i] >= 0 && allow(action, at.children[i]) && at.frequency[i] >= MIN_VILLAIN_FREQ ? at.frequency[i] : 0,
  );
  return pickWeighted(weights, rng);
}

/** The size bucket of the bet faced at a node (Analytics' `facts.facingPot`); null at a node facing none. */
export function nodeBucket(result: SolveResult, node: number): string | null {
  const at = result.nodes[node];
  if (!at || at.kind !== "action") return null;
  return facingBucket(at.pot, at.toCall);
}

/**
 * The hero's decision node for a `facing` filter, and the edges taken on
 * the way, drawn from the solve's own frequencies (player 0 acts first).
 * With a `size` bucket, the bet the hero faces (`bet`, `raise`) is one of
 * that bucket. Null when the drawn line does not reach such a node.
 */
export function heroNode(
  result: SolveResult,
  hero: 0 | 1,
  facing: FlopFacing | undefined,
  rng: Rng,
  street: "flop" | "turn" | "river" = "flop",
  size: string | null = null,
): { node: number; steps: TreeStep[] } | null {
  const steps: TreeStep[] = [];
  let node = 0;
  // The bet the hero answers: of the bucket asked for, read at the node it leads to.
  const faced = (a: ActionInfo, child: number) => isBet(a) && (size === null || nodeBucket(result, child) === size);
  const take = (allow: (a: ActionInfo, child: number) => boolean): boolean => {
    const at = result.nodes[node];
    if (at.kind !== "action") return false;
    const edge = drawEdge(result, node, allow, rng);
    if (edge < 0) return false;
    steps.push({ node, edge, player: at.player as 0 | 1 });
    node = at.children[edge];
    return node >= 0 && result.nodes[node].kind === "action";
  };
  const want = facing ?? "any";
  if (want === "check") {
    if (hero !== 1 || !take((a) => a.kind === "check")) return null;
  } else if (want === "bet") {
    if (hero === 1) {
      if (!take(faced)) return null;
    } else if (!take((a) => a.kind === "check") || !take(faced)) return null;
  } else if (want === "raise") {
    if (hero === 1 && !take((a) => a.kind === "check")) return null;
    if (!take(isBet) || !take(faced)) return null;
  } else if (hero === 1 && !take(() => true)) {
    return null;
  }
  const at = result.nodes[node];
  if (at.kind !== "action" || at.player !== hero || at.street !== street) return null;
  // A node the hero's range reaches with too little weight to deal from.
  const reach = rangesAt(result, node)[hero];
  let total = 0;
  for (let i = 0; i < reach.length; i += 1) total += reach[i];
  return total > 0.5 ? { node, steps } : null;
}

/** An edge as the script plays it. */
export function stepAct(result: SolveResult, step: TreeStep, position: ChartPosition): ScriptAct {
  const at = result.nodes[step.node];
  const action = at.actions[step.edge];
  switch (action.kind) {
    case "fold":
      return { position, type: "fold" };
    case "check":
      return { position, type: "check" };
    case "call":
      return { position, type: "call" };
    case "bet":
      return { position, type: "bet", to: round2(action.to) };
    case "raise":
      return { position, type: "raise", to: round2(action.to) };
    default:
      return { position, type: at.toCall > 0 ? "raise" : "bet", to: round2(action.to) };
  }
}

/* ------------------------------------------------------------ the spot - */

function attempt(charts: ChartSet, plan: FlopPlan, chunk: FlopChunk, options: FlopSpotOptions, rng: Rng, seed: number): FlopTrainerSpot | null {
  const result = chunk.result;
  const [oop, ip] = flopPlayers(plan.line.line, plan.line.seats);
  const heroIdx: 0 | 1 = plan.seat === "oop" ? 0 : 1;
  const walked = heroNode(result, heroIdx, options.facing, rng, "flop", options.size ?? null);
  if (!walked) return null;

  // The chunk's suits relabelled: the same canonical flop, so the hand reads this chunk exactly.
  const perm = plan.suits ?? pickOne(SUIT_PERMUTATIONS, rng);
  const relabel = (code: string) => cardCode(permuteCard(cardIndex(code), perm));
  const board = flopCards(chunk.header.flop).map(relabel);

  const flop = walked.steps.map((step) => stepAct(result, step, step.player === 0 ? oop : ip));
  const preflop = lineActs(charts, plan.line.line);
  const stackBb = charts.game.stackBb;
  const script0: HandScript = { id: `TF${seed.toString(36)}`, hero: plan.hero, heroCards: null, ...scriptSeats(plan.line), stackBb, preflop, board, flop };

  // Hand classes read on the chunk's own suits: relabelling both the board and the combo keeps a class.
  const weights = dropObvious(
    keepClasses(
      riverDealingWeights({ result, hero: heroIdx }, walked.node, options.bias ?? "range"),
      result.hands[heroIdx],
      flopCards(chunk.header.flop).map(cardIndex),
      options,
    ),
    { result, hero: heroIdx },
    walked.node,
    options.bias,
  );
  const i = pickWeighted(weights, rng);
  if (i < 0) return null;
  const combo = result.hands[heroIdx][i];
  const cards: [string, string] = [cardCode(permuteCard(comboHi(combo), perm)), cardCode(permuteCard(comboLo(combo), perm))];
  const script: HandScript = { ...script0, heroCards: cards };
  const hand = handUpTo(scriptHand(script), Number.MAX_SAFE_INTEGER);

  const node = result.nodes[walked.node];
  const last = walked.steps[walked.steps.length - 1];
  let facing: FlopTrainerSpot["facing"] = null;
  if (last && last.player !== heroIdx) {
    const action = result.nodes[last.node].actions[last.edge];
    if (action.kind !== "check") facing = { kind: action.kind, to: round2(action.to), sizePot: Math.round(action.sizePot * 1000) / 1000 };
  }

  return {
    kind: "flop",
    seed,
    set: plan.set,
    lineId: plan.line.id,
    pot: plan.line.pot,
    hero: plan.hero,
    villain: plan.villain,
    seat: plan.seat,
    board,
    flop: chunk.header.flop,
    cards,
    script,
    hand,
    menu: menuOf({ result }, walked.node),
    potBb: round2(node.pot),
    toCallBb: round2(node.toCall),
    stackBb: round2(chunk.header.stack),
    facing,
    path: node.path,
    sources: { hero: "chart", villain: "chart" },
    model: LIBRARY_MODEL,
    iterations: result.iterations,
    exploitabilityPct: Math.round(result.exploitabilityPct * 1000) / 1000,
  };
}

/** The chunk a plan reads, if the library has it loaded and it was solved from these charts. */
function planChunk(charts: ChartSet, library: FlopLibrary, plan: FlopPlan): FlopChunk | null {
  const chunk = library.get(plan.set, plan.line.id, plan.flop);
  if (!chunk || !chunkFromCharts(chunk.header, charts)) return null;
  return chunk;
}

/**
 * A flop spot for `seed`, or null when the library holds nothing the filter
 * allows, its chunk is not loaded, or no attempt reached a node. Deterministic.
 */
export function generateFlopSpot(charts: ChartSet, library: FlopLibrary, options: FlopSpotOptions, seed: number): FlopTrainerSpot | null {
  const set = trainerSet(charts, options.set);
  const rng = seeded(seed);
  const plan = planFlop(set, library, options, rng);
  if (!plan) return null;
  const chunk = planChunk(set, library, plan);
  if (!chunk) return null;
  for (let tries = 0; tries < MAX_ATTEMPTS; tries += 1) {
    const spot = attempt(set, plan, chunk, options, rng, seed);
    if (spot) return spot;
  }
  return null;
}

/** The chunk of a plan, for the split generator (`split.ts`). */
export function plannedChunk(charts: ChartSet, library: FlopLibrary, options: FlopSpotOptions, rng: Rng): { plan: FlopPlan; chunk: FlopChunk } | null {
  const set = trainerSet(charts, options.set);
  const plan = planFlop(set, library, options, rng);
  if (!plan) return null;
  const chunk = planChunk(set, library, plan);
  return chunk ? { plan, chunk } : null;
}

function flopAct(spot: FlopTrainerSpot, item: RiverMenuItem): ScriptAct {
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
      return { position, type: spot.toCallBb > 0 ? "raise" : "bet", to: spot.script.stackBb };
  }
}

/** The spot's hand with the hero's answer appended, and the answer's action index. */
export function flopAnswer(spot: FlopTrainerSpot, menuIndex: number): { hand: PhfHand; actionIndex: number } {
  const item = spot.menu[menuIndex];
  if (!item) throw new RangeError(`no menu item ${menuIndex}`);
  const hand = scriptHand({ ...spot.script, flop: [...(spot.script.flop ?? []), flopAct(spot, item)] });
  const decision = lastHeroDecision(hand);
  if (!decision || decision.street !== "flop") throw new RangeError("the answer did not parse as a hero flop decision");
  return { hand, actionIndex: decision.index };
}
