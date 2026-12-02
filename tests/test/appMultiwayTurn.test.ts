/**
 * Live turns in the desktop app's three-way result view (`docs/MULTIWAY.md`
 * §5 M7, `app/src/solver/multiway/{turn.ts,walk.ts,LiveTurn.tsx}`): on the
 * M3 fixture chunk (a three-way flop on K♠5♥3♠, flop and turns stored) and
 * its first three-way turn re-solved natively with the default finer sizes
 * (`multiway-turn.{json,bin}`, written by `RAIL_MULTIWAY_FIXTURE=1 cargo
 * test -p rail-app --lib the_turn_fixture`):
 *
 * - the request, the same as the backend's (`turn_request_of`), and the
 *   sizes as the route keeps them;
 * - the walk's third layer: stored flop → live turn → a river below it, the
 *   EV offsets, the river's request from the live turn's own river sizes;
 * - the cache: once per key, joined while it runs, another turn cancels the
 *   running one, a failure not kept, progress for its own key only;
 * - the route; the sizes bar and the turn being solved, rendered.
 */
import "./support/appWindow";

import { readFileSync } from "node:fs";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";

import { DictProvider } from "../../app/src/i18n/index";
import { en } from "../../app/src/i18n/en";
import type { MultiwayMemoryEstimate, MultiwayTurnProgress, MultiwayTurnRequest, NodeLock } from "../../app/src/lib/ipc";
import { TurnSizesBar, turnTooBig } from "../../app/src/solver/multiway/LiveTurn";
import { MultiwayResult, storedTurnAt } from "../../app/src/solver/multiway/MultiwayResult";
import { riverRequestOf } from "../../app/src/solver/multiway/river";
import { multiwayParam, multiwayViewOf, multiwayViewParam, type MultiwayView } from "../../app/src/solver/multiway/spot";
import {
  cancelTurn,
  forgetTurns,
  LIVE_TURN_SIZES,
  parseTurnSizes,
  sizesList,
  solveTurn,
  turnCached,
  turnKey,
  turnPlays,
  turnRequestOf,
  turnRunning,
  turnShare,
  turnSizesText,
  turnTimeEstimate,
  type TurnRunner,
} from "../../app/src/solver/multiway/turn";
import { seatsAt } from "../../app/src/solver/multiway/view";
import { walk } from "../../app/src/solver/multiway/walk";
import { decodeMultiwayChunk } from "../../web/src/lib/solver/index";

const fixture = (name: string) => readFileSync(new URL(`../../core/rail-solver/tests/fixtures/${name}`, import.meta.url));
const chunk = decodeMultiwayChunk(new Uint8Array(fixture("multiway-chunk.bin")));
const turnBytes = new Uint8Array(fixture("multiway-turn.bin"));
const turn = decodeMultiwayChunk(turnBytes);
const river = decodeMultiwayChunk(new Uint8Array(fixture("multiway-river.bin")));
const turnFixture = JSON.parse(fixture("multiway-turn.json").toString("utf8")) as {
  deal: number;
  card: string;
  path: string;
  sizes: string;
  request: MultiwayTurnRequest & { spot: { ranges: number[][] } };
};
const tm = en.nodelock.multiway.result.turn;

/** The steps of a chunk path (`X-X|2s|X-B4`). */
const stepsOf = (path: string) => path.split(/[|-]/).filter(Boolean);
const TURN_STEPS = [...stepsOf(turnFixture.path), turnFixture.card];

const render = (element: ReactElement) => renderToStaticMarkup(createElement(DictProvider, { locale: "en" }, element));
const view = (at = "", over: Partial<MultiwayView> = {}): MultiwayView => ({ at, tab: "strategy", include: [], exclude: [], live: "", ...over });
const row = { id: "mw-1", name: "BB · UTG · BTN · K♠5♥3♠" } as NodeLock;

