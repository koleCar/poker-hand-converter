/**
 * The All-in or Fold tracker's words (`aof/tracker/`, docs/AOF-TRACKER.md §8,
 * docs/AOF-SYNC.md S4), English (`AofTrackerStrings`): the Pool, Adjust and
 * Me tabs, the spot matrix, the Fortune dialog, the replayer, and the app's
 * own states around them. Moved from the desktop app's `aof` dictionary so
 * the app and the web show the same; the app's `t.aof` is this object.
 * `aofTracker.hr.ts` is the same shape.
 */

const n = (value: number) => value.toLocaleString("en-GB");

/** A share as a percentage, one decimal at most ("41.5%"). */
function pct(share: number): string {
  return `${n(Math.round(share * 1000) / 10)}%`;
}

/** Seconds as whole minutes, at least 1. */
function minutes(seconds: number): string {
  return n(Math.max(1, Math.round(seconds / 60)));
}

/** "1 hand", "1,204 hands". */
function hands(count: number): string {
  return count === 1 ? "1 hand" : `${n(count)} hands`;
}

export const aofTrackerUiEn = {
  unavailable: "The All-in or Fold tracker is only available inside the Rail app.",
  loading: "Loading…",
  notAllowed: "All-in or Fold is not enabled for this account.",
  failed: (reason: string) => `Could not read the All-in or Fold tracker: ${reason}`,

  /** The hands kept and the tables downloaded (the stake menu's last item). */
  manage: "Equilibrium tables…",
  hands: "Hands",
  handsLine: (count: number, decisions: number, onTree: number) =>
    `${hands(count)} · ${n(decisions)} decisions, ${n(onTree)} on the 8 bb tree`,
  noHands: "No All-in or Fold hands yet. They are kept apart from Hands as they are imported.",
  stake: "Stake",
  tableSize: "Table",
  handed: (players: number) => `${players}-handed`,
  count: "Hands",
  moveLabel: "Older AoF hands",
  moved: (date: string) => `Moved out of Hands on ${date}`,
  moving: "Not yet: the background pass moves them",
  tables: "Equilibrium tables",
  noTables: "No tables kept yet.",
  kinds: { table: "Table", rewards: "Rewards" },
  noStake: "No stake",
  fetchedAt: (date: string) => `Fetched ${date}`,
  neverFetched: "Never fetched",
  download: "Fetch now",
  downloading: "Fetching…",
  downloadFailed: (reason: string) => `The tables were not fetched: ${reason}`,
  dropped: (ids: string) => `Not kept (did not read as a table): ${ids}`,
  close: "Close",

  /** No AoF hands yet. */
  empty: {
    title: "Drop PokerCraft downloads",
    note: "All-in or Fold · .txt",
    choose: "Choose files",
    dropping: "Drop to import",
  },

  /** The header: the section's tabs, the tables first, then the tracker's lenses. */
  lensLabel: "All-in or Fold",
  tablesTab: "Tables",
  lenses: { pool: "Pool", adjust: "Adjust", me: "Me" },
  /** The Tables tab's load failures, by the commands' codes (the view adds its retry). */
  viewErrors: {
    signedOut: "sign in to fetch the tables.",
    unreachable: "Rail could not reach the server. The tables show once they are fetched.",
    unavailable: "the account is not ready yet.",
  },
  lensKeys: "Previous · next",
  meta: (count: number, decisions: number) => `${hands(count)} · ${n(decisions)} opponent decisions`,
  sizeLabel: "Table size",
  sizes: { four: "4-max", three: "3-handed" },
  stakeLabel: "Stake",
  stakeTier: (stake: string, tier: string) => `${stake} · ${tier}`,
  stakeHands: (count: number, tier: string | null) => (tier === null ? hands(count) : `${hands(count)} · ${tier}`),
  stakeNoTable: (count: number) => `${hands(count)} · no table`,
  keys: "Keyboard shortcuts",
  keysTitle: "Keyboard shortcuts (?)",

  /** The keyboard sheet. */
  sheet: {
    lens: "Previous · next lens",
    all: "All spots, again: back to the spot",
    seats: (seats: string) => `${seats}, again: next spot`,
    move: "Move in the matrix",
    line: "Fold · all-in, then the next seat · undo",
    against: "Adjust: against the pool or a type · its seat",
    escape: (first: string) => `Close · leave All spots · back to ${first}`,
    list: "This list",
  },

  /** Spots. */
  /** `vs`: the seats all in before the actor, joined by "+" (`spotParts`); empty first in. */
  spot: (actor: string, vs: string) => (vs === "" ? `${actor} open` : `${actor} vs ${vs.split("+").join(" + ")}`),
  shortSpot: (actor: string, vs: string) => (vs === "" ? `${actor} open` : `${actor} vs ${vs}`),
  chipLabel: (vs: string) => (vs === "" ? "open" : vs),
  column: (allIns: number) => (allIns === 0 ? "open" : `vs ${allIns}`),
  verbs: { jam: "jam", call: "call" },
  bb: "bb",
  bb100: "bb/100",
  inBb: (value: string) => `${value} bb`,
  inBb100: (value: string) => `${value} bb/100`,

  /** The matrix. */
  allSpots: "All spots",
  allTitle: "Every spot at once (0)",
  matrixLabel: "Spots: the seat to act, and how many are all in before it",
  nextSpot: (seat: string) => `Next spot of ${seat}`,
  differ: (marked: number, total: number) => `${n(marked)} of ${n(total)} differ`,
  notComputed: "not computed",
  computing: "computing…",
  chip: {
    noHands: "no hands",
    pool: (pool: string, k: number, count: number, ours: string, interval: string | null) =>
      `pool ${pool} (${n(k)} of ${n(count)}), ours ${ours}${interval === null ? ", too few hands" : `, 95% ${interval}`}`,
    changed: (count: number) => (count === 1 ? "1 hand" : `${n(count)} hands`),
    small: "small changes",
    none: "no change",
    playsHere: "plays here",
    actsHere: (type: string) => `the ${type} acts here`,
    mistakes: (count: number) => `${n(count)} ✕`,
    seen: (count: number) => `n ${n(count)}`,
    me: (decisions: number, mistakes: number, loss: string) =>
      `${n(decisions)} decisions, ${n(mistakes)} mistakes, EV lost ${loss} bb`,
  },

  /** The 13x13. */
  grid: {
    label: (spot: string) => `${spot}: every hand`,
    hover: "Hover a hand",
    ours: (share: string) => `Ours ${share}`,
    pool: (share: string) => `Pool ${share}`,
    shown: (count: number) => `Shown ${n(count)}×`,
    table: (share: string) => `Table ${share}`,
    best: (share: string) => `Best response ${share}`,
    evAllIn: (ev: string) => `EV all-in ${ev}`,
    allInMinusFold: (ev: string) => `All-in − fold ${ev}`,
    played: (count: number, actions: string) => `${n(count)} played: ${actions}`,
    allIn: "all-in",
    fold: "fold",
  },

  /** Pool: the opponents against our table. */
  pool: {
    wider: (verb: "jam" | "call"): string => (verb === "jam" ? "Pool jams wider" : "Pool calls wider"),
    tighter: (verb: "jam" | "call"): string => (verb === "jam" ? "Pool jams tighter" : "Pool calls tighter"),
    tooFew: "Too few hands",
    does: (verb: "jam" | "call"): string => (verb === "jam" ? "Pool jams" : "Pool calls"),
    kOfN: (k: number, count: number) => `${n(k)} of ${n(count)}`,
    ours: "Our table",
    gap: "Gap",
    interval: "95% interval",
    intervalTitle: "Pool's 95% interval (orange) against our share (blue)",
    need: (count: number, few: number) => `${n(count)} of ${n(few)} hands`,
    fewNote: (few: number) => `No interval and no modelled pool range below ${n(few)} hands`,
    opponents: "Opponents",
    seen: (count: number, days: number) => `${n(count)} seen · ${n(days)} on 2+ days`,
    factors: (jam: string, call: string) => `Jams ×${jam} · calls ×${call}`,
    mix: "Type mix",
    mixTitle: (type: string, count: number, total: number) => `${type}: ${n(count)} of ${n(total)}`,
    figure: "pool · ours",
    legendOurs: "Our table (top)",
    legendPool: "Pool, modelled (bottom)",
    legendShown: "Shown down",
    shownHead: "Shown down, we never play",
    shownCount: (count: number) => `${n(count)} shown`,
    shownTitle: (cls: string, count: number) => `${cls} shown ${n(count)}×: our table never plays it here`,
    shownNone: "None in this spot",
    allHead: "Pool against our table",
    outside: (count: number) => `${n(count)} outside the 95% interval`,
    columns: { spot: "Spot", pool: "Pool", ours: "Ours", gap: "Gap", interval: "95%", n: "n" },
    rowNone: "no hands",
    rowFew: "too few hands for an interval",
    noTable: (stake: string) => `No table for ${stake}`,
    noTableNote: (count: number) => `${hands(count)} kept · solve it on /admin/aof, it downloads here`,
    openAdmin: "Open /admin/aof",
    checkAgain: "Check again",
    checking: "Checking…",
    openFailed: (reason: string) => `The browser did not open: ${reason}`,
  },

  /** Adjust: the best response to the pool, or to one type in one seat. */
  adjust: {
    label: "Adjust against",
    pool: "The pool",
    poolTitle: "The measured pool",
    types: { station: "Station", loose: "Loose", jammer: "Jammer", nit: "Nit", reg: "Reg" },
    typeNames: { station: "station", loose: "loose", jammer: "jammer", nit: "nit", reg: "reg" },
    typeTitle: (type: string, jam: string, call: string) =>
      `One ${type} (jams ×${jam}, calls ×${call}), the rest play our table`,
    in: "in",
    seat: "Seat",
    noFish: "No fish",
    ours: "Our table",
    best: "Best response",
    gained: "Gained",
    poolHead: "Against the measured pool",
    fishHead: (type: string) => `One ${type} at the table, the seats rotating every hand`,
    withHim: (seat: string) => `With him in ${seat}:`,
    split: (parts: string) => `(us in ${parts})`,
    missing: "Best response to this pool not computed yet",
    computingHead: "Best response to the pool",
    computingWhat: (size: string, decisions: number) => `${size} · ${n(decisions)} opponent decisions`,
    queued: "Waiting for another job",
    left: (seconds: number) => (seconds < 60 ? "under a minute" : `about ${minutes(seconds)} min`),
    failed: (reason: string) => `The best response was not computed: ${reason}`,
    retry: "Try again",
    stopped: "Stopped before it finished",
    resume: "Resume",
    more: (count: number) => `+${n(count)} more`,
    fishPlays: (type: string) => `The ${type} plays this spot`,
    small: "Only small changes",
    none: "No change: our table is already the best response",
    notComputed: "Not computed yet",
    token: (cls: string, from: string, to: string, gain: string) => `${cls}: ${from} → ${to} · ${gain} bb/100`,
    legendOurs: "Our table",
    legendMore: "More all-ins",
    legendFewer: "Fewer",
    columns: { spot: "Spot", changes: "Changes", gain: "bb/100" },
    noChange: "No change",
  },

  /** Me: our decisions against the table and the pool, and what we made. */
  me: {
    lost: "EV lost to our table",
    mistakes: "Mistakes",
    ofDecisions: (count: number) => `of ${n(count)}`,
    toBest: "To the best response",
    outOfDate: "out of date",
    noTable: "no table",
    worst: "Worst decisions",
    worstNote: "EV lost, bb · table · best response",
    decisions: "Decisions",
    decisionsSub: (count: number, mistakes: number) => (mistakes > 0 ? `${n(count)} · ${n(mistakes)} ✕` : n(count)),
    bbLost: "bb lost",
    notPlayed: "Not played yet",
    actions: { J: "All-in", F: "Fold" },
    tableFreq: (verb: string, share: string) => `${verb} ${share}`,
    figure: (count: number): string => (count === 1 ? "decision" : "decisions"),
    legendOurs: "Our table",
    legendMine: "We played it",
    legendMistake: "A mistake",
    figures: {
      net: "Net won",
      allInEv: "All-in EV",
      fees: "Fees",
      fortune: "Fortune",
      jackpot: "Jackpot",
      leaderboard: "Leaderboard",
      rakeback: "Rakeback",
      balance: "Balance",
      after: "After everything",
    },
    balanceTitle: "Net − fees + Fortune entered + Jackpot: what the GG balance moved by",
    everySize: "all table sizes",
    perHand: (fee: string) => `${fee} a hand`,
    expected: "expected",
    entered: (count: number) => (count === 1 ? "1 entered" : `${n(count)} entered`),
    hits: (count: number) => (count === 0 ? "no hits" : count === 1 ? "1 hit" : `${n(count)} hits`),
    points: (count: number) => (count === 1 ? "1 point" : `${n(count)} points`),
    tier: (tier: string, share: number) => `${tier} ${pct(share)}`,
    addFortune: "Enter a Fortune win",
    unit: "Unit",
    lines: "Lines",
    graph: "Results by hand",
    sessions: "Sessions",
    columns: { session: "Session", hands: "Hands", net: "Net", allInEv: "All-in EV", after: "After", rate: "bb/100" },
    rate: "/100",
  },

  /** A Fortune win entered by hand (not in the hand history). */
  fortune: {
    title: "Fortune win",
    sub: "not in the hand history",
    date: "Date",
    amount: "Amount",
    stake: "Stake",
    expected: (value: string) => `Expected at this stake ${value} bb`,
    cancel: "Cancel",
    save: "Save",
    saving: "Saving…",
    invalidAmount: "An amount above zero, at most two decimals.",
    invalidDate: "Pick a date.",
    failed: (reason: string) => `Not saved: ${reason}`,
    list: "Entered at this stake",
    none: "None entered at this stake.",
    remove: (amount: string, date: string) => `Delete the win of ${amount} on ${date}`,
    removeFailed: (reason: string) => `Not deleted: ${reason}`,
  },

  /** The replayer over an AoF hand. */
  replay: {
    label: "Replayer",
    previous: "Previous hand (↑)",
    next: "Next hand (↓)",
    position: (at: number, total: number) => `${n(at)} of ${n(total)}`,
    missing: "This hand is no longer kept.",
    failed: (reason: string) => `The hand did not open: ${reason}`,
    loading: "Loading the hand…",
  },
};
