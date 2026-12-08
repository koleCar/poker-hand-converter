/**
 * The web's All-in or Fold tracker (docs/AOF-SYNC.md S4) on the committed
 * browser build of the WebAssembly core (`web/src/lib/wasm/rail-core/`,
 * what `/aof`'s worker loads, `web/src/workers/aof.worker.ts`): over the
 * repo's AoF fixtures it gives the numbers of the golden the native Rust test
 * writes from the desktop app's own path (`core/rail-store/tests/
 * aof_tracker_parity.rs`): each hand's facts, Pool, Adjust (a short run), Me
 * and a spot's decisions. Also the web source's stake keys
 * (`lib/aof/trackerSource.ts`), which must be the Rust's.
 *
 * `tests/scripts/wasm/aof.test.ts` holds the build of the current sources to
 * the same golden (CI's `wasm` job); this one the committed copy, in `npm
 * test`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import type { RailCoreAofWasm, RailCoreWasm } from "../../core/rail-core-wasm/js/index";
import { stakeKey } from "../../web/src/lib/aof/trackerSource";
import type { RailCoreGlue } from "../../web/src/lib/wasm/core";
import { WEB_PACKAGE } from "./support/webConversion";

const ROOT = join(import.meta.dirname, "../..");

const FILES = [
  "fixtures/samples/ggpoker/36-pokercraft-cash-aof-GG20261205-1533 - AFHPurple10 - 0.25 - 0.5 - 4max.txt",
  "fixtures/samples/ggpoker/37-pokercraft-cash-aof-GG20261205-1533 - AFHPurple37 - 0.25 - 0.5 - 4max.txt",
  "fixtures/samples/ggpoker/38-pokercraft-cash-aof-GG20261205-1334 - AFHSilver5 - 1 - 2 - 4max.txt",
];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const golden = JSON.parse(readFileSync(join(ROOT, "testdata/aof-tracker/golden.json"), "utf8")) as Record<string, Json>;

/** The first difference past 1e-9 (relative), or null. */
function differs(a: Json | undefined, b: Json | undefined, path = "$"): string | null {
  if (typeof a === "number" && typeof b === "number") {
    return Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b), 1) ? null : `${path}: ${a} vs ${b}`;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return `${path}: ${a.length} vs ${b.length} items`;
    for (let i = 0; i < a.length; i++) {
      const d = differs(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return null;
  }
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = differs(a[key] ?? null, b[key] ?? null, `${path}.${key}`);
      if (d) return d;
    }
    return null;
  }
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null) ? null : `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}

/** The golden's adjustment: each hero seat's spots under a type left out. */
function projected(adjust: Json): Record<string, Json> {
  const out = JSON.parse(JSON.stringify(adjust)) as { types?: { fishSeats?: { heroes?: Record<string, Json>[] }[] }[] };
  for (const type of out.types ?? []) for (const fish of type.fishSeats ?? []) for (const hero of fish.heroes ?? []) delete hero.spots;
  return out as Record<string, Json>;
}

function table(name: string, players: number) {
  return {
    id: `test-${players}max`,
    label: `Test ${players}-max`,
    updatedAt: 1_765_000_000_000,
    data: readFileSync(join(ROOT, "core/rail-aof/out", name), "utf8"),
  };
}

describe("the web's AoF tracker (committed WebAssembly build)", () => {
  let core: RailCoreWasm & RailCoreAofWasm;
  let facts: Json[];

  beforeAll(async () => {
    const glue = (await import("../../web/src/lib/wasm/rail-core/rail_core_wasm.js")) as unknown as RailCoreGlue & RailCoreAofWasm;
    await glue.default({ module_or_path: readFileSync(new URL("rail_core_wasm_bg.wasm", WEB_PACKAGE)) });
    core = glue as unknown as RailCoreWasm & RailCoreAofWasm;
    const phfs = FILES.flatMap((file) => {
      const bytes = new Uint8Array(readFileSync(join(ROOT, file)));
      const doc = JSON.parse(core.convert(bytes, file, JSON.stringify({ parsedAt: "2026-10-13T00:00:00.000Z" }))) as { hands: { phf: unknown }[] };
      return doc.hands.map((hand) => hand.phf);
    });
    facts = (JSON.parse(core.aofFacts(JSON.stringify(phfs))) as Json[]).filter((f) => f !== null);
  });

  it("makes each hand's facts as the app's import stores them", () => {
    const key = (f: Json) => String((f as { handKey?: string }).handKey);
    const sorted = (list: Json[]) => [...list].sort((a, b) => key(a).localeCompare(key(b)));
    expect(facts).toHaveLength(12);
    expect(differs(sorted(facts), sorted(golden.facts as Json[]))).toBeNull();
  });

  it("gives the app's Pool, Adjust and Me", () => {
    const hands = new core.AofHands();
    hands.add(JSON.stringify(facts));
    const stake = golden.stake as string;
    const four = [table("aof-4max-8bb-gg-high-lb.json", 4)];
    const three = [table("aof-3max-8bb-gg-high-lb.json", 3)];
    expect(differs(JSON.parse(hands.pool(JSON.stringify({ stake, players: 4, tables: four }))) as Json, golden.pool4)).toBeNull();
    expect(differs(JSON.parse(hands.pool(JSON.stringify({ stake, players: 3, tables: three }))) as Json, golden.pool3)).toBeNull();

    const adjustText = hands.adjust(JSON.stringify({ stake, players: 4, tables: four, dataMark: "mark", deals: golden.deals }), () => undefined, () => false);
    expect(differs({ ...projected(JSON.parse(adjustText) as Json), threads: 2 }, golden.adjust4)).toBeNull();

    const cached = { dataMark: "mark", tableVersion: "test-4max@1765000000000#2", result: adjustText, computedAt: 1_765_000_000_001 };
    const sizes = (players: number[]) => players.map((p) => ({ players: p, tables: p === 4 ? four : three, cached: p === 4 ? cached : null, mark: "mark" }));
    const me = (players: number | null, asked: number[]) =>
      JSON.parse(hands.me(JSON.stringify({ stake, players, sizes: sizes(asked), fortune: golden.fortune }))) as Json;
    expect(differs(me(null, [4, 3]), golden.meAll)).toBeNull();
    expect(differs(me(4, [4]), golden.me4)).toBeNull();
    expect(differs(JSON.parse(hands.spot(JSON.stringify({ stake, players: 4, spot: "", sizes: sizes([4]) }))) as Json, golden.spot4)).toBeNull();
    hands.free();
  });

  it("checks and marks the served table sets as the app's download does", () => {
    const served = (name: string, id: string, updatedAt: number) => ({
      id,
      label: id,
      updatedAt,
      data: JSON.parse(readFileSync(join(ROOT, "core/rail-aof/out", name), "utf8")) as unknown,
    });
    const kept = JSON.parse(
      core.aofTableSets(
        JSON.stringify({
          rows: [served("aof-4max-8bb-gg-high-lb.json", "b", 2), served("aof-4max-8bb-gg-high-lb.json", "a", 1), { id: "x", label: "x", updatedAt: 3, data: { format: "nope" } }],
        }),
      ),
    ) as { id: string; stake: string; players: number; used: boolean }[];
    // The broken one is left out; one set per stake and size is used.
    expect(kept.map((k) => k.id)).toEqual(["a", "b"]);
    expect(kept.every((k) => k.players === 4 && k.stake.endsWith(" USD"))).toBe(true);
    expect(kept.filter((k) => k.used)).toHaveLength(1);
  });

  it("keys a stake as the Rust does", () => {
    const counts = JSON.parse(new core.AofHands().stakeCounts()) as unknown[];
    expect(counts).toEqual([]);
    expect(stakeKey(25, 50, "USD")).toBe("0.25/0.5 USD");
    expect(stakeKey(50, 100, "USD")).toBe("0.5/1 USD");
    expect(stakeKey(100, 200, "USD")).toBe("1/2 USD");
    expect(stakeKey(5, 10, "EUR")).toBe("0.05/0.1 EUR");
    for (const f of facts as { smallBlind: number; bigBlind: number; currency: string }[]) {
      expect(["0.25/0.5 USD", "1/2 USD"]).toContain(stakeKey(f.smallBlind, f.bigBlind, f.currency));
    }
  });
});
