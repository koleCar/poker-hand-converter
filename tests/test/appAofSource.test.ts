/**
 * (All-in or Fold section, the Tables tab) The desktop app mounts the web's
 * /admin/aof view (`@rail/ui/aof/AofScreen`) on its own source
 * (`app/src/lib/aofSource.ts`): the app's commands over what it keeps of
 * `aof_tables`. Its rows read as the web's rows, so the view picks the same
 * table sets and jackpot grid; a refusal is the view's denied state; the
 * commands' other codes become the app's sentences. The section mounts the
 * view only on its Tables tab, the first of its tabs, and every command
 * behind it is gated like the tracker's.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { jackpotGrid, optimalSets } from "@rail/ui/aof/model";

import { aofViewSource, isAofRefusal, viewRow, type AofViewCalls } from "../../app/src/lib/aofSource.js";
import { AOF_NOT_ALLOWED, ipc, type AofViewRow } from "../../app/src/lib/ipc.js";
import { readTab, TABS } from "../../packages/ui/aof/tracker/model.js";
import { setInvokeHandler } from "./support/tauriCore";

const REPO = join(__dirname, "../..");
const read = (path: string) => readFileSync(join(REPO, path), "utf8");

const nl100 = { sb: 0.5, bb: 1, currency: "USD" };
const nl50 = { sb: 0.25, bb: 0.5, currency: "USD" };

const row = (id: string, change: Partial<AofViewRow> = {}): AofViewRow => ({
  id,
  kind: "table",
  label: `${id} label`,
  updatedAt: "2026-12-05T23:15:29.785Z",
  players: 4,
  source: "solve",
  stake: nl100,
  grid: null,
  ...change,
});

// As `aof_view_rows` answers on the local test stack: newest first.
const ROWS: AofViewRow[] = [
  row("rail-4max-8bb-nl100-crab-jp600k", {
    updatedAt: "2026-12-06T10:17:28.290Z",
    grid: { base: "rail-4max-8bb-nl100-crab", poolUsd: 600000 },
  }),
  row("rail-4max-8bb-nl100-crab-jp700k", {
    updatedAt: "2026-12-06T10:17:28.290Z",
    grid: { base: "rail-4max-8bb-nl100-crab", poolUsd: 700000 },
  }),
  row("rail-3max-8bb-nl100-crab", { players: 3 }),
  row("rail-3max-8bb-nl50-turtle", { players: 3, stake: nl50 }),
  row("rail-4max-8bb-nl100-crab"),
  row("rail-4max-8bb-nl50-turtle", { stake: nl50 }),
  row("rewards-nl100-rail-mix54", { kind: "rewards", players: null, source: null, stake: null, updatedAt: "2026-12-05T17:09:35.925Z" }),
  row("rail-4max-8bb-plain", { stake: null, updatedAt: "2026-12-05T15:29:33.595Z" }),
];

/** Commands answered from fixed data; each call noted. */
function fakeCalls(fail?: unknown): AofViewCalls & { calls: string[] } {
  const calls: string[] = [];
  const answer = <T>(value: T, name: string): Promise<T> => {
    calls.push(name);
    return fail === undefined ? Promise.resolve(value) : Promise.reject(fail);
  };
  return {
    calls,
    aofViewRows: () => answer(ROWS, "rows"),
    aofViewDocument: (id) => answer({ id }, `document ${id}`),
    aofViewRewards: () => answer([{ format: "rail-aof-rewards/1" }], "rewards"),
  };
}

const words = (code: string) => (code === "unreachable" ? "Rail could not reach the server." : null);

