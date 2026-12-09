/**
 * The nightly flop-solve queue (`nightly.sh`): which (set, line, flop) the
 * runner solves next, from the hands in the desktop app's store.
 *
 *     cd tests && NIGHTLY_STORE=".../app.rail.desktop/rail.db" NIGHTLY_QUEUE=/path/queue.json \
 *       npx vitest run --config scripts/flop-library/vitest.config.ts nightlyQueue
 *
 * Three parts, in this order (`flop-v2`, since `analysis/48`):
 *
 * 1. **review** - the hands marked "Review" in the app or on the web (the
 *    store's `hand_tags`, synced both ways; tombstones left out;
 *    `NIGHTLY_TAGS`, comma separated, any case), on their exact flop
 *    (canonical), the spot marked first on top.
 * 2. **representatives** - the 100 representative flops (`FLOP_REPRESENTATIVES`,
 *    most covering first) on every heads-up line each published set plays
 *    to the flop (`libraryLine`: the fixed lines and the extra `x-` ones),
 *    line by line: the lines reached at least `MAIN_REACH` first, then the
 *    rest down to `MIN_REACH`, each tier by the line's reach times the share
 *    of the hero's hands on its set (so the set played most goes first).
 *    Every flop the analysis reads maps to one of these.
 * 3. **played** - every heads-up flop the hero saw, on its exact flop
 *    (canonical), most hands first: the hand's own solve in the Solver and
 *    an exact read in the analysis.
 *
 * A hand counts when two players see the flop on a library line
 * (`chunkFor`: the hand's chart set by table and depth, GTO Wizard's sets
 * since `analysis/41`) and, for the played part, the hero is one of them.
 * The runner checks each line can be played on its set (`lineSpot`) and
 * skips spots already solved. `NIGHTLY_REVIEW_ONLY=1` rebuilds the review
 * part and keeps the other two of the existing file (seconds instead of
 * minutes; the runner calls it between batches so a hand marked tonight is
 * next). The store is opened read-only; the queue holds no cards of the
 * owner's and no names.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import * as zlib from "node:zlib";
import { it } from "vitest";

import * as analysis from "../../../web/src/lib/analysis/index.js";
import { CHART_SETS, chartLibrary, handClassOf, loadCharts, type ChartNode, type ChartSet } from "../../../web/src/lib/charts/index.js";
import { FLOP_REPRESENTATIVES } from "../../../web/src/lib/solver/index.js";
import { heroOf, type PhfHand } from "../../../web/src/lib/phf/types.js";
import { buildContext } from "../../../web/src/lib/stats/context.js";

const DATA = join(import.meta.dirname, "../../../web/src/lib/charts/data");
const STORE = process.env.NIGHTLY_STORE ?? "";
const OUT = process.env.NIGHTLY_QUEUE ?? "";
const REVIEW_ONLY = process.env.NIGHTLY_REVIEW_ONLY === "1";
const TAGS = (process.env.NIGHTLY_TAGS ?? "Review")
  .split(",")
  .map((tag) => tag.trim().toLowerCase())
  .filter(Boolean);

export interface QueueSpot {
  set: string;
  line: string;
  flop: string;
  hands: number;
}

// The store keeps each PHF zstd-compressed (node has zstd from 23.8; else the `zstd` command).
const unzstd = (bytes: Uint8Array): Buffer =>
  typeof zlib.zstdDecompressSync === "function"
    ? zlib.zstdDecompressSync(bytes)
    : execFileSync("zstd", ["-dcq"], { input: bytes, maxBuffer: 64 << 20 });

const exactly = { has: () => true };
/** A line played this often (`lineReach`) is solved on every representative before any rarer one. */
const MAIN_REACH = 1e-3;
/** Rarer lines are not solved ahead of the hands (the charts' own floor, `PRODUCTION_MIN_REACH`). */
const MIN_REACH = 1e-5;

/** Combos per hand class (6 a pair, 4 suited, 12 offsuit). */
const COMBOS = (() => {
  const cards = [..."23456789TJQKA"].flatMap((rank) => [..."cdhs"].map((suit) => rank + suit));
  const combos = new Float64Array(169);
  for (let i = 0; i < cards.length; i += 1)
    for (let j = i + 1; j < cards.length; j += 1) {
      const at = handClassOf([cards[i], cards[j]]);
      if (at >= 0) combos[at] += 1;
    }
  return combos;
})();

