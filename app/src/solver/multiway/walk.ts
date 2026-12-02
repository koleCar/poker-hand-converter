/**
 * Walking a three-way solve (`docs/MULTIWAY.md` §5 M6), pure: no React, no IPC.
 *
 * A place in the solve is its **steps** from the flop's first decision: each
 * an action label of the chunk (`X`, `B14.85`, `C`, `F`, `A97.5`) or a dealt
 * card (`Td`), in order - `X-B14.85-F-C-Td-X` (the route keeps them joined by
 * `-`; a label never holds one, and a card never reads as a label: `As` is a
 * card, `A97.5` an all-in).
 *
 * The stored chunk holds the flop and every turn; a river deal there is cut
 * (`cut: true`, no children) and its river is re-solved when it is opened
 * (`river.ts`): the walk then goes on in that river's own chunk, another
 * **layer**. With turns live (§5 M7, `turn.ts`) a turn card goes into the
 * turn's own chunk, re-solved with finer sizes, and a river below it into
 * that river's: stored flop → live turn → river. A layer's chunk counts
 * chips from its street's start, so each seat's EV there is shifted by what
 * it had put in when that street was dealt (`Layer.offset`) to read as the
 * stored chunk's (net from the flop).
 *
 * ```
 * steps ─▶ walk(stored, river) ─▶ { visits, at }
 *   visits: each decision and deal passed, with the edge taken
 *   at:     a decision to show, a deal whose card is picked, a river that has
 *           to be solved first, or the end of the hand
 * ```
 */
import type { MultiwayChunk, MultiwayNode } from "../door";

/** A dealt card's code. */
const CARD_RE = /^[2-9TJQKA][cdhs]$/;

export function isCard(step: string): boolean {
  return CARD_RE.test(step);
}

/**
 * The chunk a place is in, in the order the walk enters them: 0 the stored
 * one (flop and turns); then a live turn's (§5 M7, when turns are re-solved
 * with finer sizes) and a river's re-solved below the turn walked.
 */
export type LayerIndex = number;

export interface Layer {
  chunk: MultiwayChunk;
  /** Per seat: added to its EV here to read net from the flop (0, or minus what it had in where this layer's street was dealt). */
  offset: number[];
  /** What it is: the stored solve, a live turn (§5 M7), a river re-solved. Unset: the stored solve. */
  kind?: "stored" | "turn" | "river";
}

/** One decision or deal passed on the way, and the edge taken there. */
export interface Visit {
  layer: LayerIndex;
  node: number;
  edge: number;
  /** How many steps lead to this node (its own step not counted). */
  depth: number;
}

export type Place =
  /** A decision to show. */
  | { kind: "decision"; layer: LayerIndex; node: number }
  /** A deal whose card is to be picked (the turn's in the stored chunk, a river's in it or in a live turn's). */
  | { kind: "deal"; layer: LayerIndex; node: number }
  /** (§5 M7) A turn card picked while turns are live, its turn not solved yet: solve the stored chunk's `deal` with `card`. */
  | { kind: "turn"; deal: number; card: string }
  /** A river card picked whose river is not solved yet: solve `deal` of layer `layer` with `card`. */
  | { kind: "river"; layer: LayerIndex; deal: number; card: string }
  /**
   * The hand is over: everyone but one folded (`winner` the seat left), or
   * the betting is over with no decision left (all-in, the last street
   * closed): the showdown. `layer`/`node`: where it ended.
   */
  | { kind: "over"; layer: LayerIndex; node: number; winner: number | null };

export interface Walk {
  visits: Visit[];
  at: Place;
  /** The steps the walk took: the given ones up to the first that does not fit (all of them while a turn or a river is pending). */
  steps: string[];
  /** The chunks walked through, the stored one first, each with its EV offset. */
  layers: Layer[];
}

/** The steps as the route keeps them. */
export function stepsText(steps: readonly string[]): string {
  return steps.join("-");
}

/** The route's steps; anything malformed is the flop's first decision. */
export function parseSteps(text: string | null): string[] {
  if (!text || text.length > 600) return [];
  const steps = text.split("-");
  return steps.every((s) => /^(?:[FXC]|[BRA]\d{1,4}(?:\.\d{1,3})?|[2-9TJQKA][cdhs])$/.test(s)) ? steps : [];
}

/** Seats still in at a node. */
export function liveSeats(node: MultiwayNode): number[] {
  return node.live.flatMap((live, seat) => (live ? [seat] : []));
}

/**
 * Whether the street dealt at this deal has any decision: two seats in
 * with chips behind (after an all-in called there is only the showdown).
 */
