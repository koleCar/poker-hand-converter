import type { UiStrings } from "@rail/ui/i18n";
import { analyticsUiEn } from "@rail/ui/strings/analytics.en";
import { analyticsUiHr } from "@rail/ui/strings/analytics.hr";
import { aofUiEn } from "@rail/ui/strings/aof.en";
import { aofUiHr } from "@rail/ui/strings/aof.hr";
import { chartsUiEn } from "@rail/ui/strings/charts.en";
import { chartsUiHr } from "@rail/ui/strings/charts.hr";
import { feedbackUiEn } from "@rail/ui/strings/feedback.en";
import { feedbackUiHr } from "@rail/ui/strings/feedback.hr";
import { handAnalysisUiEn } from "@rail/ui/strings/handAnalysis.en";
import { handAnalysisUiHr } from "@rail/ui/strings/handAnalysis.hr";
import { potKindsUiEn } from "@rail/ui/strings/potKinds.en";
import { potKindsUiHr } from "@rail/ui/strings/potKinds.hr";
import { replayerEn } from "@rail/ui/strings/replayer.en";
import { replayerHr } from "@rail/ui/strings/replayer.hr";
import { reviewUiEn } from "@rail/ui/strings/review.en";
import { reviewUiHr } from "@rail/ui/strings/review.hr";
import { statsUiEn } from "@rail/ui/strings/stats.en";
import { statsUiHr } from "@rail/ui/strings/stats.hr";

import { analysisEn, analysisHr } from "../analysis/sheetWords";
import { en } from "./en";
import { hr } from "./hr";
import { INTL_LOCALE, type Dict, type Locale } from "./types";

/** The package's statistics words in one language (`packages/ui/strings/stats.*.ts`). */
type StatsUi = typeof statsUiEn | typeof statsUiHr;

/**
 * The strings the shared UI package's components read (`packages/ui/i18n.tsx`):
 * the replayer's (R2.7a) and the statistics' (the tile, the table and the
 * win-rate graph, R2.7b) are the package's own dictionaries
 * (`packages/ui/strings/`, the words the web shows); the close label and the
 * graph's "not enough hands" (the web's says "keep uploading") come from this
 * app's dictionaries. Built once per language; `I18nProvider` mounts them.
 */
function uiStrings(
  locale: Locale,
  dict: Dict,
  replayer: UiStrings["replayer"],
  stats: StatsUi,
  review: UiStrings["review"],
  charts: UiStrings["charts"],
  feedback: UiStrings["feedback"],
  potKinds: UiStrings["potKinds"],
  analytics: UiStrings["analytics"],
  handAnalysis: UiStrings["handAnalysis"],
): UiStrings {
  return {
    intlLocale: INTL_LOCALE[locale],
    closeNamed: dict.ui.closeNamed,
    dismissNotice: dict.ui.dismissNotice,
    replayer,
    statTable: { ...stats.table, sampleOnly: stats.sampleOnly },
    statTip: stats.tip,
    winrateGraph: {
      ...stats.graph,
      notEnough: dict.reports.graph.notEnough,
      hands: stats.hands,
      bb: stats.bb,
    },
    hands: dict.hands,
    reports: dict.reports,
    players: dict.players,
    // The session review (R5.1) is web-only until the analysis comes to the app (R5.4).
    review,
    // The user's own charts (R5.3) likewise, until R5.4.
    charts,
    feedback,
    potKinds,
    analytics,
    // One hand's analysis: the package's words and the web's analysis sheet's (`analysis/sheetWords.ts`).
    handAnalysis,
    // All-in or Fold (the web's /admin/aof, `@rail/ui/aof/AofScreen`, the section's Tables tab): the package's
    // words; a refusal says what the app says of it (admins and approved Pro accounts see it), not "Admins only".
    aof: { ...(locale === "hr" ? aofUiHr : aofUiEn), denied: dict.aof.notAllowed },
    // The tracker (Pool, Adjust, Me): the package's words, the same object as this app's `t.aof`.
    aofTracker: dict.aof,
  };
}

export const UI_STRINGS: Record<Locale, UiStrings> = {
  en: uiStrings("en", en, replayerEn, statsUiEn, reviewUiEn, chartsUiEn, feedbackUiEn, potKindsUiEn, analyticsUiEn, {
    ...handAnalysisUiEn,
    words: analysisEn,
  }),
  hr: uiStrings("hr", hr, replayerHr, statsUiHr, reviewUiHr, chartsUiHr, feedbackUiHr, potKindsUiHr, analyticsUiHr, {
    ...handAnalysisUiHr,
    words: analysisHr,
  }),
};
