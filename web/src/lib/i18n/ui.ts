import { potKindsUiEn } from "@rail/ui/strings/potKinds.en";
import { potKindsUiHr } from "@rail/ui/strings/potKinds.hr";
import { analyticsUiEn } from "@rail/ui/strings/analytics.en";
import { analyticsUiHr } from "@rail/ui/strings/analytics.hr";
import type { UiStrings } from "@rail/ui/i18n";
import { aofUiEn } from "@rail/ui/strings/aof.en";
import { aofUiHr } from "@rail/ui/strings/aof.hr";
import { aofTrackerUiEn } from "@rail/ui/strings/aofTracker.en";
import { aofTrackerUiHr } from "@rail/ui/strings/aofTracker.hr";
import { chartsUiEn } from "@rail/ui/strings/charts.en";
import { chartsUiHr } from "@rail/ui/strings/charts.hr";
import { feedbackUiEn } from "@rail/ui/strings/feedback.en";
import { feedbackUiHr } from "@rail/ui/strings/feedback.hr";
import { handsUiEn } from "@rail/ui/strings/hands.en";
import { handsUiHr } from "@rail/ui/strings/hands.hr";
import { handAnalysisUiEn } from "@rail/ui/strings/handAnalysis.en";
import { handAnalysisUiHr } from "@rail/ui/strings/handAnalysis.hr";
import { playersUiEn } from "@rail/ui/strings/players.en";
import { playersUiHr } from "@rail/ui/strings/players.hr";
import { reportsUiEn } from "@rail/ui/strings/reports.en";
import { reportsUiHr } from "@rail/ui/strings/reports.hr";
import { reviewUiEn } from "@rail/ui/strings/review.en";
import { reviewUiHr } from "@rail/ui/strings/review.hr";
import { statsUiEn } from "@rail/ui/strings/stats.en";
import { statsUiHr } from "@rail/ui/strings/stats.hr";
import { DICTIONARIES, INTL_LOCALE } from "./dictionaries";
import type { Locale } from "./types";

/**
 * The strings the shared UI package's components read (`packages/ui/i18n.tsx`,
 * R2.6), cut from this site's dictionaries: the replayer's words, the
 * statistic tile's and table's, the win-rate graph's (R2.7b), and the
 * overlays' close label; the Hands screen's words (R4.5b) are the package's
 * own dictionaries (`strings/hands.{en,hr}.ts`), as the app's are, and so are
 * Reports' (R4.5c), the session review's (R5.1) and the user's charts' (R5.3). Same objects as
 * `DICTIONARIES`, built once per language, so a component that memoises on
 * them sees the same identity it always did. `I18nProvider` mounts them.
 *
 * Typed against the package's interfaces: a key the package needs and a
 * dictionary lacks is an error here.
 */
function uiStrings(locale: Locale): UiStrings {
  const dict = DICTIONARIES[locale];
  return {
    intlLocale: INTL_LOCALE[locale],
    closeNamed: dict.chrome.closeNamed,
    dismissNotice: dict.chrome.dismissNotice,
    replayer: dict.replayer,
    statTable: { ...dict.stats.table, sampleOnly: dict.stats.hud.sample },
    statTip: locale === "hr" ? statsUiHr.tip : statsUiEn.tip,
    winrateGraph: {
      ...dict.stats.graph,
      hands: dict.stats.common.hands,
      bb: dict.stats.common.bb,
    },
    hands: locale === "hr" ? handsUiHr : handsUiEn,
    reports: locale === "hr" ? reportsUiHr : reportsUiEn,
    players: locale === "hr" ? playersUiHr : playersUiEn,
    review: locale === "hr" ? reviewUiHr : reviewUiEn,
    charts: locale === "hr" ? chartsUiHr : chartsUiEn,
    feedback: locale === "hr" ? feedbackUiHr : feedbackUiEn,
    potKinds: locale === "hr" ? potKindsUiHr : potKindsUiEn,
    analytics: locale === "hr" ? analyticsUiHr : analyticsUiEn,
    // One hand's analysis: the package's words, and this site's analysis sheet's.
    handAnalysis: { ...(locale === "hr" ? handAnalysisUiHr : handAnalysisUiEn), words: dict.analysis },
    // All-in or Fold (`/admin/aof`): the package's words, as the app's.
    aof: locale === "hr" ? aofUiHr : aofUiEn,
    // The All-in or Fold tracker (`/aof`): the package's words, as the app's.
    aofTracker: locale === "hr" ? aofTrackerUiHr : aofTrackerUiEn,
  };
}

export const UI_STRINGS: Record<Locale, UiStrings> = { en: uiStrings("en"), hr: uiStrings("hr") };
