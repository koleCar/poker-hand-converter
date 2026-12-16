/**
 * The trainer's jobs as messages: what the trainer worker
 * (`workers/training.worker.ts`) is asked and answers, and the function that
 * does the work — shared with the main-thread fallback for a browser that
 * cannot start a worker.
 *
 * - `preflop`: deal a preflop spot from a seed (`dealPreflop`);
 * - `river`: generate a river spot from a seed, on a flop of the library (`generateRiverSpot`);
 * - `turn`: generate a turn spot from a seed, on a flop of the library (`generateTurnSpot`, Learn L1);
 * - `flop`: generate a flop spot from the flop library (`generateFlopSpot`, Learn L2);
 * - `split`: a range-split item, flop (the library), turn or river (`generateSplit`, Learn L2–L3);
 * - `paint`: a range-paint item, a chart's first-in range or a river node (`generatePaint`, Learn L3);
 * - `lab`: an exploit-lab item, a river with an opponent tendency locked (`generateLab`, Learn L4);
 * - `answer`: the spot's hand with the answer appended, graded by the
 *   analysis (`gradeAnswer`, with the flop library every postflop spot was
 *   dealt from; a turn and a river through the solved turn), Perfect kept for the best move (`bestMoveGrade`).
 *   A flop answer the library graded comes back with its range study
 *   (`flopStudy`), read from the same loaded chunk;
 * - `solver`: where a dealt spot sits in the Solver library (`solverLink.ts`,
 *   the Trainer's "Look up in Solver"), read off the library's manifest.
 *
 * Postflop spots read one chunk of the library: the caller loads it first
 * (`trainingChunk` names it) and passes the library in. Without one they deal
 * nothing: the Trainer never makes up a flop, a size or a range the library
 * did not solve. (Learn's split, paint and lab still draw their turns and
 * rivers from common patterns.)
 */

import { flopStudy, type DecisionAnalysis, type FlopLibrary, type RiverStudy } from "../analysis";
import type { ChartSet } from "../charts";
import type { PhfHand } from "../phf/types";
import { flopAnswer, flopChunkFor, generateFlopSpot, laterChunkFor, type FlopSpotOptions, type FlopTrainerSpot } from "./flop";
import { bestMoveGrade, gradeAnswer } from "./grade";
import { generateLab, type LabItem, type LabOptions } from "./lab";
import { generatePaint, type PaintItem, type PaintOptions } from "./paint";
import { dealPreflop, preflopAnswer, trainerSet, type PreflopSpotOptions, type PreflopTrainerSpot } from "./preflop";
import { generateRiverSpot, riverAnswer, type RiverSpotOptions, type RiverTrainerSpot } from "./river";
import { trainerSolverLink, type TrainerSolverLink } from "./solverLink";
import { generateSplit, type SplitItem, type SplitOptions } from "./split";
import { generateTurnSpot, TURNS, turnAnswer, type TurnSpotOptions, type TurnTrainerSpot } from "./turn";
import { answerPlay, gradePlay, playRange, startHand, type PlayOptions, type PlayStep } from "./play";
import { spotRange, type RangeView } from "./rangeView";

export type TrainerSpot = PreflopTrainerSpot | RiverTrainerSpot | TurnTrainerSpot | FlopTrainerSpot;

export type TrainingRequest =
  | { type: "preflop"; jobId: number; options: PreflopSpotOptions; seed: number }
  | { type: "river"; jobId: number; options: RiverSpotOptions; seed: number }
  | { type: "turn"; jobId: number; options: TurnSpotOptions; seed: number }
  | { type: "flop"; jobId: number; options: FlopSpotOptions; seed: number }
  | { type: "split"; jobId: number; options: SplitOptions; seed: number }
  | { type: "paint"; jobId: number; options: PaintOptions; seed: number }
  | { type: "lab"; jobId: number; options: LabOptions; seed: number }
  | { type: "answer"; jobId: number; spot: TrainerSpot; menuIndex: number }
  /** A whole hand (T2, `play.ts`): a new one, an answer graded, an answer played on. */
  | { type: "play-start"; jobId: number; options: PlayOptions; seed: number }
  | { type: "play-grade"; jobId: number; step: PlayStep; menuIndex: number }
  | { type: "play-answer"; jobId: number; step: PlayStep; menuIndex: number }
  /** The hero's range at a decision (the range panel, T3): a dealt spot's, or a whole hand's current one. */
  | { type: "range"; jobId: number; spot: TrainerSpot }
  | { type: "play-range"; jobId: number; step: PlayStep }
  /** Where a dealt spot sits in the Solver library (`solverLink.ts`). */
  | { type: "solver"; jobId: number; spot: TrainerSpot };