export function riverPlays(chunk: MultiwayChunk, deal: number): boolean {
  const node = chunk.nodes[deal];
  const behind = liveSeats(node).filter((seat) => chunk.header.stack - node.contrib[seat] > 1e-9);
  return behind.length >= 2;
}

/** (§5 M7) Whether a deal of the stored chunk is a turn that can be re-solved live: a turn deal with a decision after it. */
export function turnPlays(chunk: MultiwayChunk, deal: number): boolean {
  const node = chunk.nodes[deal];
  return node?.kind === "chance" && !node.cut && node.street === "turn" && riverPlays(chunk, deal);
}

/** (§5 M7) Turns re-solved live: `chunk` the turn's for the turn card in the steps, once it is solved (null while it is not). */
export interface LiveTurns {
  chunk: MultiwayChunk | null;
}

/**
 * Walks `steps` from the flop's first decision. `river` is the re-solved
 * river for the river card in the steps, when there is one and it is solved.
 * `live`: turns are re-solved live (§5 M7) - a turn card of the stored
 * chunk is walked in `live.chunk` (pending while it is null), and the river
 * then is one below that turn.
 */
export function walk(stored: MultiwayChunk, steps: readonly string[], river: MultiwayChunk | null = null, live: LiveTurns | null = null): Walk {
  const visits: Visit[] = [];
  const layers: Layer[] = [{ chunk: stored, offset: stored.header.seats.map(() => 0), kind: "stored" }];
  let layer: LayerIndex = 0;
  let chunk = stored;
  let node = 0;
  const taken: string[] = [];
  const end = (at: Place): Walk => ({ visits, at, steps: taken, layers });
  const pending = (at: Place): Walk => ({ visits, at, steps: [...steps], layers });
  /** Goes on in `next`, dealt at `deal` of this layer: its EVs read net from the flop. */
  const enter = (next: MultiwayChunk, deal: number, kind: "turn" | "river") => {
    const dealt = chunk.nodes[deal].contrib;
    layers.push({ chunk: next, offset: layers[layer].offset.map((o, seat) => o - dealt[seat]), kind });
    layer = layers.length - 1;
    chunk = next;
    node = 0;
  };
  if (!chunk.nodes.length) return end({ kind: "over", layer: 0, node: 0, winner: null });
  for (const step of steps) {
    const here = chunk.nodes[node];
    const edge = here.labels.indexOf(step);
    if (edge < 0) break;
    if (live && layer === 0 && turnPlays(chunk, node)) {
      // A turn card with turns live: its turn is re-solved; the steps after the card are walked once it is.
      if (!live.chunk || !live.chunk.nodes.length) return pending({ kind: "turn", deal: node, card: step });
      visits.push({ layer, node, edge, depth: taken.length });
      taken.push(step);
      enter(live.chunk, node, "turn");
      continue;
    }
    if (here.kind === "chance" && here.cut) {
      // A river card: its river is re-solved, or the hand only shows down.
      const plays = riverPlays(chunk, node);
      if (plays && (!river || !river.nodes.length)) return pending({ kind: "river", layer, deal: node, card: step });
      visits.push({ layer, node, edge, depth: taken.length });
      taken.push(step);
      if (!plays || !river) return end({ kind: "over", layer, node, winner: null });
      enter(river, node, "river");
      continue;
    }
    visits.push({ layer, node, edge, depth: taken.length });
    taken.push(step);
    const next = here.children[edge] ?? -1;
    if (next < 0) {
      const left = here.live.map((live, seat) => live && !(seat === here.player && here.labels[edge] === "F"));
      const winner = left.filter(Boolean).length === 1 ? left.indexOf(true) : null;
      return end({ kind: "over", layer, node, winner });
    }
    node = next;
  }
  const at = chunk.nodes[node];
  if (at.kind === "action") return end({ kind: "decision", layer, node });
  // A deal: the turn's or a river's (a river's chunk deals nothing).
  return end({ kind: "deal", layer, node });
}

/** The cards dealt on the way to a node of a chunk, its board's first: the board there. */
export function boardAt(chunk: MultiwayChunk, node: number): string[] {
  const cards: string[] = [];
  for (let at = node; chunk.nodes[at].parent >= 0; at = chunk.nodes[at].parent) {
    const up = chunk.nodes[chunk.nodes[at].parent];
    if (up.kind === "chance") cards.push(up.labels[chunk.nodes[at].parentEdge]);
  }
  return [...chunk.header.board, ...cards.reverse()];
}

/** The steps up to (not including) a visit's own step: the place of that decision or deal. */
export function stepsTo(walked: Walk, visit: Visit): string[] {
  return walked.steps.slice(0, visit.depth);
}

/** One step back: the last action or card taken off. */
export function stepBack(steps: readonly string[]): string[] {
  return steps.slice(0, Math.max(0, steps.length - 1));
}
