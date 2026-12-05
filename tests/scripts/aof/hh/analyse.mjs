#!/usr/bin/env node
// The owner's GG All-in or Fold hands against our tables (docs/AOF-PLAN.md, A7;
// the hands and the report stay outside the repo). No dependencies.
//
//   node tests/scripts/aof/hh/analyse.mjs --hands <dir or file>[,<dir or file>...] \
//     [--tables ~/Projects/gtow-dumps/aof/rail] [--ours4 rail-4max-8bb-nl50-turtle.json] \
//     [--ours3 rail-3max-8bb-nl50-turtle.json] [--gtow4 gtow-4max-8bb-chip.json] \
//     [--gtow3 gtow-3max-8bb-chip.json] [--stakes tests/scripts/aof/gg-stakes-2026-12-05.json] \
//     [--hero Hero] [--out out.json] [--md out.md] [--samples 100000] [--seed 1]
//
// Hand files are only read, never run. Opponents are written as "Player 1..n"
// (order of first appearance); their screen names never reach the output.
//
// What it does:
// - parses every hand (parse.mjs): stake, table, seats dealt, positions,
//   actions, showdowns, money; unknown lines are counted (new GG lines);
// - hero's preflop decisions against the GTO Wizard chip-EV tables (every
//   hand) and against our own solve (`--ours4/3`, only hands at the stake in
//   the table's game.stake): table frequency, EV(J) − EV(F), EV given up;
// - the opponents' all-in / call frequency per spot, pooled, against both;
// - 3-handed against 4-handed hands per table;
// - hero's result (chips, fees, all-ins, showdowns, all-in EV);
// - the fee per hand, read off players whose stack carries over between
//   hands (no top-up, no chip removal).
//
// Tables (docs/AOF-DATA.md, "rail-aof/1"): node ids are the actions before the
// actor in seat order (4-max CO, BTN, SB, BB; 3-handed BTN, SB, BB). A 4-max
// table with three players dealt in uses the 3-handed tables. A decision
// whose live players (not yet folded) do not all have 8 bb effective (±0.5
// bb) is off the tables' tree: listed, but left out of totals and frequencies.

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { handClass, parseHandHistoryText } from "./parse.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const STACK_BB = 8;
const STACK_TOL_BB = 0.5;

// ---- arguments ----------------------------------------------------------------

function parseArgs() {
  const out = {
    tables: join(homedir(), "Projects/gtow-dumps/aof/rail"),
    ours4: "rail-4max-8bb-nl50-turtle.json",
    ours3: "rail-3max-8bb-nl50-turtle.json",
    gtow4: "gtow-4max-8bb-chip.json",
    gtow3: "gtow-3max-8bb-chip.json",
    stakes: join(HERE, "..", "gg-stakes-2026-12-05.json"),
    hero: "Hero",
    samples: "100000",
    seed: "1",
  };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i += 2) {
    if (!a[i].startsWith("--") || a[i + 1] === undefined) throw new Error(`bad argument ${a[i]}`);
    out[a[i].slice(2)] = a[i + 1];
  }
  if (!out.hands) throw new Error("--hands is required");
  out.samples = Number(out.samples);
  out.seed = Number(out.seed);
  return out;
}

function expandHome(p) {
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
}

/** Every .txt under the given files and folders, folders searched recursively
 * (the sample grows one export folder at a time; hands are deduplicated by id). */
function handFiles(spec) {
  const files = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir).sort()) {
      const path = join(dir, f);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.txt$/i.test(f)) files.push(path);
    }
  };
  for (const part of spec.split(",").map((s) => expandHome(s.trim())).filter(Boolean)) {
    if (statSync(part).isDirectory()) walk(part);
    else files.push(part);
  }
  return files;
}

function loadTable(dir, file) {
  const p = resolve(expandHome(dir), expandHome(file));
  const t = JSON.parse(readFileSync(p, "utf8"));
  if (t.format !== "rail-aof/1") throw new Error(`${p}: not rail-aof/1`);
  t.byId = new Map(t.nodes.map((n) => [n.id, n]));
  t.file = basename(p);
  return t;
}

// ---- small helpers -------------------------------------------------------------

