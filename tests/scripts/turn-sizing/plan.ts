/**
 * Turn bet-size test (phase D, owner 2026-12-14): which turn sizes the flop
 * library and the live turn should offer, per situation - the flop rule's
 * method (phase C, `tests/scripts/sizing`) applied to turn decisions.
 *
 * A turn spot is a library chunk's turn deal (flop-v2, classic 6-max 100bb):
 * the ranges the flop solve leaves after one flop line, one turn card, solved
 * through a coarse river (75% + all-in, the live turn's). Each spot has two
 * bet nodes, tested together: the out-of-position player first to act, and
 * the in-position player after a check. All-in (up to three pots) and the
 * turn raise (75%, one) stay in every menu; only the bet sizes vary.
 *
 * Chain per spot (both nodes at once):
 *   1. full   - the whole grid for both players, to 0.5% of the turn pot;
 *   2. ref    - each node's top three used sizes (no two grid neighbours,
 *               phase C: neighbours split one part of the range), to T;
 *   3. single - each node's two most used ref sizes alone (the other node
 *               keeps its ref), to T; loss = the node player's EV at ref
 *               minus at the single, % of the turn pot;
 *   4. pair   - the top two, when no single is within EPS;
 *   5. confirm - ref and the final pick, to 0.1% (plateau stop).
 * A node betting under 1% in `full` is "check only". Pick: the fewest sizes
 * within EPS (a single, else the pair, else the ref).
 */

export const SET = "nlhe-cash-6max-100bb";
export const LINES = ["sb-bb", "btn-bb", "btn-bb-3bet"] as const;
/** Whether the line's preflop raiser is out of position on the flop. */
export const PFR_OOP: Record<(typeof LINES)[number], boolean> = { "sb-bb": true, "btn-bb": false, "btn-bb-3bet": true };
/** Flops of phase C and three turns each: a blank, an overcard, a draw (flush or straight) completing. */
export const TURNS: Record<string, { card: string; kind: string }[]> = {
  Ks8h4d: [
    { card: "2c", kind: "blank" },
    { card: "Ac", kind: "overcard" },
    { card: "6c", kind: "draw" },
  ],
  Ts7s4h: [
    { card: "2d", kind: "blank" },
    { card: "Ad", kind: "overcard" },
    { card: "2s", kind: "flush" },
  ],
  "7s5h3d": [
    { card: "Kc", kind: "blank" },
    { card: "7c", kind: "pair" },
    { card: "4c", kind: "straight" },
  ],
};
/** Flop lines into the turn: check-check, and the preflop raiser's most used bet called. */
export const ACTIONS = ["xx", "bc"] as const;
export type FlopAction = (typeof ACTIONS)[number];

export const GRID = [0.25, 0.33, 0.5, 0.66, 0.75, 1, 1.25, 1.5] as const;
/** The grid with the bigger overbets part two adds in deep pots (`rule-plan.ts`). */
export const ALL_SIZES: readonly number[] = [...GRID, 2, 2.5];
export const EPS = 0.1;
export const T = 0.25;
export const FULL_TARGET = 0.5;
export const CONFIRM_TARGET = 0.1;
export const CHECK_ONLY = 0.01;
export const PLATEAU_ITERATIONS = 150;

export interface Spec {
  id: string;
  line: (typeof LINES)[number];
  flop: string;
  turn: string;
  action: FlopAction;
  step: string;
  oopBet: number[];
  ipBet: number[];
  target: number;
  maxIterations: number;
}

export interface NodeRow {
  actions: { kind: string; size: number; freq: number }[];
}

export interface Row {
  spec: Spec;
  finishedAt: string;
  iterations: number;
  exploitabilityPct: number;
  stoppedBy: string;
  seconds: number;
  memoryGb: number;
  pot: number;
  stack: number;
  /** EV in chips, [out of position, in position]. */
  value: [number, number];
  oop: NodeRow;
  /** The in-position node after the check; null if there is none. */
  ip: NodeRow | null;
}

export interface Chain {
  line: (typeof LINES)[number];
  flop: string;
  turn: string;
  kind: string;
  action: FlopAction;
}

export function chains(): Chain[] {
  const out: Chain[] = [];
  for (const line of LINES)
    for (const [flop, turns] of Object.entries(TURNS))
      for (const { card, kind } of turns) for (const action of ACTIONS) out.push({ line, flop, turn: card, kind, action });
  return out;
}

export const chainId = (c: Chain) => `${c.line}/${c.flop}/${c.turn}/${c.action}`;

function spec(c: Chain, step: string, oopBet: number[], ipBet: number[], target: number): Spec {
  const maxIterations = target <= CONFIRM_TARGET ? 1500 : target <= T ? 800 : 600;
  return { id: `${chainId(c)}/${step}`, line: c.line, flop: c.flop, turn: c.turn, action: c.action, step, oopBet, ipBet, target, maxIterations };
}

const betFreq = (n: NodeRow | null) => (n ? n.actions.filter((a) => a.kind === "bet" || a.kind === "allin").reduce((s, a) => s + a.freq, 0) : 0);

