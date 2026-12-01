/**
 * The Analysis tab's own navigation: the desktop app's tabs, in its order and
 * with its names (`app/src/screens/analysis/view.ts` ANALYSIS_TABS; CLAUDE.md
 * "The web follows the app"): Analytics, Top leaks, Multiway ≈, Bomb pots ≈.
 * The screen's own tools (filters, switches) sit on the same row.
 *
 * Overview, Sessions, Trends and Reports went on 2026-11-30 with the app's
 * Hand review tab (their addresses redirect to Analytics, `next.config.ts`);
 * the Trainer is a top-level tab (`/trainer`), and the chart browser and the
 * concept library are pages of their own, reached from their links.
 *
 * On a phone the tabs are one row that scrolls sideways (an.module.css);
 * nothing is hidden behind a "More".
 */

"use client";

import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { useDict } from "../../lib/i18n/client";
import { paths } from "../../lib/routes";
import { AnalysisRunStatus } from "./AnalysisRun";
import styles from "./ui/an.module.css";

/** The app's Analysis tabs (`ANALYSIS_TABS`), Analytics first: the default. */
export const ANALYSIS_TABS = ["stats", "leaks", "multiway", "bomb"] as const;
export type AnalysisSection = (typeof ANALYSIS_TABS)[number];

const HREF: Record<AnalysisSection, () => string> = {
  stats: paths.analysisStats,
  leaks: () => paths.analysisLeaks(),
  multiway: paths.analysisMultiway,
  bomb: paths.analysisBomb,
};

/**
 * `children` are the screen's tools; after them, the analysis run's status
 * and button (`AnalysisRun.tsx`; `run={false}` in a loading skeleton), on its
 * own line on a phone (where the tools scroll sideways in one row).
 */
export function AnalysisNav({ current, children, run = true }: { current: AnalysisSection; children?: ReactNode; run?: boolean }) {
  const t = useDict().analysis.ui.nav;
  const navRef = useRef<HTMLElement>(null);
  // On a phone the row scrolls: bring the lit tab into view (no-op when nothing overflows).
  useEffect(() => {
    const nav = navRef.current;
    const lit = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !lit || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollLeft = lit.offsetLeft - nav.offsetLeft - (nav.clientWidth - lit.offsetWidth) / 2;
  }, [current]);
  return (
    <div className={`${styles.sub} ${styles.navRow}`}>
      <nav ref={navRef} className={styles.tabs} aria-label={t.label}>
        {ANALYSIS_TABS.map((id) => (
          <Link
            key={id}
            href={HREF[id]()}
            className={`${styles.tab} ${current === id ? styles.tabOn : ""}`}
            aria-current={current === id ? "page" : undefined}
          >
            {t[id]}
          </Link>
        ))}
      </nav>
      <ToolsEnd status={run ? <AnalysisRunStatus /> : null}>{children}</ToolsEnd>
    </div>
  );
}

/**
 * The same row without the tabs, for a screen that has tools but no Analysis
 * tabs above it (the Trainer's drills, the study plan).
 */
export function ToolRow({ children, status }: { children?: ReactNode; status?: ReactNode }) {
  if (!children && !status) return null;
  return (
    <div className={`${styles.sub} ${styles.navRow}`}>
      <ToolsEnd status={status}>{children}</ToolsEnd>
    </div>
  );
}

function ToolsEnd({ children, status }: { children?: ReactNode; status?: ReactNode }) {
  if (!children && !status) return null;
  return (
    <>
      <span className={styles.grow} />
      {children ? <div className={styles.tools}>{children}</div> : null}
      {status ? <div className={styles.navStatus}>{status}</div> : null}
    </>
  );
}
