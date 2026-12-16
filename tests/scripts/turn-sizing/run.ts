/**
 * The turn bet-size test runner (`plan.ts`). One process per shard: it walks
 * its share of the chains (chain index mod TURNSIZE_SHARDS), one solve at a
 * time, until its chains are done or the compute window closes (Mon-Fri
 * 08:00). Resumable: every finished solve is a line of results-<shard>.jsonl.
 *
 *   TURNSIZE_OUT, TURNSIZE_LIB (flop-v2 chunks), TURNSIZE_SHARD / _SHARDS,
 *   TURNSIZE_ONLY=<chain id> (one chain), TURNSIZE_MAX_ITER (smoke tests),
 *   TURNSIZE_IGNORE_WINDOW=1.
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { decodeChunk, LIVE_TURN, liveTurnSpot, solveTurn, type BetMenu, type FlopChunk, type SolvedNode, type SolveResult } from "../../../web/src/lib/solver/index.js";
import { chainId, chains, chainState, PFR_OOP, PLATEAU_ITERATIONS, SET, type Chain, type NodeRow, type Row, type Spec } from "./plan";

const OUT = process.env.TURNSIZE_OUT ?? join(homedir(), "Projects/rail-floplib-out/turn-sizing");
const LIB = process.env.TURNSIZE_LIB ?? join(homedir(), "Projects/rail-floplib-out/gtow", SET, "flop-v2");
const SHARD = Number(process.env.TURNSIZE_SHARD ?? 0);
const SHARDS = Number(process.env.TURNSIZE_SHARDS ?? 1);
const ONLY = process.env.TURNSIZE_ONLY;
const MAX_ITER = process.env.TURNSIZE_MAX_ITER ? Number(process.env.TURNSIZE_MAX_ITER) : null;
mkdirSync(OUT, { recursive: true });
const RESULTS = join(OUT, `results-${SHARD}.jsonl`);
const FAILURES = join(OUT, "failures.jsonl");

const log = (text: string) => {
  const d = new Date();
  const stamp = `${d.toLocaleDateString("sv-SE")} ${d.toLocaleTimeString("hr-HR", { hour12: false })}`;
  const line = `${stamp} [${SHARD}] ${text}`;
  console.log(line);
  appendFileSync(join(OUT, "run.log"), `${line}\n`);
};

/** End of the current compute window: the next Mon-Fri 08:00, local time. */
function windowEnd(now: Date): Date {
  const d = new Date(now);
  for (let i = 0; i < 8; i += 1) {
    const end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 8, 0, 0);
    const day = end.getDay();
    if (day >= 1 && day <= 5 && end > now) return end;
    d.setDate(d.getDate() + 1);
  }
  return new Date(now.getTime() + 24 * 3600e3);
}

/* ---------------------------------------------------------------- spots */

