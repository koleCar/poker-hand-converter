/**
 * A three-way solve's stored form (docs/MULTIWAY.md §5 M3), as the desktop
 * app's Multiway tab reads it. The native engine writes it
 * (`core/rail-solver/src/multi/chunk.rs`, `encode_multi_chunk`); there is no
 * TypeScript encoder and no TypeScript multiway engine (§3: app only, no
 * parity rule).
 *
 * **Layout**, little-endian - the flop library chunk's envelope
 * (`flopLibrary.ts`) with its own magic, so every heads-up reader refuses
 * it at the first four bytes:
 *
 * ```
 * 0   "RMWY"            magic
 * 4   u16 1             layout revision
 * 6   u16 P             players (2 or 3), readable before the header
 * 8   u32 H             header length
 * 12  H bytes           header: UTF-8 JSON (`MultiwayChunkHeader`)
 *     pad to 4
 *     per seat: u16[n]  combo index of each hand (each padded to 4)
 *     per seat: f32[n]  initial weights
 *     per action node, in node order:
 *       u16[k*n_a]      the actor's average strategy [action][hand], 1/65535,
 *                       renormalised on decode; padded to 4
 *       f32 s, i16[k*n_a]   the actor's EV per action and hand (q * s,
 *                       s = max |EV| / 32767); padded to 4
 *       per other seat still in, in seat order:
 *         f32 s, i16[n] its EV per hand at the node; padded to 4
 * ```
 *
 * Nodes are in pre-order (node 0 is the root); the header lists them
 * without their parents (the children say it) and a deal without its cards
 * when they are every card off the board in card order. An EV is net chips
 * from the root given the hand is held at the node, as the heads-up chunk's.
 * Ranges are not stored: a seat's reach at a node is its initial weight times
 * its own strategy along the path, the hands holding a dealt card removed
 * (`ranges`). EVs are 16-bit (a heads-up chunk's are float32): a flop and
 * turn chunk holds every turn card's tree, and 16 bits keep it at a few MB.
 *
 * Only the header's `streets` are stored (the app stores flop and turn): a
 * deal below them has `children: []` (here every child -1), its subtree
 * re-solved from the ranges at it when wanted.
 */

import { cardCode, cardIndex } from "../equity";
import type { ActionInfo, ActionKind } from "./betting";
import { comboCards } from "./combos";
import { utf8Decode } from "./format";

export const MULTIWAY_VERSION = "multiway/1";
const MAGIC = [0x52, 0x4d, 0x57, 0x59]; // "RMWY"
const LAYOUT = 1;

/** Thrown when bytes are not a multiway chunk this build reads. */
export class MultiwayChunkFormatError extends Error {}

export type Street = "flop" | "turn" | "river";

export interface MultiwayMenu {
  bet: number[];
  raise: number[];
  allIn: boolean;
  allInMaxPot?: number;
}

/** A node as the header lists it. */
export interface MultiwayHeaderNode {
  kind: "action" | "chance";
  /** The seat acting; -1 for a chance node. */
  player: number;
  /** The decision's street, or the street a chance node's card starts. */
  street: Street;
  /** An action node's labels (`F`, `X`, `C`, `B6.6`, `R20`, `A97.5`: a bet's street total). */
  labels?: string[];
  /** A deal's cards run together, when not every card off the board in card order. */
  cards?: string;
  /** Node index per edge, -1 where the edge ends the hand; `[]` for a deal below the stored streets. */
  children: number[];
  /** What each seat has put in since the root. */
  contrib: number[];
  /** Who is still in, a bit per seat. */
  live: number;
}

export interface MultiwayChunkHeader {
  version: typeof MULTIWAY_VERSION;
  players: number;
  /** Seat names, first to act first. */
  seats: string[];
  board: string[];
  /** The pot at the root (no one's) and every seat's chips behind. */
  pot: number;
  stack: number;
  rake: { percent: number; cap: number } | null;
  /** What a re-solve of a deal below the stored streets is built with. */
  tree: { menus: MultiwayMenu[][]; raiseCaps: number[]; allInThreshold: number; minBet: number };
  /** Streets stored, from the root's. */
  streets: Street[];
  iterations: number;
  stoppedBy: "target" | "plateau" | "maxIterations" | "cancelled" | null;
  /** NashConv in % of the pot (the three players' gains summed). */
  nashConvPct: number | null;
  gains: number[];
  /** Each seat's EV of the game, chips. */
  values: number[];
  storage: "f64" | "f32" | "i16";
  dcfr: { alpha: number; beta: number; gamma: number };
  /** Hands per seat. */
  n: number[];
  /** What the app solved it from: free-form. */
  source?: Record<string, unknown>;
  nodes: MultiwayHeaderNode[];
}

