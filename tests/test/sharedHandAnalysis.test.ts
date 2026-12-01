/**
 * One hand's analysis, the shared view (`packages/ui/analysis/
 * HandAnalysisView.tsx`, docs/WEB-PARITY.md step A2): rendered with the web's
 * strings as `/analysis/h/<id>` mounts it - the analysis sheet's words in both
 * languages, the surface's links, states and Solver pane - and where the
 * web's Back goes. The app's mount is `appAnalysisScreens.test.ts`'.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { UiStringsProvider } from "../../packages/ui/i18n";
import {
  HandAnalysisView,
  type HandAnalysisLoaded,
  type HandAnalysisSolver,
  type SolverLibraryProps,
} from "../../packages/ui/analysis/HandAnalysisView";
import { solverSpotOf } from "../../packages/ui/analysis/solverSpot";
import { handAnalysisUiEn } from "../../packages/ui/strings/handAnalysis.en";
import { handAnalysisUiHr } from "../../packages/ui/strings/handAnalysis.hr";
import { analyzeHand, type HandAnalysis } from "../../web/src/lib/analysis/index";
import { loadCharts } from "../../web/src/lib/charts/index";
import { UI_STRINGS } from "../../web/src/lib/i18n/ui";
import { analysisEn } from "../../web/src/lib/i18n/ns/analysis.en";
import { analysisHr } from "../../web/src/lib/i18n/ns/analysis.hr";
import { convertAny } from "../../web/src/lib/parsers/index";
import type { PhfHand } from "../../web/src/lib/phf/types";
import { backOf } from "../../web/src/components/analysis/handBack";
import { fileOf as chartFile } from "./charts/support.js";

const ROOT = join(import.meta.dirname, "../..");

/** A corpus hand the web's library grades preflop, with the hand itself. */
async function gradedHand(): Promise<{ hand: PhfHand; analysis: HandAnalysis }> {
  const charts = loadCharts(JSON.parse(readFileSync(chartFile("nlhe-cash-6max-100bb"), "utf8")));
  for (const dir of ["fixtures/samples/pokerstars", "fixtures/samples/ggpoker"]) {
    for (const name of readdirSync(join(ROOT, dir)).sort()) {
      if (!name.endsWith(".txt")) continue;
      const text = readFileSync(join(ROOT, dir, name), "utf8");
      const { hands } = await convertAny(text, { sourceFilename: name }).catch(() => ({ hands: [] }));
      for (const hand of hands) {
        const analysis = analyzeHand(structuredClone(hand), { charts, turn: false });
        if (analysis.decisions.some((d) => d.grade !== null && d.options.length > 0 && d.facts.chart)) return { hand, analysis };
      }
    }
  }
  throw new Error("no graded corpus hand");
}

/** The surface's Solver library, stubbed: says which spot it was handed. */
function StubLibrary({ spot, hero }: SolverLibraryProps<string>) {
  return createElement("div", { "data-solver-set": spot.set ?? "", "data-solver-line": spot.line ?? "", "data-hero": hero?.cards ?? "" });
}

const opened: Array<{ view: string | null; set: string | null }> = [];
const SOLVER: HandAnalysisSolver<string> = { Library: StubLibrary, open: (view, spot) => opened.push({ view, set: spot.set }) };

function render(locale: "en" | "hr", loaded: HandAnalysisLoaded, actionIndex: number | null = null, solver = SOLVER): string {
  const node: ReactNode = createElement(HandAnalysisView<string>, {
    loaded,
    actionIndex,
    back: { label: "BACK-LINK", href: "/analysis/stats" },
    replayer: { label: "REPLAY-LINK", onClick: () => undefined },
    notStored: "NOT-STORED",
    state: (state) => createElement("p", { "data-state": state.status }, state.status === "error" ? state.message : state.status),
    solver,
    headExtra: createElement("span", { "data-share": "1" }),
  });
  return renderToStaticMarkup(createElement(UiStringsProvider, { strings: UI_STRINGS[locale] }, node));
}

