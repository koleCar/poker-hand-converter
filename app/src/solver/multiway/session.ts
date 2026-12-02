/**
 * The Multiway tab's state for the window's life, outside any screen
 * (`docs/MULTIWAY.md` §5 M5): the form (kept across tabs), the one solve
 * running and its accuracy so far, the last solve's end, whether the
 * Library's line ends three-way and how many solves are saved - what the
 * Solver's switch needs to show the tab. A small external store, read with
 * `useMultiway()`.
 *
 * ```
 * Library door ─ openMultiwayLine(set, line) ─▶ the form from the charts ─▶ #/solver/multiway
 * Solve ─ startMultiway ─▶ solveMultiway (native.ts) ─▶ row `solving` ─▶ progress here ─▶ done: #/solver/multiway=<id>
 * the tab opened again, or another window ─ attachMultiway ─▶ multiway_solve_status + the events ─▶ progress here
 * ```
 */
import { useSyncExternalStore } from "react";

import { onMultiwayDone, onMultiwayProgress, type MultiwayDone, type MultiwayProgress, type MultiwaySolveRequest, type NodeLockRow } from "../../lib/ipc";
import { go } from "../../lib/router";
import { lineActs, loadChartSet, multiwayLineSpot } from "../door";
import { multiwayData, multiwayLockOf, solveMultiway } from "./native";
import { MULTIWAY_PARAM, multiwayParam, setupFromLine, setupFromLock, type LineSetupInput, type MultiwaySetup } from "./spot";

/** One accuracy measurement of the running solve: the sparkline's points. */
export interface MultiwaySample {
  iteration: number;
  pct: number;
}

export interface MultiwayRunning {
  id: string;
  /** The row's name and flop, once known (a solve re-attached to learns them from the list). */
  name: string | null;
  board: string[];
  progress: MultiwayProgress | null;
  samples: MultiwaySample[];
  /** 0–1 from elapsed over elapsed + ETA, never going back; null until the engine has a pace. */
  share: number | null;
  /** Started from this window (its cancel aborts the request); false: re-attached. */
  own: boolean;
}

export interface MultiwayState {
  running: MultiwayRunning | null;
  /** A start asked for, not answered yet. */
  starting: boolean;
  /** The last solve that ended while this window watched it. */
  finished: MultiwayDone | null;
  /** Saved multiway solves; null until read. */
  saved: number | null;
  /** `set|line` of the Library's line when it ends three-way, else null. */
  threeWayLine: string | null;
  /** The form; null until a line or a saved spot fills it. */
  setup: MultiwaySetup | null;
  /** Bumped whenever the form is replaced from outside (a line, Edit spot as new): a mounted form reads it again. */
  generation: number;
  /** A Library line being read into the form, or why it could not be. */
  loadingLine: string | null;
  lineError: string | null;
}

let state: MultiwayState = {
  running: null,
  starting: false,
  finished: null,
  saved: null,
  threeWayLine: null,
  setup: null,
  generation: 0,
  loadingLine: null,
  lineError: null,
};
const listeners = new Set<() => void>();
let controller: AbortController | null = null;
let attached = false;

