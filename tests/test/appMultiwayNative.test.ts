/**
 * The desktop app's Multiway tab backend calls (`docs/MULTIWAY.md` §5 M4,
 * `app/src/solver/multiway/native.ts`, `app/src/lib/ipc.ts`): the commands
 * and their arguments as `app/src-tauri/src/multiway_solve.rs` reads them,
 * a solve's events (early ones too), a cancel, a refusal, and the rows kept
 * apart from the nodelock trees.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { ipc, type MultiwayDone, type MultiwayProgress, type MultiwaySolveRequest, type NodeLockRow } from "../../app/src/lib/ipc";
import { multiwayData, multiwayLockOf, solveMultiway } from "../../app/src/solver/multiway/native";
import { isCustomRow, isMultiwayRow, scopeOfRow } from "../../app/src/solver/nodelock/data";
import { setInvokeHandler } from "./support/tauriCore";
import { fireEvent, listenerCount } from "./support/tauriEvent";

const PROGRESS = "multiway://progress";
const DONE = "multiway://done";

const request: MultiwaySolveRequest = {
  spot: {
    board: ["Ks", "5h", "3s"],
    ranges: [[1], [1], [1]],
    pot: 8,
    stack: 97.5,
    menus: [[{ bet: [0.33], raise: [], allIn: true }], [], []],
  },
  seats: ["BB", "UTG", "BTN"],
  name: "BB vs UTG vs BTN",
  preset: "fast",
};

const progress = (id: string, iteration: number): MultiwayProgress => ({
  id,
  phase: "solving",
  iteration,
  percentPot: iteration > 1 ? 3 : null,
  elapsedMs: iteration * 10,
  etaMs: null,
  memoryMb: 5,
  targetPct: 2.5,
});

const stats = {
  iterations: 40,
  nashConvPct: 2.4,
  stoppedBy: "target" as const,
  seconds: 1.5,
  peakMb: 5,
  threads: 2,
  storage: "f32" as const,
  values: [1, 2, 3],
  gains: [0.1, 0.1, 0.1],
  chunkBytes: 1234,
  seats: ["BB", "UTG", "BTN"],
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the multiway solve's calls", () => {
  it("starts with the request as `req`, hears early and later progress, and resolves at the end", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    setInvokeHandler((command, args) => {
      calls.push([command, args]);
      if (command === "multiway_solve_start") {
        // The solve reports before `start` answers.
        fireEvent(PROGRESS, progress("row-1", 1));
        fireEvent(PROGRESS, progress("other", 1));
        return "row-1";
      }
      throw new Error(`unexpected ${command}`);
    });
    const heard: MultiwayProgress[] = [];
    let started: string | null = null;
    const solving = solveMultiway(request, (p) => heard.push(p), new AbortController().signal, (id) => {
      started = id;
    });
    await tick();
    await tick();
    fireEvent(PROGRESS, progress("row-1", 2));
    fireEvent(DONE, { id: "row-1", ok: true, error: null, stats } satisfies MultiwayDone);
    const solved = await solving;
    expect(solved).toEqual({ id: "row-1", stats });
    expect(started).toBe("row-1");
    expect(heard.map((p) => p.iteration)).toEqual([1, 2]);
    expect(calls).toEqual([["multiway_solve_start", { req: request }]]);
    expect(listenerCount(PROGRESS) + listenerCount(DONE)).toBe(0);
  });

  it("cancels on the signal and rejects with an AbortError; a refusal rejects with its message", async () => {
    const calls: string[] = [];
    setInvokeHandler((command, args) => {
      calls.push(command);
      if (command === "multiway_solve_start") return "row-2";
      if (command === "multiway_solve_cancel") {
        expect(args).toEqual({ id: "row-2" });
        setTimeout(() => fireEvent(DONE, { id: "row-2", ok: false, error: "cancelled", stats: { ...stats, stoppedBy: "cancelled" } }), 0);
        return true;
      }
      throw new Error(`unexpected ${command}`);
    });
    const abort = new AbortController();
    const solving = solveMultiway(request, () => undefined, abort.signal);
    await tick();
    await tick();
    abort.abort();
    await expect(solving).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toEqual(["multiway_solve_start", "multiway_solve_cancel"]);

    setInvokeHandler(() => {
      throw new Error("a nodelock or Custom solve is running: wait for it to finish or cancel it");
    });
    await expect(solveMultiway(request, () => undefined, new AbortController().signal)).rejects.toThrow(/nodelock or Custom solve is running/);
    expect(listenerCount(PROGRESS) + listenerCount(DONE)).toBe(0);

    setInvokeHandler((command) => (command === "multiway_solve_start" ? "row-3" : null));
    const failing = solveMultiway(request, () => undefined, new AbortController().signal);
    await tick();
    await tick();
    fireEvent(DONE, { id: "row-3", ok: false, error: "deleted", stats: null });
    await expect(failing).rejects.toThrow("deleted");
  });

  it("sends the setup's estimate, status, list and result calls as the commands read them", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    setInvokeHandler((command, args) => {
      calls.push([command, args]);
      if (command === "multiway_solve_result") return new ArrayBuffer(0);
      if (command === "multiway_list") return [];
      return null;
    });
    await ipc.multiwayMemoryEstimate(request.spot);
    await ipc.multiwayMemoryEstimate(request.spot, "i16", 4);
    await ipc.multiwaySolveStatus();
    await ipc.multiwaySolveCancel("row-1");
    expect(await multiwayData.open("row-1")).toBeNull();
    expect(await multiwayData.list()).toEqual([]);
    expect(calls).toEqual([
      ["multiway_memory_estimate", { spot: request.spot, storage: "auto", threads: null }],
      ["multiway_memory_estimate", { spot: request.spot, storage: "i16", threads: 4 }],
      ["multiway_solve_status", {}],
      ["multiway_solve_cancel", { id: "row-1" }],
      ["multiway_solve_result", { id: "row-1" }],
      ["multiway_list", {}],
    ]);
  });

  it("opens a solved row: the frame's row and the chunk decoded", async () => {
    const chunk = new Uint8Array(readFileSync(new URL("../../core/rail-solver/tests/fixtures/multiway-chunk.bin", import.meta.url)));
    const row = { id: "row-1", set_id: "multiway", status: "solved", result_size: chunk.length, lock_json: { kind: "multiway" } };
    const json = new TextEncoder().encode(JSON.stringify(row));
    const frame = new Uint8Array(4 + json.length + chunk.length);
    new DataView(frame.buffer).setUint32(0, json.length, true);
    frame.set(json, 4);
    frame.set(chunk, 4 + json.length);
    setInvokeHandler(() => frame.buffer);
    const opened = await multiwayData.open("row-1");
    expect(opened?.row.id).toBe("row-1");
    expect(opened?.chunk.header.players).toBe(3);
  });
});

describe("multiway rows in the trees", () => {
  const row = (set_id: string, lock_json: unknown = {}) => ({ set_id, lock_json }) as unknown as NodeLockRow;

  it("are the Multiway tab's only: never My nodelocks' or the Custom solver's", () => {
    expect(scopeOfRow(row("multiway"))).toBe("multiway");
    expect(scopeOfRow(row("custom"))).toBe("custom");
    expect(scopeOfRow(row("nlhe-cash-6max-100bb"))).toBe("locks");
    expect(isMultiwayRow(row("multiway"))).toBe(true);
    expect(isCustomRow(row("multiway"))).toBe(false);
    expect(multiwayLockOf(row("multiway", { kind: "multiway", seats: ["BB"] }))?.seats).toEqual(["BB"]);
    expect(multiwayLockOf(row("custom", { kind: "multiway" }))).toBeNull();
  });
});
