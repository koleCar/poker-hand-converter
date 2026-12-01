/**
 * Strings for the Analysis tab row, Croatian. Same shape as
 * `analysisUi.en.ts`.
 */

import { plural } from "../plural";
import type { Dict } from "../types";

const num = (value: number) => value.toLocaleString("hr-HR");

export const uiHr: Dict["analysis"]["ui"] = {
  /** The desktop app's Analysis tabs (`app/src/i18n/hr.ts` analysis.tabs). */
  nav: {
    label: "Dijelovi analize",
    stats: "Analitika",
    leaks: "Najveći leakovi",
    multiway: "Multiway ≈",
    bomb: "Bomb potovi ≈",
  },
  run: {
    behind: (count: number) => `${num(count)} novih`,
    stale: (count: number) => `${num(count)} za ažurirati`,
    analyse: "Analiziraj",
    update: "Ažuriraj",
    running: (done: number, total: number) => `Analiziram ${num(done)} / ${num(total)}`,
    stop: "Stani",
    recent: (count: number) => `Zadnjih ${num(count)}`,
    all: "Sve",
    failed: "Analiza nije uspjela",
    eta: (seconds: number) => (seconds < 60 ? "— još manje od minute" : `— još oko ${num(Math.round(seconds / 60))} min`),
    scopeLabel: "Analiziraj",
    versionChanged: (count: number, version: string) =>
      `Analiza se promijenila otkad su ove ruke analizirane (${num(count)} ${plural(count, "ruka", "ruke", "ruku")}, sada ${version}). Pokreni je ponovno da ih ažuriraš.`,
  },
};
