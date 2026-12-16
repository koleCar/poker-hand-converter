/**
 * Runs `rule-plan.ts`: one process per shard, one solve at a time, resumable
 * (every finished solve is a line of rule-<shard>.jsonl), stopping itself 15
 * minutes before Mon-Fri 08:00. `RULE_STAGE=candidates` (default) or `joint`
 * (needs rule.json from `rule-pick.ts`). `RULE_DRY=1` resolves the spots and
 * solves nothing. `RULE_ONLY=<chain id>`, `RULE_MAX_ITER` for a smoke test.
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { decodeChunk, LIVE_TURN, liveTurnSpot, solveTurn, type BetMenu, type FlopChunk, type SolvedNode, type SolveResult } from "../../../web/src/lib/solver/index.js";
import type { NodeRow } from "./plan";
import { candidateSpecs, chainId, jointSpecs, ruleChains, type Rule, type RuleChain, type RuleRow, type RuleSpec } from "./rule-plan";

const OUT = process.env.RULE_OUT ?? join(homedir(), "Projects/rail-floplib-out/turn-sizing/rule");
const LIB = process.env.RULE_LIB ?? join(homedir(), "Projects/rail-floplib-out/gtow");
const SHARD = Number(process.env.RULE_SHARD ?? 0);
const SHARDS = Number(process.env.RULE_SHARDS ?? 1);
const STAGE = process.env.RULE_STAGE ?? "candidates";
const MAX_ITER = process.env.RULE_MAX_ITER ? Number(process.env.RULE_MAX_ITER) : null;
const PLATEAU = 250;
mkdirSync(OUT, { recursive: true });

const log = (text: string) => {
  const d = new Date();
  const line = `${d.toLocaleDateString("sv-SE")} ${d.toLocaleTimeString("hr-HR", { hour12: false })} [${SHARD}] ${text}`;
  console.log(line);
  appendFileSync(join(OUT, "run.log"), `${line}\n`);
};

/** Mon-Fri 07:45 to 16:00: no heavy work on the owner's machine. */
function closed(now = new Date()): boolean {
  const day = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  return day >= 1 && day <= 5 && minutes >= 7 * 60 + 45 && minutes < 16 * 60;
}

