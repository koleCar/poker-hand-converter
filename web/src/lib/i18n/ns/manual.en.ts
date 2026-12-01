/**
 * Strings for manual hand entry (`/convert/manual`), English. Spread into
 * `en.ts` as `manual`; `manual.hr.ts` is the same shape.
 */

import type { HandCategory } from "../../equity/evaluator";
import type { SetupProblem } from "../../manual/engine";

const num = (value: number) => value.toLocaleString("en-GB");

export const manualEn = {
  /** The button on `/convert` that opens the editor. */
  entry: "Enter a hand manually",

  title: "Enter a hand manually",
  back: "Back to the converter",
  reset: "Start a new hand",
  resetConfirm: "Clear this hand and start a new one?",
  restart: "Restart",
  restartConfirm: "Clear the action and the board and start this hand again?",
  restored: "Your unfinished hand was restored from this browser.",

  /** The settings bar above the table. */
  bar: {
    game: "Game",
    stakes: (sb: string, bb: string) => `${sb}/${bb}`,
    effective: (amount: string) => `${amount} effective`,
    players: "Players",
    tableSize: (seats: number) => (seats === 2 ? "HU" : String(seats)),
  },

  /** The stakes picker in the settings bar: a list with a search box. */
  stakes: {
    label: "Stakes",
    search: "Search, or type a big blind",
    none: "No stakes match.",
    custom: (stakes: string) => `Use ${stakes}`,
  },

  streets: { preflop: "Preflop", flop: "Flop", turn: "Turn", river: "River" },

  /** The panel beside the table. */
  side: {
    yourCards: "Your cards",
    pickYourCards: "Pick your two cards",
    log: "Hand",
    logEmpty: "The actions you enter show up here.",
    logHint: "Click an action to see the table as it was just before it.",
    you: "You",
  },

  /** The felt and the panel beside it. */
  table: {
    pills: {
      ante: (amount: string) => `Ante ${amount}`,
      "small-blind": (amount: string) => `SB ${amount}`,
      "big-blind": (amount: string) => `BB ${amount}`,
      straddle: (amount: string) => `Straddle ${amount}`,
      fold: () => "Fold",
      check: () => "Check",
      call: (amount: string) => `Call ${amount}`,
      bet: (amount: string) => `Bet ${amount}`,
      raise: (amount: string) => `Raise ${amount}`,
    },
    hint: "Click a player to enter their action, a name to rename it, or the board to deal the cards.",
    next: (position: string, name: string) => `Next: ${position ? `${position} ` : ""}${name}`,
    notTheirTurn: (name: string) => `It is ${name}'s turn.`,
    goToActor: "Go to the player to act",
    skipped: (list: string) => `Before them: ${list}`,
    startingStack: "Starting stack",
    handOver: "The hand is over. Pick the winners below if they are not decided, then replay or save it.",
  },

  /** The hero's position above the table, and renaming on the felt. */
  hero: {
    label: "You are",
    rename: (name: string) => `Rename ${name}`,
  },

  nav: {
    label: "Move through the hand",
    start: "To the start",
    back: "Back",
    forward: "Forward",
    end: "To the end",
    step: (at: number, total: number) => `${at} / ${total}`,
    reviewing: "Looking back through the hand. Go to the end to carry on entering it.",
  },

  amounts: {
    label: "Amounts in",
    bb: "big blinds",
    money: "chips",
  },

  game: {
    heading: "Game",
    format: "Format",
    cash: "Cash game",
    tournament: "Tournament",
    variant: "Game",
    holdem: "Hold'em",
    omaha: "Omaha (4 cards)",
    omaha5: "Omaha (5 cards)",
    limit: "Limit",
    nl: "No limit",
    pl: "Pot limit",
    currency: "Currency",
    chips: "Chips",
    smallBlind: "Small blind",
    bigBlind: "Big blind",
    ante: "Ante",
    anteMode: "Ante paid by",
    anteNone: "No ante",
    anteEach: "Every player",
    anteBb: "Big blind (BB ante)",
    straddle: "Straddle",
    straddleHint: "Posted under the gun before the cards; 0 for none.",
    tableSize: "Table size",
    tableSizeOption: (seats: number) => (seats === 2 ? "Heads-up" : `${seats}-max`),
    tableName: "Table name",
    playedAt: "Date and time",
    tournamentId: "Tournament #",
    tournamentName: "Tournament name",
    buyIn: "Buy-in",
    fee: "Fee",
    buyInCurrency: "Buy-in currency",
    level: "Level",
  },

  players: {
    setAll: "Every stack to",
    apply: "Apply",
    cards: "Cards",
    unknown: "Unknown",
    setCards: "Set",
    pickCards: (name: string) => `Cards for ${name}`,
    done: "Done",
    defaultName: (seat: number) => `Player ${seat}`,
  },

  setupProblems: {
    "too-few-players": "At least two seats have to be taken.",
    "no-button": "Put the button on a taken seat.",
    "no-blinds": "The big blind has to be more than zero.",
    "blinds-order": "The small blind cannot be bigger than the big blind.",
    names: "Every player needs a name, without : [ ] ( ).",
    "duplicate-names": "Two players have the same name.",
    stacks: "Every taken seat needs a stack.",
    "no-hero": "Mark exactly one player as the hero.",
  } satisfies Record<SetupProblem, string>,

  actions: {
    toCall: (amount: string) => `To call ${amount}`,
    pot: (amount: string) => `Pot ${amount}`,
    fold: "Fold",
    check: "Check",
    call: (amount: string) => `Call ${amount}`,
    callAllIn: (amount: string) => `Call ${amount} all-in`,
    bet: "Bet",
    raise: "Raise to",
    raiseShort: "Raise",
    betAmount: "Bet amount",
    raiseAmount: "Raise to",
    sizeHint: (min: string, max: string) => `From ${min} to ${max}`,
    presets: {
      min: "Min",
      third: "⅓ pot",
      half: "½ pot",
      twoThirds: "⅔ pot",
      threeQuarters: "¾ pot",
      pot: "Pot",
      times: (factor: string) => `${factor}×`,
      allIn: "All-in",
    },
    undo: "Undo",
    allIn: "all-in",
    dealStreet: { flop: "Deal the flop", turn: "Deal the turn", river: "Deal the river" },
    runout: "Nobody can bet any more — deal the rest of the board.",
    board: "Board",
    wonUncontested: (name: string) => `${name} wins the pot — everybody else folded.`,
    showdown: "The hand goes to showdown.",
  },

  result: {
    heading: "Showdown and result",
    cardsAtShowdown: "Cards at showdown",
    muckedHint: "Leave a player's cards empty if they did not show.",
    uncalled: (amount: string, name: string) => `Uncalled ${amount} returned to ${name}`,
    potNames: { pot: "Pot", main: "Main pot", side: (n: number) => `Side pot ${num(n)}` },
    eligible: "Contested by",
    winners: "Winner",
    best: (hand: string) => `Best hand: ${hand}`,
    choose: "Choose the winner",
    auto: "Decide by the cards",
    needsWinner: "Pick who won this pot, or enter everyone's cards.",
    split: "Split",
    rake: "Rake",
    rakeHint: "What the room took from the pot.",
    net: "Result",
    categories: {
      "high-card": "high card",
      pair: "a pair",
      "two-pair": "two pair",
      trips: "three of a kind",
      straight: "a straight",
      flush: "a flush",
      "full-house": "a full house",
      quads: "four of a kind",
      "straight-flush": "a straight flush",
    } satisfies Record<HandCategory, string>,
  },

  output: {
    heading: "Your hand",
    notReady: "Finish the action and the result, and the hand appears here.",
    heroCards: (position: string) => `Pick your cards first${position ? ` (you are ${position})` : ""}, then the hand can be saved.`,
    refused: "The hand could not be built:",
    warnings: "Built with warnings:",
    download: "Download .txt",
    share: "Share",
    copy: "Copy the text",
    copied: "Copied.",
    copyFailed: "Could not copy.",
    fileStem: "manual hand",
  },
};
