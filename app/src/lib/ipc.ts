/**
 * The Rust commands, typed. Each type mirrors a `#[derive(Serialize)]` struct
 * in `src-tauri/src/commands.rs` or `dev.rs` (camelCase on both sides).
 */
import type {
  Shown,
  StatDefinition,
  StatGroup as DefinitionGroup,
  StatText,
  StatTone,
  StatUnit,
} from "@rail/ui/model/stats";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";

import type { Locale } from "../i18n/types";

export type Theme = "system" | "dark" | "light";

/** `settings::Density` (R2.8). */
export type Density = "comfortable" | "compact";

export interface Settings {
  version: number;
  theme: Theme;
  /** R2.8: lists and tables. */
  density: Density;
  /** R2.8: the window's and the tray's language. */
  locale: Locale;
  startAtLogin: boolean;
  /** The first-run screen was finished or skipped (R1.4). */
  firstRunDone: boolean;
  /** Settings, Updates: look for a newer Rail by itself (`updates.rs`). */
  checkForUpdates: boolean;
  /** (AoF tracker) Read and saved through `aof_settings` / `aof_set_settings` (admins only). */
  aof: AofSettings;
}

/** `updates::Stage`: which update step failed. */
export type UpdateStage = "check" | "download" | "install";

/** `updates::FailKind`. */
export type UpdateFailKind = "network" | "noRelease" | "noBuild" | "signature" | "other";

/** `updates::Phase`: where the update stands. */
export type UpdatePhase =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "upToDate" }
  | { state: "available"; version: string; notes: string | null; dateMs: number | null }
  | { state: "downloading"; version: string; downloaded: number; total: number | null }
  | { state: "ready"; version: string; notes: string | null }
  | { state: "installing"; version: string }
  | { state: "failed"; stage: UpdateStage; kind: UpdateFailKind; reason: string; version: string | null };

/** `updates::InstallBlocker`: why this copy cannot install an update itself. */
export type UpdateInstallBlocker = "devBuild" | "readOnlyLocation";

/** `updates::UpdateStatus`. */
export interface UpdateStatus {
  /** This build's version. */
  current: string;
  phase: UpdatePhase;
  /** The last check that got an answer, ms since the epoch. */
  lastCheckedMs: number | null;
  /** The setting: check by itself. */
  automatic: boolean;
  installBlocker: UpdateInstallBlocker | null;
}

/** `folders::FoundFolder`: a room's default folder found here (R1.4). */
export interface FoundFolder {
  /** `sites.json` id of the room. */
  site: string;
  name: string;
  path: string;
  /** Hand-history files; a lower bound when `complete` is false. */
  files: number;
  complete: boolean;
  /** The newest file's mtime, ms since the epoch. */
  newestMs: number | null;
  /** The folder template was seen on a real install. */
  verified: boolean;
  /** Room file names unknown: files sampled, and how many are the room's. */
  sampleLooked: number | null;
  sampleClaimed: number | null;
  /** Watched already. */
  watched: boolean;
}

/** `folders::RoomLookedFor`. */
export interface RoomLookedFor {
  site: string;
  name: string;
  verified: boolean;
}

/** `folders::Discovery`. */
export interface Discovery {
  os: "macos" | "windows" | null;
  folders: FoundFolder[];
  rooms: RoomLookedFor[];
}

/** `folders::ConfirmedFolder`. */
export interface ConfirmedFolder {
  path: string;
  /** The room it was found for; `null` for a folder added by hand. */
  site: string | null;
}

/** `folders::AddedFolder`. */
export interface AddedFolder {
  path: string;
  id: number;
  /** Files marked as read without importing ("only new hands"). */
  marked: number;
}

export interface CoreInfo {
  coreVersion: string;
  phfSchema: string;
  parsers: string[];
  configVersion: number;
  sites: number | null;
  configError: string | null;
}

export interface AppInfo {
  version: string;
  identifier: string;
  logDir: string | null;
  /** (R6.5) The local store's folder: what removing the local data means. */
  dataDir: string | null;
  settingsFile: string;
  debug: boolean;
}

/** `commands::StoreStatus`: the local store's counts (R1.2). */
export interface StoreStatus {
  path: string;
  /** Set when the store did not open or the counts failed. */
  error: string | null;
  schemaVersion: number;
  hands: number;
  handsToday: number;
  files: number;
  filesWithErrors: number;
  sources: number;
  quarantined: number;
  unsupported: number;
  outbox: number;
}

/** `watch::BackfillDto`: a folder's backfill in progress (R1.6). */
export interface Backfill {
  /** Bytes read and committed of `bytesTotal`. */
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
  /** Hands stored by this backfill. */
  hands: number;
  /** ms since the epoch. */
  startedAt: number;
  /** At the pace so far; `null` until there is a pace to go by. */
  secondsLeft: number | null;
}

/** `watch::WatchSource`: one watched folder (R1.3). */
export interface WatchSource {
  id: number;
  path: string;
  /** Switched on (a disabled folder keeps its hands). */
  enabled: boolean;
  /** The room it is the default folder of (`sites.json` id), if known. */
  site: string | null;
  /** That room's name in `sites.json`. */
  siteName: string | null;
  /** The room chosen by hand: a parser id forced for every file (R1.5). */
  siteOverride: string | null;
  state: "watching" | "polling" | "unavailable" | "error" | "disabled";
  /** Why the folder cannot be read or watched. */
  error: string | null;
  recursive: boolean;
  /** Read by polling only (a network folder). */
  pollOnly: boolean;
  files: number;
  hands: number;
  handsToday: number;
  quarantined: number;
  /** Files whose last read failed. */
  fileErrors: number;
  /** Files ending in a hand that is not complete yet. */
  pending: number;
  /** A backfill in progress (R1.6), when there is one worth showing. */
  backfill: Backfill | null;
  /** ms since the epoch. */
  lastImportAt: number | null;
}

/** `watch::WatchStatus`: the watcher (R1.3). */
export interface WatchStatus {
  running: boolean;
  paused: boolean;
  /** Import threads, and how many may run at once now (R1.6). */
  threads: number;
  threadsAllowed: number;
  /** Set when the watcher is not running, and why. */
  error: string | null;
  sources: WatchSource[];
}

/** `folder_settings::AddedFolder`: a folder added by hand (R1.5). */
export interface AddedOneFolder {
  id: number;
  path: string;
  marked: number;
}

/** `folder_settings::FolderMoved`: what a new path did to a folder's files. */
export interface FolderMoved {
  /** Found again under the new path: they continue from their offsets. */
  moved: number;
  /** Files of the new folder read before: they keep their own offsets. */
  adopted: number;
  /** Not in the new folder: their hands stay, without a folder. */
  detached: number;
  /** Marked as read ("only new hands"). */
  marked: number;
}

/** `folder_settings::RoomChoice`: a room a folder can be set to. */
export interface RoomChoice {
  /** The parser id (`sources.site_override`). */
  parser: string;
  name: string;
}

/** `folder_settings::RefusedHand`: one refused hand (`quarantine.rs`). */
export interface RefusedHand {
  id: number;
  file: string;
  stage: string;
  /** The machine reason code (`chip-mismatch`, ...). */
  reason: string;
  message: string;
  detectedSite: string | null;
  /** The room's name for `detectedSite` ("WePlay"), when a parser recognised it. */
  siteName: string | null;
  /** When the hand was played, as its header wrote it; `null` when unreadable. */
  handTime: HandTime | null;
  /** The version of the parser that refused it (`0`: none did). */
  parserVersion: string;
  /** ms since the epoch. */
  lastSeen: number;
}

/** `hand_time::HandTime`: a refused hand's date and time on the room's own clock. */
export interface HandTime {
  /** `YYYY-MM-DDTHH:MM`, as the room wrote it (not converted). */
  at: string;
  /** The zone the header names ("UTC", "ET"), if any. */
  zone: string | null;
}

/** `quarantine::Retryable`: refused by an older parser version (R1.6). */
export interface Retryable {
  hands: number;
  files: number;
}

/** `quarantine::QuarantineSummary`: refused hands per reason (R1.6). */
export interface QuarantineSummary {
  reasons: { reason: string; count: number }[];
  total: number;
  retryable: Retryable;
}

/** `quarantine::QuarantineList`: one page of refused hands. */
export interface QuarantineList {
  entries: RefusedHand[];
  /** More match than are listed (after this page). */
  truncated: boolean;
  /** How many match the filter, on every page. */
  total: number;
}

/** `dev::ConvertSummary`; debug builds only. */
export interface ConvertSummary {
  fileName: string;
  bytes: number;
  encoding: string;
  problem: string | null;
  detected: [parser: string, permille: number] | null;
  hands: number;
  refused: number;
  byParser: [parser: string, hands: number][];
  firstRefusals: string[];
  unrecognized: boolean;
  error: string | null;
  millis: number;
}

/** `rail_sync::auth::Notice`: something to tell the user once (R1.7). */
export type AccountNotice =
  | "cancelled"
  | "timedOut"
  | "notInProgress"
  | "invalidLink"
  | "linkRejected"
  | "offline"
  | "sessionEnded"
  | "keychainUnavailable"
  | "signedOutLocally"
  | "browserFailed";

/** `rail_sync::worker::SyncPhase`: what sync is doing (R1.9). */
export type SyncPhase =
  | { state: "starting" }
  /** No account signed in: hands stay on this computer. */
  | { state: "signedOut" }
  | { state: "paused" }
  /** Signed in as another account than the one this computer's hands sync to. */
  | { state: "accountMismatch"; ownerEmail: string | null; email: string; localHands: number }
  /** The user kept this computer's hands apart from the signed-in account. */
  | { state: "declined"; ownerEmail: string | null; email: string; localHands: number }
  | { state: "syncing" }
  | { state: "upToDate" }
  /** Not an error: the server cannot be reached; retried by itself. */
  | { state: "offline"; retryAtMs: number }
  | { state: "rateLimited"; retryAtMs: number }
  | { state: "failed"; message: string; retryAtMs: number }
  /** (R6.4) The account's plan does not include desktop sync; hands wait, unsent. */
  | { state: "planRequired"; feature: string }
  /** (Free tier) Today's hands are synced (`cap` a UTC day); the rest goes after `resetsAtMs`. */
  | { state: "dailyCap"; cap: number | null; resetsAtMs: number }
  /** (Free tier) The web library is full (`cap` hands); nothing more is sent until it has room. */
  | { state: "libraryFull"; cap: number | null };

/** (R6.4) `rail_sync::entitlements::Features`. */
export interface PlanFeatures {
  desktopSync: boolean;
  hud: boolean;
  reportsFull: boolean;
  analysis: boolean;
  learn: boolean;
  /** (Free tier) Every solver flop (Free: a few a day). */
  solverUnlimited: boolean;
  nodelock: boolean;
}

/** (R6.4) A Pro feature of the app. */
export type PlanFeature = keyof PlanFeatures;

/** (R6.4) `rail_sync::entitlements::Effective`: what the app may use now, and why. */
export interface EffectivePlan {
  /** `open`: enforcement off (or never heard of) - everything is available. */
  plan: "open" | "pro" | "free";
  reason: "enforcementUnknown" | "notEnforced" | "signedOut" | "notChecked" | "pro" | "free" | "graceExpired";
  enforcement: "unknown" | "off" | "on";
  features: PlanFeatures;
  /** Pro holds offline until then (ms). */
  proUntilMs: number | null;
  checkedAtMs: number | null;
}

/** (R6.4) `entitlements::EntitlementsDto`. */
export interface EntitlementsStatus {
  effective: EffectivePlan;
  check: { attemptedAtMs: number | null; succeededAtMs: number | null; failing: boolean };
  handsStored: number | null;
  handCap: number | null;
  serverReason: string | null;
  /** An admin's grant on this account (Pro, no subscription) and its end (ISO; null: no end). */
  granted: boolean;
  grantedUntil: string | null;
  offlineGraceDays: number | null;
  /** (Free tier) The day's caps (null: unlimited or not known) and usage, from the account's last answer. */
  dailyHandCap: number | null;
  handsToday: number | null;
  dailyFlopCap: number | null;
  /** Today's solver flops (canonical keys, `Ks7d2c`), while the day lasts. */
  flopsToday: string[];
  /** When the day's counts start again (00:00 UTC, ms). */
  dayResetsAtMs: number | null;
  /** "See Pro": the web's pricing page. */
  upgradeUrl: string;
}

/** (Free tier) `entitlements::FlopGate`: may a flop's strategy show? */
export interface FlopGate {
  /** `offline`: a new flop, and the server cannot be reached to count it. */
  verdict: "open" | "refused" | "signIn" | "offline";
  flop: string;
  flops: string[];
  cap: number | null;
  resetsAtMs: number | null;
}

/** `rail_sync::worker::SyncStatus`. */
export interface SyncStatus {
  phase: SyncPhase;
  paused: boolean;
  /** Hands waiting to be sent; `live` of them queued in the last minutes. */
  outbox: number;
  live: number;
  retrying: number;
  /** "Syncing `sent` of `total`", since the outbox was last empty. */
  sent: number;
  total: number;
  /** Hands the server refused, per reason code. */
  rejected: { reason: string; count: number }[];
  pulled: number;
  pullSkipped: number;
  lastSyncAt: number | null;
  handsPerSecond: number | null;
  bytesPerSecond: number | null;
  /** The cap chosen for a large backlog, and the one in force now (bytes/s). */
  cap: number | null;
  capNow: number | null;
  tablesOpen: boolean;
  /** Hands the server still has to delete for a "delete every hand" asked here. */
  deleting: number | null;
  /** (AoF sync S2) All-in or Fold hands waiting to be sent, and pulled since the app started (not in `outbox` / `pulled`). */
  aofOutbox: number;
  aofPulled: number;
}