/** Grid sizes the node uses, most used first (all-in is not a grid size: it stays in every menu). */
export function used(n: NodeRow | null): number[] {
  if (!n) return [];
  return n.actions
    .filter((a) => a.kind === "bet" && a.freq >= CHECK_ONLY)
    .sort((a, b) => b.freq - a.freq)
    .map((a) => nearestGrid(a.size));
}

/** A bet's size as the grid size it came from (the min bet can round a small size up). */
export function nearestGrid(size: number): number {
  return ALL_SIZES.reduce((best, g) => (Math.abs(g - size) < Math.abs(best - size) ? g : best), ALL_SIZES[0]);
}

/** Top three used sizes, no two grid neighbours. */
export function top3(n: NodeRow | null): number[] {
  const out: number[] = [];
  for (const s of used(n)) {
    if (out.includes(s)) continue;
    const i = ALL_SIZES.indexOf(s);
    if (out.some((o) => Math.abs(ALL_SIZES.indexOf(o) - i) === 1)) continue;
    out.push(s);
    if (out.length === 3) break;
  }
  return out;
}

export type Pick = { sizes: number[]; why: string } | null;

export interface ChainState {
  next: Spec | null;
  oop: Pick;
  ip: Pick;
  done: boolean;
}

const loss = (ref: Row, x: Row, p: 0 | 1) => ((ref.value[p] - x.value[p]) / ref.pot) * 100;

/** Where a chain stands: its next solve, or its picks. */
export function chainState(c: Chain, done: Map<string, Row>): ChainState {
  const get = (step: string) => done.get(`${chainId(c)}/${step}`);
  const full = get("full");
  if (!full) return { next: spec(c, "full", [...GRID], [...GRID], FULL_TARGET), oop: null, ip: null, done: false };
  const checkOnly = [betFreq(full.oop) < CHECK_ONLY, !full.ip || betFreq(full.ip) < CHECK_ONLY];
  const refSets = [checkOnly[0] ? [] : top3(full.oop), checkOnly[1] ? [] : top3(full.ip)];
  const ref = get("ref");
  if (!ref) return { next: spec(c, "ref", refSets[0], refSets[1], T), oop: null, ip: null, done: false };
  const picks: Pick[] = [null, null];
  for (const p of [0, 1] as const) {
    const set = refSets[p];
    const tag = p === 0 ? "oop" : "ip";
    if (checkOnly[p]) {
      picks[p] = { sizes: [], why: "check only" };
      continue;
    }
    if (set.length <= 1) {
      picks[p] = { sizes: set, why: "one size used" };
      continue;
    }
    const singles = set.slice(0, 2);
    const menus = (mine: number[]): [number[], number[]] => (p === 0 ? [mine, refSets[1]] : [refSets[0], mine]);
    for (const s of singles) {
      if (!get(`s-${tag}-${s}`)) {
        const [o, i] = menus([s]);
        return { next: spec(c, `s-${tag}-${s}`, o, i, T), oop: null, ip: null, done: false };
      }
    }
    const scored = singles.map((s) => ({ s, l: loss(ref, get(`s-${tag}-${s}`)!, p) })).sort((a, b) => a.l - b.l);
    if (scored[0].l <= EPS) {
      picks[p] = { sizes: [scored[0].s], why: `single, loss ${scored[0].l.toFixed(3)}%` };
      continue;
    }
    if (set.length === 2) {
      picks[p] = { sizes: set, why: `ref pair (best single ${scored[0].l.toFixed(3)}%)` };
      continue;
    }
    const pair = get(`p-${tag}`);
    if (!pair) {
      const [o, i] = menus(singles);
      return { next: spec(c, `p-${tag}`, o, i, T), oop: null, ip: null, done: false };
    }
    const lp = loss(ref, pair, p);
    picks[p] = lp <= EPS ? { sizes: singles, why: `pair, loss ${lp.toFixed(3)}%` } : { sizes: set, why: `ref three (pair ${lp.toFixed(3)}%)` };
  }
  const final: [number[], number[]] = [picks[0]!.sizes, picks[1]!.sizes];
  const same = final[0].join() === refSets[0].join() && final[1].join() === refSets[1].join();
  if (!get("c-ref")) return { next: spec(c, "c-ref", refSets[0], refSets[1], CONFIRM_TARGET), oop: picks[0], ip: picks[1], done: false };
  if (!same && !get("c-final")) return { next: spec(c, "c-final", final[0], final[1], CONFIRM_TARGET), oop: picks[0], ip: picks[1], done: false };
  return { next: null, oop: picks[0], ip: picks[1], done: true };
}

/** Confirmed losses of the final pick against ref at 0.1%, % of the turn pot, [oop, ip]; zeros when the pick is the ref. */
export function confirmedLoss(c: Chain, done: Map<string, Row>): [number, number] | null {
  const r = done.get(`${chainId(c)}/c-ref`);
  if (!r) return null;
  const f = done.get(`${chainId(c)}/c-final`);
  if (!f) return [0, 0];
  return [loss(r, f, 0), loss(r, f, 1)];
}
