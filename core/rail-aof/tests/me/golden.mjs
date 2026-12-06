#!/usr/bin/env node
// What `tests/scripts/aof/hh/analyse.mjs` says of the hero's play, as the
// JSON `rail_aof::me` is held to (core/rail-aof/tests/me_parity.rs). No
// dependencies; hand files are only read.
//
//   node core/rail-aof/tests/me/golden.mjs > core/rail-aof/tests/me/fixtures.json
//   node core/rail-aof/tests/me/golden.mjs --hands <dir|file>[,...] \
//     --tables <dir> --ours4 <file> --ours3 <file> [--samples 1000000]
//
// analyse.mjs runs with the tables as both its "ours" and its "gtow" tables,
// so every three- and four-handed hand is judged against them whatever its
// stake (its "gtow" judgement). Out of its JSON come:
// - the hero's decisions: hand, size, node, class, action, whether the
//   stacks are off the tree, and the table's freq, EV(J), EV(F), the
//   action's frequency, `mismatch` and the EV given up;
// - their totals (`heroTotals`): hands, decisions, mismatches, EV given up
//   in bb and bb/100, decisions off the tree;
// - the hero's result per stake: hands, net, all-in EV and fees in bb,
//   jams, calls, all-in actions, showdowns, Jackpot hits, and each
//   showdown's net and all-in EV (Monte Carlo, `--samples` boards a hand,
//   seed 1).
//
// Without `--hands` it reads the repo's AoF fixtures (36-38) against the
// committed solver tables in core/rail-aof/out and prints the committed
// golden. With `--hands` it prints the same for any hands: the parity
// test's local run over real downloads, whose output is never written to
// the repo. Hand ids, classes and amounts in bb come out, never a player.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const FIXTURES = join(ROOT, "fixtures/samples/ggpoker");
const ANALYSE = join(ROOT, "tests/scripts/aof/hh/analyse.mjs");

function args() {
  const a = process.argv.slice(2);
  const out = {
    tables: join(ROOT, "core/rail-aof/out"),
    ours4: "aof-4max-8bb-gg-high-lb.json",
    ours3: "aof-3max-8bb-gg-high-lb.json",
    samples: "1000000",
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

function analyse(opts, files) {
  const dir = mkdtempSync(join(tmpdir(), "aof-me-golden-"));
  try {
    const out = join(dir, "out.json");
    execFileSync(
      process.execPath,
      [
        ANALYSE,
        ...["--hands", files, "--tables", opts.tables, "--ours4", opts.ours4, "--ours3", opts.ours3],
        ...["--gtow4", opts.ours4, "--gtow3", opts.ours3, "--samples", opts.samples, "--seed", "1"],
        ...["--out", out, "--md", join(dir, "out.md")],
      ],
      { stdio: ["ignore", "ignore", "inherit"] },
    );
    return JSON.parse(readFileSync(out, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const opts = args();
const files = opts.hands ?? fixtureFiles().join(",");
const o = analyse(opts, files);
const decisions = o.hero.decisions
  .filter((d) => d.gtow)
  .map((d) => ({
    hand: d.hand,
    players: d.players,
    node: d.node,
    class: d.class,
    action: d.action,
    off: d.stacks === "off",
    freq: d.gtow.freq,
    evJ: d.gtow.evJ,
    evF: d.gtow.evF,
    actionFreq: d.gtow.actionFreq,
    mismatch: d.gtow.mismatch,
    evLoss: d.gtow.evLoss,
  }));
const t = o.hero.summary.gtow.all;
const result = {};
for (const [stake, x] of Object.entries(o.hero.result)) {
  if (stake === "total") continue;
  result[stake] = {
    hands: x.hands,
    bbUsd: x.bbUsd,
    netBb: x.net.bb,
    allInEvBb: x.allInEv.bb,
    feesBb: x.fees.bb,
    jams: x.jams,
    calls: x.calls,
    allInActions: x.allInActions,
    showdowns: x.showdowns,
    jackpotHits: x.jackpotHits,
    showdownRows: x.showdownRows.map((s) => ({ hand: s.hand, net: s.net, allInEv: s.allInEv })),
  };
}
const doc = {
  format: "rail-aof-me-golden/1",
  tables: { 4: o.inputs.tables.ours4.id, 3: o.inputs.tables.ours3.id },
  samples: Number(opts.samples),
  decisions,
  totals: {
    hands: t.hands,
    decisions: t.decisions,
    mismatches: t.mismatches,
    evLossBb: t.evLossBb,
    evLossBbPer100: t.evLossBbPer100,
    offTree: t.offTree,
  },
  result,
};
process.stdout.write(`${JSON.stringify(doc, null, 1)}\n`);