/** (R6.5) The web pages the app opens (`account::web_page_path`). */
/** (AoF tracker) `admin-aof`: the web's equilibrium tables, where a missing stake is solved. */
export type WebPage = "your-data" | "delete-account" | "privacy" | "admin-aof";

/** The account's public name (`my_profile()`): chosen once; `provisional` until then. */
export interface AccountProfile {
  username: string;
  provisional: boolean;
  /** `member`, `moderator` or `admin` (AoF tracker: the admin gate); `null` from an older server. */
  role: string | null;
  /** Set only while a ban lasts (ISO time). */
  bannedUntil: string | null;
  /** (AoF access) The server's rule at the call: an admin, or Pro now and approved by an admin. */
  aofAccess: boolean;
  /** When the Pro that access rests on ends (UTC ISO); `null`: no end known, or an admin. */
  aofAccessUntil: string | null;
}

/** (AoF tracker) The answer of every `aof_*` command to an account without AoF access. */
export const AOF_NOT_ALLOWED = "notAllowed";

/** (AoF tracker) A download of the tables (`aof::DownloadInfo`). */
export interface AofDownloadInfo {
  running: boolean;
  /** When the last one ended (Unix ms), and why it failed if it did. */
  endedAtMs: number | null;
  error: string | null;
}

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

/** (AoF tracker) A kept table set or rewards summary, without its document (`aof::TableSetDto`). */
export interface AofTableSet {
  id: string;
  kind: "table" | "rewards";
  label: string;
  /** The stake key; `null` without a stake. */
  stake: string | null;
  /** A table set's size (3 or 4); `null` for rewards. */
  players: number | null;
  bytes: number;
  updatedAt: number;
  fetchedAt: number;
  /** The Ocean Rewards tier a table set was solved for (its label); `null` for rewards or when it says none. */
  tier: string | null;
  /** The set the screen uses for its stake and size (the tier nearest Settings', then the newest). */
  used: boolean;
}

/** (AoF tracker) What the AoF screen's shell shows (`aof_status`). */
export interface AofStatus {
  hands: number;
  decisions: number;
  onTree: number;
  /** When the AF hands an older build kept in Hands were moved out (ms); `null` until then. */
  movedAt: number | null;
  stakes: AofStakeHands[];
  tableSets: AofTableSet[];
  /** When the tables were last stored (ms), if ever. */
  tablesFetchedAt: number | null;
  download: AofDownloadInfo;
}

/**
 * (All-in or Fold, the Tables tab) A row of the shared view without its document (`aof::AofViewRowDto`): the
 * web's `aofRows` row, camelCase; `lib/aofSource.ts` reads it with `@rail/ui/aof/document`'s `readRow`.
 */
export interface AofViewRow {
  id: string;
  kind: string;
  label: string;
  /** UTC ISO. */
  updatedAt: string;
  players: number | null;
  source: string | null;
  /** `game.stake` as served. */
  stake: unknown;
  /** A jackpot grid point's `jackpotGrid` (`{ base, poolUsd }`); `null` for every other row. */
  grid: unknown;
}

