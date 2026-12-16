/**
 * The desktop app's Hands screen filter (`app/src/screens/hands/filter.ts`,
 * R2.7a): what the store is asked for, the date presets as UTC instants of
 * local days, and saved filters read back whatever they hold; (R2.7c) the
 * player filter of "hands with this player", the hand-off from the Players
 * screen, and the Players screen's route parameter. Pure TypeScript, so it
 * runs here; the app has no test runner of its own.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  EMPTY_FILTER,
  activeGroups,
  dateRange,
  fromSaved,
  ordered,
  periodOf,
  requestFilter,
  takeRequestedFilter,
  toQuery,
  toSaved,
  typedPeriods,
  type FilterState,
} from "../../app/src/screens/hands/filter.js";
import { parsePlayerParam, playerParam } from "../../app/src/screens/players/param.js";
import { statPickOf } from "../../packages/ui/reports/definitions.js";
import type { StatDefinition } from "../../web/src/lib/stats/display.js";

const NOW = new Date(2026, 9, 14, 15, 30); // local time, 14 Oct 2026 15:30

describe("Hands filter", () => {
  it("asks for the hero's hand as typed, narrowed by the grid", () => {
    const ask = (heroCards: string, heroRange: string[] = []) => {
      const query = toQuery({ ...EMPTY_FILTER, heroCards, heroRange }, NOW);
      return { classes: query.heroHandClasses, cards: query.heroCards };
    };
    expect(ask("")).toEqual({ classes: undefined, cards: undefined });
    expect(ask("AKss")).toEqual({ classes: ["AKs"], cards: undefined });
    expect(ask("AdAs")).toEqual({ classes: undefined, cards: ["Ad", "As"] });
    expect(ask("AdKx")).toEqual({ classes: ["AKs", "AKo"], cards: ["Ad"] });
    expect(ask("QQ+", ["AA", "AKs"])).toEqual({ classes: ["AA"], cards: undefined });
    expect(ask("", ["AA", "AKs"])).toEqual({ classes: ["AA", "AKs"], cards: undefined });
    // Typed and picked with nothing in common, or junk: no hand, not every hand.
    expect(ask("KK", ["AA"])).toEqual({ classes: ["__no_match__"], cards: undefined });
    expect(ask("asdf")).toEqual({ classes: ["__no_match__"], cards: undefined });
  });

  it("asks for everything when nothing is set", () => {
    const query = toQuery(EMPTY_FILTER, NOW);
    expect(query.from).toBeNull();
    expect(query.to).toBeNull();
    expect(query.positions).toEqual([]);
    expect(query.allIn).toBeNull();
    expect(activeGroups(EMPTY_FILTER)).toBe(0);
  });

  it("turns date presets into local days as instants", () => {
    const at = (preset: FilterState["date"]) => dateRange({ ...EMPTY_FILTER, date: preset }, NOW);
    expect(at("today")).toEqual({ from: new Date(2026, 9, 14).toISOString(), to: null });
    expect(at("week")).toEqual({ from: new Date(2026, 9, 8).toISOString(), to: null });
    expect(at("month")).toEqual({ from: new Date(2026, 8, 15).toISOString(), to: null });
    expect(at("year").from).toBe(new Date(2025, 9, 15).toISOString());
    // The calendar ones (#418): the week from Monday, the month and the year so far.
    expect(at("thisWeek")).toEqual({ from: new Date(2026, 9, 12).toISOString(), to: null });
    expect(dateRange({ ...EMPTY_FILTER, date: "thisWeek" }, new Date(2026, 9, 18, 9)).from).toBe(new Date(2026, 9, 12).toISOString());
    expect(dateRange({ ...EMPTY_FILTER, date: "thisWeek" }, new Date(2026, 9, 12, 9)).from).toBe(new Date(2026, 9, 12).toISOString());
    expect(at("thisMonth")).toEqual({ from: new Date(2026, 9, 1).toISOString(), to: null });
    expect(at("thisYear")).toEqual({ from: new Date(2026, 0, 1).toISOString(), to: null });
    expect(fromSaved('{"date":"thisMonth"}')?.date).toBe("thisMonth");
    // A custom range includes its last day.
    const custom = dateRange({ ...EMPTY_FILTER, date: "custom", dateFrom: "2026-01-31", dateTo: "2026-02-28" }, NOW);
    expect(custom).toEqual({ from: new Date(2026, 0, 31).toISOString(), to: new Date(2026, 2, 1).toISOString() });
    // Half a range, or a malformed day, is that bound left open.
    expect(dateRange({ ...EMPTY_FILTER, date: "custom", dateFrom: "", dateTo: "2026-2-1" }, NOW)).toEqual({
      from: null,
      to: null,
    });
  });

  it("reads a typed year or month as that calendar range (#418)", () => {
    const ranges = (query: string, locales: string[] = []) => typedPeriods(query, NOW, locales).map((p) => `${p.from}..${p.to}`);
    expect(ranges("2025")).toEqual(["2025-01-01..2025-12-31"]);
    expect(ranges("2025-03")).toEqual(["2025-03-01..2025-03-31"]);
    expect(ranges("2/2024")).toEqual(["2024-02-01..2024-02-29"]);
    expect(ranges("march 2025")).toEqual(["2025-03-01..2025-03-31"]);
    expect(ranges("2025 Sept")).toEqual(["2025-09-01..2025-09-30"]);
    // A month alone is its latest: March this year, November last year.
    expect(ranges("mar")).toEqual(["2026-03-01..2026-03-31"]);
    expect(ranges("november")).toEqual(["2025-11-01..2025-11-30"]);
    expect(ranges("ju")).toEqual([]);
    expect(ranges("ozujak", ["hr"])).toEqual(["2026-03-01..2026-03-31"]);
    expect(ranges("Ožujak 2024", ["hr"])).toEqual(["2024-03-01..2024-03-31"]);
    // Not a period: a lone number, a part of a year, a year to come, words.
    expect(ranges("3")).toEqual([]);
    expect(ranges("202")).toEqual([]);
    expect(ranges("2031")).toEqual([]);
    expect(ranges("3bet")).toEqual([]);
    expect(ranges("btn")).toEqual([]);
    expect(periodOf("2025-03-01", "2025-03-31")).toMatchObject({ year: 2025, month: 2 });
    expect(periodOf("2025-01-01", "2025-12-31")).toMatchObject({ year: 2025, month: null });
    expect(periodOf("2025-03-01", "2025-03-30")).toBeNull();
    expect(periodOf("2025-03-02", "2025-03-31")).toBeNull();
  });

  it("writes instants the store compares with PHF's played_at", () => {
    const { from } = toQuery({ ...EMPTY_FILTER, date: "today" }, NOW);
    expect(from).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("round-trips a saved filter and survives a damaged one", () => {
    const filter: FilterState = {
      ...EMPTY_FILTER,
      positions: ["BTN", "CO"],
      stakes: ["USD:200"],
      allIn: true,
      hasNote: false,
      tags: ["river spot"],
      date: "week",
    };
    // All-in is no longer a filter (2026-11-05): a saved one reads back without it.
    expect(fromSaved(toSaved(filter))).toEqual({ ...filter, allIn: null });
    expect(activeGroups(filter)).toBe(6);
    expect(fromSaved("not json")).toBeNull();
    expect(fromSaved("[1,2]")).toEqual(EMPTY_FILTER);
    expect(fromSaved('{"positions":"BTN","allIn":"yes","date":"someday","tags":["a",3]}')).toEqual({
      ...EMPTY_FILTER,
      tags: ["a"],
    });
  });

  it("orders chips by the table, the unknown after them", () => {
    const values = ["SB", "zz", "BTN", "UTG", "aa"].map((value) => ({ value }));
    expect(ordered(values, ["UTG", "BTN", "SB"]).map((v) => v.value)).toEqual(["UTG", "BTN", "SB", "aa", "zz"]);
  });

  it("narrows to a player: counted, asked for, saved, handed over once", () => {
    const player = { site: "pokerstars", player: "Made Up: 7" };
    const filter: FilterState = { ...EMPTY_FILTER, player };
    expect(activeGroups(filter)).toBe(1);
    expect(toQuery(filter, NOW).player).toEqual(player);
    expect(toQuery(EMPTY_FILTER, NOW).player).toBeNull();
    expect(fromSaved(toSaved(filter))).toEqual(filter);
    expect(fromSaved('{"player":{"site":"pokerstars","player":""}}')).toEqual(EMPTY_FILTER);
    expect(fromSaved('{"player":{"site":3,"player":"x"}}')).toEqual(EMPTY_FILTER);
    expect(fromSaved('{"player":"x"}')).toEqual(EMPTY_FILTER);
    expect(takeRequestedFilter()).toBeNull();
    requestFilter(filter);
    expect(takeRequestedFilter()).toEqual(filter);
    expect(takeRequestedFilter()).toBeNull();
  });

  it("opens a player's own hands: counted, asked for only when set, saved", () => {
    const subject = { site: "weplay", player: "Made Up: 8" };
    const filter: FilterState = { ...EMPTY_FILTER, subject, positions: ["BTN"] };
    expect(activeGroups(filter)).toBe(2);
    expect(toQuery(filter, NOW).subject).toEqual(subject);
    expect(toQuery(EMPTY_FILTER, NOW)).not.toHaveProperty("subject");
    expect(fromSaved(toSaved(filter))).toEqual(filter);
    expect(fromSaved('{"subject":{"site":"weplay","player":""}}')).toEqual(EMPTY_FILTER);
    expect(fromSaved('{"subject":"x"}')).toEqual(EMPTY_FILTER);
  });
});

describe("A statistic's hands (Reports' cells, 2026-12-15)", () => {
  const definitions = (
    JSON.parse(readFileSync(join(__dirname, "../../config/stats/standard.json"), "utf8")) as { stats: StatDefinition[] }
  ).stats;
  const pick = (id: string) => {
    const definition = definitions.find((d) => d.id === id);
    if (!definition) throw new Error(id);
    return statPickOf(definition, "en");
  };

  it("reads a percentage's chance and taking, a ratio's sample, and nothing from money", () => {
    expect(pick("rfi")).toEqual({ id: "rfi", label: "RFI", chance: ["rfi_opp"], taken: ["rfi"], took: false });
    expect(pick("call_three_bet")).toMatchObject({ chance: ["fold_to_three_bet_opp"], taken: ["call_three_bet"] });
    expect(pick("saw_flop")).toMatchObject({ chance: ["hands"], taken: ["flop_seen"] });
    expect(pick("aggression_frequency_flop")).toMatchObject({
      chance: ["bet_flop", "raise_flop", "call_flop", "fold_flop"],
      taken: ["bet_flop", "raise_flop"],
    });
    expect(pick("aggression_factor_flop")).toMatchObject({ chance: ["bet_flop", "raise_flop", "call_flop"], taken: null });
    expect(pick("bb_per_100")).toBeNull();
    expect(pick("net_bb")).toBeNull();
    expect(pick("hands")).toBeNull();
    // Every percentage of the shipped set has both.
    for (const definition of definitions.filter((d) => d.formula.startsWith("pct("))) {
      const got = statPickOf(definition, "en");
      expect(got?.chance.length, definition.id).toBeGreaterThan(0);
      expect(got?.taken?.length, definition.id).toBeGreaterThan(0);
    }
  });

  it("asks for its counters as one more group of actions; counted and saved", () => {
    const stat = pick("rfi");
    if (!stat) throw new Error("rfi");
    const filter: FilterState = { ...EMPTY_FILTER, positions: ["UTG+1"], preflopDid: ["open"], stat };
    expect(activeGroups(filter)).toBe(3);
    expect(toQuery(filter, NOW).acts).toEqual([["open"], ["c:rfi_opp"]]);
    expect(toQuery({ ...filter, stat: { ...stat, took: true } }, NOW).acts).toEqual([["open"], ["c:rfi"]]);
    expect(toQuery(EMPTY_FILTER, NOW).acts).toBeUndefined();
    expect(fromSaved(toSaved(filter))).toEqual(filter);
    // A ratio has no taking: "took" reads back off.
    expect(fromSaved('{"stat":{"id":"af","label":"AF","chance":["bet_flop"],"taken":null,"took":true}}')?.stat).toEqual({
      id: "af",
      label: "AF",
      chance: ["bet_flop"],
      taken: null,
      took: false,
    });
    for (const damaged of ['{"stat":"rfi"}', '{"stat":{"id":"rfi","chance":[]}}', '{"stat":{"id":"x","chance":["a b"]}}']) {
      expect(fromSaved(damaged)?.stat, damaged).toBeNull();
    }
  });
});

describe("Players route parameter", () => {
  it("is the site key, a colon, and the name (which may hold colons)", () => {
    expect(parsePlayerParam(playerParam("pokerstars", "a:b c"))).toEqual({ site: "pokerstars", player: "a:b c" });
    expect(parsePlayerParam(null)).toBeNull();
    expect(parsePlayerParam("pokerstars")).toBeNull();
    expect(parsePlayerParam(":name")).toBeNull();
    expect(parsePlayerParam("pokerstars:")).toBeNull();
  });
});
