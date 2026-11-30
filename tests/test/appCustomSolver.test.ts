/**
 * The desktop app's Custom solver (`app/src/solver/custom/`, `docs/CUSTOM-SOLVER.md`):
 *
 * - the form: the library's sizes by default, the spot it becomes and back,
 *   sizes as typed, the tree's size against the library's;
 * - locks on a custom solve (`lineage.ts`): always its children, based on
 *   its chunk, carrying the spot;
 * - the engines: the worker engine solves a custom spot with no baseline as
 *   the sequential reference does; the native request carries none.
 */
import { describe, expect, it } from "vitest";

import type { NodeLockRow } from "../../app/src/lib/ipc";
import { customLockSet, emptyForm, formSpot, LARGE_TREE, librarySizes, readSize, spotForm, treeScale } from "../../app/src/solver/custom/form";
import { createWorkerEngine } from "../../app/src/solver/nodelock/engine/index";
import { nativeRequestOf } from "../../app/src/solver/nodelock/engine/request";
import { createNodelockWorker, type WorkerScope } from "../../app/src/solver/nodelock/engine/worker";
import { planChildLock, planRangeLock, type LockRef } from "../../app/src/solver/nodelock/lineage";
import { FLOP_PROFILE } from "../../web/src/lib/analysis/flopLibrary";
import { nodelockSpotOf, solveNodelock } from "../../web/src/lib/analysis/nodelock";
import { customSpotProblems, decodeChunk, lockHash, NUM_COMBOS, parseRange, type CustomSpot, type LockSet, type NodeLockSpec } from "../../web/src/lib/solver/index";

/** A small spot the engines solve in a moment. */
function smallSpot(): CustomSpot {
  return {
    version: 1,
    board: "Kh8h2c",
    players: ["BB", "BTN"],
    ranges: [Array.from(parseRange("KK,88,AKs,KQs,QJs,JTs,T9s,A5s,ATo")), Array.from(parseRange("AA,QQ,22,AQs,K8s,98s,76s,AJo,KJo"))],
    pot: 10,
    stack: 20,
    rake: { percent: 0.05, cap: 3 },
    flop: { menus: [{ bet: [0.5], raise: [1], allIn: false }, { bet: [0.5], raise: [], allIn: false }], raiseCap: 1 },
    turn: { menus: [{ bet: [0.75], raise: [], allIn: true, allInMaxPot: 3 }, { bet: [0.75], raise: [], allIn: true, allInMaxPot: 3 }], raiseCap: 0 },
    river: { menus: [{ bet: [], raise: [], allIn: false }, { bet: [], raise: [], allIn: false }], raiseCap: 0 },
    allInThreshold: 0,
  };
}

describe("the Custom solver's form", () => {
  it("starts on the library's sizes, as fractions of the pot in the spot", () => {
    const form = { ...emptyForm(), board: ["Qs", "6h", "3d"], ranges: [Array.from(parseRange("AA")), Array.from(parseRange("KK"))] as [number[], number[]] };
    const spot = formSpot(form);
    expect(spot.flop.menus[0].bet).toEqual(FLOP_PROFILE.flopMenu.bet);
    expect(spot.flop.menus[0].raise).toEqual(FLOP_PROFILE.flopMenu.raise);
    expect(spot.flop.raiseCap).toBe(FLOP_PROFILE.flopRaiseCap);
    expect(spot.turn.menus[1].bet).toEqual(FLOP_PROFILE.turnMenu.bet);
    expect([spot.pot, spot.stack]).toEqual([5.5, 97.5]);
    expect(customSpotProblems(spot)).toEqual([]);
    expect(treeScale(form.streets)).toBeCloseTo(1, 9);
  });

  it("goes back to the form from a stored spot, and to the same spot again", () => {
    const spot = smallSpot();
    const back = formSpot(spotForm(spot, "Mine", 2.5));
    expect(back.board).toBe(spot.board);
    expect(back.flop.menus).toEqual(spot.flop.menus);
    expect(back.ranges).toEqual(spot.ranges);
    expect([back.pot, back.stack, back.rake.percent, back.rake.cap]).toEqual([10, 20, 0.05, 3]);
  });

  it("reads sizes as typed and says when a tree is large", () => {
    expect(readSize("75")).toBe(75);
    expect(readSize("33.3%")).toBe(33.3);
    expect(readSize("0.75")).toBe(75);
    expect(readSize("abc")).toBeNull();
    expect(readSize("-5")).toBeNull();
    const streets = librarySizes();
    for (const street of ["flop", "turn", "river"] as const) {
      for (const menu of streets[street].menus) menu.bet = [25, 50, 75, 125];
      streets[street].raiseCap = 2;
    }
    expect(treeScale(streets)).toBeGreaterThan(LARGE_TREE);
  });

  it("makes the custom solve's lock set: v3, no nodes, no base", () => {
    const set = customLockSet(smallSpot(), 1);
    expect(set).toMatchObject({ version: 3, nodes: [], earlier: "none", spot: { set: "custom" } });
    expect(set.spot.line).toMatch(/^c-/);
  });
});

