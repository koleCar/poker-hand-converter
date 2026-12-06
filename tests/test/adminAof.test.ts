/**
 * `/admin/aof` shows only the optimal range for the level we play
 * (`optimalSets`, packages/ui/aof/model.ts): our equilibrium
 * (`source` "solve") at the stake of the newest one, one table set per size.
 * The view and its documents live in the shared package (`packages/ui/aof/`)
 * so the desktop app can mount the same view.
 */

import { describe, expect, it } from "vitest";

import { readRow, readTableSet, type AofHand, type AofNode, type AofRow, type AofStake, type AofTableSet } from "@rail/ui/aof/document";
import { blendSets, bracket, jackpotGrid, optimalSets, parseJackpot } from "@rail/ui/aof/model";

const nl50: AofStake = { sb: 0.25, bb: 0.5, currency: "USD" };
const nl100: AofStake = { sb: 0.5, bb: 1, currency: "USD" };

const table = (id: string, players: number, source: string, stake: AofStake | null, updatedAt: string): AofRow => ({
  id,
  kind: "table",
  label: id,
  players,
  source,
  stake,
  grid: null,
  updatedAt,
});

// Newest first, as `aofRows` returns them.
const rows: AofRow[] = [
  table("rail-4max-8bb-nl100-crab-vs-pool100", 4, "eval", nl100, "2026-12-05T22:41:17Z"),
  table("rail-3max-8bb-nl100-crab", 3, "solve", nl100, "2026-12-05T22:41:15Z"),
  table("rail-4max-8bb-nl100-crab", 4, "solve", nl100, "2026-12-05T22:41:15Z"),
  table("rail-4max-8bb-nl50-turtle-vs-pool", 4, "eval", nl50, "2026-12-05T18:06:05Z"),
  table("rail-4max-8bb-nl200-turtle", 4, "solve", { sb: 1, bb: 2, currency: "USD" }, "2026-12-05T17:09:50Z"),
  table("gtow-4max-8bb-chip", 4, "eval", null, "2026-12-05T16:06:37Z"),
  table("gtow-4max-8bb", 4, "gtow", nl50, "2026-12-05T16:06:37Z"),
  table("rail-4max-8bb-nl50-turtle", 4, "solve", nl50, "2026-12-05T16:06:37Z"),
  {
    id: "rewards-nl100-gtow-mix54",
    kind: "rewards",
    label: "",
    players: null,
    source: null,
    stake: null,
    grid: null,
    updatedAt: "2026-12-05T23:00:00Z",
  },
];

describe("optimalSets", () => {
  it("offers our equilibrium at the newest one's stake, largest size first", () => {
    expect(optimalSets(rows).map((row) => row.id)).toEqual(["rail-4max-8bb-nl100-crab", "rail-3max-8bb-nl100-crab"]);
  });

  it("never offers a best response, GTO Wizard's sets or rewards", () => {
    const ids = optimalSets(rows.filter((row) => !row.id.includes("nl100-crab") || row.source !== "solve")).map((row) => row.id);
    expect(ids).toEqual(["rail-4max-8bb-nl200-turtle"]);
  });

  it("keeps the newest set of a size when a stake has two", () => {
    const again = table("rail-4max-8bb-nl100-turtle", 4, "solve", nl100, "2026-12-06T09:00:00Z");
    expect(optimalSets([again, ...rows]).map((row) => row.id)).toEqual(["rail-4max-8bb-nl100-turtle", "rail-3max-8bb-nl100-crab"]);
  });

  it("is empty without an equilibrium of ours", () => {
    expect(optimalSets(rows.filter((row) => row.source !== "solve"))).toEqual([]);
  });
});

const point = (base: string, poolUsd: number, players = 4): AofRow => ({
  ...table(`${base}-jp${poolUsd / 1000}k`, players, "solve", nl100, "2026-12-06T12:00:00Z"),
  grid: { base, poolUsd },
});

