/**
 * Chart lines and the opponents' ranges along them: what the A3 Reports
 * (`docs/ANALYSIS-PLAN.md` §0.1 *Reports*, phase A3) needed of the charts and
 * the rest of the analysis still uses (the Trainer, the leak finder, the flop
 * library): the table orders, walking a chart line (`walkLine`), the
 * opponents who acted on it with their ranges (`opponentRanges`) and the
 * card-removal factors (`removalFactors`). The Reports themselves (range and
 * hand-adjusted references, Wilson intervals, the familiar stats) went with
 * their database reader (`20271204090000`, `20271204100000`).
 *
 * **Card removal**: the opponents who acted before a node (folds included) did
 * so with the chart's ranges, and holding class `c` changes how likely those
 * ranges are. Per opponent, `r = Σ_d compat(c,d)·w(d) / Σ_d combos(d)·w(d)`,
 * with `w` the opponent's range times the frequency of the action it took, and
 * `compat(c,d)` the combos of `d` left by one combo of `c` (exact). Opponents
 * are taken as independent of each other given the actor — the charts' own
 * model (`docs/CHARTS.md` §2) — and a player whose fold was forced (no node)
 * or whose line left the chart set carries no information.
 *
 * Same import rule as the rest of `lib/analysis`: only `lib/charts`' public
 * index and `lib/equity`.
 */

import { CHART_SETS, handClassOf, type ChartNode, type ChartPosition, type ChartSet } from "../charts";
import { allClasses, classCombos } from "../equity/range";

/**
 * Table order, as the 6-max sets' line keys are written (`docs/CHARTS.md` §6).
 * Reports read the library's own fields, the 6-max 100bb set (A2c).
 */
export const TABLE_ORDER: readonly ChartPosition[] = ["UTG", "HJ", "CO", "BTN", "SB", "BB"];

const NUM_CLASSES = 169;
const CLASS_NAMES: readonly string[] = allClasses();

/* ------------------------------------------------------------- the line - */

export interface LineStep {
  position: ChartPosition;
  /** `f`, `k`, `c`, `r` or `a`. */
  code: string;
}

/** The seats of the 9-max sets, in table order (A2c). */
export const NINE_TABLE_ORDER: readonly ChartPosition[] = ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO", "BTN", "SB", "BB"];

/** The heads-up set's seats (`charts/8`): the small blind (the button) acts first preflop. */
export const HEADS_UP_TABLE_ORDER: readonly ChartPosition[] = ["SB", "BB"];

/** The straddle set's seats (A2e), in action order: left of the straddler first, the straddler (UTG) last. */
export const STRADDLE_TABLE_ORDER: readonly ChartPosition[] = ["HJ", "CO", "BTN", "SB", "BB", "UTG"];

/**
 * The seats a chart set's lines are written in, by its id: 6-max, 9-max or
 * heads-up table order, or the straddle set's action order (the straddler last).
 */
export function seatsOfSet(id: string | null | undefined): readonly ChartPosition[] {
  const spec = id ? CHART_SETS.find((s) => s.id === id) : undefined;
  // By the id too: a stored grade may name a set no longer listed (Rail's straddle set before charts/11).
  if (spec?.straddle || (!!id && /-straddle$/.test(id))) return STRADDLE_TABLE_ORDER;
  if (spec?.players === 2 || (!!id && /-hu-/.test(id))) return HEADS_UP_TABLE_ORDER;
  return spec?.players === 9 || (!!id && /-9max-/.test(id)) ? NINE_TABLE_ORDER : TABLE_ORDER;
}

/**
 * Who took each action of a line key, and who acts next. A line has one
 * letter per action in turn order, folds included, so the actor of a letter
 * is the next player who has neither folded nor gone all in. `seats` is the
 * set's table (`ChartSet.game.positions`, `ChartNode.seats`); 6-max by default.
 */
export function walkLine(
  line: string,
  seats: readonly ChartPosition[] = TABLE_ORDER,
): { steps: LineStep[]; next: ChartPosition | null } {
  const folded = new Set<number>();
  const allIn = new Set<number>();
  const steps: LineStep[] = [];
  let seat = -1;
  const advance = (): number | null => {
    for (let tries = 0; tries < seats.length; tries += 1) {
      seat = (seat + 1) % seats.length;
      if (!folded.has(seat) && !allIn.has(seat)) return seat;
    }
    return null;
  };
  let facingAllIn = false;
  for (const code of line) {
    const at = advance();
    if (at === null) return { steps, next: null };
    steps.push({ position: seats[at], code });
    if (code === "f") folded.add(at);
    else if (code === "a") {
      facingAllIn = true;
      allIn.add(at);
    } else if (code === "c" && facingAllIn) allIn.add(at);
  }
  const at = advance();
  return { steps, next: at === null ? null : seats[at] };
}

