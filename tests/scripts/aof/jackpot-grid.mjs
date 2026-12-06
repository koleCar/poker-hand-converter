/**
 * Solver output into the points of a jackpot grid (docs/AOF-DATA.md,
 * `jackpotGrid`): table sets of one base set, each solved again with the
 * AoF Jackpot at another pool, everything else the same. `/admin/aof` blends
 * the two points around the pool entered in place of the base set.
 *
 *   node tests/scripts/aof/jackpot-grid.mjs --base rail-4max-8bb-nl100-crab.json --out grid/ t-4max-jp400.json …
 *
 * Each solve's pool comes from its AoF Jackpot payout (`game.bonuses`, id
 * `aof-jackpot`, `payoutBb`) and GG's payout share at the stake (the share of
 * the pool a hit pays, GG's AoF page 2026-12-05): pool = payoutBb x bb / share.
 * A solve whose game differs from the base's in anything but that payout is
 * refused. Each point keeps the solve's nodes, summary and notes and takes
 * the id `<base id>-jp<pool in thousands>k`. Load them with to-sql.mjs.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The share of the AoF Jackpot pool a hit pays, by big blind (Hold'em). */
export const PAYOUT_SHARE = { 0.1: 0.0001, 0.25: 0.0002, 0.5: 0.0006, 1: 0.001, 2: 0.002, 4: 0.004, 10: 0.01, 20: 0.02 };

const JACKPOT = "aof-jackpot";

const jackpotOf = (game) => (Array.isArray(game?.bonuses) ? game.bonuses.find((bonus) => bonus?.id === JACKPOT) : undefined);

/** The game without the jackpot's payout and label, to compare a solve's with the base's. */
function sameGameKey(game) {
  return JSON.stringify({
    ...game,
    bonuses: (game.bonuses ?? []).map((bonus) => (bonus.id === JACKPOT ? { ...bonus, payoutBb: null, label: null } : bonus)),
  });
}

/** The AoF Jackpot pool a table set was solved for, in the stake's currency; throws when it cannot tell. */
export function poolOf(doc) {
  const bb = doc?.game?.stake?.bb;
  const share = PAYOUT_SHARE[bb];
  const payout = jackpotOf(doc?.game)?.payoutBb;
  if (!share) throw new Error(`${doc?.id}: no AoF Jackpot share known at a ${bb} big blind`);
  if (typeof payout !== "number" || !(payout > 0)) throw new Error(`${doc?.id}: no AoF Jackpot payout`);
  return Math.round((payout * bb) / share);
}

/** One grid point from a solve of `base`'s game at another jackpot. */
export function gridPoint(base, solve) {
  if (solve?.format !== "rail-aof/1" || solve.source !== "solve") throw new Error(`${solve?.id}: not a solve (rail-aof/1)`);
  if (sameGameKey(solve.game) !== sameGameKey(base.game)) {
    throw new Error(`${solve.id}: its game differs from ${base.id}'s in more than the AoF Jackpot payout`);
  }
  const poolUsd = poolOf(solve);
  const thousands = Math.round(poolUsd / 1000);
  return {
    ...solve,
    id: `${base.id}-jp${thousands}k`,
    label: `${base.label} · jackpot ${thousands}k`,
    jackpotGrid: { base: base.id, poolUsd },
  };
}

function main(argv) {
  const files = [];
  let basePath = null;
  let outDir = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--base") basePath = argv[(i += 1)];
    else if (argv[i] === "--out") outDir = argv[(i += 1)];
    else files.push(argv[i]);
  }
  if (!basePath || !outDir || files.length === 0) {
    console.error("usage: jackpot-grid.mjs --base base.json --out dir/ solve.json …");
    return 2;
  }
  const base = JSON.parse(readFileSync(basePath, "utf8"));
  mkdirSync(outDir, { recursive: true });
  const seen = new Map();
  for (const file of files) {
    const point = gridPoint(base, JSON.parse(readFileSync(file, "utf8")));
    if (seen.has(point.id)) throw new Error(`${basename(file)} and ${seen.get(point.id)} are the same pool`);
    seen.set(point.id, basename(file));
    writeFileSync(join(outDir, `${point.id}.json`), JSON.stringify(point));
    console.error(`${basename(file)} -> ${point.id} (pool ${point.jackpotGrid.poolUsd})`);
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
