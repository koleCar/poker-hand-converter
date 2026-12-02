/**
 * The desktop app's Multiway tab (`docs/MULTIWAY.md` §5 M5,
 * `app/src/solver/multiway/`):
 *
 * - the range walk past two seats (`multiwayLineSpot`): the three seats of a
 *   Library line with the charts' ranges - the M2 benchmark's spots exactly,
 *   and heads-up the same as `lineSpot`;
 * - when the tab shows, and its route;
 * - the form from a line (UTG open, BTN call, BB call) and the request it
 *   becomes: Fast at 2.5% by default, Standard, Custom sizes; a saved
 *   solve's spot back in the form;
 * - the store: a solve started from the form, its progress and its end, and
 *   a running solve re-attached to;
 * - the door, the setup, the progress and the end rendered.
 */
import "./support/appWindow";

import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";

import { DictProvider } from "../../app/src/i18n/index";
import { en } from "../../app/src/i18n/en";
import type { MultiwayLockJson, MultiwayMemoryEstimate, MultiwayProgress, MultiwaySolveRequest, NodeLockRow } from "../../app/src/lib/ipc";
import { MultiwayDoor } from "../../app/src/solver/multiway/MultiwayDoor";
import { EndPanel, ProgressPanel, solveEnd, sparkPoints } from "../../app/src/solver/multiway/MultiwayProgress";
import { SetupForm, type EstimateState } from "../../app/src/solver/multiway/MultiwaySetup";
import { attachMultiway, multiwayShare, multiwayState, startMultiway, withProgress, type MultiwayRunning } from "../../app/src/solver/multiway/session";
import {
  autoName,
  isMultiwayParam,
  MULTIWAY_PARAM,
  multiwayIdOf,
  multiwayParam,
  multiwayRequestOf,
  multiwayTabShown,
  setupFromLine,
  setupFromLock,
  setupProblems,
  timeEstimate,
  type LineSetupInput,
  type MultiwaySetup,
} from "../../app/src/solver/multiway/spot";
import { SolverTabs } from "../../app/src/solver/nodelock/SolverTabs";
import { lineSpot, multiwayLineSpot } from "../../web/src/lib/analysis/flopJob";
import { FLOP_LINES } from "../../web/src/lib/analysis/flopLibrary";
import { loadCharts, type ChartSet } from "../../web/src/lib/charts/index";
import { lineActs } from "../../web/src/lib/training/preflop";
import { setInvokeHandler } from "./support/tauriCore";
import { fireEvent } from "./support/tauriEvent";

const ROOT = new URL("../../", import.meta.url);
const SET = "nlhe-cash-6max-100bb";
const charts: ChartSet = loadCharts(JSON.parse(readFileSync(new URL(`web/src/lib/charts/data/${SET}.json`, ROOT), "utf8")));
const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`core/rail-solver/tests/fixtures/multiway-${name}.json`, ROOT), "utf8")) as {
    line: string;
    players: string[];
    pot: number;
    stack: number;
    rake: { percent: number; cap: number };
    ranges: number[][];
  };

/** The screenshot's line: UTG opens, HJ and CO fold, BTN calls, SB folds, BB calls. */
const LINE = "rffcfc";

function lineInput(line = LINE): LineSetupInput {
  const spot = multiwayLineSpot(charts, line);
  return { set: SET, line, players: spot.players, ranges: spot.ranges, pot: spot.pot, stack: spot.stack, rake: spot.rake, acts: lineActs(charts, line) };
}

const render = (element: ReactElement) => renderToStaticMarkup(createElement(DictProvider, { locale: "en" }, element));

