/**
 * The Multiway tab's setup as plain data (`docs/MULTIWAY.md` §5 M5): what
 * the form holds, the request it becomes, the tree presets, the rough time,
 * the tab's route and when the tab shows. No React, no IPC: the tests read it.
 *
 * ```
 * Library line (set, key) ─ multiwayLineSpot ─▶ setupFromLine ─▶ MultiwaySetup (the form)
 *   ─ edits (ranges, flop, preset, accuracy) ─▶ spotOf ─▶ MultiwaySpot ─▶ multiwayRequestOf ─▶ multiwaySolveStart
 * a saved row's lock_json ─ setupFromLock ─▶ MultiwaySetup (Edit spot as new)
 * ```
 *
 * Presets (§4, §4.1): **Fast** (one flop size) is the default, at a 2.5%
 * target; **Standard** (two flop sizes) the slower choice; **Custom** the
 * user's own bets and raises per street. Every seat gets the same menu; the
 * all-in is offered up to 3 pots, as M2 measured them.
 */
import type { MultiwayBetMenu, MultiwayLockJson, MultiwayMemoryEstimate, MultiwaySolveRequest, MultiwaySpot } from "../../lib/ipc";

export type MultiwayPreset = "fast" | "standard" | "custom";
export const MULTIWAY_PRESETS: readonly MultiwayPreset[] = ["fast", "standard", "custom"];
/** M2's go/no-go (§4.1): Fast to 2.5% of the pot. */
export const DEFAULT_PRESET: MultiwayPreset = "fast";
export const DEFAULT_TARGET_PCT = 2.5;
/** The accuracy choices, % of the pot (NashConv: the three players' gains summed). */
export const TARGETS: readonly number[] = [2.5, 1];

export type MultiwayStreet = "flop" | "turn" | "river";
export const MULTIWAY_STREETS: readonly MultiwayStreet[] = ["flop", "turn", "river"];
/** A street's sizes, % of the pot; every seat the same. */
export interface StreetSizes {
  bet: number[];
  raise: number[];
}
export type MultiwaySizes = Record<MultiwayStreet, StreetSizes>;
/** At most this many sizes of a kind on a street (the tree grows fast with three players). */
export const MULTIWAY_MAX_SIZES = 3;

const ALL_IN_MAX_POT = 3;

const FAST: MultiwaySizes = {
  flop: { bet: [33], raise: [] },
  turn: { bet: [75], raise: [] },
  river: { bet: [75], raise: [] },
};
const STANDARD: MultiwaySizes = {
  flop: { bet: [33, 75], raise: [] },
  turn: { bet: [75], raise: [] },
  river: { bet: [75], raise: [] },
};

const copySizes = (sizes: MultiwaySizes): MultiwaySizes => ({
  flop: { bet: [...sizes.flop.bet], raise: [...sizes.flop.raise] },
  turn: { bet: [...sizes.turn.bet], raise: [...sizes.turn.raise] },
  river: { bet: [...sizes.river.bet], raise: [...sizes.river.raise] },
});

/** The sizes a preset plays; Custom's are the form's own. */
export function presetSizes(preset: MultiwayPreset, custom: MultiwaySizes): MultiwaySizes {
  return copySizes(preset === "fast" ? FAST : preset === "standard" ? STANDARD : custom);
}

/** One preflop act of a seat that sees the flop, for the spot's line ("UTG Raise 2.5"). */
export interface SeatAct {
  type: "check" | "call" | "bet" | "raise";
  to?: number;
}

/** The form: one three-way spot, ready to solve once it has a flop. */
export interface MultiwaySetup {
  /** The chart set and the Library line it came from; null when unknown (an imported solve). */
  source: { set: string; line: string } | null;
  /** First to act after the flop first (BB, UTG, BTN). */
  seats: string[];
  /** Each seat's preflop acts on the line, in `seats`' order. */
  acts: SeatAct[][];
  /** Who folded preflop, in the table's order. */
  folded: string[];
  /** The charts' ranges (1,326 weights each), for "From chart"; null when the spot did not come from charts. */
  chartRanges: number[][] | null;
  /** The ranges solved: the charts', or edited. */
  ranges: number[][];
  /** Pot at the flop, no one's, and the one effective stack, bb. */
  pot: number;
  stack: number;
  /** The chart set's rake: `percent` a fraction, `cap` bb. */
  rake: { percent: number; cap: number };
  /** The flop, high card first; empty until picked. */
  board: string[];
  preset: MultiwayPreset;
  /** Custom's sizes (kept when another preset is picked). */
  custom: MultiwaySizes;
  targetPct: number;
  /** As typed; empty: `autoName`. */
  name: string;
}