/** A node with what the header leaves out filled in. */
export interface MultiwayNode {
  kind: "action" | "chance";
  player: number;
  street: Street;
  /** Labels from the root (`X-X-B2.64|Td|X`); `""` at the root. */
  path: string;
  /** Parent's index, -1 at the root, and which of its edges leads here. */
  parent: number;
  parentEdge: number;
  /** Action labels, or a deal's card codes. */
  labels: string[];
  /** Index per edge; -1 where the edge ends the hand or is not stored. */
  children: number[];
  /** A deal below the stored streets: its subtree is not in the chunk. */
  cut: boolean;
  contrib: number[];
  /** Per seat: still in. */
  live: boolean[];
  /** Pot before this decision, every bet already in (chance: at the deal). */
  pot: number;
  /** Action nodes: what the actor has to call and has behind; 0 for chance. */
  toCall: number;
  behind: number;
  /** Action details; empty for a chance node. */
  actions: ActionInfo[];
}

export interface MultiwayChunk {
  header: MultiwayChunkHeader;
  /** Per seat: combo index of each hand; every per-hand array follows it. */
  hands: Uint16Array[];
  /** Per seat: initial weights. */
  weights: Float32Array[];
  nodes: MultiwayNode[];
  /** The actor's strategy `[action][hand]`, each hand's column summing to 1. */
  strategy(node: number): Float32Array;
  /** The actor's EV `[action][hand]`. */
  actionEv(node: number): Float32Array;
  /** A seat's EV per hand at an action node (the actor's: strategy times action EV); null for a folded seat. */
  ev(node: number, seat: number): Float32Array | null;
  /** Every seat's reach at the node (unnormalised range), per hand. */
  ranges(node: number): Float64Array[];
  /** Per action: the share of the actor's range (by reach) that takes it. */
  frequency(node: number): number[];
}

const pad4 = (x: number) => (x + 3) & ~3;

function bytesOf(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? input : new Uint8Array(input);
}

/** Whether the bytes start as a multiway chunk (any layout or version). */
export function isMultiwayChunk(input: Uint8Array | ArrayBuffer): boolean {
  const bytes = bytesOf(input);
  return bytes.length >= 4 && MAGIC.every((b, k) => bytes[k] === b);
}

/** Reads a chunk's header (no per-hand arrays). Throws `MultiwayChunkFormatError` on anything this build does not read. */
export function multiwayChunkHeader(input: Uint8Array | ArrayBuffer): MultiwayChunkHeader {
  const bytes = bytesOf(input);
  if (!isMultiwayChunk(bytes)) {
    const magic = String.fromCharCode(...bytes.subarray(0, 4));
    throw new MultiwayChunkFormatError(
      magic === "RFLB" || magic === "RSLV" ? "a heads-up solve, not a multiway chunk" : "not a multiway chunk",
    );
  }
  if (bytes.length < 12) throw new MultiwayChunkFormatError("multiway chunk cut short");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const layout = view.getUint16(4, true);
  if (layout !== LAYOUT) {
    throw new MultiwayChunkFormatError(`multiway chunk layout ${layout}, this build reads ${LAYOUT}`);
  }
  const players = view.getUint16(6, true);
  if (players < 2 || players > 3) {
    throw new MultiwayChunkFormatError(`a ${players}-player chunk: this build reads 2 or 3 players`);
  }
  const length = view.getUint32(8, true);
  if (bytes.length < 12 + length) throw new MultiwayChunkFormatError("multiway chunk cut short");
  let header: MultiwayChunkHeader;
  try {
    header = JSON.parse(utf8Decode(bytes.subarray(12, 12 + length))) as MultiwayChunkHeader;
  } catch {
    throw new MultiwayChunkFormatError("multiway chunk header is not JSON");
  }
  if (header.version !== MULTIWAY_VERSION) {
    throw new MultiwayChunkFormatError(`chunk is ${header.version}, this build reads ${MULTIWAY_VERSION}`);
  }
  if (header.players !== players || header.n?.length !== players || header.seats?.length !== players) {
    throw new MultiwayChunkFormatError("multiway chunk header disagrees with its player count");
  }
  return header;
}

const KINDS: Record<string, ActionKind> = { F: "fold", X: "check", C: "call", B: "bet", R: "raise", A: "allin" };

