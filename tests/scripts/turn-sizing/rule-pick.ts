/**
 * Reads the candidate solves (`rule-plan.ts`), takes one menu per situation
 * and writes rule.json, pravilo.csv (every candidate) and pravilo.md. With
 * the joint solves done, the report also says what the whole rule and the old
 * 75% lose with both players on them. A rule.json with `"_hand": []` in it was
 * edited by hand and is kept.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { CANDIDATES, chainId, classOf, jointSpecs, lossOf, ruleChains, stepOf, type Rule, type RuleChain, type RuleRow, type TurnClass } from "./rule-plan";

const OUT = process.env.RULE_OUT ?? join(homedir(), "Projects/rail-floplib-out/turn-sizing/rule");
const PASS = 0.1;
const FAIL = 0.25;

const rows = new Map<string, RuleRow>();
for (const f of readdirSync(OUT).filter((n) => /^rule-\d+\.jsonl$/.test(n)))
  for (const l of readFileSync(join(OUT, f), "utf8").split("\n"))
    if (l.trim()) {
      const r = JSON.parse(l) as RuleRow;
      rows.set(r.spec.id, r);
    }

const chains = ruleChains();
const tag = (sizes: readonly number[]) => (sizes.length ? sizes.map((s) => `${Math.round(s * 100)}%`).join("+") : "check");

interface Score {
  sizes: number[];
  losses: { c: RuleChain; loss: number }[];
  mean: number;
  max: number;
  pass: number;
  fail: number;
}

function score(cls: TurnClass, sizes: number[]): Score {
  const losses: Score["losses"] = [];
  for (const c of chains)
    for (const p of [0, 1] as const) {
      if (classOf(c, p) !== cls) continue;
      const grid = rows.get(`${chainId(c)}/g-${p === 0 ? "oop" : "ip"}`);
      const x = rows.get(`${chainId(c)}/${stepOf(p, sizes)}`);
      if (grid && x) losses.push({ c, loss: lossOf(grid, x, p) });
    }
  const v = losses.map((l) => l.loss);
  const n = Math.max(1, v.length);
  return {
    sizes,
    losses,
    mean: v.reduce((a, b) => a + b, 0) / n,
    max: v.length ? Math.max(...v) : NaN,
    pass: v.filter((x) => x <= PASS).length / n,
    fail: v.filter((x) => x > FAIL).length,
  };
}

/** The fewest sizes that hold (no node over 0.25%, nine in ten within 0.1%); else the least mean loss, an extra size costing 0.03%. */
function pick(scores: Score[]): Score | null {
  const scored = scores.filter((s) => s.losses.length);
  if (!scored.length) return null;
  const holds = scored.filter((s) => s.fail === 0 && s.pass >= 0.9);
  const cost = (s: Score) => s.mean + 0.03 * (s.sizes.length - 1);
  if (holds.length) {
    const fewest = Math.min(...holds.map((s) => s.sizes.length));
    return holds.filter((s) => s.sizes.length === fewest).sort((a, b) => a.mean - b.mean)[0];
  }
  return [...scored].sort((a, b) => cost(a) - cost(b))[0];
}

const ruleFile = join(OUT, "rule.json");
const kept = existsSync(ruleFile) ? (JSON.parse(readFileSync(ruleFile, "utf8")) as Rule) : null;
const byHand = kept && "_hand" in kept;
const rule: Rule = {};
const csv = ["situacija,velicine,cvorova,prosjek_%,najgori_%,unutar_0.1,iznad_0.25,odabrano"];
const md: string[] = ["# Turn veličine po situaciji (faza D, pravilo)", ""];
const f3 = (x: number) => x.toFixed(3);
for (const cls of Object.keys(CANDIDATES) as TurnClass[]) {
  const scores = CANDIDATES[cls].map((sizes) => score(cls, sizes));
  const best = byHand ? (scores.find((s) => s.sizes.join() === kept[cls]?.join()) ?? null) : pick(scores);
  rule[cls] = byHand ? kept[cls] : (best?.sizes ?? [0.75]);
  md.push(`## ${cls}: ${tag(rule[cls])}`, "", "| veličine | čvorova | prosjek | najgori | ≤ 0,1 % | > 0,25 % |", "|---|---|---|---|---|---|");
  for (const s of scores) {
    csv.push([cls, tag(s.sizes), s.losses.length, f3(s.mean), f3(s.max), Math.round(s.pass * 100) + "%", s.fail, s === best ? "da" : ""].join(","));
    md.push(`| ${s === best ? "**" : ""}${tag(s.sizes)}${s === best ? "**" : ""} | ${s.losses.length} | ${f3(s.mean)} | ${f3(s.max)} | ${Math.round(s.pass * 100)} % | ${s.fail} |`);
  }
  if (best) {
    const worst = [...best.losses].sort((a, b) => b.loss - a.loss).slice(0, 3);
    md.push("", `Najgori: ${worst.map((w) => `${chainId(w.c)} ${f3(w.loss)}`).join("; ")}`);
  }
  md.push("");
}
if (!byHand) writeFileSync(ruleFile, `${JSON.stringify(rule, null, 1)}\n`);
writeFileSync(join(OUT, "pravilo.csv"), `${csv.join("\n")}\n`);

const joint: string[] = [];
let n = 0;
const sum = { rule: [0, 0], old: [0, 0] };
for (const c of chains) {
  const [g, r, o] = jointSpecs(c, rule).map((s) => rows.get(s.id));
  if (!g || !r || !o) continue;
  n += 1;
  const a = [lossOf(g, r, 0), lossOf(g, r, 1)];
  const b = [lossOf(g, o, 0), lossOf(g, o, 1)];
  for (const p of [0, 1]) {
    sum.rule[p] += a[p];
    sum.old[p] += b[p];
  }
  joint.push(`| ${chainId(c)} | ${f3(a[0])} / ${f3(a[1])} | ${f3(b[0])} / ${f3(b[1])} |`);
}
if (n) {
  md.push("## Oba igrača na pravilu, EV prema cijeloj mreži (% pota, OOP / IP)", "");
  md.push(`Prosjek ${n} spotova: pravilo ${f3(sum.rule[0] / n)} / ${f3(sum.rule[1] / n)}; dosadašnjih 75% ${f3(sum.old[0] / n)} / ${f3(sum.old[1] / n)}.`, "");
  md.push("| spot | pravilo | 75% |", "|---|---|---|", ...joint, "");
}
writeFileSync(join(OUT, "pravilo.md"), `${md.join("\n")}\n`);
console.log(JSON.stringify(rule, null, 1));
