/**
 * Saving a bulk conversion while it runs (R4.2): chunked, retried, resumable.
 *
 * The converter used to keep every converted hand and save them all when the
 * run ended. At a desktop export's scale that is the whole library in the
 * tab's memory first, and one network blip from losing the lot. Here hands
 * are saved **as they are converted**:
 *
 *  * **A bounded queue.** Batches from the worker go into a queue of rows; the
 *    worker is acknowledged only while the queue holds fewer than
 *    `maxQueuedHands`, so conversion waits for the network, never the other
 *    way round, and the tab holds at most that many hands.
 *  * **Chunked calls.** One call at a time, of at most `maxHandsPerCall` rows
 *    and `maxBytesPerCall` bytes (`ingest_hands` takes 500 and 8 MiB; the
 *    smaller chunk keeps each call well inside PostgREST's statement timeout).
 *  * **Retries.** A transient failure (no answer, a timeout, a 5xx) is retried
 *    with exponential backoff and jitter; after `retry.attempts` the upload
 *    pauses with everything still queued and the page offers "Try again".
 *    The account's 10-minute budget spent: wait and send again. Its daily
 *    budget, or the session gone: pause. A call the server refuses outright
 *    is a bug, not a reason to stop: its rows count as refused.
 *  * **Dedupe.** The server's: `on conflict (owner_id, hand_key) do nothing`,
 *    reported per row. Re-uploading a file inserts nothing and says so.
 *  * **The Free cap** (R6.4). Once paid plans are enforced, the server
 *    refuses a call that would put a Free library over its cap *whole*
 *    (`PT402`, R6.2) and says how much room is left. The saver then cuts its
 *    calls to that room, so every hand that fits is saved, and pauses with
 *    `cap` when nothing more fits ("Try again" after an upgrade). The Free
 *    day's cap (`daily_cap`, hands saved per UTC day) is the same, pausing
 *    with `daily` (the rest saves after the reset). The page passes the
 *    room it already knows (`initialRoom`, from `my_entitlements()`), so the
 *    first call asks for no more than fits. Any other plan refusal pauses
 *    with `plan`. The server stays the gate: nothing here counts hands
 *    itself.
 *  * **All-in or Fold** (docs/AOF-SYNC.md S3). GG AoF hands (`isAofHandKey`)
 *    go to `aof_hands_put` (origin `upload`), never to `ingest_hands`, so
 *    they stay out of Hands, Reports and the pool. A call carries one kind
 *    only. They are counted apart (`aof`; a re-upload is `duplicates`), and
 *    the Free cap, which counts `hands` only, neither trims nor stops them.
 *  * **Resume.** Every acknowledged call advances the manifest
 *    (`uploadManifest.ts`): per source, the batches stored and, once all
 *    are, done. A later drop of the same files
 *    skips what is recorded.
 *
 * Nothing here knows about React; `ConverterTab` drives it and renders
 * {@link SaveProgress}.
 */

import type { ConversionFailure } from "../../lib/phf/detect";
import type { PhfHand } from "../../lib/phf/types";
import { isAofHandKey } from "../../lib/db/aofKey";
import { handKeyOf } from "../../lib/db/mapping";
import { ingestPhfOf } from "../../lib/db/storedHand";
import { UploadError, type IngestRow, type UploadApi } from "../../lib/db/upload";
import { allowanceOf } from "../../lib/entitlements/planRefusal";
import type { StreamBatch } from "./pipeline";
import type { ManifestStore, UploadManifest } from "./uploadManifest";

export type SaveStateName =
  /** Sending, or waiting for the converter. */
  | "saving"
  /** A transient failure; the next attempt is at `retryAt`. */
  | "retrying"
  /** The account's 10-minute budget is spent; sending again at `retryAt`. */
  | "waiting-budget"
  /** Stopped with work queued; see `pauseReason`. `resume()` continues. */
  | "paused"
  /** Everything handed over is stored (or refused). */
  | "done"
  /** `cancel()`: stopped for good. */
  | "cancelled";

/**
 * Why a save stopped. (R6.4) `cap`: the library is full on the Free plan -
 * everything that fit was saved; `daily`: today's Free hands are saved, the
 * rest wait for the reset; `plan`: the plan refused the save for another
 * reason. All resume after an upgrade ("Try again"), `daily` also after the
 * reset.
 */
export type PauseReason = "offline" | "signed-out" | "day-budget" | "cap" | "daily" | "plan";