const chunks = new Map<string, FlopChunk>();
function chunkOf(c: RuleChain): FlopChunk {
  const key = `${c.set}/${c.line}/${c.flop}`;
  let chunk = chunks.get(key);
  if (!chunk) {
    const bytes = readFileSync(join(LIB, c.set, "flop-v2", c.line, `${c.flop}.bin`));
    chunk = decodeChunk(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    chunks.set(key, chunk);
  }
  return chunk;
}

/** The turn deal after the chain's flop line, each bet and raise the node's most used one. */
function dealOf(chunk: FlopChunk, c: RuleChain): { index: number; path: string } {
  const r: SolveResult = chunk.result;
  let node: SolvedNode = r.nodes[0];
  const step = (kinds: string[]) => {
    let best = -1;
    node.actions.forEach((a, k) => {
      if (kinds.includes(a.kind) && (best < 0 || node.frequency[k] > node.frequency[best])) best = k;
    });
    if (best < 0) throw new Error(`no ${kinds.join("/")} at "${node.path}" (${node.labels.join(" ")})`);
    if (node.children[best] < 0) throw new Error(`"${node.labels[best]}" at "${node.path}" ends the hand`);
    node = r.nodes[node.children[best]];
  };
  const steps: Record<RuleChain["action"], string[][]> = {
    xx: [["check"], ["check"]],
    bc: [["bet"], ["call"]],
    xbc: [["check"], ["bet"], ["call"]],
    xbrc: [["check"], ["bet"], ["raise"], ["call"]],
  };
  for (const kinds of steps[c.action]) step(kinds);
  if (node.kind !== "chance") throw new Error(`"${node.path}" is not a turn deal`);
  return { index: r.nodes.indexOf(node), path: node.path };
}

/** The chain's turn card among the deal's labels: itself, or the same rank in another suit the flop does not have. */
function cardOf(chunk: FlopChunk, chance: number, card: string): string {
  const labels = chunk.result.nodes[chance].labels;
  if (labels.includes(card)) return card;
  const flopSuits = new Set(chunk.result.board.map((b) => b[1]));
  if (!flopSuits.has(card[1])) for (const s of "cdhs") if (!flopSuits.has(s) && labels.includes(card[0] + s)) return card[0] + s;
  throw new Error(`turn ${card} is not dealt (${labels.length} labels)`);
}

function spotOf(c: RuleChain) {
  const chunk = chunkOf(c);
  const { index, path } = dealOf(chunk, c);
  const card = cardOf(chunk, index, c.turn);
  return { spot: liveTurnSpot(chunk, index, card), path, card };
}

const menu = (bet: number[]): BetMenu => ({ bet, raise: [...LIVE_TURN.menu.raise], allIn: true, allInMaxPot: 3 });
const nodeRow = (node: SolvedNode): NodeRow => ({ actions: node.actions.map((a, k) => ({ kind: a.kind, size: a.sizePot, freq: node.frequency[k] })) });

function solve(spec: RuleSpec): RuleRow {
  const { spot } = spotOf(spec.chain);
  const oop = (spot.firstToAct ?? 0) as 0 | 1;
  const menus: [BetMenu, BetMenu] = [menu([]), menu([])];
  menus[oop] = menu(spec.oopBet);
  menus[1 - oop] = menu(spec.ipBet);
  const started = performance.now();
  let best = { pct: Infinity, iteration: 0 };
  let plateau = false;
  const result = solveTurn(
    { ...spot, menus },
    {
      maxIterations: MAX_ITER ?? spec.maxIterations,
      targetExploitability: MAX_ITER ? 0 : spec.target,
      checkFrom: 40,
      checkEvery: 20,
      dcfr: LIVE_TURN.dcfr,
      nodes: "turn",
      onProgress: (p) => {
        const pct = p.exploitability.percentPot;
        if (pct < best.pct) best = { pct, iteration: p.iteration };
        if (!MAX_ITER && pct > spec.target && p.iteration - best.iteration >= PLATEAU) {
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
    pot: result.pot,
    stack: result.stack,
    value: [result.value[oop], result.value[1 - oop]],
    oop: nodeRow(root),
    ip: ipNode && ipNode.kind === "action" ? nodeRow(ipNode) : null,
  };
}

const chainsAll = ruleChains();
if (process.env.RULE_DRY) {
  let bad = 0;
  for (const c of chainsAll) {
    try {
      const { spot, path, card } = spotOf(c);
      console.log(`${chainId(c)}: ${path}, card ${card}, pot ${spot.pot.toFixed(1)}, stack ${spot.stack.toFixed(1)}, SPR ${(spot.stack / spot.pot).toFixed(2)}`);
    } catch (error) {
      bad += 1;
      console.log(`${chainId(c)}: !! ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  console.log(`${chainsAll.length} chains, ${bad} unusable`);
  process.exit(0);
}

const rows = new Map<string, RuleRow>();
for (const f of readdirSync(OUT).filter((n) => /^rule-\d+\.jsonl$/.test(n)))
  for (const l of readFileSync(join(OUT, f), "utf8").split("\n"))
    if (l.trim()) {
      const r = JSON.parse(l) as RuleRow;
      rows.set(r.spec.id, r);
    }
const rule: Rule = STAGE === "joint" ? (JSON.parse(readFileSync(join(OUT, "rule.json"), "utf8")) as Rule) : {};
const mine = chainsAll.filter((c, i) => (process.env.RULE_ONLY ? chainId(c) === process.env.RULE_ONLY : i % SHARDS === SHARD));
log(`start ${STAGE}: ${mine.length} chains`);
let stopped = false;
for (const c of mine) {
  const tried = new Set<string>();
  while (!stopped) {
    const specs = STAGE === "joint" ? jointSpecs(c, rule) : candidateSpecs(c, rows.get(`${chainId(c)}/full`));
    const next = specs.find((s) => !rows.has(s.id) && !tried.has(s.id));
    if (!next) break;
    if (closed() && !process.env.RULE_IGNORE_WINDOW) {
      log("window closed: stopping");
      stopped = true;
      break;
    }
    tried.add(next.id);
    try {
      const row = solve(next);
      rows.set(next.id, row);
      appendFileSync(join(OUT, `rule-${SHARD}.jsonl`), `${JSON.stringify(row)}\n`);
      log(`${next.id}: ${row.iterations} it, ${row.exploitabilityPct.toFixed(3)}% (${row.stoppedBy}) in ${row.seconds.toFixed(0)} s`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      appendFileSync(join(OUT, "failures.jsonl"), `${JSON.stringify({ id: next.id, message })}\n`);
      log(`${next.id}: FAILED ${message}`);
      if (next.step === "full") break;
    }
  }
  if (stopped) break;
}
log("exit");
if (stopped) process.exit(3);
