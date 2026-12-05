/**
 * What the AoF page draws, computed from the documents (`lib/db/aof.ts`):
 * the spots' names and shares, each grid cell's value and colour for the
 * chosen view, alone or as one table set minus another.
 */

import { CLASS_COUNT, combosOf } from "@rail/ui/charts/model";
import { aofNodeIds, type AofHand, type AofNode } from "../../../lib/db/aof";
import { rounded } from "./format";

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

/**
 * The spots grouped by the player to act, in seat order: 4-max CO, then
 * BTN's two, SB's four, BB's seven; 3-max BTN, SB's two, BB's three.
 */
export function spotGroups(positions: readonly string[]): string[][] {
  const ids = aofNodeIds(positions.length);
  return positions.map((_, seat) => ids.filter((id) => id.length === seat)).filter((group) => group.length > 0);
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

export interface CellValue {
  /** This table set's value, and the other's in a comparison. */
  a: number | null;
  b: number | null;
  /** What the cell shows: `a`, or `a - b` in a comparison (null when either is missing). */
  shown: number | null;
}

/** Every cell's value for a view: one node, or one node minus another. */
export function cellValues(view: AofView, a: AofNode, b: AofNode | null): CellValue[] {
  return Array.from({ length: CLASS_COUNT }, (_, cls) => {
    const handA = a.hands[cls];
    const handB = b?.hands[cls] ?? null;
    const va = handA ? measure(view, handA) : null;
    const vb = handB ? measure(view, handB) : null;
    const shown = b ? (va !== null && vb !== null ? va - vb : null) : va;
    return { a: va, b: vb, shown };
  });
}

/** The largest size on the grid, never below `floor` (so tiny differences stay faint). */
export function scaleOf(values: readonly CellValue[], floor: number): number {
  let max = floor;
  for (const value of values) if (value.shown !== null) max = Math.max(max, Math.abs(value.shown));
  return max;
}
