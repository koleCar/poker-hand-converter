/**
 * Phase D, part two (owner 2026-12-16: "Nastavi s turnom"): one turn size
 * rule per situation, tested as a rule.
 *
 * Part one (`plan.ts`) asked every node for its own best menu. This asks
 * whether a few static sizes per situation lose nothing against the grid, the
 * way phase C settled the flop's (`FLOP_SIZES`), on more boards (paired,
 * monotone, ace high) and more situations (a called check-raise or stab, the
 * in-position 3-bettor, 4-bet and limped pots).
 *
 * A player's situation on the turn (`TurnSizeClass`): the pot, the side, and
 * what they did last on the flop - made its last bet or raise (`bettor`),
 * called it (`caller`), or it checked through (`checked`).
 *
 * Per chain (a turn spot), to 0.05% of the turn pot:
 *   1. full            - the whole grid for both (0.5%, part one's): each
 *                        node's top three sizes, the other player's menu below;
 *   2. g-oop, g-ip     - that player on the whole grid: the mark to beat;
 *   3. r-<p>-<sizes>   - that player on a candidate. Only one player's menu
 *                        changes, so the loss is that menu's alone.
 * `rule-pick.ts` then takes the rule, and per chain:
 *   4. j-grid, j-rule, j-old - both on the grid, the rule, the old 75%.
 */

import { ALL_SIZES, GRID, LINES, TURNS, top3, used, CHECK_ONLY, type NodeRow } from "./plan";

export const CLASSIC = "nlhe-cash-6max-100bb";
export const ANTE = "nlhe-cash-6max-100bb-ante";

export type Pot = "srp" | "3bp" | "4bp" | "limped";
export type Role = "bettor" | "caller" | "checked";
export type TurnClass = `${Pot}-${"oop" | "ip"}-${Role}`;

/** How the flop went: checked through; the out of position player's bet called; the in position player's bet after a check, called; that bet raised, called. */
export type FlopLine = "xx" | "bc" | "xbc" | "xbrc";

export interface RuleChain {
  set: string;
  line: string;
  pot: Pot;
  /** The preflop raiser's side, null when limped (reported, not part of the class). */
  pfr: "oop" | "ip" | null;
  flop: string;
  turn: string;
  action: FlopLine;
}

export const chainId = (c: RuleChain) => `${c.set === ANTE ? "ante/" : ""}${c.line}/${c.flop}/${c.turn}/${c.action}`;

/** Who made the flop's last bet. */
export const bettorOf = (a: FlopLine): "oop" | "ip" | null => (a === "xx" ? null : a === "bc" || a === "xbrc" ? "oop" : "ip");

export function classOf(c: RuleChain, p: 0 | 1): TurnClass {
  const side = p === 0 ? "oop" : "ip";
  const bettor = bettorOf(c.action);
  return `${c.pot}-${side}-${bettor === null ? "checked" : bettor === side ? "bettor" : "caller"}`;
}

const PFR = { "sb-bb": "oop", "btn-bb": "ip", "btn-bb-3bet": "oop" } as const;
const POT = { "sb-bb": "srp", "btn-bb": "srp", "btn-bb-3bet": "3bp" } as const;

