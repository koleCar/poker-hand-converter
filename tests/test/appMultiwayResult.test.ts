/**
 * The desktop app's three-way result view (`docs/MULTIWAY.md` §5 M6,
 * `app/src/solver/multiway/{walk,river,view}.ts`, `MultiwayResult.tsx`), on
 * the M3 fixture chunk (a three-way flop on K♠5♥3♠ stored as the app stores
 * one: flop and turns, the river deals cut) and a river the native engine
 * re-solved below its first turn fold (`multiway-river.{json,bin}`, written
 * by `RAIL_MULTIWAY_FIXTURE=1 cargo test -p rail-app --lib the_river_fixture`):
 *
 * - the walk: steps from the flop, a fold and the heads-up from there, the
 *   turn's card, a river to solve, the river's decisions, the end of a hand,
 *   steps that do not fit;
 * - the river's request, the same as the backend's (`river_request_of`), and
 *   the river cache;
 * - each seat's EV and range at a node, the grid model, the route;
 * - the view rendered: the strip, the EV chips, the heads-up card, the
 *   ranges, Lock off, a river being solved.
 */
import "./support/appWindow";

import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";

import { DictProvider } from "../../app/src/i18n/index";
import { en } from "../../app/src/i18n/en";
import type { MultiwayRiverRequest, NodeLock } from "../../app/src/lib/ipc";
import { MultiwayResult } from "../../app/src/solver/multiway/MultiwayResult";
import { forgetRivers, riverCached, riverKey, riverOffset, riverRequestOf, solveRiver } from "../../app/src/solver/multiway/river";
import { multiwayParam, multiwayViewOf, multiwayViewParam, type MultiwayView } from "../../app/src/solver/multiway/spot";
import { className, classSize, seatsAt, strategyModel } from "../../app/src/solver/multiway/view";
import { boardAt, isCard, parseSteps, riverPlays, stepBack, stepsText, walk, type Layer } from "../../app/src/solver/multiway/walk";
import { solverEn } from "../../web/src/lib/i18n/ns/solver.en";
import { decodeMultiwayChunk, type MultiwayChunk } from "../../web/src/lib/solver/index";

const fixture = (name: string) => readFileSync(new URL(`../../core/rail-solver/tests/fixtures/${name}`, import.meta.url));
const chunk = decodeMultiwayChunk(new Uint8Array(fixture("multiway-chunk.bin")));
const river = decodeMultiwayChunk(new Uint8Array(fixture("multiway-river.bin")));
const riverFixture = JSON.parse(fixture("multiway-river.json").toString("utf8")) as {
  deal: number;
  card: string;
  path: string;
  request: { seats: string[]; spot: MultiwayRiverRequest["spot"] & { ranges: number[][] } };
};
const m = en.nodelock.multiway.result;

/** The steps of a chunk path (`X-X|2s|X-B4`). */
const stepsOf = (path: string) => path.split(/[|-]/).filter(Boolean);
const STORED: Layer = { chunk, offset: [0, 0, 0] };

const render = (element: ReactElement) => renderToStaticMarkup(createElement(DictProvider, { locale: "en" }, element));
const view = (at = "", over: Partial<MultiwayView> = {}): MultiwayView => ({ at, tab: "strategy", include: [], exclude: [], live: "", ...over });
const row = { id: "mw-1", name: "BB · UTG · BTN · K♠5♥3♠" } as NodeLock;

