/**
 * The Trainer's host in the app: the words of the app's language, a trainer
 * worker of its own (`worker.ts`) whose flop library files come through Rust,
 * "For you" read from the local store's leak rows (the same sums the top
 * leaks card ranks, `lib/leaksSource.ts`, grouped into focus areas as the
 * web groups them), and the training sessions: their names and settings in
 * the account (`trainer_sessions_list` / `trainer_session_save`, Rust), so
 * every computer signed in lists the same ones, their answers on this
 * computer (`syncedSessionStore`); the last one opened opens again with the
 * Trainer.
 * Every graded spot answer also goes to the account (`outbox.ts`).
 * "Look up in Solver" (#420) opens the Solver tab at the spot; the Trainer
 * keeps the session's table as it was, so going back continues there.
 */
import { createElement, useEffect, useMemo } from "react";

import { fetchOutcomeOfError } from "../analysis/workerClient";
import type { FetchOutcome } from "../analysis/worker";
import { useLocale } from "../i18n";
import { INTL_LOCALE } from "../i18n/types";
import type { GameKind } from "@rail/ui/hands/gameKind";
import { fetchTopLeaks } from "../lib/leaksSource";
import { errorText, inApp, ipc, onAccountChanged } from "../lib/ipc";
import { handAnalysisOf } from "../analysis/service";
import { go, screenHref } from "../lib/router";
import { spotParam } from "../solver/param";
import { viewParam } from "../screens/analysis/view";
import type { PhfHand } from "@rail/ui/model/phf";
import { enqueue, flushOutbox } from "./outbox";
import {
  focusAreas,
  trainerResultRow,
  accountSessionsOf,
  syncedSessionStore,
  type SessionDirectory,
  parseSettings,
  trainerEn,
  trainerHr,
  type FocusState,
  type GradedAnswer,
  type KeptAnswer,
  type RangeView,
  type PlayedHand,
  type PlayOptions,
  type PlayStep,
  type TrainerHost,
  type TrainerSettings,
  type TrainerSpot,
  type TrainingRequest,
  type TrainingResponse,
} from "./door";
import type { TrainerWorkerRequest, TrainerWorkerResponse } from "./worker";
import { TrainerHistory as HistoryPanel } from "./History";

const STORAGE_KEY = "rail.trainer.settings";

export function storedSettings(): TrainerSettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return parseSettings(raw ? (JSON.parse(raw) as Record<string, unknown>) : null);
  } catch {
    return parseSettings(null);
  }
}

const SESSION_KEY = "rail.trainer.lastSession";
/** The sessions' names and settings in the account; outside the app (no Rust) there is none and the list is this computer's. */
const accountSessions: SessionDirectory = {
  async list() {
    if (!inApp) throw new Error("unavailable");
    return accountSessionsOf(await ipc.trainerSessionsList());
  },
  async save(session) {
    if (!inApp) throw new Error("unavailable");
    await ipc.trainerSessionSave({ id: session.id, name: session.name, settings: session.fields, archived: session.archived });
  },
};
/** The sessions: one store for the window's life. */
const sessions = syncedSessionStore(accountSessions);