/** What a Library line gives the form (`multiwayLineSpot` in `lib/analysis/flopJob.ts`, plus the acts). */
export interface LineSetupInput {
  set: string;
  line: string;
  players: readonly string[];
  ranges: readonly ArrayLike<number>[];
  pot: number;
  stack: number;
  rake: { percent: number; cap: number };
  /** The line's preflop acts (`lineActs`). */
  acts: readonly { position: string; type: string; to?: number }[];
}

const round2 = (x: number) => Math.round(x * 100) / 100;

/** The form for a Library line's spot: its seats and chart ranges, pot, stack and rake; no flop yet; Fast at 2.5%. */
export function setupFromLine(input: LineSetupInput): MultiwaySetup {
  const ranges = input.ranges.map((range) => Array.from(range));
  const acts = input.players.map((position) =>
    input.acts
      .filter((act) => act.position === position && act.type !== "fold")
      .map((act): SeatAct => (act.to !== undefined ? { type: act.type as SeatAct["type"], to: act.to } : { type: act.type as SeatAct["type"] })),
  );
  const folded = input.acts.filter((act) => act.type === "fold").map((act) => act.position);
  return {
    source: { set: input.set, line: input.line },
    seats: [...input.players],
    acts,
    folded,
    chartRanges: ranges.map((range) => [...range]),
    ranges,
    pot: round2(input.pot),
    stack: round2(input.stack),
    rake: { ...input.rake },
    board: [],
    preset: DEFAULT_PRESET,
    custom: copySizes(STANDARD),
    targetPct: DEFAULT_TARGET_PCT,
    name: "",
  };
}

/** What the request keeps of where the spot came from (`source`: the chunk's header and the row). */
export interface MultiwaySource {
  set: string | null;
  line: string | null;
  seats: string[];
  acts?: SeatAct[][];
  folded?: string[];
  preset: MultiwayPreset;
}

const PERCENT = (fraction: number) => Math.round(fraction * 10000) / 100;

/** A saved solve's spot back in the form, as a new spot named `name` (Edit spot as new). */
export function setupFromLock(lock: MultiwayLockJson, name: string): MultiwaySetup | null {
  const spot = lock.spot;
  if (!spot || spot.ranges.length < 2 || !spot.ranges.every((range) => Array.isArray(range) && range.length === 1326)) return null;
  const source = (lock.source ?? null) as Partial<MultiwaySource> | null;
  const preset: MultiwayPreset = lock.preset === "standard" || lock.preset === "custom" ? lock.preset : "fast";
  const custom = copySizes(STANDARD);
  MULTIWAY_STREETS.forEach((street, k) => {
    const menu = spot.menus[k]?.[0];
    if (menu) custom[street] = { bet: menu.bet.map(PERCENT), raise: menu.raise.map(PERCENT) };
  });
  const ranges = spot.ranges.map((range) => [...(range as number[])]);
  return {
    source: source?.set && source.line ? { set: source.set, line: source.line } : null,
    seats: [...lock.seats],
    acts: source?.acts ?? lock.seats.map(() => []),
    folded: source?.folded ?? [],
    chartRanges: null,
    ranges,
    pot: spot.pot,
    stack: spot.stack,
    rake: spot.rake ? { ...spot.rake } : { percent: 0, cap: 0 },
    board: spot.board.slice(0, 3).map(String),
    preset,
    custom,
    targetPct: lock.targetPct,
    name,
  };
}

