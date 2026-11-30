/**
 * The web Hands panel's "Solver" (`web/src/lib/analysis/handSpot.ts`) opens
 * the Solver library where the desktop app's replayer button does
 * (`app/src/solver/handSpot.ts`): the same decision, the same spot and the
 * same address parameters, which the web's `/solver` reads.
 */
import { describe, expect, it } from "vitest";

import type { DecisionAnalysis } from "../../web/src/lib/analysis/types";
import type { PhfHand } from "../../web/src/lib/phf/types";
import { handSpotOf } from "../../web/src/lib/analysis/handSpot";
import { handSpotOf as appHandSpotOf } from "../../app/src/solver/handSpot";
import { paths } from "../../web/src/lib/routes";

const SET = "nlhe-cash-6max-100bb";

function decision(order: number, actionIndex: number, street: string, facts: Record<string, unknown>): DecisionAnalysis {
  return {
    order,
    actionIndex,
    street,
    facts: {
      holeCards: ["Ah", "Kd"],
      position: "BTN",
      board: [],
      effStackBb: 100,
      chart: null,
      flop: null,
      players: 2,
      ...facts,
    },
  } as unknown as DecisionAnalysis;
}

const open = decision(0, 3, "preflop", { chart: { set: SET, line: "f" } });
const flopHeadsUp = decision(1, 9, "flop", { board: ["Qs", "7h", "2c"], players: 2 });
const flopMultiway = decision(1, 9, "flop", { board: ["Qs", "7h", "2c"], players: 3 });
const turn = decision(2, 14, "turn", { board: ["Qs", "7h", "2c", "9d"], players: 3 });
const flopGraded = decision(1, 9, "flop", {
  board: ["Qs", "7h", "2c"],
  flop: { line: "btn-bb", flop: "Qs7h2c", mapped: false, path: "X-B1.82" },
});

const carryHand = {
  game: { bigBlind: 2 },
  actions: [
    { index: 0, street: "preflop", seat: 1, type: "raise", amount: 6, allIn: false },
    { index: 1, street: "preflop", seat: 2, type: "call", amount: 6, allIn: false },
    { index: 2, street: "flop", seat: 2, type: "check", amount: 0, allIn: false },
    { index: 3, street: "flop", seat: 1, type: "bet", amount: 4, allIn: false },
    { index: 4, street: "flop", seat: 2, type: "call", amount: 4, allIn: false },
    { index: 5, street: "turn", seat: 2, type: "bet", amount: 15, allIn: false },
  ],
} as unknown as PhfHand;
const carryDecisions = [
  decision(0, 0, "preflop", { chart: { set: SET, line: "fffr" }, holeCards: ["8c", "7c"] }),
  decision(1, 3, "flop", { board: ["As", "Kh", "7d"], holeCards: ["8c", "7c"], flop: { line: "btn-bb", flop: "AsKh8d", mapped: true } }),
  decision(2, 6, "turn", { board: ["As", "Kh", "7d", "2c"], holeCards: ["8c", "7c"] }),
];

const CASES: Array<[string, DecisionAnalysis[], PhfHand | undefined, Parameters<typeof handSpotOf>[2]]> = [
  ["a preflop decision", [open], undefined, null],
  ["a heads-up flop with no tree", [open, flopHeadsUp], undefined, { kind: "action", actionIndex: 9 }],
  ["a graded flop decision", [open, flopGraded], undefined, { kind: "street", street: "flop" }],
  ["a multiway flop", [open, flopMultiway, turn], undefined, { kind: "action", actionIndex: 14 }],
  ["a turn on a representative flop", carryDecisions, carryHand, { kind: "action", actionIndex: 6 }],
  ["a short stack", [decision(0, 3, "preflop", { chart: { set: SET, line: "f" }, effStackBb: 62.4 })], undefined, null],
  ["nothing in the charts", [flopMultiway, turn], undefined, null],
];

describe("the web's hand spot", () => {
  it.each(CASES)("is the app's for %s", (_name, decisions, hand, position) => {
    const web = handSpotOf(decisions, hand as PhfHand, position);
    const app = appHandSpotOf(decisions as never, hand, position);
    expect(web?.param ?? null).toBe(app?.param ?? null);
    expect(web?.approx ?? null).toBe(app?.approx ?? null);
  });

  it("links a flop decision to its path and the hero, on /solver", () => {
    const spot = handSpotOf([open, flopGraded], undefined as unknown as PhfHand, { kind: "street", street: "flop" });
    const href = paths.solverAt(spot?.param ?? "");
    const query = new URL(href, "https://rail.example").searchParams;
    expect(href.startsWith("/solver?")).toBe(true);
    expect(Object.fromEntries(query)).toMatchObject({ set: SET, flop: "Qs7h2c", path: "X-B1.82", hero: "AhKd", pos: "BTN" });
    expect(paths.solverAt("")).toBe("/solver");
  });
});