/* ------------------------------------------------------- card removal - */

let compatCache: Float64Array | null = null;
let combosCache: Float64Array | null = null;

/** Combos per class index (6 / 4 / 12), before card removal. */
function classComboCounts(): Float64Array {
  if (!combosCache) {
    combosCache = new Float64Array(NUM_CLASSES);
    for (const name of CLASS_NAMES) combosCache[handClassOf(name)] = classCombos(name).length;
  }
  return combosCache;
}

/**
 * `compat[i * 169 + j]`: combos of class `j` that share no card with one
 * combo of class `i`. Exact (every combo of a class leaves the same count, by
 * suit symmetry), so one representative combo per class is enough.
 */
export function compatibility(): Float64Array {
  if (compatCache) return compatCache;
  const out = new Float64Array(NUM_CLASSES * NUM_CLASSES);
  const combos = CLASS_NAMES.map((name) => ({ index: handClassOf(name), combos: classCombos(name) }));
  for (const a of combos) {
    const [x, y] = a.combos[0];
    for (const b of combos) {
      let n = 0;
      for (const [p, q] of b.combos) if (p !== x && p !== y && q !== x && q !== y) n += 1;
      out[a.index * NUM_CLASSES + b.index] = n;
    }
  }
  compatCache = out;
  return out;
}

export interface OpponentRange {
  position: ChartPosition;
  /** Per class index: how much of each class the opponent holds after its last action. */
  weights: Float64Array;
  /** The node and option it was read at. */
  line: string;
  code: string;
}

/**
 * The ranges of the players who acted before `line`'s next actor, as the
 * charts play them: at each player's last node on the line, `range × freq`
 * of the action it took. Forced folds (no node) and actions at nodes the set
 * does not hold are left out — they carry no information the charts have.
 */
export function opponentRanges(charts: ChartSet, line: string): OpponentRange[] {
  const seats = charts.game.positions;
  const { steps, next } = walkLine(line, seats);
  const last = new Map<ChartPosition, { node: ChartNode; option: number; code: string }>();
  for (let k = 0; k < steps.length; k += 1) {
    const node = charts.nodes.get(line.slice(0, k));
    if (!node || node.actor !== steps[k].position) continue;
    const option = node.options.findIndex((o) => o.code === steps[k].code);
    if (option < 0) continue;
    last.set(steps[k].position, { node, option, code: steps[k].code });
  }
  const out: OpponentRange[] = [];
  for (const [position, { node, option, code }] of last) {
    if (position === next) continue;
    const weights = new Float64Array(NUM_CLASSES);
    for (let c = 0; c < NUM_CLASSES; c += 1) weights[c] = node.range[c] * node.freq[option * NUM_CLASSES + c];
    out.push({ position, weights, line: node.line, code });
  }
  return out.sort((a, b) => seats.indexOf(a.position) - seats.indexOf(b.position));
}

/**
 * Per class of the actor, the relative likelihood of the opponents' line
 * (1 = no effect). The product over opponents of `Σ_d compat(c,d)·w(d) /
 * Σ_d combos(d)·w(d)`; classes whose likelihood the opponents' ranges make
 * zero come out zero.
 */
export function removalFactors(opponents: readonly OpponentRange[]): Float64Array {
  const compat = compatibility();
  const combos = classComboCounts();
  const out = new Float64Array(NUM_CLASSES).fill(1);
  for (const opponent of opponents) {
    let base = 0;
    for (let d = 0; d < NUM_CLASSES; d += 1) base += combos[d] * opponent.weights[d];
    if (base <= 0) continue;
    // Normalise to the deck after one known combo (1225 of 1326 combos).
    const scale = 1326 / 1225 / base;
    for (let c = 0; c < NUM_CLASSES; c += 1) {
      let left = 0;
      const row = c * NUM_CLASSES;
      for (let d = 0; d < NUM_CLASSES; d += 1) left += compat[row + d] * opponent.weights[d];
      out[c] *= left * scale;
    }
  }
  return out;
}
