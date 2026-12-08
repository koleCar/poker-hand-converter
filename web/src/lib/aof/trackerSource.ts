/**
 * The All-in or Fold tracker on the web (docs/AOF-SYNC.md S4): the shared
 * tracker's source (`@rail/ui/aof/tracker/source`), giving the desktop app's
 * numbers from the account's own rows, read under RLS:
 *
 *   - `aof_hands` (each hand's PHF, or its standard text parsed again as
 *     every web reader does, `handOfRow`): each hand's facts are made in a
 *     worker by the WebAssembly core (`aofFacts`, `rail_aof::tracker::facts`,
 *     the app's import) and kept in this browser per hand (`cache.ts`);
 *   - `aof_tables` (our equilibria, as the app downloads them: `kind =
 *     table`, `source = solve`, no jackpot grid point; RLS lets only AoF
 *     access read them), checked and marked as the app does
 *     (`aofTableSets`);
 *   - `aof_fortune`, the Fortune wins entered (here or in the app), written
 *     with `put_aof_fortune`.
 *
 * Pool, Me and a spot's decisions are asked of the worker's `AofHands`. The
 * adjustment is a job in a worker of its own (tens of millions of deals:
 * minutes of this computer's CPU), kept in the browser per stake and size
 * with the hands' data mark and the table's version, so it runs again only
 * when either changes; asking for another stake or size, or leaving the
 * page, stops it (nothing kept), as in the app.
 *
 * The tier the results are counted at is the one picked in the Tables tab
 * (`rail.aof.tables.tier`, Crab until one is), the leaderboard at its
 * default: the web has no Settings of its own for them.
 */

import type { PhfHand } from "@rail/ui/model/phf";
import type { AofTrackerSource, AofTrackerStatus } from "@rail/ui/aof/tracker/source";
import type {
  AofAdjust,
  AofAdjustAnswer,
  AofAdjustEvent,
  AofConfig,
  AofFortune,
  AofJudged,
  AofMe,
  AofPool,
  AofSettings,
  AofStakeHands,
} from "@rail/ui/aof/tracker/types";

import { requireDb, rpc } from "../db/client";
import { handOfRow, type StoredHandRow } from "../db/storedHand";
import type { AofWorkerRequest, AofWorkerResponse } from "../../workers/aof.worker";
import { cacheGet, cacheGetMany, cachePut, cachePutMany, FACTS_VERSION } from "./cache";

/** `rail_aof::tracker::ADJUST_VERSION`: part of the key an adjustment is kept under (`adjust_key`). */
const ADJUST_VERSION = 2;

/** Where the Tables tab keeps the tier picked (`AofScreen`'s `<prefix>.tier`). */
export const AOF_TABLES_STORAGE = "rail.aof.tables";

/** Keys a page of `aof_hands` lists; hands a content read fetches; PHFs a facts call reads. */
const KEY_PAGE = 1000;
const CONTENT_PAGE = 100;
const FACTS_BATCH = 25;

/** One hand's facts as the core writes them (the fields read here). */
interface Facts {
  handKey: string;
  playedAt: number | null;
  currency: string;
  smallBlind: number;
  bigBlind: number;
  players: number;
}

/** A table set as `aofTableSets` keeps it. */
interface KeptSet {
  id: string;
  label: string;
  updatedAt: number;
  data: string;
  stake: string;
  players: number;
  tier: string | null;
  used: boolean;
}

/** An adjustment kept in the browser (`rail_aof::tracker::CachedAdjust`). */
interface CachedAdjust {
  dataMark: string;
  tableVersion: string;
  result: string;
  computedAt: number;
}

/** Where the loading is: hands read, of all. */
export interface AofLoadProgress {
  done: number;
  total: number;
}

// --------------------------------------------------------------- workers --

class AofWorker {
  private worker: Worker;
  private next = 1;
  private waiting = new Map<number, { resolve: (value: string | number) => void; reject: (error: Error) => void; progress?: (done: number, total: number) => void }>();