const COMBOS = (c) => (c.length === 2 ? 6 : c.endsWith("s") ? 4 : 12);
const r = (x, d = 2) => (x === null || x === undefined || Number.isNaN(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const pct = (x, d = 1) => (x === null ? null : r(100 * x, d));

/** Share of all 1326 combos the table jams or calls at a node (no card removal). */
function nodeShare(node) {
  let s = 0;
  for (const [c, h] of Object.entries(node.hands)) s += COMBOS(c) * h.freq;
  return s / 1326;
}

/** Exact two-sided binomial test: P(an outcome at most as likely as k | n, p). */
function binomTwoSided(k, n, p) {
  if (n === 0) return null;
  if (p <= 0) return k === 0 ? 1 : 0;
  if (p >= 1) return k === n ? 1 : 0;
  const pmf = [];
  let lp = n * Math.log(1 - p);
  pmf[0] = Math.exp(lp);
  for (let i = 1; i <= n; i++) {
    lp += Math.log((n - i + 1) / i) + Math.log(p / (1 - p));
    pmf[i] = Math.exp(lp);
  }
  const ref = pmf[k] * (1 + 1e-9);
  return Math.min(1, pmf.reduce((s, x) => (x <= ref ? s + x : s), 0));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- 7-card evaluator (for all-in EV only) ---------------------------------------

const RANKS = "23456789TJQKA";
const SUITS = "cdhs";
const cardIndex = (c) => RANKS.indexOf(c[0]) * 4 + SUITS.indexOf(c[1]);

function straightTop(mask) {
  // mask: 13-bit rank mask; the top rank of the best straight, or -1
  for (let top = 12; top >= 4; top--) {
    const w = 0x1f << (top - 4);
    if ((mask & w) === w) return top;
  }
  if ((mask & 0x100f) === 0x100f) return 3; // A-2-3-4-5
  return -1;
}

/** The n highest ranks of a mask as n hex digits (zero-padded), highest first. */
function topN(mask, n) {
  let out = 0;
  let k = 0;
  for (let rk = 12; rk >= 0 && k < n; rk--) if (mask & (1 << rk)) (out = out * 16 + rk), k++;
  for (; k < n; k++) out *= 16;
  return out;
}

const CAT = 16 ** 5;

/** Score of the best five cards out of seven (higher wins). Cards are indexes 0..51 (rank * 4 + suit). */
function score7(cards) {
  const cnt = new Array(13).fill(0);
  const sm = [0, 0, 0, 0];
  let all = 0;
  for (const c of cards) {
    const rk = c >> 2;
    cnt[rk]++;
    sm[c & 3] |= 1 << rk;
    all |= 1 << rk;
  }
  // with seven cards a flush excludes quads and a full house
  for (let s = 0; s < 4; s++) {
    if (popcount(sm[s]) >= 5) {
      const st = straightTop(sm[s]);
      return st >= 0 ? 8 * CAT + st : 5 * CAT + topN(sm[s], 5);
    }
  }
  let quad = -1;
  const trips = [];
  const pairs = [];
  for (let rk = 12; rk >= 0; rk--) {
    if (cnt[rk] === 4) quad = rk;
    else if (cnt[rk] === 3) trips.push(rk);
    else if (cnt[rk] === 2) pairs.push(rk);
  }
  if (quad >= 0) return 7 * CAT + quad * 16 + topN(all & ~(1 << quad), 1);
  if (trips.length && (trips.length > 1 || pairs.length)) return 6 * CAT + trips[0] * 16 + Math.max(trips[1] ?? -1, pairs[0] ?? -1);
  const st = straightTop(all);
  if (st >= 0) return 4 * CAT + st;
  if (trips.length) return 3 * CAT + trips[0] * 256 + topN(all & ~(1 << trips[0]), 2);
  if (pairs.length >= 2) return 2 * CAT + pairs[0] * 256 + pairs[1] * 16 + topN(all & ~(1 << pairs[0]) & ~(1 << pairs[1]), 1);
  if (pairs.length === 1) return 1 * CAT + pairs[0] * 4096 + topN(all & ~(1 << pairs[0]), 3);
  return topN(all, 5);
}

function popcount(x) {
  let c = 0;
  while (x) (x &= x - 1), c++;
  return c;
}

/**
 * Hero's expected chips back from the pots of an all-in hand with every
 * live player's cards known (board run out at random, `samples` times).
 */
function allInEquityBack(hand, heroName, samples, rng) {
  const live = Object.values(hand.players).filter((p) => p.put > 0 && p.shown && !hand.decisions.some((d) => d.name === p.name && d.act === "F"));
  if (!live.some((p) => p.name === heroName) || live.length < 2) return null;
  // pots: layers of what the live and folded players put in
  const putters = Object.values(hand.players).filter((p) => p.put > 0);
  const levels = [...new Set(live.map((p) => p.put))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const lv of levels) {
    let amount = 0;
    for (const p of putters) amount += Math.max(0, Math.min(p.put, lv) - prev);
    const eligible = live.filter((p) => p.put >= lv).map((p) => p.name);
    pots.push({ amount, eligible });
    prev = lv;
  }
  const dead = new Set(live.flatMap((p) => p.shown.map(cardIndex)));
  const deck = [];
  for (let c = 0; c < 52; c++) if (!dead.has(c)) deck.push(c);
  const holes = Object.fromEntries(live.map((p) => [p.name, p.shown.map(cardIndex)]));
  let back = 0;
  const b = new Array(5);
  for (let s = 0; s < samples; s++) {
    // partial Fisher-Yates for five board cards
    for (let i = 0; i < 5; i++) {
      const j = i + Math.floor(rng() * (deck.length - i));
      [deck[i], deck[j]] = [deck[j], deck[i]];
      b[i] = deck[i];
    }
    const sc = {};
    for (const nm of Object.keys(holes)) sc[nm] = score7([...holes[nm], ...b]);
    for (const pot of pots) {
      if (!pot.eligible.includes(heroName)) continue;
      const best = Math.max(...pot.eligible.map((nm) => sc[nm]));
      const winners = pot.eligible.filter((nm) => sc[nm] === best);
      if (winners.includes(heroName)) back += pot.amount / winners.length;
    }
  }
  // pots hero is not eligible for are not his; uncalled chips were returned already
  return back / samples;
}

// ---- spots ---------------------------------------------------------------------

function spotLabel(players, id) {
  const pos = players === 4 ? ["CO", "BTN", "SB", "BB"] : ["BTN", "SB", "BB"];
  const actor = pos[id.length];
  const js = [...id].map((ch, i) => (ch === "J" ? pos[i] : null)).filter(Boolean);
  if (!js.length) return `${actor} first in`;
  return `${actor} vs ${js[0]} jam${js.slice(1).map((p) => ` + ${p} call`).join("")}`;
}

function stackStatus(d, bbCents) {
  const off = d.liveStacks.some((s) => Math.abs(s.eff / bbCents - STACK_BB) > STACK_TOL_BB);
  if (off) return "off";
  const exact = d.liveStacks.every((s) => s.eff === STACK_BB * bbCents);
  return exact ? "8bb" : "near";
}

// ---- main ----------------------------------------------------------------------

function main() {
  const args = parseArgs();
  const files = handFiles(args.hands);
  const stakes = JSON.parse(readFileSync(expandHome(args.stakes), "utf8"));
  const T = {
    gtow4: loadTable(args.tables, args.gtow4),
    gtow3: loadTable(args.tables, args.gtow3),
    ours4: loadTable(args.tables, args.ours4),
    ours3: loadTable(args.tables, args.ours3),
  };
  const oursStake = T.ours4.game.stake; // { sb, bb } in $
  const isOursStake = (h) => oursStake && Math.round(oursStake.bb * 100) === h.stake.bb && Math.round(oursStake.sb * 100) === h.stake.sb;

  // ---- parse
  let hands = [];
  const fileInfo = [];
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    const { hands: hs, preamble, rejected } = parseHandHistoryText(text, { source: basename(f) });
    const times = hs.map((h) => h.time);
    const sorted = [...times].sort();
    fileInfo.push({
      file: basename(f),
      hands: hs.length,
      tables: [...new Set(hs.map((h) => h.table))],
      stakes: [...new Set(hs.map((h) => `${money(h.stake.sb)}/${money(h.stake.bb)}`))],
      order: times.join() === sorted.join() ? "oldest first" : times.join() === [...sorted].reverse().join() ? "newest first" : "mixed",
      preambleLines: preamble.length,
      rejectedBlocks: rejected.length,
    });
    hands.push(...hs);
  }
  hands.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.id < b.id ? -1 : 1));
  const seen = new Set();
  hands = hands.filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true)));

  // stake records (fees) by blinds
  const stakeOf = (h) => {
    const s = stakes.stakes.find((x) => Math.round(x.sb * 100) === h.stake.sb && Math.round(x.bb * 100) === h.stake.bb);
    if (!s) throw new Error(`hand ${h.id}: stake $${h.stake.sb / 100}/$${h.stake.bb / 100} not in ${args.stakes}`);
    const feeBb = s.fees.rakeBb + s.fees.jackpotBb + s.fees.fortuneBb;
    return { id: s.id, label: s.label, bbUsd: s.bb, feeBb: r(feeBb, 4), feeUsd: r(feeBb * s.bb, 4), fees: s.fees };
  };
  for (const h of hands) h.stakeInfo = stakeOf(h);

  // ---- anonymise opponents: Player 1..n by first appearance
  const alias = new Map();
  for (const h of hands) for (const nm of h.dealtNames) if (nm !== args.hero && !alias.has(nm)) alias.set(nm, `Player ${alias.size + 1}`);
  const who = (nm) => (nm === args.hero ? "Hero" : alias.get(nm) ?? "Player ?");

  // ---- format findings
  const unknown = hands.flatMap((h) => h.unknownLines.map((u) => ({ hand: h.id, section: u.section, line: anonymiseLine(u.line, alias) })));
  const potFieldHands = hands.filter((h) => h.potFields);
  const streets = new Set(hands.flatMap((h) => h.boards.map((b) => b.street)));
  const allLinesText = files.map((f) => readFileSync(f, "utf8")).join("\n");
  const keyword = (re) => (allLinesText.match(re) || []).length;
  const format = {
    files: fileInfo,
    hands: hands.length,
    unknownLines: unknown,
    potFieldsInTotalPot: potFieldHands.length,
    streetMarkers: [...streets],
    showdownMarkerHands: hands.filter((h) => h.markers.includes("SHOWDOWN")).length,
    realShowdowns: hands.filter((h) => h.showdown).length,
    markers: [...new Set(hands.flatMap((h) => h.markers))],
    keywordCounts: {
      rake: keyword(/rake/gi),
      jackpot: keyword(/jackpot/gi),
      fortune: keyword(/fortune/gi),
      fee: keyword(/\bfee\b/gi),
      cashout: keyword(/cash ?out/gi),
      insurance: keyword(/insurance/gi),
      runItTwice: keyword(/(FIRST|SECOND) (FLOP|TURN|RIVER|BOARD)|run it/gi),
      sittingOut: keyword(/sitting out/gi),
    },
    collectedEqualsPot: hands.every((h) => h.check.collectedEqualsPot),
    potEqualsChipsIn: hands.every((h) => h.check.potEqualsPut),
    warnings: hands.flatMap((h) => h.warnings.map((w) => `${h.id}: ${anonymiseLine(w, alias)}`)),
    irregularHands: hands.filter((h) => h.irregular).map((h) => h.id),
    jackpotQualifiers: hands.flatMap((h) => h.jackpotHands.map((nm) => ({ hand: h.id, player: who(nm) }))),
    rewardLines: hands.flatMap((h) => h.rewardLines.map((l) => ({ hand: h.id, line: anonymiseLine(l, alias) }))),
    seatsListedNotDealt: hands.reduce((s, h) => s + h.seatsNotDealt, 0),
    stacksOffBuyIn: hands.flatMap((h) =>
      h.seats
        .filter((s) => s.stack !== STACK_BB * h.stake.bb)
        .map((s) => ({ hand: h.id, table: h.table, player: who(s.name), stackUsd: s.stack / 100, stackBb: r(s.stack / h.stake.bb, 3) })),
    ),
  };

  // ---- table size, pace and gaps per table
  const byTable = groupBy(hands, (h) => h.table);
  const tables = [];
  const gaps = [];
  for (const [table, hs] of byTable) {
    const n3 = hs.filter((h) => h.nDealt === 3).length;
    const n4 = hs.filter((h) => h.nDealt === 4).length;
    const other = hs.length - n3 - n4;
    const t0 = Date.parse(hs[0].time);
    const t1 = Date.parse(hs[hs.length - 1].time);
    for (let i = 1; i < hs.length; i++) {
      const a = hs[i - 1];
      const b = hs[i];
      const exp = nextButton(a.buttonSeat, b.dealtSeats);
      const secs = (Date.parse(b.time) - Date.parse(a.time)) / 1000;
      if (exp !== b.buttonSeat) gaps.push({ table, from: a.id, to: b.id, seconds: secs, buttonFrom: a.buttonSeat, buttonTo: b.buttonSeat, expected: exp });
    }
    tables.push({
      table,
      stake: hs[0].stakeInfo.label,
      hands: hs.length,
      threeHanded: n3,
      fourHanded: n4,
      other,
      share3: r(n3 / hs.length, 3),
      first: hs[0].time,
      last: hs[hs.length - 1].time,
      secondsPerHand: hs.length > 1 ? r((t1 - t0) / 1000 / (hs.length - 1), 1) : null,
      opponents: new Set(hs.flatMap((h) => h.dealtNames.filter((n) => n !== args.hero))).size,
    });
  }
  const tot3 = hands.filter((h) => h.nDealt === 3).length;
  const tot4 = hands.filter((h) => h.nDealt === 4).length;

  // ---- reference tables per hand
  const refs = (h) => {
    const p = h.nDealt;
    if (p !== 3 && p !== 4) return { gtow: null, ours: null };
    return {
      gtow: p === 4 ? T.gtow4 : T.gtow3,
      ours: isOursStake(h) ? (p === 4 ? T.ours4 : T.ours3) : null,
    };
  };
  const evalDecision = (table, node, cls, act) => {
    if (!table || !cls) return null;
    const n = table.byId.get(node);
    if (!n) return { missingNode: node };
    const hh = n.hands[cls];
    const evJ = hh.ev.J;
    const evF = hh.ev.F;
    const best = Math.max(evJ, evF);
    const evAct = act === "J" ? evJ : evF;
    const actFreq = act === "J" ? hh.freq : 1 - hh.freq;
    return {
      freq: r(hh.freq, 4),
      evJ: r(evJ, 4),
      evF: r(evF, 4),
      diff: r(evJ - evF, 4),
      actionFreq: r(actFreq, 4),
      mismatch: actFreq < 0.5,
      evLoss: r(best - evAct, 4),
    };
  };

  // ---- hero's decisions
  const heroDecisions = [];
  for (const h of hands) {
    const d = h.decisions.find((x) => x.name === args.hero);
    if (!d) continue;
    const hero = h.players[args.hero];
    const cls = hero.cards ? handClass(hero.cards) : null;
    const { gtow, ours } = refs(h);
    const status = stackStatus(d, h.stake.bb);
    heroDecisions.push({
      hand: h.id,
      time: h.time,
      table: h.table,
      stake: h.stakeInfo.label,
      players: h.nDealt,
      position: d.position,
      node: d.node,
      spot: `${h.nDealt}:${d.node}`,
      label: spotLabel(h.nDealt, d.node),
      cards: hero.cards ? hero.cards.join(" ") : null,
      class: cls,
      action: d.act,
      stacks: status,
      gtow: evalDecision(gtow, d.node, cls, d.act),
      ours: evalDecision(ours, d.node, cls, d.act),
    });
  }
  const heroTotals = (key, filter = () => true) => {
    const ds = heroDecisions.filter((d) => d[key] && d.stacks !== "off" && filter(d));
    const hs = hands.filter((h) => (key === "ours" ? isOursStake(h) : true)).filter((h) => filter({ stake: h.stakeInfo.label }));
    const mism = ds.filter((d) => d[key].mismatch);
    const loss = ds.reduce((s, d) => s + d[key].evLoss, 0);
    const lossMism = mism.reduce((s, d) => s + d[key].evLoss, 0);
    return {
      hands: hs.length,
      decisions: ds.length,
      mismatches: mism.length,
      evLossBb: r(loss, 3),
      evLossMismatchesBb: r(lossMism, 3),
      evLossBbPer100: hs.length ? r((100 * loss) / hs.length, 2) : null,
      evLossMismatchesBbPer100: hs.length ? r((100 * lossMism) / hs.length, 2) : null,
      offTree: heroDecisions.filter((d) => d[key] && d.stacks === "off" && filter(d)).length,
    };
  };
  const stakeLabels = [...new Set(hands.map((h) => h.stakeInfo.label))];
  const heroSummary = {
    gtow: { all: heroTotals("gtow"), byStake: Object.fromEntries(stakeLabels.map((s) => [s, heroTotals("gtow", (d) => d.stake === s)])) },
    ours: { all: heroTotals("ours"), table: T.ours4.id + " / " + T.ours3.id },
  };

  // ---- hero's result
  const rng = mulberry32(args.seed);
  const heroResult = {};
  for (const s of stakeLabels) {
    const hs = hands.filter((h) => h.stakeInfo.label === s && h.players[args.hero]?.dealt);
    if (!hs.length) continue;
    const bb = hs[0].stake.bb;
    const info = hs[0].stakeInfo;
    let net = 0;
    let jams = 0;
    let calls = 0;
    let allInHands = 0;
    let showdowns = 0;
    let won = 0;
    let lost = 0;
    let split = 0;
    let evNet = 0; // net with all-in showdowns replaced by their equity
    const sdRows = [];
    for (const h of hs) {
      const p = h.players[args.hero];
      net += p.net;
      const d = h.decisions.find((x) => x.name === args.hero);
      if (d && d.act === "J") {
        if (d.type === "raise" || d.type === "bet") jams++;
        else calls++;
      }
      const allIn = d && d.act === "J" && (d.allIn || d.raw.type === "call");
      if (allIn) allInHands++;
      const sd = h.showdown && p.shown;
      if (sd) {
        showdowns++;
        const winners = h.collected.map((c) => c.name);
        if (!winners.includes(args.hero)) lost++;
        else if (winners.length > 1 && h.collected.find((c) => c.name === args.hero).amount < h.totalPot) split++;
        else won++;
        const back = allInEquityBack(h, args.hero, args.samples, rng);
        const evHand = back === null ? p.net : back - p.put;
        evNet += evHand;
        sdRows.push({ hand: h.id, cards: p.shown.join(" "), net: r(p.net / bb, 2), allInEv: r(evHand / bb, 2) });
      } else evNet += p.net;
    }
    const feesBb = hs.length * info.feeBb;
    heroResult[s] = {
      hands: hs.length,
      bbUsd: bb / 100,
      feePerHandBb: info.feeBb,
      net: { bb: r(net / bb, 2), usd: r(net / 100, 2) },
      allInEv: { bb: r(evNet / bb, 2), usd: r(evNet / 100, 2) },
      fees: { bb: r(feesBb, 2), usd: r((feesBb * bb) / 100, 2) },
      netAfterFees: { bb: r(net / bb - feesBb, 2), usd: r(net / 100 - (feesBb * bb) / 100, 2) },
      allInEvAfterFees: { bb: r(evNet / bb - feesBb, 2), usd: r(evNet / 100 - (feesBb * bb) / 100, 2) },
      netAfterFeesBbPer100: r(((net / bb - feesBb) * 100) / hs.length, 1),
      jams,
      calls,
      allInActions: jams + calls,
      allInHands,
      showdowns,
      showdownsWon: won,
      showdownsLost: lost,
      showdownsSplit: split,
      expectedFortuneHits: r(0.02 * (jams + calls), 2),
      // reward lines in these hands, any player (the format of a win is not known yet)
      fortuneLines: hs.reduce((n, h) => n + h.rewardLines.filter((l) => /fortune/i.test(l)).length, 0),
      jackpotLines: hs.reduce((n, h) => n + h.rewardLines.filter((l) => /jackpot/i.test(l)).length, 0),
      jackpotHits: format.jackpotQualifiers.filter((q) => q.player === "Hero" && hs.some((h) => h.id === q.hand)).length,
      showdownRows: sdRows,
    };
  }
  const totalUsd = (k) => r(Object.values(heroResult).reduce((s, x) => s + x[k].usd, 0), 2);
  heroResult.total = {
    hands: hands.length,
    net: { usd: totalUsd("net") },
    allInEv: { usd: totalUsd("allInEv") },
    fees: { usd: totalUsd("fees") },
    netAfterFees: { usd: totalUsd("netAfterFees") },
    allInEvAfterFees: { usd: totalUsd("allInEvAfterFees") },
    allInActions: Object.values(heroResult).reduce((s, x) => s + (x.allInActions ?? 0), 0),
    showdowns: Object.values(heroResult).reduce((s, x) => s + (x.showdowns ?? 0), 0),
  };

  // ---- opponents, pooled
  const tableFor = (players, fam) => (fam === "gtow" ? (players === 4 ? T.gtow4 : T.gtow3) : players === 4 ? T.ours4 : T.ours3);
  const oppDecisions = [];
  for (const h of hands) {
    const { gtow } = refs(h);
    if (!gtow) continue;
    for (const d of h.decisions) {
      if (d.name === args.hero) continue;
      const status = stackStatus(d, h.stake.bb);
      const cls = h.players[d.name].shown ? handClass(h.players[d.name].shown) : null;
      oppDecisions.push({
        hand: h.id,
        stake: h.stakeInfo.label,
        oursStake: isOursStake(h),
        player: who(d.name),
        players: h.nDealt,
        node: d.node,
        spot: `${h.nDealt}:${d.node}`,
        act: d.act,
        stacks: status,
        class: cls,
        gtowFreq: cls ? gtow.byId.get(d.node).hands[cls].freq : null,
        oursFreq: cls ? tableFor(h.nDealt, "ours").byId.get(d.node).hands[cls].freq : null,
      });
    }
  }
  const shareCache = new Map();
  const share = (t, node) => {
    const k = `${t.id}|${node}`;
    if (!shareCache.has(k)) shareCache.set(k, nodeShare(t.byId.get(node)));
    return shareCache.get(k);
  };
  const inTree = oppDecisions.filter((d) => d.stacks !== "off");
  const spots = [];
  for (const players of [4, 3]) {
    const ids = tableFor(players, "gtow").nodes.map((n) => n.id);
    for (const id of ids) {
      const ds = inTree.filter((d) => d.players === players && d.node === id);
      const k = ds.filter((d) => d.act === "J").length;
      const n = ds.length;
      const g = share(tableFor(players, "gtow"), id);
      const o = share(tableFor(players, "ours"), id);
      const sub = (st) => {
        const x = ds.filter((d) => d.stake === st);
        return { n: x.length, k: x.filter((d) => d.act === "J").length };
      };
      spots.push({
        spot: `${players}:${id}`,
        label: `${players === 4 ? "4-handed" : "3-handed"} ${spotLabel(players, id)}`,
        n,
        k,
        observedPct: n ? pct(k / n) : null,
        gtowPct: pct(g),
        oursPct: pct(o),
        diffVsGtowPts: n ? r(100 * (k / n - g), 1) : null,
        pVsGtow: n ? r(binomTwoSided(k, n, g), 3) : null,
        pVsOurs: n ? r(binomTwoSided(k, n, o), 3) : null,
        byStake: Object.fromEntries(stakeLabels.map((s) => [s, sub(s)])),
      });
    }
  }
  // overall: first-in jams and responses to a jam, observed against expected
  const expectedOf = (ds, fam) => {
    let e = 0;
    let v = 0;
    for (const d of ds) {
      const p = share(tableFor(d.players, fam), d.node);
      e += p;
      v += p * (1 - p);
    }
    return { expected: r(e, 2), sd: r(Math.sqrt(v), 2) };
  };
  const groupSummary = (ds) => {
    const k = ds.filter((d) => d.act === "J").length;
    const g = expectedOf(ds, "gtow");
    const o = expectedOf(ds, "ours");
    return {
      n: ds.length,
      k,
      observedPct: ds.length ? pct(k / ds.length) : null,
      gtowExpected: g.expected,
      gtowPct: ds.length ? pct(g.expected / ds.length) : null,
      zVsGtow: g.sd ? r((k - g.expected) / g.sd, 2) : null,
      oursExpected: o.expected,
      oursPct: ds.length ? pct(o.expected / ds.length) : null,
      zVsOurs: o.sd ? r((k - o.expected) / o.sd, 2) : null,
    };
  };
  const firstIn = (d) => !d.node.includes("J");
  const popOverall = {
    firstIn: groupSummary(inTree.filter(firstIn)),
    vsJam: groupSummary(inTree.filter((d) => !firstIn(d))),
    all: groupSummary(inTree),
    offTreeLeftOut: oppDecisions.length - inTree.length,
  };
  // per opponent
  const players = [];
  for (const [nm, al] of alias) {
    const hs = hands.filter((h) => h.dealtNames.includes(nm));
    const ds = inTree.filter((d) => d.player === al);
    const fi = ds.filter(firstIn);
    const vj = ds.filter((d) => !firstIn(d));
    const fiG = expectedOf(fi, "gtow");
    const vjG = expectedOf(vj, "gtow");
    players.push({
      player: al,
      tables: [...new Set(hs.map((h) => h.table))],
      hands: hs.length,
      firstIn: { n: fi.length, jams: fi.filter((d) => d.act === "J").length, pct: fi.length ? pct(fi.filter((d) => d.act === "J").length / fi.length) : null, gtowPct: fi.length ? pct(fiG.expected / fi.length) : null },
      vsJam: { n: vj.length, calls: vj.filter((d) => d.act === "J").length, pct: vj.length ? pct(vj.filter((d) => d.act === "J").length / vj.length) : null, gtowPct: vj.length ? pct(vjG.expected / vj.length) : null },
    });
  }
  // shown hands the GTOW table (almost) never plays that way
  const shownOff = oppDecisions
    .filter((d) => d.class && d.act === "J" && d.gtowFreq !== null && d.gtowFreq < 0.1)
    .map((d) => ({ hand: d.hand, player: d.player, spot: `${d.players === 4 ? "4-handed" : "3-handed"} ${spotLabel(d.players, d.node)}`, class: d.class, gtowFreq: r(d.gtowFreq, 3), oursFreq: d.oursFreq === null ? null : r(d.oursFreq, 3), stacks: d.stacks }));

  // ---- fees: stacks that carry over from one hand to the next
  const feeObs = [];
  for (const [table, hs] of byTable) {
    for (let i = 1; i < hs.length; i++) {
      const a = hs[i - 1];
      const b = hs[i];
      const regular = nextButton(a.buttonSeat, b.dealtSeats) === b.buttonSeat;
      const buyIn = STACK_BB * a.stake.bb;
      for (const nm of a.dealtNames) {
        const pb = b.players[nm];
        if (!pb) continue;
        const end = a.players[nm].end;
        if (pb.stack === buyIn) continue; // topped up or trimmed to the buy-in: fee not visible
        const fee = end - pb.stack;
        feeObs.push({
          table,
          stake: a.stakeInfo.label,
          player: who(nm),
          fromHand: a.id,
          toHand: b.id,
          regular,
          startUsd: a.players[nm].stack / 100,
          netUsd: a.players[nm].net / 100,
          endUsd: end / 100,
          nextStartUsd: pb.stack / 100,
          feeUsd: r(fee / 100, 2),
          feeBb: r(fee / a.stake.bb, 3),
          explained: regular && fee >= 0 && fee <= a.stake.bb,
        });
      }
    }
  }
  const seenFee = new Map(); // hand id -> [{ player, feeBb }] (fee of that hand, seen at the next hand's start)
  for (const ob of feeObs) if (ob.explained) {
    if (!seenFee.has(ob.fromHand)) seenFee.set(ob.fromHand, []);
    seenFee.get(ob.fromHand).push({ player: ob.player, feeUsd: ob.feeUsd, feeBb: ob.feeBb });
  }
  const handRows = hands.map((h) => {
    const p = h.players[args.hero];
    const d = h.decisions.find((x) => x.name === args.hero);
    return {
      hand: h.id,
      time: h.time,
      table: h.table,
      stake: h.stakeInfo.label,
      players: h.nDealt,
      buttonSeat: h.buttonSeat,
      action: h.decisions.map((x) => `${x.position}:${x.act}`).join(" "),
      showdown: h.showdown,
      potBb: r(h.totalPot / h.stake.bb, 2),
      hero: p
        ? { position: p.position ?? null, cards: p.cards ? p.cards.join(" ") : null, class: p.cards ? handClass(p.cards) : null, node: d ? d.node : null, act: d ? d.act : null, netBb: r(p.net / h.stake.bb, 2) }
        : null,
      // GG's fixed fee: every player dealt in pays it; it is not written in the hand
      feePerPlayerBb: h.stakeInfo.feeBb,
      feesTableBb: r(h.nDealt * h.stakeInfo.feeBb, 3),
      feesSeen: seenFee.get(h.id) ?? [],
      rewardLines: h.rewardLines.length,
    };
  });

  const feeByStake = {};
  for (const s of stakeLabels) {
    const ok = feeObs.filter((o) => o.stake === s && o.explained);
    const info = hands.find((h) => h.stakeInfo.label === s).stakeInfo;
    feeByStake[s] = {
      nominalBb: info.feeBb,
      nominalUsd: info.feeUsd,
      parts: info.fees,
      observations: ok.length,
      observedUsd: [...new Set(ok.map((o) => o.feeUsd))],
      observedBb: [...new Set(ok.map((o) => o.feeBb))],
    };
  }

  const out = {
    format: "rail-aof-hh/1",
    createdAt: new Date().toISOString(),
    notes:
      "GG All-in or Fold hands of the owner. Opponents are Player 1..n (first appearance). EVs in bb from the start of the hand, as in docs/AOF-DATA.md; " +
      "decisions off the 8 bb tree (a live player's effective stack more than 0.5 bb from 8) are listed but left out of totals and frequencies. " +
      "Table frequencies per spot are the share of all 1326 combos the table jams or calls (no card removal). Fees are GG's fixed per-hand fees from --stakes.",
    inputs: {
      files: fileInfo.map((f) => f.file),
      tables: Object.fromEntries(Object.entries(T).map(([k, t]) => [k, { file: t.file, id: t.id, label: t.label }])),
      stakes: basename(args.stakes),
      allInEvSamples: args.samples,
      seed: args.seed,
    },
    format,
    tables: { perTable: tables, all: { hands: hands.length, threeHanded: tot3, fourHanded: tot4, share3: r(tot3 / hands.length, 3) }, buttonGaps: gaps },
    hands: handRows,
    hero: { decisions: heroDecisions, handsWithoutDecision: hands.filter((h) => !h.decisions.some((x) => x.name === args.hero)).map((h) => h.id), summary: heroSummary, result: heroResult },
    population: { sampleNote: `${inTree.length} opponent decisions in ${hands.length} hands: far too few for firm conclusions.`, overall: popOverall, spots, players, shownOffRange: shownOff },
    fees: { byStake: feeByStake, observations: feeObs },
  };
  const json = JSON.stringify(out, null, 1) + "\n";
  for (const nm of alias.keys()) if (json.includes(nm)) throw new Error("an opponent's screen name would be written");
  if (args.out) writeFileSync(expandHome(args.out), json);
  const md = renderMarkdown(out);
  for (const nm of alias.keys()) if (md.includes(nm)) throw new Error("an opponent's screen name would be written");
  if (args.md) writeFileSync(expandHome(args.md), md);
  else process.stdout.write(md);
}

