/**
 * All-in or Fold documents into `public.aof_tables` (docs/AOF-DATA.md,
 * `20271205090000_aof_tables.sql`): reads table sets (`rail-aof/1`) and
 * rewards summaries (`rail-aof-rewards/1`), checks them against the contract
 * and prints one idempotent upsert per document, in one transaction. Nothing
 * is printed when a file fails: the problems go to stderr and the exit code
 * is 1.
 *
 *   node tests/scripts/aof/to-sql.mjs gtow-4max-8bb.json rewards-nl10.json > aof.sql
 *
 * Load the SQL as the service role (`postgres`), never through the API (the
 * table has no client writes). Locally:
 *
 *   docker exec -i supabase_db_rail-f6-test psql -U postgres -d postgres -v ON_ERROR_STOP=1 < aof.sql
 *
 * Loading a document again replaces its row (same `id`): label, data and
 * `updated_at`. A table set is one table size (`game.players`: 4 or 3, with
 * the contract's positions) and is checked for that size's decision nodes
 * (14 at 4-max, 6 at 3-max: the contract's ids, each with its actor), all
 * 169 hand classes in every node (a probability `freq`, finite `ev.J` and
 * `ev.F`, an optional finite `bonus.J`), its fixed fees and its summary; a
 * rewards document for its per-hand items, its horizons and, where it has
 * them, GG's Ocean Rewards tiers (`perHand.byTier` and every horizon's
 * `tiers`, with the same tier ids).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const TABLE_FORMAT = "rail-aof/1";
export const REWARDS_FORMAT = "rail-aof-rewards/1";

/** Preflop order per table size (`game.players`): 4-max from CO, 3-max from BTN. */
export const POSITIONS = { 4: ["CO", "BTN", "SB", "BB"], 3: ["BTN", "SB", "BB"] };

/**
 * The decision nodes of a table of `players`, in the contract's order: the
 * actions before the actor, one letter per player from the first to act
 * (`J` all in, `F` fold), shortest first and `F` before `J`. Everyone
 * folding to the big blind is a walk, no decision (`FFF` 4-max, `FF`
 * 3-max): 14 nodes 4-max, 6 3-max.
 */
export function nodeIds(players) {
  const ids = [""];
  for (let length = 1; length < players; length += 1) {
    for (let bits = 0; bits < 2 ** length; bits += 1) {
      const id = Array.from({ length }, (_, i) => ((bits >> (length - 1 - i)) & 1 ? "J" : "F")).join("");
      if (length < players - 1 || id.includes("J")) ids.push(id);
    }
  }
  return ids;
}

/** The player to act at a node: the one after the actions so far. */
export const actorOf = (id, positions) => positions[id.length];

/** The fixed fees per player per hand dealt (`game.fees`), in bb. */
const FEE_KEYS = ["rakeBb", "jackpotBb", "fortuneBb"];

const RANKS = "AKQJT98765432";

/** The 169 classes in grid order, as `CLASS_NAMES` in packages/ui/charts/model.ts. */
export const CLASS_NAMES = Array.from({ length: 169 }, (_, i) => {
  const row = Math.floor(i / 13);
  const col = i % 13;
  const a = RANKS[row];
  const b = RANKS[col];
  if (row === col) return `${a}${a}`;
  return row < col ? `${a}${b}s` : `${b}${a}o`;
});

const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A frequency from a solver may miss 0 or 1 by a rounding error. */
const EPS = 1e-9;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
const isText = (value) => typeof value === "string" && value.trim().length > 0;
const isProbability = (value) => isNumber(value) && value >= -EPS && value <= 1 + EPS;
/** A low and a high estimate: `[low, high]`, low not above high. */
const isRange = (value) => Array.isArray(value) && value.length === 2 && isNumber(value[0]) && isNumber(value[1]) && value[0] <= value[1] + EPS;
/** A total over many hands: its mean and percentiles. */
const STATS = ["mean", "p10", "p50", "p90"];
const isStats = (value) => isObject(value) && STATS.every((key) => isNumber(value[key]));

