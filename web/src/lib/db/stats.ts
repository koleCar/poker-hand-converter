/**
 * The database side of the statistics engine.
 *
 * `lib/stats/**` derives the numbers and may import nothing but `lib/phf` and
 * `lib/cards` — that import rule is what lets `tests/test/` run it over the
 * whole corpus and what will let a server-side backfill run the identical
 * function later. So everything that knows about Supabase lives here instead:
 * the wire shape, the writer, and the two reports.
 *
 * The split of labour, restated because it is easy to erode:
 *
 *   * **Semantics** are in `lib/stats`. What a 3-bet opportunity is, whether a
 *     walk counts, which street a cbet chain survives to.
 *   * **Arithmetic** is in SQL. `sum()`, `group by`, `ntile()`, and nothing
 *     else — see `supabase/migrations/20261005090000_hand_stats.sql`.
 *   * **Presentation** is `rates()`, from `lib/stats`, called on the sums this
 *     module fetches. Not a re-implementation: the dashboard divides with the
 *     same function the corpus suite asserts against, so a rate on the screen
 *     and a rate in a test cannot disagree.
 */

import type { GameKind } from "@rail/ui/hands/gameKind";
import {
  STATS_VERSION,
  emptyCounters,
  COUNTER_KEYS,
  type SeatCounters,
} from "../stats";
import { currentUserId, rpc } from "./client";
export {
  handDerivation,
  handStatsRows,
  setVillainRowsEnabled,
  villainRowsEnabled,
  type DeriveOptions,
  type HandStatsInsert,
} from "./statsRows";

/* --------------------------------------------------------------- reading - */

/**
 * Every report reads one `stats_version`, and the server's default for a
 * caller that does not say is the first one (`stats/1`). So the client always
 * says: without this, bumping `STATS_VERSION` would rebuild every library and
 * then keep reading the rows it had just made obsolete.
 */
function withVersion<T extends { statsVersion?: string }>(filters: T): T {
  return { statsVersion: STATS_VERSION, ...filters };
}

/**
 * The filters both reports accept.
 *
 * Every key is optional and every one is bound as a placeholder server-side —
 * nothing here is interpolated into SQL. The three `include*` keys are the
 * default exclusions, spelled out so a caller can see what is being left out
 * rather than discovering it in a discrepancy.
 */
export interface StatsFilters {
  statsVersion?: string;
  from?: string;
  to?: string;
  site?: string;
  variant?: string;
  limitType?: string;
  gameFormat?: string;
  /** One kind of game: cash, or every tournament format (`stats_opponents` reads it). */
  gameKind?: GameKind;
  currency?: string;
  bigBlind?: number;
  positions?: string[];
  handClasses?: string[];
  tournamentId?: string;
  /** A specific fast-fold brand, e.g. "Zoom". */
  fastFold?: string;
  /** `true` for fast-fold tables only, `false` for regular tables only. */
  fastFoldOnly?: boolean;
  minPlayers?: number;
  maxPlayers?: number;
  /** Bomb pots are out of everything by default; every preflop opp in one is 0. */
  includeBombPots?: boolean;
  /** Straddled hands are in by default; their positions just mean something else. */
  includeStraddled?: boolean;
  /** EV-cashout hands are out of the **money** series by default. */
  includeCashouts?: boolean;
}

type Row = Record<string, unknown>;

const num = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value)
    ? value
    : typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))
      ? Number(value)
      : 0;
const str = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/**
 * Fills a full counter set from whatever the server sent.
 *
 * Starting from `emptyCounters()` rather than casting the payload is what makes
 * a counter that the database does not have yet read as 0 instead of
 * `undefined` — which would turn every rate that touched it into `NaN` and
 * render as "NaN%" on a dashboard. Version skew between a deployed client and a
 * not-yet-migrated database is the normal case during a rollout, not an edge.
 */
function toCounters(payload: unknown): SeatCounters {
  const row = (payload ?? {}) as Row;
  const counters = emptyCounters();
  for (const key of COUNTER_KEYS) {
    counters[key] = num(row[key]);
  }
  return counters;
}

/* ---------------------------------------------------------------- stakes - */

/** One (format, currency, blinds) combination and how many hero hands it has. */
export interface StakeVolume {
  gameFormat: string;
  currency: string;
  currencyMinorUnits: number;
  smallBlind: number | null;
  bigBlind: number | null;
  hands: number;
}

/* ------------------------------------------------------------ opponents - */

export interface OpponentRow {
  site: string;
  player: string;
  /** Their counters, in the HUD's own shape so `rates()` divides them. */
  counters: SeatCounters;
  lastSeen: string | null;
  /** The caller's own result in the hands this opponent was dealt into; null when the scope mixes chips and cash. */
  heroNetBb: number | null;
  heroMoneyHands: number;
}

export interface StatsOpponents {
  rows: OpponentRow[];
  mixedUnitKind: boolean;
  /** Villain rows left out because the room's names do not survive a session. */
  opaqueRows: number;
  villainRows: number;
}

export interface OpponentFilters extends StatsFilters {
  /** Hide opponents seen in fewer hands than this. */
  minHands?: number;
}

/**
 * Opponents from rooms with persistent names, biggest sample first, with the
 * caller's own result against each. Prefix search on the name.
 */
export async function fetchStatsOpponents(
  filters: OpponentFilters,
  search = "",
  limit = 50,
): Promise<StatsOpponents> {
  const empty: StatsOpponents = { rows: [], mixedUnitKind: false, opaqueRows: 0, villainRows: 0 };
  if (!(await currentUserId())) {
    return empty;
  }
  const payload = await rpc<Row | null>("stats_opponents", {
    p_filters: withVersion(filters),
    p_search: search || null,
    p_limit: limit,
  });
  if (!payload) {
    return empty;
  }
  const rows = Array.isArray(payload.rows) ? (payload.rows as Row[]) : [];
  return {
    rows: rows.map((row) => {
      const counters = toCounters(row);
      // The report sums postflop actions across streets; `rates()` adds the
      // three streets back up, so the flop slot carries the total.
      counters.bet_flop = num(row.bets);
      counters.raise_flop = num(row.raises);
      counters.call_flop = num(row.calls);
      counters.fold_flop = num(row.folds);
      const hasMoney = "hero_net_bb_milli" in row;
      return {
        site: str(row.site) ?? "",
        player: str(row.player) ?? "",
        counters,
        lastSeen: str(row.last_seen),
        heroNetBb: hasMoney ? num(row.hero_net_bb_milli) / 1000 : null,
        heroMoneyHands: num(row.hero_money_hands),
      };
    }),
    mixedUnitKind: payload.mixedUnitKind === true,
    opaqueRows: num(payload.opaqueRows),
    villainRows: num(payload.villainRows),
  };
}

/** Turning opponent statistics off: removes the caller's villain rows, in slices. */
export async function pruneVillainStats(): Promise<number> {
  let total = 0;
  for (let i = 0; i < 500; i += 1) {
    const payload = await rpc<{ deleted?: number; more?: boolean }>("prune_villain_stats", {});
    total += payload?.deleted ?? 0;
    if (!payload?.more) {
      break;
    }
  }
  return total;
}

/* ---------------------------------------------------------------- notes - */

export interface PlayerNote {
  site: string;
  player: string;
  note: string;
  tags: string[];
  updatedAt?: string;
}

/** Writes, or with an empty note and no tags clears, the caller's note on a player. */
export function setPlayerNote(site: string, player: string, note: string, tags: string[]) {
  return rpc<PlayerNote | null>("set_player_note", { p_site: site, p_player: player, p_note: note, p_tags: tags });
}
