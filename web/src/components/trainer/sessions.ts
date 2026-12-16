/**
 * Training sessions (`docs/TRAINER.md` §7): a name and the Trainer's
 * settings, fixed for the session's life, and every answer given in it. The
 * player picks what to train once, trains it any day, and reviews its
 * history; a change of settings starts a new session.
 *
 * Each answer keeps the deal that gave its spot (`SpotRef`: the request and
 * the seed - the generators are pure in their seed), so a session can deal a
 * spot again ("repeat played spots") and show what the player answered then.
 *
 * Pure apart from the stores ({@link syncedSessionStore}: names and settings
 * in the account, answers on this device; {@link localSessionStore}: all on
 * this device). This device's storage may fail - then the session lives for
 * the visit.
 */

import {
  GRADES,
  type DecisionAnalysis,
  type Grade,
} from "../../lib/analysis/types";
import type { TrainerSpot } from "../../lib/training";
import { ANALYTICS } from "../../lib/stats/analytics";
import type { TrainerDict } from "./host";
import { walkLine } from "../../lib/analysis/reports";
import { flopPlayersOf } from "../../lib/analysis/flopLibrary";
import type { StreetLineId } from "../../lib/training";
import {
  DEFAULT_SETTINGS,
  parseSettings,
  pickedSteps,
  seatsAt,
  settingsFields,
  streetSizes,
  type Repeat,
  type SpotRequest,
  type TrainerSettings,
} from "./settings";

/** The deal that gives a spot again. */
export interface SpotRef {
  request: SpotRequest;
  seed: number;
}

/** One graded answer in a session. */
export interface SessionAnswer {
  /** ISO time. */
  at: string;
  street: "preflop" | "flop" | "turn" | "river";
  /** The hero's cards and the board, `Kd` each, concatenated. */
  cards: string;
  board: string;
  /** What makes two answers the same spot ({@link spotKey}). */
  spotKey: string;
  position: string | null;
  handClass: string | null;
  /** The answer as its button read, and the reference's best move. */
  move: string;
  best: string;
  grade: Grade;
  evLoss: number;
  score: number;
  /** Null for a whole hand's decision (not dealt again). */
  ref: SpotRef | null;
  /**
   * The answer's action (`fold`, `check`, `call`, `bet`, `raise`) and the
   * reference's frequency of each action for the hand: what the goal from
   * Analytics counts (`analytics.ts`, `drillGoal`). Kept on the device and
   * in the visit; the account keeps neither, so an answer read back from it
   * has none.
   */
  action?: string;
  mix?: Record<string, number>;
}

/** An answer's action and the reference's mix for the hand, from its graded decision. */
export function answerMix(
  decision: Pick<DecisionAnalysis, "action" | "chosen" | "options">,
): { action: string; mix: Record<string, number> } {
  const mix: Record<string, number> = {};
  for (const option of decision.options)
    mix[option.action] =
      Math.round(((mix[option.action] ?? 0) + option.freq) * 10_000) / 10_000;
  const chosen =
    decision.chosen !== null ? decision.options[decision.chosen] : undefined;
  return { action: chosen?.action ?? decision.action, mix };
}

export interface TrainerSession {
  id: string;
  name: string;
  /** The settings that differ from the defaults (`settingsFields`). */
  fields: Record<string, string>;
  archived: boolean;
  createdAt: string;
  playedAt: string;
  /** Answers counted (the store's sums; the session's own answers once loaded). */
  hands: number;
  today: number;
  scoreSum: number;
  evLoss: number;
  counts: Record<Grade, number>;
}

/** Where sessions live: names and settings in the account and answers here ({@link syncedSessionStore}), or all here ({@link localSessionStore}). */
export interface SessionStore {
  list(): Promise<TrainerSession[]>;
  /** Create or update (name, settings, archived). */
  save(
    session: Pick<TrainerSession, "id" | "name" | "fields" | "archived">,
  ): Promise<void>;
  /** The session's answers, oldest first. */
  answers(id: string): Promise<SessionAnswer[]>;
  /** Keep one answer (fire and forget: a failure is retried or dropped by the store). */
  record(id: string, answer: SessionAnswer): void;
}