describe("the range walk past two seats", () => {
  for (const name of ["utg-btn-bb-srp", "co-btn-bb-srp", "co-btn-bb-3bp"]) {
    it(`gives the M2 benchmark's ${name} spot`, () => {
      const want = fixture(name);
      const spot = multiwayLineSpot(charts, want.line);
      expect(spot.players).toEqual(want.players);
      expect(spot.pot).toBeCloseTo(want.pot, 9);
      expect(spot.stack).toBeCloseTo(want.stack, 9);
      expect(spot.rake).toEqual(want.rake);
      expect(spot.ranges).toHaveLength(3);
      spot.ranges.forEach((range, k) => {
        expect(range).toHaveLength(1326);
        let worst = 0;
        range.forEach((w, c) => (worst = Math.max(worst, Math.abs(w - want.ranges[k][c]))));
        expect(worst).toBeLessThan(1e-6);
      });
    });
  }

  it("orders the seats as they act after the flop, blinds first", () => {
    expect(multiwayLineSpot(charts, LINE).players).toEqual(["BB", "UTG", "BTN"]);
    expect(multiwayLineSpot(charts, LINE).behind).toEqual([97.5, 97.5, 97.5]);
  });

  it("gives lineSpot's ranges, pot and stack on heads-up library lines", () => {
    for (const line of FLOP_LINES.slice(0, 4)) {
      const two = lineSpot(charts, line);
      const any = multiwayLineSpot(charts, line.key);
      expect(any.players).toEqual(two.players);
      expect(any.pot).toBeCloseTo(two.pot, 9);
      expect(any.stack).toBeCloseTo(two.stack, 9);
      any.ranges.forEach((range, k) => expect(Array.from(range)).toEqual(Array.from(two.ranges[k])));
    }
  });

  it("throws on a line that ends before the flop", () => {
    expect(() => multiwayLineSpot(charts, "fffff")).toThrow();
  });
});

describe("the tab and its route", () => {
  it("shows while open, while the Library's line is three-way, while a solve runs, or with saved solves", () => {
    const none = { open: false, threeWayLine: false, running: false, saved: 0 };
    expect(multiwayTabShown(none)).toBe(false);
    expect(multiwayTabShown({ ...none, saved: null })).toBe(false);
    expect(multiwayTabShown({ ...none, open: true })).toBe(true);
    expect(multiwayTabShown({ ...none, threeWayLine: true })).toBe(true);
    expect(multiwayTabShown({ ...none, running: true })).toBe(true);
    expect(multiwayTabShown({ ...none, saved: 2 })).toBe(true);
  });

  it("names the setup and a solve in the route", () => {
    expect(isMultiwayParam(MULTIWAY_PARAM)).toBe(true);
    expect(isMultiwayParam(multiwayParam("a b"))).toBe(true);
    expect(isMultiwayParam("custom")).toBe(false);
    expect(isMultiwayParam(null)).toBe(false);
    expect(multiwayIdOf(multiwayParam("row-1"))).toBe("row-1");
    expect(multiwayIdOf(MULTIWAY_PARAM)).toBeNull();
  });

  it("is in the switch only when shown", () => {
    const tabs = (shown: boolean) =>
      render(
        createElement(SolverTabs, {
          tab: "library",
          libraryParam: null,
          locksParam: "locks",
          customParam: "custom",
          multiwayParam: MULTIWAY_PARAM,
          multiwayShown: shown,
          solving: null,
        }),
      );
    expect(tabs(false)).not.toContain(en.nodelock.multiway.tab);
    expect(tabs(true)).toContain(`>${en.nodelock.multiway.tab}<`);
  });
});

