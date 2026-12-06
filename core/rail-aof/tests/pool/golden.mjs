#!/usr/bin/env node
// What the scripts compute that `rail_aof::pool` is held to
// (core/rail-aof/tests/pool_parity.rs). No dependencies; hand files are only
// read.
//
//   node core/rail-aof/tests/pool/golden.mjs > core/rail-aof/tests/pool/fixtures.json
//   node core/rail-aof/tests/pool/golden.mjs --hands <dir|file>[,...] \
//     --tables <dir> --ours4 <file> --ours3 <file>
//
// - `weaken` (tests/scripts/aof/scenarios.mjs) of the tables at a few
//   factors, per node: the sum of the frequencies, a class-weighted sum (the
//   class's place in the document's order, from 1) and the class at the
//   edge, if any.
// - "Opponents, pooled" of tests/scripts/aof/hh/analyse.mjs, run on the
//   hands against the tables (as both its "ours" and its "gtow" tables):
//   per spot n, k, the shares and the binomial p; the first-in and
//   facing-a-jam groups with their z; the decisions off the tree; the shown
//   hands our table plays under 5% (on the tree only), with their hand ids.
//
// Without `--hands` it reads the repo's AoF fixtures (36-38) against the
// committed solver tables in core/rail-aof/out and prints the committed
// golden. With `--hands` it prints the same for any hands: the parity
// test's local run over real downloads, whose output is never written to
// the repo. Only counts, shares, classes and hand ids come out, never a
// player.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { weaken } from "../../../../tests/scripts/aof/scenarios.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const FIXTURES = join(ROOT, "fixtures/samples/ggpoker");
const ANALYSE = join(ROOT, "tests/scripts/aof/hh/analyse.mjs");
const NEVER_PLAYED = 0.05;
const FACTORS = [
  [1, 1],
  [1.5, 1.5],
  [1, 2],
  [2, 1],
  [0.6, 0.6],
  [1.25, 0.8],
  [0.3, 4],
];

function args() {
  const a = process.argv.slice(2);
  const out = {
    tables: join(ROOT, "core/rail-aof/out"),
    ours4: "aof-4max-8bb-gg-high-lb.json",
    ours3: "aof-3max-8bb-gg-high-lb.json",
  };
  for (let i = 0; i < a.length; i += 2) {
    if (!a[i].startsWith("--") || a[i + 1] === undefined) throw new Error(`bad argument ${a[i]}`);
    out[a[i].slice(2)] = a[i + 1];
  }
  return out;
}

function fixtureFiles() {
  return readdirSync(FIXTURES)
    .filter((f) => /^3[678]-.*aof.*\.txt$/.test(f))
    .sort()
    .map((f) => join(FIXTURES, f));
}

const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;

function weakenRows(table) {
  const rows = [];
  for (const [fJam, fCall] of FACTORS) {
    const w = weaken(table, fJam, fCall);
    rows.push({
      fJam,
      fCall,
      nodes: w.nodes.map((node) => {
        const names = Object.keys(node.hands);
        let sum = 0;
        let weighted = 0;
        let edge = null;
        names.forEach((c, i) => {
          const f = node.hands[c].freq;
          sum += f;
          weighted += (i + 1) * f;
          if (f > 0 && f < 1) edge = { class: c, freq: f };
        });
        return { id: node.id, sum: round(sum, 6), weighted: round(weighted, 4), edge };
      }),
    });
  }
  return rows;
}

function spotLabel(players, id) {
  const pos = players === 4 ? ["CO", "BTN", "SB", "BB"] : ["BTN", "SB", "BB"];
  const actor = pos[id.length];
  const js = [...id].map((ch, i) => (ch === "J" ? pos[i] : null)).filter(Boolean);
  if (!js.length) return `${actor} first in`;
  return `${actor} vs ${js[0]} jam${js.slice(1).map((p) => ` + ${p} call`).join("")}`;
}

function pool(opts, files, tables) {
  const dir = mkdtempSync(join(tmpdir(), "aof-pool-golden-"));
  try {
    const out = join(dir, "out.json");
    execFileSync(
      process.execPath,
      [
        ANALYSE,
        ...["--hands", files, "--tables", opts.tables, "--ours4", opts.ours4, "--ours3", opts.ours3],
        ...["--gtow4", opts.ours4, "--gtow3", opts.ours3, "--samples", "10", "--out", out, "--md", join(dir, "out.md")],
      ],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
    const p = JSON.parse(readFileSync(out, "utf8")).population;
    const labelToSpot = new Map();
    for (const [players, t] of Object.entries(tables)) {
      for (const n of t.nodes) labelToSpot.set(`${players === "4" ? "4-handed" : "3-handed"} ${spotLabel(Number(players), n.id)}`, `${players}:${n.id}`);
    }
    const group = (g) => ({ n: g.n, k: g.k, observedPct: g.observedPct, oursPct: g.oursPct, zVsOurs: g.zVsOurs });
    const shown = {};
    for (const x of p.shownOffRange) {
      if (x.stacks === "off" || x.oursFreq === null || x.oursFreq >= NEVER_PLAYED) continue;
      const key = `${labelToSpot.get(x.spot)}|${x.class}`;
      (shown[key] ??= []).push(x.hand);
    }
    return {
      spots: p.spots.map((s) => ({ spot: s.spot, n: s.n, k: s.k, observedPct: s.observedPct, oursPct: s.oursPct, pVsOurs: s.pVsOurs })),
      firstIn: group(p.overall.firstIn),
      vsJam: group(p.overall.vsJam),
      offTreeLeftOut: p.overall.offTreeLeftOut,
      shown: Object.entries(shown)
        .map(([key, hands]) => {
          const [spot, cls] = key.split("|");
          return { spot, class: cls, hands: hands.sort() };
        })
        .sort((a, b) => (a.spot + a.class < b.spot + b.class ? -1 : 1)),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const opts = args();
const tables = {
  4: JSON.parse(readFileSync(resolve(opts.tables, opts.ours4), "utf8")),
  3: JSON.parse(readFileSync(resolve(opts.tables, opts.ours3), "utf8")),
};
const files = opts.hands ?? fixtureFiles().join(",");
const doc = {
  format: "rail-aof-pool-golden/1",
  tables: { 4: tables[4].id, 3: tables[3].id },
  weaken: { 4: weakenRows(tables[4]), 3: weakenRows(tables[3]) },
  pool: pool(opts, files, tables),
};
process.stdout.write(`${JSON.stringify(doc, null, 1)}\n`);
