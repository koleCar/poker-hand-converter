/**
 * What the AoF view draws, computed from the documents (`document.ts`):
 * which table sets it shows, the spots' names and shares, and each grid
 * cell's value and colour for the chosen view.
 */

import { CLASS_COUNT, combosOf } from "../charts/model";
import {
  aofNodeIds,
  type AofHand,
  type AofNode,
  type AofRow,
  type AofStake,
  type AofSummary,
  type AofTableSet,
  type PerSeat,
} from "./document";
import { rounded } from "./format";

const sameStake = (x: AofStake | null, y: AofStake | null) =>
  x === y || (x !== null && y !== null && x.sb === y.sb && x.bb === y.bb && x.currency === y.currency);

/** Our equilibrium's table sets: solved, of a size, not a jackpot grid's point. Newest first, as `rows`. */
const solvedSets = (rows: readonly AofRow[]) =>
  rows.filter((row) => row.kind === "table" && row.source === "solve" && row.players !== null && row.grid === null);

/** A stake as kept in this browser: "0.5/1/USD". */
export const stakeKey = (stake: AofStake) => `${stake.sb}/${stake.bb}/${stake.currency ?? ""}`;

/** The stakes our equilibrium is solved at, the lowest first. */
export function aofStakes(rows: readonly AofRow[]): AofStake[] {
  const out = new Map<string, AofStake>();
  for (const row of solvedSets(rows)) {
    if (row.stake && !out.has(stakeKey(row.stake))) out.set(stakeKey(row.stake), row.stake);
  }
  return [...out.values()].sort((x, y) => x.bb - y.bb || x.sb - y.sb);
}

/**
 * The table sets the page shows: our equilibrium (`source` "solve") at
 * `stake`, or where it is null or not solved, at the level we play: the
 * stake of the newest one. One per table size, the newest of that size, the
 * largest size first. `rows` come newest first. The points of a jackpot grid
 * (`grid`) are never offered: they only stand in for their base set once a
 * jackpot is entered (`jackpotGrid`).
 */
