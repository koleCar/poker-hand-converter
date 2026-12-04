/**
 * Chart lines and card removal (`web/src/lib/analysis/reports.ts`).
 *
 * Like the preflop grading suite, **no chart number is pinned**: the chart
 * set is regenerated independently (`charts/2`). What is asserted holds for
 * any chart set — the line walk agrees with the set's own actors, the combo
 * counts are exact, and card removal leans the way blockers should.
 */

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  compatibility,
  opponentRanges,
  removalFactors,
  walkLine,
} from "../../web/src/lib/analysis/index.js";
import { handClassOf, loadCharts, type ChartSet } from "../../web/src/lib/charts/index.js";
import { fileOf as chartFile, SIX_MAX_100 } from "./charts/support.js";

const FILE = chartFile(SIX_MAX_100);
const charts: ChartSet = loadCharts(JSON.parse(readFileSync(FILE, "utf8")));
const nodes = [...charts.nodes.values()];
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const byScenario = (scenario: string) => nodes.filter((node) => node.scenario === scenario);

describe("the line walk", () => {
  it("names the next actor of every node in the set as the node's own actor", () => {
    for (const node of nodes) {
      expect(walkLine(node.line).next, node.line).toBe(node.actor);
    }
  });
});

describe("card removal", () => {
  const compat = compatibility();
  it("counts the combos one hand leaves of another exactly", () => {
    const at = (a: string, b: string) => compat[handClassOf(a) * 169 + handClassOf(b)];
    expect(at("AA", "AA")).toBe(1);
    expect(at("AA", "KK")).toBe(6);
    expect(at("AKs", "AA")).toBe(3);
    expect(at("AKo", "AKs")).toBe(2);
    expect(at("72o", "AKo")).toBe(12);
    // Every row leaves 1225 combos in all.
    for (let i = 0; i < 169; i += 1) {
      expect(sum(Array.from(compat.subarray(i * 169, (i + 1) * 169)))).toBe(1225);
    }
  });

  it("has no opponents and no effect first in under the gun", () => {
    expect(opponentRanges(charts, "")).toEqual([]);
    expect([...removalFactors([])].every((f) => f === 1)).toBe(true);
  });

  it("reads each earlier actor's range at its last node on the line", () => {
    const node = byScenario("vs-3bet").find((n) => !n.cold && n.facing)!;
    const opponents = opponentRanges(charts, node.line);
    expect(opponents.some((o) => o.position === node.facing!.position)).toBe(true);
    expect(opponents.some((o) => o.position === node.actor)).toBe(false);
    for (const opponent of opponents) expect(Math.max(...opponent.weights)).toBeLessThanOrEqual(1);
  });

  it("makes blockers of an opener's range less likely (a raise holds more aces)", () => {
    // UTG's open to its standard size (the set also files the HJ facing an UTG open jam as vs-open).
    const node = nodes.find((n) => n.line === "r" && n.scenario === "vs-open")!;
    expect(node.facing?.position).toBe("UTG");
    const factors = removalFactors(opponentRanges(charts, node.line));
    expect(factors[handClassOf("AKo")]).toBeLessThan(factors[handClassOf("76s")]);
    for (const f of factors) expect(Number.isFinite(f) && f >= 0).toBe(true);
  });
});
