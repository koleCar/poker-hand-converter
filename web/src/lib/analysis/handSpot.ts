/**
 * The Hands panel's "Solver" (2026-11-30, the web follows the app): the
 * Solver library at the spot the hand is at, read off the hand's analysis -
 * the same rules as the desktop app's replayer button
 * (`app/src/solver/handSpot.ts` + `spot.ts`), and the same address
 * parameters (`app/src/solver/param.ts`: `set`, `line`, `flop`, `walk` or
 * `path`, `hero` + `pos`, `approx`, `eff`), which `/solver` reads.
 *
 * - The hero's decision the replayer stands at, or the next one (the last,
 *   past them all): its spot.
 * - A preflop decision graded from the charts: its chart node (set and line).
 * - A flop decision the flop library graded: its line, the flop (the hand's
 *   own, or the representative it was read from) and its path in the solve.
 * - A turn or river decision: the hand's line to it (`solverLinkOf`), which
 *   the Solver follows onto the turn it solves live and that turn's river;
 *   without a walk, the hero's last flop decision (`approx: "flop"`).
 * - A heads-up postflop decision the library has no tree for: the hero's last
 *   preflop decision in the charts (`approx: "preflop"`).
 * - A flop three or more saw: nothing after it (analysis/46).
 *
 * `eff` names the hand's own depth when the set's is more than 10 % off it.
 * Pure: the caller loads the analysis.
 */

import type { PhfHand } from "../phf/types";
import { CHART_SETS } from "../charts";
import { flopLinesFor } from "./flopLibrary";
import { solverLinkOf } from "./solverWalk";
import type { DecisionAnalysis } from "./types";

export interface HandSpot {
  /** `/solver`'s query, without the `?`. */
  param: string;
  /** What the link stands in for: the decision itself, or the nearest the library holds. */
  approx: "exact" | "board" | "flop" | "preflop";
}

interface Spot {
  set: string;
  line: string | null;
  flop: string | null;
  path: string | null;
  walk: string | null;
  /** Shown for a later street: the spot is the hero's last flop decision, not this one. */
  fromFlop: boolean;
  /** The hand carried onto a similar flop: the hero's cards as they sit there. */
  carried: { cards: string | null } | null;
}

/**
 * Where the replayer stands: `@rail/ui/replayer/position`'s `ReplayPosition`,
 * by shape - this folder imports no UI package (it runs in a worker).
 */
export type ReplayPosition =
  | { kind: "start" }
  | { kind: "action"; actionIndex: number }
  | { kind: "street"; street: string }
  | { kind: "end" };

const STREETS = ["preflop", "flop", "turn", "river"] as const;

/** The hero's decision at the replayer's position, else the next one, else the last. */
export function decisionAt(decisions: readonly DecisionAnalysis[], position: ReplayPosition | null): DecisionAnalysis | null {
  if (!decisions.length) return null;
  const ordered = [...decisions].sort((a, b) => a.order - b.order);
  if (!position || position.kind === "start") return ordered[0];
  if (position.kind === "end") return ordered[ordered.length - 1];
  if (position.kind === "street") {
    const at = STREETS.indexOf(position.street as (typeof STREETS)[number]);
    return ordered.find((d) => STREETS.indexOf(d.street as (typeof STREETS)[number]) >= at) ?? ordered[ordered.length - 1];
  }
  return ordered.find((d) => d.actionIndex >= position.actionIndex) ?? ordered[ordered.length - 1];
}

/** Three or more saw the flop: the analysis grades none of its postflop decisions (analysis/46). Also the app's. */
export function multiwayFlop(decisions: readonly DecisionAnalysis[]): boolean {
  return decisions.some((d) => d.street !== "preflop" && (d.reason === "multiway" || d.facts.players > 2));
}

/** A chart set's stack depth in bb, read off its id (`…-100bb…`). Also the app's. */
export function setDepth(set: string | null): number | null {
  const match = set ? /-(\d{1,3})bb(?:-|$)/.exec(set) : null;
  return match ? Number(match[1]) : null;
}

