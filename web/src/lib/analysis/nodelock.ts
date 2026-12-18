/**
 * The locked solve (`docs/NODELOCK.md` §2.3–2.4): a lock set re-solved on
 * the library's own game, sequentially - the reference the desktop app's
 * engines are held to.
 *
 * - **Flop locks** re-solve the flop game the library chunk was solved on
 *   (`nodelockSpot`: the chart set's line, `FLOP_PROFILE`), with the locked
 *   nodes frozen and, per `earlier`, the decisions before them frozen at the
 *   chunk's strategy. The result is a flop-level chunk like the library's.
 * - **Turn and river locks** re-solve the deal's turn game from the chunk's
 *   ranges at the deal, the way the live turn does (`liveTurn.ts`): the flop
 *   stays the chunk's. The earlier turn and river decisions freeze at the
 *   unlocked turn solve (the live turn the user was looking at), and the
 *   locked solve goes on from it (a warm start). The result chunk holds the
 *   whole turn game.
 *
 * - **Based locks** (§7.4, `LockSet.base`) are solved on their base lock's
 *   result chunk where a lock is otherwise solved on the library's: a turn
 *   lock made inside a solved flop lock takes the ranges at the deal from
 *   the locked flop, and its earlier turn decisions freeze at the unlocked
 *   turn solved from it. The baseline is that chunk in every step above.
 *
 * Every result chunk carries the lock's hash (`FlopChunkHeader.lockHash`),
 * and a based one its base's (`baseHash`).
 * Not re-exported from `lib/analysis/index.ts` (it reaches `flopJob.ts`).
 */

import type { ChartSet } from "../charts";
import {
  ACTION,
  applyNodelock,
  buildFlopGame,
  customFlopSpot,
  customHeader,
  buildTurnGame,
  chunkBaseline,
  earlierNodes,
  encodeChunk,
  extract,
  LIVE_TURN,
  liveTurnSpot,
  lockedNodes,
  lockGameStreet,
  lockNodeActions,
  lockSymmetries,
  NodelockError,
  nodelockHeader,
  Solver,
  splitLockPath,
  TURN_BASE_MENU,
  type BuiltSubgame,
  type FlopChunk,
  type FlopChunkHeader,
  type FlopSpot,
  type LockSet,
  type NodeLockSpec,
  type RunOptions,
  type SolveResult,
  type TurnSpot,
} from "../solver";
import { nodelockSpot } from "./flopJob";
import { FLOP_PROFILE } from "./flopLibrary";

/**
 * A warm start goes on from this iteration (`Solver.restartAverage`): late
 * enough that DCFR's discount keeps the regrets it starts from, early
 * enough that the new average outweighs nothing old.
 */
export const NODELOCK_WARM_ITERATION = 10;

/** What a lock set re-solves: the flop game, or one deal's turn game. */
export type NodelockSpot =
  | { street: "flop"; spot: FlopSpot }
  | {
      street: "turn";
      spot: TurnSpot;
      /** The chunk's deal (result node index) and the turn card. */
      deal: number;
      card: string;
    };

/**
 * The flop spot of a flop lock: the library's spot, isomorphism limited to
 * what the lock keeps, and a range lock's weights in place of the chart's
 * range (§9.2: the flop is solved from them; preflop is not solved again).
 */
export function nodelockFlopSpot(charts: ChartSet | null, set: LockSet): FlopSpot {
  let library: FlopSpot;
  if (set.custom) library = customFlopSpot(set.custom);
  else if (charts) library = nodelockSpot(charts, set.spot.line, set.spot.flop);
  else throw new NodelockError("a flop lock needs its chart set");
  const spot = withRangeLocks(library, set);
  const nodeActions = lockNodeActions(set);
  return { ...spot, symmetry: lockSymmetries(set, spot.board), ...(nodeActions ? { nodeActions } : {}) };
}

/**
 * The set is a custom spot's solve itself (`customSpot.ts`): the user's flop
 * solved with no lock, no base and no range lock, on no baseline. Its result
 * is the chunk every lock on the spot is based on (§7.4).
 */
export function isCustomSolve(set: LockSet): boolean {
  return Boolean(set.custom) && !set.base && !set.nodes.length && !set.ranges?.length;
}

