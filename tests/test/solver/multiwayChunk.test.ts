/**
 * The multiway chunk (docs/MULTIWAY.md §5 M3): the native engine encodes a
 * solve (`core/rail-solver/src/multi/chunk.rs`), this library decodes it.
 * The fixture is a three-way flop solved and stored as the app stores one
 * (flop and turn, the river deals cut), next to the solver's own numbers for
 * every flop decision and the decisions after the first turn card - both
 * written by `RAIL_MULTIWAY_FIXTURE=1 cargo test --release -p rail-solver
 * --test multi_chunk write_the_fixture -- --ignored`.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  chunkHeader,
  decodeChunk,
  decodeMultiwayChunk,
  decodeSolution,
  FlopChunkFormatError,
  isMultiwayChunk,
  MultiwayChunkFormatError,
  multiwayChunkHeader,
  SolutionFormatError,
} from "../../../web/src/lib/solver/index.js";

const fixture = (ext: string) =>
  readFileSync(new URL(`../../../core/rail-solver/tests/fixtures/multiway-chunk.${ext}`, import.meta.url));
const bytes = new Uint8Array(fixture("bin"));

interface Expected {
  seats: string[];
  board: string[];
  streets: string[];
  n: number[];
  values: number[];
  nodes: Array<{
    index: number;
    path: string;
    kind: string;
    strategy?: number[];
    actionEv?: number[];
    ev?: Array<number[] | null>;
    ranges?: number[][];
  }>;
}
const expected = JSON.parse(fixture("json").toString("utf8")) as Expected;

/** One 16-bit EV quantum of a block (its largest value over 32767), and float32's rounding. */
const quantum = (truth: number[]) => truth.reduce((m, x) => Math.max(m, Math.abs(x)), 0) / 32767 + 1e-5;

function close(actual: ArrayLike<number>, truth: number[], tolerance: number) {
  expect(actual.length).toBe(truth.length);
  for (let i = 0; i < truth.length; i += 1) {
    if (Math.abs(actual[i] - truth[i]) > tolerance) {
      throw new Error(`at ${i}: ${actual[i]} vs ${truth[i]} (tolerance ${tolerance})`);
    }
  }
}

