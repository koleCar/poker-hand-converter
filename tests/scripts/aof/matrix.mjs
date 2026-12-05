#!/usr/bin/env node
// Range sets against fields (docs/research/AOF-RANGES.md): the hero's net
// result per hand at a GG All-in or Fold table, 4-max and 3-handed, when the
// hero plays one candidate range set (a row) and every other seat plays one
// field (a column); the mix of the two table sizes; and the most any
// strategy wins against each field (the ceiling).
//
//   node tests/scripts/aof/matrix.mjs --aof <aof binary> --out-dir out/ \
//     --game4 game-4max.json --game3 game-3max.json \
//     --set gtow=gtow-4max-8bb-chip.json,gtow-3max-8bb-chip.json \
//     --set rail=rail-4max-8bb-nl50-turtle.json,rail-3max-8bb-nl50-turtle.json \
//     --weak loose:1.5:1.5,station:1:2,nit:0.6:0.6 [--weak-base gtow] \
//     [--split pool=gtow:rail] --br gtow,loose,station,nit \
//     [--row id=files] [--field id=files] [--label id=text] [--field-label id=text] \
//     [--br-id 'br-{players}max-vs-{field}'] [--br-label 'Best response to {field} {size}'] \
//     [--br-row-label 'Best response to {field}'] [--br-notes text] \
//     [--deals 2e8] [--seed 7] [--br-seed 11] [--threads 5] [--mix3 0.12,0.54] \
//     [--rows id,id] [--fields id,id] [--diff a:b] [--top 10] [--min-gap 0.02] [--name matrix]
//
// Range sets are rail-aof/1 table sets (docs/AOF-DATA.md), one file per table
// size (`game.players` tells them apart; a set may have only one size, and
// then has no mix). `--set` makes a set both a row and a field; `--row` and
// `--field` make it one of them. A third-party chart converted to rail-aof/1
// is one more `--row` (or `--set`). `--label` names a row, `--field-label` a
// column (default: the id).
//
// `--weak name:fJam:fCall` adds a field made from `--weak-base`'s tables by
// `weaken` (scenarios.mjs): fJam times as many jams where nobody jammed yet
// and fCall times as many calls facing a jam, taking hands in the base's own
// EV order. `--split id=a:b` adds a field that plays set a where nobody has
// jammed yet (opens) and set b facing a jam (calls), node by node.
// `--br id,...` adds, for each of those fields, the row `vs-<id>`:
// every seat's best response to the field (`aof br`, seed `--br-seed`), put
// together into one table set per size in `<out-dir>/sets/<br-id>.json`.
// Each seat's nodes (with their EVs) and summary come from that seat's own
// run, so the summary is the hero's result against the field. Templates take
// {field} (the field's label), {fieldId}, {players} (4 or 3) and {size}
// ("4-max", "3-handed"); `--br-notes` also {deals}, {seed} and {fieldSet}
// (what the field's tables are).
//
// A cell, at one table size: for every seat, the profile in which that seat
// plays the row and the other seats the field (`compose`), evaluated by
// `aof eval` with seed `--seed`. That seat's `summary.evBb` is the same
// number as `aof compare`'s seatSwap.evBb, and every cell uses the same
// deals, so rows differ with little noise. The hero sits in each seat
// equally often: the cell is the mean over the seats. The ceiling of a field
// comes from one `aof eval` of the field itself: per seat, its EV plus the
// most a best response gains, plug-in (biased up) and cross-fit (biased
// down). A mix weighs 3-handed hands by `--mix3` (a list: the first is the
// headline, the others are shown too). Keep `--br-seed` apart from
// `--seed`: a best response measured on the deals that chose it looks better
// than it is.
//
// `--diff a:b` (comma-separated pairs) lists, per size, the spots and hands
// where row a's all-in frequency differs most from row b's, weighted by how
// often the hand comes up there (all-ins per 1000 hands the hero plays at
// that size; `--top` of them), leaving out the near-ties: hands whose
// EV(all in) - EV(fold) under row a is under `--min-gap` bb, where either
// choice is as good. Also the changes worth the most (frequency change x how
// often x |EV(all in) - EV(fold)|) and every row's jam % per spot.
//
// Every solver run is kept in `<out-dir>/runs/` under a hash of what it
// depends on (command, game, frequencies, seat, deals, seed): running the
// script again with one more row or field runs only the new cells. Writes
// `<name>.json` (format rail-aof-matrix/1) and `<name>.md` to `--out-dir`;
// progress goes to stderr and `runs/log.txt`.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { compose, weaken } from "./scenarios.mjs";