/** (AoF tracker) What a download did (`aof_tables_download`). */
export interface AofDownload {
  stored: string[];
  dropped: { id: string; error: string }[];
  removed: string[];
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

/** (AoF tracker) A Fortune win entered by hand (`aof::FortuneDto`). */
export interface AofFortune {
  id: number;
  /** Ms, the time as printed (like a hand's time); a date alone is its midnight. */
  wonAt: number;
  /** Cents of `currency`. */
  amount: number;
  currency: string;
  stake: string | null;
  note: string | null;
  createdAt: number;
}

/** `rail_sync::auth::AccountStatus`: the desktop account (R1.7). */
export type AccountStatus =
  /** This build has no account service: Rail works on this computer only. */
  | { state: "notConfigured" }
  | { state: "signedOut"; notice: AccountNotice | null }
  /** Waiting for the browser; `url` is the page, to open again. */
  | { state: "signingIn"; url: string; secondsLeft: number; notice: AccountNotice | null }
  /** `online`: the last refresh reached the server. */
  | { state: "signedIn"; email: string; userId: string; online: boolean; notice: AccountNotice | null };

/** `stats::StatsStatusDto`: the background statistics pass (R2.3). */
export interface StatsStatus {
  activity:
    | "idle"
    | "rebuilding"
    | "indexing"
    | "counting"
    | "computing"
    | "recomputing-ev"
    | "paused-backfill"
    | "paused-tables"
    | "stopped";
  /** A recompute's rows job in progress (R2.11): hands done, of hands to do... */
  rebuildDone: number | null;
  rebuildTotal: number | null;
  /** ...which job... */
  rebuildJob: "rows" | "segments" | null;
  /** ...and whether it fills a store that had no statistics (the screens grow as it goes). */
  rebuildFills: boolean;
  /** A recompute's EV job in progress: hands evaluated, of hands to do. */
  evRecomputeDone: number | null;
  evRecomputeTotal: number | null;
  /** Hands waiting for their all-in EV. */
  evPending: number;
  /** Hands whose opponents are not indexed yet (R2.7c). */
  playersUnindexed: number;
  /** EV rows computed since the app started, and the time it took. */
  evComputed: number;
  evMillis: number;
  lastError: string | null;
}

/* ------------------------------------------------------- Hands (R2.7a) - */

/**
 * The Hands screen's shapes (`hands::FilterDto`, `HandRowDto`, `FacetsDto`)
 * are the shared screen's since R4.5b (`@rail/ui/hands/model`): the store's
 * DTOs, with the web-only fields optional.
 */
export type {
  FacetCount,
  HandFacets,
  HandFilter,
  HandRow,
  PlayerRef,
  SiteFacet,
  StakeFacet,
} from "@rail/ui/hands/model";
import type { FacetCount, HandFacets, HandFilter, HandRow } from "@rail/ui/hands/model";
/** The hands' kinds of game (`cash`, `tournament`): not the Players screen's `GameKind`. */
import type { GameKind as HandsGameKind } from "@rail/ui/hands/gameKind";

/** `hands::CursorDto`: where the next page starts. */
export interface HandCursor {
  playedAt: string;
  handKey: string;
  /** Another order than the newest first: the rows read so far. */
  offset?: number;
}

export interface HandPage {
  rows: HandRow[];
  next: HandCursor | null;
}

export interface HandAnnotations {
  note: string | null;
  tags: string[];
}

/** A hand list's "Mark" menu (`hands_marks`): the tags in use, the most used first, and the chosen hands' own. */
export interface HandMarks {
  known: string[];
  hands: { handKey: string; tags: string[] }[];
}

export interface SavedFilter {
  id: number;
  name: string;
  /** The filter as saved (JSON of `HandFilter`). */
  filter: string;
}

/* ------------------------------------------------ Today, Reports (R2.7b) - */

/**
 * The Reports screen's shapes (`reports::UnitsDto`, `GroupDto`, `BucketDto`,
 * `GraphDto`, `ReportDto`, `BreakdownsDto`) are the shared screen's since
 * R4.5c (`@rail/ui/reports/model`).
 */
export type { Breakdowns, Graph, GraphBucket, Report, StatGroup, Units } from "@rail/ui/reports/model";
import type { Breakdowns, Report, StatGroup, Units } from "@rail/ui/reports/model";
import type {
  CheckerExample,
  CheckerExampleQuery,
  CheckerFilters,
  CheckerSums,
  PoolFilters,
  PoolSums,
} from "@rail/ui/analytics/model";

/** `reports::SessionDto`: the latest session. */
/** One kind of game's latest session, as Live's switch sees it. */
export interface KindSide {
  hands: number;
  current: boolean;
}

/** What Live reads: the kind shown, both kinds' sides, and the shown kind's session. */
export interface Today {
  kind: HandsGameKind;
  kinds: Record<HandsGameKind, KindSide>;
  session: Session | null;
}

export interface Session {
  startedAt: string;
  endedAt: string;
  /** The newest hand is within the session gap of now. */
  current: boolean;
  gapMinutes: number;
  hands: number;
  tables: number | null;
  net: number | null;
  netBbMilli: number | null;
  units: Units;
  /** Every definition over the session, in `statDefinitions()`' order. */
  stats: Shown[];
  biggestPots: HandRow[];
}

/* ------------------------------------------------------ Players (R2.7c) - */

/**
 * The Players screen's shapes (`players::*Dto`) are the shared screen's since
 * R4.5c (`@rail/ui/players/model`).
 */
export { PLAYER_COLOURS } from "@rail/ui/players/model";
export type {
  GameKind,
  PlayerColour,
  PlayerList,
  PlayerNotes,
  PlayerProfile,
  PlayerQuery,
  PlayerRow,
  PlayerSeen,
  PlayerSite,
  StakeSample,
  Together,
} from "@rail/ui/players/model";
import type {
  GameKind,
  PlayerColour,
  PlayerList,
  PlayerNotes,
  PlayerProfile,
  PlayerQuery,
  PlayerSeen,
  PlayerSite,
} from "@rail/ui/players/model";

/** The screens with saved filters. */
export type FilterScreen = "hands" | "reports";

/* ------------------------------------------------- The HUD (R3.2, R3.8) - */

/* ------------------------------------------------ The HUD editor (R3.9) - */

/** `rail_hud::design::GameFormat`: what a design is assigned by. `mtt`: tournaments and sit-and-gos. */
export type GameFormat = "cash" | "mtt" | "spin";

/** A colour band as a design overrides it (`rail_config::stats::Band`). */
export interface DesignBand {
  below?: number;
  tone: StatTone;
}

/** `design::StackWhen`: a cell shown only at these stack depths (whole big blinds). */
export interface StackWhen {
  belowBb?: number;
  atLeastBb?: number;
}

/** `design::Cell`: a statistic in a slot of the panel's grid. */
export interface DesignCell {
  stat: string;
  when?: StackWhen;
}

/** `design::StatOverride`: the user's layer over a definition, by id. */
export interface StatOverride {
  bands?: DesignBand[];
  decimals?: number;
  minSample?: number;
}

/** `design::PopupSection`. */
export interface PopupSection {
  group?: DefinitionGroup;
  title?: string;
  stats: string[];
}

/**
 * `design::HudDesign`: what a panel and its popup show. The panel is a grid
 * of `rows` x `columns` slots, row by row; `null` is an empty slot (blank
 * at the table). Fewer slots than the grid: the rest are empty.
 */
export interface HudDesign {
  version: number;
  name: string;
  preset?: string;
  format: GameFormat;
  columns: number;
  rows: number;
  cells: (DesignCell | null)[];
  overrides?: Record<string, StatOverride>;
  popup: PopupSection[];
  legend: boolean;
  playerLabels: boolean;
  maxColourThresholds: number | null;
}

/** `design::Problem`: what a design cannot do, anywhere or on a room. */
export type DesignProblem =
  | { code: "version" | "nameTooLong" | "noCells" | "tooManyCells" | "columns" | "tooManyPopup" | "titleTooLong" }
  | { code: "labels" | "roomNotAllowed" }
  | {
      code:
        | "unknownStat"
        | "duplicateStat"
        | "heroOnlyStat"
        | "moneyStat"
        | "badWhen"
        | "badBands"
        | "badDecimals"
        | "badSample"
        | "cardSplit"
        | "gameStateSwitching";
      stat: string;
    }
  | { code: "colourThresholds"; stat: string; count: number; max: number };

/** `sites.json` `hud.restrictions` (`rail_config::model::HudRestrictions`). */
export interface HudRestrictions {
  ownHandsOnly: boolean;
  rawCountsOnly: boolean;
  maxColourThresholds: number | null;
  noCardSplitStats: boolean;
  noGameStateSwitching: boolean;
  noTendencySwitching: boolean;
  noPlayerLabels: boolean;
  noHandCharts: boolean;
  noGraphs: boolean;
  noHandInPlay: boolean;
  noOverlapTableGraphics: boolean;
}

/** `hud_editor::RoomDto`: a room whose HUD is allowed. */
export interface HudRoom {
  id: string;
  name: string;
  restrictions: HudRestrictions;
}

/** `hud_editor::StatDto`: a statistic a design may name. */
export interface HudStat {
  id: string;
  label: StatText;
  name: StatText;
  description: StatText;
  group: DefinitionGroup;
  unit: StatUnit;
  decimals: number;
  minSample: number;
  bands: DesignBand[];
  hud: "panel" | "popup" | "none";
  custom: boolean;
  cardSplit: boolean;
  heroOnly: boolean;
  money: boolean;
}

export interface HudPreset {
  id: string;
  name: StatText;
  description: StatText;
  design: HudDesign;
}

export interface HudUserDesign {
  id: string;
  design: HudDesign;
  updatedAt: number;
}

/** `hud_editor::CheckDto`. */
export interface HudCheck {
  problems: DesignProblem[];
  rooms: Record<string, DesignProblem[]>;
}

export interface HudAssignment {
  site: string;
  size: number | null;
  format: GameFormat | null;
  layout: string;
  refused: Record<string, DesignProblem[]>;
}

export interface HudResolved {
  site: string;
  size: number | null;
  format: GameFormat;
  layout: string;
  assigned: boolean;
}

/** `hud_editor::EditorStateDto`. */
export interface HudEditorState {
  presets: HudPreset[];
  defaults: Record<GameFormat, string>;
  designs: HudUserDesign[];
  assignments: HudAssignment[];
  resolved: HudResolved[];
  rooms: HudRoom[];
  stats: HudStat[];
  checks: Record<string, HudCheck>;
  positions: { site: string; size: number; panels: number }[];
  roomSettings: { site: string; preferredSeat: boolean | null }[];
  limits: {
    maxCells: number;
    maxColumns: number;
    maxRows: number;
    maxDecimals: number;
    maxPopupSections: number;
    maxPopupStats: number;
  };
}

export interface HudSaved {
  id: string | null;
  problems: DesignProblem[];
  refused: Record<string, DesignProblem[]>;
}

export interface HudAssigned {
  ok: boolean;
  refused: Record<string, DesignProblem[]>;
}

export interface PreviewRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One thing the HUD's renderer paints (`rail_hud::scene::Item`). */
export type PreviewItem =
  | { kind: "fill"; rect: PreviewRect; radius: number; color: [number, number, number, number] }
  | {
      kind: "text";
      rect: PreviewRect;
      text: string;
      px: number;
      color: [number, number, number, number];
      bold: boolean;
      align: "center";
    };

/** `hud_editor::PreviewDto`. */
export interface HudPreview {
  width: number;
  height: number;
  size: number;
  plates: PreviewRect[];
  board: PreviewRect;
  heroSlot: number;
  items: PreviewItem[];
  panels: {
    slot: number;
    rect: PreviewRect;
    stats: string[];
    /** Where each statistic is drawn (a click there opens its settings). */
    cells: { stat: string; rect: PreviewRect }[];
    placedByUser: boolean;
    stackBb: number;
  }[];
  legend: PreviewRect | null;
  problems: DesignProblem[];
}

/** `rail_hud_ipc::protocol::RefusalReason`: why compliance mode refused a window (R3.2, R3.10). */
export type RefusalReason = "prohibited" | "unknown" | "not-a-room" | "unknown-site";

/** `hud::TableDto` (R3.10): a table the HUD is attached to. */
export interface HudTable {
  site: string;
  window: number;
  /** The table's name from the window's title. */
  table: string | null;
  /** No hand of this table yet. */
  waiting: boolean;
}

/** `hud::RefusedDto` (R3.10): a window that looked like a table, refused, still open. */
export interface HudRefused {
  site: string;
  window: number;
  table: string | null;
  reason: RefusalReason;
}

/** `hud::HudStatusDto`, the part the window reads: the HUD process and its tables. */
export interface HudStatus {
  /** `off`, `not-installed`, `starting`, `running`, `backoff`, `stopped`; (R6.4) `locked`: the plan does not include the HUD. */
  phase: string;
  /** Why the HUD is off (`off` only). */
  error: string | null;
  tablesOpen: number;
  tablesWaiting: number;
  /** (R3.10) The tables attached. */
  tables: HudTable[];
  /** (R3.10) The windows compliance mode refused. */
  refused: HudRefused[];
  /** (R3.10) The HUD's policy has the remote room list merged in. */
  remotePolicy: boolean;
  /**
   * (R3.11) A system permission the HUD needs to find tables and does not
   * have: `accessibility` on macOS (window titles) - only when granting it
   * would find tables now (a supported client runs, or the simulator's
   * test entry is on). `null`: none missing, or nothing to gain.
   */
  permissionNeeded: string | null;
  /** (R3.11) Missing, but no supported poker client runs: say so, ask nothing. */
  permissionDeferred: string | null;
  /** (T3, T5) Table tiling as the HUD last said; `null`: not since it connected. */
  tiling: TilingStatus | null;
}

/** `rail_hud_ipc::protocol::ScreenRect`: physical pixels, the primary monitor's top-left the origin. */
export interface ScreenRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `rail_hud_ipc::protocol::MonitorInfo` (T5): a monitor as tiling sees it. */
export interface MonitorInfo {
  /** Its place in the order layouts name monitors: 0 the primary, then left to right. */
  index: number;
  primary: boolean;
  bounds: ScreenRect;
  /** Without the taskbar, menu bar or Dock. */
  workArea: ScreenRect;
  scalePermille: number;
}

/** `rail_hud_ipc::protocol::TiledTable` (T5): a table tiling manages, at its outer rect (frame included). */
export interface TiledTable {
  site: string;
  table?: string | null;
  rect: ScreenRect;
  /** `MonitorInfo.index`. */
  monitor: number;
  /** Shares its slot with another table. */
  stacked?: boolean;
  /** Moved by hand: left where it is until "Re-tile". */
  pinned?: boolean;
}

/** `hud::TilingStatusDto` (T3, T5): what the HUD last said about tiling. */
export interface TilingStatus {
  enabled: boolean;
  tables: number;
  /** `auto` or a user layout's id; `null` while off or before a table. */
  layout: string | null;
  monitors: MonitorInfo[];
  windows: TiledTable[];
}

/** `rail_hud_ipc::settings::SlotRect`: thousandths of a monitor's work area. */
export interface SlotRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `rail_hud_ipc::settings::Slot`. */
export interface TilingSlot {
  id: string;
  monitor: number;
  rect: SlotRect;
  /** (T7) `action`: an Action Required slot; `other`: a newer build's kind (never given a table). */
  kind: "play" | "lobby" | "action" | "other";
  rooms: string[] | null;
  stack: boolean;
}

/** `rail_hud_ipc::settings::AutoSwitch`. */
export interface AutoSwitch {
  minTables: number;
  layoutId: string;
}

/** `rail_hud_ipc::settings::Layout`: a user layout. */
export interface TilingLayout {
  id: string;
  name: string;
  slots: TilingSlot[];
  autoSwitch: AutoSwitch[];
}

/** `rail_hud_ipc::settings::LayoutRef`. */
export type LayoutRef = { kind: "auto" } | { kind: "custom"; id: string };

/** `rail_hud_ipc::settings::TilingSettings` (T3). */
export interface TilingSettings {
  enabled: boolean;
  active: LayoutRef;
  layouts: TilingLayout[];
  autoSwitch: AutoSwitch[];
  closeGaps: boolean;
  /** A room not listed is on. */
  perRoom: Record<string, boolean>;
  /** (T7) The global hotkeys; none by default. Absent from an older build's row. */
  hotkeys?: HotkeyBinding[];
}

/**
 * `rail_hud_ipc::hotkeys::HotkeyAction` (T7): what a global hotkey does.
 * A newer build's action reads as `unknown` on the Rust side.
 */
export type HotkeyAction = "retile" | "nextLayout" | "previousLayout" | "toggleTiling" | "rollRng" | "toggleRng" | "unknown";

/** `rail_hud_ipc::hotkeys::HotkeyBinding`: `keys` as `Ctrl+Alt+Shift+Super+KeyR` (modifiers in that order, then a `KeyboardEvent.code`). */
export interface HotkeyBinding {
  action: HotkeyAction;
  keys: string;
}

/** `hotkeys::HotkeyStatusDto` (T7): a binding and how it stands with the system. */
export interface HotkeyStatus {
  action: HotkeyAction;
  keys: string;
  /** `taken`: another program holds the keys; `failed`: the system refused them; `paused`: while a key is recorded. */
  state: "active" | "taken" | "failed" | "paused";
}

/**
 * `rail_hud_ipc::settings::RngSettings`: the RNG box's switch (2026-11-16)
 * and its look and place (2026-11-17). Sizes are points; colours `#rrggbb`,
 * absent: the theme's; no position: the primary monitor's top-right corner.
 */
export interface RngSettings {
  enabled: boolean;
  /** The box, `RNG_BOX_MIN` - `RNG_BOX_MAX`. */
  width: number;
  height: number;
  /** The number, `RNG_NUMBER_MIN` - `RNG_NUMBER_MAX`. */
  numberSize: number;
  background?: string | null;
  color?: string | null;
  /** The box's top-left corner on the screen, points. */
  position?: { x: number; y: number } | null;
  /** Locked: not dragged or resized (a click still rolls). */
  locked: boolean;
  /** (#452) Shown with no poker table open too; off: only while the HUD sees a table. Absent from an older Rail: off. */
  always?: boolean;
}

/** The bounds `rail_hud_ipc::settings` checks (`RNG_BOX_*`, `RNG_NUMBER_*`). */
export const RNG_BOX = { min: 32, max: 480, initial: 56 } as const;
export const RNG_NUMBER = { min: 10, max: 320, initial: 20 } as const;

/** `rng_box::RngFrame`: the box's place and size now, points. */
export interface RngFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `rail_config::model::SiteKind`. */
export type SiteKind = "room" | "network" | "format";

/** `policy::RoomPolicyDto` (R3.10): one entry's HUD policy. */
export interface RoomPolicy {
  id: string;
  name: string;
  kind: SiteKind;
  /** `true` allowed, `false` prohibited, `null` unknown (which counts as no). */
  allowed: boolean | null;
  /** Compliance mode's decision: a room, allowed. */
  permitted: boolean;
  /** The room's own page the policy was read from (or a note in Rail's repository). */
  source: string | null;
  /** `YYYY-MM-DD`. */
  checkedAt: string | null;
  notes: string;
  restrictions: HudRestrictions | null;
  /** An update of the room list made it stricter than this version's own copy. */
  stricterThanShipped: boolean;
  /** (T5) The client is closed. */
  closed: boolean;
  /** (T0, T5) Table tiling's policy, separate from the HUD's. */
  tiling: ToolPolicy;
  /** (T7) The Action Required slot's: `permitted` only with tiling allowed and a turn signal for this system. */
  actionSlot: ToolPolicy;
}

/** `policy::ToolPolicyDto` (T5): a room's word on tiling or the RNG, decided on the Rust side. */
export interface ToolPolicy {
  allowed: boolean | null;
  /** A room, allowed: what the HUD acts on. */
  permitted: boolean;
  /** Prohibited until the room approves Rail (Winamax). */
  needsApproval: boolean;
}

/** `rail_sync::policy::Outcome`: how the last look for a new room list went. */
export type PolicyOutcome =
  | { kind: "updated" }
  | { kind: "current" }
  | { kind: "refused"; error: string }
  | { kind: "failed"; error: string };

/** `policy::PolicyDto` (R3.10): the room list in force. */
export interface HudPolicy {
  rooms: RoomPolicy[];
  /** An update from the web is merged in (else: this version's own list). */
  remote: boolean;
  url: string | null;
  /** When the update in force was downloaded, Unix seconds. */
  fetchedAt: number | null;
  lastCheck: { at: number; outcome: PolicyOutcome } | null;
  /** What the update would have loosened and was not taken, one line each. */
  notes: string[];
}

/** `popup::PopupRules`: what the room's HUD rules let the popup show. */
export interface PopupRules {
  ownHandsOnly: boolean;
  /** Colour by at most this many thresholds. */
  colourThresholds: number | null;
  /** Rows by position (not where the display may not switch with game state: PokerStars, Winamax). */
  byPosition: boolean;
  /** The user's words - colour tag, labels, note (not where labelling players is banned: PokerStars, ACR). */
  words: boolean;
}

/** `popup::BandDto`: one colour band in use, `below` its upper threshold (none: the rest). */
export interface PopupBand {
  below: number | null;
  tone: StatTone;
}

/** `popup::PopupDto`: what the HUD popup shows (R3.8). */
export interface HudPopup {
  site: string;
  siteName: string;
  /** The site the player's words are kept under. */
  storeSite: string;
  table: string | null;
  player: string;
  hero: boolean;
  /** An opaque-id seat: one session's token, not a name. */
  opaque: boolean;
  rules: PopupRules;
  /** Hands their statistics count. */
  hands: number;
  /** The statistics shown, by definition id. */
  ids: string[];
  stats: Shown[];
  /** Each statistic's thresholds in use. */
  legend: { id: string; bands: PopupBand[] }[];
  together: PlayerSeen | null;
  notes: PlayerNotes | null;
  columns: string[];
  byPosition: StatGroup[] | null;
  /** (R3.9) The table's design's sections; `null`: by group. */
  sections: { group: DefinitionGroup | null; title: string | null; ids: string[] }[] | null;
}

/* ------------------------------------------- Custom statistics (R2.10) - */

/** `reports::DefinitionDto`: a shipped definition, or the user's own (`custom`). */
export interface Definition extends StatDefinition {
  custom: boolean;
}

/** `rail_stats::custom::CustomProblem`: what is wrong, and where (byte offsets into the predicate or a formula). */
export interface CustomProblem {
  part: "id" | "predicate" | "formula" | "sample" | "other";
  offset: number | null;
  length: number | null;
  message: string;
}

/** `custom_stats::FieldDto`: a field of the predicate language. */
export interface CustomField {
  name: string;
  kind: "bool" | "number" | "choice";
  choices: string[];
}

/** `custom_stats::CustomStatDto`: a saved statistic. */
export interface CustomStat {
  definition: StatDefinition;
  predicate: string | null;
  /** Why this build cannot show it; empty when fine. */
  problems: CustomProblem[];
  /** Hands the background pass has still to count, of `total` (null: no counter). */
  remaining: number | null;
  total: number | null;
  /** Over every hero hand counted so far. */
  shown: Shown | null;
}

/** `custom_stats::CustomListDto`. */
export interface CustomList {
  stats: CustomStat[];
  fields: CustomField[];
  /** The shipped definitions' ids (taken). */
  shipped: string[];
  previewHands: number;
}

/** `custom_stats::CheckDto`: a draft's problems, or its preview. */
export interface CustomCheck {
  problems: CustomProblem[];
  preview: {
    shown: Shown;
    made: number | null;
    opp: number | null;
    hands: number;
    /** true: the last `previewHands` hands; false: every hand. */
    sample: boolean;
  } | null;
}

/** What the editor sends: the definition and its predicate. */
export interface CustomDraft {
  definition: StatDefinition;
  predicate: string | null;
}

/** `analysis::GateDto` (R5.4): whether the analysis may run now, and why not. */
export interface AnalysisGate {
  run: boolean;
  /** (R6.4) `plan`: enforcement on and the plan without the analysis. */
  reason: "paused" | "tables" | "backfill" | "statistics" | "store" | "plan" | null;
  paused: boolean;
}

/** `analysis::PendingDto`: a hand for the analysis runner. */
export interface PendingHandDto {
  handKey: string;
  /** '' for a hand without a date. */
  playedAt: string;
  /** The PHF as JSON text. */
  phf: string;
}

/** `analysis::CountsDto`: how far the analysis is at a version. */
export interface AnalysisCounts {
  hands: number;
  current: number;
  stale: number;
  missing: number;
  offline: number;
  notAnalysable: number;
}

/** `analysis::VillainRowDto`: an opponent's counters (the web's `villain_counters`). */
export interface VillainRowDto {
  site: string;
  player: string;
  hands: number;
  vpipOpp: number;
  vpip: number;
  pfr: number;
}

/** A chart set as the store keeps it (`analysis::ChartSetDto`, the web's row). */
export interface StoredChartSetDto {
  id: string | null;
  name: string;
  game_format: "cash" | "tournament";
  table_size: number;
  stack_min_bb: number;
  stack_max_bb: number;
  format_version: number;
  nodes: Record<string, { raise?: string; call?: string; allin?: string; raiseBb?: number }>;
  updated_at: string | null;
}

/** `rail_store::NodeLockStreet` (docs/NODELOCK.md §3). */
export type NodeLockStreet = "flop" | "turn" | "river";

/** `rail_store::NodeLockStatus`: a row still `solving` when the app starts becomes `cancelled`. */
export type NodeLockStatus = "draft" | "solving" | "solved" | "failed" | "cancelled";

import type { LockSet } from "../solver/nodelock/contract";

/** The lock a row holds (`lock_json`): §1's `LockSet` (`web/src/lib/solver/nodelock.ts`). */
export type NodeLockSet = LockSet;

/**
 * `nodelock_store::NodeLockDto`: one `node_locks` row, column for column (snake_case, as the table),
 * with `lock_json` and `summary_json` parsed. Kept on this computer only; never synced.
 */
export interface NodeLockRow {
  /** uuid v4. */
  id: string;
  name: string;
  /** Unix ms. */
  created_at: number;
  updated_at: number;
  set_id: string;
  line: string;
  flop: string;
  turn: string | null;
  river: string | null;
  street: NodeLockStreet;
  /** The first locked node, for the list. */
  node_path: string;
  lock_json: NodeLockSet;
  lock_hash: string;
  /** The suggestion it started from, if any. */
  preset: string | null;
  status: NodeLockStatus;
  engine: string | null;
  threads: number | null;
  iterations: number | null;
  exploitability_pct: number | null;
  seconds: number | null;
  peak_mb: number | null;
  /** The list's headline numbers (JSON), or null. */
  summary_json: unknown;
  /** The locked solve's chunk size in bytes; null: no chunk. Not a column: `length(result)`. */
  result_size: number | null;
  /** (§7.5) A root lock's folder; null: the top level (always null for a child). */
  folder_id: string | null;
  /** (§7.4) The lock this one is built on; null: solved on the library. Never changes. */
  parent_id: string | null;
  /** Its place among its siblings, ascending (a folder's subfolders and root locks share one list). */
  sort: number;
}

/** A row with its chunk (`nodelock_get`). */
export interface NodeLock extends NodeLockRow {
  result: Uint8Array | null;
}

/**
 * What `nodelockSave` takes: the whole row (an upsert replaces it, the chunk included). No `id`
 * (or an empty one) makes a new row; the times are the store's. The place in the tree is the first
 * save's: `parent_id` (must exist) or, for a root, `folder_id` (unknown: the top level); the new row
 * goes to the top of its list. Later saves keep the place (moves go through `nodelockMove`).
 */
export type NodeLockInput = Omit<
  NodeLockRow,
  "id" | "created_at" | "updated_at" | "result_size" | "folder_id" | "parent_id" | "sort"
> & {
  id?: string | null;
  parent_id?: string | null;
  folder_id?: string | null;
};

/** (§7.5) `rail_store::NodeLockFolder`: a folder of My nodelocks, nested to any depth. */
export interface NodeLockFolder {
  id: string;
  name: string;
  /** The folder it sits in; null: the top level. */
  parent_id: string | null;
  /** Its place among its folder's subfolders and root locks, ascending. */
  sort: number;
  created_at: number;
  updated_at: number;
  /** The tree it belongs to (migration 31): My nodelocks (`locks`), the Custom solver (`custom`) or (34) the Multiway tab (`multiway`). */
  scope: NodeLockScope;
}

/** Which tree a folder is in: My nodelocks, the Custom solver's solves or (migration 34) the Multiway tab's. */
export type NodeLockScope = "locks" | "custom" | "multiway";

/** What `nodelockFolderSave` takes: no `id` makes a folder; no `sort`: the top of its list (or where it was). */
export interface NodeLockFolderInput {
  id?: string;
  name: string;
  parent_id: string | null;
  sort?: number;
  /** A new folder's tree; default its parent's, else My nodelocks'. An existing folder keeps its own. */
  scope?: NodeLockScope;
}

/** A solve file written (`solveExport`). */
export interface SolveFileExported {
  path: string;
  /** Solves in the file: the chosen ones, their chains and the locks under them. */
  rows: number;
}

/** A solve file read (`solveImport`). */
export interface SolveFileImported {
  path: string;
  rows: number;
  /** The new roots' ids, the file's first first. */
  roots: string[];
}

/** A range the user saved for the Custom solver (`rail_store::RangePreset`, migration 31), never synced. */
export interface RangePreset {
  id: string;
  name: string;
  /** 1,326 weights in [0, 1], `combos.ts` order. */
  weights: number[];
  created_at: number;
  updated_at: number;
}

/** A tree item: a lock or a folder (`rail_store::NodeLockItem`). */
export interface NodeLockItem {
  kind: "lock" | "folder";
  id: string;
}

/**
 * Where `nodelockMove` puts its items: into `folder_id` (null: the top level), just before `before`,
 * else just after `after`, else at the top. The anchor must be an item of that folder.
 */
export interface NodeLockPlace {
  folder_id: string | null;
  before?: NodeLockItem | null;
  after?: NodeLockItem | null;
}

/** What a folder delete took: folders (subfolders included) and every lock row (branches included). */
export interface NodeLockDeleted {
  folders: number;
  locks: number;
}

/**
 * What a delete would take: `folders` (subfolders included), `locks` (each deleted lock whose parent
 * stays) and `descendants` (the deleted locks built on another deleted one). `locks + descendants`
 * is every lock row that goes.
 */
export interface NodeLockDeletePreview {
  folders: number;
  locks: number;
  descendants: number;
}

/** A Solver-library spot, as the history filters by it. */
export interface NodeLockSpot {
  set_id: string;
  line: string;
  flop: string;
}

/** `nodelock_store::SavedDto`. */
export interface NodeLockSaved {
  id: string;
  created_at: number;
  updated_at: number;
}

/**
 * A nodelock row and its chunk as one frame (`nodelock_store::frame`): the row's JSON length (u32,
 * little-endian), the JSON (UTF-8), the chunk's bytes. The chunk never crosses as a JSON array.
 */
export function nodeLockFrame(row: object, result: Uint8Array | null): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(row));
  const out = new Uint8Array(4 + json.length + (result?.length ?? 0));
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  if (result) out.set(result, 4 + json.length);
  return out;
}