describe("jackpot grid", () => {
  const base4 = "rail-4max-8bb-nl100-crab";
  const grid = [point(base4, 700000), point(base4, 600000), point(base4, 800000), point("rail-3max-8bb-nl100-crab", 600000, 3)];

  it("never offers a grid point, newer as it may be", () => {
    expect(optimalSets([...grid, ...rows]).map((row) => row.id)).toEqual(["rail-4max-8bb-nl100-crab", "rail-3max-8bb-nl100-crab"]);
  });

  it("lists a base set's points by pool", () => {
    expect(jackpotGrid([...grid, ...rows], base4).map((entry) => entry.poolUsd)).toEqual([600000, 700000, 800000]);
    expect(jackpotGrid(rows, base4)).toEqual([]);
  });

  it("brackets a pool between two points, and clamps outside the grid", () => {
    const entries = jackpotGrid(grid, base4);
    expect(bracket(entries, 650000)).toMatchObject({ low: { poolUsd: 600000 }, high: { poolUsd: 700000 }, weight: 0.5, clamped: false });
    expect(bracket(entries, 700000)).toMatchObject({ low: { poolUsd: 600000 }, high: { poolUsd: 700000 }, weight: 1 });
    expect(bracket(entries, 500000)).toMatchObject({ low: { poolUsd: 600000 }, high: { poolUsd: 600000 }, clamped: true });
    expect(bracket(entries, 2000000)).toMatchObject({ low: { poolUsd: 800000 }, clamped: true });
    expect(bracket([], 650000)).toBeNull();
  });

  it("reads a pool as typed", () => {
    expect(parseJackpot("650000")).toBe(650000);
    expect(parseJackpot("$650,000")).toBe(650000);
    expect(parseJackpot("650.000")).toBe(650000);
    expect(parseJackpot("1.200.000")).toBe(1200000);
    expect(parseJackpot("650k")).toBe(650000);
    expect(parseJackpot("1.2M")).toBe(1200000);
    expect(parseJackpot("1,2m")).toBe(1200000);
    expect(parseJackpot(" ")).toBeNull();
    expect(parseJackpot("abc")).toBeNull();
    expect(parseJackpot("-5")).toBeNull();
  });

  const hand = (freq: number, evJ: number, bonusJ: number | null): AofHand => ({ freq, evJ, evF: -1, bonusJ });
  const set = (freq: number, evJ: number, bonusJ: number, ev: number): AofTableSet => {
    const node: AofNode = { id: "", actor: "CO", reach: 1, hands: [hand(freq, evJ, bonusJ), null] };
    return {
      id: "x",
      label: "x",
      positions: ["CO", "BTN", "SB", "BB"],
      rake: false,
      fees: null,
      rakeback: true,
      bonuses: [],
      summary: { evBb: { CO: ev, BTN: ev, SB: ev, BB: ev }, rakeBb: 0, bonusBb: null, rakebackBb: null },
      nodes: new Map([["", node]]),
    };
  };

  it("blends every frequency, EV, bonus and summary figure", () => {
    const blended = blendSets(set(0, -1.2, 1.0, -0.02), set(1, -0.8, 1.4, 0.02), 0.25, "Jackpot $625,000");
    const h = blended.nodes.get("")?.hands[0];
    expect(blended.label).toBe("Jackpot $625,000");
    expect(h?.freq).toBeCloseTo(0.25);
    expect(h?.evJ).toBeCloseTo(-1.1);
    expect(h?.evF).toBe(-1);
    expect(h?.bonusJ).toBeCloseTo(1.1);
    expect(blended.nodes.get("")?.hands[1]).toBeNull();
    expect(blended.summary?.evBb.CO).toBeCloseTo(-0.01);
  });

  it("takes the low point as it is at weight 0", () => {
    const low = set(0, -1.2, 1.0, -0.02);
    expect(blendSets(low, set(1, 0, 0, 0), 0, "J").nodes).toBe(low.nodes);
  });
});

describe("reading rows and documents (packages/ui/aof/document.ts)", () => {
  it("reads a query's row, the document fields only for a table set", () => {
    const raw = {
      id: "rail-4max-8bb-nl100-crab-jp650k",
      kind: "table",
      label: "4-max",
      updated_at: "2026-12-06T12:00:00Z",
      players: 4,
      source: "solve",
      stake: { sb: 0.5, bb: 1, currency: "USD" },
      grid: { base: "rail-4max-8bb-nl100-crab", poolUsd: 650000 },
    };
    expect(readRow(raw)).toEqual({
      id: raw.id,
      kind: "table",
      label: "4-max",
      players: 4,
      source: "solve",
      stake: nl100,
      grid: { base: "rail-4max-8bb-nl100-crab", poolUsd: 650000 },
      updatedAt: raw.updated_at,
    });
    expect(readRow({ ...raw, kind: "rewards" })).toMatchObject({ kind: "rewards", players: null, source: null, stake: null, grid: null });
    expect(readRow({ ...raw, kind: "other" })).toBeNull();
    expect(readRow({ ...raw, stake: { sb: 0.5, bb: 0 }, grid: { base: "x", poolUsd: -1 } })).toMatchObject({ stake: null, grid: null });
  });

  it("reads a table set leniently: unknown spots and broken hands drop out", () => {
    const set = readTableSet({
      format: "rail-aof/1",
      id: "t",
      game: { players: 3 },
      nodes: [
        { id: "", hands: { AA: { freq: 1.2, ev: { J: 2, F: 0 } }, KK: { freq: 1 } } },
        { id: "JJJ", hands: {} },
      ],
    });
    expect(set?.positions).toEqual(["BTN", "SB", "BB"]);
    expect([...(set?.nodes.keys() ?? [])]).toEqual([""]);
    expect(set?.nodes.get("")?.actor).toBe("BTN");
    expect(set?.nodes.get("")?.hands[0]).toEqual({ freq: 1, evJ: 2, evF: 0, bonusJ: null });
    expect(set?.nodes.get("")?.hands[14]).toBeNull();
    expect(readTableSet({ format: "rail-aof-rewards/1", id: "t" })).toBeNull();
  });
});
