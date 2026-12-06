/**
 * (AoF tracker AT7) The AoF screen's reads: one answer per key (a stake and
 * table size, a spot), the last one kept while the same key is read again,
 * and the adjustment job (`aof_adjust`: asking starts it when its cache is
 * missing or stale, and stops the job of another key; the `aof-adjust`
 * event carries its progress and its end; a job stopped by
 * `aof_adjust_cancel` or an open poker table ends "stopped", and asking
 * again, on return, starts it again).
 */
import { useEffect, useState } from "react";

import {
  errorText,
  ipc,
  onAofAdjust,
  type AofAdjust,
  type AofAdjustProgress,
  type AofJudged,
  type AofMe,
  type AofPool,
} from "../../lib/ipc";

export interface Loaded<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

/**
 * `load(key)` for `key` (`null`: nothing to read), again whenever `version`
 * changes; while the same key is read again its last answer stays. `load`
 * must be stable (a module function).
 */
export function useLoaded<T>(key: string | null, version: string, load: (key: string) => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ key: string | null; version: string; data: T | null; error: string | null }>({
    key: null,
    version: "",
    data: null,
    error: null,
  });
  useEffect(() => {
    if (key === null) return;
    let live = true;
    load(key).then(
      (data) => {
        if (live) setState({ key, version, data, error: null });
      },
      (error: unknown) => {
        if (live) setState((was) => ({ key, version, data: was.key === key ? was.data : null, error: errorText(error) }));
      },
    );
    return () => {
      live = false;
    };
  }, [key, version, load]);
  const mine = key !== null && state.key === key;
  return {
    data: mine ? state.data : null,
    error: mine ? state.error : null,
    loading: key !== null && (!mine || state.version !== version),
  };
}

/** `stake|size` and back. */
export function sizeKey(stake: string, size: number): string {
  return `${stake}|${size}`;
}

function parts(key: string): string[] {
  return key.split("|");
}

export const loadPool = (key: string): Promise<AofPool> => {
  const [stake, size] = parts(key);
  return ipc.aofPool(stake as string, Number(size));
};

export const loadMeSize = (key: string): Promise<AofMe> => {
  const [stake, size] = parts(key);
  return ipc.aofMe(stake as string, Number(size));
};

export const loadMeAll = (stake: string): Promise<AofMe> => ipc.aofMe(stake, null);

export const loadSpot = (key: string): Promise<AofJudged[]> => {
  const [stake, size, spot] = parts(key);
  return ipc.aofSpotDecisions(stake as string, Number(size), spot ?? "");
};

/** The adjustment at one stake and size, as the screen shows it. */
export type AdjustState =
  | { kind: "idle" }
  | { kind: "ready"; result: AofAdjust }
  /** The job runs: its progress, when it was first heard (the pace), and the result before it. */
  | { kind: "computing"; progress: AofAdjustProgress; since: { at: number; done: number } | null; previous: AofAdjust | null }
  /** Stopped before it ended (cancelled, or a poker table open): nothing kept; asked again on return. */
  | { kind: "stopped"; previous: AofAdjust | null }
  | { kind: "noTable" }
  | { kind: "failed"; reason: string; previous: AofAdjust | null };

/**
 * The adjustment for `key` (`stake|size`; `null`: not now — no table, or a
 * poker table open). Asking starts the job when its cache is missing or
 * stale; its end asks again (and `onDone` reloads what was judged with it).
 * A failed or stopped job is not asked again until `retry`, or until the
 * key comes back (a poker table closed, the screen opened again).
 */
export function useAdjust(key: string | null, version: string, onDone: () => void): [AdjustState, () => void] {
  const [asked, setAsked] = useState(0);
  const [state, setState] = useState<{ key: string | null; value: AdjustState }>({ key: null, value: { kind: "idle" } });

  useEffect(() => {
    if (key === null) return;
    let live = true;
    const [stake, size] = parts(key);
    ipc.aofAdjust(stake as string, Number(size)).then(
      (answer) => {
        if (!live) return;
        setState((was) => {
          const previous = was.key === key ? resultOf(was.value) : null;
          if (answer.state === "ready") return { key, value: { kind: "ready", result: answer.result } };
          if (answer.state === "noTable") return { key, value: { kind: "noTable" } };
          if (answer.state === "stopped") return { key, value: { kind: "stopped", previous: answer.previous ?? previous } };
          return {
            key,
            value: {
              kind: "computing",
              progress: answer.progress,
              since: answer.progress.queued ? null : { at: Date.now(), done: answer.progress.done },
              previous: answer.previous ?? previous,
            },
          };
        });
      },
      (error: unknown) => {
        if (live) setState((was) => ({ key, value: { kind: "failed", reason: errorText(error), previous: was.key === key ? resultOf(was.value) : null } }));
      },
    );
    return () => {
      live = false;
    };
  }, [key, version, asked]);

  useEffect(() => {
    if (key === null) return;
    const [stake, size] = parts(key);
    return onAofAdjust((event) => {
      if (event.stake !== stake || event.players !== Number(size)) return;
      if (event.finished) {
        if (event.cancelled) {
          setState((was) => ({ key, value: { kind: "stopped", previous: was.key === key ? resultOf(was.value) : null } }));
        } else if (event.error !== null) {
          const reason = event.error;
          setState((was) => ({ key, value: { kind: "failed", reason, previous: was.key === key ? resultOf(was.value) : null } }));
        } else {
          setAsked((n) => n + 1);
          onDone();
        }
        return;
      }
      setState((was) => {
        const before = was.key === key && was.value.kind === "computing" ? was.value : null;
        const progress = { done: event.done, total: event.total, queued: event.queued };
        const since = event.queued ? null : (before?.since ?? { at: Date.now(), done: event.done });
        return { key, value: { kind: "computing", progress, since, previous: before?.previous ?? (was.key === key ? resultOf(was.value) : null) } };
      });
    });
  }, [key, onDone]);

  const value = key !== null && state.key === key ? state.value : { kind: "idle" as const };
  return [value, () => setAsked((n) => n + 1)];
}

/** The result to show: the one ready, or the one before the job that runs (or stopped, or failed). */
export function resultOf(state: AdjustState): AofAdjust | null {
  if (state.kind === "ready") return state.result;
  if (state.kind === "computing" || state.kind === "failed" || state.kind === "stopped") return state.previous;
  return null;
}