  constructor(name: string) {
    this.worker = new Worker(new URL("../../workers/aof.worker.ts", import.meta.url), { type: "module", name });
    this.worker.onmessage = (event: MessageEvent<AofWorkerResponse>) => {
      const message = event.data;
      const waiter = this.waiting.get(message.id);
      if (!waiter) return;
      if ("progress" in message) {
        waiter.progress?.(message.progress.done, message.progress.total);
        return;
      }
      this.waiting.delete(message.id);
      if (message.ok) waiter.resolve(message.value);
      else waiter.reject(new Error(message.error));
    };
    this.worker.onerror = (event) => {
      const error = new Error(event.message || "the All-in or Fold worker stopped");
      for (const waiter of this.waiting.values()) waiter.reject(error);
      this.waiting.clear();
    };
  }

  ask<T extends string | number>(request: DistributiveOmit<AofWorkerRequest, "id">, progress?: (done: number, total: number) => void): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (value: string | number) => void, reject, progress });
      this.worker.postMessage({ ...request, id } as AofWorkerRequest);
    });
  }

  terminate(reason: string): void {
    this.worker.terminate();
    for (const waiter of this.waiting.values()) waiter.reject(new Error(reason));
    this.waiting.clear();
  }
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

// ----------------------------------------------------------------- reads --

function dbError(error: { message: string; code?: string } | null): void {
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
}

/** Every AoF hand's key and cursor, oldest first. */
async function listHands(): Promise<{ key: string; seq: number }[]> {
  const out: { key: string; seq: number }[] = [];
  let after = -1;
  for (;;) {
    const { data, error } = await requireDb().from("aof_hands").select("hand_key, seq").gt("seq", after).order("seq").limit(KEY_PAGE);
    dbError(error);
    const rows = data ?? [];
    for (const row of rows) out.push({ key: row.hand_key, seq: row.seq });
    if (rows.length < KEY_PAGE) return out;
    after = rows[rows.length - 1]!.seq;
  }
}

const CONTENT_COLUMNS = "hand_key, site, phf, standard_text, parser_version, source_filename, source_text, created_at";

/** These hands' stored content (`aof_hands`), as the web's stored-row reader reads it. */
async function handRows(keys: readonly string[]): Promise<StoredHandRow[]> {
  const { data, error } = await requireDb().from("aof_hands").select(CONTENT_COLUMNS).in("hand_key", [...keys]);
  dbError(error);
  return (data ?? []).map((row) => ({ ...row, phf: (row.phf as PhfHand | null) ?? null }));
}

/** Our equilibria as the app downloads them (`rail_sync::ingest::aof`'s filters), with their documents. */
async function servedTables(): Promise<{ id: string; label: string; updatedAt: number; data: unknown }[]> {
  const { data, error } = await requireDb()
    .from("aof_tables")
    .select("id, label, data, updated_at")
    .eq("kind", "table")
    .eq("data->>source", "solve")
    .is("data->jackpotGrid", null)
    .order("id");
  dbError(error);
  return (data ?? []).map((row) => ({ id: row.id, label: row.label, updatedAt: Date.parse(row.updated_at), data: row.data }));
}

// ------------------------------------------------------------- the stake --

/** `rail_aof::stakes`' major units: `50` → `0.5`, `100` → `1`, `25` → `0.25`. */
function major(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return frac === 0 ? `${sign}${whole}` : `${sign}${whole}.${String(frac).padStart(2, "0").replace(/0+$/, "")}`;
}

/** `rail_aof::stakes::stake_key`: `0.5/1 USD`. */
export function stakeKey(smallBlind: number, bigBlind: number, currency: string): string {
  return `${major(smallBlind)}/${major(bigBlind)} ${currency.trim()}`;
}

/** The table sizes a report judges (`tracker::sizes_asked`). */
function sizesAsked(players: number | null): number[] {
  if (players === null) return [4, 3];
  return players === 3 || players === 4 ? [players] : [];
}

