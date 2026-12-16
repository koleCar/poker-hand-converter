/**
 * The turn spot trainer (Learn L1): a heads-up turn, solved on demand by the
 * analysis' own turn solve (A5a), the hero dealt a combo from their range at
 * the node, the answer graded exactly as the analysis grades a real hand's
 * turn there.
 *
 * The river trainer's twin (`river.ts`), one street earlier:
 *
 * ```
 * a preflop line from the charts ─▶ a random four-card board ─▶ a flop line from the common patterns
 *   ─▶ the hand as text ─▶ walkRanges: both ranges narrowed through the flop (narrowing.ts)
 *   ─▶ solveTurnSpot (A5a's tree: 75% + all-in, through a coarse river)
 *   ─▶ in position: the villain's first turn action drawn from the solve (or only a check, `facing`)
 *   ─▶ the hero's combo drawn from the hero's range at the node
 * answer ─▶ the hand plus the hero's action ─▶ gradeAnswer(…, { turn: true })
 * ```
 *
 * **The solve the hero sees is the one that grades.** The walk does not read
 * the hero's cards; the turn solve adds the hero's combo only when it is not
 * in the range; and it adds a bet size to the tree only for a bet the hand
 * played off the menu, which an answer from the menu never is. So
 * `analyzeHand` on the finished hand re-runs the same walk and the same solve
 * and lands on the same node.
 *
 * A turn solve takes about a second (wide single-raised ranges: several), and
 * grading solves it again (twice when the sensitivity check runs): the screen
 * says "solving" and the work is in the trainer's worker.
 */

import type { ChartPosition, ChartSet } from "../charts";
import { followTurnLine, solveTurnSpot, streetActs, TURN_PROFILE, TurnMemo, walkRanges, type FlopLibrary, type TurnSolve } from "../analysis";
import { cardCode, cardIndex } from "../equity/evaluator";
import type { PhfHand } from "../phf/types";
import { comboHi, comboLo, NUM_COMBOS, turnMenusOf, type TurnSituation } from "../solver";
import { buildContext } from "../stats/context";
import { laterFlopOptions, plannedChunk, solvedStart, solvedWalk, type SolvedFlop } from "./flop";
import { handUpTo, lastHeroDecision, scriptHand, scriptMoney, seatOf, type HandScript, type ScriptAct } from "./handText";
import { betBucket, keepClasses, type DealFocus } from "./focusDeal";
import { lineActs, trainerSet, type DealBias } from "./preflop";
import {
  MAX_ATTEMPTS,
  MIN_VILLAIN_FREQ,
  PATTERN_WEIGHTS,
  boardFrom,
  drawFlopPattern,
  drawSeating,
  dropObvious,
  streetPattern,
  facingWeights,
  flopPlayers,
  initiativeOf,
  menuOf,
  patternActs,
  riverDealingWeights,
  riverLines,
  round2,
  scriptTable,
  shuffled,
  type FlopLineFilter,
  type RiverLine,
  type RiverMenuItem,
  type RiverPot,
  type RiverRole,
  type RiverSeat,
  type RiverSeating,
  type StreetLineId,
} from "./river";
import { pickWeighted, seeded, type Rng } from "./rng";

export interface TurnSpotOptions extends DealFocus {
  /** Chart set id: the default (6-max) set when absent, or a heads-up set (the river trainer's lines, `RiverSpotOptions.set`). */
  set?: string | null;
  pot?: RiverPot | "any";
  seat?: RiverSeat | "any";
  role?: RiverRole | "any";
  bias?: DealBias;
  /**
   * In position: only spots where the villain checked or bet first. Asking makes the hero the in-position player.
   * `check-bet`: out of position, the hero checked and the villain bet (Analytics, Step 9).
   */
  facing?: "check" | "bet" | "check-bet" | "any";
  /** Only lines where the hero sits in this seat (Analytics' spot); any when absent. */
  hero?: ChartPosition | null;
  /** Only lines against this villain; any when absent. */
  villain?: ChartPosition | null;
  /** Only turns after the flop checked through (`checked`) or after a flop bet was called (`bet`) (Learn L3). */
  flop?: FlopLineFilter;
  /** Only this line, by id (`btn-bb`): the Trainer's picked spot. Any that fits when absent. */
  line?: string | null;
  /** Cards the board must hold, by position (null: drawn): a picked flop, a picked turn. */
  board?: ReadonlyArray<string | null> | null;
  /** The flop played this way (`STREET_LINES`) rather than drawn; wins over `flop`. */
  flopLine?: StreetLineId | null;
}