export interface SaveProgress {
  state: SaveStateName;
  pauseReason: PauseReason | null;
  /** Epoch ms of the next attempt while retrying or waiting. */
  retryAt: number | null;
  /** Hands handed to the saver. */
  received: number;
  /** Hands the server answered for. */
  sent: number;
  inserted: number;
  /** Hands already stored (All-in or Fold ones too). */
  duplicates: number;
  /** (AoF S3) New GG All-in or Fold hands, stored in `aof_hands`; not in `inserted`. */
  aof: number;
  refused: number;
  /** Refusals by reason code (`ingest_hands`' `reason`, or `call` for a refused call). */
  refusedReasons: Record<string, number>;
  /** Hands waiting in the tab. */
  queued: number;
  sourcesDone: number;
  /** What the failure corpus made of the refused hands sent so far; null before any. */
  failuresRecorded: { created: number; updated: number } | null;
  /**
   * (R6.4) The Free hand cap was met: its size and the hands stored before
   * the refused call. Null until then (and after a resume).
   */
  cap: { cap: number; stored: number } | null;
  /** (R6.4) For a `daily` pause: when the day's count starts again (ISO), when known. */
  resetsAt: string | null;
  /** (R6.4) Calls were cut to what still fit under the cap. */
  trimmed: boolean;
  /** The last failure's message, technical. */
  lastError: string | null;
}

export interface SaverOptions {
  api: UploadApi;
  /** Null when the browser has no IndexedDB: the upload works, without resuming. */
  store: ManifestStore | null;
  manifest: UploadManifest;
  /** Called with how many more batches the worker may convert. */
  ack(batches: number): void;
  onChange?(progress: SaveProgress): void;
  /** Once, when everything handed over is stored and the input is closed. */
  onDone?(progress: SaveProgress): void;
  maxHandsPerCall?: number;
  maxBytesPerCall?: number;
  maxQueuedHands?: number;
  /** Failures recorded to the corpus per upload, at most. */
  maxFailures?: number;
  /**
   * (R6.4) Hands the plan still has room for (the library and today), as
   * `my_entitlements()` said before the upload; null or absent = no limit.
   * The first calls carry no more than that; the server still decides.
   */
  initialRoom?: number | null;
  retry?: { baseMs: number; maxMs: number; attempts: number };
  /** Wait after a spent 10-minute budget, and how many such waits before pausing. */
  budgetWaitMs?: number;
  budgetWaits?: number;
  sleep?(ms: number): Promise<void>;
  now?(): number;
  random?(): number;
}

type Item =
  /** `aof`: a GG All-in or Fold hand, sent with `aof_hands_put`. */
  | { kind: "row"; key: string; row: IngestRow; bytes: number; aof: boolean }
  | { kind: "mark"; key: string; batches?: number; done?: boolean };

export interface BulkSaver {
  /** One converted batch: its hands join the queue. */
  addBatch(batch: StreamBatch): void;
  /** All of a source's batches were handed over. */
  endSource(key: string): void;
  /** Hands held in the tab, not converted by this run (the held results of a guest). */
  addHands(hands: PhfHand[]): void;
  /** No more input; `drained` resolves once the queue is empty. */
  close(): void;
  /** After a pause: try again. */
  resume(): void;
  /** Stop for good; queued work is dropped (the manifest keeps what is stored). */
  cancel(): void;
  progress(): SaveProgress;
  /** Resolves when the saver is done, cancelled or paused. */
  idle(): Promise<SaveProgress>;
}

/** Rows a call may carry, and bytes. */
export const MAX_HANDS_PER_CALL = 250;
export const MAX_BYTES_PER_CALL = 3_000_000;
/** Hands queued in the tab before the worker is held back. */
export const MAX_QUEUED_HANDS = 1_500;
export const MAX_FAILURES_PER_UPLOAD = 2_000;
const FAILURES_PER_CALL = 200;

/**
 * The PHF as `ingest_hands` takes it: no original text (A2, Q4); with its
 * standard text when the conversion checked that it reads back as the hand
 * (`StreamBatch.standardTexts`, 20271114090000) - the server then keeps the
 * text instead of the PHF.
 */
export function ingestRowOf(hand: PhfHand, standardText: string | null = null): IngestRow {
  const row: IngestRow = { hand_key: handKeyOf(hand), phf: ingestPhfOf(hand) };
  if (standardText) {
    row.standard_text = standardText;
  }
  return row;
}

/** A queued row: the hand as sent, and which call takes it. */
function rowItem(key: string, hand: PhfHand, standardText: string | null): Extract<Item, { kind: "row" }> {
  const row = ingestRowOf(hand, standardText);
  return { kind: "row", key, row, bytes: JSON.stringify(row).length, aof: isAofHandKey(row.hand_key) };
}

