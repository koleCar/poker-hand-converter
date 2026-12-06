/**
 * All-in or Fold for the admin page (`/admin/aof`): GGPoker's AoF Hold'em
 * (4-max, 8bb, also played 3-handed), as table sets (every spot's strategy
 * and EVs, one table size each) and rewards summaries, docs/AOF-DATA.md
 * (`rail-aof/1`).
 *
 * Read straight from `aof_tables` (`20271205090000_aof_tables.sql`) under its
 * RLS: an admin gets every row, anyone else none, and the page shows "Admins
 * only" then. The documents were checked when they were loaded
 * (`tests/scripts/aof/to-sql.mjs`); here they are read leniently, so a field
 * that is missing shows as nothing rather than breaking the page.
 */

import { CLASS_COUNT, CLASS_NAMES } from "@rail/ui/charts/model";
import { requireDb } from "./client";

/** Preflop order per table size (`game.players`): 4-max from CO, 3-max from BTN. */
export const AOF_POSITIONS: Readonly<Record<number, readonly string[]>> = {
  4: ["CO", "BTN", "SB", "BB"],
  3: ["BTN", "SB", "BB"],
};

/**
 * The decision nodes of a table of `players`, in the contract's order: the
 * actions before the actor, one letter per player from the first to act
 * (`J` all in, `F` fold), shortest first and `F` before `J`. Everyone
 * folding to the big blind is a walk, no decision: 14 nodes 4-max, 6 3-max.
 */
export function aofNodeIds(players: number): string[] {
  const ids = [""];
  for (let length = 1; length < players; length += 1) {
    for (let bits = 0; bits < 2 ** length; bits += 1) {
      const id = Array.from({ length }, (_, i) => ((bits >> (length - 1 - i)) & 1 ? "J" : "F")).join("");
      if (length < players - 1 || id.includes("J")) ids.push(id);
    }
  }
  return ids;
}

export type AofKind = "table" | "rewards";

/** A row of `aof_tables` without its document. */
export interface AofRow {
  id: string;
  kind: AofKind;
  label: string;
  /** A table set's size (`game.players`); null for rewards. */
  players: number | null;
  /** Where a table set comes from (`source`: "solve" is our equilibrium); null for rewards. */
  source: string | null;
  /** A table set's stake (`game.stake`); null when the document has none. */
  stake: AofStake | null;
  /**
   * Where a table set is one point of a jackpot grid (`jackpotGrid`): the set
   * it re-solves (`base`) at another AoF Jackpot pool (`poolUsd`, in the
   * stake's currency). Null for every other row.
   */
  grid: AofGridPoint | null;
  updatedAt: string;
}

/** A table set of a jackpot grid: `base` solved again with the AoF Jackpot pool at `poolUsd`. */
export interface AofGridPoint {
  base: string;
  poolUsd: number;
}

/** A stake's blinds in its currency, e.g. $0.50/$1. */
export interface AofStake {
  sb: number;
  bb: number;
  currency: string | null;
}

/** One hand class at a node: how often it goes all in, and what each action is worth (bb, whole hand). */
export interface AofHand {
  freq: number;
  evJ: number;
  evF: number;
  /** The part of `evJ` that comes from the bonuses, when the document has it. */
  bonusJ: number | null;
}

export interface AofNode {
  id: string;
  actor: string;
  /** P(a hand reaches this node), over all deals. */
  reach: number | null;
  /** Per class in grid order (`CLASS_NAMES`); null where the document has none. */
  hands: ReadonlyArray<AofHand | null>;
}

/** Per seat, by position name. */
export type PerSeat = Readonly<Record<string, number>>;

export interface AofSummary {
  /** Per hand, net, everything included. */
  evBb: PerSeat;
  /** Whole table, per hand. */
  rakeBb: number | null;
  bonusBb: PerSeat | null;
  rakebackBb: PerSeat | null;
}

/** Fixed fees per player per hand dealt (bb), GG's cost in AoF; not in the nodes' EVs, in `summary.evBb`. */
export interface AofFees {
  rakeBb: number;
  jackpotBb: number;
  fortuneBb: number;
}