function flopSpot(d: DecisionAnalysis, set: string): Omit<Spot, "fromFlop" | "walk" | "carried"> | null {
  const facts = d.facts.flop;
  if (!facts) return null;
  const players = CHART_SETS.find((s) => s.id === set)?.players;
  if (!players) return null;
  const line = flopLinesFor(players).find((l) => l.id === facts.line);
  if (!line) return null;
  const own = d.facts.board.slice(0, 3).join("");
  return { set, line: line.key, flop: !facts.mapped && own.length === 6 ? own : facts.flop, path: facts.path };
}

/** Where a decision sits in the Solver library (the app's `solverSpotOf`). */
function spotOf(decisions: readonly DecisionAnalysis[], decision: DecisionAnalysis, hand: PhfHand): Spot | null {
  const set = decisions.find((d) => d.facts.chart?.set)?.facts.chart?.set ?? null;
  if (!set) return null;
  if (hand && decision.street !== "preflop") {
    const link = solverLinkOf(decisions, decision, hand);
    if (link) {
      return { set: link.set, line: link.line, flop: link.flop, path: null, walk: link.walk || null, fromFlop: !link.exact, carried: link.carried ?? null };
    }
  }
  if (decision.street === "preflop") {
    const chart = decision.facts.chart;
    return chart ? { set: chart.set, line: chart.line, flop: null, path: null, walk: null, fromFlop: false, carried: null } : null;
  }
  const flop = (d: DecisionAnalysis, fromFlop: boolean): Spot | null => {
    const spot = flopSpot(d, set);
    return spot ? { ...spot, walk: null, fromFlop, carried: null } : null;
  };
  if (decision.street === "flop") return flop(decision, false);
  // A turn or river decision: the last flop decision before it the library graded.
  const before = decisions.filter((d) => d.street === "flop" && d.order < decision.order && d.facts.flop);
  const last = before[before.length - 1];
  return last ? flop(last, true) : null;
}

export function handSpotOf(decisions: readonly DecisionAnalysis[], hand: PhfHand, position: ReplayPosition | null): HandSpot | null {
  const decision = decisionAt(decisions, position);
  if (!decision) return null;
  const first = [...decisions].sort((a, b) => a.order - b.order)[0];
  const handDepth = first ? first.facts.effStackBb : null;
  const done = (spot: Spot | null, from: DecisionAnalysis, approx: HandSpot["approx"]): HandSpot | null => {
    if (!spot) return null;
    const final = approx === "exact" && spot.fromFlop ? "flop" : approx === "exact" && spot.carried ? "board" : approx;
    const query = new URLSearchParams();
    query.set("set", spot.set);
    if (spot.line) query.set("line", spot.line);
    if (spot.flop) query.set("flop", spot.flop);
    if (spot.walk) query.set("walk", spot.walk);
    else if (spot.path) query.set("path", spot.path);
    const facts = from.facts;
    if (facts.holeCards.length === 2 && facts.position) {
      query.set("hero", spot.carried?.cards ?? facts.holeCards.join(""));
      query.set("pos", facts.position);
    }
    if (final !== "exact") query.set("approx", final);
    const depth = setDepth(spot.set);
    if (depth !== null && handDepth !== null && handDepth > 0 && Math.abs(depth - handDepth) / handDepth > 0.1) {
      query.set("eff", String(Math.round(handDepth)));
    }
    return { param: query.toString(), approx: final };
  };

  if (decision.street !== "preflop" && multiwayFlop(decisions)) return null;
  const own = done(spotOf(decisions, decision, hand), decision, "exact");
  if (own) return own;
  if (decision.street === "preflop") return null;
  // Heads-up postflop with no tree: the ranges the hand went to the flop with.
  const preflop = decisions.filter((d) => d.street === "preflop" && d.order < decision.order && d.facts.chart);
  const last = preflop[preflop.length - 1];
  return last ? done(spotOf(decisions, last, hand), last, "preflop") : null;
}