describe("walking a three-way solve", () => {
  it("starts at the flop's first decision", () => {
    const w = walk(chunk, []);
    expect(w.at).toEqual({ kind: "decision", layer: 0, node: 0 });
    expect(w.visits).toEqual([]);
    expect(chunk.nodes[0].player).toBe(0);
  });

  it("walks actions and the turn's card to a turn decision", () => {
    const steps = ["X", "X", "X", "2s"];
    const w = walk(chunk, steps);
    expect(w.steps).toEqual(steps);
    expect(w.at.kind).toBe("decision");
    if (w.at.kind !== "decision") return;
    expect(chunk.nodes[w.at.node].path).toBe("X-X-X|2s|");
    expect(chunk.nodes[w.at.node].street).toBe("turn");
    expect(w.visits.map((v) => v.depth)).toEqual([0, 1, 2, 3]);
    expect(boardAt(chunk, w.at.node)).toEqual(["Ks", "5h", "3s", "2s"]);
    // Without the card: the deal, its card to pick.
    const deal = walk(chunk, ["X", "X", "X"]);
    expect(deal.at.kind).toBe("deal");
  });

  it("stops a river at its card until it is solved, then walks it", () => {
    const steps = [...stepsOf(riverFixture.path), riverFixture.card];
    const pending = walk(chunk, steps);
    expect(pending.at).toEqual({ kind: "river", layer: 0, deal: riverFixture.deal, card: riverFixture.card });
    expect(chunk.nodes[riverFixture.deal].cut).toBe(true);
    expect(riverPlays(chunk, riverFixture.deal)).toBe(true);
    const solved = walk(chunk, steps, river);
    expect(solved.at).toEqual({ kind: "decision", layer: 1, node: 0 });
    // The river's first decision is the first seat still in: BB folded on the turn.
    expect(river.nodes[0].live).toEqual([false, true, true]);
    expect(river.nodes[0].player).toBe(1);
    // A river step after the card is walked in the river's chunk.
    const label = river.nodes[0].labels[0];
    const deeper = walk(chunk, [...steps, label], river);
    expect(deeper.steps).toEqual([...steps, label]);
    expect(deeper.visits.at(-1)).toMatchObject({ layer: 1, node: 0, edge: 0 });
  });

  it("ends a hand where everyone but one folds, and shows down after an all-in", () => {
    // BB checks, UTG checks, BTN checks; turn: BB checks, UTG checks, BTN bets, BB folds, UTG folds.
    const fold = walk(chunk, ["X", "X", "X", "2s", "X", "X", "B4", "F", "F"]);
    expect(fold.at).toMatchObject({ kind: "over", winner: 2 });
    // An all-in called down: nothing to decide on the river.
    const allIn = chunk.nodes.findIndex((n) => n.kind === "chance" && n.cut && !riverPlays(chunk, chunk.nodes.indexOf(n)));
    expect(allIn).toBeGreaterThan(0);
    const steps = [...stepsOf(chunk.nodes[allIn].path), chunk.nodes[allIn].labels[0]];
    expect(walk(chunk, steps).at).toMatchObject({ kind: "over", winner: null });
  });

  it("drops the steps that do not fit, and reads the route's", () => {
    expect(walk(chunk, ["X", "B99", "C"]).steps).toEqual(["X"]);
    expect(parseSteps("X-X-B14.85-F-C-Td-A97.5")).toEqual(["X", "X", "B14.85", "F", "C", "Td", "A97.5"]);
    expect(parseSteps("X-<script>")).toEqual([]);
    expect(parseSteps(null)).toEqual([]);
    expect(stepsText(["X", "B4", "2s"])).toBe("X-B4-2s");
    expect(stepBack(["X", "B4"])).toEqual(["X"]);
    expect(isCard("As")).toBe(true);
    expect(isCard("A97.5")).toBe(false);
  });
});

describe("a river below a stored turn", () => {
  beforeEach(() => forgetRivers());

  it("asks the backend what the backend would ask itself", () => {
    const req = riverRequestOf(chunk, riverFixture.deal, riverFixture.card);
    const want = riverFixture.request;
    expect(req.seats).toEqual(want.seats);
    const { ranges, ...spot } = req.spot;
    const { ranges: wantRanges, ...wantSpot } = want.spot;
    expect(spot).toEqual(wantSpot);
    expect(spot.folded).toEqual([0]);
    expect(spot.board).toEqual(["Ks", "5h", "3s", "2s", "Ac"]);
    expect(ranges).toHaveLength(3);
    ranges.forEach((weights, seat) => {
      expect(weights).toHaveLength(1326);
      (weights as number[]).forEach((w, i) => expect(w).toBeCloseTo(wantRanges[seat][i], 9));
    });
    // The pot then, every seat's chips in; the shift back to net from the flop.
    const deal = chunk.nodes[riverFixture.deal];
    expect(spot.pot).toBeCloseTo(chunk.header.pot + deal.contrib.reduce((a, b) => a + b, 0), 9);
    expect(riverOffset(chunk, riverFixture.deal)).toEqual(deal.contrib.map((c) => -c));
    expect(() => riverRequestOf(chunk, 0, "Ac")).toThrow();
  });

  it("solves a river once and keeps it", async () => {
    let asked = 0;
    const bytes = new Uint8Array(fixture("multiway-river.bin"));
    const run = (req: MultiwayRiverRequest) => {
      asked += 1;
      expect(req.spot.board).toHaveLength(5);
      return Promise.resolve(bytes);
    };
    const key = riverKey("mw-1", riverFixture.deal, riverFixture.card);
    expect(riverCached(key)).toBeNull();
    const a = await solveRiver(key, chunk, riverFixture.deal, riverFixture.card, run);
    const b = await solveRiver(key, chunk, riverFixture.deal, riverFixture.card, run);
    expect(asked).toBe(1);
    expect(a).toBe(b);
    expect(a.header.streets).toEqual(["river"]);
    // A failure is not kept: the next open asks again.
    const other = riverKey("mw-1", riverFixture.deal, "Kd");
    await expect(solveRiver(other, chunk, riverFixture.deal, "Kd", () => Promise.reject(new Error("no")))).rejects.toThrow("no");
    expect(riverCached(other)).toBeNull();
  });
});

