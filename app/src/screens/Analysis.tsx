/**
 * Analysis (R5.4): the web's analysis in the app, over the local store and
 * offline. Its sections are the shared package's screens with the app's
 * sources - Analytics (docs/ANALYTICS.md, `analysis/AnalyticsTab.tsx`, the
 * default) and the top leaks - and one hand's decision-by-decision grades,
 * reached from Hands and from the lists. Above them, the background run's
 * status (how far it is, why it waits) with Pause / Resume.
 *
 * An analysis screen (A10): `duringPlay.ts` classifies the route, so the
 * shell shows "not during play" in its place while a poker table is open,
 * and the sidebar and the palette leave it out; the shared screens are also
 * told (`hiddenDuringPlay`: they read nothing).
 *
 * Every section shows the kind of game chosen in the sidebar
 * (`lib/gameKind.ts`); none has a Cash | Tournaments switch of its own.
 *
 * The Hand review tab (#425, the review of every hand of the filter row)
 * went on 2026-11-30: Analytics covers it and is the first tab now.
 */
import { BombPotsTab, MultiwayTab } from "./analysis/PotKinds";
import { useEffect, useState, type ReactNode } from "react";

import { StateMessage } from "../components/StateMessage";
import { useT } from "../i18n";
import { onAnalysisRows, useAnalysisStatus } from "../analysis/service";
import { hiddenDuringPlay } from "../lib/duringPlay";
import { inApp } from "../lib/ipc";
import { replaceParam, screenHref, useRouteParam } from "../lib/router";
import { useTablesOpen } from "../lib/useTablesOpen";
import { AnalysisStatus, ShowAnalysisProgress } from "./analysis/AnalysisStatus";
import { AnalyticsTab } from "./analysis/AnalyticsTab";
import { useProgressHidden } from "./analysis/progressHidden";
import { allAnalysed } from "./analysis/status";
import styles from "./analysis/Analysis.module.css";
import { HandAnalysis } from "./analysis/HandAnalysis";
import { TopLeaks } from "./analysis/TopLeaks";
import { ANALYSIS_TABS, parseView, tabOf, viewParam, type AnalysisView } from "./analysis/view";

export function Analysis() {
  const view = parseView(useRouteParam());
  // Another section (a tab, a hand's grades) fades in, as another screen does.
  return (
    <div key={view.kind} className="rail-fade">
      <AnalysisSection view={view} />
    </div>
  );
}

function AnalysisSection({ view }: { view: AnalysisView }) {
  const t = useT();
  const tablesOpen = useTablesOpen();
  const hidden = hiddenDuringPlay("analysis", tablesOpen);
  const reload = useRowsWritten();

  if (!inApp) {
    return <StateMessage kind="empty">{t.analysis.unavailable}</StateMessage>;
  }
  if (view.kind === "hand") {
    return <HandAnalysis handKey={view.key} actionIndex={view.actionIndex} back={view.back} />;
  }
  const nav = (end?: ReactNode) => <AnalysisNav current={tabOf(view)} end={end} />;
  if (view.kind === "bomb") {
    return (
      <div>
        <h1 className={styles.visuallyHidden}>{t.analysis.tabs.bomb}</h1>
        {nav()}
        <BombPotsTab hidden={hidden} reload={reload} />
      </div>
    );
  }
  if (view.kind === "multiway") {
    return (
      <div>
        <h1 className={styles.visuallyHidden}>{t.analysis.tabs.multiway}</h1>
        {nav()}
        <MultiwayTab hidden={hidden} reload={reload} spots={hidden ? null : <MultiwaySpots reload={reload} />} />
      </div>
    );
  }
  if (view.kind === "leaks") {
    return (
      <div>
        <h1 className={styles.visuallyHidden}>{t.analysis.tabs.leaks}</h1>
        {nav()}
        {hidden ? null : (
          <TopLeaks
            hidden={hidden}
            reload={reload}
            potKind="hu"
            period={view.period}
            onPeriod={(period) => replaceParam("analysis", viewParam({ kind: "leaks", period }))}
          />
        )}
      </div>
    );
  }
  return hidden ? nav() : <AnalyticsTab view={view.view} stat={view.stat} nav={nav()} />;
}

/** The multiway spots ranked among themselves (analysis/45): the top leaks with `potKind: "mw"`. */
function MultiwaySpots({ reload }: { reload: number }) {
  const [period, setPeriod] = useState<"30d" | "all">("all");
  return <TopLeaks hidden={false} reload={reload} period={period} potKind="mw" onPeriod={setPeriod} />;
}

/** A new value each time the background run writes rows: the screens read again. */
function useRowsWritten(): number {
  const [count, setCount] = useState(0);
  useEffect(() => onAnalysisRows(() => setCount((n) => n + 1)), []);
  return count;
}

/**
 * The header row (2026-11-07): the sections' tabs on the left, the
 * section's own controls on the right; the run's status under it, or
 * (hidden, 2026-11-18) the button that shows it again at the row's end.
 */
function AnalysisNav({ current, end }: { current: AnalysisView["kind"]; end?: ReactNode }) {
  const t = useT();
  // Every hand analysed (#425): no line, and nothing to show again.
  const done = allAnalysed(useAnalysisStatus());
  const progressHidden = useProgressHidden();
  const showAgain = progressHidden && !done;
  return (
    <div className={styles.nav}>
      <div className={styles.navRow}>
        <nav className={styles.tabs} aria-label={t.analysis.tabsLabel}>
          {ANALYSIS_TABS.map((tab) => (
            <a
              key={tab}
              className={styles.tab}
              href={screenHref("analysis", tab)}
              aria-current={tab === current ? "page" : undefined}
            >
              {t.analysis.tabs[tab]}
            </a>
          ))}
        </nav>
        {end || showAgain ? (
          <div className={styles.navEnd}>
            {end}
            {showAgain ? <ShowAnalysisProgress /> : null}
          </div>
        ) : null}
      </div>
      {progressHidden || done ? null : <AnalysisStatus />}
    </div>
  );
}
