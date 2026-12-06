/**
 * (AoF tracker AT7) What the AoF screen derives from the commands' answers:
 * the stakes it offers, a pool spot as the matrix and the panel read it, the
 * adjustment one view shows (against the pool, or one type in one seat),
 * the changes as tokens, the graph's buckets, the job's time left. Pure, so
 * the tests run it (`tests/test/appAof.test.ts`).
 */
import type { WinrateGraphBucket, WinrateGraphData } from "@rail/ui/stats/WinrateGraph";

import type {
  AofAdjust,
  AofAdjustProgress,
  AofFlip,
  AofPoolSpot,
  AofSeries,
  AofShown,
  AofSpotChange,
  AofStatus,
  AofTypeAdjust,
} from "../../lib/ipc";
import { orderedSpots, seatsOf, type TableSize } from "./spots";

/** Fewer chances than this: no interval, no mark, the chip dashed (design AT-States, "Sample too small"). */
export const FEW = 10;

export type FishType = AofTypeAdjust["id"];

export const FISH_TYPES: readonly FishType[] = ["station", "loose", "jammer", "nit"];

/** Whom the Adjust view adjusts to. */
export type Against = "pool" | FishType;

export type Lens = "pool" | "adjust" | "me";

export const LENSES: readonly Lens[] = ["pool", "adjust", "me"];

// ------------------------------------------------------------ the stakes --

/** A stake the screen offers: its hands per table size and whether it has a table there. */
export interface StakeChoice {
  key: string;
  label: string;
  hands: number;
  bySize: Record<TableSize, number>;
  tables: Record<TableSize, boolean>;
}

/** Every stake with AoF hands, the highest first (as `aof_status` lists them). */
export function stakeChoices(status: AofStatus): StakeChoice[] {
  const out: StakeChoice[] = [];
  for (const row of status.stakes) {
    let choice = out.find((c) => c.key === row.stake);
    if (!choice) {
      choice = {
        key: row.stake,
        label: row.stakeLabel ?? row.stake,
        hands: 0,
        bySize: { 3: 0, 4: 0 },
        tables: { 3: false, 4: false },
      };
      out.push(choice);
    }
    choice.hands += row.hands;
    if (row.players === 3 || row.players === 4) choice.bySize[row.players] += row.hands;
  }
  for (const set of status.tableSets) {
    if (set.kind !== "table" || set.stake === null) continue;
    const choice = out.find((c) => c.key === set.stake);
    if (choice && (set.players === 3 || set.players === 4)) choice.tables[set.players] = true;
  }
  return out;
}

/** The stake to show: the one remembered if it is still there, else the most played with a table. */
export function chooseStake(choices: readonly StakeChoice[], remembered: string | null): StakeChoice | null {
  const kept = choices.find((c) => c.key === remembered);
  if (kept) return kept;
  const withTable = choices.filter((c) => c.tables[4] || c.tables[3]);
  const pool = withTable.length > 0 ? withTable : choices;
  return pool.reduce<StakeChoice | null>((best, c) => (best === null || c.hands > best.hands ? c : best), null);
}

/** The table size to show: the one remembered where the stake has hands, else 4-max unless only 3-handed has. */
export function chooseSize(choice: StakeChoice | null, remembered: TableSize | null): TableSize {
  if (choice === null) return remembered ?? 4;
  if (remembered !== null && choice.bySize[remembered] > 0) return remembered;
  return choice.bySize[4] === 0 && choice.bySize[3] > 0 ? 3 : 4;
}

// -------------------------------------------------------------- the pool --

/** A pool spot as the matrix and the panel read it. */
export interface PoolSpotView {
  id: string;
  n: number;
  k: number;
  share: number | null;
  ours: number | null;
  gap: number | null;
  low: number | null;
  high: number | null;
  /** Under {@link FEW} chances: no interval and no mark. */
  few: boolean;
  /** The interval misses our share (and the sample is not too small). */
  mark: boolean;
  shown: AofShown[];
  range: number[] | null;
  table: number[] | null;
}

export function poolSpotView(spot: AofPoolSpot): PoolSpotView {
  const few = spot.n < FEW;
  return {
    id: spot.id,
    n: spot.n,
    k: spot.k,
    share: spot.share,
    ours: spot.ours,
    gap: spot.gap,
    low: few ? null : spot.low,
    high: few ? null : spot.high,
    few,
    mark: spot.differs && !few,
    shown: spot.shown,
    range: spot.range,
    table: spot.table,
  };
}

/** The spots that differ, most different first; then the rest by their gap; too few last. */
export function poolOrder(spots: readonly PoolSpotView[]): PoolSpotView[] {
  const weight = (s: PoolSpotView) =>
    s.share === null || s.n === 0 ? -1 : s.mark ? 10 + Math.abs(s.gap ?? 0) : s.few ? 0 : Math.abs(s.gap ?? 0);
  return [...spots].sort((a, b) => weight(b) - weight(a));
}

// ----------------------------------------------------------- the adjust --

/** What the best response gains, and against whom. */
export interface AdjustHead {
  kind: "pool" | "fish";
  /** Without the fish (one type only). */
  noFish: number | null;
  table: number;
  best: number;
  gain: number;
}

/** The fish's seat: what the changes for the other seats gain while he sits there. */
export interface FishSeatView {
  seat: string;
  gain: number;
  heroes: { seat: string; gain: number }[];
}

/** The adjustment one view shows. */
export interface AdjustSource {
  head: AdjustHead;
  /** Each spot's changes (the hero's spots). */
  spots: Map<string, AofSpotChange>;
  /** The spots the fish plays himself. */
  fishSpots: ReadonlySet<string>;
  seat: FishSeatView | null;
}

