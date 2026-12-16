/**
 * The hero's whole range at a trainer decision, for the Trainer's range
 * panel (T3, `docs/TRAINER.md` §5): 169 cells in grid order, each with how
 * much of the class reaches the node and how the reference plays it, and
 * the node's options with the share of the range that takes each.
 *
 * Read from the same reference the answer is graded by: preflop the chart
 * node, the flop the library chunk (`flopStudy`), the turn its solve
 * (`turnStudy`), the river its solve on the heuristic-narrowed ranges
 * (`riverStudy`, as the river trainer grades). Pure apart from the solve.
 */

import { flopStudy, riverStudy, turnStudy, type DecisionAnalysis, type FlopLibrary, type OptionAnalysis, type RiverStudy } from "../analysis";
import type { ChartNode, ChartSet } from "../charts";
import type { PhfHand } from "../phf/types";
import { HAND_CLASSES } from "../solver";
import { flopAnswer, type FlopTrainerSpot } from "./flop";
import { trainerSet, type PreflopTrainerSpot } from "./preflop";
import { riverAnswer, type RiverTrainerSpot } from "./river";
import { TURNS, turnAnswer, type TurnTrainerSpot } from "./turn";

export interface RangeCell {
  /** `AKs`, `72o`, `TT`. */
  name: string;
  /** Weighted combos of the class that reach the node. */
  combos: number;
  /** Per option: the reference's frequency for the class. */
  freq: number[];
  /** Per option: the class's mean EV (bb); null where the reference has none. */
  ev: number[] | null;
}

/** One combo that reaches a solved node (postflop only). */
export interface RangeCombo {
  /** `AhKd`. */
  cards: string;
  /** Its cell, `HAND_CLASSES` index. */
  cell: number;
  weight: number;
  freq: number[];
  ev: number[];
  /** Share of the opponent's range at the node it beats now, ties half. */
  hs: number;
}

export interface RangeView {
  options: Array<Pick<OptionAnalysis, "action" | "allIn" | "sizeBb" | "sizePot">>;
  /** Per option: the share of the whole range that takes it. */
  shares: number[];
  /** 169 cells in grid order (`HAND_CLASSES`). */
  cells: RangeCell[];
  /** The hero's class (highlighted). */
  heroClass: string;
  /** The hero's own combo (`QsTc`), when the reference knows it. */
  heroCombo: string | null;
  /** Every combo at the node, postflop; null preflop (a chart plays a class as one). */
  combos: RangeCombo[] | null;
  /** The bet faced, bb (0: first to act). */
  toCall: number;
  /** The street the range is read on. */
  street: "preflop" | "flop" | "turn" | "river";
}

/** A chart node as a range view. */
export function chartRange(node: ChartNode, heroClass: string): RangeView {
  const n = HAND_CLASSES.length;
  const options = node.options.map((option) =>
    option.action === "allin"
      ? { action: (node.toMatchBb > node.inBb ? "raise" : "bet") as OptionAnalysis["action"], allIn: true, sizeBb: option.toBb }
      : { action: option.action as OptionAnalysis["action"], sizeBb: option.action === "raise" ? option.toBb : undefined },
  );
  const cells: RangeCell[] = HAND_CLASSES.map((klass, k) => ({
    name: klass.name,
    combos: klass.combos * node.range[k],
    freq: node.options.map((_, a) => node.freq[a * n + k]),
    ev: node.ev && node.ev.length >= node.options.length * n ? node.options.map((_, a) => node.ev[a * n + k]) : null,
  }));
  const total = cells.reduce((sum, cell) => sum + cell.combos, 0);
  const shares = options.map((_, a) => (total > 0 ? cells.reduce((sum, cell) => sum + cell.combos * cell.freq[a], 0) / total : 0));
  return { options, shares, cells, heroClass, heroCombo: null, combos: null, toCall: Math.max(0, node.toMatchBb - node.inBb), street: "preflop" };
}

/** A solved node's study as a range view. */
export function studyRange(study: RiverStudy): RangeView {
  return {
    options: study.options.map((o) => ({
      action: o.action,
      ...(o.allIn ? { allIn: true } : {}),
      ...(o.sizeBb !== null ? { sizeBb: o.sizeBb } : {}),
      ...(o.sizePot !== null ? { sizePot: o.sizePot } : {}),
    })),
    shares: study.options.map((o) => o.share),
    cells: HAND_CLASSES.map((klass, k) => ({
      name: klass.name,
      combos: study.cells[k]?.combos ?? 0,
      freq: study.cells[k]?.freq ?? [],
      ev: study.cells[k]?.ev ?? null,
    })),
    heroClass: study.heroClass,
    heroCombo: study.heroCombo || null,
    combos: (study.combos ?? []).map((c) => ({ cards: c.cards, cell: c.cell, weight: c.weight, freq: c.freq, ev: c.ev, hs: c.hs })),
    toCall: study.toCall,
    street: study.street,
  };
}

const isStudy = (value: unknown): value is RiverStudy => Boolean(value) && Array.isArray((value as RiverStudy).cells);

/**
 * The range at a hero decision of `hand` (the decision at `actionIndex`, with
 * any answer appended): postflop the study of its street, preflop the chart
 * node the analysis read (`decision.facts.chart`).
 */
export function decisionRange(
  hand: PhfHand,
  actionIndex: number,
  street: "preflop" | "flop" | "turn" | "river",
  charts: ChartSet,
  flopLibrary: FlopLibrary | null,
  decision: DecisionAnalysis | null = null,
): RangeView | null {
  if (street === "preflop") {
    const ref = decision?.facts.chart;
    if (!ref) return null;
    const node = trainerSet(charts, ref.set).nodes.get(ref.line);
    return node ? chartRange(node, decision?.facts.handClass ?? "") : null;
  }
  // As the answer is graded (`gradeAnswer`): the library's ranges, a river through the solved turn.
  const options = flopLibrary ? { charts, flopLibrary, turn: true, reference: true, turns: TURNS } : { charts, turn: street === "turn" };
  const study =
    street === "flop"
      ? flopStudy(structuredClone(hand), actionIndex, options)
      : street === "turn"
        ? turnStudy(structuredClone(hand), actionIndex, options)
        : riverStudy(structuredClone(hand), actionIndex, options);
  return isStudy(study) ? studyRange(study) : null;
}

/** The range at a dealt spot's decision. */
export function spotRange(spot: PreflopTrainerSpot | FlopTrainerSpot | TurnTrainerSpot | RiverTrainerSpot, charts: ChartSet, flopLibrary: FlopLibrary | null): RangeView | null {
  if (spot.kind === "preflop") {
    const node = trainerSet(charts, spot.set).nodes.get(spot.line);
    return node ? chartRange(node, spot.handClass) : null;
  }
  const { hand, actionIndex } = spot.kind === "flop" ? flopAnswer(spot, 0) : spot.kind === "turn" ? turnAnswer(spot, 0) : riverAnswer(spot, 0);
  return decisionRange(hand, actionIndex, spot.kind, charts, flopLibrary);
}