describe("a multiway chunk from the native engine", () => {
  const chunk = decodeMultiwayChunk(bytes);

  it("carries players: 3, the seats and what was stored", () => {
    expect(isMultiwayChunk(bytes)).toBe(true);
    expect(chunk.header.players).toBe(3);
    expect(chunk.header.seats).toEqual(expected.seats);
    expect(chunk.header.board).toEqual(expected.board);
    expect(chunk.header.streets).toEqual(expected.streets);
    expect(chunk.header.n).toEqual(expected.n);
    expect(chunk.hands.map((h) => h.length)).toEqual(expected.n);
    close(chunk.header.values, expected.values, 1e-6);
    // The seats' EVs add up to the pot less at most the rake's cap.
    const total = chunk.header.values.reduce((s, x) => s + x, 0);
    expect(total).toBeLessThanOrEqual(chunk.header.pot + 1e-9);
    expect(total).toBeGreaterThanOrEqual(chunk.header.pot - chunk.header.rake!.cap - 1e-9);
  });

  it("gives the same tree", () => {
    expect(chunk.nodes.length).toBe(expected.nodes.length);
    for (const e of expected.nodes) {
      const node = chunk.nodes[e.index];
      expect(node.path).toBe(e.path);
      expect(node.kind).toBe(e.kind);
    }
    expect(chunk.nodes[0].path).toBe("");
    expect(chunk.nodes[0].parent).toBe(-1);
  });

  it("gives the solver's strategies, EVs and ranges within quantisation", () => {
    let checked = 0;
    for (const e of expected.nodes) {
      if (!e.strategy) continue;
      const k = e.index;
      close(chunk.strategy(k), e.strategy, 5e-5);
      close(chunk.actionEv(k), e.actionEv!, quantum(e.actionEv!));
      const node = chunk.nodes[k];
      e.ev!.forEach((truth, seat) => {
        const ev = chunk.ev(k, seat);
        if (truth === null) {
          expect(ev).toBeNull();
        } else if (seat === node.player) {
          // The actor's is its quantised strategy times its quantised EVs.
          const spread = quantum(e.actionEv!) * 32767;
          close(ev!, truth, 2 * quantum(e.actionEv!) + 5e-5 * spread * node.labels.length);
        } else {
          close(ev!, truth, quantum(truth));
        }
      });
      chunk.ranges(k).forEach((reach, seat) => close(reach, e.ranges![seat], 1e-3));
      const frequency = chunk.frequency(k);
      expect(frequency.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 6);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(20);
  });

  it("derives the betting from the contributions", () => {
    const root = chunk.nodes[0];
    expect(root.kind).toBe("action");
    expect(root.pot).toBe(8);
    expect(root.toCall).toBe(0);
    expect(root.behind).toBe(30);
    expect(root.actions.map((a) => [a.label, a.kind, a.amount, a.to])).toEqual([
      ["X", "check", 0, 0],
      ["A30", "allin", 30, 30],
    ]);
    expect(root.actions[1].sizePot).toBeCloseTo(30 / 8, 9);
    let bets = 0;
    let calls = 0;
    for (const node of chunk.nodes) {
      if (node.kind !== "action") continue;
      for (const a of node.actions) {
        if (a.kind === "bet") {
          // The turn bets half the pot.
          expect(node.street).toBe("turn");
          expect(a.sizePot).toBeCloseTo(0.5, 4);
          bets += 1;
        }
        if (a.kind === "call") {
          expect(a.amount).toBeCloseTo(Math.min(node.toCall, node.behind), 6);
          calls += 1;
        }
      }
      // A folded seat neither acts nor has an EV.
      expect(node.live[node.player]).toBe(true);
    }
    expect(bets).toBeGreaterThan(0);
    expect(calls).toBeGreaterThan(0);
  });

  it("lists every deal, and cuts the river's", () => {
    const deals = chunk.nodes.filter((n) => n.kind === "chance");
    const turns = deals.filter((n) => n.street === "turn");
    const rivers = deals.filter((n) => n.street === "river");
    expect(turns.length).toBeGreaterThan(0);
    expect(rivers.length).toBeGreaterThan(0);
    for (const deal of turns) {
      expect(deal.cut).toBe(false);
      expect(deal.labels.length).toBe(49);
      for (const c of deal.children) {
        expect(chunk.nodes[c].path.endsWith(`|${deal.labels[chunk.nodes[c].parentEdge]}|`) || chunk.nodes[c].kind === "chance").toBe(true);
      }
    }
    for (const deal of rivers) {
      expect(deal.cut).toBe(true);
      expect(deal.labels.length).toBe(48);
      expect(deal.children.every((c) => c === -1)).toBe(true);
      // The turn card is not dealt again.
      const turn = deal.path.split("|")[1];
      expect(deal.labels).not.toContain(turn);
    }
  });
});

describe("refusals", () => {
  const header = () => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  it("the heads-up readers refuse a multiway chunk by name", () => {
    // What a heads-up view (the library, a nodelock, a custom solve) calls on a stored row.
    expect(() => decodeChunk(bytes)).toThrow(FlopChunkFormatError);
    expect(() => decodeChunk(bytes)).toThrow("a 3-player multiway chunk, not a heads-up flop chunk");
    expect(() => chunkHeader(bytes)).toThrow(FlopChunkFormatError);
    expect(() => decodeSolution(bytes)).toThrow(SolutionFormatError);
  });

  it("an app from before multiway refuses it at the magic", () => {
    // `chunkHeader`'s first check as every app before M3 has it, verbatim:
    // the chunk never reaches its layout, version or body.
    const MAGIC = [0x52, 0x46, 0x4c, 0x42]; // "RFLB"
    const before = (input: Uint8Array) => {
      if (input.length < 12 || MAGIC.some((b, k) => input[k] !== b)) {
        throw new FlopChunkFormatError("not a flop library chunk");
      }
      return "read on";
    };
    expect(() => before(bytes)).toThrow("not a flop library chunk");
    expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe("RMWY");
  });

  it("refuses another layout, player count, version, or cut and padded bytes", () => {
    const copy = () => bytes.slice();
    const layout = copy();
    new DataView(layout.buffer).setUint16(4, 2, true);
    expect(() => decodeMultiwayChunk(layout)).toThrow("multiway chunk layout 2, this build reads 1");
    const four = copy();
    new DataView(four.buffer).setUint16(6, 4, true);
    expect(() => decodeMultiwayChunk(four)).toThrow("a 4-player chunk: this build reads 2 or 3 players");
    const two = copy();
    new DataView(two.buffer).setUint16(6, 2, true);
    expect(() => decodeMultiwayChunk(two)).toThrow("disagrees with its player count");
    expect(() => decodeMultiwayChunk(bytes.subarray(0, bytes.length - 4))).toThrow("cut short");
    const longer = new Uint8Array(bytes.length + 4);
    longer.set(bytes);
    expect(() => decodeMultiwayChunk(longer)).toThrow("runs on");
    expect(() => multiwayChunkHeader(new TextEncoder().encode("RFLB\x01\x00\x00\x00"))).toThrow(
      "a heads-up solve, not a multiway chunk",
    );
    expect(() => multiwayChunkHeader(new TextEncoder().encode("hello world!"))).toThrow(MultiwayChunkFormatError);
    // A newer header version, same length.
    const length = header().getUint32(8, true);
    const json = new TextDecoder().decode(bytes.subarray(12, 12 + length)).replace("multiway/1", "multiway/9");
    const newer = copy();
    newer.set(new TextEncoder().encode(json), 12);
    expect(() => multiwayChunkHeader(newer)).toThrow("chunk is multiway/9, this build reads multiway/1");
  });
});
