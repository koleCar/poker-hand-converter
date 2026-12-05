#!/usr/bin/env node
// Test tables (docs/AOF-PLAN.md, "Tests"): what one player wins per hand at a
// GG All-in or Fold table when 0, 1, 2 or 3 of the others play a weak
// strategy, at one stake and Ocean Rewards tier, 4-max and 3-max.
//
//   node tests/scripts/aof/scenarios.mjs --aof <aof binary> \
//     --stakes tests/scripts/aof/gg-stakes-2026-12-05.json --stake nl50 --tier turtle \
//     --table4 gtow-4max.json --table3 gtow-3max.json --out-dir out/ \
//     [--weak4 gtow-4max.json --weak3 gtow-3max.json] \
//     [--weak loose:1.5:1.5,station:1:2,nit:0.6:0.6] [--deals 2e8] [--mix3 0.54] [--seed 7]
//
// The equilibrium (`--table4`, `--table3`: rail-aof/1 table sets) is what the
// "good" players play. A weak player `name:fJam:fCall` jams fJam times and
// calls fCall times as many combos as the equilibrium at each spot, taking
// the hands in the equilibrium's own order (EV of all in minus fold): the
// least costly way to be that loose or that tight. `--weak4` / `--weak3` give
// the tables the weak players start from (default: the equilibrium), so with
// GTO Wizard's chip-EV tables there, `gtow:1:1` is a player who plays GTO
// Wizard's charts and ignores GG's rewards. Weak players sit in random
// seats, so every assignment of the k weak players to the positions other
// than the hero's counts once; the hero moves through every position.
//
// The hero plays either the equilibrium ("table") or the best response to the
// table as it is ("exploit", `aof br`: the hero knows who is weak and how).
// Money per hand comes from `aof eval` / `aof br` under the stake's GG game:
// chips, All-In Fortune per all-in action, the AoF Jackpot for a straight
// flush with both hole cards, the leaderboard per all-in showdown where its
// value is known, minus the fixed fees, plus the tier's rakeback on the rake
// fee (summary.evBb of docs/AOF-DATA.md).
//
// `weaken` and `compose` are exported (matrix.mjs builds its weak fields
// with them); importing this file runs nothing.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const COMBOS = (name) => (name.length === 2 ? 6 : name.endsWith("s") ? 4 : 12);

function parseArgs() {
  const out = { deals: "2e8", mix3: "0.54", seed: "7", weak: "loose:1.5:1.5,station:1:2,nit:0.6:0.6" };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) out[a[i].replace(/^--/, "")] = a[i + 1];
  for (const k of ["aof", "stakes", "stake", "tier", "table4", "table3", "out-dir"]) if (!out[k]) throw new Error(`--${k} is required`);
  return out;
}

// ---- the game at one stake and tier ----------------------------------------------

function ggGame(cfg, stakeId, tierId, players) {
  const stake = cfg.stakes.find((s) => s.id === stakeId);
  const tier = cfg.tiers.find((t) => t.id === tierId);
  if (!stake || !tier) throw new Error(`unknown stake ${stakeId} or tier ${tierId}`);
  const { fees } = stake;
  const [rhoLo, rhoHi] = cfg.fortune.returnRho;
  const [fieldLo, fieldHi] = cfg.fortune.fieldAllInPerPlayerHand;
  const fortune = ((rhoLo * fees.fortuneBb) / fieldHi + (rhoHi * fees.fortuneBb) / fieldLo) / 2;
  const jackpot = stake.jackpotPayoutUsd / stake.bb;
  const lambda = stake.leaderboard?.lambdaBbPerPoint;
  // rakeback on the rake fee: mid of (GEMs at the store's small-pack rate, the tier's quoted %)
  const rakeback = (tier.gemsPerUsd / cfg.gemStore.gemsPerUsdSmall + tier.quotedPct) / 2;
  const bonuses = [
    { id: "fortune", label: `All-In Fortune, ${fortune.toFixed(3)} bb per all-in`, kind: "perAllIn", evBb: Math.round(fortune * 1e5) / 1e5 },
    {
      id: "aof-jackpot",
      label: `AoF Jackpot, ${Math.round(jackpot)} bb (straight flush with both hole cards)`,
      kind: "handOutcome",
      who: "qualifier",
      condition: { bothHoleCardsMinCategory: "straight_flush" },
      payoutBb: Math.round(jackpot * 100) / 100,
    },
  ];
  if (lambda) {
    const lam = (lambda[0] + lambda[1]) / 2;
    bonuses.push({ id: "leaderboard", label: `Leaderboard, ${lam.toFixed(3)} bb per all-in showdown`, kind: "perShowdown", evBb: lam, who: "all" });
  }
  const positions = players === 4 ? ["CO", "BTN", "SB", "BB"] : ["BTN", "SB", "BB"];
  return {
    players,
    positions,
    stackBb: stake.stackBb,
    sbBb: stake.sbBb,
    bbBb: 1,
    anteBb: 0,
    stake: { sb: stake.sb, bb: stake.bb, currency: "USD" },
    rake: null,
    jackpotFee: null,
    fees,
    rakebackPct: Math.round(rakeback * 1e4) / 1e4,
    bonuses,
  };
}

