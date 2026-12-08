/**
 * The All-in or Fold tracker's answers (docs/AOF-TRACKER.md §5-§7, docs/AOF-SYNC.md
 * S4): the JSON `rail_aof::tracker` writes, which the desktop app's `aof_*`
 * commands and the web's WebAssembly core (`AofHands`) both return. Moved from
 * the app's `lib/ipc.ts`, which re-exports them.
 */

/** (AoF tracker) The AoF hands of one stake and table size (`aof::StakeHandsDto`). */
export interface AofStakeHands {
  /** The stake key, `0.5/1 USD` (`rail_aof::stakes::stake_key`). */
  stake: string;
  /** GG's stake, `nl100` / `$0.50/$1`, when the blinds are one of them. */
  stakeId: string | null;
  stakeLabel: string | null;
  currency: string;
  /** Cents. */
  smallBlind: number;
  bigBlind: number;
  /** Players dealt in (2-4). */
  players: number;
  hands: number;
}

/** (AoF tracker) A figure with its low and high estimate (`rail_aof::stakes::Spread`). */
export interface AofSpread {
  low: number;
  high: number;
  mid: number;
}

/** (AoF tracker) One of GG's stakes as the tracker counts it, amounts in bb (`aof::StakeDto`). */
export interface AofStakeConfig {
  id: string;
  key: string;
  label: string;
  sb: number;
  bb: number;
  stackBb: number;
  feeBb: number;
  rakeBb: number;
  jackpotFeeBb: number;
  fortuneFeeBb: number;
  fortunePerAllInBb: AofSpread;
  jackpotPayoutBb: number;
  leaderboardDefaultBbPerPoint: number;
}

/** (AoF tracker) An Ocean Rewards tier; rakeback is a share of the fee's rake part. */
export interface AofTier {
  id: string;
  label: string;
  rakebackShare: number;
}

/** (AoF tracker) GG's stakes and tiers (`aof_config`). */
export interface AofConfig {
  asOf: string;
  stakes: AofStakeConfig[];
  tiers: AofTier[];
  defaultTier: string;
  defaultLeaderboardBbPerPoint: number;
  maxLeaderboardBbPerPoint: number;
}

/** (AoF tracker) Settings: the Ocean Rewards tier and the leaderboard's value (`settings::AofSettings`). */
export interface AofSettings {
  tier: string;
  leaderboardBbPerPoint: number;
}

/** (AoF tracker) The table a pool or an adjustment was computed against (`rail_aof::pool::TableRef`). */
export interface AofTableRef {
  id: string;
  label: string;
}

/** (AoF tracker) A class shown down at a spot that our table never plays there (`rail_aof::pool::Shown`). */
export interface AofShown {
  /** `AKs`, `72o`, `TT`. */
  class: string;
  count: number;
  /** Our table's frequency for it there (under 0.05). */
  ours: number;
  /** The hands (store keys), for the replayer. */
  hands: string[];
}

/**
 * (AoF tracker) One spot of the pool: a node of the table (`rail_aof::pool::Spot`).
 * Shares are 0..1; the 169-long ranges are in class order (`AA AKs AQs ...`,
 * the 13x13 grid by rows).
 */
export interface AofPoolSpot {
  /** The node id: the actions before the actor (`""` first in, `"FJ"`, ...). */
  id: string;
  actor: string;
  /** Opponents' chances and all-ins (jams or calls) here. */
  n: number;
  k: number;
  /** `k / n` and its Wilson 95% interval; `null` without a chance. */
  share: number | null;
  low: number | null;
  high: number | null;
  /** Our table's share (combo-weighted); `null` without a table. */
  ours: number | null;
  gap: number | null;
  /** The interval misses our share: the only spots to mark. */
  differs: boolean;
  /** Exact two-sided binomial test against our share. */
  p: number | null;
  /** The share the adjustments use here: `measured` (n >= spotMinChances) or `style` (overall factor x ours). */
  model: number | null;
  modelFrom: "measured" | "style" | null;
  /** The range the pool plays at its measured share, and ours. */
  range: number[] | null;
  table: number[] | null;
  shown: AofShown[];
}

