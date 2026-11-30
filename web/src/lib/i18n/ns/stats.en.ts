/**
 * Strings for the stats components, English. Spread into `en.ts` as `stats`;
 * `stats.hr.ts` is the same shape. See the header of `en.ts`.
 *
 * Stat abbreviations (VPIP, PFR, 3-bet, WTSD, bb/100…) are the same in every
 * language; they live here anyway so a label and its hint stay together.
 * Functions that take a count format it themselves, so the number and the
 * noun it governs are decided in one place.
 *
 * The tile's, the statistics table's and the win-rate graph's words (with the
 * three `common` ones the graph reads and `hud.sample`) are the shared UI
 * package's (`packages/ui/strings/stats.en.ts`, R2.7b), which the desktop app
 * shows too; the blocks below name them.
 */

import { statsUiEn } from "@rail/ui/strings/stats.en";

const num = (value: number) => value.toLocaleString("en-GB");
const { hands } = statsUiEn;

export const statsEn = {
  common: {
    /** "1,234 hands". */
    hands,
    /** Column and field heading. */
    handsHead: statsUiEn.handsHead,
    result: "Result",
    bb100: "bb/100",
    /** An amount already formatted, in big blinds: "+12.5 bb". */
    bb: statsUiEn.bb,
    winRate: "Win rate",
    tryAgain: "Try again",
    unknownStakes: "Unknown stakes",
  },

  tab: {
    /** Reports' name, the desktop app's (`app/src/i18n/en.ts` screens.reports.title). */
    heading: "Reports",
    /** Next to the heading: "1,234 hands · v3". */
    sample: (count: number, version: string) => `${hands(count)} · ${version}`,
    signInHeading: "Sign in to see your statistics",
    signInBody:
      "Statistics are derived from the hands in your library, so they need an account to belong to. Converting, previewing and downloading never do.",
    signIn: "Sign in",
    notInstalledHeading: "Statistics are not set up on this database yet",
    /** Three pieces around two `<code>` spans: the table name, then the migration file. */
    notInstalledBody: {
      beforeTable: "Your hands are safe — this screen reads a separate table, ",
      beforeFile: ", which arrives with its own migration. Apply ",
      afterFile:
        " and reload. Nothing else on Rail is affected: uploading, browsing, replaying and sharing all work without it.",
    },
    loading: "Reading your hands…",
    emptyHeading: "No hands with statistics yet",
    /** Analytics' empty state: its one way on (docs/ANALYTICS.md Step 12). */
    emptyLink: "Upload a hand history →",
    emptyBody:
      "Statistics are derived from the hands in your library, on the server, as they are saved. Upload a hand history and this screen fills in.",
    winRateNote:
      "Cumulative big blinds, bucketed by hand count rather than by date — a break between sessions is not worth any of the x-axis.",
  },

  coverage: {
    /** Hands stored and not worked out yet (docs/POOL.md P1): one line, from a counter. */
    processing: (count: number) => `${hands(count)} still being processed.`,
  },

  scope: {
    ariaLabel: "Which hands",
    formats: {
      cash: "Cash games",
      tournament: "Tournaments",
      "sit-and-go": "Sit & Go",
      spin: "Spins",
    },
    stakes: "Stakes",
    allStakes: "All stakes",
    /** One entry in the stakes picker: "$0.25/$0.50 · 1,234 hands". */
    stakeOption: (stake: string, count: number) => `${stake} · ${hands(count)}`,
  },

  tile: statsUiEn.tile,

  /** The shared package's statistics table (`packages/ui/stats/StatTable.tsx`, R2.6): its column headings. */
  table: statsUiEn.table,

  hud: {
    mixedUnitKind:
      "This sample mixes tournament chips with cash. Chips are not money — their value is the payout structure — so there is no total to show. Filter to one game format.",
    noMoney: "No money figure for this sample.",
    /** A figure without an interval: its sample, already formatted. */
    sample: statsUiEn.sampleOnly,
    provisional: (count: number, floor: number) =>
      `${hands(count)}. A win rate does not settle down until somewhere past ${num(floor)}, so read this as a direction rather than a number.`,
    currency: "Currency",
    inMoney: "In money",
    mixed: "mixed",
    mixedCurrency:
      "This sample spans more than one currency, so the cash total is withheld — adding dollars to euros gives a number with no unit. The big-blind figures above are unaffected: a big blind is a unit of the game, not of a currency, which is exactly what it is stored in.",
    preflop: "Preflop",
    postflop: "Postflop",
    showdown: "Showdown",
    /** Around an emphasised word. */
    postflopNote: {
      before: "The continuation-bet chain follows PokerTracker’s rule: a turn cbet counts only when the flop cbet was ",
      emphasis: "called",
      after: ", which is the definition that answers “do I barrel”.",
    },
    aggressionFactor: "Aggression factor",
    aggressionFrequency: "Aggression frequency",
    tiles: {
      vpip: { label: "VPIP", hint: "Money in voluntarily" },
      pfr: { label: "PFR", hint: "Raised preflop" },
      rfi: { label: "RFI", hint: "Opened an unopened pot" },
      threeBet: { label: "3-bet", hint: "Facing one raise" },
      foldToThreeBet: { label: "Fold to 3-bet", hint: "After opening" },
      fourBet: { label: "4-bet", hint: "Facing two raises" },
      squeeze: { label: "Squeeze", hint: "Raise over a raise and a caller" },
      coldCall: { label: "Cold call", hint: "Call a raise, no money in" },
      steal: { label: "Steal", hint: "CO / BTN / SB, folded to you" },
      foldToSteal: { label: "Fold to steal", hint: "In a blind, facing a steal" },
      cbetFlop: { label: "Cbet flop", hint: "As the preflop raiser" },
      cbetTurn: { label: "Cbet turn", hint: "After the flop cbet was called" },
      cbetRiver: { label: "Cbet river", hint: "Third barrel" },
      foldToCbet: { label: "Fold to cbet", hint: "On the flop" },
      raiseCbet: { label: "Raise cbet", hint: "On the flop" },
      donkBet: { label: "Donk bet", hint: "Into the previous aggressor" },
      checkRaise: { label: "Check-raise", hint: "On the flop" },
      sawFlop: { label: "Saw flop", hint: "Of all hands dealt" },
      wwsf: { label: "WWSF", hint: "Won when saw flop" },
      wtsd: { label: "WTSD", hint: "Went to showdown, having seen a flop" },
      wsd: { label: "W$SD", hint: "Won at showdown" },
    },
  },

  breakdown: {
    heading: "Breakdown",
    splitBy: "Split by",
    /** `label` is the button, `head` the first column's heading. */
    groups: {
      position: { label: "Position", head: "Position" },
      table_size: { label: "Table size", head: "Players" },
      stack_bb: { label: "Stack depth", head: "Stack (bb)" },
      stakes: { label: "Stakes", head: "Stakes" },
      site: { label: "Room", head: "Room" },
      pot_type: { label: "Pot type", head: "Pot" },
    },
    potTypes: {
      limped: "Limped",
      "single-raised": "Single-raised",
      "3bet": "3-bet pot",
      "4bet+": "4-bet+ pot",
      walk: "Walk",
      bomb: "Bomb pot",
    } as Record<string, string>,
    bb100Title: "Big blinds won per 100 hands",
    unknown: "Unknown",
    headsUp: "Heads-up",
    handed: (players: string) => `${players}-handed`,
    /** Tooltip on a bb/100 cell; `net` is already formatted. */
    moneyTitle: (net: string, count: number) => `${net} bb over ${hands(count)}`,
    opportunities: (count: number) => `${num(count)} ${count === 1 ? "opportunity" : "opportunities"}`,
    note: (thin: number) =>
      `Grey numbers rest on fewer than ${thin} opportunities, and a dotted win rate on fewer than 100 hands — a direction, not a reading.`,
  },

  matrix: {
    heading: "Starting hands",
    colourBy: "Colour by",
    metrics: {
      bb100: "Win rate",
      vpip: "VPIP",
      pfr: "PFR",
      hands: "Dealt",
    },
    position: "Position",
    everySeat: "Every seat",
    gridLabel: "Starting hands, thirteen by thirteen",
    /** A cell's accessible name; `count` is null for a class never dealt. */
    cellLabel: (handClass: string, count: number | null) =>
      `${handClass}: ${count === null ? "never dealt" : hands(count)}`,
    /** Amounts already formatted. */
    detailMoney: (net: string, bb100: string) => `${net} bb (${bb100} bb/100)`,
    neverDealt: "never dealt in this sample",
    hint: {
      bb100: "Win rate per hand, in bb per hand played. Pale cells are thin samples, not small results.",
      hands: "How often each hand was dealt, per combination — a flat grid is a fair deck.",
      played: "How often you played each hand. Select a cell for the numbers.",
    },
  },

  opponents: {
    turnOn: "Turn on opponent statistics",
    reading: "Reading opponents from your hands…",
    removing: "Removing opponent statistics…",
    turnOff: "Turn off and delete opponent statistics",
  },

  /** `/players` (R4.5c): the shared Players screen's page around it. */
  players: {
    heading: "Players",
    signInHeading: "Sign in to see your opponents",
    signInBody: "Opponents are read from the hands in your library, so they need an account to belong to.",
    offHeading: "Opponent statistics are off",
    offBody:
      "Players lists the opponents of your hands from rooms that show screen names, their statistics and your result against each. They come from opponent statistics: a row per opponent per hand, roughly six times the space your own statistics take, so they are off until you turn them on. You can turn them off again at the foot of this page; your hands and your own numbers are untouched either way.",
    empty:
      "No opponents yet. They appear here as your hands from rooms that show screen names get their opponent statistics.",
    notInstalledBefore: "Your hands are safe: this screen reads opponent summaries that arrive with their own migration. Apply ",
    notesFootnote:
      "Notes are private to your account. Colour tags and labels are the desktop app's and stay there.",
  },

  graph: statsUiEn.graph,
} as const;