const FORMAT = "rail-aof-matrix/1";
const SIZES = [4, 3];
const POSITIONS = { 4: ["CO", "BTN", "SB", "BB"], 3: ["BTN", "SB", "BB"] };
const SIZE_NAME = { 4: "4-max", 3: "3-handed" };
const COMBOS = (name) => (name.length === 2 ? 6 : name.endsWith("s") ? 4 : 12);
const MULTI = ["set", "row", "field", "label", "field-label", "split"];

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => sum(xs) / xs.length;
const round = (x, digits = 6) => (x === null || x === undefined ? null : Math.round(x * 10 ** digits) / 10 ** digits);
const isoNow = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const fill = (template, vars) => template.replace(/\{(\w+)\}/g, (all, key) => (key in vars ? String(vars[key]) : all));
const listOf = (text) => (text ? text.split(",").map((s) => s.trim()).filter(Boolean) : []);
const dealsText = (n) => (n >= 1e9 ? `${n / 1e9} billion` : n >= 1e6 ? `${n / 1e6} million` : String(n));

// ---- arguments ---------------------------------------------------------------------

function parseArgs(argv) {
  const out = {
    deals: "2e8",
    seed: "7",
    "br-seed": "11",
    threads: "5",
    mix3: "0.12,0.54",
    top: "10",
    "min-gap": "0.02",
    name: "matrix",
    "weak-base": "gtow",
    "br-id": "br-{players}max-vs-{fieldId}",
    "br-label": "Best response to {field} {size}",
    "br-row-label": "Best response to {field}",
    "br-notes":
      "Each seat's best response (aof br, {deals} deals a seat, seed {seed}) to the other seats playing {fieldSet}, in this game. " +
      "Every node and the summary give that seat's own result while all the others play that way, so the summary is the hero's result per seat against {field}, not what a table where everyone plays this set would win.",
  };
  for (const key of MULTI) out[key] = [];
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith("--") || argv[i + 1] === undefined) throw new Error(`expected --option value at ${argv[i]}`);
    const key = argv[i].slice(2);
    if (MULTI.includes(key)) out[key].push(argv[i + 1]);
    else out[key] = argv[i + 1];
  }
  for (const key of ["aof", "out-dir"]) if (!out[key]) throw new Error(`--${key} is required`);
  if (!out.game4 && !out.game3) throw new Error("--game4 or --game3 is required");
  if (out.seed === out["br-seed"]) throw new Error("--br-seed must differ from --seed");
  return out;
}

/** `id=a,b` → [id, "a,b"]. */
function pair(text, what) {
  const i = text.indexOf("=");
  if (i <= 0) throw new Error(`${what}: expected id=value, got ${text}`);
  return [text.slice(0, i), text.slice(i + 1)];
}

// ---- table sets --------------------------------------------------------------------

/** The decision nodes of a table of `players` (as to-sql.mjs). */
function nodeIds(players) {
  const ids = [""];
  for (let length = 1; length < players; length += 1) {
    for (let bits = 0; bits < 2 ** length; bits += 1) {
      const id = Array.from({ length }, (_, i) => ((bits >> (length - 1 - i)) & 1 ? "J" : "F")).join("");
      if (length < players - 1 || id.includes("J")) ids.push(id);
    }
  }
  return ids;
}

/** One rail-aof/1 file: its size and document, checked for every node and class. */
function readSet(path) {
  const doc = JSON.parse(readFileSync(path, "utf8"));
  const players = doc.game?.players ?? { 14: 4, 6: 3 }[doc.nodes?.length];
  if (!POSITIONS[players]) throw new Error(`${path}: not a 4-max or 3-max table set`);
  const ids = nodeIds(players);
  const have = new Set((doc.nodes ?? []).map((n) => n.id));
  if (doc.nodes.length !== ids.length || ids.some((id) => !have.has(id))) throw new Error(`${path}: needs the ${ids.length} nodes of a ${players}-max table`);
  for (const n of doc.nodes) {
    if (Object.keys(n.hands).length !== 169) throw new Error(`${path}: node '${n.id}' does not have all 169 classes`);
  }
  return { players, doc, path: resolve(path) };
}