/** The bet menus of a spot: per street, the same menu for every seat. */
export function menusOf(sizes: MultiwaySizes, seats: number): MultiwayBetMenu[][] {
  return MULTIWAY_STREETS.map((street) => {
    const menu: MultiwayBetMenu = {
      bet: sizes[street].bet.map((x) => x / 100),
      raise: sizes[street].raise.map((x) => x / 100),
      allIn: true,
      allInMaxPot: ALL_IN_MAX_POT,
    };
    return Array.from({ length: seats }, () => ({ ...menu, bet: [...menu.bet], raise: [...menu.raise] }));
  });
}

/** Why the form cannot solve yet, first thing first. */
export type SetupProblem = { kind: "board" } | { kind: "range"; seat: number } | { kind: "pot" } | { kind: "stack" } | { kind: "sizes" } | { kind: "seats" };

export function setupProblems(setup: MultiwaySetup): SetupProblem[] {
  const out: SetupProblem[] = [];
  if (setup.seats.length !== 3 || setup.ranges.length !== 3) out.push({ kind: "seats" });
  if (setup.board.length !== 3) out.push({ kind: "board" });
  setup.ranges.forEach((range, seat) => {
    if (!range.some((w) => w > 0)) out.push({ kind: "range", seat });
  });
  if (!(setup.pot > 0)) out.push({ kind: "pot" });
  if (!(setup.stack > 0)) out.push({ kind: "stack" });
  const sizes = presetSizes(setup.preset, setup.custom);
  const bad = (xs: number[]) => xs.some((x) => !(x > 0) || !Number.isFinite(x));
  if (MULTIWAY_STREETS.some((s) => bad(sizes[s].bet) || bad(sizes[s].raise) || sizes[s].bet.length > MULTIWAY_MAX_SIZES || sizes[s].raise.length > MULTIWAY_MAX_SIZES)) {
    out.push({ kind: "sizes" });
  }
  return out;
}

/** The spot the engine solves, or null while the form cannot be solved. */
export function spotOf(setup: MultiwaySetup): MultiwaySpot | null {
  if (setupProblems(setup).length) return null;
  const sizes = presetSizes(setup.preset, setup.custom);
  return {
    board: [...setup.board],
    ranges: setup.ranges.map((range) => [...range]),
    pot: setup.pot,
    stack: setup.stack,
    menus: menusOf(sizes, setup.seats.length),
    // One raise after the first bet on a street with raise sizes, else none (M2's trees have none).
    raiseCaps: MULTIWAY_STREETS.map((street) => (sizes[street].raise.length ? 1 : 0)),
    allInThreshold: 0.1,
    minBet: 1,
    rake: setup.rake.percent > 0 ? { ...setup.rake } : null,
  };
}

const BLINDS = new Set(["SB", "BB"]);
const SUIT_SIGN: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

/** The seats in the table's preflop order (the blinds last): how a line is read. */
export function preflopOrder(seats: readonly string[]): string[] {
  return [...seats.filter((s) => !BLINDS.has(s)), ...seats.filter((s) => BLINDS.has(s))];
}

/** `UTG · BTN · BB · Q♠7♥2♦` (the flop `…` until picked). */
export function autoName(setup: Pick<MultiwaySetup, "seats" | "board">): string {
  const board = setup.board.length ? setup.board.map((c) => `${c[0]}${SUIT_SIGN[c[1]] ?? c[1]}`).join("") : "…";
  return `${preflopOrder(setup.seats).join(" · ")} · ${board}`;
}

/** The request `multiwaySolveStart` takes, or null while the form cannot be solved. */
export function multiwayRequestOf(setup: MultiwaySetup, folderId: string | null = null): MultiwaySolveRequest | null {
  const spot = spotOf(setup);
  if (!spot) return null;
  const source: MultiwaySource = {
    set: setup.source?.set ?? null,
    line: setup.source?.line ?? null,
    seats: [...setup.seats],
    acts: setup.acts,
    folded: setup.folded,
    preset: setup.preset,
  };
  return {
    spot,
    seats: [...setup.seats],
    name: setup.name.trim() || autoName(setup),
    folderId,
    preset: setup.preset,
    targetPct: setup.targetPct,
    storage: "auto",
    source,
  };
}