/** `nodelock_get`'s frame back into the row and its chunk; no bytes: no such row. */
export function nodeLockUnframe(buffer: ArrayBuffer): NodeLock | null {
  if (buffer.byteLength === 0) return null;
  const length = new DataView(buffer).getUint32(0, true);
  const row = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, length))) as NodeLockRow;
  const result = row.result_size === null ? null : new Uint8Array(buffer.slice(4 + length));
  return { ...row, result };
}

// ---------------------------------------------------------------------------
// The Multiway solver (docs/MULTIWAY.md §5 M4, `multiway_solve.rs`)
// ---------------------------------------------------------------------------

/** The set id of the Multiway tab's rows (`rail_store::MULTIWAY_SET_ID`). */
export const MULTIWAY_SET_ID = "multiway";

/** `multiway://progress`: a running solve's progress. */
export const MULTIWAY_PROGRESS_EVENT = "multiway://progress";
/** `multiway://done`: a solve's end (its row is saved by then). */
export const MULTIWAY_DONE_EVENT = "multiway://done";

/** A seat's bet menu on one street (`rail_solver::betting::BetMenu`): sizes as fractions of the pot. */
export interface MultiwayBetMenu {
  bet: number[];
  raise: number[];
  allIn: boolean;
  /** Offer the all-in only while it is at most this many pots; unset: always. */
  allInMaxPot?: number;
}

/**
 * `rail_solver::multi::MultiSpotInput`: a three-way (or two-way) spot. Seats are in postflop order,
 * first to act first (BB, UTG, BTN).
 */
export interface MultiwaySpot {
  /** Three to five cards, codes ("Ks") or indices. */
  board: (string | number)[];
  /** One per seat, first to act first: 1,326 weights (`combos.ts` order) or their base64 (f64 LE). */
  ranges: (number[] | string)[];
  /** The pot at the start, no one's; bb. */
  pot: number;
  /** Chips behind for every seat (one effective stack). */
  stack: number;
  /** Per street from the board's on, a menu per seat. */
  menus: MultiwayBetMenu[][];
  /** Per street: raises after the first bet (default none). */
  raiseCaps?: number[];
  /** Default 0.1. */
  allInThreshold?: number;
  /** Default 1. */
  minBet?: number;
  /** `percent` a fraction (0.05), `cap` bb. */
  rake?: { percent: number; cap: number } | null;
  /** (§5 M6) Seats already out at the start (a river below a fold): they never act, their range only blocks cards. */
  folded?: number[];
}

/** (§5 M6) `multiway_solve::RiverRequest`: one river below a stored turn, re-solved when the result view opens it. */
export interface MultiwayRiverRequest {
  /** Five cards, each seat's reach at the deal, the pot then, the chips behind, the last street's menus, `folded`. */
  spot: MultiwaySpot;
  /** A name per seat, first to act first (the stored chunk's). */
  seats: string[];
  /** Default 0.3% of the river's pot. */
  targetPct?: number;
  /** Default 600. */
  maxIterations?: number;
}

/**
 * (§5 M7) `multiway_solve::TurnRequest`: one turn below the stored flop, re-solved live with the user's own
 * (finer) turn and river sizes.
 */
export interface MultiwayTurnRequest {
  /** The caller's name for this solve (solve, deal, card, sizes): progress events carry it, cancel takes it. */
  key: string;
  /** Four cards, each seat's reach at the deal, the pot then, the chips behind, the turn's and river's menus, `folded`. */
  spot: MultiwaySpot;
  /** A name per seat, first to act first (the stored chunk's). */
  seats: string[];
  /** Default 1% of the turn's pot (NashConv). */
  targetPct?: number;
  /** Default 400. */
  maxIterations?: number;
  /** Default all cores but one. */
  threads?: number;
}

/** (§5 M7) `multiway://turn-progress`: a live turn's progress. */
export const MULTIWAY_TURN_PROGRESS_EVENT = "multiway://turn-progress";

/** (§5 M7) `multiway_solve::TurnProgress`. */
export interface MultiwayTurnProgress {
  key: string;
  iteration: number;
  /** The last measurement, % of the pot; null before the first. */
  percentPot: number | null;
  elapsedMs: number;
  targetPct: number;
  maxIterations: number;
}

/** The storage of a solve: float32 when it fits two fifths of the memory (`auto`), else 16-bit. */
export type MultiwayStorageChoice = "auto" | "f32" | "i16";
/** The storage a solve takes. */
export type MultiwayStorage = "f32" | "i16";

/** `multiway_solve::MultiwayRequest`: what `multiwaySolveStart` takes. */
export interface MultiwaySolveRequest {
  spot: MultiwaySpot;
  /** A name per seat, first to act first. */
  seats: string[];
  /** The row's name. */
  name: string;
  /** A Multiway folder; none or unknown: the top level. */
  folderId?: string | null;
  /** The tree preset it was built from (`fast`, `standard`, `custom`), kept on the row. */
  preset?: string | null;
  /** Stop at this NashConv, % of the pot (default 2.5). */
  targetPct?: number;
  /** Default 1000. */
  maxIterations?: number;
  /** Measure every this many iterations (default 20). */
  checkEvery?: number;
  storage?: MultiwayStorageChoice;
  /** Default all cores but one. */
  threads?: number;
  /** What it was solved from (set, line, names): into the chunk's header and the row. */
  source?: unknown;
}

