/**
 * The Players screen's data (R4.5c): what a surface answers with, and the
 * `PlayersSource` it implements - the desktop app over its local store
 * (`rail_store::players`, `app/src/lib/playersSource.ts`), the web over its
 * server summaries (`players_list` / `player_profile`,
 * `web/src/lib/db/playersSource.ts`). The shapes are the app's
 * commands' DTOs (`app/src-tauri/src/players.rs`), which the app's `ipc.ts`
 * re-exports.
 *
 * What a surface does not keep it declares (`PlayersFeatures`) and the
 * screen leaves out: the web keeps no colours and no labels (the owner's
 * decision, 2026-10-23: they stay the app's, no sync).
 */
import type { StatPick } from "../hands/filter";
import type { FacetCount, PlayerRef } from "../hands/model";
import type { Shown } from "../model/stats";
import type { StatGroup } from "../reports/model";

export type { PlayerRef };

/** The colour tags, in the order the screen offers them (`rail_store::players::COLOURS`). */
export const PLAYER_COLOURS = ["red", "orange", "yellow", "green", "blue", "purple"] as const;
export type PlayerColour = (typeof PLAYER_COLOURS)[number];

/**
 * Which hands a players query counts: cash games, tournament chips, or both
 * (`"all"`, only the screen's first, unseen query: it says which kind the
 * library has more of). Cash and chips never show together.
 */
export type GameKind = "all" | "cash" | "chips";

/** A kind the screen shows: the Cash / Tournaments toggle. */
export type ShownKind = Exclude<GameKind, "all">;

export const SHOWN_KINDS: ShownKind[] = ["cash", "chips"];

/** A column of the list the reader can sort it by. */
export type PlayerSortColumn = "name" | "room" | "hands" | "result" | "lastSeen";

/** The list's order the reader picked; none: most hands together first. */
export interface PlayerSort {
  column: PlayerSortColumn;
  descending: boolean;
}

/** A first click's direction: the most / the newest first, names and rooms A to Z. */
const FIRST_DESCENDING: Record<PlayerSortColumn, boolean> = {
  name: false,
  room: false,
  hands: true,
  result: true,
  lastSeen: true,
};

/**
 * A header click: another column sorts by it in its first direction, the
 * same column the other way round, and a third click goes back to the
 * list's own order (most hands together first).
 */
export function nextPlayerSort(sort: PlayerSort | null, column: PlayerSortColumn): PlayerSort | null {
  const first = FIRST_DESCENDING[column];
  if (sort === null || sort.column !== column) return { column, descending: first };
  return sort.descending === first ? { column, descending: !first } : null;
}

/** `players::PlayerQueryDto`. */
export interface PlayerQuery {
  /** A prefix of the name, any case. */
  search?: string;
  site?: string | null;
  kind?: GameKind;
  colours?: string[];
  labels?: string[];
  noted?: boolean | null;
  /**
   * The order (the store sorts before it cuts the list); none: most hands
   * together first. Equal values keep that order; players without a result
   * or a date go last either way.
   */
  sort?: PlayerSort | null;
  limit?: number;
}

/** `players::PlayerRowDto`: one opponent in the list. */
export interface PlayerRow {
  site: string;
  siteName: string;
  player: string;
  /** Hands together in the list's kind. */
  hands: number;
  /** The hero's result against them, thousandths of a big blind; null when the list mixes chips with cash. */
  netBbMilli: number | null;
  moneyHands: number;
  firstPlayedAt: string | null;
  lastPlayedAt: string | null;
  colour: PlayerColour | null;
  labels: string[];
  hasNote: boolean;
}

/** `players::PlayerListDto`. */
export interface PlayerList {
  rows: PlayerRow[];
  /** Players the query matches (`rows` are the first of them). */
  matching: number;
  /** Players of the room and kind, before the search and the words. */
  players: number;
  cashHands: number;
  chipsHands: number;
  mixedKind: boolean;
  /** Opponents' hands of rooms that hide names: counted, not listed. */
  hiddenHands: number;
}

/** `players::TogetherDto`: the hero's hands with an opponent and result against them, one kind. */
export interface Together {
  hands: number;
  moneyHands: number;
  netBbMilli: number;
}

