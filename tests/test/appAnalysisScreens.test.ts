/**
 * The desktop app's analysis screens (docs/RAIL-PLAN.md R5.4): the
 * address of each view, the background run's line, one hand's grades in
 * English and Croatian (a real corpus hand analysed by the web's library),
 * and the app's sources for the shared session review and charts screens
 * against faked commands (`test/support/tauriCore.ts`). A10's gate on the
 * route and on the way in from Hands is `appDuringPlay.test.ts`'.
 */
import "./support/appWindow";

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";

import type { RunnerStatus } from "../../app/src/analysis/runner";
import { en } from "../../app/src/i18n/en";
import { hr } from "../../app/src/i18n/hr";
import { DictProvider } from "../../app/src/i18n/index";
import { storeChartsSource } from "../../app/src/lib/chartsSource";
import { fetchTopLeaks, spotRow, topOf } from "../../app/src/lib/leaksSource";
import { reviewHand, storeHandsReviewSource, storeReviewSource, storeSessionChartsSource } from "../../app/src/lib/reviewSource";
import { HandAnalysisView, type Loaded } from "../../app/src/screens/analysis/HandAnalysis";
import { TopLeaksBody } from "../../app/src/screens/analysis/TopLeaks";
import { allAnalysed, describeStatus, monthsOf, progressOf } from "../../app/src/screens/analysis/status";
import { parseView, tabOf, viewParam, type AnalysisView } from "../../app/src/screens/analysis/view";
import { ANALYSIS_VERSION, analyzeHand, type HandAnalysis } from "../../web/src/lib/analysis/index";
import { loadCharts } from "../../web/src/lib/charts/index";
import { convertAny } from "../../web/src/lib/parsers/index";
import { newChartSet } from "../../packages/ui/charts/model";
import { topLeaksEn } from "../../web/src/lib/i18n/ns/analysisLeaks.en";
import { topLeaksHr } from "../../web/src/lib/i18n/ns/analysisLeaks.hr";
import { handAnalysisUiEn } from "../../packages/ui/strings/handAnalysis.en";
import { handAnalysisUiHr } from "../../packages/ui/strings/handAnalysis.hr";
import { screenHref } from "../../app/src/lib/router";
import { setInvokeHandler } from "./support/tauriCore";
import { fileOf as chartFile } from "./charts/support.js";

const ROOT = join(import.meta.dirname, "../..");

describe("the analysis' views in the address", () => {
  it("round-trip, and anything else is Analytics", () => {
    const views: AnalysisView[] = [
      { kind: "leaks", period: "all" },
      { kind: "stats", view: "overview", stat: null },
      { kind: "stats", view: "streets", stat: null },
      { kind: "stats", view: "pool", stat: "flop_fold_vs_bet" },
      { kind: "multiway" },
      { kind: "bomb" },
      { kind: "hand", key: "pokerstars:123/4?x=1", actionIndex: 7, back: "stats?view=streets" },
      { kind: "hand", key: "k", actionIndex: null, back: null },
    ];
    for (const view of views) expect(parseView(viewParam(view))).toEqual(view);
    // Analytics (docs/ANALYTICS.md) is the first section of Analysis: Overview by default, a stat's drill-down by `stat`.
    const overview: AnalysisView = { kind: "stats", view: "overview", stat: null };
    expect(viewParam(overview)).toBe("stats");
    expect(parseView("stats?view=breakdown")).toEqual(overview);
    expect(tabOf(parseView("stats?stat=vpip"))).toBe("stats");
    expect(parseView(null)).toEqual(overview);
    expect(parseView("nonsense?view=streets&stat=vpip")).toEqual(overview);
    expect(parseView("hand")).toEqual(overview);
    // Hand review (2026-11-30) and My charts (2026-11-16) were removed: their old addresses open Analytics.
    expect(parseView("session?at=2026-02-20T21%3A15%3A00.000Z&gap=60")).toEqual(overview);
    expect(parseView("charts?view=compare")).toEqual(overview);
    // A hand belongs to the tab it was opened from.
    expect(tabOf(parseView(viewParam({ kind: "hand", key: "k", actionIndex: 1, back: "leaks" })))).toBe("leaks");
    expect(tabOf(parseView(viewParam({ kind: "hand", key: "k", actionIndex: 1, back: null })))).toBe("stats");
    expect(tabOf(parseView(viewParam({ kind: "hand", key: "k", actionIndex: 1, back: "session" })))).toBe("stats");
    // analysis/45: a hand opened from the Bomb pots or Multiway tab goes back there.
    expect(tabOf(parseView(viewParam({ kind: "hand", key: "k", actionIndex: 1, back: "bomb" })))).toBe("bomb");
    expect(tabOf(parseView(viewParam({ kind: "hand", key: "k", actionIndex: 1, back: "multiway" })))).toBe("multiway");
  });
});