/**
 * Against the pool: the pool's best response. Against one type: the rotation
 * (the type at the table, every seat in turn: the only real win rate), and
 * the changes for the seats around the fish where he sits (`fishSeat`).
 */
export function adjustSource(result: AofAdjust, against: Against, fishSeat: string, size: TableSize): AdjustSource | null {
  if (against === "pool") {
    return {
      head: {
        kind: "pool",
        noFish: null,
        table: result.pool.tableBb100,
        best: result.pool.bestBb100,
        gain: result.pool.gainBb100,
      },
      spots: new Map(result.pool.spots.map((s) => [s.id, s])),
      fishSpots: new Set(),
      seat: null,
    };
  }
  const type = result.types.find((t) => t.id === against);
  if (!type) return null;
  const head: AdjustHead = {
    kind: "fish",
    noFish: type.noFishBb100,
    table: type.tableBb100,
    best: type.bestBb100,
    gain: type.gainBb100,
  };
  const seats = seatsOf(size);
  const fs = type.fishSeats.find((s) => s.seat === fishSeat);
  const spots = new Map<string, AofSpotChange>();
  for (const hero of fs?.heroes ?? []) for (const s of hero.spots) spots.set(s.id, s);
  const fishSpots = new Set(orderedSpots(size).filter((id) => seats[id.length] === fishSeat));
  return {
    head,
    spots,
    fishSpots,
    seat: fs ? { seat: fs.seat, gain: fs.gainBb100, heroes: fs.heroes.map((h) => ({ seat: h.seat, gain: h.gainBb100 })) } : null,
  };
}

/** One change: a class played all in more (`up`) or less often by the best response. */
export interface Token {
  cls: string;
  up: boolean;
  /** Our table's all-in frequency, and the best response's (0..1). */
  table: number;
  best: number;
  gain: number;
}

/** A spot's changes, the most valuable first. */
export function tokensOf(change: AofSpotChange | undefined): Token[] {
  if (!change) return [];
  const of = (f: AofFlip, up: boolean): Token => ({ cls: f.class, up, table: f.table, best: f.best, gain: f.gainBb100 });
  return [...change.added.map((f) => of(f, true)), ...change.dropped.map((f) => of(f, false))].sort(
    (a, b) => b.gain - a.gain,
  );
}

/** A gain worth printing at three decimals. */
export const GAIN_EPSILON = 0.0005;

/** The spots' changes, the largest gain first. */
export function adjustRows(source: AdjustSource, size: TableSize): AofSpotChange[] {
  return orderedSpots(size)
    .map((id) => source.spots.get(id))
    .filter((s): s is AofSpotChange => s !== undefined)
    .sort((a, b) => b.gainBb100 - a.gainBb100);
}

/** A fish seat where the spot is not his: the next seat round the table. */
export function seatAfter(seat: string, size: TableSize): string {
  const seats = seatsOf(size);
  return seats[(seats.indexOf(seat) + 1) % seats.length] as string;
}

/** Seconds left of a job, from its pace since `since`; `null` until there is a pace. */
export function secondsLeft(
  progress: AofAdjustProgress,
  since: { at: number; done: number } | null,
  now: number,
): number | null {
  if (since === null || progress.queued || progress.total <= 0) return null;
  const done = progress.done - since.done;
  const elapsed = (now - since.at) / 1000;
  if (done <= 0 || elapsed <= 0) return null;
  return Math.max(0, ((progress.total - progress.done) * elapsed) / done);
}

// ------------------------------------------------------------- the graph --

/** At most this many points on the graph: one per hand up to it, buckets past it. */
export const GRAPH_POINTS = 1000;

/** A printed wall-clock time (ms) as an ISO time the graph's tooltip reads back as that wall clock. */
function localIso(ms: number | null): string | null {
  if (ms === null) return null;
  const d = new Date(ms);
  const local = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes());
  return local.toISOString();
}

/**
 * The shared graph's data (`@rail/ui/stats/WinrateGraph`, the standard
 * colours: winnings green, all-in EV yellow, showdown blue, non-showdown
 * red) from `aof_me`'s running sums in cents, in big blinds.
 */
export function graphOf(series: AofSeries, bigBlind: number, evaluated: number): WinrateGraphData {
  const n = series.winnings.length;
  const step = Math.max(1, Math.ceil(n / GRAPH_POINTS));
  const milli = (cents: number | undefined) => (bigBlind > 0 ? Math.round(((cents ?? 0) * 1000) / bigBlind) : 0);
  const buckets: WinrateGraphBucket[] = [];
  for (let end = Math.min(step, n) - 1, start = 0; start < n; start = end + 1, end = Math.min(end + step, n - 1)) {
    buckets.push({
      bucket: buckets.length + 1,
      hands: end - start + 1,
      firstPlayedAt: localIso(series.playedAt[start] ?? null),
      lastPlayedAt: localIso(series.playedAt[end] ?? null),
      cumHands: end + 1,
      cumNetBbMilli: milli(series.winnings[end]),
      cumSdBbMilli: milli(series.showdown[end]),
      cumNsdBbMilli: milli(series.nonShowdown[end]),
      cumEvBbMilli: milli(series.allInEv[end]),
      cumNet: series.winnings[end] ?? null,
      cumSdNet: series.showdown[end] ?? null,
      cumNsdNet: series.nonShowdown[end] ?? null,
      cumEvNet: series.allInEv[end] ?? null,
    });
  }
  return { hands: n, buckets, allInEv: { allInHands: evaluated }, mixedUnitKind: false, mixedCurrency: false };
}