function lastSession(): string | null {
  try {
    return window.localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function keepSession(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(SESSION_KEY, id);
    else window.localStorage.removeItem(SESSION_KEY);
  } catch {
    // A webview without storage: the list opens next time.
  }
}

async function libraryFile(path: string): Promise<FetchOutcome> {
  try {
    return { kind: "bytes", bytes: await ipc.flopLibraryFile(path) };
  } catch (error) {
    return fetchOutcomeOfError(errorText(error));
  }
}

let worker: Worker | null = null;
let sequence = 0;
const pending = new Map<number, (response: TrainingResponse) => void>();

function trainerWorker(): Worker {
  if (worker) return worker;
  const made = new Worker(new URL("./worker.entry.ts", import.meta.url), { type: "module", name: "rail-trainer" });
  made.onmessage = (event: MessageEvent<TrainerWorkerResponse>) => {
    const message = event.data;
    if (message.type === "fetch") {
      // Outside the app there is no Rust to read the file: the flop is graded without the library.
      const outcome: Promise<FetchOutcome> = inApp ? libraryFile(message.path) : Promise.resolve({ kind: "offline" });
      void outcome.then((answer) => {
        const reply: TrainerWorkerRequest = { type: "fetched", reqId: message.reqId, outcome: answer };
        made.postMessage(reply, answer.kind === "bytes" ? [answer.bytes] : []);
      });
      return;
    }
    const resolve = pending.get(message.jobId);
    pending.delete(message.jobId);
    resolve?.(message);
  };
  worker = made;
  return made;
}

/** A job without its id: the id is given here. */
type Job = TrainingRequest extends infer R ? (R extends { jobId: number } ? Omit<R, "jobId"> : never) : never;

function ask(job: Job): Promise<TrainingResponse> {
  sequence += 1;
  const jobId = sequence;
  return new Promise((resolve) => {
    pending.set(jobId, resolve);
    trainerWorker().postMessage({ ...job, jobId } as TrainingRequest);
  });
}

async function deal(request: Parameters<TrainerHost["deal"]>[0], seed: number): Promise<TrainerSpot | null> {
  const response = await ask({ type: request.kind, options: request.options, seed } as Job);
  if (response.type === "error") throw new Error(response.message);
  return response.type === "spot" ? response.spot : null;
}

async function grade(spot: TrainerSpot, menuIndex: number): Promise<GradedAnswer> {
  const response = await ask({ type: "answer", spot, menuIndex });
  if (response.type === "error") throw new Error(response.message);
  if (response.type !== "graded") throw new Error(`unexpected ${response.type} from the trainer`);
  return { hand: response.hand, actionIndex: response.actionIndex, decision: response.decision, study: response.study ?? null };
}

async function playStart(options: PlayOptions, seed: number): Promise<PlayStep | null> {
  const response = await ask({ type: "play-start", options, seed });
  if (response.type === "error") throw new Error(response.message);
  return response.type === "play" ? response.step : null;
}

async function playGrade(step: PlayStep, menuIndex: number): Promise<GradedAnswer> {
  const response = await ask({ type: "play-grade", step, menuIndex });
  if (response.type === "error") throw new Error(response.message);
  if (response.type !== "graded") throw new Error(`unexpected ${response.type} from the trainer`);
  return { hand: response.hand, actionIndex: response.actionIndex, decision: response.decision, study: null };
}

async function playAnswer(step: PlayStep, menuIndex: number): Promise<PlayStep | null> {
  const response = await ask({ type: "play-answer", step, menuIndex });
  if (response.type === "error") throw new Error(response.message);
  return response.type === "play" ? response.step : null;
}

async function range(spot: TrainerSpot): Promise<RangeView | null> {
  const response = await ask({ type: "range", spot });
  if (response.type === "error") throw new Error(response.message);
  return response.type === "range" ? response.view : null;
}

/**
 * "Look up in Solver" (#420): the Solver tab at the spot, as the replayer's
 * "Open in Solver" opens a hand's (`solver/param.ts`: a link with the hero's
 * cards, read afresh even with the tab open). False when it has no spot.
 */
async function openSolver(spot: TrainerSpot): Promise<boolean> {
  const response = await ask({ type: "solver", spot });
  if (response.type === "error") throw new Error(response.message);
  const link = response.type === "solver" ? response.link : null;
  if (!link) return false;
  const query = new URLSearchParams(
    spotParam(
      { set: link.set, line: link.line, flop: link.flop, node: null, turn: null, path: link.path, walk: link.walk },
      { cards: link.cards ?? spot.cards.join(""), position: spot.hero },
    ),
  );
  if (link.approx) query.set("approx", link.approx);
  go("solver", query.toString());
  return true;
}

async function playRange(step: PlayStep): Promise<RangeView | null> {
  const response = await ask({ type: "play-range", step });
  if (response.type === "error") throw new Error(response.message);
  return response.type === "range" ? response.view : null;
}

/** The app's answer history (T4): the last answers, on this computer. */
const HISTORY_KEY = "rail.trainer.history";
export const HISTORY_MAX = 200;
const historyListeners = new Set<() => void>();

export function readHistory(): KeptAnswer[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(HISTORY_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? (raw as KeptAnswer[]).filter((a) => a && typeof a.grade === "string").slice(0, HISTORY_MAX) : [];
  } catch {
    return [];
  }
}

function keep(answer: KeptAnswer): void {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify([answer, ...readHistory()].slice(0, HISTORY_MAX)));
  } catch {
    // A webview without storage: no history.
  }
  historyListeners.forEach((listener) => listener());
}

export function onHistory(listener: () => void): () => void {
  historyListeners.add(listener);
  return () => historyListeners.delete(listener);
}

/**
 * "Play it ▸" from Analytics: the hand from the store and its analysis (the
 * stored row at the app's version, else analysed now, as the hand view does).
 */
async function played(handKey: string): Promise<PlayedHand | null> {
  if (!inApp) return null;
  const json = await ipc.handPhf(handKey);
  if (json === null) return null;
  const phf = JSON.parse(json) as PhfHand;
  const got = await handAnalysisOf(handKey, phf);
  return got ? { phf, decisions: got.analysis.decisions } : null;
}

/** "For you" from the store: every analysed hand of one kind of game, grouped into focus areas. */
async function focus(kind: GameKind | null): Promise<FocusState> {
  if (!inApp) return { status: "signed-out" };
  const report = await fetchTopLeaks({ gameKind: kind ?? "cash" }, "all");
  return { status: "ready", areas: focusAreas(report.sample.rows, report.sample.hands) };
}

export function useAppTrainerHost(kind: GameKind | null): TrainerHost {
  const locale = useLocale();
  return useMemo<TrainerHost>(
    () => ({
      t: locale === "hr" ? trainerHr : trainerEn,
      locale: INTL_LOCALE[locale],
      deal,
      grade,
      playStart,
      playGrade,
      playAnswer,
      range,
      playRange,
      kept: keep,
      // Every graded spot answer goes to the account (the outbox keeps it until it is kept).
      record: (spot, answer, handClass) => {
        const row = trainerResultRow(spot, answer, handClass);
        if (!row) return;
        enqueue({
          mode: row.mode,
          family: row.family,
          spot: row.spot.slice(0, 200),
          position: row.position,
          hand_class: row.handClass,
          grade: row.grade,
          ev_loss_bb: row.evLossBb,
          ev_loss_pot: Number.isFinite(row.evLossPot) ? row.evLossPot : 1,
          score: row.score,
        });
        void flushOutbox();
      },
      aside: createElement(HistoryPanel),
      focus: () => focus(kind),
      sessions,
      initialSession: lastSession(),
      onSession: keepSession,
      played,
      // The bar's way back: the stat's drill-down in Analytics (a section of Analysis).
      analyticsHref: (stat) => screenHref("analysis", viewParam({ kind: "stats", view: "overview", stat })),
      solver: openSolver,
    }),
    [locale, kind],
  );
}

/** Answers waiting from earlier go when the Trainer opens and when the account signs in. */
export function useOutboxFlush(): void {
  useEffect(() => {
    void flushOutbox();
    return onAccountChanged(() => void flushOutbox());
  }, []);
}
