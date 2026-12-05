#!/usr/bin/env node
// What GG's All-in or Fold rewards pay, per stake and per Ocean Rewards tier,
// over N hands (docs/AOF-PLAN.md step A5, docs/AOF-DATA.md "Rewards").
//
//   node tests/scripts/aof/rewards.mjs --stakes tests/scripts/aof/gg-stakes-2026-12-05.json \
//     --rates table4.json[:weight],table3.json[:weight] --out-dir out/ [--md out/rewards.md] [--trials 20000] [--seed 1]
//     [--table <table set id>] [--rates-id ID] [--rates-label LABEL]
//
// --rates: where the player's per-hand rates come from. Each entry is either a
// `rail-aof/1` table set (rates read from its `summary`, averaged over the
// seats: the player sits in each seat in turn) or a rates file:
//   { "id", "label", "allInPerHand", "allInShowdownPerHand", "jackpotHitsPerHand",
//     "sdBbPerHand", "chipEvBbPerHand" }
// Several entries are mixed by weight (4-max and 3-max hands).
// --table: the id of the table set whose strategy was played, written as the
// documents' `table` (the admin page opens a table set's own rewards); by
// default the rates' id. --rates-id / --rates-label name the rates (a mix's
// id is otherwise its parts' ids joined with "+").
//
// Model (docs/research/GG-AOF-REWARDS.md section 8), per hand in bb of the stake:
//   fees        −(R + J + F), every hand dealt
//   rakeback    R · GEMs per $ of the tier / GEMs per $ in the store (low: 1,000; high: the tier's quoted %)
//   AoF Jackpot jackpot hits per hand · payout (q · pool / BB, read in the client)
//   Fortune     F · ρ · (our all-ins per hand / the field's all-ins per player-hand)   (the pot pays back its fees)
//   leaderboard λ · all-in showdowns per hand, where λ is known (else 0)
//   game        the chip result (0 against equal opponents) with its spread

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SEATS3 = ["BTN", "SB", "BB"];
const SEATS4 = ["CO", "BTN", "SB", "BB"];
const HORIZONS = [1000, 10000, 50000, 100000, 500000];

function parseArgs() {
  const out = { trials: 20000, seed: 1 };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) out[a[i].replace(/^--/, "")] = a[i + 1];
  for (const k of ["stakes", "rates", "out-dir"]) if (!out[k]) throw new Error(`--${k} is required`);
  out.trials = Number(out.trials);
  out.seed = Number(out.seed);
  return out;
}

// ---- the player's rates -----------------------------------------------------

function seatMean(bySeat, seats) {
  if (!bySeat) return null;
  return seats.reduce((s, k) => s + (bySeat[k] ?? 0), 0) / seats.length;
}

function ratesFromTable(t) {
  const s = t.summary;
  if (!s) throw new Error(`${t.id}: no summary`);
  const seats = t.game?.positions ?? (t.game?.players === 3 ? SEATS3 : SEATS4);
  const jackpot = (s.bonuses ?? []).find((b) => /jackpot/i.test(b.id));
  const sd = seats.map((k) => s.sdBb?.[k] ?? 0);
  const ev = seats.map((k) => s.chipEvBb?.[k] ?? 0);
  const m = ev.reduce((x, y) => x + y, 0) / ev.length;
  // the spread of a seat chosen at random: E[var | seat] + var(E | seat)
  const v = sd.reduce((acc, x, i) => acc + x * x + (ev[i] - m) ** 2, 0) / seats.length;
  return {
    id: t.id,
    label: t.label,
    allInPerHand: seatMean(s.allInPct, seats),
    allInShowdownPerHand: seatMean(s.allInShowdownPct, seats),
    jackpotHitsPerHand: jackpot ? seats.reduce((x, k) => x + (jackpot.seats[k]?.prob ?? 0), 0) / seats.length : null,
    sdBbPerHand: Math.sqrt(v),
    chipEvBbPerHand: m,
  };
}