export function createBulkSaver(options: SaverOptions): BulkSaver {
  const api = options.api;
  const store = options.store;
  const manifest = options.manifest;
  const maxHands = options.maxHandsPerCall ?? MAX_HANDS_PER_CALL;
  const maxBytes = options.maxBytesPerCall ?? MAX_BYTES_PER_CALL;
  const maxQueued = options.maxQueuedHands ?? MAX_QUEUED_HANDS;
  const maxFailures = options.maxFailures ?? MAX_FAILURES_PER_UPLOAD;
  const retry = options.retry ?? { baseMs: 1_000, maxMs: 30_000, attempts: 6 };
  const budgetWaitMs = options.budgetWaitMs ?? 60_000;
  const budgetWaits = options.budgetWaits ?? 15;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? (() => Date.now());
  const random = options.random ?? Math.random;

  const queue: Item[] = [];
  const failures: ConversionFailure[] = [];
  let failuresTaken = 0;
  let queuedHands = 0;
  /** Batches received from the worker and not yet acknowledged. */
  let owed = 0;

  let source: string | null = null;
  let closed = false;
  let running = false;
  let wake: (() => void) | null = null;
  const idleWaiters: Array<(p: SaveProgress) => void> = [];

  const state: SaveProgress = {
    state: "saving",
    pauseReason: null,
    retryAt: null,
    received: 0,
    sent: 0,
    inserted: manifest.counts.inserted,
    duplicates: manifest.counts.duplicates,
    aof: manifest.counts.aof ?? 0,
    refused: manifest.counts.refused,
    refusedReasons: {},
    queued: 0,
    sourcesDone: manifest.counts.sourcesDone,
    failuresRecorded: null,
    cap: null,
    resetsAt: null,
    trimmed: false,
    lastError: null,
  };
  /**
   * (R6.4) Rows the next call may carry while the Free cap is near: the
   * server refuses a save over the cap *whole* (R6.2), so after its refusal
   * the calls are cut to the room it reported and what fits is saved; null
   * = the usual size.
   */
  let callLimit: number | null =
    options.initialRoom !== undefined && options.initialRoom !== null && options.initialRoom > 0
      ? options.initialRoom
      : null;

  const snapshot = (): SaveProgress => ({ ...state, refusedReasons: { ...state.refusedReasons }, queued: queuedHands });
  const changed = () => options.onChange?.(snapshot());

  /** Acknowledge every batch owed while there is room. */
  function releaseAcks(): void {
    if (owed > 0 && queuedHands < maxQueued) {
      const count = owed;
      owed = 0;
      options.ack(count);
    }
  }

  function poke(): void {
    const resolve = wake;
    wake = null;
    resolve?.();
    if (!running && state.state !== "paused" && state.state !== "cancelled") {
      void pump();
    }
  }

  function settleIdle(): void {
    if (state.state === "done" || state.state === "paused" || state.state === "cancelled") {
      const waiters = idleWaiters.splice(0);
      for (const resolve of waiters) {
        resolve(snapshot());
      }
    }
  }

  async function persistManifest(): Promise<void> {
    manifest.updatedAt = new Date(now()).toISOString();
    manifest.counts = {
      inserted: state.inserted,
      duplicates: state.duplicates,
      aof: state.aof,
      refused: state.refused,
      sourcesDone: state.sourcesDone,
    };
    try {
      await store?.put(manifest);
    } catch {
      // A manifest that cannot be written costs the resume, never the upload.
    }
  }

  async function record(key: string, batches: number, done: boolean): Promise<void> {
    try {
      await store?.putSource({ upload: manifest.id, key, batches, done });
    } catch {
      // As above.
    }
  }

  const batchesStored = new Map<string, number>();

  async function applyMark(mark: Extract<Item, { kind: "mark" }>): Promise<void> {
    if (mark.batches !== undefined) {
      batchesStored.set(mark.key, mark.batches);
      await record(mark.key, mark.batches, false);
    }
    if (mark.done) {
      await markDone(mark.key);
    }
  }

  async function markDone(key: string): Promise<void> {
    state.sourcesDone += 1;
    await record(key, batchesStored.get(key) ?? 0, true);
    batchesStored.delete(key);
  }

  /** Runs `call` until it succeeds, or throws the error that ends the attempt. */
  async function withRetry<T>(call: () => Promise<T>): Promise<T | "paused"> {
    let attempts = 0;
    let waits = 0;
    let reregistered = false;
    for (;;) {
      if (state.state === "cancelled") {
        return "paused";
      }
      try {
        const result = await call();
        if (state.state === "retrying" || state.state === "waiting-budget") {
          state.state = "saving";
          state.retryAt = null;
        }
        return result;
      } catch (error) {
        const failure = error instanceof UploadError ? error : new UploadError("transient", String(error));
        state.lastError = failure.message;
        switch (failure.kind) {
          case "transient": {
            attempts += 1;
            if (attempts > retry.attempts) {
              pause("offline");
              return "paused";
            }
            const delay = Math.min(retry.maxMs, retry.baseMs * 2 ** (attempts - 1)) * (0.5 + random() / 2);
            state.state = "retrying";
            state.retryAt = now() + delay;
            changed();
            await sleep(delay);
            break;
          }
          case "rate-limited": {
            waits += 1;
            if (waits > budgetWaits) {
              pause("day-budget");
              return "paused";
            }
            state.state = "waiting-budget";
            state.retryAt = now() + budgetWaitMs;
            changed();
            await sleep(budgetWaitMs);
            break;
          }
          case "rate-limited-day":
            pause("day-budget");
            return "paused";
          case "signed-out":
            pause("signed-out");
            return "paused";
          case "unknown-source":
            if (reregistered) {
              throw failure;
            }
            reregistered = true;
            source = null;
            if (!(await ensureSource())) {
              return "paused";
            }
            break;
          case "refused":
          case "plan":
            throw failure;
        }
      }
    }
  }

  function pause(reason: PauseReason): void {
    state.state = "paused";
    state.pauseReason = reason;
    state.retryAt = null;
    changed();
  }

  async function ensureSource(): Promise<string | null> {
    if (source) {
      return source;
    }
    const id = await withRetry(() => api.registerWebSource()).catch((error: unknown) => {
      state.lastError = error instanceof Error ? error.message : String(error);
      pause("offline");
      return "paused" as const;
    });
    source = id === "paused" ? null : id;
    return source;
  }

  /** Marks at the head of the queue have nothing unsent before them. */
  async function applyLeadingMarks(): Promise<void> {
    while (queue.length > 0 && queue[0].kind === "mark") {
      await applyMark(queue.shift() as Extract<Item, { kind: "mark" }>);
    }
  }

  async function sendRows(): Promise<boolean> {
    // One kind per call: All-in or Fold rows, or the others.
    const aof = queue.find((item) => item.kind === "row")?.aof === true;
    // `aof_hands_put` takes no hand source.
    const sourceId = aof ? null : await ensureSource();
    if (!aof && !sourceId) {
      return false;
    }
    // The call: rows from the head, up to the limits and the first row of the
    // other kind. Marks between them are applied once the call is answered;
    // marks after its last row stay at the head and are applied by the next
    // `applyLeadingMarks`.
    const rows: IngestRow[] = [];
    let bytes = 0;
    let taken = 0;
    // The Free cap counts `hands` only: AoF calls are never cut to it.
    const limit = callLimit === null || aof ? maxHands : Math.min(maxHands, callLimit);
    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (item.kind === "mark") {
        continue;
      }
      if (item.aof !== aof) {
        break;
      }
      if (rows.length > 0 && (rows.length >= limit || bytes + item.bytes > maxBytes)) {
        break;
      }
      rows.push(item.row);
      bytes += item.bytes;
      taken = i + 1;
    }
    const marks = queue
      .slice(0, taken)
      .filter((item): item is Extract<Item, { kind: "mark" }> => item.kind === "mark");

    let report;
    try {
      const answer = await withRetry(() =>
        sourceId === null ? api.aofPut(rows) : api.ingest(source ?? sourceId, rows),
      );
      if (answer === "paused") {
        return false;
      }
      report = answer;
    } catch (error) {
      state.lastError = error instanceof Error ? error.message : String(error);
      if (error instanceof UploadError && error.kind === "plan" && aof) {
        // AoF hands are under no hand cap: some other plan refusal.
        pause("plan");
        return false;
      }
      if (error instanceof UploadError && error.kind === "plan") {
        // (R6.4) The plan refused the call whole. Nothing of it was stored
        // and its rows stay queued.
        const refusal = error.refusal;
        const daily = refusal?.feature === "daily_cap";
        if (refusal && (refusal.feature === "hand_cap" || daily || refusal.cap)) {
          if (refusal.cap) {
            state.cap = { cap: refusal.cap.cap, stored: refusal.cap.stored };
          }
          state.resetsAt = daily ? (refusal.resetsAt ?? null) : null;
          // Send what still fits (duplicates cost nothing, so this is at
          // least the room left); always a smaller call than the refused one.
          const fit = Math.min(allowanceOf(refusal), rows.length - 1);
          if (fit > 0) {
            callLimit = fit;
            state.trimmed = true;
            changed();
            return true;
          }
          pause(daily ? "daily" : "cap");
          return false;
        }
        pause("plan");
        return false;
      }
      // Refused outright: a bug in what we sent, not in the network. Count
      // the rows as refused, keep going with the rest.
      report = null;
    }
    if (state.state === "cancelled") {
      // `cancel()` emptied the queue while the call was out; what it stored
      // is simply sent again by a resumed upload, as duplicates.
      return false;
    }

    queue.splice(0, taken);
    queuedHands -= rows.length;
    state.sent += rows.length;
    if (report && callLimit !== null && !aof) {
      // The room left under the cap; spent, the usual size again (the next
      // refusal, if any, says the library is full).
      callLimit -= report.inserted;
      if (callLimit <= 0) {
        callLimit = null;
      }
    }
    if (report) {
      if (aof) {
        state.aof += report.inserted;
      } else {
        state.inserted += report.inserted;
      }
      state.duplicates += report.duplicates;
      state.refused += report.rejected;
      for (const row of report.rows) {
        if (row.status === "rejected") {
          const reason = row.reason ?? "invalid";
          state.refusedReasons[reason] = (state.refusedReasons[reason] ?? 0) + 1;
        }
      }
    } else {
      state.refused += rows.length;
      state.refusedReasons.call = (state.refusedReasons.call ?? 0) + rows.length;
    }
    for (const mark of marks) {
      await applyMark(mark);
    }
    await persistManifest();
    releaseAcks();
    changed();
    return true;
  }

  async function sendFailures(): Promise<void> {
    const batch = failures.splice(0, FAILURES_PER_CALL);
    try {
      const recorded = await api.recordFailures(batch);
      state.failuresRecorded = {
        created: (state.failuresRecorded?.created ?? 0) + recorded.created,
        updated: (state.failuresRecorded?.updated ?? 0) + recorded.updated,
      };
    } catch {
      // The corpus is best effort and must never hold up the user's hands.
    }
  }

  async function pump(): Promise<void> {
    if (running) {
      return;
    }
    running = true;
    try {
      for (;;) {
        if (state.state === "paused" || state.state === "cancelled") {
          break;
        }
        await applyLeadingMarks();
        const hasRows = queue.length > 0;
        let progressed = false;
        if (hasRows) {
          progressed = await sendRows();
          if (!progressed) {
            break;
          }
        }
        if (queue.length === 0 && failures.length > 0) {
          await sendFailures();
          progressed = true;
        }
        if (!progressed) {
          if (closed) {
            state.state = "done";
            state.retryAt = null;
            manifest.finished = true;
            await persistManifest();
            try {
              await store?.remove(manifest.id);
            } catch {
              // Left behind: offered once as resumable, harmless.
            }
            changed();
            options.onDone?.(snapshot());
            break;
          }
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
    } finally {
      running = false;
      settleIdle();
    }
  }

  return {
    addBatch(batch) {
      owed += 1;
      for (const [i, hand] of batch.hands.entries()) {
        queue.push(rowItem(batch.key, hand, batch.standardTexts?.[i] ?? null));
      }
      queuedHands += batch.hands.length;
      state.received += batch.hands.length;
      for (const failure of batch.failures) {
        if (failuresTaken < maxFailures) {
          failures.push(failure);
          failuresTaken += 1;
        }
      }
      queue.push({ kind: "mark", key: batch.key, batches: batch.index + 1 });
      releaseAcks();
      changed();
      poke();
    },

    endSource(key) {
      queue.push({ kind: "mark", key, done: true });
      poke();
    },

    addHands(hands) {
      for (const hand of hands) {
        queue.push(rowItem("", hand, null));
      }
      queuedHands += hands.length;
      state.received += hands.length;
      changed();
      poke();
    },

    close() {
      closed = true;
      poke();
    },

    resume() {
      if (state.state !== "paused") {
        return;
      }
      state.state = "saving";
      state.pauseReason = null;
      // (R6.4) After an upgrade the cap is gone: full calls again.
      state.cap = null;
      state.resetsAt = null;
      callLimit = null;
      changed();
      poke();
    },

    cancel() {
      state.state = "cancelled";
      queue.length = 0;
      queuedHands = 0;
      const resolve = wake;
      wake = null;
      resolve?.();
      changed();
      settleIdle();
    },

    progress: snapshot,

    idle() {
      if (!running && (state.state === "done" || state.state === "paused" || state.state === "cancelled")) {
        return Promise.resolve(snapshot());
      }
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };
}
