/**
 * A custom spot (`docs/CUSTOM-SOLVER.md`): a heads-up flop the user sets up
 * in full - both ranges, the pot, the stack and every street's sizes - and
 * solves on their own computer (the desktop app's Custom tab). It is solved
 * as a nodelock with no locks (`LockSet.custom`), so the same engines solve
 * it, the Solver library shows it, and a nodelock made on it is a lock on a
 * lock (§7.4 of `docs/NODELOCK.md`).
 *
 * ```
 * CustomSpot (as entered: the board's suits, ranges in them)
 *   ─ customFlopKey ─▶ the canonical flop (`Qs6h3d`), the suits the library files a flop in
 *   ─ customFlopSpot ─▶ FlopSpot: ranges relabelled into those suits, the spot's own menus
 *   ─ customHeader ──▶ the chunk header, its turn and river sizes in it (`custom`)
 *   ─ customLine ────▶ `c-<hash>`: the spot's line id (`LockSet.spot.line`)
 * ```
 *
 * A live turn of a custom solve uses the spot's turn and river sizes
 * (`liveTurnSpot` reads `header.custom`), not the library's live turn menu.
 */

import type { BetMenu } from "./betting";
import { comboCards, NUM_COMBOS, parseCards } from "./combos";
import { cardCode } from "../equity";
import { pickedFlop } from "./explore";
import { flopCards } from "./flopSet";
import { FLOPLIB_VERSION, type FlopChunkHeader } from "./flopLibrary";
import type { FlopSpot } from "./flop";
import { SOLVER_VERSION } from "./format";
import { permuteCombo } from "./isomorphism";
import { canonicalJson, sha256Hex } from "./nodelock";

/** One street's sizes: a menu per player (out of position first) and the raises allowed after the first bet. */
export interface CustomStreet {
  menus: [BetMenu, BetMenu];
  raiseCap: number;
}

/** The custom spot's version (`CustomSpot.version`): a reader refuses a newer one. */
export const CUSTOM_SPOT_VERSION = 1;

/** What the user enters. Amounts in big blinds. */
export interface CustomSpot {
  version: 1;
  /** The flop as entered, six characters (`Qs6h3d`). */
  board: string;
  /** Who is out of position and who in position: names only (`BB`, `BTN`, or anything). */
  players: [string, string];
  /** 1,326 weights each (`combos.ts` order), in the board's suits as entered, out of position first; the board's combos 0. */
  ranges: [number[], number[]];
  /** The pot at the flop and the effective stack behind. */
  pot: number;
  stack: number;
  /** Rake: a share of the pot (0.05 = 5 %) up to a cap in big blinds; none is `{ percent: 0, cap: 0 }`. */
  rake: { percent: number; cap: number };
  flop: CustomStreet;
  turn: CustomStreet;
  river: CustomStreet;
  /** A size leaving less than this share of the pot after the call behind becomes an all-in (the library's 0.1). */
  allInThreshold: number;
}

/** The sizes a custom chunk carries for its live turns (`FlopChunkHeader.custom`). */
export interface CustomTree {
  turn: CustomStreet;
  river: CustomStreet;
  allInThreshold: number;
}

/** The chart set id every custom spot is filed under: `LockSet.spot.set`, `header.charts.id`, a stored row's `set_id`. */
export const CUSTOM_SET = "custom";

/** A spot's address names a custom spot (its set is `custom`). */
export function isCustomSet(set: string): boolean {
  return set === CUSTOM_SET;
}

/** Sizes on a menu: this many bets and this many raises at most, so a tree stays one a computer can solve. */
export const CUSTOM_MAX_SIZES = 4;
/** Raises after the first bet, at most. */
export const CUSTOM_MAX_RAISES = 3;

/** Why a custom spot cannot be solved: a key the app words, and the player or street it is about. */
export type CustomSpotProblem =
  | { kind: "board" }
  | { kind: "pot" }
  | { kind: "stack" }
  | { kind: "rake" }
  | { kind: "range"; player: 0 | 1 }
  | { kind: "sizes"; street: "flop" | "turn" | "river"; player: 0 | 1 }
  | { kind: "raises"; street: "flop" | "turn" | "river" };

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function menuOk(menu: BetMenu | undefined): boolean {
  if (!menu || !Array.isArray(menu.bet) || !Array.isArray(menu.raise) || typeof menu.allIn !== "boolean") return false;
  const sizes = (list: readonly number[]) => list.length <= CUSTOM_MAX_SIZES && list.every((x) => finite(x) && x > 0 && x <= 20);
  return sizes(menu.bet) && sizes(menu.raise) && (menu.allInMaxPot === undefined || (finite(menu.allInMaxPot) && menu.allInMaxPot > 0));
}

/** The board as card codes, or null when it is not three different cards. */
export function customBoard(board: string): string[] | null {
  if (typeof board !== "string" || board.length !== 6) return null;
  const cards = board.match(/../g) ?? [];
  try {
    const indices = parseCards(cards);
    return new Set(indices).size === 3 ? indices.map(cardCode) : null;
  } catch {
    return null;
  }
}