export interface GradedAnswer {
  /** The spot's hand with the answer appended. */
  hand: PhfHand;
  actionIndex: number;
  /** The analysis' verdict on the answer; null when it has none (a bug, shown as such). */
  decision: DecisionAnalysis | null;
  /**
   * A flop answer graded from the flop library: the hero's whole range at
   * the node, read from the chunk the grade read (no fetch, no solve). Null
   * or absent on every other answer; a river or turn study is re-solved on
   * request instead.
   */
  study?: RiverStudy | null;
}

export type TrainingResponse =
  | { type: "spot"; jobId: number; spot: TrainerSpot | null }
  | { type: "split"; jobId: number; item: SplitItem | null }
  | { type: "paint"; jobId: number; item: PaintItem | null }
  | { type: "lab"; jobId: number; item: LabItem | null }
  | ({ type: "graded"; jobId: number } & GradedAnswer)
  | { type: "play"; jobId: number; step: PlayStep | null }
  | { type: "range"; jobId: number; view: RangeView | null }
  | { type: "solver"; jobId: number; link: TrainerSolverLink | null }
  | { type: "error"; jobId: number; message: string };

/**
 * The chart sets a job needs loaded besides the library's default (A2c): the
 * set a spot is dealt from (a preflop spot, or a heads-up flop, turn or
 * river), and graded against - the analysis picks the heads-up set for a
 * two-handed hand, so it must be in the library.
 */
export function trainingChartSets(request: TrainingRequest): string[] {
  if (request.type === "preflop" || request.type === "river" || request.type === "turn" || request.type === "flop") {
    return request.options.set ? [request.options.set] : [];
  }
  if (request.type === "answer") return [request.spot.set];
  if (request.type === "play-start") {
    const set = request.options.start === "flop" ? request.options.flop.set : request.options.preflop.set;
    return set ? [set] : [];
  }
  if (request.type === "play-grade" || request.type === "play-answer" || request.type === "play-range") return [request.step.state.set];
  if (request.type === "range" || request.type === "solver") return [request.spot.set];
  if (request.type === "paint" && request.options.source === "chart" && request.options.set) return [request.options.set];
  return [];
}

/** Whether a job reads the flop library: every postflop spot's. */
export function needsFlopLibrary(request: TrainingRequest): boolean {
  return (
    request.type === "flop" ||
    request.type === "turn" ||
    request.type === "river" ||
    (request.type === "split" && request.options.street === "flop") ||
    // The Solver's spot reads the manifest only (`has`): no chunk is fetched.
    ((request.type === "answer" || request.type === "range" || request.type === "solver") && request.spot.kind !== "preflop")
  );
}

/**
 * The flop library chunk a job reads, for the caller to load before running
 * it (the set's manifest must be loaded for `has`). Null when it reads none.
 */
export function trainingChunk(request: TrainingRequest, charts: ChartSet, library: Pick<FlopLibrary, "has">): { set: string; line: string; flop: string } | null {
  if (request.type === "flop" || (request.type === "split" && request.options.street === "flop")) {
    return flopChunkFor(charts, library, request.options, request.seed);
  }
  if (request.type === "turn" || request.type === "river") return laterChunkFor(charts, library, request.options, request.seed);
  if ((request.type === "answer" || request.type === "range") && request.spot.kind !== "preflop" && request.spot.flop) {
    return { set: request.spot.set, line: request.spot.lineId, flop: request.spot.flop };
  }
  return null;
}

/** What `prepareFlopLibrary` needs of a loader (`FlopLibraryLoader`). */
export interface ChunkLoader extends FlopLibrary {
  ready(set: string): Promise<boolean>;
  load(set: string, line: string, flop: string): Promise<unknown>;
}

/**
 * The flop library a job runs with, its chunk loaded: null when the job does
 * not read the library or there is none (no Supabase URL). Never throws.
 */
export async function prepareFlopLibrary(request: TrainingRequest, charts: ChartSet, loader: ChunkLoader | null): Promise<FlopLibrary | null> {
  if (!loader || !needsFlopLibrary(request)) return null;
  // The set whose manifest the job reads: a dealt spot's, a deal's own (the ante set), else the default.
  let set = charts.id;
  if (request.type === "answer" || request.type === "range" || request.type === "solver") set = request.spot.set;
  else if ((request.type === "flop" || request.type === "turn" || request.type === "river") && request.options.set) set = request.options.set;
  try {
    await loader.ready(set);
    const want = trainingChunk(request, charts, loader);
    if (want) await loader.load(want.set, want.line, want.flop);
  } catch {
    // A chunk that cannot be fetched: the job finds no spot.
  }
  return loader;
}

