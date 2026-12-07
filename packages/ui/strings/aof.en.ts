/**
 * The All-in or Fold view's words (`aof/`, docs/AOF-DATA.md), English
 * (`AofStrings`): `J` is all in (a jam, or a call of one), `F` a fold.
 * Moved from the web's `admin.aof` so the web's `/admin/aof` and the desktop
 * app show the same. `aof.hr.ts` is the same shape.
 */

const n = (value: number) => value.toLocaleString("en-GB");

export const aofUiEn = {
  loading: "Loading…",
  /** RLS returns no rows, or the source refuses the caller. */
  denied: "Admins only.",
  error: (reason: string) => `Could not load: ${reason}`,
  retry: "Try again",
  /** The table size switch's name for screen readers. */
  sizes: "Table size",
  /** A table set's size on the switch: "4-max", "3-handed". */
  size: (players: number) => (players >= 4 ? `${players}-max` : `${players}-handed`),
  /** No equilibrium of ours (`source` "solve") is stored. */
  noOptimal: "No optimal range stored yet.",
  /** The AoF Jackpot field: the ranges re-fitted to the pool entered. */
  jackpot: {
    field: "AoF Jackpot pool",
    placeholder: "Jackpot $",
    /** The field's hover text: the pools solved. */
    title: (low: string, high: string) => `AoF Jackpot pool; ranges and EVs re-fitted to it (solved from ${low} to ${high}). Empty: the table as stored.`,
    calculate: "Calculate",
    /** The shown table set's name with a jackpot entered. */
    label: (pool: string) => `Jackpot ${pool}`,
    invalid: "Enter the jackpot as a number, e.g. 650000 or 650k.",
    /** A pool outside the grid: the nearest end is shown. */
    clamped: (low: string, high: string, shown: string) => `Solved from ${low} to ${high}: showing ${shown}.`,
  },
  /** The stake picker: our equilibrium is solved per stake. */
  stake: "Stake",
  stakeTitle: "The stake you play: its solved ranges, fees and bonuses, and the summary in its money",
  /** The Ocean Rewards tier: the rakeback the summary is worked out with. */
  tier: {
    field: "Rakeback tier",
    title: "Ocean Rewards tier: rakeback on the rake part of the fixed fees. It changes the win rates and Rakeback in the summary, never the ranges or EVs.",
    /** An option: the tier's name and its rakeback, already formatted ("Crab 27.8%"). */
    option: (tier: string, pct: string) => `${tier} ${pct}`,
    names: {
      fish: "Fish",
      shrimp: "Shrimp",
      crab: "Crab",
      turtle: "Turtle",
      octopus: "Octopus",
      dolphin: "Dolphin",
      whale: "Whale",
      shark: "Shark",
    },
  },
  view: "Show",
  views: { strategy: "Strategy", ev: "EV all-in", diff: "All-in − fold" },
  /** The spot matrix's name for screen readers. */
  matrix: "Spots: the seat to act, and who is all in before it",
  /** A chip in the matrix: nobody is all in yet. */
  open: "open",
  /** A chip in the matrix: "vs CO + BTN". */
  vs: (against: readonly string[]) => `vs ${against.join(" + ")}`,
  /** A seat's button when it is the seat to act already. */
  seatNext: (seat: string) => `Next spot of ${seat}`,
  keys: {
    button: "Keyboard shortcuts",
    title: "Keyboard shortcuts",
    rows: (seats: readonly string[]) => `${seats.join(" · ")}; again: the seat's next spot`,
    move: "Move in the matrix",
    line: "Fold · All-in, then the next seat",
    back: "Back one seat",
    first: (seat: string) => `Back to ${seat} open`,
    step: "Next · previous spot",
    views: "Strategy · EV all-in · All-in − fold",
    sheet: "This list",
  },
  /** "CO", "BTN vs CO", "BB vs CO + SB": the actor, then who is all in before them. */
  spot: (actor: string, against: readonly string[]) => (against.length === 0 ? actor : `${actor} vs ${against.join(" + ")}`),
  grid: (spot: string) => `${spot}: every hand`,
  cell: (name: string, value: string) => (value ? `${name}: ${value}` : name),
  missingSpot: "Not in this table set.",
  unreadable: "This table set could not be read.",
  allIn: "All-in",
  evAllIn: "EV all-in",
  evFold: "EV fold",
  allInMinusFold: "All-in − fold",
  bonus: "Bonus",
  reach: "Reach",
  reachTitle: "How often a hand gets to this spot",
  spotEv: "EV",
  spotEvTitle: "What the player to act expects here, over every hand they hold (bb)",
  summary: {
    unit: "bb/100",
    /** The money row's unit, e.g. "$/100". */
    moneyUnit: (symbol: string) => `${symbol}/100`,
    total: "Total",
    totalTitle: "One player's win rate over every seat, everything included (fees, bonuses, rakeback): above zero is profitable",
    rake: "Rake",
    rakeTitle: "Rake per player: the table's pot rake per 100 hands, shared by its players",
    fees: "Fees",
    feesTitle: "Fixed fees per player, paid on every hand dealt (rake, jackpot and fortune fees)",
    /** A table set's fees one by one, already formatted. */
    feeParts: (rake: string, jackpot: string, fortune: string) => `Rake ${rake} · Jackpot ${jackpot} · Fortune ${fortune}`,
    bonus: "Bonus",
    bonusTitle: "The part of the win rate that comes from the modelled bonuses, per player",
    rakeback: "Rakeback",
    rakebackTitle: "The part of the win rate that comes from rakeback, per player",
  },
  rewards: {
    unit: "bb/100",
    game: "Game",
    gameTitle: "The poker result after rake, without rewards",
    total: "Rewards",
    net: "Net",
    netTitle: "Game plus rewards",
    hands: (count: number) => `${n(count)} hands`,
    mean: "Mean",
    p10: "p10",
    p50: "p50",
    p90: "p90",
    hit: "Hit",
    hitTitle: "Chance of at least one hit in these hands",
    ahead: "Ahead",
    aheadTitle: "Chance the net result (game plus rewards) is ahead after these hands",
    totalsTitle: "Totals over these hands, in bb",
    tiers: "Ocean Rewards tier",
    /** Under a tier's name: the hands a year that reach it, compact ("16.7K"). */
    tierHands: (count: string) => `${count} hands/yr`,
    tierHandsTitle: (tier: string, count: string) => `Hands a year at this stake to reach ${tier}: ${count}`,
    rakeback: "Rakeback",
    rakebackTitle: "The tier's rakeback: the middle of its range",
    /** A low and a high estimate, already formatted. */
    range: (low: string, high: string) => `${low} to ${high}`,
    unknown: "Not known yet",
  },
};
