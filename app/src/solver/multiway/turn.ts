/**
 * Live turns (`docs/MULTIWAY.md` §5 M7): a turn of a three-way solve
 * re-solved on this computer with the user's own, finer turn and river
 * sizes, as the Library's live turns re-solve a heads-up turn from the flop
 * chunk's ranges (`web/src/components/solver/liveTurn.ts`).
 *
 * A solve stores the flop and every turn in its coarse sizes (Fast: 75% and
 * all-in). With **finer sizes** on, a turn card picked below the stored flop
 * is solved from each seat's reach at that deal (`turnRequestOf`) by
 * `multiway_turn_solve` - turn and river, natively, to 1% of the pot - and
 * comes back as the turn's own chunk with the turn stored and its rivers
 * cut: the walk goes on in it (a layer of its own), and a river below it is
 * re-solved from it as from a stored turn (`river.ts`, the live sizes' river).
 *
 * - `LIVE_TURN_SIZES`: the default finer sizes (turn 33/75/125% and a 75%
 *   raise, river 33/75/125%; all-in on both up to 3 pots) - measured to
 *   3 s on a 3-bet pot's turn and about 25 s on a wide single-raised pot's.
 * - `turnSizesText` / `parseTurnSizes`: the sizes as the route keeps them
 *   (`33-75-125r75_33-75-125`).
 * - `turnRequestOf(chunk, deal, card, sizes, key)`: the turn's spot (pure).
 * - `solveTurn(...)`: the turn's chunk, kept for the window's life (12 at
 *   most, the Library's rule), one solve at a time: asking for another turn
 *   cancels the running one; asking for the same one joins it.
 */
import type { MultiwayBetMenu, MultiwayTurnProgress, MultiwayTurnRequest } from "../../lib/ipc";
import { decodeMultiwayChunk, type MultiwayChunk } from "../door";
import { spotAtDeal } from "./river";
import { MULTIWAY_MAX_SIZES, type StreetSizes } from "./spot";
export { turnPlays } from "./walk";

/** A live turn's sizes, % of the pot, every seat the same. */
export interface TurnSizes {
  turn: StreetSizes;
  river: StreetSizes;
}

export const LIVE_TURN_STREETS = ["turn", "river"] as const;

/** The default finer sizes: three bets and a raise on the turn, three bets on the river (all-in on both). */
export const LIVE_TURN_SIZES: Readonly<TurnSizes> = {
  turn: { bet: [33, 75, 125], raise: [75] },
  river: { bet: [33, 75, 125], raise: [] },
};

/** A live turn's accuracy and cap: NashConv 1% of the turn's pot (the backend's default too). */
export const LIVE_TURN_TARGET_PCT = 1;
export const LIVE_TURN_MAX_ITERATIONS = 400;

const ALL_IN_MAX_POT = 3;

/** A list of sizes for a sentence: "33 · 75 · 125" ("" for none). */
export function sizesList(xs: readonly number[]): string {
  return xs.map((x) => String(Math.round(x * 10) / 10)).join(" · ");
}

export function copyTurnSizes(sizes: Readonly<TurnSizes>): TurnSizes {
  return {
    turn: { bet: [...sizes.turn.bet], raise: [...sizes.turn.raise] },
    river: { bet: [...sizes.river.bet], raise: [...sizes.river.raise] },
  };
}

const sizeText = (xs: readonly number[]) => xs.map((x) => String(Math.round(x * 10) / 10)).join("-");

/** The sizes as the route keeps them: a street's bets joined by `-`, `r` and its raises, the turn's `_` the river's. */
export function turnSizesText(sizes: Readonly<TurnSizes>): string {
  return LIVE_TURN_STREETS.map((street) => {
    const { bet, raise } = sizes[street];
    return `${sizeText(bet)}${raise.length ? `r${sizeText(raise)}` : ""}`;
  }).join("_");
}

const SIZES_RE = /^(\d{1,4}(?:\.\d)?(?:-\d{1,4}(?:\.\d)?)*)?$/;

function parseList(text: string): number[] | null {
  if (!SIZES_RE.test(text)) return null;
  return text ? text.split("-").map(Number) : [];
}

/** The route's sizes, or null when they are not a live turn's (bad text, a street without bets, too many, not increasing). */
export function parseTurnSizes(text: string | null): TurnSizes | null {
  if (!text || text.length > 80) return null;
  const streets = text.split("_");
  if (streets.length !== 2) return null;
  const out: Partial<TurnSizes> = {};
  for (const [k, street] of LIVE_TURN_STREETS.entries()) {
    const [bets, raises, extra] = streets[k].split("r");
    if (extra !== undefined || raises === "") return null;
    const bet = parseList(bets);
    const raise = parseList(raises ?? "");
    if (!bet?.length || !raise) return null;
    const ok = (xs: number[]) =>
      xs.length <= MULTIWAY_MAX_SIZES && xs.every((x, i) => x > 0 && x <= 1000 && (i === 0 || x > xs[i - 1]));
    if (!ok(bet) || !ok(raise)) return null;
    out[street] = { bet, raise };
  }
  return out as TurnSizes;
}

