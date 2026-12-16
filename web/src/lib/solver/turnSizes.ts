/**
 * The turn's bet sizes by situation: the pot, the side, and what the player
 * did last on the flop. Every turn we solve reads them - a played hand's
 * (`lib/analysis/turn.ts`), the Trainer's and the Solver's live turn
 * (`liveTurn.ts`).
 *
 * The same idea as the flop library's sizes (`FLOP_SIZES`): the size a
 * situation wants, two where one does not hold. From the turn's bet-size test
 * (2026-12-16, `tests/scripts/turn-sizing`): 140 turn spots, each player on a
 * grid of eight to ten sizes against a few candidates. A player on these sizes
 * gives up 0.04% of the pot on average (over 0.25% at 6 of 280 decisions); on
 * 75% everywhere 0.26% (at 97). A caller's lead is so rare out of position
 * that its size hardly matters; 4-bet and limped pots rest on few boards.
 */

import type { BetMenu } from "./betting";

export type TurnPot = "srp" | "3bp" | "4bp" | "limped";
/** What a player did last on the flop: made its last bet or raise, called it, or it checked through. */
export type FlopRole = "bettor" | "caller" | "checked";
/** A turn player's class for the sizes. */
export type TurnSizeClass = `${TurnPot}-${"oop" | "ip"}-${FlopRole}`;
/** Bets as fractions of the pot, per class. */
export type TurnSizes = Readonly<Record<TurnSizeClass, readonly number[]>>;

/** What sets both players' turn sizes. */
export interface TurnSituation {
  pot: TurnPot;
  /** Who made the flop's last bet or raise: 0 out of position, 1 in position, null when it checked through. */
  bettor: 0 | 1 | null;
}

/** The turn's menu without a situation, and the base the sizes go into: 75%, one raise of 75%, all-in up to three pots. */
export const TURN_BASE_MENU: Readonly<BetMenu> = { bet: [0.75], raise: [0.75], allIn: true, allInMaxPot: 3 };

export const TURN_SIZES: TurnSizes = {
  "srp-oop-bettor": [0.33, 1],
  "srp-oop-caller": [0.75],
  "srp-oop-checked": [0.5, 1.5],
  "srp-ip-bettor": [0.66, 1.25],
  "srp-ip-caller": [1],
  "srp-ip-checked": [0.33, 1],
  "3bp-oop-bettor": [0.25, 0.5],
  "3bp-oop-caller": [0.75],
  "3bp-oop-checked": [0.33, 0.75],
  "3bp-ip-bettor": [0.33, 0.75],
  "3bp-ip-caller": [0.25],
  "3bp-ip-checked": [0.25, 0.66],
  "4bp-oop-bettor": [0.25, 0.5],
  "4bp-oop-caller": [0.75],
  "4bp-oop-checked": [0.75],
  "4bp-ip-bettor": [0.2],
  "4bp-ip-caller": [0.2],
  "4bp-ip-checked": [0.33],
  "limped-oop-bettor": [0.5, 2],
  "limped-oop-caller": [0.25],
  "limped-oop-checked": [0.33, 1],
  "limped-ip-bettor": [0.75, 2],
  "limped-ip-caller": [0.33],
  "limped-ip-checked": [0.33, 1],
};

/** Both players' classes, out of position first. */
export function turnSizeClasses({ pot, bettor }: TurnSituation): [TurnSizeClass, TurnSizeClass] {
  const role = (side: 0 | 1): FlopRole => (bettor === null ? "checked" : bettor === side ? "bettor" : "caller");
  return [`${pot}-oop-${role(0)}`, `${pot}-ip-${role(1)}`];
}

/** Both players' turn menus, out of position first: the base twice without a situation. */
export function turnMenusOf(situation: TurnSituation | null | undefined, sizes: TurnSizes = TURN_SIZES, base: Readonly<BetMenu> = TURN_BASE_MENU): [BetMenu, BetMenu] {
  if (!situation) return [base, base];
  const [oop, ip] = turnSizeClasses(situation);
  return [
    { ...base, bet: [...sizes[oop]] },
    { ...base, bet: [...sizes[ip]] },
  ];
}

/** The pot of a preflop line key (`fffrfc`, `ffrrffc`, `ffffck`), by its raises. */
export function potOfLineKey(key: string): TurnPot {
  const raises = key.split("r").length - 1;
  return raises === 0 ? "limped" : raises === 1 ? "srp" : raises === 2 ? "3bp" : "4bp";
}

/**
 * Who made the flop's last bet or raise on a solver path (`X-B1.82-C`), as
 * the player's place in the order of acting: 0 acted first. Null when nobody bet.
 */
export function bettorOfPath(path: string): 0 | 1 | null {
  let last: 0 | 1 | null = null;
  path
    .split("|")[0]
    .split("-")
    .forEach((label, i) => {
      if (/^[BRA]/.test(label)) last = (i % 2) as 0 | 1;
    });
  return last;
}
