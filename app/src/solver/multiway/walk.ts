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
 * (`river.ts`): the walk then goes on in that river's own chunk, its second
 * **layer**. A river's chunk counts chips from the river's start, so each
 * seat's EV there is shifted by what it had put in when the river was dealt
 * (`Layer.offset`) to read as the stored chunk's (net from the flop).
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

/** The chunk a place is in: 0 the stored one (flop and turns), 1 a river re-solved. */
export type LayerIndex = 0 | 1;

export interface Layer {
  chunk: MultiwayChunk;
  /** Per seat: added to its EV here to read net from the flop (0, or minus what it had in at the river's deal). */
  offset: number[];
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
  /** A deal of the stored chunk whose card is to be picked (the turn, or a river). */
  | { kind: "deal"; node: number }
  /** A river card picked whose river is not solved yet: solve `deal` with `card`. */
  | { kind: "river"; deal: number; card: string }
  /**
   * The hand is over: everyone but one folded (`winner` the seat left), or
   * the betting is over with no decision left (all-in, the last street
   * closed): the showdown. `layer`/`node`: where it ended.
   */
  | { kind: "over"; layer: LayerIndex; node: number; winner: number | null };

export interface Walk {
  visits: Visit[];
  at: Place;
  /** The steps the walk took: the given ones up to the first that does not fit (all of them while a river is pending). */
  steps: string[];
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
 * Whether a river dealt at this cut deal has any decision: two seats in
 * with chips behind (after an all-in called there is only the showdown).
 */
export function riverPlays(chunk: MultiwayChunk, deal: number): boolean {
  const node = chunk.nodes[deal];
  const behind = liveSeats(node).filter((seat) => chunk.header.stack - node.contrib[seat] > 1e-9);
  return behind.length >= 2;
}

/**
 * Walks `steps` from the flop's first decision. `river` is the re-solved
 * river for the river card in the steps, when there is one and it is solved.
 */
export function walk(stored: MultiwayChunk, steps: readonly string[], river: MultiwayChunk | null = null): Walk {
  const visits: Visit[] = [];
  let layer: LayerIndex = 0;
  let chunk = stored;
  let node = 0;
  const taken: string[] = [];
  const end = (at: Place): Walk => ({ visits, at, steps: taken });
  if (!chunk.nodes.length) return end({ kind: "over", layer: 0, node: 0, winner: null });
  for (const step of steps) {
    const here = chunk.nodes[node];
    const edge = here.labels.indexOf(step);
    if (edge < 0) break;
    if (here.kind === "chance" && here.cut) {
      // A river card: its river is re-solved, or the hand only shows down.
      const plays = riverPlays(chunk, node);
      if (plays && (!river || !river.nodes.length)) {
        // Kept whole while the river is solved: the steps after the card are walked once it is.
        return { visits, at: { kind: "river", deal: node, card: step }, steps: [...steps] };
      }
      visits.push({ layer, node, edge, depth: taken.length });
      taken.push(step);
      if (!plays || !river) return end({ kind: "over", layer, node, winner: null });
      layer = 1;
      chunk = river;
      node = 0;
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
  // A deal: in the stored chunk only (a river's chunk deals nothing).
  return end({ kind: "deal", node });
}

/** The cards dealt on the way to a node of the stored chunk, the board's first: the board there. */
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