// ---- weak players --------------------------------------------------------------

/** The equilibrium made `fJam` times as loose at spots nobody jammed yet and `fCall` times when facing a jam. */
export function weaken(table, fJam, fCall) {
  const out = structuredClone(table);
  for (const node of out.nodes) {
    const f = node.id.includes("J") ? fCall : fJam;
    const names = Object.keys(node.hands);
    const eqCombos = names.reduce((s, c) => s + COMBOS(c) * node.hands[c].freq, 0);
    let left = Math.min(1326, f * eqCombos);
    const order = names.slice().sort((a, b) => node.hands[b].ev.J - node.hands[b].ev.F - (node.hands[a].ev.J - node.hands[a].ev.F));
    for (const c of order) {
      const take = Math.max(0, Math.min(COMBOS(c), left));
      node.hands[c] = { ...node.hands[c], freq: Math.round((take / COMBOS(c)) * 1e6) / 1e6 };
      left -= take;
    }
  }
  return out;
}

/** Each node from `weak` where its actor is one of `weakSeats`, else from `good`. */
export function compose(good, weak, weakSeats) {
  const out = structuredClone(good);
  const byId = new Map(weak.nodes.map((n) => [n.id, n]));
  out.nodes = good.nodes.map((n) => (weakSeats.includes(n.actor) ? byId.get(n.id) : n));
  if (out.nodes.some((n) => !n)) throw new Error("the weak tables miss a node of the equilibrium");
  return out;
}

function subsets(items, k) {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [first, ...rest] = items;
  return [...subsets(rest, k - 1).map((s) => [first, ...s]), ...subsets(rest, k)];
}

// ---- running the solver -----------------------------------------------------------