/** `multiway_solve::MemoryEstimate`: the setup's memory line, MB throughout. */
export interface MultiwayMemoryEstimate {
  /** The storage a start would take. */
  storage: MultiwayStorage;
  /** That storage's estimate. */
  memoryMb: number;
  f32Mb: number;
  i16Mb: number;
  /** This computer's memory; null where the OS does not say (no refusal then, 16-bit for `auto`). */
  totalMemoryMb: number | null;
  /** What a solve may take: two fifths of it. */
  budgetMb: number | null;
  /** Whether a start would go ahead. */
  fits: boolean;
  /** The message a start would refuse with. */
  refusal: string | null;
  threads: number;
  nodes: number;
  decisions: number;
  entries: number;
  /** Each seat's hands once the board is out, first to act first. */
  hands: number[];
}

/** `multiway://progress`. */
export interface MultiwayProgress {
  /** The row's id. */
  id: string;
  /** `solving`, then `saving` (the chunk encoded and stored). */
  phase: "solving" | "saving";
  iteration: number;
  /** NashConv at the last measurement, % of the pot; null before the first. */
  percentPot: number | null;
  elapsedMs: number;
  /** To the target, once two measurements show the figure falling. */
  etaMs: number | null;
  memoryMb: number;
  targetPct: number;
}

/** `multiway_solve::MultiwayStats`: how a solve ran (`multiway://done`, and the row's `summary_json`). */
export interface MultiwayStats {
  iterations: number;
  /** % of the pot: the sum of the seats' best-response gains. */
  nashConvPct: number | null;
  stoppedBy: "target" | "plateau" | "maxIterations" | "cancelled";
  seconds: number;
  peakMb: number;
  threads: number;
  storage: MultiwayStorage;
  /** Each seat's value of the game, chips, first to act first. */
  values: number[];
  gains: number[];
  /** The chunk's size (before the store compresses it); 0 without one. */
  chunkBytes: number;
  seats: string[];
}

/** `multiway://done`. `ok` false: `error` is `cancelled`, `deleted` (the row went while it ran) or why it failed. */
export interface MultiwayDone {
  id: string;
  ok: boolean;
  error: string | null;
  stats: MultiwayStats | null;
}

/** The running multiway solve (`multiway_solve_status`). */
export interface MultiwaySolveStatus {
  id: string;
  progress: MultiwayProgress | null;
}

/** A multiway row's `lock_json` (`multiway_solve::LockJson`): what was solved and how. */
export interface MultiwayLockJson {
  version: 1;
  kind: "multiway";
  spot: MultiwaySpot;
  seats: string[];
  preset: string | null;
  targetPct: number;
  maxIterations: number;
  checkEvery: number;
  storage: MultiwayStorageChoice;
  threads: number | null;
  source: unknown;
}

/** `analysis::ChartSummaryDto`. */
export interface ChartSetSummaryDto {
  id: string;
  name: string;
  gameFormat: "cash" | "tournament";
  tableSize: number;
  stackMinBb: number;
  stackMaxBb: number;
  nodes: number;
  /** ms since the epoch. */
  updatedAt: number;
}

/** `review::PreflopDto`: a session's preflop decision on the shipped tree (R5.4). */
export interface SessionPreflopDto {
  handId: string;
  ord: number;
  actionIndex: number;
  playedAt: string;
  key: string;
  cls: number;
  action: "fold" | "check" | "call" | "raise" | "allin";
  scenario: string;
  position: string | null;
  gameFormat: string;
  tableSize: number;
  depthBandBb: number | null;
  evLossBb: number | null;
}

/** `review::CompareDto`. */
export interface CompareDto {
  period: string;
  gameFormat: string;
  tableSize: number;
  stackMinBb: number;
  stackMaxBb: number;
}

/** `review::CellDto`. */
export interface CompareCellDto {
  key: string;
  cls: number;
  action: "fold" | "check" | "call" | "raise" | "allin";
  decisions: number;
  evLossBb: number;
}

/** `review::ExampleDto`. */
export interface ChartExampleDto {
  handId: string;
  actionIndex: number;
  playedAt: string;
  heroCards: string[];
  site: string;
  currency: string;
  currencySymbol: string;
  minorUnits: number;
  smallBlind: number;
  bigBlind: number;
  evLossBb: number | null;
}

/** `pot_kinds::MultiwaySummary` (analysis/45). */
export interface MultiwaySummaryDto {
  hands: number;
  /** Thousandths of a big blind. */
  netBbMilli: number;
  showdownBbMilli: number;
  nonShowdownBbMilli: number;
  decisions: number;
  graded: number;
  /** Perfect, Good, Inaccurate, Mistake, Blunder. */
  grades: [number, number, number, number, number];
  byPlayers: { players: number; decisions: number; graded: number; off: number; evLossBb: number }[];
}

/** `pot_kinds::PotKindDecision`: a decision graded Inaccurate or worse. */
export interface PotKindDecisionDto {
  handKey: string;
  ord: number;
  actionIndex: number;
  playedAt: string | null;
  street: string;
  action: string;
  scenario: string;
  grade: string;
  evLossBb: number;
  heroCards: string | null;
  position: string | null;
  players: number | null;
}

/** `review::LeakFiltersDto` (R5.4): the top three's scope. */
export interface LeakFiltersDto {
  gameFormat?: string | null;
  /** One kind of game: cash, or every tournament format. */
  gameKind?: HandsGameKind | null;
  position?: string | null;
  potType?: string | null;
  /** `hu`, `mw` or `bomb` (analysis/45): heads-up, multiway or bomb pot decisions only. */
  potKind?: "hu" | "mw" | "bomb" | null;
}

/** `review::SpotSumsDto`: one finest spot's sums, as summed. */
export interface SpotSumsDto {
  key: string;
  /** Preflop: a chart grade's set; flop, turn, river: the hand's table (rail-store migration 20). */
  set: string | null;
  /** A postflop spot in a 3-bet (`3bp`) or 4-bet+ (`4bp`) pot; absent otherwise. */
  pot?: string | null;
  decisions: number;
  nonPerfect: number;
  mistakes: number;
  evLossBb: number;
  evLossPot: number;
  scoreSum: number;
  scoreSq: number;
}

/** `review::TopLeaksDto`. */
export interface TopLeaksDto {
  last: string | null;
  current: { from: string; to: string } | null;
  prior: { from: string; to: string } | null;
  sample: { hands: number; graded: number; rows: SpotSumsDto[] };
  now: { hands: number; graded: number; rows: SpotSumsDto[] };
  was: { hands: number; graded: number; rows: SpotSumsDto[] };
}

/** `review::LeakExampleDto`. */
export interface LeakExampleDto {
  handId: string;
  ord: number;
  actionIndex: number;
  playedAt: string | null;
  site: string;
  currency: string;
  currencySymbol: string;
  minorUnits: number;
  smallBlind: number;
  bigBlind: number;
  heroCards: string[];
  handClass: string | null;
  spotKey: string;
  grade: string;
  evLossBb: number;
  evLossPot: number;
}

/** `manual_import::Phase`: where the Import screen's import stands. */
export type ManualImportPhase = "idle" | "finding" | "importing" | "done" | "cancelled" | "failed";

/** `manual_import::ImportStatus`: the current (or last) import by hand. */
export interface ManualImportStatus {
  phase: ManualImportPhase;
  files: number;
  filesDone: number;
  bytes: number;
  bytesDone: number;
  /** Hands new to the store. */
  inserted: number;
  /** Hands the store already had. */
  duplicates: number;
  /** GG All-in or Fold hands, stored apart from the normal tracking (not in `inserted`). */
  aof: number;
  /** Hands refused (quarantine). */
  refused: number;
  /** Files no parser reads. */
  unrecognized: number;
  /** Files read to their end before. */
  unchanged: number;
  /** The first paths that could not be read, with why. */
  errors: string[];
  errorCount: number;
  error: string | null;
  startedAt: number | null;
  finishedAt: number | null;
}

/** Call `onChange` whenever the Import screen's import changed (at most every 200 ms while it runs). */
export function onManualImportChanged(onChange: () => void): () => void {
  return onAppEvent("manual-import-changed", onChange);
}

/** False in a plain browser (`npm run dev` without Tauri). */
export const inApp = isTauri();

