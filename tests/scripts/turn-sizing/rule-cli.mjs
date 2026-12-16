// Phase D, part two: `node rule-cli.mjs build` bundles the scripts into
// <out>/bin (so a run never reads a checkout that is being edited); `node
// <out>/bin/rule-cli.mjs run` runs the candidate solves, takes the rule, runs
// the joint solves, then the flop impact (D3), and writes the reports. Every
// step resumes; `done` in <out> when all of it is finished. Stops itself in
// working hours (Mon-Fri 08:00-16:00).
import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = process.env.RULE_OUT ?? join(process.env.HOME, "Projects/rail-floplib-out/turn-sizing/rule");
const bin = join(out, "bin");
const names = ["rule-run", "rule-pick", "flop-impact"];

if (process.argv[2] === "build") {
  const { buildSync } = await import("esbuild");
  mkdirSync(bin, { recursive: true });
  for (const name of names) buildSync({ entryPoints: [join(here, `${name}.ts`)], bundle: true, platform: "node", format: "esm", outfile: join(bin, `${name}.mjs`), logLevel: "warning" });
  copyFileSync(fileURLToPath(import.meta.url), join(bin, "rule-cli.mjs"));
  console.log(`built ${bin}`);
  process.exit(0);
}
if (process.argv[2] !== "run") {
  console.log("rule-cli.mjs build | run");
  process.exit(1);
}

const lock = join(out, "runner.pid");
if (existsSync(lock)) {
  try {
    process.kill(Number(readFileSync(lock, "utf8")), 0);
    console.log("already running");
    process.exit(0);
  } catch {
    /* stale */
  }
}
writeFileSync(lock, String(process.pid));
const children = new Set();
const unlock = () => {
  try {
    unlinkSync(lock);
  } catch {
    /* gone */
  }
};
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    for (const c of children) c.kill("SIGTERM");
    unlock();
    process.exit(0);
  });

const start = (name, env, heap) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${heap}`, join(bin, `${name}.mjs`)], { stdio: "inherit", env: { ...process.env, RULE_OUT: out, ...env } });
    children.add(child);
    child.on("exit", (code) => {
      children.delete(child);
      resolve(code);
    });
  });
const run = (name, env = {}) => spawnSync(process.execPath, [join(bin, `${name}.mjs`)], { stdio: "inherit", env: { ...process.env, RULE_OUT: out, ...env } });

const shards = Number(process.env.RULE_SHARDS ?? 6);
for (const stage of ["candidates", "joint"]) {
  const codes = await Promise.all(Array.from({ length: shards }, (_, i) => start("rule-run", { RULE_STAGE: stage, RULE_SHARD: String(i), RULE_SHARDS: String(shards) }, 4096)));
  run("rule-pick");
  if (codes.some((c) => c === 3)) {
    unlock();
    process.exit(0);
  }
}

// D3: a flop solve holds up to 2 GB, so five at a time on 16 GB.
const jobs = JSON.parse(spawnSync(process.execPath, [join(bin, "flop-impact.mjs")], { encoding: "utf8" }).stdout);
const impact = join(out, "../flop");
let next = 0;
await Promise.all(
  Array.from({ length: Number(process.env.IMPACT_THREADS ?? 5) }, async () => {
    while (next < jobs.length) {
      const i = next;
      next += 1;
      await start("flop-impact", { IMPACT_JOB: String(i), IMPACT_OUT: impact, IMPACT_RULE: join(out, "rule.json") }, 6144);
    }
  }),
);
run("flop-impact", { IMPACT_REPORT: "1", IMPACT_OUT: impact });
const finished = jobs.every((j) => existsSync(join(impact, `${j.line}_${j.flop}_${j.turn}.bin`)));
if (finished) writeFileSync(join(out, "done"), `${new Date().toISOString()}\n`);
unlock();