/** The header a lock's result is made from: the baseline's, or for a custom solve the spot's own (`customHeader`). */
export function nodelockBaseHeader(set: LockSet, baseline: FlopChunk | null): FlopChunkHeader {
  if (baseline) return baseline.header;
  if (!set.custom || !isCustomSolve(set)) throw new NodelockError("a lock is solved on a chunk");
  return customHeader(set.custom, set.targetPct);
}

/** A flop spot with a set's range locks in place of its ranges (§9.2); the spot itself without any. */
export function withRangeLocks(spot: FlopSpot, set: LockSet): FlopSpot {
  if (!set.ranges?.length) return spot;
  const ranges = [spot.ranges[0], spot.ranges[1]];
  for (const lock of set.ranges) ranges[lock.player] = Float64Array.from(lock.weights);
  return { ...spot, ranges: [ranges[0], ranges[1]] };
}

/** Whether a turn game has every node a lock set names, with the actions it was locked on. */
function hasNodes(spot: TurnSpot, set: LockSet): boolean {
  const actions = new Map<string, string>();
  for (const node of buildTurnGame(spot).info) if (node) actions.set(node.path, node.actions.map((a) => a.label).join(" "));
  return set.nodes.every((node) => actions.get(turnGamePath(node)) === node.actions.join(" "));
}

/** The turn game of a turn or river lock: the chunk's deal on its flop line, the lock's turn card. */
export function nodelockTurnSpot(baseline: FlopChunk, set: LockSet): Extract<NodelockSpot, { street: "turn" }> {
  const parts = splitLockPath(set.nodes[0].path);
  if (!parts.turn) throw new NodelockError(`${set.nodes[0].path} names no turn card`);
  const deal = baseline.result.nodes.findIndex((node) => node.kind === "chance" && node.path === parts.flop);
  if (deal < 0) throw new NodelockError(`the chunk has no turn deal after ${parts.flop || "the flop root"}`);
  const nodeActions = lockNodeActions(set, turnGamePath);
  let spot = liveTurnSpot(baseline, deal, parts.turn);
  // A lock made while every turn bet 75% (before the sizes by situation) names nodes or sizes the turn no longer has: its own tree is kept.
  if (!baseline.header.custom && !hasNodes({ ...spot, ...(nodeActions ? { nodeActions } : {}) }, set)) spot = { ...spot, menus: [TURN_BASE_MENU, TURN_BASE_MENU] };
  return { street: "turn", spot: { ...spot, symmetry: lockSymmetries(set, spot.board), ...(nodeActions ? { nodeActions } : {}) }, deal, card: parts.turn };
}

/**
 * The game a lock set re-solves. `baseline` is the chunk it is solved on:
 * the library chunk, or for a based set (`set.base`) its base lock's result.
 * `charts` (the lock's chart set) is needed for a flop lock: the ranges come
 * from it, as the library's did.
 */
export function nodelockSpotOf(set: LockSet, baseline: FlopChunk | null, charts?: ChartSet): NodelockSpot {
  checkSpot(set, nodelockBaseHeader(set, baseline));
  if (baseline) checkBase(set, baseline);
  if (lockGameStreet(set) === "turn") {
    if (!baseline) throw new NodelockError("a turn lock is solved on a chunk");
    return nodelockTurnSpot(baseline, set);
  }
  // A custom spot's game is its own (`set.custom`): no chart set.
  if (set.custom) return { street: "flop", spot: nodelockFlopSpot(null, set) };
  if (!charts) throw new NodelockError("a flop lock needs its chart set");
  if (charts.id !== set.spot.set) throw new NodelockError(`the lock is on ${set.spot.set}, the charts are ${charts.id}`);
  return { street: "flop", spot: nodelockFlopSpot(charts, set) };
}

/** The lock and the library chunk name the same spot. */
function checkSpot(set: LockSet, header: FlopChunkHeader): void {
  if (header.charts.id !== set.spot.set || header.line !== set.spot.line || header.flop !== set.spot.flop) {
    throw new NodelockError(`the chunk is ${header.charts.id} ${header.line} ${header.flop}, the lock ${set.spot.set} ${set.spot.line} ${set.spot.flop}`);
  }
}

/**
 * The chunk a lock set is solved on is the one it names: the library's (no
 * `base`, so no `lockHash` in its header), or its base lock's result (its
 * `lockHash` is `base.lockHash`). A base is a flop-level chunk: a turn
 * game's chunk deals no turn, and one lock set is one game, so a lock on a
 * turn lock adds to its nodes instead of building on its result.
 */