/** The problems that keep a spot from being solved, in the form's order; empty when it can be. */
export function customSpotProblems(spot: CustomSpot): CustomSpotProblem[] {
  const out: CustomSpotProblem[] = [];
  const board = customBoard(spot.board);
  if (!board) out.push({ kind: "board" });
  if (!finite(spot.pot) || spot.pot <= 0) out.push({ kind: "pot" });
  if (!finite(spot.stack) || spot.stack <= 0) out.push({ kind: "stack" });
  if (!finite(spot.rake?.percent) || spot.rake.percent < 0 || spot.rake.percent >= 1 || !finite(spot.rake?.cap) || spot.rake.cap < 0) out.push({ kind: "rake" });
  const dead = board ? parseCards(board) : [];
  for (const player of [0, 1] as const) {
    const range = spot.ranges?.[player];
    let live = false;
    if (Array.isArray(range) && range.length === NUM_COMBOS) {
      for (let c = 0; c < NUM_COMBOS && !live; c += 1) {
        const [a, b] = comboCards(c);
        live = range[c] > 0 && !dead.includes(a) && !dead.includes(b);
      }
    }
    if (!live) out.push({ kind: "range", player });
  }
  for (const street of ["flop", "turn", "river"] as const) {
    const s = spot[street];
    for (const player of [0, 1] as const) if (!menuOk(s?.menus?.[player])) out.push({ kind: "sizes", street, player });
    if (!s || !Number.isInteger(s.raiseCap) || s.raiseCap < 0 || s.raiseCap > CUSTOM_MAX_RAISES) out.push({ kind: "raises", street });
  }
  return out;
}

/** A stored custom spot (`LockSet.custom`), checked; null when it does not read (a newer version, a broken shape). */
export function readCustomSpot(json: unknown): CustomSpot | null {
  if (!json || typeof json !== "object") return null;
  const spot = json as CustomSpot;
  if (spot.version !== CUSTOM_SPOT_VERSION || !Array.isArray(spot.players) || spot.players.length !== 2) return null;
  return customSpotProblems(spot).length ? null : spot;
}

/** The canonical flop key the spot is solved on (`Qs6h3d`): the suits the library files a flop in. */
export function customFlopKey(spot: Pick<CustomSpot, "board">): string {
  const board = customBoard(spot.board);
  if (!board) throw new Error(`not a flop: ${spot.board}`);
  return pickedFlop(board).key;
}

/** The spot's line id, `c-` and twelve hex digits of its hash: one spot, one line, whatever it is called. */
export function customLine(spot: CustomSpot): string {
  return `c-${sha256Hex(new TextEncoder().encode(canonicalJson(spot))).slice(0, 12)}`;
}

/** The ranges relabelled into the canonical flop's suits (`customFlopKey`), out of position first. */
export function customRanges(spot: CustomSpot): [Float64Array, Float64Array] {
  const board = customBoard(spot.board);
  if (!board) throw new Error(`not a flop: ${spot.board}`);
  const { perm } = pickedFlop(board);
  const dead = parseCards(board);
  return [0, 1].map((p) => {
    const out = new Float64Array(NUM_COMBOS);
    const range = spot.ranges[p];
    for (let c = 0; c < NUM_COMBOS; c += 1) {
      const w = range[c];
      if (!(w > 0)) continue;
      const [a, b] = comboCards(c);
      if (dead.includes(a) || dead.includes(b)) continue;
      out[permuteCombo(c, perm)] = Math.min(1, w);
    }
    return out;
  }) as [Float64Array, Float64Array];
}

/** The flop game a custom spot solves: its ranges in the canonical flop's suits, its own sizes on every street, suit isomorphism. */
export function customFlopSpot(spot: CustomSpot): FlopSpot {
  return {
    board: flopCards(customFlopKey(spot)),
    ranges: customRanges(spot),
    pot: spot.pot,
    stack: spot.stack,
    firstToAct: 0,
    menus: spot.flop.menus,
    raiseCap: spot.flop.raiseCap,
    turnMenus: spot.turn.menus,
    turnRaiseCap: spot.turn.raiseCap,
    riverMenus: spot.river.menus,
    riverRaiseCap: spot.river.raiseCap,
    allInThreshold: spot.allInThreshold,
    minBet: 1,
    rake: { percent: spot.rake.percent, cap: spot.rake.cap },
    bigBlind: 1,
    isomorphism: true,
  };
}

/** The tree id a custom chunk names (`header.tree`). */
export const CUSTOM_TREE = "custom";

/**
 * The chunk header of a custom spot's solve, before the nodelock's hash is
 * added (`nodelockHeader`): the spot's players, pot and stack, and its turn
 * and river sizes for the live turns solved from it.
 */
export function customHeader(spot: CustomSpot, targetPct: number): FlopChunkHeader {
  const line = customLine(spot);
  return {
    version: FLOPLIB_VERSION,
    solver: SOLVER_VERSION,
    charts: { id: CUSTOM_SET, version: String(CUSTOM_SPOT_VERSION), hash: line },
    tree: CUSTOM_TREE,
    line,
    lineKey: CUSTOM_SET,
    players: [spot.players[0], spot.players[1]],
    flop: customFlopKey(spot),
    pot: spot.pot,
    stack: spot.stack,
    rake: { name: CUSTOM_SET, percent: spot.rake.percent, cap: spot.rake.cap },
    targetPct,
    custom: { turn: spot.turn, river: spot.river, allInThreshold: spot.allInThreshold },
  };
}
