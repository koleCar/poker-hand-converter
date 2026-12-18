/** The turn's bet sizes by situation (`lib/solver/turnSizes.ts`) and what reads them: the live turn, the flop engine's per-line menus, a lock made before them. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { lineMenu, TURN_MENU, turnSituation, type StreetAct } from "../../../web/src/lib/analysis/index.js";
import { nodelockTurnSpot } from "../../../web/src/lib/analysis/nodelock.js";
import {
  bettorOfPath,
  buildFlopGame,
  decodeChunk,
  liveTurnSituation,
  liveTurnSpot,
  potOfLineKey,
  TURN_BASE_MENU,
  TURN_SIZES,
  turnMenusOf,
  turnSizeClasses,
  type BetMenu,
  type LockSet,
} from "../../../web/src/lib/solver/index.js";

const chunk = decodeChunk(readFileSync(join(import.meta.dirname, "../fixtures/flop-library/6max-100bb.btn-bb-3bet.Ks8h4d.bin")));
const dealAfter = (path: RegExp) => chunk.result.nodes.findIndex((node) => node.kind === "chance" && path.test(node.path));

describe("the situation", () => {
  it("reads the pot off the line and the last bettor off the flop's path", () => {
    expect(["ffffck", "fffrfc", "ffrrffc", "ffffrrrc", "rrrrc"].map(potOfLineKey)).toEqual(["limped", "srp", "3bp", "4bp", "4bp"]);
    expect(["X-X", "B5-C", "X-B5-C", "X-B5-R20-C", "B5-R20-C", "X-B5-R20-A90-C", "X-B5-C|2c"].map(bettorOfPath)).toEqual([null, 0, 1, 0, 1, 1, 1]);
  });

  it("gives each player the sizes of what they did on the flop, and the base without one", () => {
    expect(turnSizeClasses({ pot: "srp", bettor: 1 })).toEqual(["srp-oop-caller", "srp-ip-bettor"]);
    expect(turnSizeClasses({ pot: "3bp", bettor: null })).toEqual(["3bp-oop-checked", "3bp-ip-checked"]);
    const [oop, ip] = turnMenusOf({ pot: "3bp", bettor: 0 });
    expect(oop).toEqual({ ...TURN_BASE_MENU, bet: TURN_SIZES["3bp-oop-bettor"] });
    expect(ip).toEqual({ ...TURN_BASE_MENU, bet: TURN_SIZES["3bp-ip-caller"] });
    expect(turnMenusOf(null)).toEqual([TURN_BASE_MENU, TURN_BASE_MENU]);
  });

  it("is the same for a played hand: its pot type and the flop's last bet or raise", () => {
    const act = (seat: number, type: StreetAct["type"]) => ({ seat, type }) as StreetAct;
    expect(turnSituation("single-raised", [act(2, "check"), act(5, "check")], 2)).toEqual({ pot: "srp", bettor: null });
    expect(turnSituation("3bet", [act(2, "check"), act(5, "bet"), act(2, "raise"), act(5, "call")], 2)).toEqual({ pot: "3bp", bettor: 0 });
    expect(turnSituation("4bet+", [act(2, "check"), act(5, "bet"), act(2, "call")], 2)).toEqual({ pot: "4bp", bettor: 1 });
    expect(turnSituation("bomb", [act(2, "bet"), act(5, "call")], 2)).toBeNull();
  });
});

describe("the live turn", () => {
  it("bets the deal's situation, each player their own", () => {
    for (const [path, bettor] of [[/^X-X$/, null], [/^B[\d.]+-C$/, 0], [/^X-B[\d.]+-C$/, 1]] as const) {
      const deal = dealAfter(path);
      expect(liveTurnSituation(chunk, deal)).toEqual({ pot: "3bp", bettor });
      expect(liveTurnSpot(chunk, deal, "2c").menus).toEqual(turnMenusOf({ pot: "3bp", bettor }));
    }
  });

  it("keeps the 75% tree for a lock made on it", () => {
    const deal = dealAfter(/^B[\d.]+-C$/);
    const spot = liveTurnSpot(chunk, deal, "2c");
    const at = chunk.result.nodes[deal].path;
    const label = (size: number) => `B${Math.round(spot.pot * size * 100) / 100}`;
    const shove = `A${Math.round(spot.stack * 100) / 100}`;
    const lock = (path: string, actions: string[]): LockSet => ({
      version: 1,
      spot: { set: chunk.header.charts.id, line: chunk.header.line, flop: chunk.header.flop, turn: "2c" },
      nodes: [{ street: "turn", path: `${at}~2c/${path}`, player: 0, actions, strategy: actions.map(() => new Array(1326).fill(1 / actions.length)), locked: new Array(1326).fill(1) }],
      earlier: "none",
      targetPct: 1,
    });
    const menusOf = (set: LockSet) => nodelockTurnSpot(chunk, set).spot.menus;
    const own = TURN_SIZES["3bp-oop-bettor"].map(label);
    expect(menusOf(lock("", ["X", ...own, shove]))).toEqual(spot.menus);
    // The first decision is at the same path in both trees: its sizes tell them apart.
    expect(menusOf(lock("", ["X", label(0.75), shove]))).toEqual([TURN_BASE_MENU, TURN_BASE_MENU]);
  });
});

describe("a hand's own sizes", () => {
  const act = (type: StreetAct["type"], sizePot: number, pot: number, to = sizePot * pot, allIn = false): StreetAct => ({ index: 0, seat: 1, type, to, allIn, pot, toCall: 0, sizePot });

  it("leaves a shove inside the cap and a size under the smallest bet to the menu", () => {
    expect(lineMenu(TURN_MENU, [act("bet", 1.4, 50, 70, true)], 70)).toEqual({ menu: TURN_MENU, suffix: "" });
    const small: BetMenu = { ...TURN_MENU, bet: [0.25] };
    // A quarter of 2 bb is bet as 1 bb, half the pot.
    expect(lineMenu(small, [act("bet", 0.5, 2)], 99).suffix).toBe("");
    expect(lineMenu(small, [act("bet", 0.5, 20)], 99).suffix).toBe("+b0.5");
  });
});

describe("the flop engine", () => {
  it("builds each turn with its line's menus", () => {
    const none: BetMenu = { bet: [], raise: [], allIn: false };
    const range = new Float64Array(1326);
    range[0] = 1;
    const other = new Float64Array(1326);
    other[1325] = 1;
    const built = buildFlopGame({
      board: ["Ks", "8h", "4d"],
      ranges: [range, other],
      pot: 10,
      stack: 100,
      menus: [none, { ...none, bet: [0.5] }],
      turnMenusAt: (path) => (path === "X-X" ? [{ ...none, bet: [1.5] }, none] : [none, none]),
      riverMenus: [none, none],
      raiseCap: 0,
      deepInfo: true,
    });
    const first = (path: string) => built.info.find((node) => node?.path === path)?.actions.map((a) => a.label);
    expect(first("X-X|7c|")).toEqual(["X", "B15"]);
    expect(first("X-B5-C|7c|")).toEqual(["X"]);
  });
});
