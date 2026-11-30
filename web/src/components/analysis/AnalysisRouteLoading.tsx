"use client";

import { useDict } from "../../lib/i18n/client";
import { AppFrame } from "../shell/AppFrame";
import { AnalysisNav, type AnalysisSection } from "./AnalysisNav";
import styles from "./ui/an.module.css";
import { ChartsSkeleton, LeaksTabSkeleton, PlanSkeleton, SkStatus, TrainSkeleton } from "./ui/Skeleton";

/** An Analysis tab, the chart browser, or the Trainer's two pages (the trainer and the study plan). */
type LoadingSection = AnalysisSection | "charts" | "train" | "plan";

/**
 * What the Analysis tabs' `loading.tsx` boundaries render: the shell with the
 * Analysis tab lit, the Analysis sub-tabs with this one lit, and this tab's own
 * skeleton, the same one the tab draws while its first read is out. The wait
 * for the route and the wait for the data then read as one, and the page
 * never jumps from a centred mark to a full screen. The chart browser and the
 * Trainer's pages are not Analysis tabs: their skeleton has no sub-tabs, and
 * the Trainer's lights its own shell tab.
 *
 * The frame never holds for the plan (`feature={null}`), as in `RouteLoading`;
 * the screen's own frame does when it arrives.
 */
export function AnalysisRouteLoading({ section }: { section: LoadingSection }) {
  const en = useDict().loading.route;
  if (section === "train" || section === "plan") {
    return (
      <AppFrame tab="trainer" feature={null}>
        {() => (
          <div className="stats">
            <SkStatus label={en.trainer}>{section === "plan" ? <PlanSkeleton /> : <TrainSkeleton />}</SkStatus>
          </div>
        )}
      </AppFrame>
    );
  }
  return (
    <AppFrame tab="analysis" feature={null}>
      {() =>
        section === "charts" ? (
          <div className={styles.page}>
            <SkStatus label={en.analysis}>
              <ChartsSkeleton />
            </SkStatus>
          </div>
        ) : (
          <div className="stats">
            <AnalysisNav current={section} run={false} />
            <SkStatus label={en.analysis}>
              <LeaksTabSkeleton filters={section === "stats"} />
            </SkStatus>
          </div>
        )
      }
    </AppFrame>
  );
}
