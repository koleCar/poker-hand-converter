/**
 * The Trainer's "Look up in Solver" (#420, `lib/training/solverLink.ts`):
 * where a dealt spot sits in the Solver library - the chart node preflop,
 * the hand's line from the flop on the turn and river (on the spot's own
 * flop, or carried onto a representative one, cards and all), and the
 * preflop line when the library holds no flop for it.
 */

import { describe, expect, it } from "vitest";

import { carryOntoFlop, parseWalk } from "../../web/src/lib/analysis/solverWalk.js";
import { DEFAULT_CHART_SET } from "../../web/src/lib/charts/index.js";
import { FLOP_REPRESENTATIVES, flopKey, mapFlop } from "../../web/src/lib/solver/index.js";
import { dealPreflop } from "../../web/src/lib/training/preflop.js";
import { generateRiverSpot } from "../../web/src/lib/training/river.js";
import { generateTurnSpot } from "../../web/src/lib/training/turn.js";
import { trainerSolverLink } from "../../web/src/lib/training/solverLink.js";
import type { FlopLibrary } from "../../web/src/lib/analysis/flopLibrary.js";
import { fullLibrary } from "./charts/support.js";

const library = fullLibrary();

/** A flop library whose manifest holds the flops `holds` says; nothing is ever read from it. */
function manifest(holds: (key: string) => boolean): FlopLibrary {
  return { has: (_set: string, _line: string, key: string) => holds(key), get: () => null } as unknown as FlopLibrary;
}

describe("trainer spot → Solver link", () => {
  it("opens a preflop spot at the chart node it was dealt from", () => {
    const spot = dealPreflop(library, { set: DEFAULT_CHART_SET, family: "vs-open", seat: "BB", vs: "BTN", bias: "range" }, 7)!;
    expect(trainerSolverLink(spot, library, null)).toEqual({ set: spot.set, line: spot.line, flop: null, path: null, walk: null, approx: null });
  });

  it("follows a river spot's own line onto its turn and river when the library holds its flop", () => {
    const spot = generateRiverSpot(library, { pot: "srp", seat: "oop" }, 11)!;
    const link = trainerSolverLink(spot, library, manifest(() => true))!;
    expect(link.approx).toBeNull();
    expect(link.flop).toBe(spot.board.slice(0, 3).join(""));
    const steps = parseWalk(link.walk)!;
    expect(steps.filter((step) => step.kind === "card").map((step) => step.kind === "card" && step.card)).toEqual([spot.board[3], spot.board[4]]);
    // Out of position the hero acts first on the river: the walk ends at the river's card.
    expect(steps[steps.length - 1]).toEqual({ kind: "card", card: spot.board[4] });
  });

  it("carries a turn spot off a representative flop onto it: the turn dealt, the line to the hero's decision", () => {
    for (let seed = 1; seed < 40; seed += 1) {
      const spot = generateTurnSpot(library, { pot: "srp", seat: "ip", facing: "bet" }, seed);
      if (!spot) continue;
      const own = flopKey(spot.board.slice(0, 3));
      const representative = mapFlop(spot.board.slice(0, 3), FLOP_REPRESENTATIVES).representative;
      if (representative === own) continue;
      const link = trainerSolverLink(spot, library, manifest((key) => key === representative))!;
      expect(link.approx).toBe("board");
      // The representative, in the spot's own suits.
      expect(flopKey(link.flop!.match(/../g)!)).toBe(representative);
      const steps = parseWalk(link.walk)!;
      const cards = steps.flatMap((step) => (step.kind === "card" ? [step.card] : []));
      expect(cards).toHaveLength(1);
      expect(cards[0][1]).toBe(spot.board[3][1]);
      // The villain's turn bet is the last step: the hero is to act.
      expect(steps[steps.length - 1]).toMatchObject({ kind: "act", type: "bet" });
      const shown = [...link.flop!.match(/../g)!, cards[0], ...link.cards!.match(/../g)!];
      expect(new Set(shown).size).toBe(6);
      return;
    }
    throw new Error("no turn spot off a representative flop");
  });

  it("carries a river spot onto a representative flop with both its cards", () => {
    for (let seed = 1; seed < 40; seed += 1) {
      const spot = generateRiverSpot(library, { pot: "srp", seat: "ip" }, seed);
      if (!spot) continue;
      const representative = mapFlop(spot.board.slice(0, 3), FLOP_REPRESENTATIVES).representative;
      if (representative === flopKey(spot.board.slice(0, 3))) continue;
      const link = trainerSolverLink(spot, library, manifest((key) => key === representative))!;
      expect(link.approx).toBe("board");
      expect(parseWalk(link.walk)!.filter((step) => step.kind === "card")).toHaveLength(2);
      return;
    }
    throw new Error("no river spot off a representative flop");
  });

  it("falls back to the preflop line when the library holds no flop for the spot", () => {
    const spot = generateRiverSpot(library, { pot: "srp", seat: "ip" }, 21)!;
    const link = trainerSolverLink(spot, library, manifest(() => false))!;
    expect(link.approx).toBe("preflop");
    expect(link.flop).toBeNull();
    expect(link.walk).toBeNull();
    expect(link.line).toMatch(/^[fkcra]+$/);
    expect(trainerSolverLink(spot, library, null)).toEqual(link);
  });
});

describe("a board carried onto its representative flop", () => {
  it("re-suits the representative into the hand's suits and maps ranks one to one", () => {
    // 5♦4♠J♠ (two-tone, the spades on J and 4) reads J♠5♥2♠.
    expect(mapFlop(["5d", "4s", "Js"], FLOP_REPRESENTATIVES).representative).toBe("Js5h2s");
    const carried = carryOntoFlop(["5d", "4s", "Js"], "Js5h2s")!;
    expect(carried.flop).toBe("5d2sJs");
    // Flop ranks follow the flop: a 4 turn pairs the 2 now, a J the J.
    expect(carried.card("4c")).toBe("2c");
    expect(carried.card("Jd")).toBe("Jd");
    // The rest in order onto the ranks left (2→3, 3→4, 6 and up stay); suits stay.
    expect(carried.card("3d")).toBe("4d");
    expect(carried.card("2h")).toBe("3h");
    expect(carried.card("Ad")).toBe("Ad");
  });

  it("never lets two cards collide", () => {
    const carried = carryOntoFlop(["9c", "9d", "4c"], "Ks6h6s")!;
    expect(flopKey(carried.flop.match(/../g)!)).toBe("Ks6h6s");
    const deck = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"].flatMap((r) => ["c", "d", "h", "s"].map((s) => r + s));
    const flop = ["9c", "9d", "4c"];
    const images = deck.map((card) => (flop.includes(card) ? carried.flop.match(/../g)![flop.indexOf(card)] : carried.card(card)));
    expect(new Set(images).size).toBe(52);
  });

  it("refuses flops of different patterns", () => {
    expect(carryOntoFlop(["9c", "9d", "4c"], "Js4h2d")).toBeNull();
  });
});
