/**
 * Phase D, step D3: does the turn's rule change the flop library? Six library
 * flops solved twice to the same target, deeper than the library's 1%: with
 * the library's 75% turn and with the rule's turn sizes by situation. One
 * process per solve (`IMPACT_JOB=<index>`); `IMPACT_REPORT=1` compares.
 *
 * What is compared, at every flop decision: each player's EV, the action
 * frequencies, and what the 75% strategy gives up against the rule's tree
 * (its frequencies at the rule solve's action EVs), % of the flop pot. The
 * published chunk against the deeper 75% solve is the same number for the
 * library's own convergence noise: a turn rule that moves the flop less than
 * that changes nothing a reader could see.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { loadCharts } from "../../../web/src/lib/charts/index.js";
import setData from "../../../web/src/lib/charts/data/nlhe-cash-6max-100bb.json";
import { libraryJob, jobHeader, jobSpot } from "../../../web/src/lib/analysis/flopJob.js";
import { FLOP_PROFILE } from "../../../web/src/lib/analysis/flopLibrary.js";
import { decodeChunk, encodeChunk, rangesAt, solveFlop, type FlopChunk, type SolveResult } from "../../../web/src/lib/solver/index.js";
import { bettorOfPath, potOfLineKey, turnMenusOf, type TurnSizes } from "../../../web/src/lib/solver/turnSizes.js";

const OUT = process.env.IMPACT_OUT ?? join(homedir(), "Projects/rail-floplib-out/turn-sizing/flop");
const RULE = process.env.IMPACT_RULE ?? join(homedir(), "Projects/rail-floplib-out/turn-sizing/rule/rule.json");
const LIB = join(homedir(), "Projects/rail-floplib-out/gtow");
const SET = "nlhe-cash-6max-100bb";
const TARGET = Number(process.env.IMPACT_TARGET ?? 0.3);
const MAX_ITER = Number(process.env.IMPACT_MAX_ITER ?? 600);
mkdirSync(OUT, { recursive: true });

/** Longest first, so the last to finish are short. */
const SPOTS = [
  ["btn-bb", "Ks8h4d"],
  ["sb-bb", "7s5h3d"],
  ["sb-bb", "Ks8h4d"],
  ["btn-bb", "Ts7s4h"],
  ["btn-bb-3bet", "Ks8h4d"],
  ["btn-bb-3bet", "Ts7s4h"],
] as const;
const JOBS = SPOTS.flatMap(([line, flop]) => (["rule", "old"] as const).map((turn) => ({ line, flop, turn })));
const fileOf = (j: { line: string; flop: string; turn: string }) => join(OUT, `${j.line}_${j.flop}_${j.turn}.bin`);
const read = (file: string): FlopChunk => {
  const b = readFileSync(file);
  return decodeChunk(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
};
const log = (text: string) => {
  const line = `${new Date().toLocaleString("sv-SE")} ${text}`;
  console.log(line);
  appendFileSync(join(OUT, "run.log"), `${line}\n`);
};
function closed(now = new Date()): boolean {
  const day = now.getDay();
  const h = now.getHours() + now.getMinutes() / 60;
  return day >= 1 && day <= 5 && h >= 7.9 && h < 16;
}

function run(index: number): void {
  const job = JOBS[index];
  const file = fileOf(job);
  if (existsSync(file)) return;
  const charts = loadCharts(setData as unknown as Parameters<typeof loadCharts>[0]);
  const library = libraryJob(charts, job.line, job.flop);
  const pot = potOfLineKey(library.lineKey);
  const sizes = { ...(JSON.parse(readFileSync(RULE, "utf8")) as Record<string, number[]>) } as unknown as TurnSizes;
  const spot = jobSpot(library);
  if (job.turn === "rule") spot.turnMenusAt = (path) => turnMenusOf({ pot, bettor: bettorOfPath(path) }, sizes, FLOP_PROFILE.turnMenu);
  const started = Date.now();
  let last = 0;
  log(`${job.line}/${job.flop} ${job.turn}: start`);
  const { result } = solveFlop(spot, {
    maxIterations: MAX_ITER,
    targetExploitability: TARGET,
    checkFrom: 100,
    checkEvery: 40,
    dcfr: FLOP_PROFILE.dcfr,
    storage: "i16",
    onIteration: (p) => {
      if (closed() && !process.env.IMPACT_IGNORE_WINDOW) return false;
      if (Date.now() - last > 600e3) {
        last = Date.now();
        log(`${job.line}/${job.flop} ${job.turn}: iteration ${p.iteration}, ${p.exploitabilityPct.toFixed(3)}%`);
      }
    },
  });
  if (result.stoppedBy === "cancelled") return log(`${job.line}/${job.flop} ${job.turn}: stopped (working hours)`);
  const bytes = encodeChunk({ ...jobHeader(library), tree: `flop-v2-${job.turn}`, targetPct: TARGET }, result);
  writeFileSync(`${file}.tmp`, bytes);
  renameSync(`${file}.tmp`, file);
  log(`${job.line}/${job.flop} ${job.turn}: ${result.iterations} it, ${result.exploitabilityPct.toFixed(3)}%, ${((Date.now() - started) / 60e3).toFixed(0)} min, ${(result.memoryBytes / 1e9).toFixed(2)} GB`);
}

/** `test` against `base`: the two trees share every flop node (the turn menus differ below them). */
function compare(base: SolveResult, test: SolveResult) {
  const byPath = new Map(test.nodes.map((n) => [n.path, n]));
  const nodes: { path: string; reach: number; labels: string[]; base: number[]; test: number[]; diff: number; loss: number }[] = [];
  let loss = 0;
  for (let i = 0; i < base.nodes.length; i += 1) {
    const a = base.nodes[i];
    if (a.kind !== "action") continue;
    const b = byPath.get(a.path);
    if (!b) continue;
    const reach = rangesAt(base, i);
    const mine = reach[a.player];
    const n = mine.length;
    let total = 0;
    let start = 0;
    let diff = 0;
    let give = 0;
    for (let h = 0; h < n; h += 1) {
      start += base.weights[a.player][h];
      if (!(mine[h] > 0)) continue;
      total += mine[h];
      for (let k = 0; k < a.actions.length; k += 1) {
        const d = b.strategy[k * n + h] - a.strategy[k * n + h];
        diff += (mine[h] * Math.abs(d)) / 2;
        give -= mine[h] * d * a.ev[k * n + h];
      }
    }
    if (!(total > 0)) continue;
    // Each node's loss counts as often as the node's player gets there (the opponent's reach is left out: an upper bound).
    const share = total / start;
    loss = Math.max(loss, (give / total / base.pot) * 100 * share);
    nodes.push({ path: a.path || "(root)", reach: share, labels: a.labels, base: a.frequency, test: b.frequency, diff: diff / total, loss: (give / total / base.pot) * 100 });
  }
  return { value: [0, 1].map((p) => ((test.value[p] - base.value[p]) / base.pot) * 100), nodes, loss };
}

function report(): void {
  const md = ["# Utjecaj turn veličina na flop (D3)", "", "EV i gubitak u % flop pota. Gubitak = koliko strategija sa 75% turnom gubi po EV-u solvea s novim turnom, po čvoru.", ""];
  const pc = (x: number) => `${(x * 100).toFixed(1)}`;
  for (const [line, flop] of SPOTS) {
    const files = { rule: fileOf({ line, flop, turn: "rule" }), old: fileOf({ line, flop, turn: "old" }) };
    if (!existsSync(files.rule) || !existsSync(files.old)) {
      md.push(`## ${line} ${flop}: nije gotovo`, "");
      continue;
    }
    const rule = read(files.rule).result;
    const old = read(files.old).result;
    const lib = read(join(LIB, SET, "flop-v2", line, `${flop}.bin`)).result;
    const effect = compare(rule, old);
    const noise = compare(old, lib);
    md.push(`## ${line} ${flop}`, "");
    md.push(`Solve: novi turn ${rule.exploitabilityPct.toFixed(2)}%, 75% ${old.exploitabilityPct.toFixed(2)}%, knjižnica ${lib.exploitabilityPct.toFixed(2)}%.`);
    md.push(`EV OOP/IP, 75% minus novi turn: ${effect.value.map((v) => v.toFixed(3)).join(" / ")}; knjižnica minus dublji 75%: ${noise.value.map((v) => v.toFixed(3)).join(" / ")}.`, "");
    md.push("| čvor | dolazi % | akcije | novi turn % | 75% turn % | knjižnica % | pomak ruku (šum) | gubitak (šum) |", "|---|---|---|---|---|---|---|---|");
    for (const n of effect.nodes.filter((x) => x.reach >= 0.02)) {
      const z = noise.nodes.find((x) => x.path === n.path);
      md.push(`| ${n.path} | ${pc(n.reach)} | ${n.labels.join(" ")} | ${n.base.map(pc).join(" / ")} | ${n.test.map(pc).join(" / ")} | ${z ? z.test.map(pc).join(" / ") : ""} | ${pc(n.diff)} (${z ? pc(z.diff) : ""}) | ${n.loss.toFixed(3)} (${z ? z.loss.toFixed(3) : ""}) |`);
    }
    md.push("");
  }
  writeFileSync(join(OUT, "utjecaj.md"), `${md.join("\n")}\n`);
  console.log(md.join("\n"));
}

if (process.env.IMPACT_REPORT) report();
else if (process.env.IMPACT_JOB) run(Number(process.env.IMPACT_JOB));
else console.log(JSON.stringify(JOBS));