describe("the shared hand-analysis view on the web", () => {
  it("lists the decisions in the web's words, both languages, with the web's links and the Solver at the spot", async () => {
    const { hand, analysis } = await gradedHand();
    const graded = analysis.decisions.find((d) => d.grade !== null && d.options.length > 0 && d.facts.chart);
    expect(graded).toBeDefined();
    // The web mounts the package's words and its own analysis dictionary.
    for (const [locale, shared, words] of [
      ["en", handAnalysisUiEn, analysisEn],
      ["hr", handAnalysisUiHr, analysisHr],
    ] as const) {
      expect(UI_STRINGS[locale].handAnalysis.words.sheet.whyFull).toBe(words.sheet.whyFull);
      const html = render(locale, { status: "ready", analysis, stored: true, hand }, graded?.actionIndex ?? null);
      expect(html).toContain(shared.title);
      expect(html).toContain(shared.decisions);
      expect(html).toContain(shared.options);
      expect(html).toContain("← BACK-LINK");
      expect(html).toContain('href="/analysis/stats"');
      expect(html).toContain("REPLAY-LINK");
      expect(html).toContain('data-share="1"');
      expect(html.match(/data-action-index=/g)?.length).toBe(analysis.decisions.length);
      if (graded?.grade) expect(html).toContain(shared.grades[graded.grade]);
      // The decision opened at is the one in full, beside the Solver at its chart node.
      expect(html).toMatch(new RegExp(`data-action-index="${graded?.actionIndex}"><button[^>]*aria-pressed="true"`));
      const spot = graded ? solverSpotOf(analysis.decisions, graded, hand) : null;
      expect(spot?.set).toBe("nlhe-cash-6max-100bb");
      expect(html).toContain(`data-solver-set="${spot?.set}"`);
      expect(html).toContain(shared.solver.open);
      expect(html).not.toContain("NOT-STORED");
      expect(html).not.toMatch(/undefined|NaN|\[object/);
    }
    expect(render("en", { status: "ready", analysis, stored: false, hand })).toContain("NOT-STORED");
  });

  it("hands the surface its states, and says when the Solver holds nothing there", async () => {
    expect(render("en", { status: "loading" })).toContain('data-state="loading"');
    expect(render("hr", { status: "missing" })).toContain('data-state="missing"');
    expect(render("en", { status: "error", message: "boom" })).toMatch(/data-state="error">boom/);
    // The links stay up while the hand loads.
    expect(render("en", { status: "loading" })).toContain("BACK-LINK");
    // No chart set on any decision: no spot, the Solver's note in place of the library.
    const { analysis } = await gradedHand();
    const bare: HandAnalysis = { ...analysis, decisions: analysis.decisions.map((d) => ({ ...d, facts: { ...d.facts, chart: null, flop: null } })) };
    const html = render("en", { status: "ready", analysis: bare, stored: true });
    expect(html).toContain(handAnalysisUiEn.solver.none.replace(/'/g, "&#x27;"));
    expect(html).not.toContain("data-solver-set");
  });
});

describe("where the web's Back goes", () => {
  it("follows ?from=, else Analytics", () => {
    expect(backOf({})).toEqual({ href: "/analysis/stats", to: "analysis" });
    expect(backOf({ from: "stats", stat: "vpip" })).toEqual({ href: "/analysis/stats/vpip", to: "stat" });
    expect(backOf({ from: "stats" })).toEqual({ href: "/analysis/stats", to: "analysis" });
    expect(backOf({ from: "leaks", period: "all" })).toEqual({ href: "/analysis/leaks?period=all", to: "analysis" });
    expect(backOf({ from: "multiway" })).toEqual({ href: "/analysis/multiway", to: "analysis" });
    expect(backOf({ from: "bomb" })).toEqual({ href: "/analysis/bomb", to: "analysis" });
    expect(backOf({ from: "hands" })).toEqual({ href: "/hands", to: "hands" });
    expect(backOf({ from: "elsewhere" })).toEqual({ href: "/analysis/stats", to: "analysis" });
  });
});
