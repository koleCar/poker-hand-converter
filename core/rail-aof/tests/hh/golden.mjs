#!/usr/bin/env node
// The facts `parse.mjs` derives from GG All-in or Fold hand histories, as the
// JSON `rail_aof::hh` is held to (core/rail-aof/tests/hh_parity.rs). No
// dependencies; hand files are only read.
//
//   node core/rail-aof/tests/hh/golden.mjs                      > fixtures.json
//   node core/rail-aof/tests/hh/golden.mjs --hands <dir|file>[,...]
//
// Without `--hands` it reads the repo's AoF fixtures (36-38) and prints the
// committed golden, `fixtures.json` beside this script; regenerate it with
// `node core/rail-aof/tests/hh/golden.mjs > core/rail-aof/tests/hh/fixtures.json`.
// With `--hands` (folders searched recursively for .txt) it prints the same
// for any hands: the parity test's local run over real downloads
// (`AOF_HH_DIR`), whose output is never written to the repo.
//
// Hands are deduplicated by id and sorted by id. `onTree` follows
// `analyse.mjs` (every live effective stack within 8 bb ± 0.5) and adds what
// a table needs: three or four players dealt in, a regular hand, an actor
// with a position.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { handClass, parseHandHistoryText } from "../../../../tests/scripts/aof/hh/parse.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../../..");
const FIXTURES = join(ROOT, "fixtures/samples/ggpoker");
const STACK_BB = 8;
const STACK_TOL_BB = 0.5;
const HERO = "Hero";

function args() {
  const a = process.argv.slice(2);
  const out = {};
  for (let i = 0; i < a.length; i += 2) {
    if (!a[i].startsWith("--") || a[i + 1] === undefined) throw new Error(`bad argument ${a[i]}`);
    out[a[i].slice(2)] = a[i + 1];
  }
  return out;
}

function handFiles(spec) {
  const files = [];
  const walk = (dir) => {
    for (const f of readdirSync(dir).sort()) {
      const path = join(dir, f);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.txt$/i.test(f)) files.push(path);
    }
  };
  for (const part of spec.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (statSync(part).isDirectory()) walk(part);
    else files.push(part);
  }
  return files;
}

function fixtureFiles() {
  return readdirSync(FIXTURES)
    .filter((f) => /^3[678]-.*aof.*\.txt$/.test(f))
    .sort()
    .map((f) => join(FIXTURES, f));
}

function facts(h) {
  const hero = h.players[HERO] ?? null;
  const cls = (p) => (p && p.cards ? handClass(p.cards) : null);
  return {
    id: h.id,
    time: h.time,
    stake: h.stake,
    table: h.table,
    buttonSeat: h.buttonSeat,
    seats: h.dealtSeats.map((seat) => {
      const name = h.seats.find((s) => s.seat === seat).name;
      const p = h.players[name];
      return { seat, name, position: p.position ?? null, stack: p.stack, class: cls(p) };
    }),
    hero: hero ? HERO : null,
    heroPut: hero ? hero.put : null,
    heroNet: hero ? hero.net : null,
    showdown: h.showdown,
    jackpot: h.jackpotHands,
    irregular: h.irregular,
    blindsOk: h.blindsOk,
    decisions: h.decisions.map((d) => {
      const own = d.liveStacks.find((s) => s.name === d.name);
      const onTree =
        (h.nDealt === 3 || h.nDealt === 4) &&
        !h.irregular &&
        d.position !== null &&
        d.liveStacks.length > 0 &&
        !d.liveStacks.some((s) => Math.abs(s.eff / h.stake.bb - STACK_BB) > STACK_TOL_BB);
      return {
        name: d.name,
        position: d.position,
        node: d.node,
        act: d.act,
        class: cls(h.players[d.name]),
        eff: own ? own.eff : null,
        onTree,
      };
    }),
  };
}

const opts = args();
const files = opts.hands ? handFiles(opts.hands) : fixtureFiles();
const byId = new Map();
for (const f of files) {
  for (const h of parseHandHistoryText(readFileSync(f, "utf8")).hands) if (!byId.has(h.id)) byId.set(h.id, h);
}
const hands = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(facts);
process.stdout.write(`${JSON.stringify({ format: "rail-aof-hh-golden/1", hands }, null, 1)}\n`);