function money(c) {
  return c % 100 === 0 ? `$${c / 100}` : `$${(c / 100).toFixed(2)}`;
}

function nextButton(prevButton, seats) {
  const sorted = [...seats].sort((a, b) => a - b);
  return sorted.find((s) => s > prevButton) ?? sorted[0];
}

function groupBy(xs, key) {
  const m = new Map();
  for (const x of xs) {
    const k = key(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
}

function anonymiseLine(line, alias) {
  let s = line;
  for (const [nm, al] of alias) s = s.split(nm).join(al);
  return s;
}

// ---- markdown --------------------------------------------------------------------

function renderMarkdown(o) {
  const L = [];
  const f = (x, d = 2) => (x === null || x === undefined ? "–" : Number(x).toFixed(d));
  const sg = (x, d = 2) => (x === null || x === undefined ? "–" : (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(x).toFixed(d));
  L.push(`# AoF hands: ${o.tables.all.hands} hands`);
  L.push("");
  L.push("## Hero's decisions");
  L.push("");
  const hs = o.hero.summary;
  L.push("| reference | hands | decisions | mismatches | EV given up (bb) | of it, mismatches | bb/100 | off-tree |");
  L.push("|---|---|---|---|---|---|---|---|");
  L.push(`| GTOW chip, all hands | ${hs.gtow.all.hands} | ${hs.gtow.all.decisions} | ${hs.gtow.all.mismatches} | ${f(hs.gtow.all.evLossBb)} | ${f(hs.gtow.all.evLossMismatchesBb)} | ${f(hs.gtow.all.evLossBbPer100)} | ${hs.gtow.all.offTree} |`);
  for (const [s, t] of Object.entries(hs.gtow.byStake)) L.push(`| GTOW chip, ${s} | ${t.hands} | ${t.decisions} | ${t.mismatches} | ${f(t.evLossBb)} | ${f(t.evLossMismatchesBb)} | ${f(t.evLossBbPer100)} | ${t.offTree} |`);
  L.push(`| ours (${hs.ours.table}) | ${hs.ours.all.hands} | ${hs.ours.all.decisions} | ${hs.ours.all.mismatches} | ${f(hs.ours.all.evLossBb)} | ${f(hs.ours.all.evLossMismatchesBb)} | ${f(hs.ours.all.evLossBbPer100)} | ${hs.ours.all.offTree} |`);
  L.push("");
  L.push("Every decision (J = all in or call, F = fold; freq = the table's all-in/call frequency; Δ = EV(J) − EV(F) in bb; lost = EV given up):");
  L.push("");
  L.push("| hand | stake | n | spot | cards | class | act | GTOW freq | GTOW Δ | GTOW lost | ours freq | ours Δ | ours lost | stacks |");
  L.push("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  for (const d of o.hero.decisions) {
    const g = d.gtow || {};
    const u = d.ours || {};
    const mark = (x) => (x && x.mismatch ? " **≠**" : "");
    L.push(
      `| ${d.hand} | ${d.stake} | ${d.players} | ${d.label} | ${d.cards} | ${d.class} | ${d.action} | ${f(g.freq)}${mark(d.gtow)} | ${sg(g.diff)} | ${f(g.evLoss)} | ${d.ours ? f(u.freq) + mark(d.ours) : "–"} | ${d.ours ? sg(u.diff) : "–"} | ${d.ours ? f(u.evLoss) : "–"} | ${d.stacks} |`,
    );
  }
  L.push("");
  L.push("## Opponents, pooled");
  L.push("");
  L.push(o.population.sampleNote);
  L.push("");
  const po = o.population.overall;
  L.push("| group | n | all in / call | observed % | GTOW % | z vs GTOW | ours % | z vs ours |");
  L.push("|---|---|---|---|---|---|---|---|");
  for (const [k, g] of [["first in", po.firstIn], ["facing a jam", po.vsJam], ["all", po.all]])
    L.push(`| ${k} | ${g.n} | ${g.k} | ${f(g.observedPct, 1)} | ${f(g.gtowPct, 1)} | ${sg(g.zVsGtow)} | ${f(g.oursPct, 1)} | ${sg(g.zVsOurs)} |`);
  L.push("");
  L.push("| spot | n | all in / call | observed % | GTOW % | ours % | p vs GTOW |");
  L.push("|---|---|---|---|---|---|---|");
  for (const s of o.population.spots) if (s.n) L.push(`| ${s.label} | ${s.n} | ${s.k} | ${f(s.observedPct, 0)} | ${f(s.gtowPct, 1)} | ${f(s.oursPct, 1)} | ${f(s.pVsGtow, 2)} |`);
  L.push("");
  L.push("| player | tables | hands | first-in jams | first in % | GTOW % (same spots) | calls vs jam | call % | GTOW % |");
  L.push("|---|---|---|---|---|---|---|---|---|");
  for (const p of o.population.players)
    L.push(`| ${p.player} | ${p.tables.join(", ")} | ${p.hands} | ${p.firstIn.jams}/${p.firstIn.n} | ${f(p.firstIn.pct, 0)} | ${f(p.firstIn.gtowPct, 0)} | ${p.vsJam.calls}/${p.vsJam.n} | ${f(p.vsJam.pct, 0)} | ${f(p.vsJam.gtowPct, 0)} |`);
  L.push("");
  if (o.population.shownOffRange.length) {
    L.push("Shown hands that GTOW plays this way less than 10% of the time:");
    L.push("");
    for (const x of o.population.shownOffRange) L.push(`- ${x.hand} ${x.player}: ${x.spot}, ${x.class} (GTOW ${f(x.gtowFreq)}, ours ${f(x.oursFreq)}${x.stacks === "off" ? ", stacks off-tree" : ""})`);
    L.push("");
  }
  L.push("## Table size");
  L.push("");
  L.push("| table | stake | hands | 3-handed | 4-handed | 3-handed share | seconds a hand | button gaps |");
  L.push("|---|---|---|---|---|---|---|---|");
  for (const t of o.tables.perTable) L.push(`| ${t.table} | ${t.stake} | ${t.hands} | ${t.threeHanded} | ${t.fourHanded} | ${f(100 * t.share3, 0)}% | ${f(t.secondsPerHand, 1)} | ${o.tables.buttonGaps.filter((g) => g.table === t.table).length} |`);
  L.push(`| all | | ${o.tables.all.hands} | ${o.tables.all.threeHanded} | ${o.tables.all.fourHanded} | ${f(100 * o.tables.all.share3, 0)}% | | |`);
  L.push("");
  L.push("## Hero's result");
  L.push("");
  L.push("| stake | hands | net won | all-in EV | fees | net after fees | all-in EV after fees | jams | calls | showdowns (W/L/split) |");
  L.push("|---|---|---|---|---|---|---|---|---|---|");
  for (const [s, x] of Object.entries(o.hero.result)) {
    if (s === "total") continue;
    L.push(
      `| ${s} | ${x.hands} | ${sg(x.net.bb)} bb (${sg(x.net.usd)} $) | ${sg(x.allInEv.bb)} bb (${sg(x.allInEv.usd)} $) | ${f(x.fees.bb)} bb (${f(x.fees.usd)} $) | ${sg(x.netAfterFees.bb)} bb (${sg(x.netAfterFees.usd)} $) | ${sg(x.allInEvAfterFees.bb)} bb (${sg(x.allInEvAfterFees.usd)} $) | ${x.jams} | ${x.calls} | ${x.showdowns} (${x.showdownsWon}/${x.showdownsLost}/${x.showdownsSplit}) |`,
    );
  }
  const t = o.hero.result.total;
  L.push(`| all | ${t.hands} | ${sg(t.net.usd)} $ | ${sg(t.allInEv.usd)} $ | ${f(t.fees.usd)} $ | ${sg(t.netAfterFees.usd)} $ | ${sg(t.allInEvAfterFees.usd)} $ | | | ${t.showdowns} |`);
  L.push("");
  L.push("## Fees");
  L.push("");
  for (const [s, x] of Object.entries(o.fees.byStake))
    L.push(`- ${s}: nominal ${f(x.nominalBb, 2)} bb ($${f(x.nominalUsd, 3)}); ${x.observations} stack carry-overs show ${x.observedUsd.map((v) => "$" + f(v, 2)).join(", ") || "none"} (${x.observedBb.map((v) => f(v, 3) + " bb").join(", ") || "–"})`);
  L.push("");
  for (const ob of o.fees.observations)
    L.push(
      `  - ${ob.table} ${ob.player}: ${ob.fromHand} starts $${f(ob.startUsd)}, ${sg(ob.netUsd)} in the hand → $${f(ob.endUsd)}; ${ob.toHand} starts $${f(ob.nextStartUsd)}` +
        (ob.explained ? `: fee $${f(ob.feeUsd)} = ${f(ob.feeBb, 3)} bb` : ` (${ob.regular ? "a rebuy" : "hands missing in between"}, not a fee)`),
    );
  L.push("");
  return L.join("\n");
}

export { binomTwoSided, cardIndex, nodeShare, score7 };

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
