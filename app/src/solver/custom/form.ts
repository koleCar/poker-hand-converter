/**
 * The Custom solver's form (`docs/CUSTOM-SOLVER.md`), pure: what the user is
 * setting up, its defaults (the library's own tree), and the spot and lock
 * set it becomes. No React, no store: `tests/test/appCustomSolver.test.ts`.
 *
 * ```
 * CustomForm (text fields as typed, sizes in % of the pot)
 *   ─ formSpot ─▶ CustomSpot (bb, fractions of the pot) ─ customSpotProblems ─▶ what to fix
 *   ─ customLockSet ─▶ LockSet v3: the custom solve itself (no nodes, no base)
 * ```
 */
import { CUSTOM_SET, CUSTOM_SPOT_VERSION, customFlopKey, customLine, FLOP_PROFILE, type CustomSpot, type CustomStreet } from "../door";
import type { LockSet } from "../nodelock/contract";

type Pair<T> = [T, T];

export type Street = "flop" | "turn" | "river";
export const STREETS: readonly Street[] = ["flop", "turn", "river"];

/** One player's sizes on a street, as the form shows them: % of the pot. */
export interface MenuForm {
  bet: number[];
  raise: number[];
  allIn: boolean;
}

export interface StreetForm {
  menus: Pair<MenuForm>;
  raiseCap: number;
}

export interface CustomForm {
  /** Empty: named after the spot (`autoName`). */
  name: string;
  /** Up to three cards (`Qs`), in the order picked. */
  board: string[];
  /** Out of position first. */
  players: Pair<string>;
  /** As typed. */
  pot: string;
  stack: string;
  /** Rake in % of the pot, and its cap in bb; `0` and `0`: none. */
  rakePct: string;
  rakeCap: string;
  /** 1,326 weights each, out of position first, in the board's suits. */
  ranges: Pair<number[]>;
  streets: Record<Street, StreetForm>;
  /** % of the pot the solve runs to (1 standard, 2.5 quick). */
  targetPct: number;
}

/** A library menu (fractions) as the form's (whole %, or one decimal). */
function menuForm(menu: { bet: readonly number[]; raise: readonly number[]; allIn: boolean }): MenuForm {
  const pct = (x: number) => Math.round(x * 1000) / 10;
  return { bet: menu.bet.map(pct), raise: menu.raise.map(pct), allIn: menu.allIn };
}

/** The library's tree (`FLOP_PROFILE`): what a custom spot starts from, so it costs what a nodelock costs. */
export function librarySizes(): Record<Street, StreetForm> {
  const p = FLOP_PROFILE;
  const both = (menu: MenuForm): Pair<MenuForm> => [structuredClone(menu), structuredClone(menu)];
  return {
    flop: { menus: both(menuForm(p.flopMenu)), raiseCap: p.flopRaiseCap },
    turn: { menus: both(menuForm(p.turnMenu)), raiseCap: p.turnRaiseCap },
    river: { menus: both(menuForm(p.riverMenu)), raiseCap: p.riverRaiseCap },
  };
}

export const NUM_COMBOS = 1326;

/** A new spot: BB against BTN in a single raised pot at 100 bb, no ranges yet, the library's sizes. */
export function emptyForm(): CustomForm {
  return {
    name: "",
    board: [],
    players: ["BB", "BTN"],
    pot: "5.5",
    stack: "97.5",
    rakePct: "0",
    rakeCap: "0",
    ranges: [new Array<number>(NUM_COMBOS).fill(0), new Array<number>(NUM_COMBOS).fill(0)],
    streets: librarySizes(),
    targetPct: 1,
  };
}

/** A number as typed (`5,5` too); NaN when it is not one. */
export function readNumber(text: string): number {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() === "" ? Number.NaN : value;
}

/** The library's all-in cap on a menu with sizes (`allInMaxPot`): kept for the spot's flop and turn as the library's are. */
function allInCap(street: Street): number | undefined {
  return street === "river" ? undefined : FLOP_PROFILE.flopMenu.allInMaxPot;
}

