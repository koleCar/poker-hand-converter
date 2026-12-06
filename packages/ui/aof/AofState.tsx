"use client";

/**
 * The view's quiet states: a line of text ("Admins only", "Not in this table
 * set"), and a load failure with its reason and a retry. The same markup and
 * look as the web's admin pages (`AdminError`, `admin.module.css` `.state`),
 * so `/admin/aof` looks as it did before the move.
 */

import type { ReactNode } from "react";
import { useUiStrings } from "../i18n";
import type { AofSource } from "./source";
import styles from "./aof.module.css";

export function AofNote({ children }: { children: ReactNode }) {
  return <p className={styles.state}>{children}</p>;
}

/** A load failure: "Admins only" on a refusal, else the reason and a retry. */
export function AofError({ denied, reason, onRetry }: { denied: boolean; reason: string; onRetry: () => void }) {
  const t = useUiStrings().aof;
  if (denied) return <AofNote>{t.denied}</AofNote>;
  return (
    <div className={styles.state}>
      <p>{t.error(reason)}</p>
      <button type="button" className="btn btn--sm" onClick={onRetry}>
        {t.retry}
      </button>
    </div>
  );
}

/** An error as a failed load, refused or not by the source's own test. */
export function failure(error: unknown, source: AofSource) {
  return {
    status: "error" as const,
    denied: source.isDenied?.(error) ?? false,
    reason: error instanceof Error ? error.message : String(error),
  };
}