export interface AofTableSet {
  id: string;
  label: string;
  /** The seats in preflop order; their number is the table's size. */
  positions: readonly string[];
  /** Whether the game takes pot rake, pays rakeback or models bonuses. */
  rake: boolean;
  fees: AofFees | null;
  rakeback: boolean;
  bonuses: ReadonlyArray<{ id: string; label: string }>;
  summary: AofSummary | null;
  nodes: ReadonlyMap<string, AofNode>;
}

export interface AofStats {
  mean: number;
  p10: number;
  p50: number;
  p90: number;
}

/** A total over many hands with the chance it is ahead. */
export type AofNetStats = AofStats & { pPositive: number | null };

/** One Ocean Rewards tier over a horizon: its rakeback, and the totals with it. */
export interface AofTierHorizon {
  rakeback: AofStats | null;
  total: AofStats | null;
  net: AofNetStats | null;
}

export interface AofHorizon {
  hands: number;
  /** Per item id: its total over that many hands (bb) and the chance of at least one hit (null: paid every hand). */
  items: ReadonlyMap<string, AofStats & { pAny: number | null }>;
  /** The rewards (fees included), without rakeback where the document has tiers. */
  total: AofStats | null;
  /** The poker result after rake, without rewards. */
  game: AofStats | null;
  /** Game plus rewards, and the chance it is ahead. */
  net: AofNetStats | null;
  /** Per tier id, with the tier's rakeback (the middle of its range). */
  tiers: ReadonlyMap<string, AofTierHorizon>;
}

/** GG's Ocean Rewards tier (Fish to Shark): rakeback is the only part that depends on it. */
export interface AofTier {
  id: string;
  label: string;
  /** Hands a year at this stake that reach the tier (0 for the first). */
  handsToReach: number | null;
  /** Per hand (bb), low and high: the rakeback, and the game plus rewards plus rakeback. */
  rakebackBb: readonly [number, number] | null;
  netBb: readonly [number, number] | null;
}

export interface AofRewardItem {
  id: string;
  label: string;
  evBb: number;
  /** Low and high, where the estimate is a range. */
  evRangeBb: readonly [number, number] | null;
  /** False where the document does not know the item's value yet. */
  known: boolean;
  hitProb: number | null;
  avgPayoutBb: number | null;
}

export interface AofRewards {
  id: string;
  label: string;
  /** The table set whose strategy was played. */
  table: string | null;
  /** Per hand: the poker result after rake, without rewards. */
  game: { evBb: number; sdBb: number | null } | null;
  items: readonly AofRewardItem[];
  totalBb: number | null;
  /** Empty when the document has no tiers. */
  tiers: readonly AofTier[];
  horizons: readonly AofHorizon[];
}

/** Every row, newest first, without the documents (a table set's size only). An empty list for anyone but an admin. */
export async function aofRows(): Promise<AofRow[]> {
  const { data, error } = await requireDb()
    .from("aof_tables")
    .select(
      "id, kind, label, updated_at, players:data->game->players, source:data->>source, stake:data->game->stake, grid:data->jackpotGrid",
    )
    .order("updated_at", { ascending: false })
    .order("id");
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data ?? [])
    .filter((row) => row.kind === "table" || row.kind === "rewards")
    .map((row) => ({
      id: row.id,
      kind: row.kind as AofKind,
      label: row.label,
      players: row.kind === "table" ? num(row.players) : null,
      source: row.kind === "table" ? text(row.source) : null,
      stake: row.kind === "table" ? readStake(row.stake) : null,
      grid: row.kind === "table" ? readGridPoint(row.grid) : null,
      updatedAt: row.updated_at,
    }));
}

/** One document as stored; null when the row is gone (or the caller may not read it). */
export async function aofDocument(id: string): Promise<unknown> {
  const { data, error } = await requireDb().from("aof_tables").select("data").eq("id", id).maybeSingle();
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data?.data ?? null;
}

/** Every rewards document, as stored (they are small). */
export async function aofRewardsDocuments(): Promise<unknown[]> {
  const { data, error } = await requireDb()
    .from("aof_tables")
    .select("data")
    .eq("kind", "rewards")
    .order("updated_at", { ascending: false })
    .order("id");
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data ?? []).map((row) => row.data);
}