export const ipc = {
  coreInfo: () => invoke<CoreInfo>("core_info"),
  appInfo: () => invoke<AppInfo>("app_info"),
  getSettings: () => invoke<Settings>("get_settings"),
  setTheme: (theme: Theme) => invoke<Settings>("set_theme", { theme }),
  setDensity: (density: Density) => invoke<Settings>("set_density", { density }),
  /** Also relabels the tray. */
  setLocale: (locale: Locale) => invoke<Settings>("set_locale", { locale }),
  setStartAtLogin: (enabled: boolean) => invoke<Settings>("set_start_at_login", { enabled }),
  setFirstRunDone: (done: boolean) => invoke<Settings>("set_first_run_done", { done }),
  storeStatus: () => invoke<StoreStatus>("store_status"),
  watcherStatus: () => invoke<WatchStatus>("watcher_status"),
  setImportPaused: (paused: boolean) => invoke<null>("set_import_paused", { paused }),
  discoverFolders: () => invoke<Discovery>("discover_folders"),
  addFolders: (folders: ConfirmedFolder[], onlyNew: boolean) =>
    invoke<AddedFolder[]>("add_folders", { folders, onlyNew }),
  /** The system folder picker; `null` when cancelled. */
  pickFolder: () => invoke<string | null>("pick_folder"),
  /** The Import screen: the system file picker, several files; `null` when cancelled. */
  pickImportFiles: () => invoke<string[] | null>("pick_import_files"),
  /** Read files and folders (with their subfolders) into the store once. */
  manualImportStart: (paths: string[]) => invoke<null>("manual_import_start", { paths }),
  manualImportStatus: () => invoke<ManualImportStatus>("manual_import_status"),
  manualImportCancel: () => invoke<null>("manual_import_cancel"),
  /** Settings, Folders (R1.5). `pollOnly: null` decides by the volume. */
  addFolder: (path: string, onlyNew: boolean, recursive: boolean, pollOnly: boolean | null) =>
    invoke<AddedOneFolder>("add_folder", { path, onlyNew, recursive, pollOnly }),
  setFolderPath: (id: number, path: string, onlyNew: boolean) =>
    invoke<FolderMoved>("set_folder_path", { id, path, onlyNew }),
  /** `parser: null` detects the room per file. Returns the files read again. */
  setFolderRoom: (id: number, parser: string | null) => invoke<number>("set_folder_room", { id, parser }),
  setFolderEnabled: (id: number, enabled: boolean) => invoke<null>("set_folder_enabled", { id, enabled }),
  setFolderRecursive: (id: number, recursive: boolean) => invoke<null>("set_folder_recursive", { id, recursive }),
  setFolderPollOnly: (id: number, pollOnly: boolean) => invoke<null>("set_folder_poll_only", { id, pollOnly }),
  removeFolder: (id: number) => invoke<null>("remove_folder", { id }),
  folderRooms: () => invoke<RoomChoice[]>("folder_rooms"),
  /** Refused hands per reason, app-wide (`sourceId: null`) or of one folder (R1.6). */
  quarantineSummary: (sourceId: number | null) => invoke<QuarantineSummary>("quarantine_summary", { sourceId }),
  quarantineEntries: (sourceId: number | null, reason: string | null, page?: { offset: number; limit: number }) =>
    invoke<QuarantineList>("quarantine_entries", { sourceId, reason, offset: page?.offset ?? null, limit: page?.limit ?? null }),
  /** A refused hand's raw text; `null` when it is gone (read again meanwhile). */
  quarantineRawText: (id: number) => invoke<string | null>("quarantine_raw_text", { id }),
  /** Read again what an older parser refused. Returns the files read again. */
  retryRefused: (sourceId: number | null) => invoke<number>("retry_refused", { sourceId }),
  /** The account (R1.7). Signing in opens the web's sign-in page in the default browser. */
  accountStatus: () => invoke<AccountStatus>("account_status"),
  accountSignIn: () => invoke<AccountStatus>("account_sign_in"),
  accountOpenSignInPage: () => invoke<AccountStatus>("account_open_sign_in_page"),
  accountCancelSignIn: () => invoke<AccountStatus>("account_cancel_sign_in"),
  accountSignOut: () => invoke<AccountStatus>("account_sign_out"),
  /** (R6.5) The web's data export, account deletion or privacy policy, in the default browser. */
  accountOpenWebPage: (page: WebPage) => invoke<null>("account_open_web_page", { page }),
  /**
   * The signed-in account's public name; `null` when the server has none.
   * Errors: `signedOut`, `unavailable`, `unreachable`.
   */
  accountProfile: () => invoke<AccountProfile | null>("account_profile"),
  /**
   * Choose the public name, once. Errors: the codes above, or the server's
   * sentence (taken, not available, already chosen, ...).
   */
  accountSetUsername: (username: string) => invoke<string>("account_set_username", { username }),
  /**
   * (AoF tracker) Whether the account signed in now may see All-in or Fold: an
   * admin, or Pro and approved by an admin, until that Pro ends (the kept
   * profile, no network).
   */
  accountAofAllowed: () => invoke<boolean>("account_aof_allowed"),
  /** (AoF tracker) AoF access only (else `notAllowed`): the shell's counts and the tables kept. */
  aofStatus: () => invoke<AofStatus>("aof_status"),
  /** Fetch the equilibrium tables now. Errors: `notAllowed`, `signedOut`, `unreachable`, ... */
  aofTablesDownload: () => invoke<AofDownload>("aof_tables_download"),
  /**
   * (The Tables tab) The shared view's rows, newest first: what is kept, and the jackpot grid's points listed. The
   * first time it waits for a download. Errors: `notAllowed`, `signedOut`, `unreachable`, ...
   */
  aofViewRows: () => invoke<AofViewRow[]>("aof_view_rows"),
  /** One document as stored, kept or (a jackpot grid's point) fetched and kept; `null`: none. Errors as above. */
  aofViewDocument: (id: string) => invoke<unknown>("aof_view_document", { id }),
  /** Every rewards summary kept, newest first. */
  aofViewRewards: () => invoke<unknown[]>("aof_view_rewards"),
  /** GG's stakes (fees, Fortune, Jackpot, leaderboard) and Ocean Rewards tiers. */
  aofConfig: () => invoke<AofConfig>("aof_config"),
  aofSettings: () => invoke<AofSettings>("aof_settings"),
  aofSetSettings: (tier: string, leaderboardBbPerPoint: number) =>
    invoke<AofSettings>("aof_set_settings", { tier, leaderboardBbPerPoint }),
  /** The pool at a stake key (`0.5/1 USD`) and table size (4 or 3), against our table there. */
  aofPool: (stake: string, players: number) => invoke<AofPool>("aof_pool", { stake, players }),
  /**
   * The adjustments: the cached result, or the job's progress (`aof-adjust` events until it ends). Only the job
   * asked for last waits or runs: asking for another stake or size stops it.
   */
  aofAdjust: (stake: string, players: number) => invoke<AofAdjustAnswer>("aof_adjust", { stake, players }),
  /** Stop the adjustment job, waiting or running (the screen closed, a poker table opened); whether there was one. */
  aofAdjustCancel: () => invoke<boolean>("aof_adjust_cancel"),
  /**
   * Our play and what we made at a stake key, one table size (2-4) or every size (`null`). Judged against the
   * pool where `aof_adjust` has kept its EVs (see `sizes[].pool`); it never starts that job itself.
   */
  aofMe: (stake: string, players: number | null) => invoke<AofMe>("aof_me", { stake, players }),
  /** Every decision of ours at one spot (table size 4 or 3, node id), judged as `aofMe` judges them, as played. */
  aofSpotDecisions: (stake: string, players: number, spot: string) =>
    invoke<AofJudged[]>("aof_spot_decisions", { stake, players, spot }),
  /** One AoF hand's PHF as JSON (`null`: no such AoF hand), for the AoF screen's own replayer. */
  aofHand: (handKey: string) => invoke<string | null>("aof_hand", { handKey }),
  /** Fortune wins entered by hand, of one stake key or all, newest first. */
  aofFortuneList: (stake: string | null) => invoke<AofFortune[]>("aof_fortune_list", { stake }),
  /** Enter a Fortune win (`amount` cents at the stake key's currency); `aof-changed` follows. */
  aofFortuneAdd: (wonAt: number, amount: number, stake: string, note: string | null) =>
    invoke<AofFortune>("aof_fortune_add", { wonAt, amount, stake, note }),
  /** Remove a Fortune win; whether there was one. `aof-changed` follows. */
  aofFortuneDelete: (id: number) => invoke<boolean>("aof_fortune_delete", { id }),
  /** Sync with the web (R1.9). `null`: sync is off in this build. */
  syncStatus: () => invoke<SyncStatus | null>("sync_status"),
  syncNow: () => invoke<SyncStatus>("sync_now"),
  syncSetPaused: (paused: boolean) => invoke<SyncStatus>("sync_set_paused", { paused }),
  /** Upload this computer's hands to the account signed in now, or keep them apart. */
  syncAnswerAccount: (upload: boolean) => invoke<SyncStatus>("sync_answer_account", { upload }),
  syncRetryRejected: () => invoke<SyncStatus>("sync_retry_rejected"),
  /** Settings, Updates: where it stands; check; download (progress as events); install and restart. */
  updateStatus: () => invoke<UpdateStatus>("update_status"),
  updateCheck: () => invoke<UpdateStatus>("update_check"),
  updateDownload: () => invoke<UpdateStatus>("update_download"),
  /** Answers only with an error: on success the app restarts (macOS) or exits for the installer (Windows). */
  updateInstall: () => invoke<null>("update_install"),
  setCheckForUpdates: (enabled: boolean) => invoke<UpdateStatus>("set_check_for_updates", { enabled }),
  /** The web's /download page in the default browser. */
  updateOpenDownloadPage: () => invoke<null>("update_open_download_page"),
  /** (R6.4) The plan: what the app may use, the last check; check again; the web's upgrade page. */
  entitlementsStatus: () => invoke<EntitlementsStatus>("entitlements_status"),
  entitlementsCheckNow: () => invoke<void>("entitlements_check_now"),
  entitlementsOpenUpgrade: () => invoke<void>("entitlements_open_upgrade"),
  entitlementsOpenManage: () => invoke<void>("entitlements_open_manage"),
  /** (Free tier) Before a flop's strategy shows: the server counts it (preflop never asks). */
  solverOpenFlop: (flop: string) => invoke<FlopGate>("solver_open_flop", { flop }),
  /** The statistics pass (R2.3). */
  statsStatus: () => invoke<StatsStatus>("stats_status"),
  /** Rebuild every hand's statistics in the background; returns the hands to go through. */
  statsRebuild: () => invoke<number>("stats_rebuild"),
  /** Compute every hero hand's all-in EV again; returns the hands queued. */
  statsRecomputeEv: () => invoke<number>("stats_recompute_ev"),
  /** The Hands screen (R2.7a). */
  handsPage: (filter: HandFilter, after: HandCursor | null, limit: number) =>
    invoke<HandPage>("hands_page", { filter, after, limit }),
  handsFacets: (filter: HandFilter) => invoke<HandFacets>("hands_facets", { filter }),
  handsByKey: (keys: string[]) => invoke<HandRow[]>("hands_by_key", { keys }),
  /**
   * Save hands as one hand-history .txt (`export.rs`) where the reader picks
   * in the system's dialog; `null` when it was cancelled.
   */
  handsExport: (handKeys: string[], fileName: string) =>
    invoke<HandsExported | null>("hands_export", { handKeys, fileName }),
  /** "Go to hand": by the room's id (a prefix of it) or the hand key. */
  handsFind: (query: string, limit: number) => invoke<HandRow[]>("hands_find", { query, limit }),
  /** A hand's PHF as JSON text; `null` when the store has no such hand. */
  handPhf: (handKey: string) => invoke<string | null>("hand_phf", { handKey }),
  /** A web share link for the hand (`share.rs`); errors as `ShareErrorCode`s or a sentence. */
  handShare: (handKey: string, title: string | null) => invoke<HandShare>("hand_share", { handKey, title }),
  /** (Trainer) Keep graded answers in the account (`record_trainer_results`, at most 50); how many were kept. */
  trainerResultsRecord: (rows: TrainerResultDto[]) => invoke<number>("trainer_results_record", { rows }),
  /** Send a bug report, feature request or question (`feedback.rs`); errors are the function's codes or `offline`. */
  feedbackSend: (input: FeedbackInput) => invoke<null>("feedback_send", { input }),
  /** Open a share link made here in the default browser. */
  shareOpen: (slug: string) => invoke<null>("share_open", { slug }),
  /** The owner's names switch on a link made here; the state the server kept. */
  shareSetNames: (slug: string, show: boolean) => invoke<boolean>("share_set_names", { slug, show }),
  /** The web's post preview for a hand in the store, in the default browser (`share.rs`). */
  forumPreviewOpen: (handKey: string) => invoke<null>("forum_preview_open", { handKey }),
  /** The hand in the web's library (`/analysis/hand?key=`) at the replayer's position (`a12`, `flop`), in the default browser. */
  handWebOpen: (handKey: string, position: string | null) => invoke<null>("hand_web_open", { handKey, position }),
  handAnnotations: (handKey: string) => invoke<HandAnnotations>("hand_annotations", { handKey }),
  handSetNote: (handKey: string, note: string) => invoke<HandAnnotations>("hand_set_note", { handKey, note }),
  handAddTag: (handKey: string, tag: string) => invoke<HandAnnotations>("hand_add_tag", { handKey, tag }),
  handRemoveTag: (handKey: string, tag: string) => invoke<HandAnnotations>("hand_remove_tag", { handKey, tag }),
  handsMarks: (handKeys: string[]) => invoke<HandMarks>("hands_marks", { handKeys }),
  /**
   * Delete hands here and (by sync) from the account (`delete.rs`); how many
   * went. A big selection reports its progress ({@link onHandsDeleteProgress}).
   */
  handsDelete: (handKeys: string[]) => invoke<number>("hands_delete", { handKeys }),
  /** Delete every hand here and (by sync) from the account; how many went here. */
  handsDeleteAll: () => invoke<number>("hands_delete_all"),
  /** How many hands the store holds. */
  handsCount: () => invoke<number>("hands_count"),
  /** Put a tag on every hand of `handKeys` (`on`) or take it off; each hand's note and tags after. */
  handsMark: (handKeys: string[], tag: string, on: boolean) =>
    invoke<HandAnnotated[]>("hands_mark", { handKeys, tag, on }),
  savedFilters: (screen: FilterScreen = "hands") => invoke<SavedFilter[]>("saved_filters", { screen }),
  saveFilter: (name: string, filter: string, screen: FilterScreen = "hands") =>
    invoke<SavedFilter[]>("save_filter", { name, filter, screen }),
  deleteSavedFilter: (id: number, screen: FilterScreen = "hands") =>
    invoke<SavedFilter[]>("delete_saved_filter", { id, screen }),
  /** Today and Reports (R2.7b). Every shipped statistic definition, in file order. */
  statDefinitions: () => invoke<Definition[]>("stat_definitions"),
  /** The user's own statistics (R2.10). */
  customStatsList: () => invoke<CustomList>("custom_stats_list"),
  customStatCheck: (draft: CustomDraft, replacing: string | null) =>
    invoke<CustomCheck>("custom_stat_check", { draft, replacing }),
  customStatSave: (draft: CustomDraft, replacing: string | null) =>
    invoke<{ problems: CustomProblem[]; list: CustomList | null }>("custom_stat_save", { draft, replacing }),
  customStatDelete: (id: string) =>
    invoke<{ deleted: boolean; readBy: string | null; list: CustomList }>("custom_stat_delete", { id }),
  /** The report over a filter (the Hands filter's report groups); `points`: the graph's buckets. */
  report: (filter: HandFilter, points: number) => invoke<Report>("report", { filter, points }),
  reportBreakdowns: (filter: HandFilter) => invoke<Breakdowns>("report_breakdowns", { filter }),
  /** Live: one kind of game's latest session (`kind` null: the one being played, else the one with more hands). */
  today: (kind: HandsGameKind | null) => invoke<Today>("today", { kind }),
  /** Players (R2.7c). */
  playersList: (query: PlayerQuery) => invoke<PlayerList>("players_list", { query }),
  playerProfile: (site: string, player: string, kind: GameKind) =>
    invoke<PlayerProfile>("player_profile", { site, player, kind }),
  playerSites: () => invoke<PlayerSite[]>("player_sites"),
  playerLabels: () => invoke<FacetCount[]>("player_labels"),
  playerSetNote: (site: string, player: string, note: string) =>
    invoke<PlayerNotes>("player_set_note", { site, player, note }),
  playerSetColour: (site: string, player: string, colour: PlayerColour | null) =>
    invoke<PlayerNotes>("player_set_colour", { site, player, colour }),
  playerAddLabel: (site: string, player: string, label: string) =>
    invoke<PlayerNotes>("player_add_label", { site, player, label }),
  playerRemoveLabel: (site: string, player: string, label: string) =>
    invoke<PlayerNotes>("player_remove_label", { site, player, label }),
  /** The HUD process (R3.2): its tables (A10: analysis hides while one is open). */
  hudStatus: () => invoke<HudStatus>("hud_status"),
  /**
   * (R3.11) The user's click: the HUD asks macOS for its prompt, and System
   * Settings opens where `permission` (`accessibility`) is granted.
   */
  hudRequestPermission: (permission: string) => invoke<null>("hud_request_permission", { permission }),
  /** (R3.10) Compliance mode: every room's HUD policy, where the list came from, a look for a new one, a room's policy page. */
  hudPolicy: () => invoke<HudPolicy>("hud_policy"),
  hudPolicyCheck: () => invoke<HudPolicy>("hud_policy_check"),
  hudOpenPolicySource: (site: string) => invoke<null>("hud_open_policy_source", { site }),
  /** (T3, T5) Table tiling and the RNG: the user's settings, "Re-tile", and the slots of the tables' places now. */
  getTilingSettings: () => invoke<TilingSettings>("get_tiling_settings"),
  setTilingSettings: (settings: TilingSettings) => invoke<null>("set_tiling_settings", { settings }),
  getRngSettings: () => invoke<RngSettings>("get_rng_settings"),
  setRngSettings: (settings: RngSettings) => invoke<null>("set_rng_settings", { settings }),
  /** The RNG box (`rng_box.rs`): the number it shows, and a new one (a click). */
  rngBoxNumber: () => invoke<number>("rng_box_number"),
  rngBoxRoll: () => invoke<number>("rng_box_roll"),
  /** (2026-11-17) Dragging and resizing the box: where it is, moving it (not saved), saving where it ended. */
  rngBoxFrame: () => invoke<RngFrame>("rng_box_frame"),
  rngBoxPlace: (frame: RngFrame) => invoke<null>("rng_box_place", { ...frame }),
  rngBoxSaveFrame: () => invoke<RngSettings>("rng_box_save_frame"),
  /** Settings' "Reposition": the box in the middle of the primary monitor, unlocked. */
  rngBoxReposition: () => invoke<RngSettings>("rng_box_reposition"),
  /** Settings' RNG section on screen: the box shows to be styled and placed. */
  rngBoxPreview: (on: boolean) => invoke<null>("rng_box_preview", { on }),
  /** A right-click on the box: its panel (lock, reposition, look) opens beside it, or closes. */
  rngPanelToggle: () => invoke<null>("rng_panel_toggle"),
  rngPanelClose: () => invoke<null>("rng_panel_close"),
  /** The RNG panel's "Hide": the RNG switch off, so the box and the panel close. */
  rngBoxHide: () => invoke<null>("rng_box_hide"),
  retileTables: () => invoke<boolean>("retile_tables"),
  captureTilingLayout: () => invoke<TilingSlot[]>("capture_tiling_layout"),
  /** (T7) The global hotkeys: how each binding stands, and letting every key go while one is recorded. */
  hotkeyStatus: () => invoke<HotkeyStatus[]>("hotkey_status"),
  hotkeysPause: (paused: boolean) => invoke<null>("hotkeys_pause", { paused }),
  /** The HUD popup (R3.8): what it shows (`null`: none open), close it, open the player in Rail. */
  hudPopup: () => invoke<HudPopup | null>("hud_popup"),
  hudPopupClose: () => invoke<null>("hud_popup_close"),
  /**
   * The replayer's own window (`replayer.rs`): show a hand there, building
   * the window the first time; `focus` brings it forward with the keyboard.
   */
  replayerOpen: (handKey: string, focus: boolean) => invoke<null>("replayer_open", { handKey, focus }),
  /** Replay several hands: the first, with the list in the window's sidebar. */
  replayerOpenList: (handKeys: string[], focus: boolean) =>
    invoke<null>("replayer_open_list", { handKeys, focus }),
  /** The hand the replayer window should show and its list, if one was chosen. */
  replayerHand: () => invoke<ReplayerShow | null>("replayer_hand"),
  /** Close the replayer window (its close button). */
  replayerClose: () => invoke<null>("replayer_close"),
  /** From the replayer window: the main window comes forward on this screen (`#/...`). */
  replayerOpenInMain: (href: string) => invoke<null>("replayer_open_in_main", { href }),
  hudPopupOpenInApp: () => invoke<null>("hud_popup_open_in_app"),
  /** The HUD editor (R3.9). */
  hudEditorState: () => invoke<HudEditorState>("hud_editor_state"),
  hudDesignCheck: (design: HudDesign) => invoke<HudCheck>("hud_design_check", { design }),
  hudDesignSave: (id: string | null, design: HudDesign) => invoke<HudSaved>("hud_design_save", { id, design }),
  hudDesignDelete: (id: string) => invoke<boolean>("hud_design_delete", { id }),
  hudAssign: (site: string, size: number | null, format: GameFormat | null, layout: string | null) =>
    invoke<HudAssigned>("hud_assign", { site, size, format, layout }),
  hudPreview: (design: HudDesign, site: string, size: number) =>
    invoke<HudPreview>("hud_preview", { design, site, size }),
  /** A panel dragged in the preview: its centre, thousandths of the table's client area. */
  hudSetSeatPosition: (site: string, size: number, slot: number, x: number, y: number) =>
    invoke<null>("hud_set_seat_position", { site, size, slot, x, y }),
  /** R3.6's: dragged panels back to the layout's places (`size` null: every size). */
  hudResetSeatPositions: (site: string, size: number | null) =>
    invoke<number>("hud_reset_seat_positions", { site, size }),
  /** R3.6's: the user's client rotates the table (`null`: as `sites.json` says). */
  hudSetPreferredSeat: (site: string, preferred: boolean | null) =>
    invoke<null>("hud_set_preferred_seat", { site, preferred }),
  /** (#429) Whether the HUD's panels are locked in place at the tables. */
  hudLocked: () => invoke<boolean>("hud_locked"),
  /** (#429) Lock or unlock the HUD's panels; the HUD applies it at once. */
  hudSetLocked: (locked: boolean) => invoke<null>("hud_set_locked", { locked }),
  /** The hand analysis (R5.4). The runner asks the gate before every page. */
  analysisGate: () => invoke<AnalysisGate>("analysis_gate"),
  analysisSetPaused: (paused: boolean) => invoke<boolean>("analysis_set_paused", { paused }),
  analysisPending: (version: string, after: { playedAt: string; handKey: string } | null, limit: number) =>
    invoke<PendingHandDto[]>("analysis_pending", { version, after, limit }),
  analysisOffline: (version: string, limit: number) => invoke<PendingHandDto[]>("analysis_offline", { version, limit }),
  /** Rows in `rail_store::HandAnalysisIn`'s shape (`analysis/rows.ts`). */
  analysisSave: (rows: unknown[]) => invoke<{ saved: number; missing: number }>("analysis_save", { rows }),
  analysisCounts: (version: string) => invoke<AnalysisCounts>("analysis_counts", { version }),
  /** The counts month by month (`played_at`'s UTC `YYYY-MM`), newest first. */
  analysisMonths: (version: string) =>
    invoke<{ month: string; hands: number; current: number }[]>("analysis_months", { version }),
  /** A hand's stored analysis in the web's `analysis_hand` shape; `null` when none. */
  handAnalysis: (handKey: string) => invoke<Record<string, unknown> | null>("hand_analysis", { handKey }),
  analysisVillains: (players: { site: string; player: string }[], minHands: number) =>
    invoke<VillainRowDto[]>("analysis_villains", { players, minHands }),
  /** One flop library file's bytes; rejects with `absent`, `transient:<status>` or `offline`. */
  flopLibraryFile: (path: string) => invoke<ArrayBuffer>("flop_library_file", { path }),
  flopLibraryReachable: () => invoke<boolean>("flop_library_reachable"),
  /** The user's own preflop charts (R5.3), kept in the store only. */
  chartSetsList: () => invoke<ChartSetSummaryDto[]>("chart_sets_list"),
  chartSetLoad: (id: string) => invoke<StoredChartSetDto | null>("chart_set_load", { id }),
  chartSetSave: (set: StoredChartSetDto) => invoke<{ id: string; updatedAt: string }>("chart_set_save", { set }),
  chartSetDelete: (id: string) => invoke<boolean>("chart_set_delete", { id }),
  /** (docs/NODELOCK.md §3) The user's nodelocks: newest change first, without chunks; `spot` keeps one spot's. */
  nodelockList: (spot: NodeLockSpot | null = null) => invoke<NodeLockRow[]>("nodelock_list", { spot }),
  /** One nodelock with its chunk; null when there is none of that id. */
  nodelockGet: async (id: string): Promise<NodeLock | null> =>
    nodeLockUnframe(await invoke<ArrayBuffer>("nodelock_get", { id })),
  /** Insert or replace a nodelock, the chunk (`result`) included: a save without one clears it. */
  nodelockSave: (row: NodeLockInput, result: Uint8Array | null = null) =>
    invoke<NodeLockSaved>(
      "nodelock_save",
      nodeLockFrame({ ...row, id: row.id ?? "", result_size: result ? result.length : null }, result),
    ),
  /** Whether it was there. */
  nodelockRename: (id: string, name: string) => invoke<boolean>("nodelock_rename", { id, name }),
  /** Deletes each with every lock built on it (its branch); how many rows went (unknown ids are skipped). */
  nodelockDelete: (ids: string[]) => invoke<number>("nodelock_delete", { ids }),
  /** (§7.5) Every folder of My nodelocks. */
  nodelockFolders: () => invoke<NodeLockFolder[]>("nodelock_folders"),
  /** Creates (no id) or updates a folder; rejects a parent that is unknown, the folder itself or inside it. */
  nodelockFolderSave: (f: NodeLockFolderInput) => invoke<NodeLockFolder>("nodelock_folder_save", { folder: f }),
  /** Deletes folders with their subfolders and every lock (and branch) in them. */
  nodelockFolderDelete: (ids: string[]) => invoke<NodeLockDeleted>("nodelock_folder_delete", { ids }),
  /**
   * Moves root locks and folders (in this order, together; a lock's children go with it). False,
   * nothing moved: a child lock, a folder into its own subtree, an unknown item or anchor.
   */
  nodelockMove: (items: NodeLockItem[], to: NodeLockPlace) => invoke<boolean>("nodelock_move", { items, to }),
  /** The Custom solver's saved ranges, by name. */
  rangePresets: () => invoke<RangePreset[]>("range_presets"),
  /** Saves a range (no id: a new one); the stored range back. */
  rangePresetSave: (preset: { id?: string; name: string; weights: number[] }) =>
    invoke<RangePreset>("range_preset_save", { id: preset.id ?? null, name: preset.name, weights: preset.weights }),
  rangePresetDelete: (ids: string[]) => invoke<number>("range_preset_delete", { ids }),
  /**
   * Saves solves to a `.railsolve` file the user picks (docs/CUSTOM-SOLVER.md §5): each with the
   * chain it is built on and the solved locks under it. Null: the dialog was cancelled.
   */
  solveExport: (ids: string[], fileName: string) => invoke<SolveFileExported | null>("solve_export", { ids, fileName }),
  /** Opens a `.railsolve` file the user picks and adds its solves, new ids, roots at the top of their tree. Null: cancelled. */
  solveImport: () => invoke<SolveFileImported | null>("solve_import"),
  /** What deleting these locks (with branches) and folders (with contents) would take; changes nothing. */
  nodelockDeletePreview: (locks: string[], folders: string[]) =>
    invoke<NodeLockDeletePreview>("nodelock_delete_preview", { locks, folders }),
  /**
   * (docs/MULTIWAY.md §5 M4) What a three-way solve of `spot` would take here, before anything is
   * allocated: the setup's memory line and the refusal a start would give.
   */
  multiwayMemoryEstimate: (spot: MultiwaySpot, storage: MultiwayStorageChoice = "auto", threads: number | null = null) =>
    invoke<MultiwayMemoryEstimate>("multiway_memory_estimate", { spot, storage, threads }),
  /**
   * Starts a three-way solve: saves its row (`solving`) and answers its id at once. Rejects a bad spot,
   * a tree over the memory, or another solve (nodelock, Custom or multiway) running. Listen to
   * `onMultiwayProgress` / `onMultiwayDone` first: the solve may report before this answers.
   */
  multiwaySolveStart: (req: MultiwaySolveRequest) => invoke<string>("multiway_solve_start", { req }),
  /** Asks the solve to stop (it ends `cancelled`, its row kept as cancelled); false: no such solve. */
  multiwaySolveCancel: (id: string) => invoke<boolean>("multiway_solve_cancel", { id }),
  /** The running multiway solve and its last progress; null: none runs. */
  multiwaySolveStatus: () => invoke<MultiwaySolveStatus | null>("multiway_solve_status"),
  /** A solved multiway row with its chunk (`decodeMultiwayChunk` reads it); null while it is not solved. */
  multiwaySolveResult: async (id: string): Promise<NodeLock | null> =>
    nodeLockUnframe(await invoke<ArrayBuffer>("multiway_solve_result", { id })),
  /**
   * The Multiway tab's rows, newest change first, without chunks (`nodelockList` leaves them out).
   * Open any row with `nodelockGet`; rename, delete, move, folders (scope `multiway`) and files are the
   * nodelock commands'.
   */
  multiwayList: () => invoke<NodeLockRow[]>("multiway_list"),
  /**
   * (§5 M6) Re-solves one river below a stored turn: the river's own chunk (`decodeMultiwayChunk`
   * reads it; EVs net from the river's start). Runs beside any solve: small, one thread, well under a second.
   */
  multiwayRiverSolve: async (req: MultiwayRiverRequest): Promise<Uint8Array> =>
    new Uint8Array(await invoke<ArrayBuffer>("multiway_river_solve", { req })),
  /**
   * (§5 M7) Re-solves one turn live with finer sizes: the turn's own chunk (the turn stored, its rivers
   * re-solved by `multiwayRiverSolve`; EVs net from the turn's start). Takes the solve slot (refused while
   * another solve runs); a live turn already running is cancelled for it. Progress: `onMultiwayTurnProgress`.
   * Rejects with "cancelled" when stopped.
   */
  multiwayTurnSolve: async (req: MultiwayTurnRequest): Promise<Uint8Array> =>
    new Uint8Array(await invoke<ArrayBuffer>("multiway_turn_solve", { req })),
  /** (§5 M7) Stops the live turn running (only `key`'s, when given); false when none runs. */
  multiwayTurnCancel: (key: string | null = null) => invoke<boolean>("multiway_turn_cancel", { key }),
  /** (R5.5) The user's settings per tournament (`site:id` keys), kept in the store only; a save or delete re-queues its hands. */
  tournamentSettingsList: () =>
    invoke<{ key: string; settings: Record<string, unknown>; updatedAt: string }[]>("tournament_settings_list"),
  tournamentSettingsSave: (key: string, settings: Record<string, unknown>) =>
    invoke<number>("tournament_settings_save", { key, settings }),
  tournamentSettingsDelete: (key: string) => invoke<boolean>("tournament_settings_delete", { key }),
  /** (R5.4) The session review over the store: `SessionReview`'s shape, each hand with its `smallBlind`. */
  sessionReview: (version: string, at: string | null, gapMinutes: number, limit: number, kind: HandsGameKind | null) =>
    invoke<Record<string, unknown>>("session_review", { version, at, gapMinutes, limit, kind }),
  /** (#425) The review of every hand of the Hands screen's filter, the same shape; only the analysed ones when asked. */
  handsReview: (version: string, filter: HandFilter, analysedOnly: boolean, limit: number) =>
    invoke<Record<string, unknown>>("hands_review", { version, filter, analysedOnly, limit }),
  reviewSessions: (gapMinutes: number, since: string | null, limit: number, kind: HandsGameKind | null) =>
    invoke<{ startedAt: string; endedAt: string; hands: number; tables: number; netBbMilli: number | null }[]>(
      "review_sessions",
      { gapMinutes, since, limit, kind },
    ),
  sessionPreflop: (version: string, startedAt: string, endedAt: string) =>
    invoke<SessionPreflopDto[]>("session_preflop", { version, startedAt, endedAt }),
  reviewHands: (version: string, keys: string[]) => invoke<Record<string, Record<string, unknown>>>("review_hands", { version, keys }),
  /** (R5.4) The own charts against the hands played. */
  chartPlayed: (version: string, query: CompareDto) =>
    invoke<{ from: string | null; to: string | null; cells: CompareCellDto[] }>("chart_played", { version, query }),
  chartExamples: (version: string, query: CompareDto, key: string, cls: number, action: string, limit: number) =>
    invoke<ChartExampleDto[]>("chart_examples", { version, query, key, cls, action, limit }),
  /** (R5.4) The leak finder's top three: three samples of spot sums, and a leak's costliest decisions. */
  /** analysis/45: the multiway hands' sums (`review::multiway_summary`). */
  multiwaySummary: (version: string) => invoke<MultiwaySummaryDto>("multiway_summary", { version }),
  /** The costliest graded decisions of one pot kind (`mw` or `bomb`). */
  potKindDecisions: (version: string, kind: "mw" | "bomb", limit: number) =>
    invoke<PotKindDecisionDto[]>("pot_kind_decisions", { version, kind, limit }),
  /** Every stored bomb pot's PHF JSON, for the Bomb pots tab to sum. */
  bombPotPhfs: () => invoke<string[]>("bomb_pot_phfs"),
  topLeaks: (version: string, filters: LeakFiltersDto, period: string) =>
    invoke<TopLeaksDto>("top_leaks", { version, filters, period }),
  /** A leak's examples on its table (`hu`, `9max`, `other`) and pot (`3bp`, `4bp`, `other`); null: every one. */
  leakExamples: (
    version: string,
    filters: LeakFiltersDto,
    days: { from: string; to: string } | null,
    keys: string[],
    limit: number,
    table: string | null = null,
    pot: string | null = null,
  ) => invoke<LeakExampleDto[]>("leak_examples", { version, filters, days, keys, table, pot, limit }),
  /** (Analytics Step 2) The stat checker's sums and examples over the store's checker rows. */
  analyticsChecker: (version: string, filters: CheckerFilters) =>
    invoke<CheckerSums>("analytics_checker", { version, filters }),
  /** The Pool tab's sums (docs/ANALYTICS.md Step 10, `rail_store::pool`). */
  analyticsPool: (filters: PoolFilters) => invoke<PoolSums>("analytics_pool", { filters }),
  analyticsCheckerExamples: (version: string, filters: CheckerFilters, query: CheckerExampleQuery) =>
    invoke<CheckerExample[]>("analytics_checker_examples", { version, filters, query }),
  dev: {
    pickFile: () => invoke<string | null>("dev_pick_file"),
    convertFile: (path: string) => invoke<ConvertSummary>("convert_file", { path }),
  },
};