export interface TurnTrainerSpot {
  kind: "turn";
  seed: number;
  set: string;
  lineId: string;
  pot: RiverPot;
  hero: ChartPosition;
  villain: ChartPosition;
  seat: RiverSeat;
  /** Four cards. */
  board: string[];
  /** The library's canonical flop the spot was dealt on (its chunk); null for one dealt without the library. */
  flop: string | null;
  cards: [string, string];
  script: HandScript;
  /** The hand up to the hero's turn decision. */
  hand: PhfHand;
  menu: RiverMenuItem[];
  potBb: number;
  toCallBb: number;
  /** Effective stack at the start of the turn, bb. */
  stackBb: number;
  facing: { kind: RiverMenuItem["kind"]; to: number; sizePot: number } | null;
  sources: { hero: "chart" | "placeholder"; villain: "chart" | "placeholder" };
  model: string;
  iterations: number;
  exploitabilityPct: number;
}

/** A turn solved for a seed's line, seat and board, before anything is dealt to the hero. */
export interface TurnSetup {
  /** The chart set the preflop was dealt from. */
  set: string;
  line: RiverLine;
  seat: RiverSeat;
  hero: ChartPosition;
  villain: ChartPosition;
  /** Four cards. */
  board: string[];
  /** The hand through the flop, the turn dealt and empty. */
  toTurn: HandScript;
  heroFirst: boolean;
  stack: number;
  solve: TurnSolve;
  /** The library's canonical flop it starts from; null without the library. */
  flop: string | null;
  sources: { hero: "chart" | "placeholder"; villain: "chart" | "placeholder" };
  model: string;
}

/** The turns the trainer solved last: a spot's answer (and a river's deal and answer) reads its deal's solve. */
export const TURNS = new TurnMemo();

/**
 * A line, a board, a flop line and the turn solved from both narrowed ranges:
 * the first half of a turn spot, and what the split exercise reads by
 * category (Learn L2). Null when the attempt does not reach a solve.
 *
 * `from`: a flop of the library (the Trainer, always): its line, board and
 * sizes are the solve's, the flop played as the solve plays it and both
 * ranges narrowed by its strategies. Without it (the Learn exercises) a
 * random flop, a common pattern at 33% or 75%, the heuristic narrowing.
 */
export function turnSetup(charts: ChartSet, options: TurnSpotOptions, rng: Rng, seed: number, from: SolvedFlop | null = null): TurnSetup | null {
  // The set the preflop is dealt from; `charts` (the library) is what the walk and the solve read, as the analysis does.
  const set = trainerSet(charts, options.set);
  const seating = from ? from.plan : drawSeating(riverLines(set, options.pot ?? "any"), options, rng);
  if (!seating) return null;
  const { line, seat, hero, villain } = seating;
  const [oop, ip] = flopPlayers(line.line, line.seats);

  const solved = from ? solvedStart(from, options, 4, rng) : null;
  const boardIdx = from ? (solved?.board ?? null) : boardFrom(shuffled(rng), 4, options.board);
  if (!boardIdx) return null;
  const board = boardIdx.map(cardCode);
  const base: HandScript = { id: `TT${seed.toString(36)}`, hero, heroCards: null, ...scriptTable(set, line), preflop: lineActs(set, line.line), board };

  const afterPre = scriptMoney(base);
  const flop =
    solved?.flop ??
    patternActs(
      streetPattern(options.flopLine) ?? drawFlopPattern(PATTERN_WEIGHTS[initiativeOf(line)].flop, options.flop, rng),
      oop,
      ip,
      afterPre.pot,
      Math.min(afterPre.behind[oop], afterPre.behind[ip]),
    );
  const toTurn: HandScript = { ...base, flop, turn: [] };
  const betFaced = options.facing === "bet" || options.facing === "check-bet";
  if (betFaced && options.size && !betsBucket(options.size, toTurn, seating)) return null;
  const turn = solveToTurn(charts, set, toTurn, seating, from, boardIdx.slice(0, 4));
  if (!turn) return null;
  return { set: set.id, line, seat, hero, villain, board, toTurn, heroFirst: seat === "oop", flop: from?.plan.flop ?? null, ...turn };
}

