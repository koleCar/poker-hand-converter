// `node tests/scripts/turn-sizing/cli.mjs [--report]`: bundles the turn bet-size
// test (plan.ts) with esbuild into `.cache/`, then runs TURNSIZE_SHARDS (6) shard
// processes side by side until their chains are done or the window closes, and
// writes the report. One instance at a time (runner.pid in the output folder).
import { buildSync } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cache = join(here, ".cache");
const out = process.env.TURNSIZE_OUT ?? join(process.env.HOME, "Projects/rail-floplib-out/turn-sizing");
mkdirSync(out, { recursive: true });
for (const name of ["run", "report"]) {
  buildSync({ entryPoints: [join(here, `${name}.ts`)], bundle: true, platform: "node", format: "esm", outfile: join(cache, `${name}.mjs`), logLevel: "warning" });
}
const env = { ...process.env, TURNSIZE_OUT: out };
const report = () => spawnSync(process.execPath, [join(cache, "report.mjs")], { stdio: "inherit", env });
if (process.argv.includes("--report")) process.exit(report().status ?? 1);

const lock = join(out, "runner.pid");
if (existsSync(lock)) {
  const pid = Number(readFileSync(lock, "utf8"));
  try {
    process.kill(pid, 0);
    console.log(`another turn-sizing runner is running (pid ${pid})`);
    process.exit(0);
  } catch {
    /* stale */
  }
}
writeFileSync(lock, String(process.pid));
const children = [];
const stop = () => {
  for (const c of children) c.kill("SIGTERM");
  try {
    unlinkSync(lock);
  } catch {
    /* gone */
  }
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

const shards = Number(process.env.TURNSIZE_SHARDS ?? 6);
const runs = Array.from({ length: shards }, (_, shard) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ["--max-old-space-size=4096", join(cache, "run.mjs")], {
      stdio: "inherit",
      env: { ...env, TURNSIZE_SHARD: String(shard), TURNSIZE_SHARDS: String(shards) },
    });
    children.push(child);
    child.on("exit", resolve);
  }),
);
await Promise.all(runs);
report();
try {
  unlinkSync(lock);
} catch {
  /* gone */
}