let next = 0;
function ref(name: string, set: LockSet, parent: LockRef | null = null): LockRef {
  next += 1;
  const row = { id: `row-${next}`, name, lock_hash: lockHash(set), lock_json: set, parent_id: parent?.row.id ?? null, folder_id: "f", status: "solved", set_id: set.spot.set } as unknown as NodeLockRow;
  return { row, set };
}

function spec(street: NodeLockSpec["street"], path: string): NodeLockSpec {
  return { street, path, player: 0, actions: ["X", "B5"], strategy: [new Array<number>(NUM_COMBOS).fill(1), new Array<number>(NUM_COMBOS).fill(0)], locked: new Array<number>(NUM_COMBOS).fill(1) };
}

describe("a lock on a custom solve", () => {
  const rootSet = customLockSet(smallSpot(), 1);
  const root = ref("My spot", rootSet);
  const at = rootSet.spot;

  it("is the custom solve's child, solved on its chunk, carrying the spot", () => {
    const plan = planChildLock(root, [], at, spec("flop", "X"));
    expect(plan.parentId).toBe(root.row.id);
    expect(plan.baseRowId).toBe(root.row.id);
    expect(plan.folderId).toBeNull();
    expect(plan.set.version).toBe(3);
    expect(plan.set.custom).toEqual(rootSet.custom);
    expect(plan.set.base).toEqual({ lockHash: root.row.lock_hash, street: "flop" });
    expect(plan.set.nodes.map((n) => n.path)).toEqual(["X"]);
  });

  it("adds to a flop lock under it, still on the custom solve's chunk", () => {
    const first = planChildLock(root, [], at, spec("flop", "X"));
    const child = ref("Lock", first.set, root);
    const plan = planChildLock(child, [root], at, spec("flop", "X-B5"));
    expect(plan.parentId).toBe(child.row.id);
    expect(plan.baseRowId).toBe(root.row.id);
    expect(plan.set.base?.lockHash).toBe(root.row.lock_hash);
    expect(plan.set.nodes.map((n) => n.path)).toEqual(["X", "X-B5"]);
  });

  it("builds a turn lock on the custom solve, and a ranges-only lock under it", () => {
    const turn = planChildLock(root, [], { ...at, turn: "7d" }, spec("turn", "X-X~7d/X"));
    expect(turn.set.base?.lockHash).toBe(root.row.lock_hash);
    expect(turn.parentId).toBe(root.row.id);
    const weights = new Array<number>(NUM_COMBOS).fill(0);
    weights[5] = 1;
    const ranges = planRangeLock(root, [], at, [{ player: 0, weights }]);
    expect(ranges?.parentId).toBe(root.row.id);
    expect(ranges?.set.version).toBe(3);
    expect(ranges?.set.base?.lockHash).toBe(root.row.lock_hash);
  });
});

/** A worker run in this thread (as `appNodelockEngine.test.ts`'s). */
function fakeWorker(): Worker {
  const scope: WorkerScope = {
    onmessage: null,
    postMessage: (message) => setTimeout(() => worker.onmessage?.({ data: structuredClone(message) } as MessageEvent)),
  };
  createNodelockWorker(scope);
  let alive = true;
  const worker = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null,
    postMessage: (message: unknown) => setTimeout(() => alive && scope.onmessage?.({ data: structuredClone(message) } as MessageEvent)),
    terminate: () => {
      alive = false;
    },
  };
  return worker as unknown as Worker;
}

describe("the engines on a custom spot", () => {
  const set = customLockSet(smallSpot(), 1);

  it("the worker engine solves it with no baseline, as the sequential reference does", async () => {
    const engine = createWorkerEngine({ threads: 3, makeWorker: () => fakeWorker(), now: () => Date.now() });
    try {
      const out = await engine.solve({ lockSet: set, baseline: null, maxIterations: 8 }, () => {}, new AbortController().signal);
      const reference = solveNodelock(nodelockSpotOf(set, null), set, { baseline: null, maxIterations: 8 });
      const decoded = decodeChunk(out.chunk);
      const expected = decodeChunk(reference.chunk);
      expect(decoded.header.lockHash).toBe(lockHash(set));
      expect(decoded.header.custom).toEqual(expected.header.custom);
      expect(decoded.result.exploitabilityPct).toBe(expected.result.exploitabilityPct);
      expected.result.nodes.forEach((node, k) => {
        expect(Array.from(decoded.result.nodes[k].strategy)).toEqual(Array.from(node.strategy));
      });
    } finally {
      engine.release();
    }
  });

  it("the native request carries the spot and no baseline", () => {
    const spot = nodelockSpotOf(set, null);
    const request = nativeRequestOf(set, null, null, spot, 10);
    expect(request.baseline).toBeNull();
    expect(JSON.parse(request.header)).toMatchObject({ lockHash: lockHash(set), line: set.spot.line, charts: { id: "custom" } });
    expect(request.spot.ranges).toHaveLength(2);
  });
});