/** What every document has: its format, a kebab-case id and a label. */
function checkHead(doc, format, problems) {
  if (doc.format !== format) problems.push(`format is ${JSON.stringify(doc.format)}, not ${format}`);
  if (typeof doc.id !== "string" || !KEBAB.test(doc.id)) problems.push(`id ${JSON.stringify(doc.id)} is not kebab-case`);
  if (!isText(doc.label)) problems.push("label is missing");
}

/** Per position, a finite number (`summary.evBb` and the like). */
function checkPerPosition(value, where, positions, problems) {
  if (!isObject(value)) {
    problems.push(`${where} is not an object of positions`);
    return;
  }
  for (const position of positions) {
    if (!isNumber(value[position])) problems.push(`${where}.${position} is not a number`);
  }
}

/**
 * The problems of a table set (`rail-aof/1`); none means it matches the
 * contract. Stops listing a node's classes after ten, so one broken node
 * does not bury the rest.
 */
export function checkTableSet(doc) {
  const problems = [];
  if (!isObject(doc)) return ["not a JSON object"];
  checkHead(doc, TABLE_FORMAT, problems);
  if (doc.jackpotGrid !== undefined && doc.jackpotGrid !== null) {
    const grid = doc.jackpotGrid;
    if (!isObject(grid) || !isText(grid.base) || !KEBAB.test(grid.base) || !isNumber(grid.poolUsd) || grid.poolUsd <= 0) {
      problems.push("jackpotGrid needs base (the id of the set it re-solves) and poolUsd (the AoF Jackpot pool, above 0)");
    } else if (grid.base === doc.id) {
      problems.push("jackpotGrid.base is the set itself");
    }
  }
  const game = doc.game;
  // The table's size decides its seats and nodes; without it the rest cannot be checked.
  let positions = null;
  if (!isObject(game)) {
    problems.push("game is missing");
  } else {
    const expected = POSITIONS[game.players];
    if (!Number.isInteger(game.players) || !expected) {
      problems.push(`game.players is ${JSON.stringify(game.players)}, not 4 or 3`);
    } else if (!Array.isArray(game.positions) || game.positions.join(",") !== expected.join(",")) {
      problems.push(`game.positions is not ${JSON.stringify(expected)} (${game.players}-max)`);
    } else {
      positions = expected;
    }
    if (game.fees !== undefined && game.fees !== null) {
      if (!isObject(game.fees) || FEE_KEYS.some((key) => !isNumber(game.fees[key]) || game.fees[key] < 0)) {
        problems.push(`game.fees needs ${FEE_KEYS.join(", ")}: bb per player per hand, 0 or more`);
      }
    }
    if (game.bonuses !== undefined && !Array.isArray(game.bonuses)) problems.push("game.bonuses is not a list");
    for (const [i, bonus] of (Array.isArray(game.bonuses) ? game.bonuses : []).entries()) {
      if (!isObject(bonus) || !isText(bonus.id) || !isText(bonus.label)) {
        problems.push(`game.bonuses[${i}] needs an id and a label`);
      }
    }
  }
  if (positions === null) return problems;
  if (doc.summary !== undefined && doc.summary !== null) {
    const summary = doc.summary;
    if (!isObject(summary)) {
      problems.push("summary is not an object");
    } else {
      checkPerPosition(summary.evBb, "summary.evBb", positions, problems);
      if (!isNumber(summary.rakeBb)) problems.push("summary.rakeBb is not a number");
      checkPerPosition(summary.bonusBb, "summary.bonusBb", positions, problems);
      checkPerPosition(summary.rakebackBb, "summary.rakebackBb", positions, problems);
      if (!isNumber(summary.showdownPct)) problems.push("summary.showdownPct is not a number");
      // Optional, for the rewards simulation.
      for (const key of ["rakeContribBb", "feeContribBb", "sdBb", "allInPct", "showdownWinPct"]) {
        if (summary[key] !== undefined && summary[key] !== null) checkPerPosition(summary[key], `summary.${key}`, positions, problems);
      }
      if (summary.bonuses !== undefined && summary.bonuses !== null) {
        if (!Array.isArray(summary.bonuses)) problems.push("summary.bonuses is not a list");
        for (const [i, bonus] of (Array.isArray(summary.bonuses) ? summary.bonuses : []).entries()) {
          const seats = isObject(bonus) ? bonus.seats : undefined;
          if (!isObject(bonus) || !isText(bonus.id) || !isObject(seats)) {
            problems.push(`summary.bonuses[${i}] needs an id and seats`);
          } else if (positions.some((p) => !isObject(seats[p]) || !isProbability(seats[p].prob) || !isNumber(seats[p].evBb))) {
            problems.push(`summary.bonuses ${bonus.id}: every seat needs prob (0..1) and evBb`);
          }
        }
      }
    }
  }
  if (!Array.isArray(doc.nodes)) {
    problems.push("nodes is not a list");
    return problems;
  }
  const ids = nodeIds(positions.length);
  const seen = new Set();
  for (const [i, node] of doc.nodes.entries()) {
    if (!isObject(node) || typeof node.id !== "string") {
      problems.push(`nodes[${i}] has no id`);
      continue;
    }
    const name = node.id === "" ? `node '' (${positions[0]} first in)` : `node ${node.id}`;
    if (!ids.includes(node.id)) {
      problems.push(`${name} is not one of the ${ids.length} of a ${positions.length}-max table`);
      continue;
    }
    if (seen.has(node.id)) problems.push(`${name} appears twice`);
    seen.add(node.id);
    const actor = actorOf(node.id, positions);
    if (node.actor !== actor) {
      problems.push(`${name}: actor is ${JSON.stringify(node.actor)}, not ${actor}`);
    }
    if (node.reach !== undefined && node.reach !== null && !isProbability(node.reach)) {
      problems.push(`${name}: reach is not a probability`);
    }
    if (!isObject(node.hands)) {
      problems.push(`${name}: hands is not an object`);
      continue;
    }
    const bad = [];
    for (const cls of CLASS_NAMES) {
      const hand = node.hands[cls];
      if (!isObject(hand)) bad.push(`${cls} is missing`);
      else if (!isProbability(hand.freq)) bad.push(`${cls}: freq is not in 0..1`);
      else if (!isObject(hand.ev) || !isNumber(hand.ev.J) || !isNumber(hand.ev.F)) bad.push(`${cls}: ev.J and ev.F must be numbers`);
      else if (hand.bonus !== undefined && hand.bonus !== null && (!isObject(hand.bonus) || (hand.bonus.J !== undefined && !isNumber(hand.bonus.J)))) {
        bad.push(`${cls}: bonus.J is not a number`);
      }
    }
    const known = new Set(CLASS_NAMES);
    for (const cls of Object.keys(node.hands)) if (!known.has(cls)) bad.push(`${cls} is not a hand class`);
    if (bad.length > 0) {
      problems.push(`${name}: ${bad.slice(0, 10).join("; ")}${bad.length > 10 ? ` (and ${bad.length - 10} more)` : ""}`);
    }
  }
  const missing = ids.filter((id) => !seen.has(id));
  if (missing.length > 0) problems.push(`missing nodes: ${missing.map((id) => (id === "" ? "''" : id)).join(", ")}`);
  return problems;
}