/**
 * A rough time on this computer from the estimate's tree, by M2's figures
 * (§4: about 6.5 ns an entry an iteration over 9 threads, ~80 iterations to
 * 2.5%, ~130 to 1%), as a range: seconds, low and high. Null without an estimate.
 */
export function timeEstimate(estimate: Pick<MultiwayMemoryEstimate, "entries" | "threads">, targetPct: number): { low: number; high: number } | null {
  if (!(estimate.entries > 0)) return null;
  const perIteration = 0.3 + (estimate.entries * 6.5e-9 * 9) / Math.max(1, estimate.threads);
  const iterations = targetPct >= 2.5 ? 80 : targetPct >= 1.5 ? 100 : 130;
  const seconds = perIteration * iterations;
  return { low: seconds * 0.75, high: seconds * 1.4 };
}

// ---------------------------------------------------------------- the route

/** The Multiway tab with no solve open: its setup (`#/solver/multiway`). */
export const MULTIWAY_PARAM = "multiway";

/** The Multiway tab on one saved (or running) solve; `view` (`multiwayViewParam`) where its result view stands. */
export function multiwayParam(id: string, view = ""): string {
  return `${MULTIWAY_PARAM}=${encodeURIComponent(id)}${view ? `&${view}` : ""}`;
}

/** Where a solved spot's view stands (§5 M6): the steps from the flop, the tab, the hand filter. */
export interface MultiwayView {
  /** Joined by `-` (`walk.ts`), "" at the flop's first decision. */
  at: string;
  tab: "strategy" | "ranges";
  include: string[];
  exclude: string[];
  /** (§5 M7) Turns re-solved live with these sizes (`turnSizesText`, `turn.ts`); "" for the solve's own turns. */
  live: string;
}

const FILTER_ID_RE = /^(?:made|draw|eq|band|suit):[A-Za-z0-9]{1,24}$/;

/** The view a Multiway param keeps (defaults where it says nothing, or something malformed). */
export function multiwayViewOf(param: string | null): MultiwayView {
  const query = new URLSearchParams(param ?? "");
  const ids = (key: string) =>
    (query.get(key) ?? "")
      .split(",")
      .filter((id) => FILTER_ID_RE.test(id))
      .slice(0, 24);
  const at = query.get("at") ?? "";
  return {
    at: /^[A-Za-z0-9.-]{0,600}$/.test(at) ? at : "",
    tab: query.get("view") === "ranges" ? "ranges" : "strategy",
    include: ids("in"),
    exclude: ids("out"),
    live: /^[0-9.r_-]{1,80}$/.test(query.get("live") ?? "") ? (query.get("live") ?? "") : "",
  };
}

/** The view as the param's tail (after the id): only what is not the default. */
export function multiwayViewParam(view: MultiwayView): string {
  const query = new URLSearchParams();
  if (view.at) query.set("at", view.at);
  if (view.tab !== "strategy") query.set("view", view.tab);
  if (view.include.length) query.set("in", view.include.join(","));
  if (view.exclude.length) query.set("out", view.exclude.join(","));
  if (view.live) query.set("live", view.live);
  return query.toString();
}

/** The param is the Multiway tab's. */
export function isMultiwayParam(param: string | null): boolean {
  return param === MULTIWAY_PARAM || Boolean(param?.startsWith(`${MULTIWAY_PARAM}=`));
}

/** The solve a Multiway param opens, or null (the setup). */
export function multiwayIdOf(param: string | null): string | null {
  if (!param?.startsWith(`${MULTIWAY_PARAM}=`)) return null;
  return new URLSearchParams(param).get(MULTIWAY_PARAM) || null;
}

/**
 * Whether the Multiway tab is in the Solver's switch (§6 decision 1): while
 * it is the tab shown, the Library's line ends three-way, a multiway solve
 * runs, or saved multiway solves exist.
 */
export function multiwayTabShown(at: { open: boolean; threeWayLine: boolean; running: boolean; saved: number | null }): boolean {
  return at.open || at.threeWayLine || at.running || (at.saved ?? 0) > 0;
}