let runs = 0;
function aof(opts, cmd, gamePath, profile, extra = []) {
  const dir = join(opts["out-dir"], "runs");
  mkdirSync(dir, { recursive: true });
  runs += 1;
  const p = join(dir, `p${runs}.json`);
  const o = join(dir, `o${runs}.json`);
  writeFileSync(p, JSON.stringify(profile));
  execFileSync(opts.aof, [cmd, "--game", gamePath, "--profile", p, "--out", o, "--deals", opts.deals, "--seed", opts.seed, ...extra], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  const s = JSON.parse(readFileSync(o, "utf8")).summary;
  return s;
}

const seatMoney = (s, seat) => ({
  evBb: s.evBb[seat],
  bonusBb: s.bonusBb?.[seat] ?? 0,
  rakebackBb: s.rakebackBb?.[seat] ?? 0,
  allInPct: s.allInPct?.[seat] ?? null,
  allInShowdownPct: s.allInShowdownPct?.[seat] ?? null,
});

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const meanOf = (rows, key) => mean(rows.map((r) => r[key]));

/** Every scenario at one table size. */
function tableSize(opts, game, gamePath, eq, weakDefs, weakBase) {
  const seats = game.positions;
  const result = { players: game.players, scenarios: [] };
  const base = aof(opts, "eval", gamePath, eq);
  const baseHero = seats.map((p) => seatMoney(base, p));
  const baseBr = seats.map((p) => seatMoney(aof(opts, "br", gamePath, eq, ["--seat", p]), p));
  result.scenarios.push({
    weak: null,
    k: 0,
    table: avgMoney(baseHero),
    exploit: avgMoney(baseBr),
    weakPlayer: null,
  });
  for (const w of weakDefs) {
    const weakTable = weaken(weakBase, w.fJam, w.fCall);
    for (let k = 1; k < seats.length; k += 1) {
      const heroTable = [];
      const heroExploit = [];
      const weakRows = [];
      for (const S of subsets(seats, k)) {
        const profile = compose(eq, weakTable, S);
        const s = aof(opts, "eval", gamePath, profile);
        for (const p of seats) {
          if (S.includes(p)) weakRows.push(seatMoney(s, p));
          else {
            heroTable.push(seatMoney(s, p));
            heroExploit.push(seatMoney(aof(opts, "br", gamePath, profile, ["--seat", p]), p));
          }
        }
      }
      result.scenarios.push({ weak: w.name, k, table: avgMoney(heroTable), exploit: avgMoney(heroExploit), weakPlayer: avgMoney(weakRows) });
      process.stderr.write(`${game.players}-max ${w.name} k=${k}: table ${(100 * meanOf(heroTable, "evBb")).toFixed(2)}, exploit ${(100 * meanOf(heroExploit, "evBb")).toFixed(2)} bb/100\n`);
    }
  }
  return result;
}

function avgMoney(rows) {
  const r = (x) => Math.round(x * 1e6) / 1e6;
  const pick = (key) => (rows.every((x) => x[key] !== null) ? r(meanOf(rows, key)) : null);
  return { evBb: pick("evBb"), bonusBb: pick("bonusBb"), rakebackBb: pick("rakebackBb"), allInPct: pick("allInPct"), allInShowdownPct: pick("allInShowdownPct") };
}

// ---- main ---------------------------------------------------------------------------

function main() {
  const opts = parseArgs();
  const cfg = JSON.parse(readFileSync(opts.stakes, "utf8"));
  const weakDefs = opts.weak.split(",").map((s) => {
    const [name, fJam, fCall] = s.split(":");
    return { name, fJam: Number(fJam), fCall: Number(fCall) };
  });
  mkdirSync(opts["out-dir"], { recursive: true });
  const sizes = {};
  for (const players of [4, 3]) {
    const game = ggGame(cfg, opts.stake, opts.tier, players);
    const gamePath = join(opts["out-dir"], `game-${opts.stake}-${opts.tier}-${players}max.json`);
    writeFileSync(gamePath, `${JSON.stringify(game, null, 1)}\n`);
    const eq = JSON.parse(readFileSync(players === 4 ? opts.table4 : opts.table3, "utf8"));
    const weakPath = players === 4 ? opts.weak4 : opts.weak3;
    const weakBase = weakPath ? JSON.parse(readFileSync(weakPath, "utf8")) : eq;
    sizes[players] = { game, ...tableSize(opts, game, gamePath, eq, weakDefs, weakBase) };
  }
  const mix3 = Number(opts.mix3);
  const doc = {
    format: "rail-aof-scenarios/1",
    createdAt: new Date().toISOString(),
    stake: opts.stake,
    tier: opts.tier,
    deals: Number(opts.deals),
    mix3,
    weak: weakDefs,
    tables: { table4: opts.table4, table3: opts.table3, weak4: opts.weak4 ?? opts.table4, weak3: opts.weak3 ?? opts.table3 },
    sizes,
  };
  writeFileSync(join(opts["out-dir"], `scenarios-${opts.stake}-${opts.tier}.json`), `${JSON.stringify(doc, null, 1)}\n`);
  process.stderr.write(`${runs} solver runs\n`);

  // Markdown: net bb/100 of the hero, 4-max, 3-max and the mix. The same table
  // plays 3-handed when one of the hero's three opponents sits out (any of them
  // alike), so k weak of 3 leaves j weak of 2 with the hypergeometric chance.
  const f = (x) => (x === null || x === undefined ? "–" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}`);
  const find = (players, weak, k) => sizes[players].scenarios.find((s) => (k === 0 ? s.k === 0 : s.weak === weak && s.k === k));
  const present = { 0: [[0, 1]], 1: [[0, 1 / 3], [1, 2 / 3]], 2: [[1, 2 / 3], [2, 1 / 3]], 3: [[2, 1]] };
  const threeHanded = (weak, k, key) => present[k].reduce((s, [j, p]) => s + p * find(3, weak, j)[key].evBb, 0);
  const lines = [`Net bb/100 for the hero at ${opts.stake}, ${opts.tier} (fees, rewards and rakeback included). Table = hero plays the equilibrium; exploit = best response. Mix: ${Math.round(mix3 * 100)}% of hands 3-handed (one opponent out).`, ""];
  lines.push("| Weak opponents | 4-max table | 4-max exploit | 3-handed table | 3-handed exploit | Mix table | Mix exploit | Each weak player (4-max) |");
  lines.push("|---|---|---|---|---|---|---|---|");
  const row = (label, weak, k) => {
    const s4 = find(4, weak, k);
    const t3 = threeHanded(weak, k, "table");
    const e3 = threeHanded(weak, k, "exploit");
    const mixT = (1 - mix3) * s4.table.evBb + mix3 * t3;
    const mixE = (1 - mix3) * s4.exploit.evBb + mix3 * e3;
    lines.push(`| ${label} | ${f(s4.table.evBb)} | ${f(s4.exploit.evBb)} | ${f(t3)} | ${f(e3)} | ${f(mixT)} | ${f(mixE)} | ${f(s4.weakPlayer?.evBb)} |`);
  };
  row("none", null, 0);
  for (const w of weakDefs) for (let k = 1; k <= 3; k += 1) row(`${k} × ${w.name}`, w.name, k);
  const md = lines.join("\n");
  writeFileSync(join(opts["out-dir"], `scenarios-${opts.stake}-${opts.tier}.md`), `${md}\n`);
  console.log(md);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
