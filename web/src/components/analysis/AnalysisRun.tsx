/**
 * The analysis run on the web, as one compact status on the Analysis tab row
 * (the desktop app shows its background run's status under its tabs; on the
 * web the run is this browser tab's, `runAnalysis`, a Web Worker).
 *
 * It lived on the Overview until 2026-11-30; with the Overview gone it sits
 * beside every Analysis tab. The run is the page's, not a tab's: it keeps
 * going while the reader moves between the tabs (module state, like
 * `analysisKind.ts`'s), and a tab reads again when it ends
 * (`useAnalysisRunGeneration`).
 *
 * It does not start itself on a large job: a first analysis of a 5,000-hand
 * library downloads tens of megabytes, which is a button press, not a side
 * effect of opening a page. A handful of new hands (`AUTO_RUN_LIMIT`) is
 * caught up quietly, the way statistics catch up after an upload. A version
 * change is announced, with the button, rather than run behind the reader's
 * back.
 */

"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ANALYSIS_VERSION } from "../../lib/analysis/types";
import { useAuth } from "../../lib/auth";
import { fetchAnalysisCoverage, isDatabaseConfigured, runAnalysis, type AnalysisCoverage, type AnalysisProgress } from "../../lib/db";
import { useDict } from "../../lib/i18n/client";
import styles from "./ui/an.module.css";

/** At most this many new hands are analysed without asking. */
const AUTO_RUN_LIMIT = 300;
/** "Start with your most recent hands" (A5a): offered when more than the smallest of these are behind. */
const RECENT_CHOICES = [200, 500, 1000] as const;

type RunState =
  | { status: "idle" }
  | { status: "running"; progress: AnalysisProgress; target: number }
  | { status: "done" }
  | { status: "stopped" }
  | { status: "error"; message: string };

interface Store {
  user: string | null;
  coverage: AnalysisCoverage | null;
  run: RunState;
  /** Bumped when a run ends: the tabs read again. */
  generation: number;
  autoRan: boolean;
}

let store: Store = { user: null, coverage: null, run: { status: "idle" }, generation: 0, autoRan: false };
let abort: AbortController | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<Store>) {
  store = { ...store, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => store;
const serverSnapshot = () => store;

async function readCoverage(user: string): Promise<AnalysisCoverage | null> {
  try {
    const coverage = await fetchAnalysisCoverage();
    if (store.user === user) set({ coverage });
    return coverage;
  } catch {
    // The tabs say what is wrong with the database; the status stays quiet.
    return null;
  }
}

async function start(user: string, behind: number, recent?: number) {
  abort?.abort();
  const controller = new AbortController();
  abort = controller;
  const target = recent !== undefined ? Math.min(recent, behind) : behind;
  set({ run: { status: "running", progress: { processed: 0, saved: 0, failed: 0, pruned: 0 }, target } });
  try {
    await runAnalysis(
      (progress) => {
        if (abort === controller) set({ run: { status: "running", progress, target } });
      },
      controller.signal,
      { target, recent },
    );
    if (abort === controller) set({ run: controller.signal.aborted ? { status: "stopped" } : { status: "done" } });
  } catch (error) {
    if (abort === controller) set({ run: { status: "error", message: error instanceof Error ? error.message : String(error) } });
  } finally {
    if (abort === controller) {
      abort = null;
      await readCoverage(user);
      set({ generation: store.generation + 1 });
    }
  }
}

/** Bumped each time a run ends: add it to a tab's read key so the tab reads the new grades. */
export function useAnalysisRunGeneration(): number {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot).generation;
}

/** The status, for the tab row's `status` slot. Reads the coverage once a page (and after an upload). */
export function AnalysisRunStatus({ refreshToken = 0 }: { refreshToken?: number }) {
  const auth = useAuth();
  const user = isDatabaseConfigured && auth.isSignedIn ? (auth.user?.id ?? null) : null;
  const { coverage, run, user: storeUser } = useSyncExternalStore(subscribe, snapshot, serverSnapshot);

  useEffect(() => {
    if (!user) return;
    if (store.user !== user) {
      abort?.abort();
      abort = null;
      set({ user, coverage: null, run: { status: "idle" }, autoRan: false });
    }
    if (store.run.status === "running") return;
    void readCoverage(user).then((next) => {
      if (!next || store.autoRan || store.run.status === "running" || store.user !== user) return;
      // New uploads since the last run, on a library analysed before at this version: catch up without asking.
      if (next.missing > 0 && next.missing <= AUTO_RUN_LIMIT && next.atVersion > 0 && next.stale === 0) {
        set({ autoRan: true });
        void start(user, next.missing);
      }
    });
  }, [user, refreshToken]);

  if (!user || !coverage || storeUser !== user) return null;
  return <RunView coverage={coverage} run={run} onRun={(behind, recent) => void start(user, behind, recent)} onStop={() => abort?.abort()} />;
}

function RunView({
  coverage,
  run,
  onRun,
  onStop,
}: {
  coverage: AnalysisCoverage;
  run: RunState;
  onRun: (behind: number, recent?: number) => void;
  onStop: () => void;
}) {
  const t = useDict().analysis.ui.run;
  const behind = coverage.missing + coverage.stale;
  const choices = RECENT_CHOICES.filter((count) => count < behind);
  // "" is the whole library; a number, the most recent that many hands.
  const [scope, setScope] = useState<string>("");
  const recent = scope === "" ? undefined : Number(scope);

  if (run.status === "running") {
    const eta = run.progress.etaSeconds;
    return (
      <span className={styles.status} role="status" aria-live="polite">
        <span className={styles.spinner} aria-hidden="true" />
        {t.running(run.progress.processed, run.target)}
        {eta !== null && eta !== undefined ? ` ${t.eta(eta)}` : ""}
        <span className={styles.runBar} aria-hidden="true">
          <i style={{ inlineSize: `${run.target > 0 ? Math.min(100, (run.progress.processed / run.target) * 100) : 0}%` }} />
        </span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onStop}>
          {t.stop}
        </button>
      </span>
    );
  }
  if (run.status === "error") {
    return (
      <span className={`${styles.status} ${styles.neg}`} role="alert" title={run.message}>
        {t.failed}
        {behind > 0 ? (
          <button type="button" className="btn btn--sm" onClick={() => onRun(behind, recent)}>
            {t.analyse}
          </button>
        ) : null}
      </span>
    );
  }
  if (behind === 0) return null;
  return (
    <span className={styles.status} title={coverage.stale > 0 ? t.versionChanged(coverage.stale, ANALYSIS_VERSION) : undefined}>
      {coverage.stale > 0 ? t.stale(coverage.stale) : t.behind(coverage.missing)}
      {choices.length > 0 ? (
        <label className={styles.dd}>
          <select aria-label={t.scopeLabel} value={scope} onChange={(event) => setScope(event.target.value)}>
            <option value="">{t.all}</option>
            {choices.map((count) => (
              <option key={count} value={String(count)}>
                {t.recent(count)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <button type="button" className="btn btn--primary btn--sm" onClick={() => onRun(behind, recent)}>
        {coverage.stale > 0 ? t.update : t.analyse}
      </button>
    </span>
  );
}