export function checkBase(set: LockSet, baseline: FlopChunk): void {
  const solvedOn = baseline.header.lockHash;
  if (!set.base) {
    if (solvedOn !== undefined) throw new NodelockError("a lock without a base is solved on the library chunk, not on a locked one");
    return;
  }
  if (solvedOn !== set.base.lockHash) {
    throw new NodelockError(`the lock is built on ${set.base.lockHash.slice(0, 12)}, the chunk is ${solvedOn === undefined ? "the library's" : solvedOn.slice(0, 12)}`);
  }
  const street = baseline.result.street === "flop" ? "flop" : "turn";
  if (street !== set.base.street) throw new NodelockError(`the base is a ${set.base.street} lock, the chunk a ${street} game`);
  if (street !== "flop") throw new NodelockError("a lock is built on a flop lock's result, not on a turn game's");
}

/**
 * The library chunk was solved on this game: the same hands for both
 * players, the same pot and stack. Else the chunk's strategies would be
 * frozen onto another game. A set with range locks (§9.2) changes the hands
 * on purpose: then only the pot and the stack are checked, and a hand the
 * chunk lacks is not frozen at an earlier node (`chunkBaseline`).
 */
export function checkBaseline(built: BuiltSubgame, baseline: FlopChunk, set?: LockSet): void {
  const { result, header } = baseline;
  const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);
  const hands = Boolean(set?.ranges?.length) || (same(built.combos[0], result.hands[0]) && same(built.combos[1], result.hands[1]));
  if (!hands || built.pot !== header.pot || built.stack !== header.stack) {
    throw new NodelockError("the library chunk was solved on other ranges than the charts give now");
  }
}

/** How a flop lock runs: the library's profile, to the lock's target. */
export function nodelockFlopRun(set: LockSet, maxIterations?: number): Pick<RunOptions, "maxIterations" | "targetExploitability" | "checkFrom" | "checkEvery"> & { dcfr: typeof FLOP_PROFILE.dcfr } {
  return {
    maxIterations: maxIterations ?? FLOP_PROFILE.maxIterations,
    targetExploitability: set.targetPct,
    checkFrom: FLOP_PROFILE.checkFrom,
    checkEvery: FLOP_PROFILE.checkEvery,
    dcfr: FLOP_PROFILE.dcfr,
  };
}

/** How a turn or river lock runs: the live turn's engine settings, to the lock's target. */
export function nodelockTurnRun(set: LockSet, maxIterations?: number): Pick<RunOptions, "maxIterations" | "targetExploitability" | "checkFrom" | "checkEvery"> {
  return {
    maxIterations: maxIterations ?? LIVE_TURN.maxIterations,
    targetExploitability: set.targetPct,
    checkFrom: LIVE_TURN.checkFrom,
    checkEvery: LIVE_TURN.checkEvery,
  };
}

/** A turn or river lock's path in the deal's turn game. */
export const turnGamePath = (spec: NodeLockSpec) => splitLockPath(spec.path).inner;

export interface NodelockProgressEvent {
  iteration: number;
  /** The last measurement, % of the pot; null before the first. */
  exploitabilityPct: number | null;
}

export interface NodelockSolveOptions {
  /**
   * The chunk the lock is solved on: the library chunk of the lock's spot, or
   * its base lock's result (`set.base`); null for a custom spot's solve
   * itself (`isCustomSolve`).
   */
  baseline: FlopChunk | null;
  maxIterations?: number;
  /** Default: `"i16"` for a flop lock (as the library), `"f32"` for a turn lock (as the live turn). */
  storage?: "f32" | "i16";
  /** After every iteration; returning `false` cancels. */
  onIteration?: (progress: NodelockProgressEvent) => boolean | void;
  /** The last solve of the same game (`street`, spot and symmetry) to go on from: a warm start. Its locks are replaced. */
  warm?: NodelockWarm;
  /** Milliseconds clock for the stats; default `Date.now`. */
  now?: () => number;
}

/**
 * What a warm start goes on from: the last lock's solver, and for a turn
 * game the unlocked turn's strategies (its earlier nodes' baseline), once
 * solved.
 */
export interface NodelockWarm {
  solver: Solver;
  turnBaseline: Map<number, Float32Array> | null;
}