/** How often the node's actor takes the option, over the range they reach it with. */
function optionShare(node: ChartNode, code: string): number {
  const action = node.options.findIndex((option) => option.code === code);
  if (action < 0) return 0;
  let taken = 0;
  let all = 0;
  for (let at = 0; at < 169; at += 1) {
    const weight = COMBOS[at] * node.range[at];
    all += weight;
    taken += weight * node.freq[action * 169 + at];
  }
  return all > 0 ? taken / all : 0;
}

/** How often the charts play a whole line (every decision on it, folds after the last voluntary action included). */
function lineReach(set: ChartSet, key: string): number {
  let reach = 1;
  for (let at = 0; at < key.length && reach > 0; at += 1) {
    const node = set.nodes.get(key.slice(0, at));
    reach = node ? reach * optionShare(node, key[at]) : 0;
  }
  return reach;
}

/** Every heads-up line a set plays to the flop at least `MIN_REACH` of the time, with that reach. */
function headsUpLines(set: ChartSet): { line: analysis.FlopLine; reach: number }[] {
  const found = new Map<string, { line: analysis.FlopLine; reach: number }>();
  for (const node of set.nodes.values()) {
    if (node.reach < MIN_REACH) continue;
    for (const option of node.options) {
      if (option.code !== "c" && option.code !== "k") continue;
      const line = analysis.libraryLine(set, node.line + option.code);
      if (!line || found.has(line.id)) continue;
      try {
        analysis.flopPlayersOf(line.key, analysis.lineSeats(line));
      } catch {
        continue; // three or more see the flop
      }
      const reach = lineReach(set, line.key);
      if (reach >= MIN_REACH) found.set(line.id, { line, reach });
    }
  }
  return [...found.values()];
}

