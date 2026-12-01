/**
 * The Custom solver (`docs/CUSTOM-SOLVER.md`): a custom spot is the user's
 * own flop, ranges and sizes, solved as a nodelock with no locks.
 *
 * - **The spot**: its flop is filed canonically and its ranges relabelled
 *   with it; what keeps it from being solved; its line id is its hash.
 * - **The lock set** (v3, `custom`): read back, refused when broken; range
 *   locks keep v3.
 * - **The solve**: with no baseline, its own header (players, pot, stack,
 *   turn and river sizes) and the lock set's hash; a lock built on it (a
 *   based flop lock) solves on its chunk.
 * - **Its live turns** use the spot's own turn and river sizes.
 */

import { describe, expect, it } from "vitest";

import { isCustomSolve, nodelockBaseHeader, nodelockSpotOf, solveNodelock } from "../../../web/src/lib/analysis/nodelock.js";
import {
  comboIndex,
  customFlopKey,
  customFlopSpot,
  customHeader,
  customLine,
  customSpotProblems,
  decodeChunk,
  liveTurnSpot,
  lockHash,
  NUM_COMBOS,
  parseCards,
  parseRange,
  readLockSet,
  withLockRanges,
  type CustomSpot,
  type FlopChunk,
  type LockSet,
  type NodeLockSpec,
} from "../../../web/src/lib/solver/index.js";

/** A small spot (the nodelock tests' size): half-pot flop bets and a raise, a 75 % turn bet, a checked river. */
function spotOn(board: string): CustomSpot {
  return {
    version: 1,
    board,
    players: ["BB", "BTN"],
    ranges: [
      Array.from(parseRange("KK,88,AKs,KQs,QJs,JTs,T9s,A5s,ATo")),
      Array.from(parseRange("AA,QQ,22,AQs,K8s,98s,76s,AJo,KJo")),
    ],
    pot: 10,
    stack: 20,
    rake: { percent: 0.05, cap: 3 },
    flop: { menus: [{ bet: [0.5], raise: [1], allIn: false }, { bet: [0.5], raise: [], allIn: false }], raiseCap: 1 },
    turn: { menus: [{ bet: [0.75], raise: [], allIn: true, allInMaxPot: 3 }, { bet: [0.75], raise: [], allIn: true, allInMaxPot: 3 }], raiseCap: 0 },
    river: { menus: [{ bet: [], raise: [], allIn: false }, { bet: [], raise: [], allIn: false }], raiseCap: 0 },
    allInThreshold: 0,
  };
}

function rootSet(spot: CustomSpot): LockSet {
  return { version: 3, spot: { set: "custom", line: customLine(spot), flop: customFlopKey(spot) }, nodes: [], earlier: "none", targetPct: 1, custom: spot };
}

describe("a custom spot", () => {
  it("is filed under its canonical flop, its ranges relabelled with it", () => {
    const spot = spotOn("Kh8h2c");
    const key = customFlopKey(spot);
    expect(key).toBe(customFlopKey(spotOn("Ks8s2d")));
    const flop = customFlopSpot(spot);
    expect(flop.board.join("")).toBe(key);
    // The relabelling is a bijection of suits: the same weight lands on the relabelled combo.
    const [a, b] = parseCards(["Ah", "Kh"]);
    const total = (r: ArrayLike<number>) => Array.from(r).reduce((s, w) => s + w, 0);
    const ranges = flop.ranges as [Float64Array, Float64Array];
    // AKs keeps four combos minus the one with the board's king.
    expect(total(ranges[0])).toBeCloseTo(total(Float64Array.from(spot.ranges[0], (w, c) => (deadOn(c, spot) ? 0 : w))), 9);
    expect(spot.ranges[0][comboIndex(a, b)]).toBe(1);
    expect(flop.menus).toEqual(spot.flop.menus);
    expect(flop.turnMenus).toEqual(spot.turn.menus);
    expect(flop.riverRaiseCap).toBe(0);
  });

  it("says what keeps it from being solved", () => {
    expect(customSpotProblems(spotOn("Kh8h2c"))).toEqual([]);
    const broken: CustomSpot = { ...spotOn("KhKh2c"), pot: 0, ranges: [new Array<number>(NUM_COMBOS).fill(0), spotOn("Kh8h2c").ranges[1]] };
    broken.flop = { ...broken.flop, raiseCap: 9 };
    expect(customSpotProblems(broken).map((p) => p.kind)).toEqual(["board", "pot", "range", "raises"]);
  });

  it("has a line id of its own: the same spot, the same id", () => {
    expect(customLine(spotOn("Kh8h2c"))).toMatch(/^c-[0-9a-f]{12}$/);
    expect(customLine(spotOn("Kh8h2c"))).toBe(customLine(spotOn("Kh8h2c")));
    expect(customLine(spotOn("Kh8h2c"))).not.toBe(customLine({ ...spotOn("Kh8h2c"), pot: 12 }));
  });
});