describe("the form from a line, and the request", () => {
  const withFlop = (setup: MultiwaySetup): MultiwaySetup => ({ ...setup, board: ["Qs", "7h", "2d"] });

  it("fills the seats, the charts' ranges, the pot, the stack and the rake; Fast at 2.5%; no flop yet", () => {
    const setup = setupFromLine(lineInput());
    expect(setup.seats).toEqual(["BB", "UTG", "BTN"]);
    expect(setup.acts).toEqual([[{ type: "call" }], [{ type: "raise", to: 2.5 }], [{ type: "call" }]]);
    expect(setup.folded).toEqual(["HJ", "CO", "SB"]);
    expect([setup.pot, setup.stack]).toEqual([8, 97.5]);
    expect(setup.rake).toEqual({ percent: 0.05, cap: 3 });
    expect(setup.preset).toBe("fast");
    expect(setup.targetPct).toBe(2.5);
    expect(setup.chartRanges).toEqual(setup.ranges);
    expect(setupProblems(setup)).toEqual([{ kind: "board" }]);
    expect(multiwayRequestOf(setup)).toBeNull();
  });

  it("becomes Fast's request once it has a flop", () => {
    const setup = withFlop(setupFromLine(lineInput()));
    const req = multiwayRequestOf(setup)!;
    expect(req.seats).toEqual(["BB", "UTG", "BTN"]);
    expect(req.name).toBe("UTG · BTN · BB · Q♠7♥2♦");
    expect(autoName(setup)).toBe(req.name);
    expect(req.preset).toBe("fast");
    expect(req.targetPct).toBe(2.5);
    expect(req.storage).toBe("auto");
    expect(req.spot.board).toEqual(["Qs", "7h", "2d"]);
    expect([req.spot.pot, req.spot.stack]).toEqual([8, 97.5]);
    expect(req.spot.rake).toEqual({ percent: 0.05, cap: 3 });
    expect(req.spot.raiseCaps).toEqual([0, 0, 0]);
    expect(req.spot.allInThreshold).toBe(0.1);
    expect(req.spot.minBet).toBe(1);
    expect(req.spot.menus).toHaveLength(3);
    expect(req.spot.menus.every((street) => street.length === 3)).toBe(true);
    expect(req.spot.menus.map((street) => street[0].bet)).toEqual([[0.33], [0.75], [0.75]]);
    expect(req.spot.menus[0][0]).toMatchObject({ raise: [], allIn: true, allInMaxPot: 3 });
    expect(req.spot.ranges.map((r) => r.length)).toEqual([1326, 1326, 1326]);
    expect(req.source).toMatchObject({ set: SET, line: LINE, seats: ["BB", "UTG", "BTN"], preset: "fast" });
  });

  it("plays two flop sizes on Standard, and the user's own on Custom", () => {
    const setup = withFlop(setupFromLine(lineInput()));
    expect(multiwayRequestOf({ ...setup, preset: "standard" })!.spot.menus[0][1].bet).toEqual([0.33, 0.75]);
    const custom = { ...setup, preset: "custom" as const, custom: { flop: { bet: [50], raise: [100] }, turn: { bet: [66], raise: [] }, river: { bet: [], raise: [] } } };
    const req = multiwayRequestOf(custom)!;
    expect(req.spot.menus.map((street) => street[2].bet)).toEqual([[0.5], [0.66], []]);
    expect(req.spot.menus[0][2].raise).toEqual([1]);
    expect(req.spot.raiseCaps).toEqual([1, 0, 0]);
    expect(setupProblems({ ...custom, custom: { ...custom.custom, turn: { bet: [-1], raise: [] } } })).toEqual([{ kind: "sizes" }]);
  });

  it("names what is missing", () => {
    const setup = withFlop(setupFromLine(lineInput()));
    expect(setupProblems({ ...setup, ranges: [setup.ranges[0], new Array<number>(1326).fill(0), setup.ranges[2]] })).toEqual([{ kind: "range", seat: 1 }]);
    expect(setupProblems({ ...setup, seats: ["BB", "UTG"], ranges: setup.ranges.slice(0, 2) })[0]).toEqual({ kind: "seats" });
  });

  it("comes back from a saved solve's lock_json, as a new spot", () => {
    const setup = withFlop(setupFromLine(lineInput()));
    const req = multiwayRequestOf({ ...setup, preset: "standard", targetPct: 1 })!;
    const lock: MultiwayLockJson = {
      version: 1,
      kind: "multiway",
      spot: req.spot,
      seats: req.seats,
      preset: "standard",
      targetPct: 1,
      maxIterations: 1000,
      checkEvery: 20,
      storage: "auto",
      threads: null,
      source: req.source,
    };
    const back = setupFromLock(lock, "Again")!;
    expect(back.name).toBe("Again");
    expect(back.preset).toBe("standard");
    expect(back.targetPct).toBe(1);
    expect(back.source).toEqual({ set: SET, line: LINE });
    expect(back.acts).toEqual(setup.acts);
    expect(multiwayRequestOf({ ...back, name: "" })!.spot).toEqual(req.spot);
  });

  it("guesses a time from the tree, as M2 measured it", () => {
    // UTG Fast: 557 M entries, 9 threads - about 5 minutes to 2.5%, 7-9 to 1%.
    const fast = timeEstimate({ entries: 557e6, threads: 9 }, 2.5)!;
    expect(fast.low).toBeGreaterThan(3 * 60);
    expect(fast.high).toBeLessThan(9 * 60);
    const fine = timeEstimate({ entries: 557e6, threads: 9 }, 1)!;
    expect(fine.low).toBeGreaterThan(fast.low);
    expect(timeEstimate({ entries: 0, threads: 9 }, 2.5)).toBeNull();
  });
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const progress = (id: string, iteration: number, percentPot: number | null, etaMs: number | null = null): MultiwayProgress => ({
  id,
  phase: "solving",
  iteration,
  percentPot,
  elapsedMs: iteration * 1000,
  etaMs,
  memoryMb: 5000,
  targetPct: 2.5,
});

describe("the store", () => {
  beforeEach(() => {
    window.location.hash = "";
  });

  it("starts a solve from the form, follows it to its end and goes to its row", async () => {
    const req = multiwayRequestOf({ ...setupFromLine(lineInput()), board: ["Qs", "7h", "2d"] }) as MultiwaySolveRequest;
    const calls: string[] = [];
    setInvokeHandler((command) => {
      calls.push(command);
      if (command === "multiway_solve_start") return "row-7";
      if (command === "multiway_list") return [];
      return null;
    });
    const answer = await startMultiway(req);
    expect(answer).toEqual({ ok: true, id: "row-7" });
    expect(window.location.hash).toBe(`#/solver/${encodeURIComponent(multiwayParam("row-7"))}`);
    expect(multiwayState().running).toMatchObject({ id: "row-7", name: req.name, board: ["Qs", "7h", "2d"], own: true });
    await tick();
    fireEvent("multiway://progress", progress("row-7", 20, 9.5));
    fireEvent("multiway://progress", progress("row-7", 21, 9.5, 60_000));
    fireEvent("multiway://progress", progress("row-7", 40, 3.1, 30_000));
    expect(multiwayState().running?.samples).toEqual([
      { iteration: 20, pct: 9.5 },
      { iteration: 40, pct: 3.1 },
    ]);
    expect(multiwayState().running?.share).toBeCloseTo(40_000 / 70_000, 6);
    const stats = { iterations: 60, nashConvPct: 2.2, stoppedBy: "target", seconds: 60, peakMb: 5000, threads: 9, storage: "f32", values: [2, 3, 2.6], gains: [0, 0, 0], chunkBytes: 1, seats: ["BB", "UTG", "BTN"] };
    fireEvent("multiway://done", { id: "row-7", ok: true, error: null, stats });
    await tick();
    expect(multiwayState().running).toBeNull();
    expect(multiwayState().finished).toMatchObject({ id: "row-7", ok: true, stats: { nashConvPct: 2.2 } });
    expect(calls).toContain("multiway_solve_start");
  });

  it("brings back a refusal as its message, and nothing runs", async () => {
    const req = multiwayRequestOf({ ...setupFromLine(lineInput()), board: ["Qs", "7h", "2d"] }) as MultiwaySolveRequest;
    setInvokeHandler((command) => {
      if (command === "multiway_solve_start") throw new Error("a nodelock or Custom solve is running: BB lock");
      return null;
    });
    const answer = await startMultiway(req);
    expect(answer).toEqual({ ok: false, message: "a nodelock or Custom solve is running: BB lock" });
    expect(multiwayState().running).toBeNull();
    expect(multiwayState().starting).toBe(false);
  });

  it("re-attaches to a solve running when the tab opens", async () => {
    setInvokeHandler((command) => {
      if (command === "multiway_solve_status") return { id: "row-9", progress: progress("row-9", 80, 2.9, 20_000) };
      if (command === "multiway_list") return [{ id: "row-9", name: "CO · BTN · BB · K♠5♥3♠", flop: "Ks5h3s" }];
      return null;
    });
    attachMultiway();
    await tick();
    await tick();
    expect(multiwayState().running).toMatchObject({ id: "row-9", own: false, name: "CO · BTN · BB · K♠5♥3♠", board: ["Ks", "5h", "3s"] });
    expect(multiwayState().running?.samples).toEqual([{ iteration: 80, pct: 2.9 }]);
    expect(multiwayState().saved).toBe(1);
  });

  it("holds the share up and never lets it go back", () => {
    const running: MultiwayRunning = { id: "x", name: null, board: [], progress: null, samples: [], share: null, own: false };
    const a = withProgress(running, progress("x", 40, 4, 40_000));
    expect(a.share).toBeCloseTo(0.5, 6);
    const b = withProgress(a, progress("x", 41, 4, 400_000));
    expect(b.share).toBeCloseTo(0.5, 6);
    expect(multiwayShare({ ...progress("x", 50, 2), phase: "saving" }, 0.6)).toBe(0.99);
  });
});

describe("the tab's pieces, rendered", () => {
  const setup: MultiwaySetup = { ...setupFromLine(lineInput()), board: ["Qs", "7h", "2d"] };
  const estimate = (over: Partial<MultiwayMemoryEstimate> = {}): EstimateState => ({
    status: "ready",
    value: {
      storage: "f32",
      memoryMb: 5000,
      f32Mb: 5000,
      i16Mb: 2800,
      totalMemoryMb: 16000,
      budgetMb: 6400,
      fits: true,
      refusal: null,
      threads: 9,
      nodes: 2_710_000,
      decisions: 900_000,
      entries: 557_000_000,
      hands: [159, 218, 274],
      ...over,
    },
  });
  const form = (props: Partial<Parameters<typeof SetupForm>[0]> = {}) =>
    render(
      createElement(SetupForm, {
        setup,
        seat: 0,
        onSeat: () => undefined,
        estimate: estimate(),
        blocked: null,
        message: null,
        showProblems: false,
        submitting: false,
        onChange: () => undefined,
        onSolve: () => undefined,
        ...props,
      }),
    );
  const m = en.nodelock.multiway;

  it("the setup: the line, the seats, the presets, the accuracy, the memory and the time", () => {
    const html = form();
    for (const text of ["Raise 2.5", "HJ, CO, SB fold", "8 bb", "97.5 bb", "Rake 5% · cap 3 bb", m.presets.fast, m.presets.standard, m.presets.custom, m.targets["2.5"], m.targets["1"]]) {
      expect(html).toContain(text);
    }
    expect(html.indexOf(">BB<")).toBeLessThan(html.indexOf(">UTG<", html.indexOf(m.ranges)));
    expect(html).toContain("About 5 GB of 16 GB · float32");
    expect(html).toMatch(/About \d+–\d+ min here · an estimate/);
    expect(html).toContain(`>${m.solve}</button>`);
    expect(html).not.toMatch(new RegExp(`disabled=""[^>]*>${m.solve}`));
  });

  it("the setup: a tree over the memory is refused before it starts", () => {
    const refusal = "This tree needs about 7.8 GB in 16-bit storage; a solve may take two fifths of the 16.0 GB here, 6.4 GB.";
    const html = form({ estimate: estimate({ fits: false, refusal, memoryMb: 7800, storage: "i16" }) });
    expect(html).toContain(refusal);
    expect(html).toContain(m.tooBig);
    expect(html).toMatch(new RegExp(`disabled=""[^>]*>${m.solve}`));
  });

  it("the setup: another solve running, and no flop yet", () => {
    expect(form({ blocked: m.nodelockRunning("BB lock") })).toContain(m.nodelockRunning("BB lock"));
    const html = form({ setup: { ...setup, board: [] }, estimate: { status: "none" } });
    expect(html).toContain(m.pickFlop);
    expect(html).toContain(m.noEstimate);
  });

  it("the progress: the line, the numbers, the sparkline and Cancel", () => {
    const running: MultiwayRunning = withProgress(
      withProgress({ id: "r", name: "UTG · BTN · BB · Q♠7♥2♦", board: ["Qs", "7h", "2d"], progress: null, samples: [], share: null, own: true }, progress("r", 20, 9.4)),
      progress("r", 40, 3.12, 120_000),
    );
    const html = render(createElement(ProgressPanel, { running, onCancel: () => undefined }));
    expect(html).toContain(m.solving("UTG · BTN · BB · Q♠7♥2♦"));
    expect(html).toContain("3.12% of the pot");
    expect(html).toContain("about 2:00 left");
    expect(html).toContain(">40<");
    expect(html).toContain("<polyline");
    expect(html).toContain(`>${m.cancel}</button>`);
    expect(html).toContain(m.target(2.5));
    expect(sparkPoints(running.samples, 160).split(" ")).toHaveLength(2);
    const starting = render(createElement(ProgressPanel, { running: { ...running, progress: null, samples: [], share: null }, onCancel: () => undefined }));
    expect(starting).toContain(m.starting);
  });

  it("the end: the badge, how it ran, each player's share of the pot", () => {
    const row = {
      status: "solved",
      summary_json: { iterations: 80, nashConvPct: 2.31, stoppedBy: "target", seconds: 290, peakMb: 4930, threads: 9, storage: "f32", values: [2.1, 3.62, 1.9], gains: [], chunkBytes: 1, seats: ["BB", "UTG", "BTN"] },
    } as unknown as NodeLockRow;
    const end = solveEnd(row, null)!;
    const html = render(createElement(EndPanel, { name: "UTG · BTN · BB · Q♠7♥2♦", end, targetPct: 2.5, onAgain: () => undefined }));
    expect(html).toContain(m.badge.target(2.31));
    expect(html).toContain("80 iterations · 4:50");
    expect(html).toContain("3.62 bb");
    expect(html).toContain(m.solveAgain);
    const plateau = solveEnd({ status: "solved", summary_json: { ...(row.summary_json as object), nashConvPct: 3.4, stoppedBy: "plateau" } }, null)!;
    expect(render(createElement(EndPanel, { name: "x", end: plateau, targetPct: 2.5, onAgain: null }))).toContain(m.badge.stopped(3.4));
    const cancelled = solveEnd(null, { id: "x", ok: false, error: "cancelled", stats: null })!;
    expect(render(createElement(EndPanel, { name: "x", end: cancelled, targetPct: 2.5, onAgain: null }))).toContain(m.cancelledWhy);
  });

  it("the Library's door: three players get the button, four get the reason", () => {
    const three = render(createElement(MultiwayDoor, { end: { set: SET, line: LINE, players: ["UTG", "BTN", "BB"] } }));
    expect(three).toContain(m.door("UTG, BTN and BB"));
    expect(three).toContain(`>${m.doorButton}</button>`);
    const four = render(createElement(MultiwayDoor, { end: { set: SET, line: "rcfcfc", players: ["UTG", "HJ", "BTN", "BB"] } }));
    expect(four).toContain(m.doorMany(4, "UTG, HJ, BTN and BB"));
    expect(four).not.toContain(m.doorButton);
  });
});