/** One spot in this many comes back from the session's own. */
export const REPEAT_EVERY: Record<Repeat, number> = {
  off: 0,
  some: 6,
  often: 3,
};
/** A spot answered this recently is not dealt again yet. */
const REPEAT_GAP = 12;

export function emptyCounts(): Record<Grade, number> {
  return Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>;
}

export function newSessionId(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const hex = (n: number) =>
    Array.from({ length: n }, () =>
      Math.floor(Math.random() * 16).toString(16),
    ).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${(8 + Math.floor(Math.random() * 4)).toString(16)}${hex(3)}-${hex(12)}`;
}

/** The settings a session trains. */
export function sessionSettings(
  session: Pick<TrainerSession, "fields">,
): TrainerSettings {
  return parseSettings(session.fields);
}

/**
 * Whether two settings deal and train the same: every field but the panels
 * shown (strategy, range), which change nothing about the spots.
 */
export function sameTraining(a: TrainerSettings, b: TrainerSettings): boolean {
  const strip = (s: TrainerSettings) => {
    // Analytics' figures (your rate, the target, the cost) change with every new hand; the stat and the spot do not.
    const from = s.from
      ? {
          stat: s.from.stat,
          spot: s.from.spot,
          you: null,
          ref: null,
          cost: null,
        }
      : null;
    const fields = settingsFields({
      ...s,
      from,
      strategy: DEFAULT_SETTINGS.strategy,
      range: DEFAULT_SETTINGS.range,
    });
    return JSON.stringify(
      Object.keys(fields)
        .sort()
        .map((k) => [k, fields[k]]),
    );
  };
  return strip(a) === strip(b);
}

/** The key two answers share when they were given on the same spot: the same node and the same cards. */
export function spotKey(spot: TrainerSpot): string {
  const cards = [...spot.cards].sort().join("");
  if (spot.kind === "preflop")
    return ["preflop", spot.set, spot.line || "-", spot.hero, cards].join("|");
  const node =
    spot.kind === "flop"
      ? `${spot.lineId}:${spot.path}`
      : `${spot.lineId}:${spot.facing?.kind ?? "x"}`;
  return [
    spot.kind,
    spot.set,
    node,
    spot.hero,
    cards,
    spot.board.join(""),
  ].join("|");
}

/** A key for a whole hand's decision: its street, the hero's seat, cards and board. */
export function handDecisionKey(
  street: string,
  hero: string,
  cards: readonly string[],
  board: readonly string[],
): string {
  return [
    "hand",
    street,
    hero,
    [...cards].sort().join(""),
    board.join(""),
  ].join("|");
}

export const cardsText = (cards: readonly string[]) => cards.join("");
export const cardsOf = (text: string): string[] => text.match(/../g) ?? [];

/* ----------------------------------------------------------- figures - */

export interface SessionFigures {
  hands: number;
  /** Mean move score, 0–100; null before the first answer. */
  score: number | null;
  evLoss: number;
  counts: Record<Grade, number>;
  bestStreak: number;
  /** Spots answered more than once, and how many of their latest answers were right. */
  repeated: number;
  repeatedRight: number;
}

const RIGHT: readonly Grade[] = ["perfect", "good"];

export function figuresOf(answers: readonly SessionAnswer[]): SessionFigures {
  const counts = emptyCounts();
  let scoreSum = 0;
  let evLoss = 0;
  let streak = 0;
  let bestStreak = 0;
  const bySpot = new Map<string, SessionAnswer[]>();
  for (const a of answers) {
    counts[a.grade] += 1;
    scoreSum += a.score;
    evLoss += Math.max(0, a.evLoss);
    streak = RIGHT.includes(a.grade) ? streak + 1 : 0;
    bestStreak = Math.max(bestStreak, streak);
    const list = bySpot.get(a.spotKey);
    if (list) list.push(a);
    else bySpot.set(a.spotKey, [a]);
  }
  let repeated = 0;
  let repeatedRight = 0;
  for (const list of bySpot.values()) {
    if (list.length < 2) continue;
    repeated += 1;
    if (RIGHT.includes(list[list.length - 1].grade)) repeatedRight += 1;
  }
  return {
    hands: answers.length,
    score: answers.length ? scoreSum / answers.length : null,
    evLoss,
    counts,
    bestStreak,
    repeated,
    repeatedRight,
  };
}

/** The answers given since local midnight. */
export function todayOf(
  answers: readonly SessionAnswer[],
  now = new Date(),
): SessionAnswer[] {
  const from = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  return answers.filter((a) => Date.parse(a.at) >= from);
}

/** A session's list figures from its answers (a store that keeps answers, not sums). */
export function sessionTotals(
  answers: readonly SessionAnswer[],
  now = new Date(),
): Pick<TrainerSession, "hands" | "today" | "scoreSum" | "evLoss" | "counts"> {
  const counts = emptyCounts();
  let scoreSum = 0;
  let evLoss = 0;
  for (const a of answers) {
    counts[a.grade] += 1;
    scoreSum += a.score;
    evLoss += Math.max(0, a.evLoss);
  }
  return {
    hands: answers.length,
    today: todayOf(answers, now).length,
    scoreSum,
    evLoss,
    counts,
  };
}

/* ------------------------------------------------------------ repeats - */

/**
 * The spot to deal again, or null for a new one: about one deal in
 * `REPEAT_EVERY[repeat]`, a spot of the session's own whose latest answer was
 * worst (mistakes first), not answered in the last few deals. `roll` is a
 * number in [0, 1).
 */
export function pickRepeat(
  answers: readonly SessionAnswer[],
  repeat: Repeat,
  roll: number,
  pickRoll: number,
): SessionAnswer | null {
  const every = REPEAT_EVERY[repeat];
  if (!every || roll >= 1 / every) return null;
  const recent = new Set(answers.slice(-REPEAT_GAP).map((a) => a.spotKey));
  const latest = new Map<string, SessionAnswer>();
  for (const a of answers) if (a.ref) latest.set(a.spotKey, a);
  const candidates = [...latest.values()].filter((a) => !recent.has(a.spotKey));
  if (candidates.length === 0) return null;
  const rank = (g: Grade) => GRADES.indexOf(g);
  const worst = Math.max(...candidates.map((a) => rank(a.grade)));
  // Mistakes and worse first; when every latest answer was right, any of them.
  const pool =
    worst >= rank("inaccurate")
      ? candidates.filter((a) => rank(a.grade) >= rank("inaccurate"))
      : candidates;
  return (
    pool[Math.min(pool.length - 1, Math.floor(pickRoll * pool.length))] ?? null
  );
}

/** The earlier answers on a spot, oldest first. */
export function earlierOn(
  answers: readonly SessionAnswer[],
  key: string,
): SessionAnswer[] {
  return answers.filter((a) => a.spotKey === key);
}

/* --------------------------------------------------------------- names - */

/** A session's name from its settings: "BB vs BTN open", "Flop · BTN vs BB · facing a bet". */
/**
 * A picked spot in a few words: the preflop line ("BTN open, BB call"), then
 * where it is trained - preflop the seat to act, else the street with the
 * picked cards and how each street before went ("Turn · AhKd7c X-B33-C").
 */
export function pickedText(s: TrainerSettings, t: TrainerDict): string {
  const seats = seatsAt(s.set);
  const line = s.pre ?? "";
  const { steps, next } = walkLine(line, seats);
  let raises = 0;
  const acts = steps
    .filter((step) => step.code !== "f")
    .map((step) => {
      if (step.code === "r") {
        raises += 1;
        return `${step.position} ${raises === 1 ? "open" : `${raises + 1}-bet`}`;
      }
      if (step.code === "a") return `${step.position} all-in`;
      if (step.code === "k") return `${step.position} check`;
      return `${step.position} ${raises === 0 ? "limp" : "call"}`;
    });
  const parts = [acts.join(", ")];
  if (s.mode === "preflop" || s.mode === "focus") {
    // Nobody has acted yet: the first seat's open ("UTG first in").
    if (next)
      parts.push(acts.length > 0 ? next : t.sessions.names.firstIn(next));
    return parts.filter(Boolean).join(" · ");
  }
  const short = (street: "flop" | "turn", id: StreetLineId) =>
    pickedSteps(id, streetSizes(s.set, line, street, s.flopLine))
      .map(({ type, size }) =>
        type === "bet"
          ? `B${Math.round((size ?? 0) * 100)}`
          : type === "call"
            ? "C"
            : "X",
      )
      .join("-");
  const board = [
    s.flopCards ?? "???",
    s.flopLine ? short("flop", s.flopLine) : null,
    s.flopLine ? (s.turnCard ?? "?") : null,
    s.turnLine ? short("turn", s.turnLine) : null,
    s.turnLine ? (s.riverCard ?? "?") : null,
  ]
    .filter(Boolean)
    .join(" ");
  parts.push(t.modes[s.mode] ?? s.mode);
  if (s.flopCards || s.flopLine) parts.push(board);
  if (s.side !== "any" && line) {
    const [oop, ip] = flopPlayersOf(line, seats);
    parts.push(`${t.hero} ${s.side === "oop" ? oop : ip}`);
  }
  if (s.alternate) parts.push(t.pick.alternate.toLowerCase());
  return parts.filter(Boolean).join(" · ");
}

export function defaultName(s: TrainerSettings, t: TrainerDict): string {
  if (s.pre !== null && s.mode !== "focus")
    return `${pickedText(s, t)}${s.play === "hand" ? ` · ${t.play.hand.toLowerCase()}` : ""}`.slice(
      0,
      60,
    );
  const n = t.sessions.names;
  const lang = t.lang === "hr" ? "hr" : "en";
  let name: string;
  const stat = s.from ? ANALYTICS.get(s.from.stat) : undefined;
  if (stat && s.mode !== "focus") {
    // From Analytics: "Flop · BB vs SB · Fold vs bet · 20–40%".
    const bucket = s.size
      ? ANALYTICS.file.sizeBuckets.find((b) => b.id === s.size)
      : undefined;
    const seats = s.seat ? (s.vs ? t.play.vs(s.seat, s.vs) : s.seat) : null;
    name = [t.modes[s.mode], seats, stat.label[lang], bucket?.label[lang]]
      .filter(Boolean)
      .join(" · ");
    return name.slice(0, 60);
  }
  if (s.mode === "focus") name = t.modes.focus;
  else if (s.mode === "preflop") {
    const seat = s.seat ?? n.anySeat;
    if (s.family === "rfi") name = n.firstIn(seat);
    else if (s.family === "random")
      name =
        s.seat || s.vs
          ? n.versus(seat, s.vs ?? t.any.toLowerCase(), "")
          : t.modes.preflop;
    else {
      // "vs open" after "BB vs BTN" reads "open": the family's own "vs" (or "protiv") is dropped.
      const what =
        s.family === "bvb"
          ? ""
          : (t.families[s.family] ?? s.family)
              .replace(/^(vs|protiv)\s+/i, "")
              .toLowerCase();
      name = n.versus(seat, s.vs ?? t.any.toLowerCase(), what);
    }
  } else {
    const parts: string[] = [t.modes[s.mode]];
    if (s.seat) parts.push(s.seat);
    if (s.pot !== "any") parts.push((t.pots[s.pot] ?? s.pot).toLowerCase());
    if (s.side !== "any") parts.push((t.sides[s.side] ?? s.side).toLowerCase());
    if (s.facing !== "any")
      parts.push(
        `${t.facing.toLowerCase()} ${(t.facings[s.facing] ?? s.facing).toLowerCase()}`,
      );
    // A bet size chosen in the sheet (the catalogue's label, `20–40%`).
    const bucket = s.size
      ? ANALYTICS.file.sizeBuckets.find((b) => b.id === s.size)
      : undefined;
    if (bucket) parts.push(bucket.label[lang]);
    name = parts.join(" · ");
  }
  if (s.play === "hand") name += ` · ${t.play.hand.toLowerCase()}`;
  return name.slice(0, 60);
}

/* --------------------------------------------------------------- times - */

/** "Today 08:40", "Yesterday 21:12", "13 Nov". */
export function whenText(
  iso: string,
  t: TrainerDict,
  locale: string,
  now = new Date(),
): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const day = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const time = at.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
  });
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days === 0) return t.sessions.when.today(time);
  if (days === 1) return t.sessions.when.yesterday(time);
  return at.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    ...(at.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** The local day an answer was given, `YYYY-MM-DD`. */
export function dayOf(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The kind of preflop hand a class is, for the review's grouping. */
export function handType(handClass: string | null): string {
  if (!handClass) return "other";
  const [a, b] = [handClass[0], handClass[1]];
  if (a === b) return "pairs";
  if (a === "A") return "aces";
  const broad = "TJQK";
  if (broad.includes(a) && (broad.includes(b) || a === "K")) return "broadway";
  const order = "23456789TJQKA";
  if (
    handClass.endsWith("s") &&
    Math.abs(order.indexOf(a) - order.indexOf(b)) <= 3
  )
    return "suited";
  return "other";
}

/* ---------------------------------------------------- the list's tools - */

/** Sessions on one page of the list. */
export const SESSION_PAGE_SIZE = 10;

/** Text as a name search compares it: lower case, accents dropped (`cekam` finds `Čekam`). */
function folded(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** The sessions whose name holds every word of the query, in any order; all of them when the query is blank. */
export function searchSessions<T extends Pick<TrainerSession, "name">>(
  sessions: readonly T[],
  query: string,
): T[] {
  const words = folded(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...sessions];
  return sessions.filter((session) => {
    const name = folded(session.name);
    return words.every((word) => name.includes(word));
  });
}

/**
 * The page buttons for `total` pages, `current` among them: every page up to
 * seven, else the first and last pages and the current one's neighbours,
 * a gap (`null`) between pages that do not follow on.
 */
export function pageList(current: number, total: number): (number | null)[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const keep = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((page) => keep.add(page));
  if (current >= total - 2)
    [total - 3, total - 2, total - 1].forEach((page) => keep.add(page));
  const pages = [...keep]
    .filter((page) => page >= 1 && page <= total)
    .sort((a, b) => a - b);
  const out: (number | null)[] = [];
  pages.forEach((page, i) => {
    const before = pages[i - 1];
    if (before !== undefined && page - before > 1) out.push(null);
    out.push(page);
  });
  return out;
}

/* ----------------------------------------------------------- the store - */

const LIST_KEY = "rail.trainer.sessions";
const ANSWERS_KEY = "rail.trainer.session.";
/** Answers kept per session on a device, newest kept. */
export const LOCAL_ANSWERS_MAX = 1500;

/** A session as this device keeps it (its answers under their own key). */
export interface StoredSession {
  id: string;
  name: string;
  fields: Record<string, string>;
  archived: boolean;
  createdAt: string;
  playedAt: string;
  /** Kept in the account as it reads here (synced store only). */
  synced?: boolean;
  /** Changed here since the account last took it (synced store only). */
  dirty?: boolean;
}

/** A session's name and settings as the account keeps them: no answers. */
export type AccountSession = Pick<
  TrainerSession,
  "id" | "name" | "fields" | "archived" | "createdAt" | "playedAt"
>;

/**
 * Where the sessions' names and settings live in the account (the web's
 * database, the app's account through Rust). Their answers never go there:
 * they stay on the device that gave them.
 */
export interface SessionDirectory {
  list(): Promise<AccountSession[]>;
  save(
    session: Pick<TrainerSession, "id" | "name" | "fields" | "archived">,
  ): Promise<void>;
}

/**
 * `trainer_session_list`'s answer (the web's RPC, the app's through Rust):
 * each session's name and settings; its answer sums are ignored, as the
 * answers are on the device. A row without an id or a name is dropped.
 */
export function accountSessionsOf(payload: unknown): AccountSession[] {
  const text = (value: unknown): string =>
    typeof value === "string" ? value : "";
  return (Array.isArray(payload) ? (payload as Record<string, unknown>[]) : [])
    .filter((row) => Boolean(row) && typeof row === "object")
    .map((row) => {
      const settings =
        typeof row.settings === "object" && row.settings !== null
          ? (row.settings as Record<string, unknown>)
          : {};
      return {
        id: text(row.id),
        name: text(row.name),
        fields: settingsFields(parseSettings(settings)),
        archived: row.archived === true,
        createdAt: text(row.created_at),
        playedAt: text(row.played_at),
      };
    })
    .filter((s) => s.id !== "" && s.name !== "");
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Answers read back from storage: anything malformed dropped. */
export function parseAnswers(raw: unknown): SessionAnswer[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is SessionAnswer =>
      Boolean(a) &&
      typeof a.at === "string" &&
      typeof a.spotKey === "string" &&
      typeof a.cards === "string" &&
      (GRADES as readonly string[]).includes(a.grade),
  );
}

const later = (a: string, b: string): string =>
  a.localeCompare(b) >= 0 ? a : b;

/**
 * This device's sessions brought in line with the account's: what the list
 * keeps and which sessions go up.
 *
 *   * A session in the account takes its name, settings and archived flag
 *     from there - unless it was changed here and the account has not taken
 *     the change yet (`dirty`): then this device's goes up.
 *   * A session only here that never reached the account (made here, or
 *     made before sessions were kept in the account) goes up.
 *   * A session only here that the account once had is gone from the
 *     account (another account signed in, or removed there): dropped from
 *     the list. Its answers stay in storage.
 *
 * Last played is the later of the two: the account's is when the session
 * was made, this device's when it was last trained here.
 */
export function mergeSessions(
  local: readonly StoredSession[],
  account: readonly AccountSession[],
): { list: StoredSession[]; push: StoredSession[] } {
  const here = new Map(local.map((s) => [s.id, s]));
  const there = new Set(account.map((s) => s.id));
  const list: StoredSession[] = [];
  const push: StoredSession[] = [];
  for (const remote of account) {
    const mine = here.get(remote.id);
    if (mine?.dirty) {
      const kept = {
        ...mine,
        createdAt: remote.createdAt || mine.createdAt,
        playedAt: later(mine.playedAt, remote.playedAt),
      };
      list.push(kept);
      push.push(kept);
      continue;
    }
    list.push({
      id: remote.id,
      name: remote.name,
      fields: remote.fields,
      archived: remote.archived,
      createdAt: remote.createdAt || mine?.createdAt || remote.playedAt,
      playedAt: mine ? later(mine.playedAt, remote.playedAt) : remote.playedAt,
      synced: true,
    });
  }
  for (const mine of local) {
    if (there.has(mine.id)) continue;
    if (mine.synced && !mine.dirty) continue;
    list.push(mine);
    push.push(mine);
  }
  return { list, push };
}

/** This device's storage of sessions: storage that fails keeps them in memory for the visit. */
function deviceSessions() {
  const memory = new Map<string, unknown>();
  const read = <T>(key: string, fallback: T): T =>
    memory.has(key) ? (memory.get(key) as T) : readJson(key, fallback);
  const write = (key: string, value: unknown) => {
    if (writeJson(key, value)) memory.delete(key);
    else memory.set(key, value);
  };
  const stored = () =>
    read<StoredSession[]>(LIST_KEY, []).filter(
      (s) => s && typeof s.id === "string" && typeof s.name === "string",
    );
  const answersOf = (id: string) =>
    parseAnswers(read<unknown>(ANSWERS_KEY + id, []));
  return {
    stored,
    keep: (list: StoredSession[]) => write(LIST_KEY, list),
    answersOf,
    /** The list with each session's figures from this device's answers, last played first. */
    listed: (): TrainerSession[] =>
      stored()
        .map((s) => ({
          id: s.id,
          name: s.name,
          archived: s.archived,
          createdAt: s.createdAt,
          playedAt: s.playedAt,
          fields: settingsFields(parseSettings(s.fields)),
          ...sessionTotals(answersOf(s.id)),
        }))
        .sort((a, b) => b.playedAt.localeCompare(a.playedAt)),
    /** Create or update one session; `mark` is merged into what is kept. */
    put: (
      session: Pick<TrainerSession, "id" | "name" | "fields" | "archived">,
      mark: Partial<StoredSession> = {},
    ) => {
      const now = new Date().toISOString();
      const list = stored();
      const at = list.findIndex((s) => s.id === session.id);
      const before = at >= 0 ? list[at] : undefined;
      const next: StoredSession = {
        ...before,
        id: session.id,
        name: session.name.trim().slice(0, 60),
        fields: session.fields,
        archived: session.archived,
        createdAt: before?.createdAt ?? now,
        playedAt: before?.playedAt ?? now,
        ...mark,
      };
      write(
        LIST_KEY,
        at >= 0 ? list.map((s, i) => (i === at ? next : s)) : [next, ...list],
      );
    },
    /** Mark sessions as the account now has them (unless changed here meanwhile). */
    taken: (ids: ReadonlySet<string>, sent: ReadonlyMap<string, string>) =>
      write(
        LIST_KEY,
        stored().map((s) =>
          ids.has(s.id) &&
          sent.get(s.id) === JSON.stringify([s.name, s.fields, s.archived])
            ? { ...s, synced: true, dirty: false }
            : s,
        ),
      ),
    record: (id: string, answer: SessionAnswer) => {
      write(
        ANSWERS_KEY + id,
        [...answersOf(id), answer].slice(-LOCAL_ANSWERS_MAX),
      );
      write(
        LIST_KEY,
        stored().map((s) => (s.id === id ? { ...s, playedAt: answer.at } : s)),
      );
    },
  };
}

/**
 * Sessions on this device only (the web without a database): the list
 * under one key, each session's answers under its own.
 */
export function localSessionStore(): SessionStore {
  const device = deviceSessions();
  return {
    async list() {
      return device.listed();
    },
    async save(session) {
      device.put(session);
    },
    async answers(id) {
      return device.answersOf(id);
    },
    record(id, answer) {
      device.record(id, answer);
    },
  };
}

/**
 * Sessions whose names and settings are kept in the account, so every
 * device signed in to it lists the same sessions, and whose answers stay on
 * the device that gave them (`docs/TRAINER.md` §7): the account keeps no
 * answers. A session is always written here first, so the Trainer works
 * signed out, offline or on a plan without sessions; what the account has
 * not taken yet goes up the next time the list is read.
 */
export function syncedSessionStore(directory: SessionDirectory): SessionStore {
  const device = deviceSessions();
  let pushing: Promise<void> | null = null;

  const send = (sessions: readonly StoredSession[]): Promise<void> => {
    const run = async () => {
      const taken = new Set<string>();
      const sent = new Map<string, string>();
      // One at a time: the account's rate limit counts every save.
      for (const s of sessions) {
        try {
          await directory.save({
            id: s.id,
            name: s.name,
            fields: s.fields,
            archived: s.archived,
          });
          taken.add(s.id);
          sent.set(
            s.id,
            JSON.stringify([s.name.trim().slice(0, 60), s.fields, s.archived]),
          );
        } catch {
          // Signed out, offline, the plan, the rate limit: it goes with the next list.
          break;
        }
      }
      if (taken.size > 0) device.taken(taken, sent);
    };
    pushing = (pushing ?? Promise.resolve()).then(run, run);
    return pushing;
  };

  return {
    async list() {
      let account: AccountSession[];
      try {
        account = await directory.list();
      } catch {
        // Signed out, offline, no plan: this device's sessions.
        return device.listed();
      }
      const { list, push } = mergeSessions(device.stored(), account);
      device.keep(list);
      if (push.length > 0) void send(push);
      return device.listed();
    },
    async save(session) {
      device.put(session, { dirty: true });
      await send([{ ...session, createdAt: "", playedAt: "" }]);
    },
    async answers(id) {
      return device.answersOf(id);
    },
    record(id, answer) {
      device.record(id, answer);
    },
  };
}