/** `a.json,b.json` → { docs: {4, 3}, files: {4, 3} }. */
function readSets(files, what) {
  const docs = {};
  const paths = {};
  for (const file of listOf(files)) {
    const { players, doc, path } = readSet(file);
    if (docs[players]) throw new Error(`${what}: two ${players}-max files`);
    docs[players] = doc;
    paths[players] = path;
  }
  if (!docs[4] && !docs[3]) throw new Error(`${what}: no table set`);
  return { docs, paths };
}

/** A spot in words: "BTN first in", "BB vs CO jam + SB call". */
function spotName(id, positions) {
  const actor = positions[id.length];
  const allIn = [...id].map((a, i) => (a === "J" ? positions[i] : null)).filter(Boolean);
  if (allIn.length === 0) return `${actor} first in`;
  const [jammer, ...callers] = allIn;
  return `${actor} vs ${jammer} jam${callers.length ? ` + ${callers.join(" + ")} call` : ""}`;
}

/** Combo-weighted % of hands that go all in at each node (before card removal). */
const jamPct = (node) => (100 * sum(Object.entries(node.hands).map(([c, h]) => COMBOS(c) * h.freq))) / 1326;

// ---- the solver ----------------------------------------------------------------------

class Runner {
  constructor(opts, games) {
    this.aof = opts.aof;
    this.deals = Number(opts.deals);
    this.threads = opts.threads;
    this.games = games; // players → { path, text }
    this.dir = join(opts["out-dir"], "runs");
    mkdirSync(this.dir, { recursive: true });
    this.stats = { used: 0, ran: 0, ranSeconds: 0, allSeconds: 0 };
    this.seen = new Set(); // runs counted in allSeconds (a kept run can serve several cells)
  }

  /** What a run depends on: command, game, the profile's frequencies, seat, deals, seed. */
  key(cmd, players, doc, seat, seed) {
    const h = createHash("sha256");
    h.update(JSON.stringify([cmd, this.games[players].text, this.deals, Number(seed), seat]));
    const nodes = [...doc.nodes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const node of nodes) {
      h.update(`|${node.id}:`);
      for (const c of Object.keys(node.hands).sort()) h.update(`${c}=${node.hands[c].freq},`);
    }
    return h.digest("hex").slice(0, 20);
  }