it("builds the nightly flop-solve queue from the app's store", () => {
  if (!STORE || !existsSync(STORE) || !OUT) {
    console.log("NIGHTLY_STORE (the app's rail.db) and NIGHTLY_QUEUE must be set; nothing to do");
    return;
  }
  const charts = chartLibrary(CHART_SETS.map((spec) => loadCharts(JSON.parse(readFileSync(join(DATA, `${spec.id}.json`), "utf8")))));
  const skipped: Record<string, number> = {};
  // The review hands that cannot be solved, by why (the app could say so one day).
  const reviewSkipped: Record<string, number> = {};
  let into = skipped;
  const skip = (why: string) => (into[why] = (into[why] ?? 0) + 1);

  /** The hand's spot: its set, line and exact canonical flop; whether the hero is one of the two. */
  const spotOf = (phf: Uint8Array): { set: string; line: string; flop: string; hero: boolean } | null => {
    let hand: PhfHand;
    try {
      hand = JSON.parse(unzstd(phf).toString("utf8")) as PhfHand;
    } catch {
      skip("could not decompress or parse the PHF");
      return null;
    }
    let context;
    try {
      context = buildContext(structuredClone(hand));
    } catch {
      skip("unreadable");
      return null;
    }
    const chunk = analysis.chunkFor(hand, context, charts, exactly);
    if (!chunk) {
      skip("no heads-up library line (multiway, no chart set, off the tree)");
      return null;
    }
    const hero = heroOf(hand);
    const heroFolded = !hero || hand.actions.some((a) => a.street === "preflop" && a.type === "fold" && a.seat === hero.seat);
    return { set: chunk.set, line: chunk.line.id, flop: chunk.flop, hero: !heroFolded };
  };

  const db = new DatabaseSync(STORE, { readOnly: true });
  // A tag taken off is kept as a tombstone (`deleted = 1`) until the app's
  // sync has sent it (store version 33, web parity S1); an older store has
  // no such column.
  const tombstones = db.prepare("SELECT 1 FROM pragma_table_info('hand_tags') WHERE name = 'deleted'").get() !== undefined;
  const marked = db
    .prepare(
      `SELECT t.hand_key AS key, min(t.added_at) AS markedAt, h.phf AS phf
         FROM hand_tags t JOIN hands h ON h.hand_key = t.hand_key
        WHERE lower(t.tag) IN (${TAGS.map(() => "?").join(", ")})${tombstones ? " AND t.deleted = 0" : ""}
        GROUP BY t.hand_key
        ORDER BY markedAt, t.hand_key`,
    )
    .all(...TAGS) as { key: string; markedAt: number; phf: Uint8Array }[];
  const review = new Map<string, QueueSpot>();
  into = reviewSkipped;
  for (const row of marked) {
    const spot = spotOf(row.phf);
    if (!spot) continue;
    const id = `${spot.set}/${spot.line}/${spot.flop}`;
    const at = review.get(id) ?? { set: spot.set, line: spot.line, flop: spot.flop, hands: 0 };
    at.hands += 1;
    review.set(id, at);
  }

  into = skipped;
  let played: QueueSpot[] = [];
  let representatives: QueueSpot[] = [];
  let read = 0;
  if (REVIEW_ONLY && existsSync(OUT)) {
    const kept = JSON.parse(readFileSync(OUT, "utf8")) as { played?: QueueSpot[]; representatives?: QueueSpot[] };
    played = kept.played ?? [];
    representatives = kept.representatives ?? [];
  } else {
    const counts = new Map<string, QueueSpot>();
    for (const row of db.prepare("SELECT phf FROM hands").iterate() as Iterable<{ phf: Uint8Array }>) {
      read += 1;
      const spot = spotOf(row.phf);
      if (!spot) continue;
      if (!spot.hero) {
        skip("hero not in the pot");
        continue;
      }
      const id = `${spot.set}/${spot.line}/${spot.flop}`;
      const at = counts.get(id) ?? { set: spot.set, line: spot.line, flop: spot.flop, hands: 0 };
      at.hands += 1;
      counts.set(id, at);
    }
    played = [...counts.values()].sort(
      (a, b) => b.hands - a.hands || (a.set < b.set ? -1 : a.set > b.set ? 1 : 0) || (a.line < b.line ? -1 : a.line > b.line ? 1 : 0) || (a.flop < b.flop ? -1 : 1),
    );
    // The hero's hands per set: the set played most is solved first.
    const handsOn = new Map<string, number>();
    for (const q of played) handsOn.set(q.set, (handsOn.get(q.set) ?? 0) + q.hands);
    const total = [...handsOn.values()].reduce((sum, n) => sum + n, 0);
    const lines = analysis.FLOP_LIBRARY_SETS.flatMap((id) => {
      const set = charts.sets.get(id);
      if (!set) return [];
      const share = (1 + (handsOn.get(id) ?? 0)) / (1 + total);
      return headsUpLines(set).map(({ line, reach }) => ({ set: id, line: line.id, main: reach >= MAIN_REACH, score: reach * share }));
    });
    lines.sort((a, b) => Number(b.main) - Number(a.main) || b.score - a.score || (a.set < b.set ? -1 : 1) || (a.line < b.line ? -1 : 1));
    representatives = lines.flatMap(({ set, line }) => FLOP_REPRESENTATIVES.map((flop) => ({ set, line, flop, hands: 0 })));
  }
  db.close();

  const queue = { built: new Date().toISOString(), tags: TAGS, marked: marked.length, reviewSkipped, read, skipped, review: [...review.values()], representatives, played };
  const tmp = `${OUT}.tmp`;
  writeFileSync(tmp, JSON.stringify(queue, null, 1));
  execFileSync("mv", [tmp, OUT]);
  const bySet: Record<string, { spots: number; hands: number }> = {};
  for (const q of played) {
    bySet[`${q.set} ${q.line}`] ??= { spots: 0, hands: 0 };
    bySet[`${q.set} ${q.line}`].spots += 1;
    bySet[`${q.set} ${q.line}`].hands += q.hands;
  }
  const lineCount = new Set(representatives.map((q) => `${q.set}/${q.line}`)).size;
  console.log(JSON.stringify({ marked: marked.length, reviewSkipped, read, review: queue.review, representatives: { lines: lineCount, spots: representatives.length }, skipped, bySet, top: played.slice(0, 10) }, null, 1));
});
