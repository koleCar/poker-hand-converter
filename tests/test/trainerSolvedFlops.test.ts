/**
 * The Trainer's turns and rivers start from a flop of the flop library (owner,
 * 2026-12-15: only the new solutions): the board, the flop's line and its
 * sizes are the solve's, the turn is played as its solve plays it, and the
 * answer is graded on the same ranges and the same turn solve. Nothing is
 * dealt without a library.
 *
 * The chunks are two of the published library (`flop-v2`), 3-bet pots because
 * their turns solve fast. A new capture of the charts needs new ones
 * (`rail-floplib-out/gtow/<set>/flop-v2/<line>/`).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { pickedSteps, setFor, spotOptions, streetSizes, unavailable, DEFAULT_SETTINGS } from "../../web/src/components/trainer/settings.js";
import { FLOP_PROFILE, flopLinesFor, memoryLibrary } from "../../web/src/lib/analysis/index.js";
import { decodeChunk, flopKey, TURN_SIZES, turnMenusOf } from "../../web/src/lib/solver/index.js";
import { betBucket } from "../../web/src/lib/training/focusDeal.js";
import { analysisReadsLine, closedLines, drawClosedLine, pickedLibraryFlop } from "../../web/src/lib/training/flop.js";
import { scriptMoney } from "../../web/src/lib/training/handText.js";
import { prepareFlopLibrary, runTrainingJob, type TrainingRequest } from "../../web/src/lib/training/jobs.js";
import { seeded } from "../../web/src/lib/training/rng.js";
import type { RiverTrainerSpot } from "../../web/src/lib/training/river.js";
import type { TurnTrainerSpot } from "../../web/src/lib/training/turn.js";
import { fullLibrary } from "./charts/support.js";

const CLASSIC = "nlhe-cash-6max-100bb";
const ANTE = "nlhe-cash-6max-100bb-ante";
const charts = fullLibrary();
const chunk = (name: string) => decodeChunk(readFileSync(join(import.meta.dirname, "fixtures/flop-library", `${name}.bin`)));
const classic = chunk("6max-100bb.btn-bb-3bet.Ks8h4d");
const ante = chunk("6max-100bb-ante.co-bb-3bet.Ks8h4d");
const library = memoryLibrary([classic, ante]);
const loader = { ...library, ready: async () => true, load: async (set: string, line: string, flop: string) => library.get(set, line, flop) };

type Later = TurnTrainerSpot | RiverTrainerSpot;
const run = async (request: TrainingRequest) => runTrainingJob(request, charts, await prepareFlopLibrary(request, charts, loader));
async function deal(type: "turn" | "river", options: Record<string, unknown>, seed: number): Promise<Later> {
  const dealt = await run({ type, jobId: 1, options, seed } as TrainingRequest);
  if (dealt.type !== "spot" || !dealt.spot) throw new Error(`no ${type} for seed ${seed}`);
  return dealt.spot as Later;
}
/** A street's bets as fractions of the pot they were made into (nobody has bet the street before a bet). */
function betSizes(spot: Later, street: "flop" | "turn"): number[] {
  const pot = scriptMoney(spot.script).streetPot[street]!;
  return (spot.script[street] ?? []).filter((act) => act.type === "bet").map((act) => act.to! / pot);
}

describe("the fixtures", () => {
  it("were solved on today's charts and tree", () => {
    for (const { header } of [classic, ante]) {
      expect(header.tree).toBe(FLOP_PROFILE.tree);
      expect(header.charts.hash).toBe(charts.sets!.get(header.charts.id)!.model.hash);
    }
  });
});