/** The turn's spot below a stored turn deal, with the user's sizes for the turn and the river. */
export function turnRequestOf(chunk: MultiwayChunk, deal: number, card: string, sizes: Readonly<TurnSizes>, key: string): MultiwayTurnRequest {
  const node = chunk.nodes[deal];
  if (!node || node.kind !== "chance" || node.cut || node.street !== "turn") throw new RangeError(`node ${deal} is not a turn deal`);
  const { header } = chunk;
  // The stored tree's turn menu says how far the all-in goes (3 pots in every preset).
  const turnAt = header.streets.indexOf("turn");
  const allInMaxPot = (turnAt >= 0 ? header.tree.menus[turnAt]?.[0]?.allInMaxPot : undefined) ?? ALL_IN_MAX_POT;
  const menus = LIVE_TURN_STREETS.map((street) => {
    const menu: MultiwayBetMenu = {
      bet: sizes[street].bet.map((x) => x / 100),
      raise: sizes[street].raise.map((x) => x / 100),
      allIn: true,
      allInMaxPot,
    };
    return header.seats.map(() => ({ ...menu, bet: [...menu.bet], raise: [...menu.raise] }));
  });
  return {
    key,
    spot: {
      ...spotAtDeal(chunk, deal, card),
      menus,
      // One raise after the first bet on a street with raise sizes, else none (as the setup's).
      raiseCaps: LIVE_TURN_STREETS.map((street) => (sizes[street].raise.length ? 1 : 0)),
    },
    seats: [...header.seats],
  };
}

/** The live turns solved this window, per solve, deal, card and sizes; the oldest dropped past the limit. */
const solved = new Map<string, MultiwayChunk>();
const KEEP = 12;

export function turnKey(solve: string, deal: number, card: string, sizes: Readonly<TurnSizes>): string {
  return `${solve}|${deal}|${card}|${turnSizesText(sizes)}`;
}

/** A live turn already solved, or null. */
export function turnCached(key: string): MultiwayChunk | null {
  return solved.get(key) ?? null;
}

function keep(key: string, chunk: MultiwayChunk) {
  solved.delete(key);
  solved.set(key, chunk);
  while (solved.size > KEEP) {
    const oldest = solved.keys().next().value;
    if (oldest === undefined) break;
    solved.delete(oldest);
  }
}

/** How the view asks the backend: `ipc.multiwayTurnSolve`, `ipc.multiwayTurnCancel` and the progress events (tests give their own). */
export interface TurnRunner {
  solve: (req: MultiwayTurnRequest) => Promise<Uint8Array>;
  cancel: (key: string | null) => Promise<boolean>;
  onProgress: (listener: (progress: MultiwayTurnProgress) => void) => () => void;
}

let running: { key: string; promise: Promise<MultiwayChunk>; listeners: Set<(p: MultiwayTurnProgress) => void>; last: MultiwayTurnProgress | null } | null = null;

/** The live turn being solved now and its last progress, or null. */
export function turnRunning(): { key: string; progress: MultiwayTurnProgress | null } | null {
  return running ? { key: running.key, progress: running.last } : null;
}

/**
 * The live turn's chunk: from memory when it was solved before; else solved
 * by `runner` (one at a time: a call for another turn cancels the running
 * one, a call for the same one joins it). `onProgress` hears its progress.
 * A failed or cancelled solve is not kept.
 */
export function solveTurn(
  key: string,
  chunk: MultiwayChunk,
  deal: number,
  card: string,
  sizes: Readonly<TurnSizes>,
  runner: TurnRunner,
  onProgress?: (progress: MultiwayTurnProgress) => void,
): Promise<MultiwayChunk> {
  const known = solved.get(key);
  if (known) return Promise.resolve(known);
  if (running?.key === key) {
    if (onProgress) running.listeners.add(onProgress);
    return running.promise;
  }
  if (running) void runner.cancel(running.key).catch(() => false);
  const listeners = new Set<(p: MultiwayTurnProgress) => void>(onProgress ? [onProgress] : []);
  const entry: NonNullable<typeof running> = { key, promise: Promise.resolve(null as unknown as MultiwayChunk), listeners, last: null };
  const stop = runner.onProgress((progress) => {
    if (progress.key !== key) return;
    entry.last = progress;
    for (const listener of entry.listeners) listener(progress);
  });
  entry.promise = runner
    .solve(turnRequestOf(chunk, deal, card, sizes, key))
    .then((bytes) => {
      const turn = decodeMultiwayChunk(bytes);
      keep(key, turn);
      return turn;
    })
    .finally(() => {
      stop();
      if (running === entry) running = null;
    });
  running = entry;
  return entry.promise;
}

/** Stops the live turn being solved (the view's Cancel). */
export function cancelTurn(runner: Pick<TurnRunner, "cancel">): void {
  if (running) void runner.cancel(running.key).catch(() => false);
}

/** The share of a live turn done, for its bar: iterations against the cap, or the accuracy against the target. */
export function turnShare(progress: MultiwayTurnProgress | null): number {
  if (!progress) return 0;
  const byIterations = progress.iteration / Math.max(1, progress.maxIterations);
  const byAccuracy = progress.percentPot ? progress.targetPct / progress.percentPot : 0;
  return Math.min(0.99, Math.max(byIterations, byAccuracy));
}

/** A rough time for a live turn: M7's measurements (about 110 iterations to 1%, 7 ns an entry an iteration over 9 threads). */
export function turnTimeEstimate(entries: number, threads: number): { low: number; high: number } | null {
  if (!(entries > 0)) return null;
  const perIteration = 0.01 + (entries * 7e-9 * 9) / Math.max(1, threads);
  const seconds = perIteration * 110;
  return { low: seconds * 0.6, high: seconds * 1.5 };
}

/** Forgets every live turn (tests). */
export function forgetTurns(): void {
  solved.clear();
  running = null;
}