function set(next: Partial<MultiwayState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMultiway(): MultiwayState {
  return useSyncExternalStore(subscribe, () => state);
}

export function multiwayState(): MultiwayState {
  return state;
}

/** A running solve's share done, held at or above `previous` and below 1. */
export function multiwayShare(progress: MultiwayProgress, previous: number | null): number | null {
  if (progress.phase === "saving") return 0.99;
  if (progress.etaMs === null) return previous;
  const share = progress.elapsedMs / Math.max(1, progress.elapsedMs + progress.etaMs);
  return Math.min(0.99, Math.max(previous ?? 0, share));
}

/** The running solve with one more progress event (a new measurement adds a sample). */
export function withProgress(running: MultiwayRunning, progress: MultiwayProgress): MultiwayRunning {
  const last = running.samples.at(-1);
  const samples =
    progress.percentPot !== null && (!last || last.iteration !== progress.iteration) && (!last || last.pct !== progress.percentPot)
      ? [...running.samples, { iteration: progress.iteration, pct: progress.percentPot }]
      : running.samples;
  return { ...running, progress, samples, share: multiwayShare(progress, running.share) };
}

function fresh(id: string, own: boolean, name: string | null = null, board: string[] = []): MultiwayRunning {
  return { id, name, board, progress: null, samples: [], share: null, own };
}

function onProgress(progress: MultiwayProgress) {
  const running = state.running;
  if (running && running.id !== progress.id) return;
  set({ running: withProgress(running ?? fresh(progress.id, false), progress) });
  if (!running) void learnRow(progress.id);
}

function onDone(done: MultiwayDone) {
  if (state.running && state.running.id !== done.id) return;
  set({ running: null, finished: done });
  controller = null;
  void refreshSaved();
}

/** A solve re-attached to: its name and flop from the list. */
async function learnRow(id: string): Promise<void> {
  try {
    const rows = await multiwayData.list();
    const row = rows.find((r) => r.id === id);
    if (row && state.running?.id === id) set({ running: { ...state.running, name: row.name, board: row.flop.match(/../g) ?? [] } });
    set({ saved: rows.length });
  } catch {
    // The name shows once the solve ends.
  }
}

/** Reads how many solves are saved (the tab shows while there are some). */
export async function refreshSaved(): Promise<void> {
  try {
    const rows = await multiwayData.list();
    set({ saved: rows.length });
  } catch {
    // Unknown stays unknown.
  }
}

/**
 * Follows the multiway solves for the window's life: every progress and end
 * (another window's too), and the one running now, if any (the Solver opened
 * while it runs). Once per window; later calls only read the count again.
 */
export function attachMultiway(): void {
  if (attached) {
    void refreshSaved();
    return;
  }
  attached = true;
  // A solve started here reports through its own request (`startMultiway`); the events cover the rest.
  onMultiwayProgress((progress) => {
    if (!state.running?.own) onProgress(progress);
  });
  onMultiwayDone(onDone);
  void multiwayData
    .status()
    .then((status) => {
      if (!status || state.running) return;
      const running = fresh(status.id, false);
      set({ running: status.progress ? withProgress(running, status.progress) : running });
      void learnRow(status.id);
    })
    .catch(() => undefined);
  void refreshSaved();
}

export type StartAnswer = { ok: true; id: string } | { ok: false; message: string };

/**
 * Starts a solve: the row is saved at once (`onStart` names it) and the tab
 * goes to it; progress lands here. Resolves when the start is answered, not
 * when the solve ends: a refusal (memory, another solve running) comes back
 * as its message.
 */
export function startMultiway(req: MultiwaySolveRequest): Promise<StartAnswer> {
  if (state.running || state.starting) return Promise.resolve({ ok: false, message: "running" });
  const abort = new AbortController();
  controller = abort;
  set({ starting: true, finished: null });
  const board = req.spot.board.map(String);
  return new Promise<StartAnswer>((resolve) => {
    let answered = false;
    solveMultiway(
      req,
      (progress) => onProgress(progress),
      abort.signal,
      (id) => {
        answered = true;
        const was = state.running?.id === id ? state.running : null;
        set({ starting: false, running: { ...(was ?? fresh(id, true)), name: req.name, board, own: true } });
        go("solver", multiwayParam(id));
        resolve({ ok: true, id });
      },
    ).then(
      ({ id, stats }) => onDone({ id, ok: true, error: null, stats }),
      (failure: unknown) => {
        if (!answered) {
          controller = null;
          set({ starting: false, running: null });
          resolve({ ok: false, message: failure instanceof Error ? failure.message : String(failure) });
          return;
        }
        const id = state.running?.id;
        if (!id) return;
        const cancelled = failure instanceof DOMException && failure.name === "AbortError";
        onDone({ id, ok: false, error: cancelled ? "cancelled" : failure instanceof Error ? failure.message : String(failure), stats: state.finished?.id === id ? state.finished.stats : null });
      },
    );
  });
}

/** Cancels the running solve (its row stays, `cancelled`). */
export function cancelMultiway(): void {
  const running = state.running;
  if (!running) return;
  if (running.own && controller) controller.abort();
  else void multiwayData.cancel(running.id).catch(() => false);
}

/** The form, as the user changes it. */
export function setMultiwaySetup(setup: MultiwaySetup): void {
  set({ setup });
}

/** The form replaced from outside: a mounted form takes it. */
function replaceSetup(setup: MultiwaySetup | null, extra: Partial<MultiwayState> = {}): void {
  set({ setup, generation: state.generation + 1, ...extra });
}

/** The Library shows a line ending three-way (`key` its `set|line`), or no longer does (null). */
export function noteThreeWayLine(key: string | null): void {
  if (state.threeWayLine !== key) set({ threeWayLine: key });
}

/** The Library's view moved: a line other than the three-way one clears it. */
export function noteLibraryView(setId: string, line: string): void {
  if (state.threeWayLine !== null && state.threeWayLine !== `${setId}|${line}`) set({ threeWayLine: null });
}

const lineInputs = new Map<string, Promise<LineSetupInput>>();

/** A Library line's three-way spot from its charts (read once per line). */
export function lineInput(setId: string, line: string): Promise<LineSetupInput> {
  const key = `${setId}|${line}`;
  let found = lineInputs.get(key);
  if (!found) {
    found = loadChartSet(setId).then((charts) => {
      const spot = multiwayLineSpot(charts, line);
      return { set: setId, line, players: spot.players, ranges: spot.ranges, pot: spot.pot, stack: spot.stack, rake: spot.rake, acts: lineActs(charts, line) };
    });
    found.catch(() => lineInputs.delete(key));
    lineInputs.set(key, found);
  }
  return found;
}

/** The Library's door: the Multiway tab's form filled from the line (nothing starts). */
export function openMultiwayLine(setId: string, line: string): void {
  const key = `${setId}|${line}`;
  const keep = state.setup?.source?.set === setId && state.setup.source.line === line;
  go("solver", MULTIWAY_PARAM);
  if (keep) return;
  set({ loadingLine: key, lineError: null });
  void lineInput(setId, line).then(
    (input) => {
      if (state.loadingLine === key) replaceSetup(setupFromLine(input), { loadingLine: null });
    },
    (failure: unknown) => {
      if (state.loadingLine === key) set({ loadingLine: null, lineError: failure instanceof Error ? failure.message : String(failure) });
    },
  );
}

/** A saved solve's spot in the form again, as a new spot named `name` (the tree's Edit spot as new). */
export function editMultiwayAsNew(row: NodeLockRow, name: string): boolean {
  const lock = multiwayLockOf(row);
  const setup = lock ? setupFromLock(lock, name) : null;
  if (!setup) return false;
  replaceSetup(setup, { loadingLine: null, lineError: null });
  go("solver", MULTIWAY_PARAM);
  return true;
}