/** The problems of a rewards summary (`rail-aof-rewards/1`). */
export function checkRewards(doc) {
  const problems = [];
  if (!isObject(doc)) return ["not a JSON object"];
  checkHead(doc, REWARDS_FORMAT, problems);
  if (doc.table !== null && !isText(doc.table)) problems.push("table is not a table set's id (or null)");
  const items = doc.perHand?.items;
  const ids = new Set();
  // Optional: GG's Ocean Rewards tiers, Fish to Shark (rakeback depends on the tier).
  const byTier = isObject(doc.perHand) ? doc.perHand.byTier : undefined;
  const tiered = byTier !== undefined && byTier !== null;
  const tierIds = new Set();
  if (!isObject(doc.perHand) || !Array.isArray(items)) {
    problems.push("perHand.items is not a list");
  } else {
    for (const [i, item] of items.entries()) {
      if (!isObject(item) || !isText(item.id) || !isText(item.label)) {
        problems.push(`perHand.items[${i}] needs an id and a label`);
        continue;
      }
      if (ids.has(item.id)) problems.push(`perHand.items: ${item.id} appears twice`);
      ids.add(item.id);
      if (!isNumber(item.evBb)) problems.push(`perHand.items ${item.id}: evBb is not a number`);
      if (item.hitProb !== null && item.hitProb !== undefined && !isProbability(item.hitProb)) {
        problems.push(`perHand.items ${item.id}: hitProb is not a probability`);
      }
      if (item.avgPayoutBb !== null && item.avgPayoutBb !== undefined && !isNumber(item.avgPayoutBb)) {
        problems.push(`perHand.items ${item.id}: avgPayoutBb is not a number`);
      }
    }
    if (!isNumber(doc.perHand.totalBb)) problems.push("perHand.totalBb is not a number");
    if (tiered && (!Array.isArray(byTier) || byTier.length === 0)) problems.push("perHand.byTier is not a list of tiers");
    for (const [i, tier] of (tiered && Array.isArray(byTier) ? byTier : []).entries()) {
      if (!isObject(tier) || !isText(tier.id)) {
        problems.push(`perHand.byTier[${i}] has no id`);
        continue;
      }
      if (tierIds.has(tier.id)) problems.push(`perHand.byTier: ${tier.id} appears twice`);
      tierIds.add(tier.id);
      if (!isText(tier.label)) problems.push(`perHand.byTier ${tier.id}: label is missing`);
      if (!isNumber(tier.handsToReach) || tier.handsToReach < 0) {
        problems.push(`perHand.byTier ${tier.id}: handsToReach is not a number of hands`);
      }
      for (const key of ["rakebackBb", "netBb"]) {
        if (!isRange(tier[key])) problems.push(`perHand.byTier ${tier.id}: ${key} is not [low, high]`);
      }
    }
  }
  // Optional (tests/scripts/aof/rewards.mjs): the poker result per hand, after rake, without rewards.
  if (doc.game !== undefined && doc.game !== null) {
    if (!isObject(doc.game) || !isNumber(doc.game.evBb) || !isNumber(doc.game.sdBb)) {
      problems.push("game needs evBb and sdBb");
    }
  }
  if (!Array.isArray(doc.horizons)) {
    problems.push("horizons is not a list");
    return problems;
  }
  // A broken byTier is reported once above; the horizons' tiers are checked against a good one.
  const checkTiers = tiered && Array.isArray(byTier) && byTier.length > 0;
  const strayTiers = new Set();
  let tiersWithout = 0;
  for (const [i, horizon] of doc.horizons.entries()) {
    const where = `horizons[${i}]`;
    if (!isObject(horizon) || !Number.isInteger(horizon.hands) || horizon.hands <= 0) {
      problems.push(`${where}: hands is not a positive whole number`);
      continue;
    }
    for (const key of ["game", "net"]) {
      const value = horizon[key];
      if (value === undefined || value === null) continue;
      if (!isStats(value)) {
        problems.push(`${where}: ${key} needs mean, p10, p50 and p90`);
      } else if (key === "net" && value.pPositive !== undefined && value.pPositive !== null && !isProbability(value.pPositive)) {
        problems.push(`${where}: net.pPositive is not a probability`);
      }
    }
    if (!isObject(horizon.items)) {
      problems.push(`${where}: items is not an object`);
    } else {
      for (const [id, item] of Object.entries(horizon.items)) {
        if (ids.size > 0 && !ids.has(id)) problems.push(`${where}: item ${id} is not in perHand.items`);
        if (!isStats(item)) {
          problems.push(`${where}: item ${id} needs mean, p10, p50 and p90`);
        } else if (item.pAny !== null && item.pAny !== undefined && !isProbability(item.pAny)) {
          problems.push(`${where}: item ${id}: pAny is not a probability`);
        }
      }
    }
    if (!isStats(horizon.total)) {
      problems.push(`${where}: total needs mean, p10, p50 and p90`);
    }
    // Every tier of perHand.byTier, and no other: its rakeback over these hands, and total and net with it.
    const tiers = horizon.tiers;
    if (!tiered) {
      if (tiers !== undefined && tiers !== null) tiersWithout += 1;
    } else if (!checkTiers) {
      // perHand.byTier itself is broken (reported).
    } else if (!isObject(tiers)) {
      problems.push(`${where}: tiers is missing (perHand.byTier has them)`);
    } else {
      const missing = [...tierIds].filter((id) => !Object.hasOwn(tiers, id));
      if (missing.length > 0) problems.push(`${where}: tiers lacks ${missing.join(", ")}`);
      for (const [id, entry] of Object.entries(tiers)) {
        if (!tierIds.has(id)) {
          strayTiers.add(id);
          continue;
        }
        for (const key of ["rakeback", "total", "net"]) {
          if (!isStats(entry?.[key])) problems.push(`${where}: tier ${id}: ${key} needs mean, p10, p50 and p90`);
        }
        if (isObject(entry?.net) && !isProbability(entry.net.pPositive)) {
          problems.push(`${where}: tier ${id}: net.pPositive is not a probability`);
        }
      }
    }
  }
  if (tiersWithout > 0) problems.push(`horizons: ${tiersWithout} have tiers, but perHand.byTier is missing`);
  if (strayTiers.size > 0) problems.push(`horizons: tier ${[...strayTiers].join(", ")} not in perHand.byTier`);
  return problems;
}