describe("turn and river spots", () => {
  for (const [set, line, type] of [
    [CLASSIC, "btn-bb-3bet", "turn"],
    [CLASSIC, "btn-bb-3bet", "river"],
    [ANTE, "co-bb-3bet", "turn"],
    [ANTE, "co-bb-3bet", "river"],
  ] as const) {
    it(`${set}: a ${type} starts on a solved flop, in its sizes, and is graded on the same solve`, async () => {
      const [oop, ip] = streetSizes(set, line === "btn-bb-3bet" ? "fffrfrc" : "ffrffrc", "flop")!;
      for (const seed of [1, 2, 3, 4]) {
        const spot = await deal(type, { set }, seed);
        expect(spot).toMatchObject({ kind: type, set, lineId: line, flop: "Ks8h4d" });
        expect(flopKey(spot.board.slice(0, 3))).toBe("Ks8h4d");
        // Out of position bets 50%, in position 25%: never the old 33% and 75%.
        for (const size of betSizes(spot, "flop")) expect([...oop, ...ip].some((own) => Math.abs(own - size) < 0.01)).toBe(true);
        // The turn's bets are the situation's sizes, or the all-in.
        const bettor = (spot.script.flop ?? []).filter((act) => act.type === "bet" || act.type === "raise").pop();
        const turnBets = turnMenusOf({ pot: "3bp", bettor: bettor ? (bettor.position === "BB" ? 0 : 1) : null }).flatMap((menu) => menu.bet);
        const money = scriptMoney({ ...spot.script, turn: [], river: undefined });
        const jam = Math.min(...[spot.hero, spot.villain].map((seat) => money.streetBehind.turn?.[seat] ?? 0)) / (money.streetPot.turn ?? 1);
        if (type === "river") for (const size of betSizes(spot, "turn")) expect(turnBets.some((own) => Math.abs(own - size) < 0.02) || size >= jam - 0.02).toBe(true);

        const graded = await run({ type: "answer", jobId: 2, spot, menuIndex: 0 });
        if (graded.type !== "graded" || !graded.decision?.grade) throw new Error(`seed ${seed}: not graded`);
        const d = graded.decision;
        expect(d.source).toBe("solver");
        // The charts' ranges the flop was solved from, not the population's.
        expect(d.approximations.filter((a) => a.startsWith("range-population"))).toEqual([]);
        // The answer's options are the buttons.
        expect(d.options).toHaveLength(spot.menu.length);
      }
    });
  }

  it("deals nothing without the library", () => {
    for (const type of ["turn", "river"] as const) {
      const dealt = runTrainingJob({ type, jobId: 1, options: {}, seed: 1 }, charts, null);
      expect(dealt.type === "spot" && dealt.spot).toBeNull();
    }
  });

  it("turns away a bet size the turn never bets without solving for it", async () => {
    // A 3-bet pot's flop checked through: a bucket none of the villain's sizes falls in (over three pots behind, so no all-in either).
    const bets = TURN_SIZES["3bp-oop-checked"].map(betBucket);
    const size = ["20-40", "40-60", "60-85", "85-125"].find((id) => !bets.includes(id))!;
    expect(size).toBeDefined();
    const started = performance.now();
    const request: TrainingRequest = { type: "turn", jobId: 1, options: { set: CLASSIC, seat: "ip", facing: "bet", flop: "checked", size }, seed: 1 };
    const dealt = await run(request);
    expect(dealt.type === "spot" && dealt.spot).toBeNull();
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe("a picked line on a solved flop", () => {
  it("is played at the size the solve has, whichever of the two bets was picked", () => {
    for (const id of ["b33", "b75"] as const) {
      const line = drawClosedLine(classic.result, { line: id }, seeded(1))!;
      const [bet, call] = line.steps;
      const action = classic.result.nodes[bet.node].actions[bet.edge];
      expect(action.kind).toBe("bet");
      expect(action.sizePot).toBeCloseTo(0.5, 2);
      expect(classic.result.nodes[call.node].actions[call.edge].kind).toBe("call");
    }
  });

  it("always leaves chips behind for the next street", () => {
    const lines = closedLines(classic.result);
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) {
      const kinds = line.steps.map((step) => classic.result.nodes[step.node].actions[step.edge].kind);
      expect(kinds).not.toContain("fold");
      expect(kinds).not.toContain("allin");
    }
  });

  it("deals a flop the line has not solved as the nearest it has", () => {
    expect(pickedLibraryFlop(library, CLASSIC, "btn-bb-3bet", ["Ah", "7d", "2c"])).toEqual({ flop: "Ks8h4d" });
    expect(pickedLibraryFlop(library, CLASSIC, "btn-bb", ["Ah", "7d", "2c"])).toBeNull();
  });
});

describe("the settings", () => {
  it("deal every street after preflop from the library's tables, the ante one too", () => {
    for (const mode of ["flop", "turn", "river"] as const) {
      expect(setFor(mode, ANTE)).toBe(ANTE);
      const s = { ...DEFAULT_SETTINGS, mode, set: ANTE };
      expect(spotOptions(mode, s).options).toMatchObject({ set: ANTE });
      expect(unavailable(mode, s)).toBeNull();
    }
  });

  it("know the sizes a picked line's solve bets", () => {
    expect(streetSizes(CLASSIC, "fffrfc", "flop")).toEqual([[0.25], [0.33, 0.66]]);
    // The turn's follow who bet the flop last.
    expect(streetSizes(CLASSIC, "fffrfc", "turn", "xx")).toEqual([TURN_SIZES["srp-oop-checked"], TURN_SIZES["srp-ip-checked"]]);
    expect(streetSizes(CLASSIC, "fffrfc", "turn", "xb33")).toEqual([TURN_SIZES["srp-oop-caller"], TURN_SIZES["srp-ip-bettor"]]);
    expect(streetSizes(CLASSIC, "fffrfrc", "turn", "b75")).toEqual([TURN_SIZES["3bp-oop-bettor"], TURN_SIZES["3bp-ip-caller"]]);
    expect(streetSizes(CLASSIC, "rffcff", "flop")).toBeNull();
    const sizes = streetSizes(CLASSIC, "fffrfc", "flop");
    expect(pickedSteps("xb33", sizes).map((step) => step.size)).toEqual([null, 0.33, null]);
    expect(pickedSteps("xb75", sizes).map((step) => step.size)).toEqual([null, 0.66, null]);
    expect(pickedSteps("b75", sizes).map((step) => step.size)).toEqual([0.25, null]);
  });

  it("read the ante set's lines, whose hands post the ante", () => {
    const set = charts.sets!.get(ANTE)!;
    // The small blind only raises or folds there: no cold call, no limp.
    const lines = flopLinesFor(6).filter((line) => line.id !== "btn-sb" && line.id !== "sb-limp");
    for (const line of lines) expect(analysisReadsLine(set, line), line.id).toBe(true);
  });
});