export function optimalSets(rows: readonly AofRow[], stake: AofStake | null = null): AofRow[] {
  const solved = solvedSets(rows);
  const level = (stake && solved.some((row) => sameStake(row.stake, stake)) ? stake : null) ?? solved[0]?.stake ?? null;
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

/* ------------------------------------------------------------ jackpot grid */

/**
 * A jackpot pool as typed: "650000", "650,000", "650.000", "$650k", "1.2M".
 * Null for anything else, or for nothing at all (a blank field clears it).
 */
export function parseJackpot(input: string): number | null {
  let text = input.trim().toLowerCase().replace(/[\s$€£_]/g, "");
  if (text === "") return null;
  let scale = 1;
  if (text.endsWith("k")) {
    scale = 1e3;
    text = text.slice(0, -1);
  } else if (text.endsWith("m")) {
    scale = 1e6;
    text = text.slice(0, -1);
  }
  // Thousands grouped by commas or dots ("650,000", "1.200.000"); else a decimal point or comma.
  if (/^\d{1,3}([.,]\d{3})+$/.test(text) && scale === 1) text = text.replace(/[.,]/g, "");
  else text = text.replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text) * scale;
  return Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

/** A solved point of a base set's jackpot grid. */
export interface AofGridEntry {
  id: string;
  poolUsd: number;
}

/** The jackpot grid of `base`: its points, smallest pool first (one per pool, the newest). */
export function jackpotGrid(rows: readonly AofRow[], base: string | null): AofGridEntry[] {
  const byPool = new Map<number, AofGridEntry>();
  for (const row of rows) {
    if (row.kind !== "table" || row.grid === null || row.grid.base !== base || byPool.has(row.grid.poolUsd)) continue;
    byPool.set(row.grid.poolUsd, { id: row.id, poolUsd: row.grid.poolUsd });
  }
  return [...byPool.values()].sort((x, y) => x.poolUsd - y.poolUsd);
}

/**
 * The two grid points around `pool` and how far between them it lies
 * (`weight` 0 at `low`, 1 at `high`). A pool outside the grid takes its
 * nearest end (`clamped`). Null for an empty grid.
 */
export function bracket(
  grid: readonly AofGridEntry[],
  pool: number,
): { low: AofGridEntry; high: AofGridEntry; weight: number; clamped: boolean } | null {
  const first = grid[0];
  const last = grid[grid.length - 1];
  if (!first || !last) return null;
  if (pool <= first.poolUsd) return { low: first, high: first, weight: 0, clamped: pool < first.poolUsd };
  if (pool >= last.poolUsd) return { low: last, high: last, weight: 0, clamped: pool > last.poolUsd };
  for (let i = 1; i < grid.length; i += 1) {
    const high = grid[i];
    const low = grid[i - 1];
    if (pool <= high.poolUsd) return { low, high, weight: (pool - low.poolUsd) / (high.poolUsd - low.poolUsd), clamped: false };
  }
  return { low: last, high: last, weight: 0, clamped: false };
}

const lerp = (x: number, y: number, w: number) => x + (y - x) * w;
const lerpOrNull = (x: number | null, y: number | null, w: number) => (x === null || y === null ? null : lerp(x, y, w));

function lerpSeats(x: PerSeat | null, y: PerSeat | null, w: number): PerSeat | null {
  if (!x || !y) return null;
  const out: Record<string, number> = {};
  for (const [seat, value] of Object.entries(x)) {
    const other = y[seat];
    if (other === undefined) return null;
    out[seat] = lerp(value, other, w);
  }
  return out;
}

function lerpSummary(x: AofSummary | null, y: AofSummary | null, w: number): AofSummary | null {
  if (!x || !y) return null;
  const evBb = lerpSeats(x.evBb, y.evBb, w);
  return evBb
    ? {
        evBb,
        rakeBb: lerpOrNull(x.rakeBb, y.rakeBb, w),
        bonusBb: lerpSeats(x.bonusBb, y.bonusBb, w),
        rakebackBb: lerpSeats(x.rakebackBb, y.rakebackBb, w),
      }
    : null;
}

/**
 * `low` and `high` blended at `weight` (0: `low`): every frequency, EV,
 * bonus, reach and summary figure moved that far from `low` towards `high`.
 * The jackpot pays in proportion to its pool, so between two solved pools
 * the EVs move almost linearly and the frequencies change only at the few
 * hands on the edge, which show as a mix. A spot or hand only one of them
 * has keeps `low`'s.
 */
export function blendSets(low: AofTableSet, high: AofTableSet, weight: number, label: string): AofTableSet {
  const w = Math.min(1, Math.max(0, weight));
  if (low === high || w === 0) return { ...low, label };
  const nodes = new Map<string, AofNode>();
  for (const [id, a] of low.nodes) {
    const b = high.nodes.get(id);
    if (!b) {
      nodes.set(id, a);
      continue;
    }
    nodes.set(id, {
      ...a,
      reach: lerpOrNull(a.reach, b.reach, w),
      hands: a.hands.map((x, cls) => {
        const y = b.hands[cls];
        if (!x || !y) return x;
        return {
          freq: Math.min(1, Math.max(0, lerp(x.freq, y.freq, w))),
          evJ: lerp(x.evJ, y.evJ, w),
          evF: lerp(x.evF, y.evF, w),
          bonusJ: lerpOrNull(x.bonusJ, y.bonusJ, w),
        };
      }),
    });
  }
  return { ...low, label, summary: lerpSummary(low.summary, high.summary, w), nodes };
}

/* ------------------------------------------------------- rakeback tiers */

/** GG's Ocean Rewards tiers, Fish to Shark. */
export type AofTierId = "fish" | "shrimp" | "crab" | "turtle" | "octopus" | "dolphin" | "whale" | "shark";

/**
 * Each tier's effective rakeback: the GEMs it pays per $1 of rake, at 900
 * GEMs per $1 in the Gem Store's $100 package (Fish 150 → 16.7%, Shark 500
 * → 55.6%).
 */
export const AOF_TIERS: ReadonlyArray<{ id: AofTierId; pct: number }> = [
  { id: "fish", pct: 150 / 900 },
  { id: "shrimp", pct: 200 / 900 },
  { id: "crab", pct: 250 / 900 },
  { id: "turtle", pct: 300 / 900 },
  { id: "octopus", pct: 350 / 900 },
  { id: "dolphin", pct: 400 / 900 },
  { id: "whale", pct: 450 / 900 },
  { id: "shark", pct: 500 / 900 },
];

/** The tier shown until the reader picks one (the stored sets were solved at Crab, `rakebackPct` 0.275). */
export const AOF_DEFAULT_TIER: AofTierId = "crab";

/** A tier id as stored, or null when it is not one. */
export function aofTier(id: string | null): AofTierId | null {
  return AOF_TIERS.find((tier) => tier.id === id)?.id ?? null;
}

/**
 * `set` with the rakeback at `pct` (0..1) instead of what it was solved
 * with. GG's AoF takes no pot rake: every player pays fixed fees per hand
 * dealt, and rakeback is paid on their rake part (`fees.rakeBb`) only, the
 * same on every action. So it never changes a range or a node's EVs (they
 * leave the fixed fees and rakeback out, docs/AOF-DATA.md); only the
 * summary: each seat's rakeback becomes `pct × fees.rakeBb` and its win rate
 * moves by the difference (the average follows). The nodes are `set`'s own.
 * A set without fees on the rake, or without a summary, is returned as it is.
 */
export function withRakeback(set: AofTableSet, pct: number): AofTableSet {
  const rakeBb = set.fees?.rakeBb ?? 0;
  if (!set.summary || !(rakeBb > 0)) return set;
  const stored = set.summary.rakebackBb;
  const solved = (set.rakebackPct ?? 0) * rakeBb;
  const rakeback = pct * rakeBb;
  const evBb: Record<string, number> = {};
  const rakebackBb: Record<string, number> = {};
  for (const seat of set.positions) {
    evBb[seat] = (set.summary.evBb[seat] ?? 0) + rakeback - (stored?.[seat] ?? solved);
    rakebackBb[seat] = rakeback;
  }
  return {
    ...set,
    rakeback: pct > 0,
    rakebackPct: pct,
    summary: { ...set.summary, evBb, rakebackBb },
  };
}