/**
 * Call `onChange` whenever the watcher's status changed (an import, a
 * folder's state, backfill progress; at most once a second). Returns the
 * function that stops listening. Outside the app it does nothing.
 */
export function onWatcherChanged(onChange: () => void): () => void {
  return onAppEvent("watcher-changed", onChange);
}

/**
 * Call `onChange` whenever the statistics the screens show may have changed:
 * hands arrived (`watcher-changed`), or a recompute swapped new statistics in
 * (R2.11, `stats-changed`).
 */
export function onStatsDataChanged(onChange: () => void): () => void {
  const watcher = onWatcherChanged(onChange);
  const stats = onAppEvent("stats-changed", onChange);
  return () => {
    watcher();
    stats();
  };
}

/** A big delete's progress (`hands_delete`): hands done of the total. */
export function onHandsDeleteProgress(onChange: (progress: { done: number; total: number }) => void): () => void {
  return onAppEvent("hands-delete-progress", onChange);
}

/** Call `onChange` whenever the sync status changed (R1.9; at most once a second). */
export function onSyncChanged(onChange: () => void): () => void {
  return onAppEvent("sync-changed", onChange);
}

/** Call `onChange` whenever the account's status changed (R1.7). */
export function onAccountChanged(onChange: () => void): () => void {
  return onAppEvent("account-changed", onChange);
}