function deadOn(combo: number, spot: CustomSpot): boolean {
  const board = parseCards(spot.board.match(/../g) ?? []);
  for (let a = 0; a < 52; a += 1) {
    for (let b = 0; b < a; b += 1) {
      if (comboIndex(a, b) === combo) return board.includes(a) || board.includes(b);
    }
  }
  return false;
}

describe("a custom spot's lock set", () => {
  it("reads back as v3, and a broken one does not", () => {
    const set = rootSet(spotOn("Kh8h2c"));
    expect(readLockSet(JSON.parse(JSON.stringify(set)))).toEqual(set);
    expect(isCustomSolve(set)).toBe(true);
    expect(readLockSet({ ...set, version: 2 })).toBeNull();
    expect(readLockSet({ ...set, custom: { ...set.custom, pot: -1 } })).toBeNull();
    expect(readLockSet({ ...set, spot: { ...set.spot, set: "nlhe-cash-6max-100bb" } })).toBeNull();
    // A v1 set with a custom spot in it is not read as a library lock.
    expect(readLockSet({ ...set, version: 1, nodes: [{} as NodeLockSpec] })).toBeNull();
  });

  it("keeps v3 through range locks", () => {
    const set = rootSet(spotOn("Kh8h2c"));
    const weights = new Array<number>(NUM_COMBOS).fill(0);
    weights[0] = 1;
    expect(withLockRanges(set, [{ player: 0, weights }]).version).toBe(3);
    expect(withLockRanges(set, null).version).toBe(3);
  });
});

describe("a custom solve", () => {
  const spot = spotOn("Kh8h2c");
  const set = rootSet(spot);
  const game = nodelockSpotOf(set, null);
  const solved = solveNodelock(game, set, { baseline: null, maxIterations: 40 });
  const chunk: FlopChunk = decodeChunk(solved.chunk);

  it("is solved on nothing, with the spot's own header", () => {
    expect(game.street).toBe("flop");
    expect(chunk.header.lockHash).toBe(lockHash(set));
    expect(chunk.header.charts.id).toBe("custom");
    expect(chunk.header.line).toBe(set.spot.line);
    expect(chunk.header.flop).toBe(set.spot.flop);
    expect([chunk.header.pot, chunk.header.stack]).toEqual([10, 20]);
    expect(chunk.header.players).toEqual(["BB", "BTN"]);
    expect(chunk.header.custom?.turn).toEqual(spot.turn);
    expect(nodelockBaseHeader(set, null)).toEqual({ ...customHeader(spot, 1) });
    expect(solved.stats.iterations).toBeGreaterThan(0);
    expect(Number.isFinite(solved.stats.exploitabilityPct)).toBe(true);
  });

  it("refuses a lock with no chunk to solve on", () => {
    const lockOnNothing: LockSet = { ...set, nodes: [lockAt(chunk, "")] };
    expect(() => solveNodelock(nodelockSpotOf(lockOnNothing, null), lockOnNothing, { baseline: null, maxIterations: 2 })).toThrow();
  });

  it("is the chunk a lock on it is solved on", () => {
    const child: LockSet = { ...set, nodes: [lockAt(chunk, "")], earlier: "player", base: { lockHash: lockHash(set), street: "flop" } };
    const locked = solveNodelock(nodelockSpotOf(child, chunk), child, { baseline: chunk, maxIterations: 20 });
    const header = decodeChunk(locked.chunk).header;
    expect(header.baseHash).toBe(lockHash(set));
    expect(header.lockHash).toBe(lockHash(child));
    // The locked root decision plays as locked: every combo checks.
    const root = locked.result.nodes.find((n) => n.kind === "action" && n.path === "");
    expect(root && root.kind === "action" ? root.labels[0] : null).toBe("X");
  });

  it("deals its live turns with its own turn and river sizes", () => {
    const deal = chunk.result.nodes.findIndex((n) => n.kind === "chance");
    const node = chunk.result.nodes[deal];
    if (node.kind !== "chance") throw new Error("no deal");
    const turn = liveTurnSpot(chunk, deal, node.labels[0]);
    expect(turn.menus).toEqual(spot.turn.menus);
    expect(turn.riverMenus).toEqual(spot.river.menus);
    expect(turn.raiseCap).toBe(0);
  });
});

/** Every combo of the actor at `path` takes its first action, locked. */
function lockAt(chunk: FlopChunk, path: string): NodeLockSpec {
  const node = chunk.result.nodes.find((n) => n.kind === "action" && n.path === path);
  if (!node || node.kind !== "action") throw new Error(`no node ${path}`);
  const strategy = node.labels.map((_, a) => new Array<number>(NUM_COMBOS).fill(a === 0 ? 1 : 0));
  return { street: "flop", path, player: node.player as 0 | 1, actions: node.labels, strategy, locked: new Array<number>(NUM_COMBOS).fill(1) };
}