/** `players::SeenDto`. */
export interface PlayerSeen {
  /** Their hands counted in the statistics. */
  hands: number;
  firstPlayedAt: string | null;
  lastPlayedAt: string | null;
  cash: Together;
  chips: Together;
}

/** `players::NotesDto`: the user's words on a player. */
export interface PlayerNotes {
  colour: PlayerColour | null;
  note: string;
  labels: string[];
}

/** A stake's label parts (a hand of that stake). */
export interface StakeSample {
  key: string;
  currency: string;
  currencySymbol: string;
  minorUnits: number;
  smallBlind: number;
  bigBlind: number;
}

/** `players::ProfileDto`: one opponent. */
export interface PlayerProfile {
  site: string;
  siteName: string;
  player: string;
  /** null: not an opponent of a room with real names. */
  seen: PlayerSeen | null;
  notes: PlayerNotes;
  /** The profile's sample mixes chips with cash: big-blind statistics withheld. */
  mixedKind: boolean;
  /** Every definition, in the definitions' order; hero-only ones withheld. */
  stats: Shown[];
  columns: string[];
  byPosition: StatGroup[];
  /**
   * Every definition per position class (`EP`, `MP`, `CO`, `BTN`, `SB`, `BB`),
   * in the definitions' order: the statistics matrix's columns. The app's
   * store answers it; a surface without it shows the total column only.
   */
  positionStats?: PositionStats[];
  byStake: StatGroup[];
  bySize: StatGroup[];
  byFormat: StatGroup[];
  stakes: StakeSample[];
  lastPlayedAt: string | null;
}

/** `players::PositionStatsDto`: one position class's statistics. */
export interface PositionStats {
  key: string;
  stats: Shown[];
}

/** The position classes of the statistics matrix, in its order. */
export const POSITION_CLASSES = ["EP", "MP", "CO", "BTN", "SB", "BB"] as const;

/** The seats of a class, as the Position filter names them (`players::position_class`). */
export const CLASS_POSITIONS: Record<(typeof POSITION_CLASSES)[number], readonly string[]> = {
  EP: ["UTG", "UTG+1", "UTG+2"],
  MP: ["MP", "LJ", "HJ"],
  CO: ["CO"],
  BTN: ["BTN"],
  SB: ["SB"],
  BB: ["BB"],
};

/**
 * A statistic of a profile clicked (2026-12-16): the player's own hands behind
 * it - `stat` is `null` for the hands row - at the column's seats (none: all).
 */
export interface ProfilePick {
  stat: StatPick | null;
  positions: readonly string[];
}

/** `players::SiteDto`. */
export interface PlayerSite {
  value: string;
  name: string;
}

/** What a surface keeps of the user's words on a player (a note always). */
export interface PlayersFeatures {
  /** A colour tag per player (the app's). */
  colours: boolean;
  /** Labels (the app's). */
  labels: boolean;
}

/** Where a surface's Players screen reads and writes. */
export interface PlayersSource {
  features: PlayersFeatures;
  list(query: PlayerQuery): Promise<PlayerList>;
  profile(site: string, player: string, kind: GameKind): Promise<PlayerProfile>;
  /** The rooms of the listed opponents, by name (the room filter). */
  sites(): Promise<PlayerSite[]>;
  /** Labels in use and how many players have each (none where `features.labels` is off). */
  labels(): Promise<FacetCount[]>;
  /** Each write answers with the player's words as saved. */
  setNote(site: string, player: string, note: string): Promise<PlayerNotes>;
  setColour(site: string, player: string, colour: PlayerColour | null): Promise<PlayerNotes>;
  addLabel(site: string, player: string, label: string): Promise<PlayerNotes>;
  removeLabel(site: string, player: string, label: string): Promise<PlayerNotes>;
  /** New hands arrived: the list reads again (at most once per throttle). Returns the unsubscribe. */
  onChanged?(listener: () => void): () => void;
}

/** A failure's words. */
export function reasonText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/** `site:player`, a row's key (a site key never holds a colon; a name may). */
export function playerKey(ref: PlayerRef): string {
  return `${ref.site}:${ref.player}`;
}