/* ---------------------------------------------------------------- reading - */

type Obj = Record<string, unknown>;

const isObj = (value: unknown): value is Obj => value !== null && typeof value === "object" && !Array.isArray(value);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/** `game.stake` (`{ sb, bb, currency }`), or null when it is not one. */
function readStake(value: unknown): AofStake | null {
  if (!isObj(value)) return null;
  const sb = num(value.sb);
  const bb = num(value.bb);
  return sb !== null && bb !== null && bb > 0 ? { sb, bb, currency: text(value.currency) } : null;
}

/** `jackpotGrid` (`{ base, poolUsd }`), or null when it is not one. */
function readGridPoint(value: unknown): AofGridPoint | null {
  if (!isObj(value)) return null;
  const base = text(value.base);
  const poolUsd = num(value.poolUsd);
  return base !== null && poolUsd !== null && poolUsd > 0 ? { base, poolUsd } : null;
}

function perSeat(value: unknown, positions: readonly string[]): PerSeat | null {
  if (!isObj(value)) return null;
  const out: Record<string, number> = {};
  for (const position of positions) {
    const n = num(value[position]);
    if (n === null) return null;
    out[position] = n;
  }
  return out;
}

/** Two numbers, low then high. */
function pair(value: unknown): readonly [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const low = num(value[0]);
  const high = num(value[1]);
  return low === null || high === null ? null : [low, high];
}

function netStats(value: unknown): AofNetStats | null {
  const s = stats(value);
  return s && isObj(value) ? { ...s, pPositive: num(value.pPositive) } : null;
}

function stats(value: unknown): AofStats | null {
  if (!isObj(value)) return null;
  const mean = num(value.mean);
  const p10 = num(value.p10);
  const p50 = num(value.p50);
  const p90 = num(value.p90);
  return mean === null || p10 === null || p50 === null || p90 === null ? null : { mean, p10, p50, p90 };
}

function readNode(value: unknown, positions: readonly string[], ids: ReadonlySet<string>): AofNode | null {
  if (!isObj(value) || typeof value.id !== "string" || !ids.has(value.id)) return null;
  const hands = isObj(value.hands) ? value.hands : {};
  const read: Array<AofHand | null> = [];
  for (let cls = 0; cls < CLASS_COUNT; cls += 1) {
    const hand = hands[CLASS_NAMES[cls]];
    const freq = isObj(hand) ? num(hand.freq) : null;
    const ev = isObj(hand) && isObj(hand.ev) ? hand.ev : null;
    const evJ = ev ? num(ev.J) : null;
    const evF = ev ? num(ev.F) : null;
    if (!isObj(hand) || freq === null || evJ === null || evF === null) {
      read.push(null);
      continue;
    }
    const bonusJ = isObj(hand.bonus) ? num(hand.bonus.J) : null;
    read.push({ freq: Math.min(1, Math.max(0, freq)), evJ, evF, bonusJ });
  }
  return {
    id: value.id,
    actor: text(value.actor) ?? positions[value.id.length] ?? "",
    reach: num(value.reach),
    hands: read,
  };
}