/** (AoF tracker) First-in spots or those facing a jam, together (`rail_aof::pool::Group`). */
export interface AofPoolGroup {
  n: number;
  k: number;
  share: number | null;
  low: number | null;
  high: number | null;
  /** What our table expects over these chances, and the z of k against it. */
  ours: number | null;
  z: number | null;
  /** The fitted factor: jams first in, calls facing a jam (1 = our table). */
  factor: number | null;
}

/** (AoF tracker) The kinds of players in the pool: counts and shares only, never a player (`rail_aof::pool::TypeMix`). */
export interface AofTypeMix {
  priorChances: number;
  minChances: number;
  ids: number;
  tooFew: number;
  classified: number;
  types: { id: "reg" | "station" | "loose" | "jammer" | "nit"; fJam: number; fCall: number; count: number; share: number }[];
}

/** (AoF tracker) The pool at one stake and table size (`aof_pool`). */
export interface AofPool {
  stake: string;
  players: number;
  hands: number;
  /** Opponents' decisions counted (on the 8 bb tree), and those left out. */
  decisions: number;
  offTree: number;
  /** `null`: the stake has no table at this size (frequencies only). */
  table: AofTableRef | null;
  spots: AofPoolSpot[];
  firstIn: AofPoolGroup;
  vsJam: AofPoolGroup;
  types: AofTypeMix | null;
  /** Opponent ids seen, and of them those seen on two or more days (do PokerCraft's hashes stay the same?). */
  opponents: number;
  opponentsOnSeveralDays: number;
  spotMinChances: number;
}

/** (AoF tracker) A class the best response plays the other way from our table (`rail_aof::adjust::Flip`). */
export interface AofFlip {
  class: string;
  table: number;
  best: number;
  jMinusF: number | null;
  gainBb100: number;
}

/** (AoF tracker) The best response against our table at one spot (`rail_aof::adjust::SpotChange`). */
export interface AofSpotChange {
  id: string;
  actor: string;
  reach: number;
  /** Weighted by how often the spot comes up; a row's spots sum to its gain. */
  gainBb100: number;
  added: AofFlip[];
  dropped: AofFlip[];
}

/** (AoF tracker) The hero in one seat, bb/100 while in it. */
export interface AofSeatResult {
  seat: string;
  tableBb100: number;
  bestBb100: number;
  gainBb100: number;
}

/** (AoF tracker) The hero in one seat with the fish in another (bb/100 while in that seat). */
export interface AofHeroSeat extends AofSeatResult {
  noFishBb100: number;
  spots: AofSpotChange[];
}

/** (AoF tracker) The fish in one seat: means over the hero's seats. */
export interface AofFishSeat {
  seat: string;
  noFishBb100: number;
  tableBb100: number;
  bestBb100: number;
  gainBb100: number;
  fishAddsBb100: number;
  fishBb100: number;
  heroes: AofHeroSeat[];
}

/** (AoF tracker) One type in one seat: rotation means over every fish seat and hero seat. */
export interface AofTypeAdjust {
  id: "station" | "loose" | "jammer" | "nit";
  fJam: number;
  fCall: number;
  noFishBb100: number;
  tableBb100: number;
  bestBb100: number;
  gainBb100: number;
  fishBb100: number;
  fishSeats: AofFishSeat[];
}

/** (AoF tracker) The adjustments at one stake and table size, bb/100 (`aof::AdjustResult`). */
export interface AofAdjust {
  stake: string;
  players: number;
  table: AofTableRef;
  tableVersion: string;
  dataMark: string;
  jamFactor: number | null;
  callFactor: number | null;
  model: { id: string; n: number; share: number | null; from: "measured" | "style" | null }[];
  threads: number;
  millis: number;
  /** Deals a run, and of the run the pool's best responses are picked on. */
  deals: number;
  poolPickDeals: number;
  others: "pool" | "equilibrium";
  /** Everyone on our table: measured, and the table set's own summary. */
  equilibriumBb100: number;
  tableSummaryBb100: number | null;
  pool: {
    tableBb100: number;
    bestBb100: number;
    gainBb100: number;
    seats: AofSeatResult[];
    spots: AofSpotChange[];
    /** Every spot's EVs against the pool (what `aof_me` judges our decisions with). */
    nodeEvs: AofNodeEvs[];
  };
  types: AofTypeAdjust[];
}