/** What sets the turn's bet sizes for a script dealt to it: the line's pot and who made the flop's last bet. */
function situationOf(toTurn: HandScript, line: RiverLine, oop: ChartPosition): TurnSituation {
  const bets = (toTurn.flop ?? []).filter((act) => act.type === "bet" || act.type === "raise");
  const last = bets[bets.length - 1];
  return { pot: line.pot, bettor: last === undefined ? null : last.position === oop ? 0 : 1 };
}

/**
 * Whether the villain's menu can bet the size bucket asked for (Analytics'
 * "Bet faced"): its sizes in this situation, and the all-in where it is in
 * the tree. A bucket it never bets is turned away before seconds go into the
 * solve.
 */
function betsBucket(size: string, toTurn: HandScript, { line, seat, hero, villain }: Pick<RiverSeating, "line" | "seat" | "hero" | "villain">): boolean {
  const money = scriptMoney(toTurn);
  const pot = money.streetPot.turn ?? 0;
  const behind = money.streetBehind.turn ?? {};
  const jam = Math.min(behind[hero] ?? 0, behind[villain] ?? 0) / pot;
  const situation = situationOf(toTurn, line, seat === "oop" ? hero : villain);
  const { bet, allIn, allInMaxPot } = turnMenusOf(situation, TURN_PROFILE.sizes, TURN_PROFILE.menu)[seat === "oop" ? 1 : 0];
  const sizes = allIn && jam <= (allInMaxPot ?? Infinity) ? [...bet, jam] : bet;
  return sizes.some((sizePot) => betBucket(sizePot) === size);
}

/**
 * The turn of a script dealt to it, solved: both ranges as the turn comes
 * (the solved flop's, or the heuristic's) and the analysis' own turn solve.
 * Null when there is nothing left to bet or a range does not get there.
 */
export function solveToTurn(
  charts: ChartSet,
  set: ChartSet,
  toTurn: HandScript,
  seating: Pick<RiverSeating, "line" | "seat" | "hero" | "villain">,
  from: SolvedFlop | null,
  boardIdx: readonly number[],
): Pick<TurnSetup, "stack" | "solve" | "sources" | "model"> | null {
  const { line, seat, hero, villain } = seating;
  const [oop] = flopPlayers(line.line, line.seats);
  const money = scriptMoney(toTurn);
  const potBb = money.streetPot.turn ?? 0;
  const behind = money.streetBehind.turn ?? {};
  const stack = Math.min(behind[hero] ?? 0, behind[villain] ?? 0);
  if (!(potBb > 0) || !(stack > 0)) return null;

  // Both ranges as the turn comes; the walk records them at the turn's first
  // action, so the hand it reads carries a placeholder one.
  const walked = scriptHand({ ...toTurn, turn: [{ position: oop, type: "check" }] });
  const heroSeat = seatOf(hero, line.seats);
  const villainSeat = seatOf(villain, line.seats);
  const walk = from ? solvedWalk(walked, heroSeat, villainSeat, charts, from.library) : walkRanges(walked, buildContext(walked), heroSeat, villainSeat, charts);
  if (!walk || !walk.ok || !walk.turnStart) return null;

  let standIn = -1;
  for (let c = 0; c < NUM_COMBOS; c += 1) {
    if (standIn < 0 || walk.turnStart.hero[c] > walk.turnStart.hero[standIn]) standIn = c;
  }
  if (standIn < 0 || !(walk.turnStart.hero[standIn] > 0)) return null;
  const heroFirst = seat === "oop";
  const solve = solveTurnSpot(
    {
      hand: walked,
      heroSeat,
      villainSeat,
      heroFirst,
      heroCards: [comboHi(standIn), comboLo(standIn)],
      board: boardIdx,
      potBb,
      stackBb: stack,
      ranges: walk.turnStart,
      charts,
      model: walk.model,
      // The villain's check carries no size; the hero's answer adds the act the grade re-reads.
      acts: [],
      situation: situationOf(toTurn, line, oop),
      key: {
        players: set.game.players,
        stackBucket: `${set.game.stackBb}bb`,
        preflopLine: line.pot,
        positions: heroFirst ? [hero, villain] : [villain, hero],
      },
    },
    TURN_PROFILE,
    TURNS,
  );
  if (!solve.ok) return null;
  return { stack, solve, sources: walk.sources, model: walk.model };
}