/** A table set (`rail-aof/1`), or null when the document is not one. */
export function readTableSet(json: unknown): AofTableSet | null {
  if (!isObj(json) || json.format !== "rail-aof/1") return null;
  const id = text(json.id);
  if (!id) return null;
  const game = isObj(json.game) ? json.game : {};
  // The seats as listed, else the contract's for the size, else 4-max.
  const listed =
    Array.isArray(game.positions) && game.positions.length >= 2 && game.positions.every((p) => typeof p === "string")
      ? (game.positions as string[])
      : null;
  const positions = listed ?? AOF_POSITIONS[num(game.players) ?? 4] ?? AOF_POSITIONS[4];
  const ids = new Set(aofNodeIds(positions.length));
  const nodes = new Map<string, AofNode>();
  for (const value of Array.isArray(json.nodes) ? json.nodes : []) {
    const node = readNode(value, positions, ids);
    if (node && !nodes.has(node.id)) nodes.set(node.id, node);
  }
  const fees = isObj(game.fees) ? game.fees : null;
  const bonuses = (Array.isArray(game.bonuses) ? game.bonuses : []).flatMap((bonus) => {
    const bonusId = isObj(bonus) ? text(bonus.id) : null;
    return bonusId && isObj(bonus) ? [{ id: bonusId, label: text(bonus.label) ?? bonusId }] : [];
  });
  const summary = isObj(json.summary) ? json.summary : null;
  const evBb = summary ? perSeat(summary.evBb, positions) : null;
  const rakeback = num(game.rakebackPct);
  return {
    id,
    label: text(json.label) ?? id,
    positions,
    rake: isObj(game.rake),
    fees: fees
      ? { rakeBb: num(fees.rakeBb) ?? 0, jackpotBb: num(fees.jackpotBb) ?? 0, fortuneBb: num(fees.fortuneBb) ?? 0 }
      : null,
    rakeback: rakeback !== null && rakeback > 0,
    bonuses,
    summary:
      summary && evBb
        ? {
            evBb,
            rakeBb: num(summary.rakeBb),
            bonusBb: perSeat(summary.bonusBb, positions),
            rakebackBb: perSeat(summary.rakebackBb, positions),
          }
        : null,
    nodes,
  };
}

/** A rewards summary (`rail-aof-rewards/1`), or null when the document is not one. */
export function readRewards(json: unknown): AofRewards | null {
  if (!isObj(json) || json.format !== "rail-aof-rewards/1") return null;
  const id = text(json.id);
  if (!id) return null;
  const perHand = isObj(json.perHand) ? json.perHand : {};
  const items = (Array.isArray(perHand.items) ? perHand.items : []).flatMap((item): AofRewardItem[] => {
    if (!isObj(item)) return [];
    const itemId = text(item.id);
    const evBb = num(item.evBb);
    if (!itemId || evBb === null) return [];
    return [
      {
        id: itemId,
        label: text(item.label) ?? itemId,
        evBb,
        evRangeBb: pair(item.evRangeBb),
        known: item.known !== false,
        hitProb: num(item.hitProb),
        avgPayoutBb: num(item.avgPayoutBb),
      },
    ];
  });
  const tiers = (Array.isArray(perHand.byTier) ? perHand.byTier : []).flatMap((tier): AofTier[] => {
    const tierId = isObj(tier) ? text(tier.id) : null;
    if (!isObj(tier) || !tierId) return [];
    return [
      {
        id: tierId,
        label: text(tier.label) ?? tierId,
        handsToReach: num(tier.handsToReach),
        rakebackBb: pair(tier.rakebackBb),
        netBb: pair(tier.netBb),
      },
    ];
  });
  const game = isObj(json.game) ? json.game : null;
  const gameEv = game ? num(game.evBb) : null;
  const horizons = (Array.isArray(json.horizons) ? json.horizons : []).flatMap((value): AofHorizon[] => {
    if (!isObj(value)) return [];
    const hands = num(value.hands);
    if (hands === null || hands <= 0) return [];
    const byItem = new Map<string, AofStats & { pAny: number | null }>();
    if (isObj(value.items)) {
      for (const [itemId, entry] of Object.entries(value.items)) {
        const s = stats(entry);
        if (s && isObj(entry)) byItem.set(itemId, { ...s, pAny: num(entry.pAny) });
      }
    }
    const byTier = new Map<string, AofTierHorizon>();
    if (isObj(value.tiers)) {
      for (const [tierId, entry] of Object.entries(value.tiers)) {
        if (!isObj(entry)) continue;
        byTier.set(tierId, { rakeback: stats(entry.rakeback), total: stats(entry.total), net: netStats(entry.net) });
      }
    }
    return [
      {
        hands,
        items: byItem,
        total: stats(value.total),
        game: stats(value.game),
        net: netStats(value.net),
        tiers: byTier,
      },
    ];
  });
  return {
    id,
    label: text(json.label) ?? id,
    table: text(json.table),
    game: game && gameEv !== null ? { evBb: gameEv, sdBb: num(game.sdBb) } : null,
    items,
    totalBb: num(perHand.totalBb),
    tiers,
    horizons: [...horizons].sort((a, b) => a.hands - b.hands),
  };
}