describe("what a decision shows", () => {
  it("gives each seat in its EV and range, a folded seat none", () => {
    const seats = seatsAt(STORED, 0, chunk.header.board);
    expect(seats.map((s) => s.name)).toEqual(["BB", "UTG", "BTN"]);
    expect(seats.every((s) => s.live)).toBe(true);
    expect(seats[0].acting).toBe(true);
    // At the root each seat's EV over its range (its opponents' deals weighed in) is its value of the game.
    seats.forEach((s, seat) => expect(Math.abs(s.ev! - chunk.header.values[seat])).toBeLessThan(0.01));
    expect(seats[0].combos).toBeGreaterThan(0);
    // On the river below BB's fold: BB is out, the two others' EVs net from the flop.
    const layer: Layer = { chunk: river, offset: riverOffset(chunk, riverFixture.deal) };
    const there = seatsAt(layer, 0, river.header.board);
    expect(there[0].live).toBe(false);
    expect(there[0].ev).toBeNull();
    expect(there[1].ev).not.toBeNull();
    // What the two left win, less what they put in: the pot less rake, minus their chips in.
    const deal = chunk.nodes[riverFixture.deal];
    const net = river.header.values[1] + river.header.values[2] - deal.contrib[1] - deal.contrib[2];
    expect(net).toBeLessThanOrEqual(river.header.pot - deal.contrib[1] - deal.contrib[2] + 1e-6);
  });

  it("builds the acting seat's grid as the Library's", () => {
    const model = strategyModel(STORED, 0, chunk.header.board, solverEn, "root");
    expect(model.actor).toBe("BB");
    const share = model.actions.reduce((sum, a) => sum + a.share, 0);
    expect(share).toBeCloseTo(1, 6);
    expect(model.actions.map((a) => a.share)).toEqual(chunk.frequency(0).map((f) => expect.closeTo(f, 6)));
    expect(model.classes).toHaveLength(169);
    const shown = model.classes.filter((c) => c.state === "in");
    expect(shown.length).toBeGreaterThan(0);
    for (const c of shown) expect(c.freq.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    const k = model.classes.findIndex((c) => c.state === "in");
    expect(model.combos!(k).length).toBeGreaterThan(0);
    expect(className(0)).toBe("AA");
    expect(className(1)).toBe("AKs");
    expect(className(13)).toBe("AKo");
    expect([classSize(0), classSize(1), classSize(13)]).toEqual([6, 4, 12]);
    // A filter that lets nothing through leaves no reach.
    const none = strategyModel(STORED, 0, chunk.header.board, solverEn, "root", new Uint8Array(chunk.hands[0].length));
    expect(none.reach).toBe(0);
  });
});

describe("the route", () => {
  it("keeps where the view stands after the id", () => {
    const v = view("X-X-X-2s", { tab: "ranges", include: ["made:topPair"], exclude: ["suit:1s"] });
    const param = multiwayParam("mw-1", multiwayViewParam(v));
    expect(param).toBe("multiway=mw-1&at=X-X-X-2s&view=ranges&in=made%3AtopPair&out=suit%3A1s");
    expect(multiwayViewOf(param)).toEqual(v);
    expect(multiwayParam("mw-1", multiwayViewParam(view()))).toBe("multiway=mw-1");
    expect(multiwayViewOf("multiway=mw-1&at=%3Cx%3E&view=nope&in=bad")).toEqual(view());
  });
});

describe("the result view rendered", () => {
  const html = (v: MultiwayView) =>
    render(createElement(MultiwayResult, { id: "mw-1", row, chunk, view: v, onView: () => undefined, runRiver: () => new Promise<Uint8Array>(() => undefined) }));

  it("shows the flop's first decision with every seat's EV and Lock off", () => {
    const out = html(view());
    expect(out).toContain("Flop");
    expect(out).toContain("BB to act");
    for (const seat of ["BB", "UTG", "BTN"]) expect(out).toContain(m.evTitle(seat).replace(/'/g, "&#x27;"));
    expect(out).toContain(m.lockOff);
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>.*?Lock<\/button>/);
    expect(out).toContain("Strategy");
  });

  it("puts a heads-up card after a fold and greys the folder", () => {
    const out = html(view(`${stepsOf(riverFixture.path).join("-")}`));
    expect(out).toContain(m.folds("BB"));
    expect(out).toContain(m.headsUp("UTG", "BTN"));
    expect(out).toContain(m.blocks("BB").replace(/'/g, "&#x27;"));
    // The river's card to pick.
    expect(out).toContain("Pick the river card");
  });

  it("solves a river it has not seen", () => {
    const out = html(view([...stepsOf(riverFixture.path), riverFixture.card].join("-")));
    expect(out).toContain(m.solvingRiver);
  });

  it("shows the three ranges side by side", () => {
    const out = html(view("", { tab: "ranges" }));
    expect(out).toContain(m.rangesLabel);
    expect(out.match(/AKs/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it("shows how a hand ends", () => {
    expect(html(view("X-X-X-2s-X-X-B4-F-F"))).toContain(m.wins("BTN"));
  });
});

/** Keeps the chunk type in use for the helpers above. */
export type { MultiwayChunk };