function loadRates(spec) {
  const parts = spec.split(",").map((p) => {
    const i = p.lastIndexOf(":");
    const [path, w] = i > 0 && /^[\d.]+$/.test(p.slice(i + 1)) ? [p.slice(0, i), Number(p.slice(i + 1))] : [p, 1];
    const doc = JSON.parse(readFileSync(path, "utf8"));
    return { r: doc.format === "rail-aof/1" ? ratesFromTable(doc) : doc, w };
  });
  const W = parts.reduce((s, p) => s + p.w, 0);
  const mix = (k) => parts.reduce((s, p) => s + (p.r[k] ?? 0) * p.w, 0) / W;
  // spread of the mix: within-part variance + between-part variance
  const evMix = mix("chipEvBbPerHand");
  const varMix = parts.reduce((s, p) => s + p.w * ((p.r.sdBbPerHand ?? 0) ** 2 + ((p.r.chipEvBbPerHand ?? 0) - evMix) ** 2), 0) / W;
  return {
    id: parts.map((p) => p.r.id).join("+"),
    label: parts.map((p) => `${p.r.label}${parts.length > 1 ? ` ×${(p.w / W).toFixed(2)}` : ""}`).join(" + "),
    allInPerHand: mix("allInPerHand"),
    allInShowdownPerHand: mix("allInShowdownPerHand"),
    jackpotHitsPerHand: mix("jackpotHitsPerHand"),
    sdBbPerHand: Math.sqrt(varMix),
    chipEvBbPerHand: evMix,
  };
}

// ---- random draws ------------------------------------------------------------

function rng(seed) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    let u = 0;
    while (u === 0) u = next();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
  const poisson = (lambda) => {
    if (lambda <= 0) return 0;
    if (lambda > 60) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal()));
    const l = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k += 1;
      p *= next();
    } while (p > l);
    return k - 1;
  };
  return { next, normal, poisson };
}

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
const r2 = (x) => Math.round(x * 100) / 100;
const r5 = (x) => Math.round(x * 1e5) / 1e5;

function stats(arr) {
  const sorted = Float64Array.from(arr).sort();
  const mean = arr.reduce((x, y) => x + y, 0) / arr.length;
  return { mean: r2(mean), p10: r2(quantile(sorted, 0.1)), p50: r2(quantile(sorted, 0.5)), p90: r2(quantile(sorted, 0.9)) };
}

// ---- one stake --------------------------------------------------------------