export interface NodelockSolve {
  result: SolveResult;
  /** `encodeChunk` of the result, `lockHash` in its header. */
  chunk: Uint8Array;
  header: FlopChunkHeader;
  /** The solver, kept for a warm start of the next lock on the same game (`warm`). */
  solver: Solver;
  warm: NodelockWarm;
  built: BuiltSubgame;
  /** `warm`: the solve went on from `options.warm`'s solver (a turn game's warm solver without the unlocked baseline its earlier nodes need starts cold). */
  stats: { iterations: number; exploitabilityPct: number; seconds: number; peakMb: number; threads: number; engine: string; stoppedBy: string; warm: boolean };
}

/**
 * The sequential reference solve of a lock set (§2.4). `spot` is
 * `nodelockSpotOf(set, baseline, charts)`.
 */
export function solveNodelock(spot: NodelockSpot, set: LockSet, options: NodelockSolveOptions): NodelockSolve {
  const baseHeader = nodelockBaseHeader(set, options.baseline);
  if (options.baseline) checkBase(set, options.baseline);
  const chunkOn = options.baseline;
  const now = options.now ?? Date.now;
  const started = now();
  let last: number | null = null;
  const onIteration = options.onIteration
    ? (iteration: number) => (options.onIteration as NonNullable<NodelockSolveOptions["onIteration"]>)({ iteration, exploitabilityPct: last })
    : undefined;
  const onProgress = (p: { exploitability: { percentPot: number } }) => {
    last = p.exploitability.percentPot;
  };

  let built: BuiltSubgame;
  let solver: Solver;
  let scope: "flop" | "all";
  let turnBaseline: Map<number, Float32Array> | null = null;
  let warmed = false;
  let run;
  if (spot.street === "flop") {
    built = buildFlopGame(spot.spot);
    if (chunkOn) checkBaseline(built, chunkOn, set);
    const how = nodelockFlopRun(set, options.maxIterations);
    solver = options.warm?.solver ?? new Solver(built.game, how.dcfr, { storage: options.storage ?? "i16" });
    warmed = options.warm !== undefined;
    if (options.warm) {
      solver.unfreezeAll();
      solver.restartAverage(NODELOCK_WARM_ITERATION);
    }
    applyNodelock(built, solver, set, chunkOn ? { baseline: chunkBaseline(chunkOn, built) } : {});
    run = solver.run({ ...how, onIteration, onProgress });
    scope = "flop";
  } else {
    built = buildTurnGame(spot.spot);
    const how = nodelockTurnRun(set, options.maxIterations);
    const earlier = earlierNodes(built, set, lockedNodes(built, set, turnGamePath));
    turnBaseline = options.warm?.turnBaseline ?? null;
    // Earlier nodes freeze at the unlocked turn's strategies: a warm solver that never solved it starts cold.
    const warm = options.warm && (turnBaseline || !earlier.length) ? options.warm.solver : null;
    solver = warm ?? new Solver(built.game, LIVE_TURN.dcfr, { storage: options.storage ?? "f32" });
    warmed = warm !== null;
    if (warm) solver.unfreezeAll();
    if (earlier.length && !turnBaseline) {
      // The baseline: the unlocked turn, solved as the live turn solves it.
      solver.run({
        maxIterations: LIVE_TURN.maxIterations,
        targetExploitability: LIVE_TURN.targetPct,
        checkFrom: LIVE_TURN.checkFrom,
        checkEvery: LIVE_TURN.checkEvery,
      });
      turnBaseline = new Map();
      for (let node = 0; node < built.game.tree.size; node += 1) {
        if (built.game.tree.type[node] === ACTION) turnBaseline.set(node, solver.averageStrategy(node));
      }
    }
    const baseline = turnBaseline;
    applyNodelock(built, solver, set, { pathOf: turnGamePath, baseline: (node) => baseline?.get(node) ?? null });
    if (earlier.length || warm) solver.restartAverage(NODELOCK_WARM_ITERATION);
    run = solver.run({ ...how, onIteration, onProgress });
    scope = "all";
  }
  const result = extract(built, solver, run, scope);
  const header = nodelockHeader(baseHeader, set);
  return {
    result,
    chunk: encodeChunk(header, result),
    header,
    solver,
    warm: { solver, turnBaseline },
    built,
    stats: {
      iterations: run.iterations,
      exploitabilityPct: run.exploitability.percentPot,
      seconds: (now() - started) / 1000,
      peakMb: solver.bytes / 1e6,
      threads: 1,
      engine: "ts",
      stoppedBy: run.stoppedBy,
      warm: warmed,
    },
  };
}