export function ruleChains(): RuleChain[] {
  const out: RuleChain[] = [];
  const add = (set: string, line: string, pot: Pot, pfr: RuleChain["pfr"], flop: string, turns: string[], actions: FlopLine[]) => {
    for (const turn of turns) for (const action of actions) out.push({ set, line, pot, pfr, flop, turn, action });
  };
  // Part one's spots: the preflop raiser's bet called, and checked through.
  for (const line of LINES)
    for (const [flop, turns] of Object.entries(TURNS))
      add(CLASSIC, line, POT[line], PFR[line], flop, turns.map((t) => t.card), ["xx", PFR[line] === "oop" ? "bc" : "xbc"]);
  // Other textures: ace high, paired, monotone.
  const EXTRA: Record<string, string[]> = { AsQh3d: ["7c", "Kc"], KhKs9d: ["4c", "Qc"], QsTs6s: ["2d", "Ah"] };
  for (const line of ["sb-bb", "btn-bb"] as const)
    for (const [flop, turns] of Object.entries(EXTRA)) add(CLASSIC, line, "srp", PFR[line], flop, turns, ["xx", PFR[line] === "oop" ? "bc" : "xbc"]);
  // The caller took the lead on the flop: a stab or a check-raise, called.
  for (const [flop, turns] of Object.entries(TURNS)) {
    const two = turns.slice(0, 2).map((t) => t.card);
    add(CLASSIC, "sb-bb", "srp", "oop", flop, two, ["xbc"]);
    add(CLASSIC, "btn-bb", "srp", "ip", flop, two, ["xbrc"]);
    add(CLASSIC, "btn-bb-3bet", "3bp", "oop", flop, two, ["xbc"]);
  }
  // The 3-bettor in position.
  add(CLASSIC, "co-btn-3bet", "3bp", "ip", "Ks8h4d", ["2c", "Ac", "6c"], ["xx", "xbc"]);
  for (const [flop, turns] of Object.entries({ "7s5h3d": ["Kc", "7c"], AsQh3d: ["7c", "Kc"], Js7h4d: ["2c", "8c"] })) add(ANTE, "sb-bb-3bet", "3bp", "ip", flop, turns, ["xx", "xbc"]);
  // 4-bet pots, the 4-bettor on either side.
  add(CLASSIC, "x-ffffrrrc", "4bp", "oop", "Ks8h4d", ["2c", "Ac"], ["xx", "bc"]);
  add(CLASSIC, "x-ffrfrrfc", "4bp", "ip", "Ks8h4d", ["2c", "Ac"], ["xx", "xbc"]);
  // Limped pots.
  for (const [flop, turns] of Object.entries(TURNS)) add(CLASSIC, "sb-limp", "limped", null, flop, turns.slice(0, 2).map((t) => t.card), ["xx", "bc", "xbc"]);
  return out;
}

/**
 * The candidates per situation, from part one's frequencies and single-size
 * losses: the sizes that won most nodes, their neighbours for a simpler rule,
 * a pair where no single held, and today's 75% for comparison. The situations
 * part one did not test get a spread. Where no candidate of the first run held
 * (2026-12-16), the sizes that run's grid used most were added.
 */
/**
 * GTO Wizard's turn in the same game (2026-12-16, `gtow-turn.json`) overbets
 * past part one's 150% in single-raised pots: 185% by the in position bettor,
 * 217-253% by the out of position player after the flop checked through. The
 * deep pots' grid goes on to 250%; 3-bet and 4-bet pots are all-in by then.
 */
export const gridOf = (c: RuleChain): number[] => (c.pot === "srp" || c.pot === "limped" ? [...ALL_SIZES] : [...GRID]);

const OPEN: number[][] = [[0.33], [0.5], [0.75], [1], [1.5], [0.33, 1]];
export const CANDIDATES: Record<TurnClass, number[][]> = {
  "srp-oop-bettor": [[0.75], [1], [1.5], [2], [0.25, 1.5], [0.33, 1], [0.33, 1.25]],
  "srp-oop-caller": [[0.75], [0.25], [0.33]],
  "srp-oop-checked": [[0.75], [1], [1.5], [2], [2.5], [0.25, 1.5], [0.5, 1.5], [0.5, 2]],
  "srp-ip-bettor": [[0.75], [1], [1.5], [2], [0.5, 1.5], [0.75, 1.5], [0.75, 2], [0.5, 1], [0.5, 1.25], [0.66, 1.25]],
  "srp-ip-caller": [[0.25], [0.5], [0.75], [1], [1.25]],
  "srp-ip-checked": [[0.5], [0.66], [0.75], [1], [0.33, 0.75], [0.33, 1]],
  "3bp-oop-bettor": [[0.33], [0.5], [0.75], [0.33, 0.75], [0.25, 0.5]],
  "3bp-oop-caller": [[0.25], [0.5], [0.75]],
  "3bp-oop-checked": [[0.33], [0.5], [0.75], [1], [0.25, 0.75], [0.33, 0.75]],
  "3bp-ip-bettor": [...OPEN, [0.66], [0.33, 0.66], [0.33, 0.75], [0.5, 0.75]],
  "3bp-ip-caller": [[0.25], [0.33], [0.5], [0.75]],
  "3bp-ip-checked": [[0.25], [0.33], [0.5], [0.75], [0.25, 0.66]],
  "4bp-oop-bettor": [[0.2], [0.33], [0.5], [0.75], [0.25, 0.5]],
  "4bp-oop-caller": [[0.2], [0.33], [0.5], [0.75]],
  "4bp-oop-checked": [[0.2], [0.33], [0.5], [0.75]],
  "4bp-ip-bettor": [[0.2], [0.25], [0.33], [0.5], [0.75]],
  "4bp-ip-caller": [[0.2], [0.33], [0.5], [0.75]],
  "4bp-ip-checked": [[0.2], [0.33], [0.5], [0.75]],
  "limped-oop-bettor": [...OPEN, [0.5, 1.5], [0.5, 2]],
  "limped-oop-caller": [[0.25], [0.75]],
  "limped-oop-checked": OPEN,
  "limped-ip-bettor": [...OPEN, [2], [0.75, 2]],
  "limped-ip-caller": [[0.25], [0.33], [0.5], [0.75], [1], [0.25, 0.75]],
  "limped-ip-checked": OPEN,
};