/** A backend stand-in: answers with `answer`, records what it was asked, sends progress to its listeners. */
function runner(answer: (req: MultiwayTurnRequest) => Promise<Uint8Array> = () => Promise.resolve(turnBytes)) {
  const asked: MultiwayTurnRequest[] = [];
  const cancelled: (string | null)[] = [];
  const listeners = new Set<(p: MultiwayTurnProgress) => void>();
  const run: TurnRunner = {
    solve: (req) => {
      asked.push(req);
      return answer(req);
    },
    cancel: (key) => {
      cancelled.push(key);
      return Promise.resolve(true);
    },
    onProgress: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const send = (p: Partial<MultiwayTurnProgress> & { key: string }) => {
    for (const l of listeners) l({ iteration: 10, percentPot: 3, elapsedMs: 100, targetPct: 1, maxIterations: 400, ...p });
  };
  return { run, asked, cancelled, listeners, send };
}

beforeEach(() => forgetTurns());

describe("a live turn's request", () => {
  it("asks the backend what the backend would ask itself", () => {
    expect(turnSizesText(LIVE_TURN_SIZES)).toBe(turnFixture.sizes);
    const key = turnKey("fixture", turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES).replace(/^fixture\|/, "fixture|");
    const req = turnRequestOf(chunk, turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES, key);
    const want = turnFixture.request;
    expect(req.key).toBe(want.key);
    expect(req.seats).toEqual(want.seats);
    const { ranges, ...spot } = req.spot;
    const { ranges: wantRanges, ...wantSpot } = want.spot;
    expect(spot).toEqual(wantSpot);
    expect(spot.board).toEqual(["Ks", "5h", "3s", turnFixture.card]);
    expect(spot.raiseCaps).toEqual([1, 0]);
    expect(spot.menus[0][0]).toEqual({ bet: [0.33, 0.75, 1.25], raise: [0.75], allIn: true, allInMaxPot: 3 });
    expect(spot.menus[1][2]).toEqual({ bet: [0.33, 0.75, 1.25], raise: [], allIn: true, allInMaxPot: 3 });
    ranges.forEach((weights, seat) => {
      expect(weights).toHaveLength(1326);
      (weights as number[]).forEach((w, i) => expect(w).toBeCloseTo(wantRanges[seat][i], 9));
    });
    expect(turnPlays(chunk, turnFixture.deal)).toBe(true);
    // Not a turn deal: the flop's decision, a river deal.
    expect(() => turnRequestOf(chunk, 0, "Ac", LIVE_TURN_SIZES, "x")).toThrow();
    const riverDeal = chunk.nodes.findIndex((n) => n.kind === "chance" && n.cut);
    expect(() => turnRequestOf(chunk, riverDeal, "Ac", LIVE_TURN_SIZES, "x")).toThrow();
  });

  it("keeps the sizes in the route as text", () => {
    const sizes = { turn: { bet: [25, 66.5], raise: [] }, river: { bet: [50], raise: [100, 200] } };
    expect(turnSizesText(sizes)).toBe("25-66.5_50r100-200");
    expect(parseTurnSizes("25-66.5_50r100-200")).toEqual(sizes);
    expect(parseTurnSizes(turnSizesText(LIVE_TURN_SIZES))).toEqual(LIVE_TURN_SIZES);
    for (const bad of [null, "", "33", "33_", "_33", "33r_33r", "75-33_50", "1-2-3-4_5", "33_33_33", "33x_50", "0_50", "33rr5_50"]) {
      expect(parseTurnSizes(bad), String(bad)).toBeNull();
    }
    // A street with no bet is not a live turn's either (nothing to re-solve finer).
    expect(parseTurnSizes("r75_33")).toBeNull();
  });
});

describe("walking a live turn", () => {
  it("stops at the turn card until it is solved, then walks it as a layer of its own", () => {
    const pending = walk(chunk, TURN_STEPS, null, { chunk: null });
    expect(pending.at).toEqual({ kind: "turn", deal: turnFixture.deal, card: turnFixture.card });
    expect(pending.steps).toEqual(TURN_STEPS);
    // The stored turn without live turns: its own decision.
    expect(walk(chunk, TURN_STEPS).at).toMatchObject({ kind: "decision", layer: 0 });

    const live = walk(chunk, TURN_STEPS, null, { chunk: turn });
    expect(live.at).toEqual({ kind: "decision", layer: 1, node: 0 });
    expect(live.layers.map((l) => l.kind)).toEqual(["stored", "turn"]);
    const deal = chunk.nodes[turnFixture.deal];
    live.layers[1].offset.forEach((o, seat) => expect(o).toBeCloseTo(-deal.contrib[seat], 9));
    expect(live.visits.at(-1)).toMatchObject({ layer: 0, node: turnFixture.deal });
    // The live turn's tree is the finer one: three bets and all-in at its first decision.
    expect(turn.nodes[0].labels.filter((l) => l.startsWith("B")).length).toBe(3);
    // Its seats' EVs read net from the flop: at the turn's root they add to what the stored turn's seats hold, roughly.
    const here = seatsAt(live.layers[1], 0, turn.header.board);
    const stored = seatsAt({ chunk, offset: [0, 0, 0] }, chunk.nodes[turnFixture.deal].children[chunk.nodes[turnFixture.deal].labels.indexOf(turnFixture.card)], turn.header.board);
    const sum = (xs: typeof here) => xs.reduce((a, s) => a + (s.ev ?? 0), 0);
    expect(Math.abs(sum(here) - sum(stored))).toBeLessThan(0.05 * turn.header.pot);
  });

  it("goes on to a river below the live turn, re-solved with the live river's sizes", () => {
    // Check the live turn down to its first river deal.
    let node = 0;
    const steps = [...TURN_STEPS];
    while (turn.nodes[node].kind === "action") {
      steps.push("X");
      node = turn.nodes[node].children[turn.nodes[node].labels.indexOf("X")];
    }
    const card = turn.nodes[node].labels.find((c) => !turn.header.board.includes(c))!;
    steps.push(card);
    const pending = walk(chunk, steps, null, { chunk: turn });
    expect(pending.at).toEqual({ kind: "river", layer: 1, deal: node, card });
    const req = riverRequestOf(turn, node, card);
    expect(req.spot.board).toEqual([...turn.header.board, card]);
    expect(req.spot.menus).toEqual([turn.header.tree.menus[1]]);
    expect(req.spot.menus[0][0].bet).toEqual([0.33, 0.75, 1.25]);
    expect(req.spot.pot).toBeCloseTo(turn.header.pot + turn.nodes[node].contrib.reduce((a, b) => a + b, 0), 9);

    // With a river's chunk: its third layer, the offsets added up.
    const walked = walk(chunk, steps, river, { chunk: turn });
    expect(walked.at).toMatchObject({ kind: "decision", layer: 2 });
    expect(walked.layers.map((l) => l.kind)).toEqual(["stored", "turn", "river"]);
    const deal = chunk.nodes[turnFixture.deal];
    walked.layers[2].offset.forEach((o, seat) => expect(o).toBeCloseTo(-deal.contrib[seat] - turn.nodes[node].contrib[seat], 9));
  });

  it("knows the stored turn the walk reaches", () => {
    expect(storedTurnAt(chunk, walk(chunk, []))).toBeNull();
    expect(storedTurnAt(chunk, walk(chunk, stepsOf(turnFixture.path)))).toEqual({ deal: turnFixture.deal, card: null });
    expect(storedTurnAt(chunk, walk(chunk, TURN_STEPS))).toEqual({ deal: turnFixture.deal, card: turnFixture.card });
    expect(storedTurnAt(chunk, walk(chunk, TURN_STEPS, null, { chunk: null }))).toEqual({ deal: turnFixture.deal, card: turnFixture.card });
    expect(storedTurnAt(chunk, walk(chunk, [...TURN_STEPS, "X"], null, { chunk: turn }))).toEqual({ deal: turnFixture.deal, card: turnFixture.card });
  });
});

describe("the live turns kept", () => {
  it("solves a turn once, joins it while it runs, and keeps it", async () => {
    const backend = runner();
    const key = turnKey("mw-1", turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES);
    const heard: MultiwayTurnProgress[] = [];
    const a = solveTurn(key, chunk, turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES, backend.run, (p) => heard.push(p));
    const b = solveTurn(key, chunk, turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES, backend.run);
    expect(turnRunning()?.key).toBe(key);
    backend.send({ key: "someone else's" });
    backend.send({ key, iteration: 40, percentPot: 1.6 });
    expect(heard.map((p) => p.iteration)).toEqual([40]);
    expect(turnRunning()?.progress?.percentPot).toBe(1.6);
    const [x, y] = await Promise.all([a, b]);
    expect(x).toBe(y);
    expect(backend.asked).toHaveLength(1);
    expect(backend.asked[0].key).toBe(key);
    expect(backend.asked[0].spot.board).toHaveLength(4);
    expect(x.header.streets).toEqual(["turn"]);
    expect(turnCached(key)).toBe(x);
    expect(turnRunning()).toBeNull();
    expect(backend.listeners.size).toBe(0);
    await solveTurn(key, chunk, turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES, backend.run);
    expect(backend.asked).toHaveLength(1);
  });

  it("cancels the running turn for another, and keeps no failure", async () => {
    const fails: ((e: Error) => void)[] = [];
    const backend = runner(() => new Promise<Uint8Array>((_, reject) => fails.push(reject)));
    const fail = (e: Error) => fails[0](e);
    const one = turnKey("mw-1", turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES);
    const first = solveTurn(one, chunk, turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES, backend.run);
    const other = chunk.nodes[turnFixture.deal].labels.find((c) => c !== turnFixture.card)!;
    const two = turnKey("mw-1", turnFixture.deal, other, LIVE_TURN_SIZES);
    void solveTurn(two, chunk, turnFixture.deal, other, LIVE_TURN_SIZES, backend.run).catch(() => undefined);
    expect(backend.cancelled).toEqual([one]);
    fail(new Error("cancelled"));
    cancelTurn(backend.run);
    expect(backend.cancelled).toEqual([one, two]);
    await expect(first).rejects.toThrow();
    expect(turnCached(one)).toBeNull();
  });

  it("measures how far a solve is, and roughly how long one takes", () => {
    expect(turnShare(null)).toBe(0);
    expect(turnShare({ key: "k", iteration: 40, percentPot: 2, elapsedMs: 0, targetPct: 1, maxIterations: 400 })).toBeCloseTo(0.5, 9);
    expect(turnShare({ key: "k", iteration: 399, percentPot: 0.5, elapsedMs: 0, targetPct: 1, maxIterations: 400 })).toBe(0.99);
    expect(turnTimeEstimate(0, 9)).toBeNull();
    // M7's measurements: 31 M entries ≈ 0.22 s an iteration on 9 threads, ~110 iterations to 1%.
    const t = turnTimeEstimate(31_400_000, 9)!;
    expect(t.low).toBeLessThan(25);
    expect(t.high).toBeGreaterThan(25);
    const tooBig = (memoryMb: number, budgetMb: number | null) => turnTooBig({ memoryMb, budgetMb });
    expect([tooBig(300, 6400), tooBig(2100, 6400), tooBig(900, 800), tooBig(1900, null)]).toEqual([false, true, true, false]);
  });
});

describe("the route", () => {
  it("keeps the live sizes after the steps", () => {
    const v = view("X-X-X-Ac", { live: turnFixture.sizes });
    const param = multiwayParam("mw-1", multiwayViewParam(v));
    expect(param).toBe(`multiway=mw-1&at=X-X-X-Ac&live=${turnFixture.sizes}`);
    expect(multiwayViewOf(param)).toEqual(v);
    expect(multiwayViewOf("multiway=mw-1&live=%3Cx%3E").live).toBe("");
  });
});

describe("live turns rendered", () => {
  const estimate = (): Promise<MultiwayMemoryEstimate> => new Promise(() => undefined);

  it("offers finer turn sizes once the walk reaches a turn", () => {
    const stored = render(createElement(TurnSizesBar, { chunk, deal: turnFixture.deal, card: turnFixture.card, live: null, onLive: () => undefined, estimate }));
    expect(stored).toContain(tm.label);
    expect(stored).toContain(tm.stored);
    expect(stored).toContain(tm.live);
    // The solve's own sizes: the fixture's turn and river menus.
    const own = chunk.header.tree.menus[1][0].bet.map((x) => Math.round(x * 1000) / 10);
    expect(stored).toContain(tm.sizes(sizesList(own), ""));
    expect(stored).not.toContain(tm.edit);

    const editing = render(
      createElement(TurnSizesBar, { chunk, deal: turnFixture.deal, card: turnFixture.card, live: LIVE_TURN_SIZES, onLive: () => undefined, estimate, initiallyEditing: true }),
    );
    expect(editing).toContain(tm.sizes("33 · 75 · 125", "75"));
    expect(editing).toContain(tm.close);
    expect(editing).toContain(tm.apply);
    for (const size of ["33%", "75%", "125%"]) expect(editing).toContain(size);
    expect(editing).toContain(tm.counting);
  });

  it("solves a live turn with the Library's block, Cancel back to the stored turn", () => {
    const backend = runner(() => new Promise<Uint8Array>(() => undefined));
    const out = render(
      createElement(MultiwayResult, {
        id: "mw-1",
        row,
        chunk,
        view: view(TURN_STEPS.join("-"), { live: turnFixture.sizes }),
        onView: () => undefined,
        runRiver: () => new Promise<Uint8Array>(() => undefined),
        runTurn: backend.run,
        estimateTurn: estimate,
      }),
    );
    expect(out).toContain("Solving the turn");
    expect(out).toContain(tm.note.replace(/'/g, "&#x27;"));
    expect(out).toContain(tm.cancel);
    expect(out).toContain("Solving 0%");
    expect(out).toContain(tm.label);
  });

  it("walks a live turn solved before, marked live on the strip", async () => {
    const backend = runner();
    const key = turnKey("mw-1", turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES);
    await solveTurn(key, chunk, turnFixture.deal, turnFixture.card, LIVE_TURN_SIZES, backend.run);
    const out = render(
      createElement(MultiwayResult, {
        id: "mw-1",
        row,
        chunk,
        view: view(TURN_STEPS.join("-"), { live: turnFixture.sizes }),
        onView: () => undefined,
        runRiver: () => new Promise<Uint8Array>(() => undefined),
        runTurn: backend.run,
        estimateTurn: estimate,
      }),
    );
    expect(out).toContain(`>${tm.liveTag}<`);
    expect(out).not.toContain("Solving the turn");
    expect(out).toContain("BB to act");
    // The finer bets of the live turn on its decision card.
    expect(out.match(/Bet \d+%/g)?.length ?? 0).toBeGreaterThanOrEqual(1);
  });
});