/** A dollar-quoted literal whose tag does not occur in the text. */
export function dollarQuote(text) {
  let tag = "$aof$";
  for (let i = 1; text.includes(tag); i += 1) tag = `$aof${i}$`;
  return `${tag}${text}${tag}`;
}

/** A standard SQL string literal. */
const literal = (text) => `'${text.replaceAll("'", "''")}'`;

/** The upsert of one checked document. */
export function upsert(doc) {
  const kind = doc.format === TABLE_FORMAT ? "table" : "rewards";
  return [
    "insert into public.aof_tables (id, kind, label, data)",
    `values (${literal(doc.id)}, ${literal(kind)}, ${literal(doc.label.trim())}, ${dollarQuote(JSON.stringify(doc))}::jsonb)`,
    "on conflict (id) do update",
    "  set kind = excluded.kind, label = excluded.label, data = excluded.data, updated_at = now();",
  ].join("\n");
}

/**
 * Checks every document and, when all pass, returns the SQL: one transaction,
 * an upsert per document. `files` are `{ name, doc }`.
 */
export function toSql(files) {
  const problems = [];
  const ids = new Map();
  for (const { name, doc } of files) {
    const format = isObject(doc) ? doc.format : undefined;
    const own =
      format === TABLE_FORMAT
        ? checkTableSet(doc)
        : format === REWARDS_FORMAT
          ? checkRewards(doc)
          : [`format is ${JSON.stringify(format)}, not ${TABLE_FORMAT} or ${REWARDS_FORMAT}`];
    for (const problem of own) problems.push(`${name}: ${problem}`);
    if (own.length === 0) {
      if (ids.has(doc.id)) problems.push(`${name}: id ${doc.id} is also ${ids.get(doc.id)}'s`);
      ids.set(doc.id, name);
    }
  }
  if (problems.length > 0) return { sql: null, problems };
  const statements = files.map(({ doc }) => upsert(doc));
  return {
    sql: [
      `-- ${files.length} All-in or Fold document${files.length === 1 ? "" : "s"} (tests/scripts/aof/to-sql.mjs)`,
      "begin;",
      ...statements,
      "commit;",
      "",
    ].join("\n"),
    problems,
  };
}

function main(argv) {
  if (argv.length === 0) {
    console.error("usage: node tests/scripts/aof/to-sql.mjs <table set or rewards JSON>... > aof.sql");
    return 2;
  }
  const files = [];
  const unreadable = [];
  for (const path of argv) {
    try {
      files.push({ name: path, doc: JSON.parse(readFileSync(resolve(path), "utf8")) });
    } catch (error) {
      unreadable.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const { sql, problems } = unreadable.length > 0 ? { sql: null, problems: [] } : toSql(files);
  for (const problem of [...unreadable, ...problems]) console.error(problem);
  if (sql === null) {
    console.error("Nothing printed: fix the documents first.");
    return 1;
  }
  process.stdout.write(sql);
  for (const { doc } of files) {
    const what =
      doc.format === TABLE_FORMAT
        ? `table set, ${doc.game.players}-max, ${doc.nodes.length} nodes${doc.game.fees ? ", fixed fees" : ""}`
        : `rewards, ${doc.horizons.length} horizons${Array.isArray(doc.perHand.byTier) ? `, ${doc.perHand.byTier.length} tiers` : ""}`;
    console.error(`${doc.id}: ${what} (${doc.label.trim()})`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
