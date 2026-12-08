/**
 * Where the All-in or Fold tracker's answers come from (`AofTracker`: Pool,
 * Adjust, Me; docs/AOF-SYNC.md S4), as `../source.ts` is for the Tables view:
 *
 *   - the desktop app: its `aof_*` commands over the store
 *     (`app/src/lib/aofTrackerSource.ts`); the adjustment is a job on the
 *     app's own threads, heard through the `aof-adjust` event;
 *   - the web: `aof_hands`, `aof_tables` and `aof_fortune` under RLS, the
 *     answers from the WebAssembly core in a worker, the adjustment cached
 *     in the browser (`web/src/lib/aof/trackerSource.ts`).
 *
 * Both answer with `rail_aof::tracker`'s JSON (`types.ts`), so the two give
 * the same numbers on the same hands. A rejection is a sentence for the
 * screen (an `Error`'s message, or a string).
 */
import type { PhfHand } from "../../model/phf";
import type {
  AofAdjustAnswer,
  AofAdjustEvent,
  AofConfig,
  AofFortune,
  AofJudged,
  AofMe,
  AofPool,
  AofSettings,
  AofStakeHands,
} from "./types";

/** A table set the stake menu knows of: whether a stake has a table at a size, and the tier of the one used. */
export interface AofTrackerTableSet {
  kind: string;
  stake: string | null;
  players: number | null;
  /** The Ocean Rewards tier it was solved for (its label); `null` without one. */
  tier: string | null;
  /** The set the tracker uses for its stake and size. */
  used: boolean;
}

/** What the tracker's shell shows: the hands per stake and size, and the tables. */
export interface AofTrackerStatus {
  hands: number;
  stakes: AofStakeHands[];
  tableSets: AofTrackerTableSet[];
}

export interface AofTrackerSource {
  /** The pool at a stake (its key) and table size (4 or 3). */
  pool(stake: string, players: number): Promise<AofPool>;
  /**
   * The adjustment at a stake and size: the result when it is up to date,
   * else the job's progress (asking starts it, and stops the job of another
   * key). Its progress and its end come through {@link onAdjust}.
   */
  adjust(stake: string, players: number): Promise<AofAdjustAnswer>;
  onAdjust(listener: (event: AofAdjustEvent) => void): () => void;
  /** Stop the job wanted (the screen closed, a poker table opened); it keeps nothing. */
  adjustCancel(): Promise<unknown>;
  /** Our play and results at a stake, of one table size or every size (`null`). */
  me(stake: string, players: number | null): Promise<AofMe>;
  /** Every one of our decisions at one spot, in the order played. */
  spotDecisions(stake: string, players: number, spot: string): Promise<AofJudged[]>;
  /** GG's stakes and tiers, and the tier and leaderboard value the results are counted at. */
  config(): Promise<[AofConfig, AofSettings]>;
  /** One hand for the replayer (PHF, or its JSON text); `null` when it is not kept. */
  hand(handKey: string): Promise<PhfHand | string | null>;
  /** The Fortune wins entered, of one stake or all, newest first. */
  fortuneList(stake: string | null): Promise<AofFortune[]>;
  fortuneAdd(wonAt: number, amount: number, stake: string, note: string | null): Promise<unknown>;
  fortuneDelete(row: AofFortune): Promise<unknown>;
}

/** An error as the screen shows it. */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
