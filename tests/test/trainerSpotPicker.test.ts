/**
 * The Trainer's picked spots (`SpotPicker`, 2026-11-28): a spot walked the
 * Solver's way - the preflop line, the flop (picked or random), how the flop
 * went, the turn - deals exactly there; the seats alternate when asked; and
 * the settings keep all of it through a session's stored fields.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { loadCharts, type ChartSet } from "../../web/src/lib/charts/index.js";
import { cardIndex } from "../../web/src/lib/equity/evaluator.js";
import { dealPreflop, generateRiverSpot, generateTurnSpot } from "../../web/src/lib/training/index.js";
import { boardFrom, streetPattern } from "../../web/src/lib/training/river.js";
import { DEFAULT_SETTINGS, parseSettings, pickedLine, settingsFields, spotOptions, unavailable, type TrainerSettings } from "../../web/src/components/trainer/settings.js";
import { lineSettings, pickedPath } from "../../web/src/components/trainer/SpotPicker.js";
import { fileOf as chartFile } from "./charts/support.js";

const CHARTS: ChartSet = loadCharts(JSON.parse(readFileSync(chartFile("nlhe-cash-6max-100bb"), "utf8")));
const SET = "nlhe-cash-6max-100bb";
const picked = (patch: Partial<TrainerSettings>): TrainerSettings => ({ ...DEFAULT_SETTINGS, set: SET, ...patch });

describe("boardFrom", () => {
  const deck = Array.from({ length: 52 }, (_, i) => 51 - i);
  it("deals the deck's first cards when nothing is fixed (old seeds unchanged)", () => {
    expect(boardFrom(deck, 4, null)).toEqual(deck.slice(0, 4));
    expect(boardFrom(deck, 5, [null, null, null, null])).toEqual(deck.slice(0, 5));
  });
  it("keeps fixed cards in place and fills the rest from the deck without repeats", () => {
    const board = boardFrom(deck, 4, ["Ah", "Kd", "7c", null])!;
    expect(board.slice(0, 3)).toEqual([cardIndex("Ah"), cardIndex("Kd"), cardIndex("7c")]);
    expect(new Set(board).size).toBe(4);
    const turnOnly = boardFrom(deck, 4, [null, null, null, "2s"])!;
    expect(turnOnly[3]).toBe(cardIndex("2s"));
    expect(new Set(turnOnly).size).toBe(4);
  });
  it("refuses a card given twice or not a card", () => {
    expect(boardFrom(deck, 4, ["Ah", "Ah", null, null])).toBeNull();
    expect(boardFrom(deck, 4, ["Zz", null, null, null])).toBeNull();
  });
});

describe("a picked preflop line", () => {
  it("deals the decision at the end of the line, whatever the filters say", () => {
    const s = picked({ ...lineSettings(CHARTS, "fff"), seat: "UTG", family: "rfi" });
    expect(s.mode).toBe("preflop");
    const request = spotOptions("preflop", s);
    expect(request).toMatchObject({ kind: "preflop", options: { line: "fff" } });
    for (const seed of [1, 2, 3]) {
      const spot = dealPreflop(CHARTS, request.options as never, seed)!;
      expect(spot.line).toBe("fff");
      expect(spot.hero).toBe("BTN");
    }
  });

  it("reaching a heads-up flop makes it a flop spot, and says who is in and out of position", () => {
    const s = picked(lineSettings(CHARTS, "fffrfc"));
    expect(s.mode).toBe("flop");
    const path = pickedPath(CHARTS, s, "flop");
    expect(path.players).toEqual(["BB", "BTN"]);
  });

  it("a multiway line cannot be trained", () => {
    const s = picked(lineSettings(CHARTS, "fffrcc"));
    expect(pickedPath(CHARTS, s, s.mode === "focus" ? "preflop" : s.mode).problem).toBe("multiway");
  });
});

describe("a picked turn", () => {
  const s = picked({ ...lineSettings(CHARTS, "fffrfc"), flopCards: "AhKd7c", flopLine: "xb33", mode: "turn", turnCard: "2s", side: "oop" });

  it("requests the line, the board and the flop's action", () => {
    expect(pickedLine("turn", s)).toBe("btn-bb");
    expect(unavailable("turn", s)).toBeNull();
    const request = spotOptions("turn", s);
    expect(request).toMatchObject({ kind: "turn", options: { line: "btn-bb", seat: "oop", flopLine: "xb33", board: ["Ah", "Kd", "7c", "2s"] } });
  });

  it("deals on that board after that flop, the hero in the seat asked for", () => {
    const request = spotOptions("turn", s);
    const spot = generateTurnSpot(CHARTS, request.options as never, 7);
    expect(spot).not.toBeNull();
    expect(spot!.board).toEqual(["Ah", "Kd", "7c", "2s"]);
    expect(spot!.hero).toBe("BB");
    expect(spot!.villain).toBe("BTN");
    const flop = spot!.script.flop ?? [];
    expect(flop.map((act) => `${act.position} ${act.type}`)).toEqual(["BB check", "BTN bet", "BB call"]);
  });

  it("alternates the hero's seat every other deal", () => {
    const alt = { ...s, alternate: true };
    expect(spotOptions("turn", alt, 0).options).toMatchObject({ seat: "oop" });
    expect(spotOptions("turn", alt, 1).options).toMatchObject({ seat: "ip" });
    expect(spotOptions("turn", alt, 2).options).toMatchObject({ seat: "oop" });
  });

  it("a random turn keeps the picked flop", () => {
    const request = spotOptions("turn", { ...s, turnCard: null });
    const spot = generateTurnSpot(CHARTS, request.options as never, 11);
    expect(spot!.board.slice(0, 3)).toEqual(["Ah", "Kd", "7c"]);
  });
});

describe("a picked river", () => {
  it("plays the picked flop and turn lines", () => {
    const s = picked({ ...lineSettings(CHARTS, "fffrfc"), flopLine: "xx", turnLine: "b75", mode: "river", side: "ip" });
    const request = spotOptions("river", s);
    const spot = generateRiverSpot(CHARTS, request.options as never, 5);
    expect(spot).not.toBeNull();
    expect(spot!.hero).toBe("BTN");
    expect((spot!.script.flop ?? []).map((a) => a.type)).toEqual(["check", "check"]);
    expect((spot!.script.turn ?? []).map((a) => a.type)).toEqual(["bet", "call"]);
  });

  it("a line the river trainer does not play is unavailable", () => {
    // UTG opens, the button calls: not one of the river trainer's lines.
    const s = picked({ pre: "rffcff", mode: "river", flopLine: "xx", turnLine: "xx" });
    expect(pickedLine("river", s)).toBeNull();
    expect(unavailable("river", s)).toBe("line");
  });
});

describe("random spots", () => {
  it("the villain's seat narrows a turn spot, and alternating swaps hero and villain", () => {
    const s = picked({ mode: "turn", seat: "BB", vs: "BTN", alternate: true });
    expect(spotOptions("turn", s, 0).options).toMatchObject({ hero: "BB", villain: "BTN" });
    expect(spotOptions("turn", s, 1).options).toMatchObject({ hero: "BTN", villain: "BB" });
    const spot = generateTurnSpot(CHARTS, spotOptions("turn", s, 1).options as never, 3);
    expect(spot?.hero).toBe("BTN");
    expect(spot?.villain).toBe("BB");
  });
});

describe("stored settings", () => {
  it("keep a picked spot, auto next hand and alternation", () => {
    const s = picked({ ...lineSettings(CHARTS, "fffrfc"), flopCards: "AhKd7c", flopLine: "xb33", mode: "turn", turnCard: "2s", pause: "never", alternate: true });
    expect(parseSettings(settingsFields(s))).toEqual(s);
    expect(streetPattern("xb33")?.steps.length).toBe(3);
  });

  it("drop picked cards that are not cards", () => {
    const back = parseSettings({ pre: "fffrfc", flopCards: "AhAhKd", turnCard: "x", flopLine: "nope" });
    expect(back.pre).toBe("fffrfc");
    expect(back.flopCards).toBeNull();
    expect(back.turnCard).toBeNull();
    expect(back.flopLine).toBeNull();
  });
});