describe("All-in or Fold section: the Tables tab's source", () => {
  it("reads a row of the app as the web reads its rows", () => {
    expect(viewRow(ROWS[0])).toEqual({
      id: "rail-4max-8bb-nl100-crab-jp600k",
      kind: "table",
      label: "rail-4max-8bb-nl100-crab-jp600k label",
      players: 4,
      source: "solve",
      stake: nl100,
      grid: { base: "rail-4max-8bb-nl100-crab", poolUsd: 600000 },
      updatedAt: "2026-12-06T10:17:28.290Z",
    });
    const rewards = viewRow(ROWS[6]);
    expect(rewards).toMatchObject({ kind: "rewards", players: null, source: null, stake: null, grid: null });
    expect(viewRow(row("notes", { kind: "notes" }))).toBeNull();
  });

  it("gives the view the web's choice: our equilibrium at the newest stake, and its jackpot grid", async () => {
    const source = aofViewSource(fakeCalls(), words);
    const rows = await source.rows();
    expect(rows.map((r) => r.id)).toEqual(ROWS.map((r) => r.id));
    expect(optimalSets(rows).map((r) => r.id)).toEqual(["rail-4max-8bb-nl100-crab", "rail-3max-8bb-nl100-crab"]);
    expect(jackpotGrid(rows, "rail-4max-8bb-nl100-crab")).toEqual([
      { id: "rail-4max-8bb-nl100-crab-jp600k", poolUsd: 600000 },
      { id: "rail-4max-8bb-nl100-crab-jp700k", poolUsd: 700000 },
    ]);
    expect(jackpotGrid(rows, "rail-3max-8bb-nl100-crab")).toEqual([]);
    expect(await source.document("rail-4max-8bb-nl100-crab-jp600k")).toEqual({ id: "rail-4max-8bb-nl100-crab-jp600k" });
    expect(await source.rewardsDocuments()).toEqual([{ format: "rail-aof-rewards/1" }]);
  });

  it("shows a refusal as the view's denied state and every other code as the app's sentence", async () => {
    const refused = aofViewSource(fakeCalls(AOF_NOT_ALLOWED), words);
    for (const call of [refused.rows(), refused.document("x"), refused.rewardsDocuments()]) {
      const error = await call.catch((e: unknown) => e);
      expect(error).toBe(AOF_NOT_ALLOWED);
      expect(refused.isDenied?.(error)).toBe(true);
    }
    const offline = aofViewSource(fakeCalls("unreachable"), words);
    const error = await offline.rows().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Rail could not reach the server.");
    expect(offline.isDenied?.(error)).toBe(false);
    const odd = await aofViewSource(fakeCalls("disk full"), words)
      .document("x")
      .catch((e: unknown) => e);
    expect((odd as Error).message).toBe("disk full");
    expect(isAofRefusal(new Error(AOF_NOT_ALLOWED))).toBe(true);
    expect(isAofRefusal("signedOut")).toBe(false);
  });

  it("calls the app's commands", async () => {
    const seen: [string, Record<string, unknown>][] = [];
    setInvokeHandler((command, args) => {
      seen.push([command, args]);
      return command === "aof_view_rows" ? ROWS : command === "aof_view_rewards" ? [] : { id: args.id };
    });
    const source = aofViewSource(ipc, words);
    await source.rows();
    await source.document("rail-4max-8bb-nl100-crab-jp700k");
    await source.rewardsDocuments();
    expect(seen).toEqual([
      ["aof_view_rows", {}],
      ["aof_view_document", { id: "rail-4max-8bb-nl100-crab-jp700k" }],
      ["aof_view_rewards", {}],
    ]);
  });
});

describe("All-in or Fold section: tabs and gate", () => {
  it("opens on Tables, then the tracker's lenses", () => {
    expect([...TABS]).toEqual(["tables", "pool", "adjust", "me"]);
    expect(readTab("me")).toBe("me");
    expect(readTab("tables")).toBe("tables");
    expect(readTab("matrix")).toBeNull();
    expect(readTab(null)).toBeNull();
  });

  it("mounts the shared view only on the Tables tab, with the app's source", () => {
    const screen = read("app/src/screens/Aof.tsx");
    expect(screen).toMatch(/import \{ AofScreen \} from "@rail\/ui\/aof\/AofScreen";/);
    expect(screen.match(/<AofScreen /g)?.length).toBe(1);
    expect(screen).toMatch(/tab === "tables" \? \(\s*<TablesTab onTab=\{setTab\} \/>\s*\) : \(\s*<TrackerTab lens=\{tab\}/);
    expect(screen).toMatch(/aofViewSource\(ipc, /);
    // The tracker's `[` and `]` step through its lenses only: on Tables the view takes them.
    // (The tracker moved to the shared package for the web, AoF S4.)
    expect(read("packages/ui/aof/tracker/AofTracker.tsx")).toMatch(/setTab\(LENSES\[/);
    expect(screen).toMatch(/<AofTracker\s+source=\{aofTrackerSource\}/);
  });

  it("names the section All-in or Fold in the sidebar, in both languages", () => {
    for (const file of ["app/src/i18n/en.ts", "app/src/i18n/hr.ts"]) {
      expect(read(file)).toMatch(/\n {4}aof: "All-in or Fold",\n {4}settings: /);
    }
  });

  it("words a refusal as the app does, not as the web's admin page", () => {
    expect(read("app/src/i18n/ui.ts")).toMatch(/aof: \{ \.\.\.\(locale === "hr" \? aofUiHr : aofUiEn\), denied: dict\.aof\.notAllowed \},/);
  });

  it("keeps the whole section, Tables included, away while a poker table is open", () => {
    expect(read("app/src/lib/duringPlay.ts")).toMatch(/\n {2}aof: "charts",/);
  });

  it("gates every command behind the Tables tab like the tracker's", () => {
    const rust = read("app/src-tauri/src/aof.rs");
    for (const command of ["aof_view_rows", "aof_view_document", "aof_view_rewards"]) {
      const body = rust.slice(rust.indexOf(`pub async fn ${command}<`));
      const head = body.slice(0, body.indexOf("\n}\n"));
      expect(head, command).toMatch(/\) -> Result<[^{]+\{\n {4}allowed\(&app\)\?;/);
      expect(read("app/src-tauri/src/lib.rs"), command).toContain(`aof::${command},`);
    }
  });
});