function stakeDoc(cfg, stake, rates, opts, r) {
  const { fees } = stake;
  const feeTotal = fees.rakeBb + fees.jackpotBb + fees.fortuneBb;
  const fortune = cfg.fortune;
  const [rhoLo, rhoHi] = fortune.returnRho;
  const [fieldLo, fieldHi] = fortune.fieldAllInPerPlayerHand;
  // Fortune EV per all-in action, range: (low ρ, loose field) to (high ρ, GTOW field)
  const vLo = (rhoLo * fees.fortuneBb) / fieldHi;
  const vHi = (rhoHi * fees.fortuneBb) / fieldLo;
  const v = (vLo + vHi) / 2;
  const meanShare = fortune.prizeShares.reduce((s, [x, w]) => s + x * w, 0);
  const potBb = Math.max(0, (v / fortune.hitPerAllIn - fortune.megaWeight * stake.megaBb) / meanShare);
  const jackpotBb = stake.jackpotPayoutUsd / stake.bb;
  const lambda = stake.leaderboard?.lambdaBbPerPoint ?? null;
  const lam = lambda ? (lambda[0] + lambda[1]) / 2 : 0;

  const a = rates.allInPerHand;
  const sd = rates.allInShowdownPerHand;
  const jh = rates.jackpotHitsPerHand;
  const items = [
    { id: "fees", label: "Fees (rake + jackpot + Fortune)", evBb: -feeTotal, hitProb: null, avgPayoutBb: null },
    { id: "aof-jackpot", label: "AoF Jackpot", evBb: jh * jackpotBb, hitProb: jh, avgPayoutBb: jackpotBb },
    {
      id: "fortune",
      label: "All-In Fortune",
      evBb: a * v,
      evRangeBb: [a * vLo, a * vHi],
      hitProb: a * fortune.hitPerAllIn,
      avgPayoutBb: v / fortune.hitPerAllIn,
    },
    {
      id: "leaderboard",
      label: "Daily leaderboard",
      evBb: sd * lam,
      evRangeBb: lambda ? [sd * lambda[0], sd * lambda[1]] : null,
      known: !!lambda,
      hitProb: null,
      avgPayoutBb: null,
    },
  ];
  const rakeUsdPerHand = fees.rakeBb * stake.bb;
  const tiers = cfg.tiers.map((t) => {
    const low = (fees.rakeBb * t.gemsPerUsd) / cfg.gemStore.gemsPerUsdSmall;
    const high = fees.rakeBb * t.quotedPct;
    return {
      id: t.id,
      label: t.label,
      rakebackBb: [r5(low), r5(high)],
      handsToReach: t.tpYear === 0 ? 0 : Math.ceil(t.tpYear / (cfg.tpPerUsdRake * rakeUsdPerHand)),
    };
  });
  const baseBb = items.reduce((s, it) => s + it.evBb, 0) + rates.chipEvBbPerHand;

  const fortuneDraw = (n) => {
    let t = 0;
    for (let k = r.poisson(n * a * fortune.hitPerAllIn); k > 0; k -= 1) {
      let u = r.next();
      if (u < fortune.megaWeight) {
        t += stake.megaBb;
        continue;
      }
      u = (u - fortune.megaWeight) / (1 - fortune.megaWeight);
      let x = fortune.prizeShares[fortune.prizeShares.length - 1][0];
      for (const [share, w] of fortune.prizeShares) {
        const wn = w / (1 - fortune.megaWeight);
        if ((u -= wn) <= 0) {
          x = share;
          break;
        }
      }
      t += x * potBb;
    }
    return t;
  };

  const share = (arr) => Math.round((arr.filter((x) => x > 0).length / arr.length) * 1e4) / 1e4;
  const constant = (x) => ({ mean: r2(x), p10: r2(x), p50: r2(x), p90: r2(x) });

  const horizons = (opts.horizons ?? HORIZONS).map((n) => {
    const jack = new Float64Array(opts.trials);
    const fort = new Float64Array(opts.trials);
    const game = new Float64Array(opts.trials);
    // the rewards' total (fees included) and game + total, without rakeback
    const total = new Float64Array(opts.trials);
    const net = new Float64Array(opts.trials);
    let anyJack = 0;
    const fixed = -n * feeTotal + n * sd * lam;
    for (let t = 0; t < opts.trials; t += 1) {
      const hits = r.poisson(n * jh);
      if (hits > 0) anyJack += 1;
      jack[t] = hits * jackpotBb;
      fort[t] = fortuneDraw(n);
      game[t] = n * rates.chipEvBbPerHand + Math.sqrt(n) * rates.sdBbPerHand * r.normal();
      total[t] = fixed + jack[t] + fort[t];
      net[t] = game[t] + total[t];
    }
    // chance of at least one Mega Fortune
    const anyMega = 1 - Math.exp(-n * a * fortune.hitPerAllIn * fortune.megaWeight);
    return {
      hands: n,
      items: {
        fees: { ...constant(-n * feeTotal), pAny: null },
        "aof-jackpot": { ...stats(jack), pAny: Math.round((anyJack / opts.trials) * 1e4) / 1e4, hitsMean: r2(n * jh) },
        fortune: { ...stats(fort), pAny: Math.round((1 - Math.exp(-n * a * fortune.hitPerAllIn)) * 1e4) / 1e4, hitsMean: r2(n * a * fortune.hitPerAllIn), pMega: Math.round(anyMega * 1e4) / 1e4 },
        leaderboard: { ...constant(n * sd * lam), pAny: null },
      },
      total: stats(total),
      game: stats(game),
      net: { ...stats(net), pPositive: share(net) },
      // per Ocean Rewards tier: rakeback at the mid of its range, added to total and net
      tiers: Object.fromEntries(
        tiers.map((tier) => {
          const rb = (n * (tier.rakebackBb[0] + tier.rakebackBb[1])) / 2;
          const netTier = net.map((x) => x + rb);
          return [tier.id, { rakeback: constant(rb), total: stats(total.map((x) => x + rb)), net: { ...stats(netTier), pPositive: share(netTier) } }];
        }),
      ),
    };
  });

  return {
    format: "rail-aof-rewards/1",
    id: `rewards-${stake.id}-${rates.id}`,
    label: `${stake.label} · ${rates.label}`,
    createdAt: new Date().toISOString(),
    notes: `Inputs as of ${cfg.asOf}. ${stake.note ?? ""}`.trim(),
    table: opts.table ?? rates.id,
    stake: { sb: stake.sb, bb: stake.bb, currency: "USD" },
    rates,
    params: {
      fees,
      jackpotPayoutBb: r2(jackpotBb),
      fortuneEvPerAllInBb: [r5(vLo), r5(vHi)],
      fortunePotBb: Math.round(potBb),
      megaBb: stake.megaBb,
      leaderboardLambdaBbPerPoint: lambda,
    },
    game: { evBb: rates.chipEvBbPerHand, sdBb: rates.sdBbPerHand },
    perHand: { items, totalBb: r5(baseBb), byTier: tiers.map((t) => ({ ...t, netBb: [r5(baseBb + t.rakebackBb[0]), r5(baseBb + t.rakebackBb[1])] })) },
    horizons,
  };
}