/** The form as a spot (whether or not it can be solved: `customSpotProblems` says). */
export function formSpot(form: CustomForm): CustomSpot {
  const street = (s: Street): CustomStreet => {
    const cap = allInCap(s);
    const menu = (m: MenuForm): CustomStreet["menus"][number] => ({
      bet: [...new Set(m.bet)].sort((a, b) => a - b).map((x) => x / 100),
      raise: [...new Set(m.raise)].sort((a, b) => a - b).map((x) => x / 100),
      allIn: m.allIn,
      ...(m.allIn && cap !== undefined ? { allInMaxPot: cap } : {}),
    });
    const [oop, ip] = form.streets[s].menus;
    return { menus: [menu(oop), menu(ip)], raiseCap: form.streets[s].raiseCap };
  };
  return {
    version: CUSTOM_SPOT_VERSION,
    board: form.board.join(""),
    players: [form.players[0].trim() || "OOP", form.players[1].trim() || "IP"],
    ranges: [form.ranges[0].slice(), form.ranges[1].slice()],
    pot: readNumber(form.pot),
    stack: readNumber(form.stack),
    rake: { percent: readNumber(form.rakePct) / 100, cap: readNumber(form.rakeCap) },
    flop: street("flop"),
    turn: street("turn"),
    river: street("river"),
    allInThreshold: FLOP_PROFILE.allInThreshold,
  };
}

/** A stored spot back in the form (Edit spot as new). */
export function spotForm(spot: CustomSpot, name: string, targetPct: number): CustomForm {
  const street = (s: CustomStreet): StreetForm => ({ menus: [menuForm(s.menus[0]), menuForm(s.menus[1])], raiseCap: s.raiseCap });
  const text = (x: number) => String(Math.round(x * 100) / 100);
  return {
    name,
    board: spot.board.match(/../g) ?? [],
    players: [spot.players[0], spot.players[1]],
    pot: text(spot.pot),
    stack: text(spot.stack),
    rakePct: text(spot.rake.percent * 100),
    rakeCap: text(spot.rake.cap),
    ranges: [spot.ranges[0].slice(), spot.ranges[1].slice()],
    streets: { flop: street(spot.flop), turn: street(spot.turn), river: street(spot.river) },
    targetPct,
  };
}

/** The lock set of a custom spot's solve: its spot address (`custom/c-<hash>/<flop>`), no nodes, no base (`isCustomSolve`). */
export function customLockSet(spot: CustomSpot, targetPct: number): LockSet {
  return {
    version: 3,
    spot: { set: CUSTOM_SET, line: customLine(spot), flop: customFlopKey(spot) },
    nodes: [],
    earlier: "none",
    targetPct,
    custom: spot,
  };
}

/** A size as the form writes it, in % of the pot: `33%`, `150%`, `12.5%`. */
export function sizeText(pct: number): string {
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

/** A size typed in the add box (`75`, `75%`, `0.75` is read as 75 %); null when it is not one the tree can take. */
export function readSize(text: string): number | null {
  const raw = readNumber(text.replace("%", ""));
  if (!Number.isFinite(raw) || raw <= 0) return null;
  // A fraction of the pot typed as such (`0.75`) is a percentage under 1 % nobody means.
  const pct = raw < 1 && text.includes(".") ? raw * 100 : raw;
  const rounded = Math.round(pct * 10) / 10;
  return rounded > 0 && rounded <= 2000 ? rounded : null;
}

/** How many decision nodes the tree has on one street at most, from the menus: a rough "is this tree large" (one street's betting, both players). */
export function streetWidth(street: StreetForm): number {
  const options = (m: MenuForm) => m.bet.length + (m.allIn ? 1 : 0);
  const raises = (m: MenuForm) => m.raise.length + (m.allIn ? 1 : 0);
  const [oop, ip] = street.menus;
  // Check-bet lines and the raises after each bet, up to the cap.
  const after = (bets: number, raiser: MenuForm, other: MenuForm) => bets * (1 + Math.max(raises(raiser), raises(other)) * street.raiseCap);
  return 1 + after(options(oop), ip, oop) + after(options(ip), oop, ip);
}

/**
 * The tree's size against the library's (1 = as big as a library flop, which
 * a nodelock solves in a few minutes): the product of each street's width
 * over the library's. Above `LARGE_TREE` the form says it will be slow.
 */
export function treeScale(streets: Record<Street, StreetForm>): number {
  const library = librarySizes();
  return STREETS.reduce((scale, s) => scale * (streetWidth(streets[s]) / streetWidth(library[s])), 1);
}

export const LARGE_TREE = 4;
