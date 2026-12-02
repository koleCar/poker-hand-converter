/**
 * Three-way spots for the multiway engine's benchmark (`core/rail-solver`,
 * `examples/bench_multi.rs`, docs/MULTIWAY.md §5 M2): each seat's preflop
 * range as the 6-max 100bb chart set plays the line, the pot and the stack at
 * the flop. Written to `core/rail-solver/tests/fixtures/multiway-<name>.json`
 * by `npm run solver:fixtures` (seconds: no solving).
 *
 * `walkRanges` reads two seats; the preflop range of each seat is what it
 * reads first (`preflopRangeOf`), so it is called once per seat here.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { preflopRangeOf } from "../../../web/src/lib/analysis/rangeWalk.js";
import { rakeOf } from "../../../web/src/lib/analysis/river.js";
import { loadCharts } from "../../../web/src/lib/charts/index.js";
import { buildContext } from "../../../web/src/lib/stats/context.js";
import { scriptHand, scriptMoney, seatOf, SCRIPT_POSITIONS, type HandScript, type ScriptPosition } from "../../../web/src/lib/training/handText.js";
import { lineActs } from "../../../web/src/lib/training/preflop.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const OUT = join(ROOT, "core/rail-solver/tests/fixtures");
const SET = "nlhe-cash-6max-100bb";

/** Postflop order of the 6-max seats. */
const POSTFLOP: readonly ScriptPosition[] = ["SB", "BB", "UTG", "HJ", "CO", "BTN"];

const SPOTS = [
  { name: "utg-btn-bb-srp", line: "rffcfc", note: "UTG opens, BTN calls, BB calls" },
  { name: "co-btn-bb-srp", line: "ffrcfc", note: "CO opens, BTN calls, BB calls" },
  { name: "co-btn-bb-3bp", line: "ffrcfrcc", note: "CO opens, BTN calls, BB 3-bets, CO and BTN call" },
];

describe("multiway fixtures", () => {
  const charts = loadCharts(JSON.parse(readFileSync(join(ROOT, "web/src/lib/charts/data", `${SET}.json`), "utf8")));
  for (const spot of SPOTS) {
    it(spot.name, () => {
      const preflop = lineActs(charts, spot.line);
      const folded = new Set(preflop.filter((a) => a.type === "fold").map((a) => a.position));
      const players = POSTFLOP.filter((p) => SCRIPT_POSITIONS.includes(p) && !folded.has(p));
      expect(players).toHaveLength(3);
      const script: HandScript = {
        id: `MW${spot.name.replace(/[^a-z0-9]/gi, "")}`,
        hero: players[0],
        heroCards: null,
        stackBb: charts.game.stackBb,
        preflop,
        board: ["2c", "3d", "4h"],
        flop: [{ position: players[0], type: "check" }],
      };
      const hand = scriptHand(script);
      const context = buildContext(hand);
      const cut = hand.actions.find((a) => a.street !== "preflop" && a.street !== "showdown")?.index ?? Number.MAX_SAFE_INTEGER;
      const ranges = players.map((p) => {
        const r = preflopRangeOf(hand, context, seatOf(p), cut, charts);
        if (!r) throw new Error(`${spot.name}: no range for ${p}`);
        expect(r.source).toBe("chart");
        return Array.from(r.range, (w) => Math.round(w * 1e6) / 1e6);
      });
      const money = scriptMoney({ ...script, flop: [] });
      const pot = money.streetPot.flop ?? 0;
      const behind = money.streetBehind.flop ?? {};
      const stack = Math.min(...players.map((p) => behind[p] ?? 0));
      const rake = rakeOf(charts);
      mkdirSync(OUT, { recursive: true });
      writeFileSync(
        join(OUT, `multiway-${spot.name}.json`),
        `${JSON.stringify({ name: spot.name, set: SET, line: spot.line, note: spot.note, players, pot, stack, rake: { percent: rake.percent, cap: rake.cap }, ranges })}\n`,
      );
    });
  }
});
