/**
 * The Multiway tab's solves (`docs/MULTIWAY.md` §5 M4): three-way spots
 * solved in Rust on this computer (`app/src-tauri/src/multiway_solve.rs`,
 * `rail_solver::multi`), saved as `node_locks` rows of the set `multiway`.
 *
 * - `solveMultiway`: one solve from start to end - listens first (a solve
 *   may report before `multiway_solve_start` answers), reports progress,
 *   cancels on the signal, and resolves with the saved row's id and how it
 *   ran. The row is saved by the backend (`solving`, then `solved`,
 *   `cancelled` or `failed`); nothing here saves it.
 * - `multiwayData`: the tab's rows and chunks (`multiwayList`,
 *   `multiwaySolveResult`, the chunk decoded with `decodeMultiwayChunk`);
 *   rename, delete, move, folders (scope `multiway`) and `.railsolve` files
 *   are `nodelockData`'s, which tells the trees.
 *
 * `invoke` and `listen` are called here directly, as `../nodelock/engine/native.ts` does.
 */
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import {
  ipc,
  MULTIWAY_DONE_EVENT,
  MULTIWAY_PROGRESS_EVENT,
  type MultiwayDone,
  type MultiwayLockJson,
  type MultiwayProgress,
  type MultiwaySolveRequest,
  type MultiwayStats,
  type NodeLock,
  type NodeLockRow,
} from "../../lib/ipc";
import { decodeMultiwayChunk, type MultiwayChunk } from "../door";
import { isMultiwayRow } from "../nodelock/data";

export { isMultiwayRow };
export type { MultiwayDone, MultiwayLockJson, MultiwayProgress, MultiwaySolveRequest, MultiwayStats };

/** A multiway row's `lock_json`: what was solved and how; null for another row. */
export function multiwayLockOf(row: Pick<NodeLockRow, "set_id" | "lock_json">): MultiwayLockJson | null {
  const lock = row.lock_json as unknown as MultiwayLockJson | null;
  return isMultiwayRow(row) && lock?.kind === "multiway" ? lock : null;
}

/** A solve that ended solved: its row's id and how it ran. */
export interface MultiwaySolved {
  id: string;
  stats: MultiwayStats;
}

/**
 * Runs one multiway solve. `onStart` hears the row's id as soon as it is
 * saved (the tab can show it in the tree while it runs). Rejects with an
 * `AbortError` when cancelled (the row stays, `cancelled`), with the
 * backend's message when refused (memory, another solve running) or failed.
 */
export async function solveMultiway(
  req: MultiwaySolveRequest,
  onProgress: (progress: MultiwayProgress) => void,
  signal: AbortSignal,
  onStart?: (id: string) => void,
): Promise<MultiwaySolved> {
  if (signal.aborted) throw new DOMException("cancelled", "AbortError");
  let id: string | null = null;
  const early: { done: boolean; event: MultiwayProgress | MultiwayDone }[] = [];
  let settle: ((done: MultiwayDone) => void) | null = null;
  const finished = new Promise<MultiwayDone>((resolve) => {
    settle = resolve;
  });
  const onEvent = (event: MultiwayProgress | MultiwayDone, done: boolean) => {
    if (id === null) {
      early.push({ done, event });
      return;
    }
    if (event.id !== id) return;
    if (done) settle?.(event as MultiwayDone);
    else onProgress(event as MultiwayProgress);
  };
  // Listen first: the solve may report before `start` answers.
  const unlisten: UnlistenFn[] = await Promise.all([
    listen<MultiwayProgress>(MULTIWAY_PROGRESS_EVENT, (e) => onEvent(e.payload, false)),
    listen<MultiwayDone>(MULTIWAY_DONE_EVENT, (e) => onEvent(e.payload, true)),
  ]);
  const abort = () => {
    if (id !== null) void invoke<boolean>("multiway_solve_cancel", { id }).catch(() => false);
  };
  signal.addEventListener("abort", abort);
  try {
    id = await ipc.multiwaySolveStart(req);
    onStart?.(id);
    for (const { done, event } of early.splice(0)) onEvent(event, done);
    if (signal.aborted) abort();
    const done = await finished;
    if (!done.ok || !done.stats) {
      throw done.error === "cancelled" ? new DOMException("cancelled", "AbortError") : new Error(done.error ?? "the multiway solve failed");
    }
    return { id, stats: done.stats };
  } finally {
    signal.removeEventListener("abort", abort);
    for (const stop of unlisten) stop();
  }
}

/** A solved multiway row with its chunk decoded. */
export interface MultiwayOpened {
  row: NodeLock;
  chunk: MultiwayChunk;
}

export const multiwayData = {
  /** The tab's rows, newest change first, without chunks. */
  list: () => ipc.multiwayList(),
  /** The setup's memory line. */
  estimate: ipc.multiwayMemoryEstimate,
  /** The running solve, if any (a window opened while it runs). */
  status: () => ipc.multiwaySolveStatus(),
  cancel: (id: string) => ipc.multiwaySolveCancel(id),
  /** A solved row and its chunk decoded; null while it is not solved (or not a multiway row). */
  open: async (id: string): Promise<MultiwayOpened | null> => {
    const row = await ipc.multiwaySolveResult(id);
    if (!row?.result) return null;
    return { row, chunk: decodeMultiwayChunk(row.result) };
  },
};