/** The tier picked in the Tables tab, else Crab; the leaderboard at its default. */
function settingsNow(config: AofConfig | null): AofSettings {
  let tier: string | null = null;
  try {
    tier = window.localStorage.getItem(`${AOF_TABLES_STORAGE}.tier`);
  } catch {
    tier = null;
  }
  const known = config === null || config.tiers.some((t) => t.id === tier);
  return {
    tier: tier !== null && known ? tier : (config?.defaultTier ?? "crab"),
    leaderboardBbPerPoint: config?.defaultLeaderboardBbPerPoint ?? 0.02,
  };
}

// ---------------------------------------------------------------- source --

export interface WebTrackerSource extends AofTrackerSource {
  /** Read the account's hands and tables (again): the tracker's status. */
  load(progress: (at: AofLoadProgress) => void): Promise<AofTrackerStatus>;
  /** Stop the job and the workers (the page closed). */
  close(): void;
}

/**
 * The source for the account `owner` (its rows only, under RLS). `onChanged`
 * hears a Fortune win entered or removed: the page bumps the tracker's
 * `changes`.
 */
export function webTrackerSource(owner: string, onChanged: () => void): WebTrackerSource {
  // The questions' worker: made on first use, and again after `close` (React's development remount).
  let questions: AofWorker | null = null;
  const query = {
    ask<T extends string | number>(request: DistributiveOmit<AofWorkerRequest, "id">): Promise<T> {
      questions ??= new AofWorker("rail-aof");
      return questions.ask<T>(request);
    },
  };
  let facts: Facts[] = [];
  let factsJson = "[]";
  let seqOf = new Map<string, number>();
  let sets: KeptSet[] = [];
  let config: AofConfig | null = null;
  const listeners = new Set<(event: AofAdjustEvent) => void>();
  let job: { key: string; stake: string; players: number; worker: AofWorker; progress: { done: number; total: number; queued: boolean } } | null = null;
  const fortuneAt = new Map<string, number>();

  const tell = (event: AofAdjustEvent) => {
    for (const listener of listeners) listener(event);
  };

  /** The hands of a stake and size now: their count, the newest played and the newest stored (`count:played:seq`). */
  const markOf = (stake: string, players: number): string => {
    let count = 0;
    let played = 0;
    let seq = 0;
    for (const f of facts) {
      if (f.players !== players || stakeKey(f.smallBlind, f.bigBlind, f.currency) !== stake) continue;
      count += 1;
      played = Math.max(played, f.playedAt ?? 0);
      seq = Math.max(seq, seqOf.get(f.handKey) ?? 0);
    }
    return `${count}:${played}:${seq}`;
  };

  const tablesOf = (stake: string, players: number) =>
    sets.filter((s) => s.stake === stake && s.players === players).map(({ id, label, updatedAt, data }) => ({ id, label, updatedAt, data }));

  const adjustKeyOf = (stake: string, players: number): string | null => {
    const used = sets.find((s) => s.stake === stake && s.players === players && s.used);
    return used ? `${used.id}@${used.updatedAt}#${ADJUST_VERSION}` : null;
  };

  const cacheKey = (stake: string, players: number) => `${owner}|${stake}|${players}`;

  const settings = () => settingsNow(config);

  const sizes = async (stake: string, players: number | null) => {
    const asked = sizesAsked(players);
    const kept = await cacheGetMany<CachedAdjust>(
      "adjust",
      asked.map((p) => cacheKey(stake, p)),
    );
    return asked.map((p, i) => ({ players: p, tables: tablesOf(stake, p), cached: kept[i] ?? null, mark: markOf(stake, p) }));
  };

  const stopJob = (reason: "cancelled" | "replaced") => {
    if (!job) return;
    const { stake, players, worker, progress } = job;
    job = null;
    worker.terminate(reason);
    tell({ stake, players, ...progress, finished: true, cancelled: true, error: null });
  };

  const startJob = (stake: string, players: number, mark: string, adjustKey: string, total: number) => {
    stopJob("replaced");
    const worker = new AofWorker("rail-aof-adjust");
    const key = `${stake}|${players}`;
    const progress = { done: 0, total, queued: false };
    job = { key, stake, players, worker, progress };
    const mine = job;
    const started = Date.now();
    const ask = JSON.stringify({ stake, players, settings: settings(), tables: tablesOf(stake, players), dataMark: mark });
    worker
      .ask<string>({ op: "adjust", facts: factsJson, ask }, (done, all) => {
        if (job !== mine) return;
        mine.progress = { done, total: all, queued: false };
        tell({ stake, players, ...mine.progress, finished: false, cancelled: false, error: null });
      })
      .then(
        async (text) => {
          if (job !== mine) return;
          const result = JSON.parse(text) as AofAdjust & { millis: number };
          result.millis = Date.now() - started;
          await cachePut("adjust", cacheKey(stake, players), {
            dataMark: mark,
            tableVersion: adjustKey,
            result: JSON.stringify(result),
            computedAt: Date.now(),
          } satisfies CachedAdjust);
          if (job !== mine) return;
          job = null;
          worker.terminate("done");
          tell({ stake, players, ...mine.progress, finished: true, cancelled: false, error: null });
        },
        (error: unknown) => {
          if (job !== mine) return;
          job = null;
          worker.terminate("failed");
          tell({ stake, players, ...mine.progress, finished: true, cancelled: false, error: error instanceof Error ? error.message : String(error) });
        },
      );
    return progress;
  };

  /** Facts for hands not yet kept here: read, made in the worker, kept. */
  const factsFor = async (keys: string[], progress: (done: number) => void): Promise<Facts[]> => {
    const out: Facts[] = [];
    let done = 0;
    for (let i = 0; i < keys.length; i += CONTENT_PAGE) {
      const rows = await handRows(keys.slice(i, i + CONTENT_PAGE));
      const phfs: PhfHand[] = [];
      for (const row of rows) {
        const hand = await handOfRow(row).catch(() => null);
        if (hand) phfs.push(hand);
      }
      for (let j = 0; j < phfs.length; j += FACTS_BATCH) {
        const batch = phfs.slice(j, j + FACTS_BATCH);
        const made = JSON.parse(await query.ask<string>({ op: "facts", phfs: JSON.stringify(batch) })) as (Facts | null)[];
        const kept = made.filter((f): f is Facts => f !== null);
        await cachePutMany(
          "facts",
          kept.map((f) => [`${owner}|${FACTS_VERSION}|${f.handKey}`, f] as const),
        );
        out.push(...kept);
        done += batch.length;
        progress(done);
      }
      // Rows that did not read count as read.
      done += Math.min(CONTENT_PAGE, keys.length - i) - rows.length;
      progress(done);
    }
    return out;
  };

  return {
    async load(progress) {
      const [listed, served, configText] = await Promise.all([listHands(), servedTables(), query.ask<string>({ op: "config" })]);
      config = JSON.parse(configText) as AofConfig;
      seqOf = new Map(listed.map((row) => [row.key, row.seq]));
      const keys = listed.map((row) => row.key);
      const kept = await cacheGetMany<Facts>(
        "facts",
        keys.map((key) => `${owner}|${FACTS_VERSION}|${key}`),
      );
      const have = kept.filter((f): f is Facts => f !== undefined);
      const missing = keys.filter((_, i) => kept[i] === undefined);
      progress({ done: have.length, total: keys.length });
      const made = missing.length > 0 ? await factsFor(missing, (done) => progress({ done: have.length + done, total: keys.length })) : [];
      facts = [...have, ...made];
      factsJson = JSON.stringify(facts);
      await query.ask<number>({ op: "setHands", facts: factsJson });
      sets = JSON.parse(await query.ask<string>({ op: "tableSets", ask: JSON.stringify({ rows: served, settings: settings() }) })) as KeptSet[];
      const stakes = JSON.parse(await query.ask<string>({ op: "stakeCounts" })) as AofStakeHands[];
      return {
        hands: facts.length,
        stakes,
        tableSets: sets.map((s) => ({ kind: "table", stake: s.stake, players: s.players, tier: s.tier, used: s.used })),
      };
    },

    close() {
      stopJob("cancelled");
      questions?.terminate("closed");
      questions = null;
    },

    async pool(stake, players): Promise<AofPool> {
      const ask = JSON.stringify({ stake, players, settings: settings(), tables: tablesOf(stake, players) });
      return JSON.parse(await query.ask<string>({ op: "pool", ask })) as AofPool;
    },

    async adjust(stake, players): Promise<AofAdjustAnswer> {
      const adjustKey = adjustKeyOf(stake, players);
      if (adjustKey === null) return { state: "noTable" };
      const mark = markOf(stake, players);
      const cached = await cacheGet<CachedAdjust>("adjust", cacheKey(stake, players));
      const parse = (row: CachedAdjust | undefined) => {
        try {
          return row ? (JSON.parse(row.result) as AofAdjust) : null;
        } catch {
          return null;
        }
      };
      if (cached && cached.dataMark === mark && cached.tableVersion === adjustKey) {
        const result = parse(cached);
        if (result) return { state: "ready", result, computedAt: cached.computedAt };
      }
      const previous = parse(cached);
      if (job && job.key === `${stake}|${players}`) return { state: "computing", progress: job.progress, previous };
      const total = await query.ask<number>({ op: "adjustSteps", players });
      const progress = startJob(stake, players, mark, adjustKey, total);
      return { state: "computing", progress, previous };
    },

    onAdjust(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    async adjustCancel() {
      const had = job !== null;
      stopJob("cancelled");
      return had;
    },

    async me(stake, players): Promise<AofMe> {
      const fortune =
        players === null
          ? (await this.fortuneList(stake)).map((row, i) => ({ id: i + 1, wonAt: row.wonAt, amount: row.amount }))
          : null;
      const ask = JSON.stringify({ stake, players, settings: settings(), sizes: await sizes(stake, players), fortune });
      return JSON.parse(await query.ask<string>({ op: "me", ask })) as AofMe;
    },

    async spotDecisions(stake, players, spot): Promise<AofJudged[]> {
      const ask = JSON.stringify({ stake, players, spot, settings: settings(), sizes: await sizes(stake, players) });
      return JSON.parse(await query.ask<string>({ op: "spot", ask })) as AofJudged[];
    },

    async config(): Promise<[AofConfig, AofSettings]> {
      config ??= JSON.parse(await query.ask<string>({ op: "config" })) as AofConfig;
      return [config, settings()];
    },

    async hand(handKey) {
      const [row] = await handRows([handKey]);
      return row ? handOfRow(row) : null;
    },

    async fortuneList(stake): Promise<AofFortune[]> {
      let read = requireDb()
        .from("aof_fortune")
        .select("id, won_at, amount, currency, stake, note, created_at, updated_at")
        .eq("deleted", false)
        .order("won_at", { ascending: false })
        .order("id", { ascending: false });
      if (stake !== null) read = read.eq("stake", stake);
      const { data, error } = await read;
      dbError(error);
      return (data ?? []).map((row) => {
        fortuneAt.set(row.id, row.updated_at);
        return {
          id: row.id,
          wonAt: row.won_at,
          amount: row.amount,
          currency: row.currency,
          stake: row.stake,
          note: row.note,
          createdAt: row.created_at,
        };
      });
    },

    async fortuneAdd(wonAt, amount, stake, note) {
      const now = Date.now();
      const currency = stake.split(" ")[1] ?? "USD";
      await rpc("put_aof_fortune", {
        p_rows: [{ id: crypto.randomUUID(), wonAt, amount, currency, stake, note, createdAt: now, deleted: false, updatedAt: now }],
      });
      onChanged();
    },

    async fortuneDelete(row) {
      const id = String(row.id);
      const updatedAt = Math.max(Date.now(), (fortuneAt.get(id) ?? 0) + 1);
      const currency = row.currency;
      await rpc("put_aof_fortune", {
        p_rows: [
          {
            id,
            wonAt: row.wonAt,
            amount: row.amount,
            currency,
            stake: row.stake ?? "",
            note: row.note,
            createdAt: row.createdAt,
            deleted: true,
            updatedAt,
          },
        ],
      });
      onChanged();
    },
  };
}