/** The nodes with their parents, paths, cards and betting filled in. */
function nodesOf(header: MultiwayChunkHeader): MultiwayNode[] {
  const raw = header.nodes;
  const players = header.players;
  const parent = new Int32Array(raw.length).fill(-1);
  const parentEdge = new Int32Array(raw.length).fill(-1);
  raw.forEach((node, k) => {
    node.children.forEach((c, e) => {
      if (c < 0) return;
      if (c <= k || c >= raw.length || parent[c] !== -1) {
        throw new MultiwayChunkFormatError("multiway chunk tree is not in pre-order");
      }
      parent[c] = k;
      parentEdge[c] = e;
    });
  });
  const rootBoard = header.board.map(cardIndex);
  if (rootBoard.some((c) => c < 0)) throw new MultiwayChunkFormatError("bad board card");
  const nodes: MultiwayNode[] = [];
  const boards: number[][] = [];
  // Each seat's contributions when the node's street began.
  const streetBase: number[][] = [];
  raw.forEach((node, k) => {
    const up = parent[k];
    const edge = parentEdge[k];
    const above = up >= 0 ? nodes[up] : null;
    const board = up >= 0 ? boards[up].slice() : rootBoard.slice();
    let path = above?.path ?? "";
    if (above) {
      const label = above.labels[edge];
      if (above.kind === "chance") {
        board.push(cardIndex(label));
        path = `${path}|${label}|`;
      } else {
        path = path === "" || path.endsWith("|") ? `${path}${label}` : `${path}-${label}`;
      }
    }
    boards.push(board);
    const base = above === null ? node.contrib.slice() : above.kind === "chance" ? above.contrib.slice() : streetBase[up];
    streetBase.push(base);
    const live = Array.from({ length: players }, (_, p) => (node.live & (1 << p)) !== 0);
    const pot = header.pot + node.contrib.reduce((s, x) => s + x, 0);
    const cut = node.kind === "chance" && node.children.length === 0;
    if (node.kind === "chance") {
      const codes = node.cards ?? "";
      const labels =
        codes.length > 0
          ? Array.from({ length: codes.length / 2 }, (_, i) => codes.slice(2 * i, 2 * i + 2))
          : Array.from({ length: 52 }, (_, c) => c)
              .filter((c) => !board.includes(c))
              .map(cardCode);
      nodes.push({
        kind: "chance",
        player: -1,
        street: node.street,
        path,
        parent: up,
        parentEdge: edge,
        labels,
        children: cut ? new Array<number>(labels.length).fill(-1) : node.children.slice(),
        cut,
        contrib: node.contrib.slice(),
        live,
        pot,
        toCall: 0,
        behind: 0,
        actions: [],
      });
      return;
    }
    const a = node.player;
    if (!(a >= 0 && a < players)) throw new MultiwayChunkFormatError("an action node of no seat");
    const labels = node.labels ?? [];
    let most = 0;
    for (let p = 0; p < players; p += 1) {
      if (live[p]) most = Math.max(most, node.contrib[p]);
    }
    const mine = node.contrib[a];
    const toCall = Math.max(0, most - mine);
    const behind = header.stack - mine;
    const put = mine - base[a];
    const actions: ActionInfo[] = labels.map((label, e) => {
      const kind = KINDS[label[0]];
      if (kind === undefined) throw new MultiwayChunkFormatError(`bad action label ${label}`);
      const child = node.children[e];
      let amount: number;
      if (child >= 0) {
        amount = raw[child].contrib[a] - mine;
      } else if (kind === "fold" || kind === "check") {
        amount = 0;
      } else if (kind === "call") {
        amount = Math.min(toCall, behind);
      } else {
        amount = Number(label.slice(1)) - put;
      }
      amount = Math.round(amount * 1e6) / 1e6;
      const sizePot =
        kind === "bet" || kind === "raise" || kind === "allin"
          ? toCall > 0
            ? (amount - toCall) / (pot + toCall)
            : amount / pot
          : 0;
      return { label, kind, amount, to: Math.round((put + amount) * 1e6) / 1e6, sizePot };
    });
    nodes.push({
      kind: "action",
      player: a,
      street: node.street,
      path,
      parent: up,
      parentEdge: edge,
      labels: labels.slice(),
      children: node.children.slice(),
      cut: false,
      contrib: node.contrib.slice(),
      live,
      pot,
      toCall,
      behind,
      actions,
    });
  });
  return nodes;
}