// ---- main -------------------------------------------------------------------

function main() {
  const a = parseArgs();
  const cfg = JSON.parse(readFileSync(a.stakes, "utf8"));
  const rates = loadRates(a.rates);
  if (a["rates-id"]) rates.id = a["rates-id"];
  if (a["rates-label"]) rates.label = a["rates-label"];
  const r = rng(a.seed);
  mkdirSync(a["out-dir"], { recursive: true });
  const docs = cfg.stakes.map((stake) => stakeDoc(cfg, stake, rates, { trials: a.trials, table: a.table }, r));
  for (const d of docs) writeFileSync(join(a["out-dir"], `${d.id}.json`), `${JSON.stringify(d, null, 1)}\n`);

  // Markdown summary: bb/100 per stake and tier
  const f = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}`;
  const lines = [];
  lines.push(`Rates: ${rates.label} — all-ins ${rates.allInPerHand.toFixed(3)}/hand, all-in showdowns ${rates.allInShowdownPerHand.toFixed(3)}/hand, AoF Jackpot 1 in ${Math.round(1 / rates.jackpotHitsPerHand).toLocaleString("en")} hands, chip EV ${f(rates.chipEvBbPerHand)} bb/100, sd ${(rates.sdBbPerHand * 10).toFixed(1)} bb/100.`, "");
  lines.push(`| Stake | Fees | AoF Jackpot | Fortune | Leaderboard | ${cfg.tiers.map((t) => t.label).join(" | ")} |`);
  lines.push(`|---|---|---|---|---|${cfg.tiers.map(() => "---").join("|")}|`);
  for (const d of docs) {
    const it = Object.fromEntries(d.perHand.items.map((x) => [x.id, x]));
    const lb = it.leaderboard.known ? f(it.leaderboard.evBb) : "?";
    const tierCells = d.perHand.byTier.map((t) => `${f((t.netBb[0] + t.netBb[1]) / 2)}`);
    lines.push(`| ${d.label.split(" · ")[0]} | ${f(it.fees.evBb)} | ${f(it["aof-jackpot"].evBb)} | ${f(it.fortune.evBb)} | ${lb} | ${tierCells.join(" | ")} |`);
  }
  lines.push("", "Net per tier = fees + AoF Jackpot + Fortune + leaderboard (where known) + rakeback (mid of the tier's low/high) + chip EV, bb/100.");
  const md = lines.join("\n");
  if (a.md) writeFileSync(a.md, `${md}\n`);
  console.log(md);
}

main();