/**
 * (AoF tracker) One spot's EVs against the pool, bb for the whole hand (`rail_aof::adjust::NodeEvs`):
 * 169 per action in class order (`AA AKs AQs ...`); `null` where no deal reached the class.
 */
export interface AofNodeEvs {
  id: string;
  actor: string;
  j: (number | null)[];
  f: (number | null)[];
}

/** (AoF tracker) An adjustment job's progress (`aof::AdjustProgress`). */
export interface AofAdjustProgress {
  done: number;
  total: number;
  /** Waiting for another job to finish. */
  queued: boolean;
}

/** (AoF tracker) The answer of `aof_adjust`. */
export type AofAdjustAnswer =
  | { state: "ready"; result: AofAdjust; computedAt: number }
  /** The job runs (started by this call if it was not the one wanted); the result computed before, if any. */
  | { state: "computing"; progress: AofAdjustProgress; previous: AofAdjust | null }
  /** Out of date, and no job starts (a poker table is open); the result computed before, if any. */
  | { state: "stopped"; previous: AofAdjust | null }
  | { state: "noTable" };

/** (AoF tracker) One message of the `aof-adjust` event. */
export interface AofAdjustEvent extends AofAdjustProgress {
  stake: string;
  players: number;
  finished: boolean;
  /** It ended because it was stopped (`aof_adjust_cancel`, another job asked for, a poker table open): nothing kept. */
  cancelled: boolean;
  error: string | null;
}

/** (AoF tracker) An amount: cents of the stake's currency, and bb of its big blind (`rail_aof::me::Money`). */
export interface AofMoney {
  cents: number;
  bb: number;
}

/** (AoF tracker) A decision judged against the best response to the pool (`rail_aof::me::PoolJudged`). */
export interface AofPoolJudged {
  evJ: number;
  evF: number;
  /** The best response's action (on an exact tie, the table's). */
  best: "J" | "F";
  evLostBb: number;
  /** Worse by more than 0.01 bb. */
  mistake: boolean;
  /** The class flips here: the best response plays it the other way from the table. */
  flip: boolean;
}

/** (AoF tracker) One of our decisions judged against our table (`rail_aof::me::Judged`). */
export interface AofJudged {
  /** For the replayer. */
  handKey: string;
  playedAt: number | null;
  /** The spot: table size and node id. */
  players: number;
  spot: string;
  actor: string;
  class: string;
  action: "J" | "F";
  /** The table's all-in frequency and EVs (bb). */
  freq: number;
  evJ: number;
  evF: number;
  /** How often the table takes the action taken. */
  actionFreq: number;
  evLostBb: number;
  /** Worse by more than 0.01 bb, or an action the table takes under 5% of the time. */
  mistake: boolean;
  /** analyse.mjs's mismatch: an action the table takes under half the time. */
  mismatch: boolean;
  /** Against the pool, where the size has the adjustment's EVs. */
  pool: AofPoolJudged | null;
}

/** (AoF tracker) Sums against the pool (`rail_aof::me::PoolSums`). */
export interface AofPoolSums {
  decisions: number;
  mistakes: number;
  evLostBb: number;
  evLostBb100: number | null;
  /** Decisions in a class that flips at its spot, and of them those played the best response's way. */
  flips: number;
  followed: number;
}

/** (AoF tracker) One spot's sums (`rail_aof::me::SpotSums`); bb/100 over every hand of the report. */
export interface AofSpotSums {
  players: number;
  id: string;
  actor: string;
  decisions: number;
  mistakes: number;
  evLostBb: number;
  evLostBb100: number | null;
  pool: AofPoolSums | null;
}

/** (AoF tracker) Our decisions against our table and the pool (`rail_aof::me::Decisions`). */
export interface AofDecisions {
  /** Hands of ours: the bb/100 are over them. */
  hands: number;
  decisions: number;
  mistakes: number;
  evLostBb: number;
  evLostBb100: number | null;
  mistakesEvLostBb: number;
  /** Counted, not judged: off the 8 bb tree; at a size without a table (heads-up). */
  offTree: number;
  noTable: number;
  /** `null` until `aof_adjust` has kept the pool's EVs for a size. */
  vsPool: AofPoolSums | null;
  vsPoolNotJudged: number;
  /** Every spot of each size with a table, larger size first. */
  spots: AofSpotSums[];
  /** The worst decisions, most EV lost against the table first (150 worst by either judgement). */
  worst: AofJudged[];
  /** Decisions that lost anything, by either judgement. */
  losing: number;
}

