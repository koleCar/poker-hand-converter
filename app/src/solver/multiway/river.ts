/**
 * Rivers re-solved when they are opened (`docs/MULTIWAY.md` §5 M6): a solve
 * stores the flop and every turn; a river dealt below a stored turn is a
 * small three-way (or, below a fold, two-way) river solved natively in a
 * fraction of a second (`multiway_river_solve`), from the stored solve's
 * ranges where the river is dealt.
 *
 * - `riverRequestOf(chunk, deal, card)`: the river's spot (pure) - the board
 *   and the path's cards and the river card, each seat's reach at the deal
 *   (`ranges(deal)`, as 1,326 weights), the pot then (`header.pot` and what
 *   every seat put in), the chips behind of a seat still in, the last
 *   street's menus, raise cap and rake, and the seats already out
 *   (`folded`: their hands only block cards).
 * - `riverOffset(chunk, deal)`: what each seat had put in at the deal, as
 *   the shift that reads the river's EVs net from the chunk's root.
 *
 * A live turn's chunk (`turn.ts`, §5 M7) cuts its river deals as the stored
 * chunk does, so its rivers are re-solved the same way, with its own (the
 * user's finer) river sizes: the last street's menus of its tree.
 * - `solveRiver(key, chunk, deal, card, run)`: the river's chunk, kept in
 *   memory per solve, deal and card (`run` asks the backend; one request a
 *   river at a time).
 */
import type { MultiwayRiverRequest, MultiwaySpot } from "../../lib/ipc";
import { decodeMultiwayChunk, type MultiwayChunk } from "../door";
import { boardAt } from "./walk";

/**
 * The spot below a deal of a chunk with `card` dealt, without its menus: the
 * board there and the card, each seat's reach at the deal (1,326 weights),
 * the pot then, the chips behind of a seat still in, the tree's threshold,
 * minimum bet and rake, the seats already out. A river's and a live turn's
 * (`turn.ts`) alike.
 */
export function spotAtDeal(chunk: MultiwayChunk, deal: number, card: string): Omit<MultiwaySpot, "menus" | "raiseCaps"> {
  const { header } = chunk;
  const node = chunk.nodes[deal];
  const reach = chunk.ranges(deal);
  const ranges = reach.map((r, seat) => {
    const weights = new Array<number>(1326).fill(0);
    chunk.hands[seat].forEach((combo, i) => {
      weights[combo] = r[i];
    });
    return weights;
  });
  const live = node.live.flatMap((x, seat) => (x ? [seat] : []));
  const folded = node.live.flatMap((x, seat) => (x ? [] : [seat]));
  return {
    board: [...boardAt(chunk, deal), card],
    ranges,
    pot: header.pot + node.contrib.reduce((sum, c) => sum + c, 0),
    stack: header.stack - node.contrib[live[0]],
    allInThreshold: header.tree.allInThreshold,
    minBet: header.tree.minBet,
    rake: header.rake,
    ...(folded.length ? { folded } : {}),
  };
}

/** The river's spot below a cut deal of a chunk (the stored one, or a live turn's). */
export function riverRequestOf(chunk: MultiwayChunk, deal: number, card: string): MultiwayRiverRequest {
  const { header } = chunk;
  const node = chunk.nodes[deal];
  if (node.kind !== "chance" || !node.cut) throw new RangeError(`node ${deal} is not a river deal`);
  const last = header.tree.menus.length - 1;
  return {
    spot: { ...spotAtDeal(chunk, deal, card), menus: [header.tree.menus[last]], raiseCaps: [header.tree.raiseCaps[last] ?? 0] },
    seats: [...header.seats],
  };
}

/** Per seat: the shift from a river's EVs (net from the river) to the stored chunk's (net from the flop). */
export function riverOffset(chunk: MultiwayChunk, deal: number): number[] {
  return chunk.nodes[deal].contrib.map((c) => -c);
}

/** The rivers solved this session, per solve, deal and card: kept for the window's life, the oldest dropped past the limit. */
const solved = new Map<string, Promise<MultiwayChunk>>();
const KEEP = 96;

export function riverKey(solve: string, deal: number, card: string): string {
  return `${solve}|${deal}|${card}`;
}

/** A river already solved (or being solved), or null. */
export function riverCached(key: string): Promise<MultiwayChunk> | null {
  return solved.get(key) ?? null;
}

/**
 * The river's chunk: from memory when it was opened before, else solved by
 * `run` (`ipc.multiwayRiverSolve`). A failed solve is not kept: the next
 * open asks again.
 */
export function solveRiver(
  key: string,
  chunk: MultiwayChunk,
  deal: number,
  card: string,
  run: (req: MultiwayRiverRequest) => Promise<Uint8Array>,
): Promise<MultiwayChunk> {
  const known = solved.get(key);
  if (known) return known;
  const pending = run(riverRequestOf(chunk, deal, card)).then((bytes) => decodeMultiwayChunk(bytes));
  solved.set(key, pending);
  pending.catch(() => {
    if (solved.get(key) === pending) solved.delete(key);
  });
  while (solved.size > KEEP) {
    const oldest = solved.keys().next().value;
    if (oldest === undefined) break;
    solved.delete(oldest);
  }
  return pending;
}

/** Forgets every river (tests). */
export function forgetRivers(): void {
  solved.clear();
}
