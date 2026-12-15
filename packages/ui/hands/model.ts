/**
 * The Hands screen's data, as both surfaces hand it over (R4.5b).
 *
 * The screen (`HandsScreen.tsx`) was the desktop app's (R2.7a); since R4.5
 * the web's library renders it too. Each surface keeps its own data layer and
 * implements `HandsSource` over it: the app over Tauri commands into its local
 * store (`app/src/lib/handsSource.ts`), the web over Supabase
 * (`web/src/lib/db/handsSource.ts`, `library_page` / `library_facets`).
 * The shapes are the app's store DTOs (`hands::HandRowDto`, `FacetsDto`), with
 * the few fields only one surface has made optional.
 */

/** What the list is asked for: every group "any" when empty. */
export interface HandFilter {
  sites?: string[];
  formats?: string[];
  variants?: string[];
  limits?: string[];
  /** `hu`, `6max`, `full`. */
  sizes?: string[];
  /** `USD:200`, `chips`. */
  stakes?: string[];
  positions?: string[];
  potTypes?: string[];
  /** `won`, `lost`, `even`. */
  results?: string[];
  /** The hero's starting stack: `0-40`, `40-80`, `80-120`, `120+` (big blinds; `config/stats/stack-buckets.json`). */
  stacks?: string[];
  /**
   * The hero's effective stack at its first preflop action, the same buckets
   * (docs/ANALYTICS.md Step 11; desktop `hand_list.eff_stack_tenths`, web
   * `hand_facts.eff_stack_tenths`).
   */
  effStacks?: string[];
  allIn?: boolean | null;
  hasNote?: boolean | null;
  tags?: string[];
  /** ISO instants: from (inclusive), to (exclusive). */
  from?: string | null;
  to?: string | null;
  /** Hands this opponent was dealt into (the app's Players screen). */
  player?: PlayerRef | null;
  /** This opponent's own hands, every hero filter on their seat (the app's Players screen). */
  subject?: PlayerRef | null;
  /**
   * Searches (the web's library had them before R4.5; `HandsSource.features
   * .search`): every one of these cards in the hero's hand, the hero's
   * starting-hand class, every one of these cards on the board, a name at
   * the table.
   */
  heroCards?: string[];
  heroHandClasses?: string[];
  board?: string[];
  /** Ranks on the board whatever their suits ("K75"): all of them. */
  boardRanks?: string[];
  /** The filter builder's groups (V1, 2026-11-05; the desktop store's). */
  acts?: string[][];
  flopSuits?: string[];
  flopPairing?: string[];
  flopHigh?: string[];
  flopConnect?: string[];
  players?: string[];
  conditions?: string[];
  weekdays?: number[];
  dayParts?: string[];
  utcOffsetMinutes?: number;
  lastHands?: number;
  heroStackMin?: number;
  heroStackMax?: number;
  netMin?: number;
  netMax?: number;
  /** The total pot, from and to: big blinds, or the table's money (cash hands only). */
  potMin?: number;
  potMax?: number;
  potUnit?: "bb" | "money";
  grades?: string[];
  evLossMin?: number;
  knownCards?: boolean | null;
  /** The builder's PHF facts (schema 19; the desktop store's). */
  openMin?: number;
  openMax?: number;
  flopSizes?: string[];
  turnSizes?: string[];
  riverSizes?: string[];
  flopMade?: string[];
  turnMade?: string[];
  riverMade?: string[];
  kickers?: string[];
  flopDraws?: string[];
  turnDraws?: string[];
  vsPositions?: string[];
  positionFlop?: string[];
  playersFlop?: string[];
  vsTypes?: string[];
  vsVpipMin?: number;
  vsVpipMax?: number;
  buyInMin?: number;
  buyInMax?: number;
  bounty?: boolean | null;
  levels?: string[];
  /** The hero's first bet or raise per street: from, to, percent of the pot. */
  flopPctMin?: number;
  flopPctMax?: number;
  turnPctMin?: number;
  turnPctMax?: number;
  riverPctMin?: number;
  riverPctMax?: number;
  /** Caught bluffing on any of these streets (`flop`, `turn`, `river`): the hero, an opponent (schema 23). */
  heroBluffs?: string[];
  vsBluffs?: string[];
  playerName?: string | null;
  /** Only hands that went to showdown (`true`), or only the others. */
  showdown?: boolean | null;
  /**
   * The web library's other filters (`HandsSource.features.more`): a part of
   * the table's name; the smallest total pot in the hand's own unit (25 is
   * $25 at a dollar table, 25 chips in a tournament); any of these positions
   * reached showdown / won a pot; what the room's names are
   * (`none`, `positional`, `opaque-id`).
   */
  tableName?: string | null;
  minPot?: number | null;
  showdownPositions?: string[];
  winnerPositions?: string[];
  anonymizations?: string[];
  /** `HandsSource.features.sorts`; newest first when absent. */
  sort?: HandSort;
  /** The pot's and the result's orders in each hand's money, as the list shows them (`$`); big blinds when absent. */
  sortUnit?: "bb" | "money";
}