export const TARGET = 0.05;
export const FULL_TARGET = 0.5;

export interface RuleSpec {
  id: string;
  chain: RuleChain;
  step: string;
  oopBet: number[];
  ipBet: number[];
  target: number;
  maxIterations: number;
}

export interface RuleRow {
  spec: RuleSpec;
  finishedAt: string;
  iterations: number;
  exploitabilityPct: number;
  stoppedBy: string;
  seconds: number;
  pot: number;
  stack: number;
  /** EV in chips, [out of position, in position]. */
  value: [number, number];
  oop: NodeRow;
  ip: NodeRow | null;
}

export type Rule = Record<string, number[]>;

const menuTag = (sizes: number[]) => (sizes.length ? sizes.map((s) => Math.round(s * 100)).join("+") : "check");
export const stepOf = (p: 0 | 1, sizes: number[]) => `r-${p === 0 ? "oop" : "ip"}-${menuTag(sizes)}`;

/** A node's top three grid sizes; nothing when it bets under 1%. */
export function topOf(node: NodeRow | null): number[] {
  if (!node) return [];
  const bets = node.actions.filter((a) => a.kind === "bet").reduce((sum, a) => sum + a.freq, 0);
  return bets < CHECK_ONLY || used(node).length === 0 ? [] : top3(node);
}

/** A chain's solves of the candidate stage, in order; `full` first (the rest need it). */
export function candidateSpecs(c: RuleChain, full: RuleRow | undefined): RuleSpec[] {
  const id = chainId(c);
  const spec = (step: string, oopBet: number[], ipBet: number[], target = TARGET): RuleSpec => ({
    id: `${id}/${step}`,
    chain: c,
    step,
    oopBet,
    ipBet,
    target,
    maxIterations: target === TARGET ? 1200 : 600,
  });
  const grid = gridOf(c);
  const out = [spec("full", grid, grid, FULL_TARGET)];
  if (!full) return out;
  const top = [topOf(full.oop), topOf(full.ip)] as const;
  out.push(spec("g-oop", grid, top[1]), spec("g-ip", top[0], grid));
  for (const sizes of CANDIDATES[classOf(c, 0)]) out.push(spec(stepOf(0, sizes), sizes, top[1]));
  for (const sizes of CANDIDATES[classOf(c, 1)]) out.push(spec(stepOf(1, sizes), top[0], sizes));
  return out;
}

/** The last stage: both players on the grid, on the rule, on the old 75%. */
export function jointSpecs(c: RuleChain, rule: Rule): RuleSpec[] {
  const id = chainId(c);
  const at = (step: string, oopBet: number[], ipBet: number[]): RuleSpec => ({ id: `${id}/${step}`, chain: c, step, oopBet, ipBet, target: TARGET, maxIterations: 1200 });
  const sizes = [rule[classOf(c, 0)] ?? [0.75], rule[classOf(c, 1)] ?? [0.75]];
  const tag = `${menuTag(sizes[0])}_${menuTag(sizes[1])}`;
  return [at("j-grid", gridOf(c), gridOf(c)), at(`j-rule-${tag}`, sizes[0], sizes[1]), at("j-old", [0.75], [0.75])];
}

/** What the player of a node loses by a menu, % of the turn pot: the grid's EV minus the menu's. */
export const lossOf = (grid: RuleRow, x: RuleRow, p: 0 | 1) => ((grid.value[p] - x.value[p]) / grid.pot) * 100;
