/**
 * `/admin/aof` shows only the optimal range for the level we play
 * (`optimalSets`, web/src/components/admin/aof/model.ts): our equilibrium
 * (`source` "solve") at the stake of the newest one, one table set per size.
 */

import { describe, expect, it } from "vitest";

import type { AofRow, AofStake } from "../../web/src/lib/db/aof";
import { optimalSets } from "../../web/src/components/admin/aof/model";

const nl50: AofStake = { sb: 0.25, bb: 0.5, currency: "USD" };
const nl100: AofStake = { sb: 0.5, bb: 1, currency: "USD" };

const table = (id: string, players: number, source: string, stake: AofStake | null, updatedAt: string): AofRow => ({
  id,
  kind: "table",
  label: id,
  players,
  source,
  stake,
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
  { id: "rewards-nl100-gtow-mix54", kind: "rewards", label: "", players: null, source: null, stake: null, updatedAt: "2026-12-05T23:00:00Z" },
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