/** (AoF tracker) The All-In Fortune (`rail_aof::me::FortuneSums`). */
export interface AofFortuneSums {
  perAllInBb: AofSpread | null;
  /** Our all-in actions times the Fortune per all-in (its mean, low and high). */
  expected: AofMoney | null;
  expectedLow: AofMoney | null;
  expectedHigh: AofMoney | null;
  /** The wins entered by hand; `null` for one table size (a win is the stake's). */
  entered: AofMoney | null;
  entries: number;
  /** The stake's wins entered outside the hands' days (not counted). */
  outsidePeriod: number;
}

/** (AoF tracker) What a run of hands made (`rail_aof::me::Results`); `null`s at a stake GG's table does not list. */
export interface AofResults {
  hands: number;
  /** The hand histories' net, and with each all-in showdown's pots shared by equity (every board). */
  net: AofMoney;
  allInEv: AofMoney;
  /** The net of the hands we went to a showdown with, and of the rest. */
  showdown: AofMoney;
  nonShowdown: AofMoney;
  allIns: number;
  allInShowdowns: number;
  equityExact: number;
  equitySampled: number;
  equityMissing: number;
  /** GG's fixed fee per hand dealt, and times the hands (not in the hand history). */
  feePerHand: AofMoney | null;
  fees: AofMoney | null;
  fortune: AofFortuneSums;
  /** Hands meeting the AoF Jackpot condition, worth the stake's payout. */
  jackpot: { hits: number; value: AofMoney | null };
  /** One point per all-in showdown, at Settings' bb per point. */
  leaderboard: { points: number; bbPerPoint: number | null; value: AofMoney | null };
  rakebackShare: number | null;
  rakeback: AofMoney | null;
  /** net − fees + entered Fortune + Jackpot: what GG's balance moved by. */
  balance: AofMoney | null;
  afterEverything: {
    /** "With Fortune entered": balance + leaderboard + rakeback. */
    entered: AofMoney | null;
    /** "With Fortune expected": the same with the expected Fortune instead of the entered wins. */
    expected: AofMoney | null;
  };
}

/** (AoF tracker) One session: no gap of 30 minutes or more between its hands. */
export interface AofSession extends AofResults {
  start: number | null;
  end: number | null;
}

/**
 * (AoF tracker) The graph: one point per hand, oldest first, running sums in cents. Colours: winnings green,
 * allInEv yellow, showdown blue, nonShowdown red.
 */
export interface AofSeries {
  playedAt: (number | null)[];
  winnings: number[];
  allInEv: number[];
  showdown: number[];
  nonShowdown: number[];
}

/** (AoF tracker) Where the judgement against the pool comes from at one size (`aof::PoolEvsState`). */
export type AofPoolEvsState =
  | { state: "ready"; computedAt: number }
  /** Hands arrived since `aof_adjust` kept it: still used until it is computed again. */
  | { state: "stale"; computedAt: number }
  /** Run `aof_adjust` for this size. */
  | { state: "missing" }
  | { state: "noTable" };

/** (AoF tracker) Our play and what we made at a stake (`aof_me`). */
export interface AofMe {
  stake: string;
  stakeId: string | null;
  stakeLabel: string | null;
  currency: string;
  /** Settings' tier the rewards are counted at. */
  tier: string;
  sizes: { players: number; table: AofTableRef | null; pool: AofPoolEvsState }[];
  /** All-in showdowns, of them all-in EVs read from the cache and computed by this call. */
  equity: { hands: number; cached: number; computed: number };
  /** The size asked for; `null`: every size. */
  players: number | null;
  /** Cents: the bb are of it. */
  bigBlind: number;
  decisions: AofDecisions;
  results: AofResults;
  sessions: AofSession[];
  series: AofSeries;
}

/** A Fortune win entered by hand: the app's (`aof::FortuneDto`, a local id) or the account's (`aof_fortune`, a uuid). */
export interface AofFortune {
  id: number | string;
  /** Ms, the time as printed (like a hand's time); a date alone is its midnight. */
  wonAt: number;
  /** Cents of `currency`. */
  amount: number;
  currency: string;
  stake: string | null;
  note: string | null;
  createdAt: number;
}
