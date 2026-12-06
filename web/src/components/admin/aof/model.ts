/**
 * What the AoF page draws, computed from the documents (`lib/db/aof.ts`):
 * which table sets it shows, the spots' names and shares, and each grid
 * cell's value and colour for the chosen view.
 */

import { CLASS_COUNT, combosOf } from "@rail/ui/charts/model";
import { aofNodeIds, type AofHand, type AofNode, type AofRow, type AofStake } from "../../../lib/db/aof";
import { rounded } from "./format";

const sameStake = (x: AofStake | null, y: AofStake | null) =>
  x === y || (x !== null && y !== null && x.sb === y.sb && x.bb === y.bb && x.currency === y.currency);

/**
 * The table sets the page shows: our equilibrium (`source` "solve") at the
 * level we play, which is the stake of the newest one. One per table size,
 * the newest of that size, the largest size first. `rows` come newest first.
 */
export function optimalSets(rows: readonly AofRow[]): AofRow[] {
  const solved = rows.filter((row) => row.kind === "table" && row.source === "solve" && row.players !== null);
  const level = solved[0]?.stake ?? null;
  const bySize = new Map<number, AofRow>();
  for (const row of solved) {
    if (row.players !== null && !bySize.has(row.players) && sameStake(row.stake, level)) bySize.set(row.players, row);
  }
  return [...bySize.values()].sort((x, y) => (y.players ?? 0) - (x.players ?? 0));
}

/** What the grid shows: the all-in share, the EV of going all in, or all-in minus fold. */
export type AofView = "strategy" | "ev" | "diff";
export const AOF_VIEWS: readonly AofView[] = ["strategy", "ev", "diff"];

/** A view's value for one hand class. */
export function measure(view: AofView, hand: AofHand): number {
  return view === "strategy" ? hand.freq : view === "ev" ? hand.evJ : hand.evJ - hand.evF;
}

/**
 * The decimals at which a cell's value counts as zero (no colour, no text):
 * a share in whole percents (0.01), an EV in cents of a bb.
 */
export const CELL_DIGITS = 2;

/** The actor of a spot and who is all in before them: the jammer, then the callers. */
export function spotParts(id: string, positions: readonly string[]): { actor: string; against: string[] } {
  const against = [...id].flatMap((action, seat) => (action === "J" && positions[seat] ? [positions[seat]] : []));
  return { actor: positions[id.length] ?? "", against };
}

/** Summed over the classes the node has, each weighted by its combos (6, 4 or 12). */
function weighted(node: AofNode, value: (hand: AofHand) => number): number | null {
  let combos = 0;
  let sum = 0;
  for (let cls = 0; cls < CLASS_COUNT; cls += 1) {
    const hand = node.hands[cls];
    if (!hand) continue;
    combos += combosOf(cls);
    sum += combosOf(cls) * value(hand);
  }
  return combos > 0 ? sum / combos : null;
}

/** The share of the actor's hands that go all in. */
export const jamShare = (node: AofNode) => weighted(node, (hand) => hand.freq);

/** What the actor expects at the spot over every hand they hold: each class's mix of all-in and fold. */
export const spotEv = (node: AofNode) => weighted(node, (hand) => hand.freq * hand.evJ + (1 - hand.freq) * hand.evF);

/** A strategy's cell: the all-in share from the left in the charts' all-in colour, fold the rest. */
export function mixBackground(freq: number): string {
  const at = Math.round(freq * 1000) / 10;
  return `linear-gradient(90deg, var(--chart-allin) 0 ${at}%, var(--chart-fold) ${at}% 100%)`;
}

/**
 * A signed value's cell: the profit green above zero, the loss red below,
 * stronger the nearer it is to `scale` (the largest on the grid). Nothing
 * where it shows as zero.
 */
export function heatBackground(value: number, scale: number): string | undefined {
  if (rounded(value, CELL_DIGITS) === 0 || !(scale > 0)) return undefined;
  const strength = Math.min(1, Math.abs(value) / scale);
  const share = Math.round(12 + 43 * strength);
  return `color-mix(in srgb, var(${value > 0 ? "--profit-fg" : "--loss-fg"}) ${share}%, var(--surface-raised))`;
}

/** Every cell's value for a view, in grid order; null where the node has no such class. */
export function cellValues(view: AofView, node: AofNode): Array<number | null> {
  return Array.from({ length: CLASS_COUNT }, (_, cls) => {
    const hand = node.hands[cls];
    return hand ? measure(view, hand) : null;
  });
}

/** The largest size on the grid, never below `floor` (so tiny differences stay faint). */
export function scaleOf(values: ReadonlyArray<number | null>, floor: number): number {
  let max = floor;
  for (const value of values) if (value !== null) max = Math.max(max, Math.abs(value));
  return max;
}

/* ------------------------------------------------------------ the spot matrix */

/** The seats all in before the actor, in seat order. */
export function jammersOf(id: string): number[] {
  return [...id].flatMap((action, seat) => (action === "J" ? [seat] : []));
}

/**
 * The spots of each seat to act (rows, CO first at 4-max), in columns by how
 * many seats are all in before it (open, vs 1, vs 2, vs 3), each column in
 * seat order of the jammers: 4-max BB's row is
 * `[[], [vs CO, vs BTN, vs SB], [vs CO + BTN, vs CO + SB, vs BTN + SB], [vs CO + BTN + SB]]`.
 */
export function spotRows(players: number): string[][][] {
  const ids = aofNodeIds(players);
  return Array.from({ length: players }, (_, seat) => {
    const columns: string[][] = Array.from({ length: players }, () => []);
    for (const id of ids) if (id.length === seat) columns[jammersOf(id).length].push(id);
    for (const column of columns) column.sort(byJammers);
    return columns;
  });
}

function byJammers(x: string, y: string): number {
  const a = jammersOf(x);
  const b = jammersOf(y);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const d = (a[i] ?? -1) - (b[i] ?? -1);
    if (d !== 0) return d;
  }
  return 0;
}

/** Every spot in reading order: the matrix row by row. */
export function spotOrder(players: number): string[] {
  return spotRows(players).flatMap((row) => row.flat());
}

/** A seat's spots, left to right. */
export const rowSpots = (players: number, seat: number): string[] => spotRows(players)[seat]?.flat() ?? [];

/**
 * The spot of `seat` nearest to `id` in the matrix: the same column (as many
 * all in) and the same place in it where it has one, else the nearest column.
 */
export function spotInRow(id: string, seat: number, players: number): string {
  const rows = spotRows(players);
  const column = jammersOf(id).length;
  const at = Math.max(0, rows[id.length]?.[column]?.indexOf(id) ?? 0);
  const row = rows[seat] ?? [];
  for (let d = 0; d < players; d += 1) {
    for (const c of [column - d, column + d]) {
      const ids = row[c];
      if (ids && ids.length > 0) return ids[Math.min(at, ids.length - 1)];
    }
  }
  return "";
}

/**
 * The line keys: the seat to act folds (F) or goes all in (A), and back one
 * seat (⌫). Null where there is no such spot: after the BB, or a fold that
 * would give the BB a walk.
 */
export function lineStep(id: string, action: "fold" | "allIn" | "back", players: number): string | null {
  if (action === "back") return id.length > 0 ? id.slice(0, -1) : null;
  if (id.length >= players - 1) return null;
  const next = id + (action === "fold" ? "F" : "J");
  return aofNodeIds(players).includes(next) ? next : null;
}