/**
 * The list's orders, one per column direction (the column headers sort since
 * 2026-11-05). `newest` is the only one every source has.
 */
export type HandSort =
  | "newest"
  | "oldest"
  | "pot"
  | "potAsc"
  | "won"
  | "lost"
  | "stakes"
  | "stakesAsc"
  | "position"
  | "positionDesc";

/** Filters a source may offer beyond the common groups (the web library's). */
export type MoreFilter = "tableName" | "minPot" | "showdownPositions" | "winnerPositions" | "anonymization";

/** An opponent of a room with real screen names: the site key and the name as printed. */
export interface PlayerRef {
  site: string;
  player: string;
}

/** Where the next page starts; opaque to the screen (each source has its own). */
export type HandCursor = unknown;

/** One row of the list. Money in minor units. */
export interface HandRow {
  /** The row's key: the app's hand key, the web's `hands.id`. */
  handKey: string;
  site: string;
  siteName: string;
  siteHandId: string;
  playedAt: string | null;
  gameFormat: string;
  variant: string;
  limitType: string;
  currency: string;
  currencySymbol: string;
  minorUnits: number;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  maxSeats: number;
  tableName: string | null;
  heroPosition: string | null;
  heroCards: string[];
  board: string[];
  heroNet: number | null;
  /** Thousandths of a big blind. */
  heroNetBbMilli: number | null;
  /** All in with cards to come. */
  allIn: boolean;
  /** The all-in EV result where it differs from the result. */
  evNet: number | null;
  evNetBbMilli: number | null;
  /** Waiting for the background EV pass. */
  evPending: boolean;
  potType: string;
  totalPot: number;
  showdown: boolean;
  hasNote: boolean;
  tags: string[];
  /** The hero's starting-hand class (`AKs`), where the source has it. */
  heroHandClass?: string | null;
  /** The room's names are seat labels that change every hand (Ignition): a mark in the list. */
  positionalNames?: boolean;
}

export interface HandPage {
  rows: HandRow[];
  next: HandCursor | null;
}

export interface FacetCount {
  value: string;
  count: number;
}

export interface SiteFacet extends FacetCount {
  name: string;
}

export interface StakeFacet extends FacetCount {
  currency: string | null;
  currencySymbol: string | null;
  minorUnits: number | null;
  smallBlind: number | null;
  bigBlind: number | null;
}

/** Each group counted as if its own selection were left out. */
export interface HandFacets {
  total: number;
  /** Every hand the reader has, for "N of M hands" (the web; the app asks its store). */
  library?: number;
  sites: SiteFacet[];
  formats: FacetCount[];
  variants: FacetCount[];
  limits: FacetCount[];
  sizes: FacetCount[];
  stakes: StakeFacet[];
  positions: FacetCount[];
  potTypes: FacetCount[];
  results: FacetCount[];
  stacks: FacetCount[];
  allIn: FacetCount[];
  /** Every tag in use, with its hands (a source with tags). */
  tags: FacetCount[];
  /** Hands with a note (a source with notes). */
  noted: number;
  /** What the rooms' names are, `none` / `positional` / `opaque-id` (a source with that filter). */
  anonymizations?: FacetCount[];
}

/** A saved filter: its id, its name and the screen's state as JSON. */
export interface SavedFilter {
  id: number | string;
  name: string;
  filter: string;
}

/** Whose saved filters: the Hands screen's or Reports'. */
export type FilterScreen = "hands" | "reports";

