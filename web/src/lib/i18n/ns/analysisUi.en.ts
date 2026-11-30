/**
 * Strings for the Analysis tab row: the desktop app's tabs in its words, and
 * the analysis run's status beside them (web only: the browser runs it).
 * `analysisUi.hr.ts` is the same shape.
 */

const num = (value: number) => value.toLocaleString("en-GB");

export const uiEn = {
  /** The desktop app's Analysis tabs (`app/src/i18n/en.ts` analysis.tabs). */
  nav: {
    label: "Analysis sections",
    stats: "Analytics",
    leaks: "Top leaks",
    multiway: "Multiway ≈",
    bomb: "Bomb pots ≈",
  },
  run: {
    behind: (count: number) => `${num(count)} new`,
    stale: (count: number) => `${num(count)} to update`,
    analyse: "Analyse",
    update: "Update",
    running: (done: number, total: number) => `Analysing ${num(done)} / ${num(total)}`,
    stop: "Stop",
    recent: (count: number) => `Latest ${num(count)}`,
    all: "All",
    failed: "Analysis failed",
    /** After "Analysing 120 / 900": the time left at the pace so far. */
    eta: (seconds: number) => (seconds < 60 ? "— under a minute left" : `— about ${num(Math.round(seconds / 60))} min left`),
    scopeLabel: "Analyse",
    versionChanged: (count: number, version: string) =>
      `The analysis has changed since ${num(count)} ${count === 1 ? "hand was" : "hands were"} analysed (now ${version}). Run it again to bring them up to date.`,
  },
};