  /** `aof eval` or `aof br` of `doc`'s frequencies, or its kept result. */
  run(cmd, players, doc, { seat = null, seed, what }) {
    const key = this.key(cmd, players, doc, seat, seed);
    const recPath = join(this.dir, `${cmd}-${key}.json`);
    const first = !this.seen.has(recPath);
    this.seen.add(recPath);
    if (first) this.stats.used += 1;
    if (existsSync(recPath)) {
      const rec = JSON.parse(readFileSync(recPath, "utf8"));
      if (first) this.stats.allSeconds += rec.wallSeconds;
      return rec;
    }
    const profilePath = join(this.dir, `profile-${key}.json`);
    const profile = {
      format: "rail-aof/1",
      id: doc.id ?? "profile",
      label: doc.label ?? doc.id ?? "profile",
      nodes: doc.nodes.map((n) => ({ id: n.id, actor: n.actor, hands: Object.fromEntries(Object.entries(n.hands).map(([c, h]) => [c, { freq: h.freq }])) })),
    };
    writeFileSync(profilePath, JSON.stringify(profile));
    const table = `${cmd}-${key}.table.json`;
    const argv = [cmd, "--game", this.games[players].path, "--profile", profilePath, "--out", join(this.dir, table)];
    argv.push("--deals", String(this.deals), "--seed", String(seed), "--threads", String(this.threads));
    if (seat) argv.push("--seat", seat);
    const t0 = Date.now();
    const stdout = execFileSync(this.aof, argv, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
    const wallSeconds = round((Date.now() - t0) / 1000, 1);
    rmSync(profilePath);
    // Only a best response's table is needed later (its nodes and EVs).
    if (cmd !== "br") rmSync(join(this.dir, table));
    const rec = { cmd, players, seat, seed: Number(seed), deals: this.deals, what, wallSeconds, table: cmd === "br" ? table : null, report: JSON.parse(stdout) };
    writeFileSync(recPath, `${JSON.stringify(rec)}\n`);
    this.stats.ran += 1;
    this.stats.ranSeconds += wallSeconds;
    this.stats.allSeconds += wallSeconds;
    const line = `${isoNow()} ${cmd} ${SIZE_NAME[players]}${seat ? ` ${seat}` : ""} ${what} (seed ${seed}): ${wallSeconds} s`;
    process.stderr.write(`${line}\n`);
    appendFileSync(join(this.dir, "log.txt"), `${line}\n`);
    return rec;
  }
}

// ---- best-response sets ----------------------------------------------------------------

/** One table set from a best-response run per seat: each seat's nodes and summary from its own run. */
function assemble(runner, players, recs, meta) {
  const positions = POSITIONS[players];
  const tables = Object.fromEntries(positions.map((p) => [p, JSON.parse(readFileSync(join(runner.dir, recs[p].table), "utf8"))]));
  const first = tables[positions[0]];
  const nodes = first.nodes.map((node) => tables[node.actor].nodes.find((m) => m.id === node.id));
  const summary = {};
  for (const [key, value] of Object.entries(first.summary)) {
    if (key === "bonuses") {
      summary.bonuses = value.map((b) => ({
        id: b.id,
        seats: Object.fromEntries(positions.map((p) => [p, tables[p].summary.bonuses.find((x) => x.id === b.id).seats[p]])),
      }));
    } else if (typeof value === "number") {
      // Whole-table numbers (rakeBb, showdownPct): the mean over the hero's seats.
      summary[key] = round(mean(positions.map((p) => tables[p].summary[key])));
    } else if (value && typeof value === "object") {
      summary[key] = Object.fromEntries(positions.map((p) => [p, tables[p].summary[key][p]]));
    } else {
      summary[key] = value;
    }
  }
  return { format: "rail-aof/1", id: meta.id, label: meta.label, source: "eval", createdAt: isoNow(), notes: meta.notes, game: first.game, solve: null, summary, nodes };
}

// ---- the matrix --------------------------------------------------------------------------

function seatResult(report, seat) {
  const r = report.result;
  return {
    evBb: r.evBb[seat],
    chipEvBb: r.chipEvBb?.[seat] ?? null,
    bonusBb: round(sum((r.bonuses ?? []).map((b) => b.seats[seat].evBb))),
    allInPct: r.allInPct?.[seat] ?? null,
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const outDir = opts["out-dir"];
  mkdirSync(join(outDir, "sets"), { recursive: true });
  const seed = Number(opts.seed);
  const brSeed = Number(opts["br-seed"]);
  const mixes = listOf(opts.mix3).map(Number);
  if (mixes.length === 0 || mixes.some((w) => !(w >= 0 && w <= 1))) throw new Error("--mix3: shares of 3-handed hands, 0..1");
  const mixOf = (v4, v3) => Object.fromEntries(mixes.map((w) => [String(w), round((1 - w) * v4 + w * v3)]));
  const games = {};
  for (const players of SIZES) {
    const path = opts[`game${players}`];
    if (!path) continue;
    const text = readFileSync(path, "utf8");
    const game = JSON.parse(text).game ?? JSON.parse(text);
    if (game.players !== players) throw new Error(`--game${players}: ${path} is a ${game.players}-max game`);
    games[players] = { path: resolve(path), text, game };
  }
  const sizes = SIZES.filter((n) => games[n]);
  const runner = new Runner(opts, games);
  const rowLabel = Object.fromEntries(opts.label.map((t) => pair(t, "--label")));
  const fieldLabel = Object.fromEntries(opts["field-label"].map((t) => pair(t, "--field-label")));

  // Rows and fields.
  const sets = new Map();
  const rows = [];
  const fields = [];
  const addSet = (spec, asRow, asField, what) => {
    const [id, files] = pair(spec, what);
    if (sets.has(id)) throw new Error(`${what}: ${id} is given twice`);
    const set = { id, ...readSets(files, `${what} ${id}`) };
    sets.set(id, set);
    if (asRow) rows.push({ id, label: rowLabel[id] ?? id, kind: "set", docs: set.docs, files: set.paths });
    if (asField) {
      const describe = Object.fromEntries(Object.entries(set.docs).map(([n, d]) => [n, `${d.label} (${d.id})`]));
      fields.push({ id, label: fieldLabel[id] ?? id, kind: "set", docs: set.docs, files: set.paths, describe });
    }
  };
  for (const spec of opts.set) addSet(spec, true, true, "--set");
  for (const spec of opts.row) addSet(spec, true, false, "--row");
  for (const spec of opts.field) addSet(spec, false, true, "--field");
  for (const spec of listOf(opts.weak)) {
    const [name, fJam, fCall] = spec.split(":");
    const base = sets.get(opts["weak-base"]);
    if (!base) throw new Error(`--weak-base ${opts["weak-base"]} is not a --set, --row or --field`);
    if (!(Number(fJam) > 0 && Number(fCall) > 0)) throw new Error(`--weak ${spec}: expected name:fJam:fCall`);
    const docs = {};
    const describe = {};
    for (const [n, d] of Object.entries(base.docs)) {
      docs[n] = { ...weaken(d, Number(fJam), Number(fCall)), id: `${d.id}-${name}`, label: `${d.label}, ${fJam}x jams, ${fCall}x calls` };
      describe[n] = `${d.label} (${d.id}) made ${fJam} times as wide first in and ${fCall} times as wide facing a jam (weaken in tests/scripts/aof/scenarios.mjs)`;
    }
    fields.push({ id: name, label: fieldLabel[name] ?? name, kind: "weak", base: base.id, fJam: Number(fJam), fCall: Number(fCall), docs, describe });
  }
  for (const spec of opts.split) {
    const [id, value] = pair(spec, "--split");
    const [openId, callId] = value.split(":");
    const open = sets.get(openId);
    const call = sets.get(callId);
    if (!open || !call) throw new Error(`--split ${spec}: ${openId} and ${callId} must be sets`);
    const docs = {};
    const describe = {};
    for (const n of SIZES.filter((s) => open.docs[s] && call.docs[s])) {
      const calls = new Map(call.docs[n].nodes.map((x) => [x.id, x]));
      const o = open.docs[n];
      const c = call.docs[n];
      docs[n] = { ...o, id: `${id}-${n}max`, label: `${o.label} opening, ${c.label} facing a jam`, nodes: o.nodes.map((x) => (x.id.includes("J") ? calls.get(x.id) : x)) };
      describe[n] = `${o.label} (${o.id}) where nobody has jammed yet and ${c.label} (${c.id}) facing a jam`;
    }
    fields.push({ id, label: fieldLabel[id] ?? id, kind: "split", opens: openId, calls: callId, docs, describe });
  }
  const fieldById = new Map(fields.map((f) => [f.id, f]));
  const onlyRows = listOf(opts.rows);
  const onlyFields = listOf(opts.fields);
  const wantRow = (id) => onlyRows.length === 0 || onlyRows.includes(id);
  const wantField = (id) => onlyFields.length === 0 || onlyFields.includes(id);
  for (const id of listOf(opts.br)) {
    const field = fieldById.get(id);
    if (!field) throw new Error(`--br ${id} is not a field`);
    rows.push({ id: `vs-${id}`, label: rowLabel[`vs-${id}`] ?? fill(opts["br-row-label"], { field: field.label, fieldId: id }), kind: "br", field: id, docs: {}, files: {} });
  }
  const t0 = Date.now();

  // 1. The fields themselves: their EVs and the ceilings.
  const ceilings = {};
  for (const field of fields.filter((f) => wantField(f.id))) {
    ceilings[field.id] = {};
    for (const n of sizes.filter((s) => field.docs[s])) {
      const rec = runner.run("eval", n, field.docs[n], { seed, what: `field ${field.id}` });
      const r = rec.report.result;
      const seats = Object.fromEntries(
        POSITIONS[n].map((p) => [p, { evBb: r.evBb[p], plugInBb: r.gains.plugIn[p], crossFitBb: r.gains.crossFit[p] }]),
      );
      const v = Object.values(seats);
      ceilings[field.id][n] = {
        fieldBb: round(mean(v.map((s) => s.evBb))),
        plugInBb: round(mean(v.map((s) => s.evBb + s.plugInBb))),
        crossFitBb: round(mean(v.map((s) => s.evBb + s.crossFitBb))),
        seats,
      };
    }
  }

  // 2. Best-response sets.
  for (const row of rows.filter((r) => r.kind === "br" && wantRow(r.id))) {
    const field = fieldById.get(row.field);
    for (const n of sizes.filter((s) => field.docs[s])) {
      const recs = {};
      for (const p of POSITIONS[n]) recs[p] = runner.run("br", n, field.docs[n], { seat: p, seed: brSeed, what: `best response to ${field.id}` });
      const vars = { field: field.label, fieldId: field.id, players: n, size: SIZE_NAME[n], deals: dealsText(Number(opts.deals)), seed: brSeed, fieldSet: field.describe[n] };
      const doc = assemble(runner, n, recs, { id: fill(opts["br-id"], vars), label: fill(opts["br-label"], vars), notes: fill(opts["br-notes"], vars) });
      const path = join(outDir, "sets", `${doc.id}.json`);
      writeFileSync(path, `${JSON.stringify(doc)}\n`);
      row.docs[n] = doc;
      row.files[n] = resolve(path);
    }
  }

  // 3. The cells.
  const cells = {};
  for (const row of rows.filter((r) => wantRow(r.id))) {
    cells[row.id] = {};
    for (const field of fields.filter((f) => wantField(f.id))) {
      const cell = {};
      for (const n of sizes.filter((s) => row.docs[s] && field.docs[s])) {
        const seats = {};
        for (const p of POSITIONS[n]) {
          const profile = compose(field.docs[n], row.docs[n], [p]);
          seats[p] = seatResult(runner.run("eval", n, profile, { seed, what: `${row.id} in ${field.id}` }).report, p);
        }
        cell[n] = { heroBb: round(mean(Object.values(seats).map((s) => s.evBb))), seats };
      }
      if (cell[4] && cell[3]) cell.mixBb = mixOf(cell[4].heroBb, cell[3].heroBb);
      cells[row.id][field.id] = cell;
    }
  }
  for (const c of Object.values(ceilings)) {
    if (c[4] && c[3]) {
      c.mixPlugInBb = mixOf(c[4].plugInBb, c[3].plugInBb);
      c.mixCrossFitBb = mixOf(c[4].crossFitBb, c[3].crossFitBb);
    }
  }

  // 4. Where two rows differ.
  const diffs = [];
  for (const spec of listOf(opts.diff)) {
    const [a, b] = spec.split(":");
    const ra = rows.find((r) => r.id === a);
    const rb = rows.find((r) => r.id === b);
    if (!ra || !rb) throw new Error(`--diff ${spec}: both must be rows`);
    const diff = { a, b, sizes: {} };
    for (const n of sizes.filter((s) => ra.docs[s] && rb.docs[s])) {
      const positions = POSITIONS[n];
      const nodesB = new Map(rb.docs[n].nodes.map((x) => [x.id, x]));
      const items = [];
      const minGap = Number(opts["min-gap"]);
      let nearTies = 0;
      for (const node of ra.docs[n].nodes) {
        const other = nodesB.get(node.id);
        for (const [c, h] of Object.entries(node.hands)) {
          const d = h.freq - other.hands[c].freq;
          if (Math.abs(d) < 1e-6) continue;
          const gap = h.ev.J - h.ev.F;
          if (Math.abs(gap) < minGap) {
            nearTies += 1;
            continue;
          }
          // How often the hero holds this class here, per hand at this size
          // (the node's reach in its seat over the seats; no card removal).
          const often = (node.reach * COMBOS(c)) / 1326 / positions.length;
          items.push({
            id: node.id,
            spot: spotName(node.id, positions),
            hand: c,
            freqB: other.hands[c].freq,
            freqA: h.freq,
            jMinusF: round(gap, 4),
            allInsPer1000: round(1000 * often * d, 3),
            bb100: round(100 * often * Math.abs(d) * Math.abs(gap), 4),
          });
        }
      }
      items.sort((x, y) => Math.abs(y.allInsPer1000) - Math.abs(x.allInsPer1000));
      const spots = rows
        .filter((r) => r.docs[n])
        .reduce((acc, r) => {
          for (const node of r.docs[n].nodes) {
            acc[node.id] ??= { id: node.id, spot: spotName(node.id, positions), reach: ra.docs[n].nodes.find((x) => x.id === node.id).reach, jamPct: {} };
            acc[node.id].jamPct[r.id] = round(jamPct(node), 4);
          }
          return acc;
        }, {});
      const worth = round(sum(items.map((x) => x.bb100)), 4);
      const topWorth = [...items].sort((x, y) => y.bb100 - x.bb100).slice(0, Number(opts.top));
      diff.sizes[n] = { changed: items.length, nearTies, minGap, worthBb100: worth, top: items.slice(0, Number(opts.top)), topWorth, spots: ra.docs[n].nodes.map((x) => spots[x.id]) };
    }
    diffs.push(diff);
  }

  const doc = {
    format: FORMAT,
    createdAt: isoNow(),
    deals: Number(opts.deals),
    seed,
    brSeed,
    threads: Number(opts.threads),
    mix3: mixes,
    games: Object.fromEntries(sizes.map((n) => [n, games[n].path])),
    rows: rows.filter((r) => wantRow(r.id)).map(({ docs, ...r }) => ({ ...r, ids: Object.fromEntries(Object.entries(docs).map(([n, d]) => [n, d.id])) })),
    fields: fields.filter((f) => wantField(f.id)).map(({ docs, describe, ...f }) => ({ ...f, describe })),
    cells,
    ceilings,
    diffs,
    runs: { ...runner.stats, ranSeconds: round(runner.stats.ranSeconds, 1), allSeconds: round(runner.stats.allSeconds, 1), wallSeconds: round((Date.now() - t0) / 1000, 1) },
  };
  writeFileSync(join(outDir, `${opts.name}.json`), `${JSON.stringify(doc, null, 1)}\n`);
  const md = markdown(doc, rows, fields, sizes);
  writeFileSync(join(outDir, `${opts.name}.md`), `${md}\n`);
  console.log(md);
  process.stderr.write(
    `${runner.stats.used} solver results used, ${runner.stats.ran} run now (${runner.stats.ranSeconds.toFixed(0)} s); all of them took ${runner.stats.allSeconds.toFixed(0)} s\n`,
  );
}

// ---- markdown --------------------------------------------------------------------------

function markdown(doc, allRows, allFields, sizes) {
  const rows = doc.rows;
  const fields = doc.fields;
  const label = (id) => allRows.find((r) => r.id === id)?.label ?? id;
  const flabel = (id) => allFields.find((f) => f.id === id)?.label ?? id;
  const bb100 = (x) => (x === null || x === undefined ? "–" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(2)}`);
  // A view is a table size (4, 3) or a mix ("mix:0.12").
  const isMix = (n) => typeof n === "string" && n.startsWith("mix:");
  const value = (rowId, fieldId, n) => (isMix(n) ? doc.cells[rowId]?.[fieldId]?.mixBb?.[n.slice(4)] : doc.cells[rowId]?.[fieldId]?.[n]?.heroBb);
  const ceiling = (fieldId, n, kind = "plugIn") =>
    isMix(n) ? doc.ceilings[fieldId]?.[kind === "plugIn" ? "mixPlugInBb" : "mixCrossFitBb"]?.[n.slice(4)] : doc.ceilings[fieldId]?.[n]?.[`${kind}Bb`];
  const out = [];
  const head = (extra = []) => {
    out.push(`| Range set | ${fields.map((f) => flabel(f.id)).join(" | ")}${extra.map((e) => ` | ${e}`).join("")} |`);
    out.push(`|---|${fields.map(() => "---:").join("|")}${extra.map(() => "|---:").join("")}|`);
  };
  const views = [];
  if (sizes.length === 2) for (const w of doc.mix3) views.push([`mix:${w}`, `Mix: ${Math.round((1 - w) * 100)}% 4-max, ${Math.round(w * 100)}% 3-handed`]);
  for (const n of sizes) views.push([n, SIZE_NAME[n]]);
  out.push(
    `Hero's net result in bb/100 (fees, rewards and rakeback included): the hero plays the row, every other seat the column. ${doc.deals.toExponential(0)} deals a run, seed ${doc.seed}; best responses seed ${doc.brSeed}.`,
  );
  for (const [n, title] of views) {
    out.push("", `### ${title}`, "");
    const withWorst = n === views[0][0];
    head(withWorst ? ["Worst", "Worst regret"] : []);
    for (const r of rows) {
      const vs = fields.map((f) => value(r.id, f.id, n));
      const regrets = fields.map((f, i) => (vs[i] === null || vs[i] === undefined || ceiling(f.id, n) === undefined ? null : ceiling(f.id, n) - vs[i]));
      const known = vs.filter((x) => x !== null && x !== undefined);
      const extra = withWorst ? [bb100(known.length ? Math.min(...known) : null), bb100(regrets.some((x) => x !== null) ? Math.max(...regrets.filter((x) => x !== null)) : null)] : [];
      out.push(`| ${label(r.id)} | ${vs.map(bb100).join(" | ")}${extra.map((e) => ` | ${e}`).join("")} |`);
    }
    out.push(`| **Ceiling** (best response, plug-in) | ${fields.map((f) => bb100(ceiling(f.id, n))).join(" | ")} |${withWorst ? " | |" : ""}`);
    out.push(`| Ceiling, cross-fit | ${fields.map((f) => bb100(ceiling(f.id, n, "crossFit"))).join(" | ")} |${withWorst ? " | |" : ""}`);
  }
  const [n0, title0] = views[0];
  out.push("", `### Regret: ceiling minus the row, bb/100 (${title0})`, "");
  head();
  for (const r of rows) out.push(`| ${label(r.id)} | ${fields.map((f) => bb100(value(r.id, f.id, n0) == null ? null : ceiling(f.id, n0) - value(r.id, f.id, n0))).join(" | ")} |`);
  out.push("", `### Best row per field (${title0})`, "");
  for (const f of fields) {
    const ranked = rows.map((r) => [r.id, value(r.id, f.id, n0)]).filter(([, v]) => v !== null && v !== undefined).sort((a, b) => b[1] - a[1]);
    if (ranked.length) out.push(`- ${flabel(f.id)}: ${ranked.slice(0, 3).map(([id, v]) => `${label(id)} ${bb100(v)}`).join("; ")}`);
  }
  for (const diff of doc.diffs) {
    for (const n of sizes.filter((s) => diff.sizes[s])) {
      const d = diff.sizes[n];
      const cols = rows.filter((r) => d.spots[0].jamPct[r.id] !== undefined);
      out.push("", `### Jam % per spot, ${SIZE_NAME[n]} (combo-weighted)`, "");
      out.push(`| Spot | Reach | ${cols.map((r) => label(r.id)).join(" | ")} |`);
      out.push(`|---|---:|${cols.map(() => "---:").join("|")}|`);
      for (const s of d.spots) out.push(`| ${s.spot} | ${(100 * s.reach).toFixed(1)}% | ${cols.map((r) => s.jamPct[r.id].toFixed(1)).join(" | ")} |`);
      out.push("", `### ${label(diff.a)} against ${label(diff.b)}, ${SIZE_NAME[n]}: the ${d.top.length} biggest changes`, "");
      out.push(
        `${d.changed} hand-and-spot cells change by ${d.minGap} bb or more of EV(all in) − EV(fold); ${d.nearTies} more change where the two are within ${d.minGap} bb (either is fine). Ranked by the change in all-ins per 1000 hands played at this size.`,
        "",
      );
      out.push(`| Spot | Hand | ${label(diff.b)} | ${label(diff.a)} | EV(all in) − EV(fold), bb | All-ins per 1000 hands | Worth, bb/100 |`);
      out.push("|---|---|---:|---:|---:|---:|---:|");
      const sign = (x, digits) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(digits)}`;
      for (const x of d.top) {
        const pct = (p) => `${Math.round(100 * p)}%`;
        out.push(`| ${x.spot} | ${x.hand} | ${pct(x.freqB)} | ${pct(x.freqA)} | ${sign(x.jMinusF, 2)} | ${sign(x.allInsPer1000, 2)} | ${x.bb100.toFixed(3)} |`);
      }
      const worthList = d.topWorth.map((x) => `${x.hand} ${x.spot} (${Math.round(100 * x.freqB)}% → ${Math.round(100 * x.freqA)}%, ${x.bb100.toFixed(3)})`);
      out.push("", `Together the changes are worth about ${d.worthBb100.toFixed(2)} bb/100, measured with the EVs of ${label(diff.a)}. Worth the most (bb/100): ${worthList.join("; ")}.`);
    }
  }
  const s = doc.runs;
  out.push("", `${s.used} solver results (${s.ran} run now, ${Math.round(s.ranSeconds)} s; ${Math.round(s.allSeconds)} s for all of them).`);
  return out.join("\n");
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
