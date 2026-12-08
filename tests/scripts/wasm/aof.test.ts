/**
 * The web's All-in or Fold tracker gives the app's numbers (docs/AOF-SYNC.md
 * S4): the WebAssembly build's `aofFacts` and `AofHands` (what the web's
 * worker runs, `web/src/lib/aof/`) over the repo's AoF fixtures, against the
 * golden the native Rust test writes from the app's own path
 * (`core/rail-store/tests/aof_tracker_parity.rs`, which first holds the
 * store's reads and the facts' reads equal). Numbers to 1e-9 relative: the
 * WebAssembly `exp` and `ln` are not the platform's.
 *
 * Needs `npm run wasm:build` (CI's `wasm` job); not part of `npm test`.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { RailCoreAofWasm, RailCoreWasm } from "../../../core/rail-core-wasm/js/index.js";
import { ROOT } from "../golden/emit.js";

const PKG = join(ROOT, "core/rail-core-wasm/pkg/nodejs/rail_core_wasm.js");
const core = createRequire(import.meta.url)(PKG) as RailCoreWasm & RailCoreAofWasm;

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

function byKey(list: Json[]): Json[] {
  const key = (f: Json) => String((f as { handKey?: string }).handKey);
  return [...list].sort((a, b) => key(a).localeCompare(key(b)));
}

describe("AoF tracker in WebAssembly", () => {
  const phfs = FILES.flatMap((file) => {
    const bytes = new Uint8Array(readFileSync(join(ROOT, file)));
    const doc = JSON.parse(core.convert(bytes, file, JSON.stringify({ parsedAt: "2026-10-13T00:00:00.000Z" }))) as {
      hands: { phf: unknown }[];
    };
    return doc.hands.map((hand) => hand.phf);
  });
  const facts = (JSON.parse(core.aofFacts(JSON.stringify(phfs))) as Json[]).filter((f) => f !== null);
  const hands = new core.AofHands();
  hands.add(JSON.stringify(facts));
  const stake = golden.stake as string;
  const four = [table("aof-4max-8bb-gg-high-lb.json", 4)];
  const three = [table("aof-3max-8bb-gg-high-lb.json", 3)];

  it("makes each hand's facts as the import stores them", () => {
    expect(facts.length).toBe(12);
    expect(differs(byKey(facts), byKey(golden.facts as Json[]))).toBeNull();
  });

  it("gives the app's Pool, Adjust and Me", () => {
    const pool4 = JSON.parse(hands.pool(JSON.stringify({ stake, players: 4, tables: four }))) as Json;
    const pool3 = JSON.parse(hands.pool(JSON.stringify({ stake, players: 3, tables: three }))) as Json;
    expect(differs(pool4, golden.pool4)).toBeNull();
    expect(differs(pool3, golden.pool3)).toBeNull();

    let runs = 0;
    const adjustText = hands.adjust(
      JSON.stringify({ stake, players: 4, tables: four, dataMark: "mark", deals: golden.deals }),
      (done) => {
        runs = done;
      },
      () => false,
    );
    expect(runs).toBe(core.aofAdjustSteps(4));
    // The worker runs on one thread; the native test asked for two. Nothing else may differ.
    expect(differs({ ...projected(JSON.parse(adjustText) as Json), threads: 2 }, golden.adjust4)).toBeNull();

    const cached = { dataMark: "mark", tableVersion: "test-4max@1765000000000#2", result: adjustText, computedAt: 1_765_000_000_001 };
    const sizes = (players: number[]) =>
      players.map((p) => ({ players: p, tables: p === 4 ? four : three, cached: p === 4 ? cached : null, mark: "mark" }));
    const meAll = JSON.parse(hands.me(JSON.stringify({ stake, players: null, sizes: sizes([4, 3]), fortune: golden.fortune }))) as Json;
    const me4 = JSON.parse(hands.me(JSON.stringify({ stake, players: 4, sizes: sizes([4]), fortune: golden.fortune }))) as Json;
    const spot4 = JSON.parse(hands.spot(JSON.stringify({ stake, players: 4, spot: "", sizes: sizes([4]) }))) as Json;
    expect(differs(meAll, golden.meAll)).toBeNull();
    expect(differs(me4, golden.me4)).toBeNull();
    expect(differs(spot4, golden.spot4)).toBeNull();
  });
});