/** (AoF tracker) Call `onChange` whenever whether the account has AoF access may have changed. */
export function onProfileChanged(onChange: () => void): () => void {
  return onAppEvent("profile-changed", onChange);
}

/** (AoF tracker) Call `onChange` when a download of the tables starts or ends. */
export function onAofChanged(onChange: () => void): () => void {
  return onAppEvent("aof-changed", onChange);
}

/** (AoF tracker) Call `onEvent` with an adjustment job's progress, and once when it ends. */
export function onAofAdjust(onEvent: (event: AofAdjustEvent) => void): () => void {
  return onAppEvent<AofAdjustEvent>("aof-adjust", onEvent);
}

/** (R6.4) Call `onChange` whenever what the plan allows changed. */
export function onEntitlementsChanged(onChange: () => void): () => void {
  return onAppEvent("entitlements-changed", onChange);
}

/** The sidebar's update card: the update's status, on every change (download progress at most a few times a second). */
export function onUpdatesChanged(onChange: (status: UpdateStatus) => void): () => void {
  return onAppEvent<UpdateStatus>("updates-changed", onChange);
}

/** (R3.8) The HUD popup was moved to another panel: read it again. */
export function onHudPopupChanged(onChange: () => void): () => void {
  return onAppEvent("hud-popup-changed", onChange);
}

/** (R3.9) A sync brought another computer's HUD designs or layouts. */
export function onHudLayoutsChanged(onChange: () => void): () => void {
  return onAppEvent("hud-layouts-changed", onChange);
}

/** (R3.10) The HUD's tables or refused windows changed. */
export function onHudStatusChanged(onChange: () => void): () => void {
  return onAppEvent("hud-status-changed", onChange);
}

/** (T3) A sync brought another computer's tiling or RNG settings. */
export function onTilingSettingsChanged(onChange: () => void): () => void {
  return onAppEvent("tiling-settings-changed", onChange);
}

/** The RNG box's number changed outside it (the "Roll the RNG" hotkey). */
export function onRngBoxRolled(onRoll: (n: number) => void): () => void {
  return onAppEvent<number>("rng-box-rolled", onRoll);
}

/** The RNG settings were saved; `from` is the window that saved them ("main", "rng-panel", "rng-box"). */
export function onRngSettingsSaved(onSaved: (from: string) => void): () => void {
  return onAppEvent<{ from: string }>("rng-settings-changed", (payload) => onSaved(payload.from));
}

/** The RNG box's look or place changed (Settings saved, a sync pull). */
export function onRngBoxStyle(onStyle: (settings: RngSettings) => void): () => void {
  return onAppEvent<RngSettings>("rng-box-style", onStyle);
}

/** (T7) A hotkey was bound, found taken, or paused: ask `hotkeyStatus` again. */
export function onHotkeysChanged(onChange: () => void): () => void {
  return onAppEvent("hotkeys-changed", onChange);
}

/** (R3.10) The room list in force changed (an update from the web). */
export function onHudPolicyChanged(onChange: () => void): () => void {
  return onAppEvent("hud-policy-changed", onChange);
}

/** (R3.8, A10) Whether the HUD has any table open, on each change. */
export function onTablesOpen(onChange: (open: boolean) => void): () => void {
  return onAppEvent<boolean>("hud-tables-open", onChange);
}

/** `hud::OpenPlayer`: "show this player" from the HUD popup. */
export interface OpenPlayer {
  site: string;
  name: string;
  scope: string;
}

/** (R3.8) The HUD popup's "Open in Rail". */
export function onOpenPlayer(onOpen: (player: OpenPlayer) => void): () => void {
  return onAppEvent<OpenPlayer>("hud-open-player", onOpen);
}

/**
 * What the replayer window shows: a hand, and the hands it steps through
 * (empty, or two or more with the hand among them).
 */
export interface ReplayerShow {
  hand: string;
  list: string[];
}

/** An export written (`handsExport`). */
export interface HandsExported {
  path: string;
  hands: number;
  /** Asked for but no longer in the store: left out. */
  missing: number;
}

/** The replayer window: show this hand (from `replayerOpen` / `replayerOpenList`). */
export function onReplayerHand(onHand: (show: ReplayerShow) => void): () => void {
  return onAppEvent<ReplayerShow>("replayer-hand", onHand);
}

/** The main window: the replayer window now shows this hand. */
export function onReplayerShowing(onHand: (handKey: string) => void): () => void {
  return onAppEvent<string>("replayer-showing", onHand);
}

/** The main window: go to this screen (a link in the replayer window). */
export function onOpenRoute(onRoute: (href: string) => void): () => void {
  return onAppEvent<string>("open-route", onRoute);
}

/** The main window: the replayer window closed. */
export function onReplayerClosed(onClosed: () => void): () => void {
  return onAppEvent("replayer-closed", onClosed);
}

/** A hand's tags or note changed in the replayer window (the list shows it). */
export interface HandAnnotated {
  handKey: string;
  annotations: HandAnnotations;
}

export function emitHandAnnotated(change: HandAnnotated): void {
  if (inApp) emit("hand-annotated", change).catch(() => undefined);
}

export function onHandAnnotated(onChange: (change: HandAnnotated) => void): () => void {
  return onAppEvent<HandAnnotated>("hand-annotated", onChange);
}

/** (docs/MULTIWAY.md §5 M4) Every multiway solve's progress; the returned function stops listening. */
export function onMultiwayProgress(onProgress: (progress: MultiwayProgress) => void): () => void {
  return onAppEvent<MultiwayProgress>(MULTIWAY_PROGRESS_EVENT, onProgress);
}

/** (§5 M7) Every live turn's progress; the returned function stops listening. */
export function onMultiwayTurnProgress(onProgress: (progress: MultiwayTurnProgress) => void): () => void {
  return onAppEvent<MultiwayTurnProgress>(MULTIWAY_TURN_PROGRESS_EVENT, onProgress);
}

/** Every multiway solve's end (its row saved by then); the returned function stops listening. */
export function onMultiwayDone(onDone: (done: MultiwayDone) => void): () => void {
  return onAppEvent<MultiwayDone>(MULTIWAY_DONE_EVENT, onDone);
}

function onAppEvent<T = unknown>(name: string, onChange: (payload: T) => void): () => void {
  if (!inApp) {
    return () => undefined;
  }
  let stop: (() => void) | null = null;
  let stopped = false;
  listen<T>(name, (event) => onChange(event.payload))
    .then((unlisten) => {
      if (stopped) {
        unlisten();
      } else {
        stop = unlisten;
      }
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    stop?.();
  };
}

/** A rejected `invoke` carries the command's `Err(String)`. */
/** One graded trainer answer as the account keeps it (`rail_sync::ingest::TrainerResultRow`). */
export interface TrainerResultDto {
  mode: "preflop" | "flop" | "river" | "drill";
  family: string;
  spot: string;
  position: string | null;
  hand_class: string | null;
  grade: string;
  ev_loss_bb: number;
  ev_loss_pot: number;
  score: number;
}

/** The errors `trainer_results_record` answers with a code: the answers wait and go later. */
export const TRAINER_SYNC_WAIT = ["signedOut", "rateLimited", "plan", "unavailable", "unreachable"] as const;

/** A feedback report as `feedback_send` takes it (`src-tauri/src/feedback.rs`). */
export interface FeedbackInput {
  kind: "bug" | "feature" | "question";
  message: string;
  email: string | null;
  website: string;
  /** Data URLs. */
  images: string[];
  /** The screen it was sent from. */
  page: string;
  locale: string;
}

/** A share link made by `hand_share`. */
export interface HandShare {
  slug: string;
  url: string;
}

/** The errors `hand_share` answers with a code rather than a sentence. */
export type ShareErrorCode = "signedOut" | "rateLimited" | "unavailable" | "missing";

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
