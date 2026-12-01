import type { ReactNode } from "react";
import styles from "../analysis/analysisLayout.module.css";

/**
 * The Trainer (`/trainer`, a top-level tab since 2026-11-30, as in the
 * desktop app) keeps the Analysis screens' phone-width type scale: it was a
 * section of Analysis and draws the same parts.
 */
export default function TrainerLayout({ children }: { children: ReactNode }) {
  return <div className={styles.root}>{children}</div>;
}