/** The saved filters a surface keeps, if it keeps any. */
export interface SavedFiltersSource {
  list(screen: FilterScreen): Promise<SavedFilter[]>;
  /** Saves (the same name replaces) and returns the list. */
  save(name: string, filter: string, screen: FilterScreen): Promise<SavedFilter[]>;
  remove(id: SavedFilter["id"], screen: FilterScreen): Promise<SavedFilter[]>;
}

/** A hand's note (null: none) and tags. */
export interface HandAnnotations {
  note: string | null;
  tags: string[];
}

/** A hand's note or tags changed: which hand, and what it has now. */
export interface HandAnnotated {
  handKey: string;
  annotations: HandAnnotations;
}

/** The tag menu's data: the tags in use (the most used first), and the chosen hands' own. */
export interface HandMarks {
  known: string[];
  hands: { handKey: string; tags: string[] }[];
}

/**
 * A hand's tags and note (`HandNotes`, the open hand's header) and tagging
 * several hands at once (`MarkPanel`, the lists' Tag menu and bar), where a
 * surface keeps them: the app's local store (`app/src/lib/handsSource.ts`),
 * the web's account (`hand_annotation`, `set_hand_note`, `mark_hands`).
 * Keys are the list rows' `handKey`.
 */
export interface AnnotationsSource {
  get(handKey: string): Promise<HandAnnotations>;
  /** A blank note removes it. */
  setNote(handKey: string, note: string): Promise<HandAnnotations>;
  addTag(handKey: string, tag: string): Promise<HandAnnotations>;
  removeTag(handKey: string, tag: string): Promise<HandAnnotations>;
  marks(handKeys: string[]): Promise<HandMarks>;
  /**
   * Puts `tag` on every hand of `handKeys` (`on`) or takes it off; each
   * hand's note and tags after. Tells `onAnnotated`'s listeners of each.
   */
  mark(handKeys: string[], tag: string, on: boolean): Promise<HandAnnotated[]>;
  /** A hand's tags changed elsewhere (a list's Tag menu, another window); returns the unsubscribe. */
  onAnnotated(listener: (change: HandAnnotated) => void): () => void;
}

/** What the screen asks a surface for. */
/** One session of the hero's, for the date's session picker. */
export interface HandSession {
  startedAt: string;
  endedAt: string;
  hands: number;
}

export interface HandsSource {
  page(filter: HandFilter, after: HandCursor | null, limit: number): Promise<HandPage>;
  /** The latest sessions of one kind of game (the date's session picker), where the source knows them. */
  sessions?: (kind: "cash" | "tournament" | null) => Promise<HandSession[]>;
  facets(filter: HandFilter): Promise<HandFacets>;
  /**
   * Tells the screen the hands changed (an import, a sync, another tab);
   * returns the unsubscribe. The screen re-reads its first page and puts what
   * is newer on top.
   */
  onChanged?(listener: () => void): () => void;
  /** What this source can do beyond the common list. */
  features: HandsFeatures;
  savedFilters?: SavedFiltersSource;
  /** Tags and notes, where the source keeps them (with `features.annotations`). */
  annotations?: AnnotationsSource;
}

export interface HandsFeatures {
  /** Tags and notes: their filter groups and the list's marks. */
  annotations: boolean;
  /** The searches of `HandFilter` (cards, class, board, a name, showdown). */
  search: boolean;
  /** The orders it can list in, besides newest first. */
  sorts: HandSort[];
  /** The filter builder's groups (V1): the hero's actions, the texture, ... (the desktop store). */
  builder?: boolean;
  /**
   * Some of the builder's groups (`GroupId`s), where a source reads only those
   * (the web, 2026-11-16: the groups a hand's columns answer). Ignored with
   * `builder`.
   */
  builderGroups?: readonly string[];
  /**
   * The other filters it has; the screen hides the rest. The position lists,
   * the table and the minimum pot narrow the counts and have none of their
   * own; the names group is counted.
   */
  more: MoreFilter[];
  /**
   * Sums by the rollups only - the dates, the room, the stake, the hero's
   * position and the game - and cannot read the hands one by one: the web's
   * report summaries, for now. Every other group is then not offered.
   */
  rollupsOnly?: boolean;
}

/** The text a surface reports for a failed call. */
export function errorText(reason: unknown): string {
  if (reason instanceof Error) return reason.message;
  if (typeof reason === "string") return reason;
  if (reason && typeof reason === "object" && "message" in reason && typeof reason.message === "string") {
    return reason.message;
  }
  return String(reason);
}