describe("the background run's line", () => {
  const base: RunnerStatus = {
    phase: "running",
    reason: null,
    paused: false,
    counts: { hands: 1204, current: 300, stale: 0, missing: 904, offline: 0, notAnalysable: 2 },
    months: null,
    month: null,
    focus: null,
    analysed: 300,
    failed: 0,
    handsPerSecond: 2.4,
    library: true,
    lastError: null,
    version: "analysis/34",
  };
  const lines = (status: RunnerStatus, dict: typeof en) =>
    describeStatus(status, dict.analysis.status).map((l) => (l.warn ? `!${l.text}` : l.text));

  it("shows a bar while it runs: hands left of how many, and about how long", () => {
    // Running: the bar says it all, no line beside it.
    expect(lines(base, en)).toEqual([]);
    const progress = progressOf(base);
    expect(progress).toEqual({
      month: null,
      done: 300,
      left: 904,
      total: 1204,
      share: 300 / 1204,
      minutes: 6,
      all: { left: 904, total: 1204, minutes: 6 },
    });
    expect(en.analysis.status.left(904, 1204)).toBe("904 of 1,204 hands left");
    expect(hr.analysis.status.left(904, 1204)).toBe("još 904 od 1.204 ruke");
    expect(en.analysis.status.eta(6)).toBe("about 6 min");
    expect(en.analysis.status.eta(0)).toBe("under a minute");
    expect(en.analysis.status.eta(75)).toBe("about 1 h 15 min");
    expect(progressOf({ ...base, handsPerSecond: null })?.minutes).toBeNull();
    // Not running: no bar.
    expect(progressOf({ ...base, phase: "waiting", reason: "tables" })).toBeNull();
    expect(progressOf({ ...base, phase: "idle", counts: { ...base.counts!, current: 1204, missing: 0 } })).toBeNull();
  });

  it("goes once every hand is analysed (#425), and is back when there is anything to say", () => {
    const done: RunnerStatus = { ...base, phase: "idle", counts: { ...base.counts!, current: 1204, missing: 0 } };
    expect(allAnalysed(done)).toBe(true);
    expect(allAnalysed(base)).toBe(false);
    expect(allAnalysed({ ...done, paused: true })).toBe(false);
    expect(allAnalysed({ ...done, library: false })).toBe(false);
    expect(allAnalysed({ ...done, phase: "error", lastError: "x" })).toBe(false);
    expect(allAnalysed({ ...done, counts: { ...done.counts!, hands: 0, current: 0 } })).toBe(false);
  });

  it("shows the month under way, every month's state, and the whole store beside them", () => {
    const months = [
      { month: "2026-11", hands: 400, current: 400 },
      { month: "2026-10", hands: 500, current: 200 },
      { month: "2026-09", hands: 304, current: 0 },
    ];
    const status: RunnerStatus = { ...base, months, month: "2026-10" };
    const progress = progressOf(status);
    expect(progress).toMatchObject({ month: "2026-10", done: 200, left: 300, total: 500, share: 0.4, minutes: 2 });
    expect(progress?.all).toEqual({ left: 904, total: 1204, minutes: 6 });
    expect(monthsOf(status).map((m) => [m.month, m.state, m.left])).toEqual([
      ["2026-11", "done", 0],
      ["2026-10", "now", 300],
      ["2026-09", "waiting", 304],
    ]);
    // A month sent to the front is the one under way from then on.
    expect(monthsOf({ ...status, focus: "2026-09" }).map((m) => m.state)).toEqual(["done", "waiting", "now"]);
    expect(progressOf({ ...status, focus: "2026-09" })?.month).toBe("2026-09");
    // The last page's month done: the next older one with hands left.
    expect(progressOf({ ...status, months: [months[0]!, { ...months[1]!, current: 500 }, months[2]!] })?.month).toBe("2026-09");
    expect(en.analysis.status.analysing("2026-09")).toBe("Analysing September 2026");
    expect(hr.analysis.status.analysing("2026-09")).toBe("Analiziram: rujan 2026.");
    expect(en.analysis.status.month("2026-09")).toBe("Sept 2026");
    expect(en.analysis.status.month("")).toBe("No date");
  });

  it("says why it waits, in both languages", () => {
    expect(lines({ ...base, phase: "waiting", reason: "tables" }, en)[0]).toBe("The analysis waits while a poker table is open.");
    expect(lines({ ...base, phase: "waiting", reason: "paused", paused: true }, hr as typeof en)[0]).toBe("Analiza je pauzirana.");
    expect(lines({ ...base, phase: "idle", counts: { ...base.counts!, current: 1204, missing: 0, notAnalysable: 0 } }, en)).toEqual([
      "All 1,204 hands analysed.",
    ]);
    expect(lines({ ...base, phase: "starting", counts: null }, en)).toEqual(["The analysis starts shortly after Rail opens."]);
    expect(lines({ ...base, library: false }, en).at(-1)).toMatch(/^!The flop library cannot be reached/);
    expect(lines({ ...base, phase: "error", lastError: "boom" }, en).at(-1)).toBe("!The last page did not finish: boom");
  });
});