const chunks = new Map<string, FlopChunk>();
function chunkOf(line: string, flop: string): FlopChunk {
  const key = `${line}/${flop}`;
  let c = chunks.get(key);
  if (!c) {
    const bytes = readFileSync(join(LIB, line, `${flop}.bin`));
    c = decodeChunk(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    chunks.set(key, c);
  }
  return c;
}

function child(result: SolveResult, node: SolvedNode, pick: (a: SolvedNode["actions"][number], k: number) => boolean, what: string): SolvedNode {
  const k = node.actions.findIndex(pick);
  if (k < 0) throw new Error(`no ${what} at "${node.path}" (${node.labels.join(" ")})`);
  const next = node.children[k];
  if (next < 0) throw new Error(`${what} at "${node.path}" ends the hand`);
  return result.nodes[next];
}

function mostUsedBet(node: SolvedNode): number {
  let best = -1;
  node.actions.forEach((a, k) => {
    if (a.kind === "bet" && (best < 0 || node.frequency[k] > node.frequency[best])) best = k;
  });
  if (best < 0) throw new Error(`no bet at "${node.path}"`);
  return best;
}

/** The chunk's turn deal after the chain's flop line; also the flop bet taken. */
function chanceOf(chunk: FlopChunk, c: Chain): { index: number; flopBet: string | null } {
  const r = chunk.result;
  const root = r.nodes[0];
  const isCheck = (a: { kind: string }) => a.kind === "check";
  const isCall = (a: { kind: string }) => a.kind === "call";
  let last: SolvedNode;
  let flopBet: string | null = null;
  if (c.action === "xx") {
    last = child(r, child(r, root, isCheck, "check"), isCheck, "check");
  } else if (PFR_OOP[c.line]) {
    const k = mostUsedBet(root);
    flopBet = root.labels[k];
    last = child(r, child(r, root, (_, i) => i === k, "bet"), isCall, "call");
  } else {
    const ip = child(r, root, isCheck, "check");
    const k = mostUsedBet(ip);
    flopBet = ip.labels[k];
    last = child(r, child(r, ip, (_, i) => i === k, "bet"), isCall, "call");
  }
  if (last.kind !== "chance") throw new Error(`"${last.path}" is not a turn deal`);
  return { index: r.nodes.indexOf(last), flopBet };
}

/** The card among the deal's labels: the same rank, the same suit or one the flop does not have. */
function cardOf(chunk: FlopChunk, chance: number, card: string): string {
  const labels = chunk.result.nodes[chance].labels;
  if (labels.includes(card)) return card;
  const flopSuits = new Set(chunk.result.board.map((b) => b[1]));
  if (!flopSuits.has(card[1])) {
    for (const s of "cdhs") if (!flopSuits.has(s) && labels.includes(card[0] + s)) return card[0] + s;
  }
  throw new Error(`turn ${card} is not dealt at ${chunk.result.nodes[chance].path} (${labels.length} labels)`);
}

const menu = (bet: number[]): BetMenu => ({ bet, raise: [...LIVE_TURN.menu.raise], allIn: true, allInMaxPot: 3 });

function nodeRow(node: SolvedNode): NodeRow {
  return { actions: node.actions.map((a, k) => ({ kind: a.kind, size: a.sizePot, freq: node.frequency[k] })) };
}

function solve(spec: Spec): Row {
  const chain = { line: spec.line, flop: spec.flop, turn: spec.turn, kind: "", action: spec.action };
  const chunk = chunkOf(spec.line, spec.flop);
  const { index } = chanceOf(chunk, chain);
  const card = cardOf(chunk, index, spec.turn);
  const base = liveTurnSpot(chunk, index, card);
  const oop = (base.firstToAct ?? 0) as 0 | 1;
  const menus: [BetMenu, BetMenu] = [menu([]), menu([])];
  menus[oop] = menu(spec.oopBet);
  menus[1 - oop] = menu(spec.ipBet);
  const started = performance.now();
  let best = { pct: Infinity, iteration: 0 };
  let plateau = false;
  const result = solveTurn(
    { ...base, menus },
    {
      maxIterations: MAX_ITER ?? spec.maxIterations,
      targetExploitability: MAX_ITER ? 0 : spec.target,
      checkFrom: 30,
      checkEvery: 10,
      dcfr: LIVE_TURN.dcfr,
      nodes: "turn",
      onProgress: (p) => {
        const pct = p.exploitability.percentPot;
        if (pct < best.pct) best = { pct, iteration: p.iteration };
        if (!MAX_ITER && pct > spec.target && p.iteration - best.iteration >= PLATEAU_ITERATIONS) {
          plateau = true;
          return false;
        }
      },
    },
  );
  const root = result.nodes[0];
  const k = root.actions.findIndex((a) => a.kind === "check");
  const ipNode = k >= 0 && root.children[k] >= 0 ? result.nodes[root.children[k]] : null;
  return {
    spec,
    finishedAt: new Date().toISOString(),
    iterations: result.iterations,
    exploitabilityPct: result.exploitabilityPct,
    stoppedBy: plateau ? "plateau" : result.stoppedBy,
    seconds: (performance.now() - started) / 1000,
    memoryGb: result.memoryBytes / 1e9,
    pot: result.pot,
    stack: result.stack,
    value: [result.value[oop], result.value[1 - oop]],
    oop: nodeRow(root),
    ip: ipNode && ipNode.kind === "action" ? nodeRow(ipNode) : null,
  };
}

/* ----------------------------------------------------------------- main */

function readRows(): Map<string, Row> {
  const done = new Map<string, Row>();
  for (const f of readdirSync(OUT).filter((n) => /^results-\d+\.jsonl$/.test(n))) {
    for (const l of readFileSync(join(OUT, f), "utf8").split("\n")) if (l.trim()) {
      const r = JSON.parse(l) as Row;
      done.set(r.spec.id, r);
    }
  }
  return done;
}

const failures = (): Map<string, number> => {
  const m = new Map<string, number>();
  if (!existsSync(FAILURES)) return m;
  for (const l of readFileSync(FAILURES, "utf8").split("\n")) if (l.trim()) {
    const id = (JSON.parse(l) as { id: string }).id;
    m.set(id, (m.get(id) ?? 0) + 1);
  }
  return m;
};

if (process.env.TURNSIZE_DRY) {
  // Resolve every chain's deal and card, solve nothing.
  for (const c of chains()) {
    try {
      const chunk = chunkOf(c.line, c.flop);
      const { index, flopBet } = chanceOf(chunk, c);
      const card = cardOf(chunk, index, c.turn);
      const spot = liveTurnSpot(chunk, index, card);
      console.log(`${chainId(c)}: flop ${flopBet ?? "x-x"} -> ${chunk.result.nodes[index].path}, card ${card}, pot ${spot.pot.toFixed(2)}, stack ${spot.stack.toFixed(2)}`);
    } catch (error) {
      console.log(`${chainId(c)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  process.exit(0);
}

const mine = chains().filter((c, i) => (ONLY ? chainId(c) === ONLY : i % SHARDS === SHARD));
log(`start: ${mine.length} chains, out ${OUT}`);
for (;;) {
  const done = readRows();
  const failed = failures();
  const next = mine
    .map((c) => chainState(c, done).next)
    .find((s): s is Spec => !!s && (failed.get(s.id) ?? 0) < 2);
  if (!next) {
    log("no more solves for this shard");
    break;
  }
  const end = windowEnd(new Date());
  if (!process.env.TURNSIZE_IGNORE_WINDOW && Date.now() + 15 * 60e3 > end.getTime()) {
    log(`window ends ${end.toLocaleString("hr-HR")}: stopping`);
    break;
  }
  try {
    const row = solve(next);
    appendFileSync(RESULTS, `${JSON.stringify(row)}\n`);
    log(
      `${next.id}: ${row.iterations} it, ${row.exploitabilityPct.toFixed(3)}% (${row.stoppedBy}) in ${row.seconds.toFixed(0)} s, ${row.memoryGb.toFixed(2)} GB; EV ${row.value.map((v) => v.toFixed(3)).join(" / ")}`,
    );
  } catch (error) {
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
    appendFileSync(FAILURES, `${JSON.stringify({ id: next.id, at: new Date().toISOString(), message })}\n`);
    log(`${next.id}: FAILED ${message.split("\n")[0]}`);
  }
  if (ONLY && chainState(mine[0], readRows()).done) break;
}
log("exit");
