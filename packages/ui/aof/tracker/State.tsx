"use client";

/**
 * The tracker's loading, empty or error state: the desktop app's
 * `StateMessage`, in this package so the web shows the same. Empty and error
 * are a dashed box with a role a screen reader announces (`status`, or
 * `alert` for an error); loading is the Rail loader with the words under it.
 */
import type { ReactNode } from "react";

import { RailLoader } from "../../loader/RailLoader";
import styles from "./tracker.module.css";

type StateMessageProps = {
  /** Inside a panel rather than in place of a screen's body: no minimum height. */
  compact?: boolean;
} & ({ kind: "loading"; children: string } | { kind: "empty" | "error"; children: ReactNode });

export function StateMessage({ kind, children, compact = false }: StateMessageProps) {
  const className = `${styles.stateMessage}${compact ? ` ${styles.stateCompact}` : ""}`;
  if (kind === "loading") {
    return (
      <div className={className} data-kind="loading">
        <RailLoader label={children} showLabel size={compact ? "small" : "section"} />
      </div>
    );
  }
  return (
    <div className={`${className} rail-fade`} data-kind={kind} role={kind === "error" ? "alert" : "status"}>
      <p className={styles.stateText}>{children}</p>
    </div>
  );
}