/** A corpus hand the web's library grades preflop. */
async function gradedHand(): Promise<HandAnalysis> {
  const charts = loadCharts(JSON.parse(readFileSync(chartFile("nlhe-cash-6max-100bb"), "utf8")));
  for (const dir of ["fixtures/samples/pokerstars", "fixtures/samples/ggpoker", "gg-hh"]) {
    for (const name of readdirSync(join(ROOT, dir)).sort()) {
      if (!name.endsWith(".txt")) continue;
      const text = readFileSync(join(ROOT, dir, name), "utf8");
      const { hands } = await convertAny(text, { sourceFilename: name }).catch(() => ({ hands: [] }));
      for (const hand of hands) {
        const analysis = analyzeHand(hand, { charts, turn: false });
        if (analysis.decisions.some((d) => d.grade !== null && d.options.length > 0)) return analysis;
      }
    }
  }
  throw new Error("no graded corpus hand");
}

function render(locale: "en" | "hr", loaded: Loaded, actionIndex: number | null = null): string {
  return renderToStaticMarkup(
    createElement(DictProvider, { locale }, createElement(HandAnalysisView, { handKey: "pokerstars:1", actionIndex, back: "session", loaded })),
  );
}

describe("one hand's grades", () => {
  it("lists every decision with its grade, the best action and the reference's options, in English and Croatian", async () => {
    const analysis = await gradedHand();
    const graded = analysis.decisions.find((d) => d.grade !== null && d.options.length > 0);
    expect(graded).toBeDefined();
    // The view is the shared one (`@rail/ui/analysis/HandAnalysisView`): its words are the package's, the links and states the app's.
    for (const [locale, dict, shared] of [
      ["en", en, handAnalysisUiEn],
      ["hr", hr, handAnalysisUiHr],
    ] as const) {
      const html = render(locale, { status: "ready", analysis, stored: true }, graded?.actionIndex ?? null);
      expect(html).toContain(shared.title);
      expect(html).toContain(shared.decisions);
      expect(html).toContain(dict.analysis.hand.backToList);
      expect(html).toContain(dict.analysis.hand.back);
      expect(html.match(/data-action-index=/g)?.length).toBe(analysis.decisions.length);
      if (graded?.grade) expect(html).toContain(shared.grades[graded.grade]);
      expect(html).toContain(shared.options);
      // Every option against the best, and the spot in words.
      expect(html).toContain(shared.delta);
      expect(html).toContain(shared.why);
      // The decision the list named is the one shown in full; the stored row needs no note.
      expect(html).toMatch(new RegExp(`data-action-index="${graded?.actionIndex}"><button[^>]*aria-pressed="true"`));
      expect(html).not.toContain(dict.analysis.hand.notStored);
      expect(html).not.toMatch(/undefined|NaN|\[object/);
    }
    expect(render("en", { status: "ready", analysis, stored: false })).toContain(en.analysis.hand.notStored);
  });

  it("says when the hand is missing, being analysed or could not be", () => {
    expect(render("en", { status: "loading" })).toContain(en.analysis.hand.loading);
    expect(render("hr", { status: "missing" })).toContain(hr.analysis.hand.notFound);
    expect(render("en", { status: "error", message: "no charts" })).toContain(en.analysis.hand.failed("no charts"));
  });
});

describe("the app's sources for the shared screens", () => {
  let calls: { command: string; args: Record<string, unknown> }[] = [];
  let answers: Record<string, unknown> = {};
  beforeEach(() => {
    calls = [];
    answers = {};
    setInvokeHandler((command, args) => {
      calls.push({ command, args });
      if (!(command in answers)) throw new Error(`unexpected ${command}`);
      const answer = answers[command];
      return typeof answer === "function" ? (answer as (a: Record<string, unknown>) => unknown)(args) : answer;
    });
  });

  const storeHand = {
    handId: "k1",
    playedAt: "2026-02-20T21:15:00.000Z",
    site: "pokerstars",
    stakesLabel: null,
    smallBlind: 50,
    gameFormat: "cash",
    currency: "USD",
    currencySymbol: "$",
    minorUnits: 100,
    bigBlind: 100,
    tableName: "Halley",
    position: "BTN",
    heroCards: ["As", "Kd"],
    handClass: "AKo",
    board: [],
    potType: "single-raised",
    potBb: 6.5,
    net: 250,
    netBbMilli: 2500,
    evNetBbMilli: null,
    grade: "mistake",
    evLossBb: 1.25,
  };

  it("reads a session review with its hands' stakes written, and the picker's window", async () => {
    expect(reviewHand(storeHand)).toMatchObject({ handId: "k1", stakesLabel: "$0.50/$1" });
    expect("smallBlind" in reviewHand(storeHand)).toBe(false);
    answers.session_review = { gapMinutes: 30, session: null, ongoing: null, coverage: { hands: 0, analysed: 0, graded: 0, notAnalysed: 0 }, worst: [], chartDeviations: [], pots: [], hands: { k1: storeHand } };
    const review = await storeReviewSource.review({ at: "2026-02-20T21:00:00.000Z", gapMinutes: 60, filter: {} as never }, 20);
    expect(review.hands.k1.stakesLabel).toBe("$0.50/$1");
    expect(calls[0]).toMatchObject({ command: "session_review", args: { version: ANALYSIS_VERSION, at: "2026-02-20T21:00:00.000Z", gapMinutes: 60, limit: 20 } });

    const item = (n: number) => ({ startedAt: `2026-0${n}-01T00:00:00.000Z`, endedAt: `2026-0${n}-01T01:00:00.000Z`, hands: 10, tables: 1, netBbMilli: 0 });
    answers.review_sessions = (args: Record<string, unknown>) => (args.since === null ? [item(1), item(2)] : [item(3)]);
    calls = [];
    // One session in the last 90 days: the whole history instead.
    expect(await storeReviewSource.sessions({ at: null, gapMinutes: 30, filter: {} as never })).toHaveLength(2);
    expect(calls.map((c) => c.args.since === null)).toEqual([false, true]);
    answers.review_sessions = () => [item(5), item(4), item(3)];
    // Two or more: the window's oldest left out (it may begin before it).
    expect(await storeReviewSource.sessions({ at: null, gapMinutes: 30, filter: {} as never })).toEqual([item(5), item(4)]);
  });

  it("reads every hand of the filter (#425): the whole filter, analysed only when asked, no sessions", async () => {
    answers.hands_review = { gapMinutes: 0, session: null, ongoing: null, coverage: { hands: 9, analysed: 3, graded: 3, notAnalysed: 0 }, worst: [], chartDeviations: [], pots: [], hands: { k1: storeHand } };
    const filter = { formats: ["cash"], positions: ["BTN"], acts: [["flop:cbet"]] };
    const review = await storeHandsReviewSource.review({ at: null, gapMinutes: 30, filter: filter as never, analysedOnly: true }, 20);
    expect(review.hands.k1.stakesLabel).toBe("$0.50/$1");
    expect(calls[0]).toMatchObject({ command: "hands_review", args: { version: ANALYSIS_VERSION, filter, analysedOnly: true, limit: 20 } });
    await storeHandsReviewSource.review({ at: null, gapMinutes: 30, filter: {} as never }, 20);
    expect(calls[1]?.args.analysedOnly).toBe(false);
    expect(await storeHandsReviewSource.sessions({ at: null, gapMinutes: 30, filter: {} as never })).toEqual([]);
    expect(calls).toHaveLength(2);
  });

  it("reads a session's preflop decisions for an own chart", async () => {
    answers.session_preflop = [
      { handId: "k1", ord: 0, actionIndex: 4, playedAt: "2026-02-20T21:15:00.000Z", key: "vs-open:BB:BTN", cls: 21, action: "call", scenario: "vs-open", position: "BB", gameFormat: "cash", tableSize: 6, depthBandBb: 100, evLossBb: 0.5 },
      { handId: "k2", ord: 1, actionIndex: 6, playedAt: "", key: "", cls: 3, action: "raise", scenario: "", position: null, gameFormat: "", tableSize: 7, depthBandBb: null, evLossBb: null },
    ];
    const decisions = await storeSessionChartsSource.sessionDecisions({ startedAt: "a", endedAt: "b" }, { at: null, gapMinutes: 30, filter: {} as never });
    expect(decisions[0]).toMatchObject({ key: "vs-open:BB:BTN", tableSize: 6, depthBandBb: 100 });
    expect(decisions[1]).toMatchObject({ playedAt: null, scenario: null, gameFormat: null, tableSize: null });
    answers.review_hands = { k1: storeHand };
    expect((await storeSessionChartsSource.hands(["k1"], { at: null, gapMinutes: 30, filter: {} as never })).k1.stakesLabel).toBe("$0.50/$1");
  });

  it("keeps the user's charts in the store and compares them with the hands played", async () => {
    answers.chart_sets_list = [{ id: "c-1", name: "Mine", gameFormat: "cash", tableSize: 6, stackMinBb: 80, stackMaxBb: 120, nodes: 2, updatedAt: Date.UTC(2026, 9, 23) }];
    expect(await storeChartsSource.list()).toEqual([
      { id: "c-1", name: "Mine", gameFormat: "cash", tableSize: 6, stackMinBb: 80, stackMaxBb: 120, nodes: 2, updatedAt: "2026-10-23T00:00:00.000Z" },
    ]);
    const set = newChartSet({ name: "Mine" });
    answers.chart_set_save = { id: "c-1", updatedAt: "2026-10-23T00:00:00.000Z" };
    expect(await storeChartsSource.save(set)).toEqual({ id: "c-1", updatedAt: "2026-10-23T00:00:00.000Z" });
    expect(calls.at(-1)?.args.set).toMatchObject({ id: null, name: "Mine", game_format: "cash", table_size: 6, format_version: 1, nodes: {} });
    answers.chart_set_load = { id: "c-1", name: "Mine", game_format: "cash", table_size: 6, stack_min_bb: 80, stack_max_bb: 120, format_version: 1, nodes: {}, updated_at: "2026-10-23T00:00:00.000Z" };
    expect(await storeChartsSource.load("c-1")).toMatchObject({ id: "c-1", name: "Mine", tableSize: 6 });
    answers.chart_set_load = null;
    await expect(storeChartsSource.load("gone")).rejects.toThrow("not-found");
    expect(storeChartsSource.shippedSets().some((s) => s.id === "nlhe-cash-6max-100bb-ante" && s.tableSize === 6 && s.depthBb === 100)).toBe(true);
    expect(storeChartsSource.shippedSets().some((s) => s.id.endsWith("-straddle"))).toBe(false);

    answers.chart_played = { from: "2026-07-26", to: "2026-10-23", cells: [{ key: "vs-open:BB:BTN", cls: 21, action: "call", decisions: 4, evLossBb: 1.5 }] };
    const query = { period: "90d", gameFormat: "cash", tableSize: 6, stackMinBb: 80, stackMaxBb: 120 } as const;
    expect(await storeChartsSource.played(query)).toEqual({
      analysisVersion: ANALYSIS_VERSION,
      from: "2026-07-26",
      to: "2026-10-23",
      cells: [{ key: "vs-open:BB:BTN", cls: 21, action: "call", decisions: 4, evLossBb: 1.5 }],
    });
    expect(calls.at(-1)?.args).toEqual({ version: ANALYSIS_VERSION, query });
    answers.chart_examples = [
      { handId: "k1", actionIndex: 4, playedAt: "2026-10-23T10:00:00.000Z", heroCards: ["Ah", "9h"], site: "pokerstars", currency: "EUR", currencySymbol: "€", minorUnits: 100, smallBlind: 5, bigBlind: 10, evLossBb: 0.25 },
    ];
    expect(await storeChartsSource.examples(query, "vs-open:BB:BTN", 21, "call", 5)).toEqual([
      { handId: "k1", actionIndex: 4, playedAt: "2026-10-23T10:00:00.000Z", heroCards: ["Ah", "9h"], stakesLabel: "€0.05/€0.10", site: "pokerstars", evLossBb: 0.25 },
    ]);
  });
});

describe("the top three leaks", () => {
  const spot = (key: string, decisions: number, mistakes: number, ev: number) => ({
    key,
    set: key.startsWith("preflop") ? "nlhe-cash-6max-100bb" : null,
    decisions,
    nonPerfect: mistakes + 2,
    mistakes,
    evLossBb: ev,
    evLossPot: ev / 10,
    scoreSum: decisions * 80.123456,
    scoreSq: decisions * 6500.987654,
  });
  const sample = {
    hands: 120,
    graded: 66,
    rows: [
      spot("preflop|vs-open|fffrf|BB|fold|call", 30, 8, 4.12345),
      spot("flop|ip-pfr||BTN|check|bet", 24, 5, 2.0004999),
      spot("river|oop-caller||BB|call|fold", 12, 1, 0.9),
    ],
  };
  const dto = {
    last: "2026-10-23",
    current: { from: "2026-09-24", to: "2026-10-23" },
    prior: { from: "2026-08-25", to: "2026-09-23" },
    sample,
    now: sample,
    was: { hands: 40, graded: 20, rows: [spot("preflop|vs-open|fffrf|BB|fold|call", 20, 2, 1)] },
  };

  it("reads the store's sums as the web's rows, rounded as its numeric sums, and ranks them with the web's rule", async () => {
    const asked: Record<string, unknown>[] = [];
    setInvokeHandler((command, args) => {
      asked.push({ command, ...args });
      return command === "top_leaks" ? dto : [];
    });
    const report = await fetchTopLeaks({}, "30d");
    expect(asked[0]).toEqual({ command: "top_leaks", version: ANALYSIS_VERSION, filters: {}, period: "30d" });
    const row = spotRow(sample.rows[0]);
    expect(row).toMatchObject({ street: "preflop", scenario: "vs-open", line: "fffrf", position: "BB", taken: "fold", best: "call", hands: 30 });
    expect([row.evLossBb, spotRow(sample.rows[1]).evLossBb, row.scoreSum]).toEqual([4.123, 2, 2403.7]);
    const top = topOf(report);
    // The web's own rule ranks them: the costliest sure leak first, at most three.
    expect(top[0].leak.attrs.street).toBe("preflop");
    expect(top.length).toBeLessThanOrEqual(3);
    expect(top[0].trend.now.spot).toBe(30);
  });

  it("renders the card in English and Croatian, each example opening the hand at the decision", async () => {
    setInvokeHandler((command) => (command === "top_leaks" ? dto : []));
    const report = await fetchTopLeaks({}, "30d");
    const top = topOf(report);
    const example = {
      handId: "pokerstars:9",
      ord: 0,
      actionIndex: 7,
      playedAt: "2026-10-20T20:00:00.000Z",
      site: "pokerstars",
      stakesLabel: "$0.50/$1",
      position: "BB",
      heroCards: ["Kd", "Qd"],
      handClass: "KQs",
      street: "preflop",
      scenario: "vs-open",
      line: "fffrf",
      taken: "fold",
      best: "call",
      grade: "mistake",
      evLossBb: 1.25,
      evLossPot: 0.2,
    };
    for (const [locale, words, dict] of [
      ["en", topLeaksEn, en],
      ["hr", topLeaksHr, hr],
    ] as const) {
      const html = renderToStaticMarkup(
        createElement(
          DictProvider,
          { locale },
          createElement(TopLeaksBody, { report, top, examples: new Map([[top[0].leak.id, [example]]]), period: "30d" }),
        ),
      );
      expect(html).toContain(words.rank(1));
      expect(html).toContain(words.rank(2));
      expect(html).toContain(dict.analysis.leaks.examples);
      expect(html).toContain(dict.analysis.hand.grades.mistake);
      // A row opens the hand in the replayer window; its address is the Hands screen's.
      expect(html).toContain(`href="${screenHref("hands", "pokerstars:9")}"`);
      expect(html).not.toContain(words.allLeaks);
    }
  });
});