/** The spot's hand with the answer appended, whatever the street. */
export function answerHand(spot: TrainerSpot, menuIndex: number): { hand: PhfHand; actionIndex: number } {
  if (spot.kind === "preflop") return preflopAnswer(spot, menuIndex);
  if (spot.kind === "turn") return turnAnswer(spot, menuIndex);
  if (spot.kind === "flop") return flopAnswer(spot, menuIndex);
  return riverAnswer(spot, menuIndex);
}

/**
 * Does one job. Pure apart from the chart set it is given: a library (A2c)
 * with `trainingChartSets(request)` loaded, or one set; and, for a flop job,
 * the flop library with `trainingChunk(request)` loaded.
 */
export function runTrainingJob(request: TrainingRequest, charts: ChartSet, flopLibrary: FlopLibrary | null = null): TrainingResponse {
  const { jobId } = request;
  if (isPlayJob(request)) throw new RangeError("a whole hand runs through runPlayJob");
  if (request.type === "preflop") {
    return { type: "spot", jobId, spot: dealPreflop(charts, request.options, request.seed) };
  }
  if (request.type === "river") {
    return { type: "spot", jobId, spot: flopLibrary ? generateRiverSpot(charts, request.options, request.seed, flopLibrary) : null };
  }
  if (request.type === "turn") {
    return { type: "spot", jobId, spot: flopLibrary ? generateTurnSpot(charts, request.options, request.seed, flopLibrary) : null };
  }
  if (request.type === "flop") {
    return { type: "spot", jobId, spot: flopLibrary ? generateFlopSpot(charts, flopLibrary, request.options, request.seed) : null };
  }
  if (request.type === "split") {
    return { type: "split", jobId, item: generateSplit(charts, flopLibrary, request.options, request.seed) };
  }
  if (request.type === "paint") {
    const options = request.options;
    const set = options.source === "chart" ? trainerSet(charts, options.set) : charts;
    return { type: "paint", jobId, item: generatePaint(set, options, request.seed) };
  }
  if (request.type === "lab") {
    return { type: "lab", jobId, item: generateLab(charts, request.options, request.seed) };
  }
  if (request.type === "range") return { type: "range", jobId, view: spotRange(request.spot, charts, flopLibrary) };
  if (request.type === "solver") return { type: "solver", jobId, link: trainerSolverLink(request.spot, charts, flopLibrary) };
  if (request.type !== "answer") throw new RangeError("unknown job");
  const answer = answerHand(request.spot, request.menuIndex);
  const graded = gradeAnswer(answer.hand, answer.actionIndex, charts, {
    turn: request.spot.kind === "turn" || request.spot.kind === "river",
    flopLibrary: request.spot.kind === "preflop" ? null : flopLibrary,
    turns: TURNS,
  });
  const decision = graded && bestMoveGrade(graded);
  // The flop's range study from the chunk the grade just read: display only, the grade is `decision`.
  const study =
    request.spot.kind === "flop" && flopLibrary && decision?.source === "solver" && decision.facts.flop?.source === "library"
      ? flopStudy(structuredClone(answer.hand), answer.actionIndex, { charts, flopLibrary })
      : null;
  return { type: "graded", jobId, hand: answer.hand, actionIndex: answer.actionIndex, decision, study };
}

/** A whole-hand job (T2): it loads flop library chunks as the hand reaches them, so it runs async. */
export function isPlayJob(
  request: TrainingRequest,
): request is Extract<TrainingRequest, { type: "play-start" | "play-grade" | "play-answer" | "play-range" }> {
  return request.type === "play-start" || request.type === "play-grade" || request.type === "play-answer" || request.type === "play-range";
}

/** Does one whole-hand job (`play.ts`), with the flop library's loader when there is one. */
export async function runPlayJob(
  request: Extract<TrainingRequest, { type: "play-start" | "play-grade" | "play-answer" | "play-range" }>,
  charts: ChartSet,
  loader: ChunkLoader | null,
): Promise<TrainingResponse> {
  const { jobId } = request;
  const library = loader ? { library: loader, ready: (set: string) => loader.ready(set), load: (set: string, line: string, flop: string) => loader.load(set, line, flop) } : null;
  if (request.type === "play-start") return { type: "play", jobId, step: await startHand(request.options, charts, library, request.seed) };
  if (request.type === "play-answer") return { type: "play", jobId, step: await answerPlay(request.step, request.menuIndex, charts, library) };
  if (request.type === "play-range") return { type: "range", jobId, view: await playRange(request.step, charts, library) };
  const graded = await gradePlay(request.step, request.menuIndex, charts, library);
  const decision = graded.decision && bestMoveGrade(graded.decision);
  return { type: "graded", jobId, hand: graded.hand, actionIndex: graded.actionIndex, decision, study: null };
}