function attempt(charts: ChartSet, options: TurnSpotOptions, rng: Rng, seed: number, from: SolvedFlop | null): TurnTrainerSpot | null {
  const setup = turnSetup(charts, options, rng, seed, from);
  if (!setup) return null;
  const { line, seat, hero, villain, board, toTurn, heroFirst, stack, solve } = setup;

  let facing: TurnTrainerSpot["facing"] = null;
  const turnActs: ScriptAct[] = [];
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
    turnActs.push({ position: hero, type: "check" }, { position: villain, type: "bet", to });
    facing = { kind: action.kind, to, sizePot: Math.round(action.sizePot * 1000) / 1000 };
  } else if (!heroFirst) {
    const root = solve.result.nodes[0];
    const pick = pickWeighted(facingWeights(root.actions, root.frequency, options.facing, MIN_VILLAIN_FREQ, options.size ?? null), rng);
    if (pick < 0) return null;
    const action = root.actions[pick];
    const to = round2(action.to);
    if (action.kind === "check") {
      turnActs.push({ position: villain, type: "check" });
    } else {
      turnActs.push({ position: villain, type: "bet", to });
      facing = { kind: action.kind, to, sizePot: Math.round(action.sizePot * 1000) / 1000 };
    }
  }
  const script0: HandScript = { ...toTurn, turn: turnActs };
  const hand0 = scriptHand(script0);
  const found = followTurnLine(solve, streetActs(hand0, "turn"));
  if (!found.ok) return null;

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
  const script: HandScript = { ...script0, heroCards: cards };
  const node = solve.result.nodes[found.node];

  return {
    kind: "turn",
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
 * A turn spot for `seed`, or null when no attempt produced one.
 * Deterministic. With the flop library (the Trainer, always), only from a
 * flop it holds, the seed's chunk loaded (`laterChunkFor`): null when it holds
 * none the options allow.
 */
export function generateTurnSpot(charts: ChartSet, options: TurnSpotOptions, seed: number, library: FlopLibrary | null = null): TurnTrainerSpot | null {
  const rng = seeded(seed);
  const from = library ? plannedChunk(charts, library, laterFlopOptions(options), rng) : null;
  if (library && !from) return null;
  for (let tries = 0; tries < MAX_ATTEMPTS; tries += 1) {
    const spot = attempt(charts, options, rng, seed, from);
    if (spot) return spot;
  }
  return null;
}

function turnAct(spot: TurnTrainerSpot, item: RiverMenuItem): ScriptAct {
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
export function turnAnswer(spot: TurnTrainerSpot, menuIndex: number): { hand: PhfHand; actionIndex: number } {
  const item = spot.menu[menuIndex];
  if (!item) throw new RangeError(`no menu item ${menuIndex}`);
  const hand = scriptHand({ ...spot.script, turn: [...(spot.script.turn ?? []), turnAct(spot, item)] });
  const decision = lastHeroDecision(hand);
  if (!decision || decision.street !== "turn") throw new RangeError("the answer did not parse as a hero turn decision");
  return { hand, actionIndex: decision.index };
}