/** Decodes a chunk. Throws `MultiwayChunkFormatError` on anything that is not one this build reads. */
export function decodeMultiwayChunk(input: Uint8Array | ArrayBuffer): MultiwayChunk {
  const bytes = bytesOf(input);
  const header = multiwayChunkHeader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const players = header.players;
  const n = header.n;
  const nodes = nodesOf(header);

  let at = pad4(12 + view.getUint32(8, true));
  const need = (len: number) => {
    if (at + len > bytes.length) throw new MultiwayChunkFormatError("multiway chunk cut short");
  };
  const hands: Uint16Array[] = [];
  for (let p = 0; p < players; p += 1) {
    need(2 * n[p]);
    const out = new Uint16Array(n[p]);
    for (let i = 0; i < n[p]; i += 1) out[i] = view.getUint16(at + 2 * i, true);
    hands.push(out);
    at = pad4(at + 2 * n[p]);
  }
  const weights: Float32Array[] = [];
  for (let p = 0; p < players; p += 1) {
    need(4 * n[p]);
    const out = new Float32Array(n[p]);
    for (let i = 0; i < n[p]; i += 1) out[i] = view.getFloat32(at + 4 * i, true);
    weights.push(out);
    at += 4 * n[p];
  }
  // Where each action node's blocks start: strategy, the actor's EVs, then
  // one block per other seat still in.
  const blocks = new Map<number, { strategy: number; actionEv: number; ev: number[] }>();
  nodes.forEach((node, k) => {
    if (node.kind !== "action") return;
    const size = node.labels.length * n[node.player];
    const strategy = at;
    at = pad4(at + 2 * size);
    const actionEv = at;
    at = pad4(at + 4 + 2 * size);
    const ev = new Array<number>(players).fill(-1);
    for (let p = 0; p < players; p += 1) {
      if (p === node.player || !node.live[p]) continue;
      ev[p] = at;
      at = pad4(at + 4 + 2 * n[p]);
    }
    blocks.set(k, { strategy, actionEv, ev });
  });
  if (at > bytes.length) throw new MultiwayChunkFormatError("multiway chunk cut short");
  if (at < bytes.length) throw new MultiwayChunkFormatError("multiway chunk runs on past its last node");

  const blockOf = (node: number) => {
    const b = blocks.get(node);
    if (!b) throw new RangeError(`node ${node} is not an action node`);
    return b;
  };
  const i16 = (start: number, count: number) => {
    const scale = view.getFloat32(start, true);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i += 1) out[i] = view.getInt16(start + 4 + 2 * i, true) * scale;
    return out;
  };
  const strategy = (node: number): Float32Array => {
    const b = blockOf(node);
    const m = n[nodes[node].player];
    const k = nodes[node].labels.length;
    const out = new Float32Array(k * m);
    for (let x = 0; x < out.length; x += 1) out[x] = view.getUint16(b.strategy + 2 * x, true) / 65535;
    for (let i = 0; i < m; i += 1) {
      let sum = 0;
      for (let a = 0; a < k; a += 1) sum += out[a * m + i];
      for (let a = 0; a < k; a += 1) out[a * m + i] = sum > 0 ? out[a * m + i] / sum : 1 / k;
    }
    return out;
  };
  const actionEv = (node: number): Float32Array =>
    i16(blockOf(node).actionEv, nodes[node].labels.length * n[nodes[node].player]);
  const ev = (node: number, seat: number): Float32Array | null => {
    const b = blockOf(node);
    const a = nodes[node].player;
    if (seat === a) {
      const s = strategy(node);
      const e = actionEv(node);
      const m = n[a];
      const out = new Float32Array(m);
      for (let i = 0; i < m; i += 1) {
        let v = 0;
        for (let c = 0; c < nodes[node].labels.length; c += 1) v += s[c * m + i] * e[c * m + i];
        out[i] = v;
      }
      return out;
    }
    return b.ev[seat] >= 0 ? i16(b.ev[seat], n[seat]) : null;
  };
  const cards = hands.map((list) => Array.from(list, (combo) => comboCards(combo)));
  const ranges = (node: number): Float64Array[] => {
    const steps: number[] = [];
    for (let at = node; nodes[at].parent >= 0; at = nodes[at].parent) steps.push(at);
    const reach = weights.map((w) => Float64Array.from(w));
    for (const k of steps.reverse()) {
      const up = nodes[k].parent;
      const edge = nodes[k].parentEdge;
      if (nodes[up].kind === "chance") {
        const card = cardIndex(nodes[up].labels[edge]);
        for (let p = 0; p < players; p += 1) {
          cards[p].forEach(([x, y], h) => {
            if (x === card || y === card) reach[p][h] = 0;
          });
        }
      } else {
        const a = nodes[up].player;
        const s = strategy(up);
        const m = n[a];
        for (let i = 0; i < m; i += 1) reach[a][i] *= s[edge * m + i];
      }
    }
    return reach;
  };
  const frequency = (node: number): number[] => {
    const a = nodes[node].player;
    const own = ranges(node)[a];
    const s = strategy(node);
    const m = n[a];
    let total = 0;
    for (let i = 0; i < m; i += 1) total += own[i];
    return nodes[node].labels.map((_, c) => {
      let f = 0;
      for (let i = 0; i < m; i += 1) f += own[i] * s[c * m + i];
      return total > 0 ? f / total : 0;
    });
  };
  return { header, hands, weights, nodes, strategy, actionEv, ev, ranges, frequency };
}
