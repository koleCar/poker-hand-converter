/**
 * The turn bet-size test's report: zakljuceno.csv (one row per node) and
 * napredak.md (progress and the picks by situation), from results-*.jsonl.
 * Writes `done` in the output folder when every chain is finished.
 */
import { existsSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { chainId, chains, chainState, confirmedLoss, PFR_OOP, type Row } from "./plan";

const OUT = process.env.TURNSIZE_OUT ?? join(homedir(), "Projects/rail-floplib-out/turn-sizing");

const done = new Map<string, Row>();
for (const f of readdirSync(OUT).filter((n) => /^results-\d+\.jsonl$/.test(n))) {
  for (const l of readFileSync(join(OUT, f), "utf8").split("\n")) if (l.trim()) {
    const r = JSON.parse(l) as Row;
    done.set(r.spec.id, r);
  }
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Who the node's player is: the preflop raiser or the caller, and what the flop did. */
function role(line: keyof typeof PFR_OOP, action: string, oop: boolean): string {
  const pfr = PFR_OOP[line] === oop;
  const who = pfr ? "pfr" : "caller";
  if (action === "xx") return `${who} ${oop ? "lead" : "after check"} (flop x-x)`;
  return `${who} ${oop ? (pfr ? "barrel" : "donk") : pfr ? "barrel after check" : "stab after check"} (flop b-c)`;
}

const rows: string[] = ["linija,flop,turn,vrsta,flop_akcija,igrac,uloga,full_top,odabir,zasto,potvrda_gubitak,stanje"];
const bySituation = new Map<string, string[]>();
let finished = 0;
let solves = 0;
let seconds = 0;
for (const r of done.values()) {
  solves += 1;
  seconds += r.seconds;
}
const all = chains();
for (const c of all) {
  const s = chainState(c, done);
  if (s.done) finished += 1;
  const full = done.get(`${chainId(c)}/full`);
  const conf = confirmedLoss(c, done);
  for (const [p, pick] of [
    [0, s.oop],
    [1, s.ip],
  ] as const) {
    const node = p === 0 ? full?.oop : full?.ip;
    const top = node
      ? node.actions
          .filter((a) => a.kind === "bet" || a.kind === "allin")
          .sort((a, b) => b.freq - a.freq)
          .slice(0, 4)
          .map((a) => `${a.kind === "allin" ? "AI" : pct(a.size)} ${(a.freq * 100).toFixed(1)}`)
          .join(" ")
      : "";
    const who = role(c.line, c.action, p === 0);
    const pickText = pick ? (pick.sizes.length ? pick.sizes.map(pct).join("+") : "check") : "";
    rows.push(
      [c.line, c.flop, c.turn, c.kind, c.action, p === 0 ? "OOP" : "IP", who, top, pickText, pick?.why ?? "", conf ? conf[p].toFixed(3) : "", s.done ? "gotovo" : s.next ? s.next.step : ""]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`)
        .join(","),
    );
    if (s.done && pick) {
      const key = `${c.line} · ${who}`;
      const list = bySituation.get(key) ?? [];
      list.push(`${c.flop} ${c.turn}: ${pickText}`);
      bySituation.set(key, list);
    }
  }
}
writeFileSync(join(OUT, "zakljuceno.csv"), `${rows.join("\n")}\n`);

const md = [
  `# Test turn veličina (faza D) — napredak`,
  ``,
  `Stanje ${new Date().toLocaleString("hr-HR")}: ${finished}/${all.length} spotova gotovo (${all.length * 2} čvorova), ${solves} solvova, ${(seconds / 3600).toFixed(1)} solver sati.`,
  ``,
  `## Odabir po situaciji`,
  ``,
  ...[...bySituation.entries()].sort().flatMap(([k, v]) => [`- **${k}**: ${v.join("; ")}`]),
  ``,
];
writeFileSync(join(OUT, "napredak.md"), md.join("\n"));
const flag = join(OUT, "done");
if (finished === all.length) writeFileSync(flag, new Date().toISOString());
else if (existsSync(flag)) unlinkSync(flag);
console.log(`report: ${finished}/${all.length} chains, ${solves} solves`);
