/**
 * The desktop AoF tracker screen's pure helpers (AT7, design AT-B on the
 * canvas page `ideas-aoftrack`): the spots of a table size and the matrix's
 * keys (`packages/ui/aof/tracker/spots.ts`, moved from the app for the web, AoF S4), the numbers in the window's
 * language (`format.ts`), and what the screen derives from the commands'
 * answers (`model.ts`). Every figure here is made up.
 */
import { afterEach, describe, expect, it } from "vitest";

import { setLiveLocale } from "../../packages/ui/aof/tracker/live.js";

/** The window's language, as the app's `setFormatLocale` took it. */
const setFormatLocale = (locale: "en" | "hr") => setLiveLocale(locale === "hr" ? "hr-HR" : "en-GB");
import type { AofAdjust, AofMoney, AofPoolSpot, AofResults, AofSpotChange, AofStatus } from "../../app/src/lib/ipc.js";
import {
  cents,
  count,
  fixed,
  parseCents,
  parseDay,
  pct,
  per100,
  points,
  printedTime,
  signed,
  signedCents,
  todayField,
  tone,
} from "../../packages/ui/aof/tracker/format.js";
import {
  adjustRows,
  adjustSource,
  afterOf,
  chooseSize,
  chooseStake,
  FEW,
  fortuneOf,
  graphOf,
  markDigits,
  poolFigure,
  poolOrder,
  poolSpotView,
  seatAfter,
  secondsLeft,
  stakeChoices,
  stakeTier,
  tokensOf,
} from "../../packages/ui/aof/tracker/model.js";
import {
  jammers,
  lineAllIn,
  lineFold,
  lineUndo,
  matrixKey,
  orderedSpots,
  rowSpots,
  spotAtSize,
  spotParts,
  spotRows,
  toSeat,
  verbOf,
} from "../../packages/ui/aof/tracker/spots.js";

describe("AoF spots", () => {
  it("has 14 spots at 4-max and 6 three-handed, in the table's order, without the walk", () => {
    expect(orderedSpots(4)).toEqual(["", "F", "J", "FF", "JF", "FJ", "JJ", "JFF", "FJF", "FFJ", "JJF", "JFJ", "FJJ", "JJJ"]);
    expect(orderedSpots(3)).toEqual(["", "F", "J", "JF", "FJ", "JJ"]);
    expect(orderedSpots(4)).not.toContain("FFF");
    expect(orderedSpots(3)).not.toContain("FF");
  });

  it("lays the matrix out by seat to act and all-ins before it", () => {
    const rows = spotRows(4);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toEqual([[""], [], [], []]);
    expect(rows[1]).toEqual([["F"], ["J"], [], []]);
    expect(rows[2]).toEqual([["FF"], ["JF", "FJ"], ["JJ"], []]);
    expect(rows[3]).toEqual([[], ["JFF", "FJF", "FFJ"], ["JJF", "JFJ", "FJJ"], ["JJJ"]]);
    expect(rowSpots(3, 4)).toEqual(["JFF", "FJF", "FFJ", "JJF", "JFJ", "FJJ", "JJJ"]);
    expect(spotRows(3)[2]).toEqual([[], ["JF", "FJ"], ["JJ"]]);
  });

  it("names a spot's actor and the seats all in before it", () => {
    expect(jammers("JFJ")).toEqual([0, 2]);
    expect(spotParts("JFJ", 4)).toEqual({ actor: "BB", allIn: ["CO", "SB"], vs: "CO+SB" });
    expect(spotParts("", 3)).toEqual({ actor: "BTN", allIn: [], vs: "" });
    expect(spotParts("FJ", 3)).toEqual({ actor: "BB", allIn: ["SB"], vs: "SB" });
    expect(verbOf("")).toBe("jam");
    expect(verbOf("FF")).toBe("jam");
    expect(verbOf("FJ")).toBe("call");
  });

  it("builds a line by folds and all-ins, never into the walk or past the big blind", () => {
    expect(lineFold("", 4)).toBe("F");
    expect(lineFold("FF", 4)).toBeNull();
    expect(lineFold("JF", 4)).toBe("JFF");
    expect(lineAllIn("FF", 4)).toBe("FFJ");
    expect(lineAllIn("FFJ", 4)).toBeNull();
    expect(lineFold("F", 3)).toBeNull();
    expect(lineUndo("FJ")).toBe("F");
    expect(lineUndo("")).toBeNull();
  });

  it("finds the nearest spot in another seat's row", () => {
    expect(toSeat("J", 0, 4)).toBe("");
    expect(toSeat("J", 2, 4)).toBe("JF");
    expect(toSeat("FJ", 3, 4)).toBe("FJF");
    expect(toSeat("JJ", 3, 4)).toBe("JJF");
    expect(toSeat("", 3, 4)).toBe("JFF");
  });

  it("keeps the same seats when the table size changes", () => {
    expect(spotAtSize("FJ", 4, 3)).toBe("J");
    expect(spotAtSize("JJ", 3, 4)).toBe("FJJ");
    expect(spotAtSize("FFJ", 4, 3)).toBe("FJ");
    // CO has no seat three-handed: the first spot.
    expect(spotAtSize("", 4, 3)).toBe("");
    expect(spotAtSize("JFF", 4, 3)).toBe("");
  });

  it("answers the matrix's keys", () => {
    // A row's digit: its spot nearest this one; again, the row's next spot.
    expect(matrixKey("1", "J", 4, false)).toBe("");
    expect(matrixKey("2", "F", 4, false)).toBe("J");
    expect(matrixKey("2", "J", 4, false)).toBe("F");
    expect(matrixKey("2", "F", 4, true)).toBe("F");
    expect(matrixKey("4", "FF", 4, false)).toBe("JFF");
    expect(matrixKey("4", "", 3, false)).toBeNull();
    expect(matrixKey("0", "", 4, false)).toBeNull();
    // The arrows, with a bump at the edges.
    expect(matrixKey("ArrowRight", "F", 4, false)).toBe("J");
    expect(matrixKey("ArrowRight", "J", 4, false)).toBe("bump");
    expect(matrixKey("ArrowLeft", "", 4, false)).toBe("bump");
    expect(matrixKey("ArrowDown", "J", 4, false)).toBe("JF");
    expect(matrixKey("ArrowUp", "", 4, false)).toBe("bump");
    expect(matrixKey("ArrowDown", "JJJ", 4, false)).toBe("bump");
    // F / A (or J) / Backspace build the line.
    expect(matrixKey("f", "", 4, false)).toBe("F");
    expect(matrixKey("F", "", 4, false)).toBe("F");
    expect(matrixKey("a", "F", 4, false)).toBe("FJ");
    expect(matrixKey("j", "F", 4, false)).toBe("FJ");
    expect(matrixKey("f", "FF", 4, false)).toBe("bump");
    expect(matrixKey("Backspace", "FJ", 4, false)).toBe("F");
    expect(matrixKey("Backspace", "", 4, false)).toBe("bump");
    expect(matrixKey("x", "", 4, false)).toBeNull();
  });
});

describe("AoF numbers", () => {
  afterEach(() => setFormatLocale("en"));

  it("signs results, zero unsigned, in the window's language", () => {
    setFormatLocale("en");
    expect(signed(1.4, 1)).toBe("+1.4");
    expect(signed(-0.18, 2)).toMatch(/^[-−]0\.18$/);
    expect(signed(-0.001, 2)).toBe("0.00");
    expect(signed(null, 1)).toBe("—");
    expect(signed(Number.NaN, 1)).toBe("—");
    expect(fixed(1234.5, 1)).toBe("1,234.5");
    expect(count(12345)).toBe("12,345");
    expect(pct(0.471)).toBe("47%");
    expect(pct(0.4712, 1)).toBe("47.1%");
    expect(points(0.193)).toBe("+19.3");
    expect(points(null)).toBe("—");
    setFormatLocale("hr");
    expect(signed(1.4, 1)).toBe("+1,4");
    expect(signed(-0.18, 2)).toMatch(/^[-−]0,18$/);
    expect(fixed(1234.5, 1)).toBe("1.234,5");
    expect(count(12345)).toBe("12.345");
    expect(pct(0.4712, 1)).toBe("47,1%");
  });

  it("colours a figure by its sign as printed", () => {
    expect(tone(0.04, 1)).toBe("flat");
    expect(tone(0.06, 1)).toBe("up");
    expect(tone(-0.2, 1)).toBe("down");
    expect(tone(null, 1)).toBe("flat");
    expect(per100(3, 200)).toBe(1.5);
    expect(per100(3, 0)).toBeNull();
  });

  it("reads the stored wall clock as printed", () => {
    expect(printedTime(Date.UTC(2026, 0, 10, 9, 5))).toBe("09:05");
    expect(printedTime(null)).toBe("");
    expect(todayField(new Date(2026, 1, 3))).toBe("2026-02-03");
  });

  it("reads a date field's day", () => {
    expect(parseDay("2026-01-11")).toBe(Date.UTC(2026, 0, 11));
    expect(parseDay(" 2026-01-11 ")).toBe(Date.UTC(2026, 0, 11));
    expect(parseDay("2026-02-30")).toBeNull();
    expect(parseDay("11.01.2026.")).toBeNull();
    expect(parseDay("")).toBeNull();
  });

  it("reads a typed amount as cents in either notation", () => {
    expect(parseCents("12.5")).toBe(1250);
    expect(parseCents("12,50")).toBe(1250);
    expect(parseCents("$ 12")).toBe(1200);
    expect(parseCents("1.234,56")).toBe(123456);
    expect(parseCents("1,234.56")).toBe(123456);
    expect(parseCents("1.234")).toBe(123400);
    expect(parseCents("0")).toBeNull();
    expect(parseCents("-5")).toBeNull();
    expect(parseCents("12,3a")).toBeNull();
    expect(parseCents("abc")).toBeNull();
    expect(parseCents("")).toBeNull();
  });

  it("prints money with its cents always", () => {
    setFormatLocale("en");
    expect(signedCents("$", 1200)).toBe("+$12.00");
    expect(signedCents("$", -50)).toMatch(/^[-−]\$0\.50$/);
    expect(signedCents("$", 0)).toBe("$0.00");
    expect(signedCents("$", 123456)).toBe("+$1,234.56");
    expect(cents("$", 300)).toBe("$3.00");
    expect(cents("CNY ", 5)).toBe("CNY 0.05");
    setFormatLocale("hr");
    expect(signedCents("€", 1250)).toBe("+€12,50");
    expect(cents("€", 123400)).toBe("€1.234,00");
  });
});

function status(): AofStatus {
  const stake = (key: string, label: string | null, players: number, hands: number) => ({
    stake: key,
    stakeId: null,
    stakeLabel: label,
    currency: "USD",
    smallBlind: 50,
    bigBlind: 100,
    players,
    hands,
  });
  const set = (id: string, key: string | null, players: number | null, tier: string | null = null, used = true) => ({
    id,
    kind: key === null ? "rewards" : "table",
    label: id,
    stake: key,
    players,
    bytes: 1,
    updatedAt: 1,
    fetchedAt: 1,
    tier,
    used: key === null ? false : used,
  });
  return {
    hands: 0,
    decisions: 0,
    onTree: 0,
    movedAt: null,
    stakes: [stake("2/4 USD", "$2/$4", 4, 40), stake("0.5/1 USD", "$0.50/$1", 4, 300), stake("0.5/1 USD", "$0.50/$1", 3, 90), stake("0.1/0.2 USD", null, 3, 500)],
    tableSets: [
      set("a", "0.5/1 USD", 4, "Crab"),
      set("a2", "0.5/1 USD", 4, "Shark", false),
      set("b", "0.5/1 USD", 3, "Octopus"),
      set("c", "2/4 USD", 3),
      set("r", null, null),
    ],
    tablesFetchedAt: null,
    download: { running: false, endedAtMs: null, error: null },
  } as AofStatus;
}

function poolSpot(id: string, n: number, gap: number | null, differs: boolean): AofPoolSpot {
  return {
    id,
    actor: "BB",
    n,
    k: Math.round(n / 3),
    share: n > 0 ? 1 / 3 : null,
    low: n > 0 ? 0.2 : null,
    high: n > 0 ? 0.5 : null,
    ours: 0.3,
    gap,
    differs,
    p: null,
    model: null,
    modelFrom: null,
    range: null,
    table: null,
    shown: [],
  };
}

function change(id: string, gain: number, added: [string, number][], dropped: [string, number][]): AofSpotChange {
  const flip = ([cls, g]: [string, number]) => ({ class: cls, table: 0.5, best: 1, jMinusF: 0.1, gainBb100: g });
  return { id, actor: "BB", reach: 0.1, gainBb100: gain, added: added.map(flip), dropped: dropped.map(flip) };
}

function adjust(): AofAdjust {
  const hero = (seat: string, spots: AofSpotChange[]) => ({ seat, tableBb100: 1, bestBb100: 2, gainBb100: 1, noFishBb100: 0, spots });
  return {
    stake: "0.5/1 USD",
    players: 4,
    pool: {
      tableBb100: 3.1,
      bestBb100: 4.6,
      gainBb100: 1.5,
      seats: [],
      spots: [change("", 0.2, [["A9o", 0.1]], []), change("FJ", 0.9, [["A6o", 0.5]], [["K9o", 0.4]])],
      nodeEvs: [],
    },
    types: [
      {
        id: "station",
        fJam: 0.2,
        fCall: 0.6,
        noFishBb100: -0.4,
        tableBb100: 3.1,
        bestBb100: 4.6,
        gainBb100: 1.5,
        fishBb100: -20,
        fishSeats: [
          {
            seat: "BB",
            noFishBb100: 0,
            tableBb100: 1,
            bestBb100: 2,
            gainBb100: 0.13,
            fishAddsBb100: 1,
            fishBb100: -20,
            heroes: [hero("CO", [change("", 0.07, [], [["T8s", 0.07]])]), hero("SB", [change("FF", 0.03, [["Q7s", 0.03]], [])])],
          },
        ],
      },
    ],
  } as unknown as AofAdjust;
}

describe("AoF stakes", () => {
  it("offers each stake once, with its hands and tables per size", () => {
    const choices = stakeChoices(status());
    expect(choices.map((c) => c.key)).toEqual(["2/4 USD", "0.5/1 USD", "0.1/0.2 USD"]);
    const mid = choices[1];
    expect(mid).toMatchObject({ label: "$0.50/$1", hands: 390, bySize: { 3: 90, 4: 300 }, tables: { 3: true, 4: true } });
    expect(choices[0]?.tables).toEqual({ 3: true, 4: false });
    expect(choices[2]).toMatchObject({ label: "0.1/0.2 USD", tables: { 3: false, 4: false } });
  });

  it("names the tier of the table used, at the size shown, else the other size", () => {
    const [high, mid, low] = stakeChoices(status());
    if (!high || !mid || !low) throw new Error("three stakes");
    expect(mid.tier).toEqual({ 3: "Octopus", 4: "Crab" });
    expect(stakeTier(mid, 4)).toBe("Crab");
    expect(stakeTier(mid, 3)).toBe("Octopus");
    expect(stakeTier(high, 4)).toBeNull();
    expect(stakeTier(low, 3)).toBeNull();
    expect(stakeTier({ ...mid, tables: { 3: true, 4: false } }, 4)).toBe("Octopus");
  });

  it("keeps the remembered stake, else the most played with a table", () => {
    const choices = stakeChoices(status());
    expect(chooseStake(choices, "2/4 USD")?.key).toBe("2/4 USD");
    expect(chooseStake(choices, "gone")?.key).toBe("0.5/1 USD");
    expect(chooseStake(choices, null)?.key).toBe("0.5/1 USD");
    const noTables = choices.map((c) => ({ ...c, tables: { 3: false, 4: false } }));
    expect(chooseStake(noTables, null)?.key).toBe("0.1/0.2 USD");
    expect(chooseStake([], null)).toBeNull();
  });

  it("keeps the remembered size where the stake has hands", () => {
    const [high, mid, low] = stakeChoices(status());
    expect(chooseSize(mid ?? null, 3)).toBe(3);
    expect(chooseSize(high ?? null, 3)).toBe(4);
    expect(chooseSize(low ?? null, null)).toBe(3);
    expect(chooseSize(low ?? null, 4)).toBe(3);
    expect(chooseSize(null, 3)).toBe(3);
    expect(chooseSize(null, null)).toBe(4);
  });
});

describe("AoF pool", () => {
  it("drops the interval and the mark under too few chances", () => {
    const few = poolSpotView(poolSpot("J", FEW - 1, 0.2, true));
    expect(few).toMatchObject({ few: true, mark: false, low: null, high: null });
    const enough = poolSpotView(poolSpot("J", FEW, 0.2, true));
    expect(enough).toMatchObject({ few: false, mark: true, low: 0.2, high: 0.5 });
  });

  it("puts the spots that differ first, then by gap, too few and empty last", () => {
    const views = [
      poolSpotView(poolSpot("", 0, null, false)),
      poolSpotView(poolSpot("F", 5, 0.4, false)),
      poolSpotView(poolSpot("J", 40, -0.05, false)),
      poolSpotView(poolSpot("FF", 40, 0.1, true)),
      poolSpotView(poolSpot("JF", 40, -0.3, true)),
    ];
    expect(poolOrder(views).map((v) => v.id)).toEqual(["JF", "FF", "J", "F", ""]);
  });

  it("never prints a marked spot's share on its interval's edge", () => {
    const view = (ours: number, low: number, high: number, mark = true) => ({ ours, low, high, mark });
    // 30.9% beside 31.2%–59%: "31%" and "31%–59%" would touch; one decimal does not.
    expect(markDigits(view(0.309, 0.312, 0.59))).toBe(1);
    expect(markDigits(view(0.25, 0.312, 0.59))).toBe(0);
    expect(markDigits(view(0.598, 0.312, 0.596))).toBe(1);
    expect(markDigits(view(0.3121, 0.3124, 0.59))).toBe(2);
    expect(markDigits(view(0.309, 0.312, 0.59, false))).toBe(0);
    expect(markDigits(view(0.309, 0.312, 0.59), 1)).toBe(1);
    expect(markDigits({ ours: null, low: 0.2, high: 0.5, mark: true })).toBe(0);
  });
});

describe("AoF judged against the pool's best response", () => {
  it("shows no figure while it is missing, dims it while it is of older hands", () => {
    const ready = { state: "ready", computedAt: 1 } as const;
    const stale = { state: "stale", computedAt: 1 } as const;
    expect(poolFigure([ready], false)).toEqual({ show: true, stale: false, label: null });
    expect(poolFigure([ready, stale], false)).toEqual({ show: true, stale: true, label: "outOfDate" });
    expect(poolFigure([stale], true)).toEqual({ show: true, stale: true, label: "computing" });
    expect(poolFigure([ready, { state: "missing" }], false)).toEqual({ show: false, stale: false, label: "notComputed" });
    expect(poolFigure([{ state: "missing" }], true)).toEqual({ show: false, stale: false, label: "computing" });
    expect(poolFigure([ready, { state: "noTable" }], true)).toEqual({ show: false, stale: false, label: "noTable" });
    expect(poolFigure([], false).show).toBe(false);
  });
});

/** Made-up results: `fortune` entered (`null` for none) and expected, the rest zero. */
function results(after: { entered: number; expected: number }, fortune: { entries: number; entered: number | null; expected: number }): AofResults {
  const m = (cents: number): AofMoney => ({ cents, bb: cents / 100 });
  return {
    fortune: {
      perAllInBb: null,
      expected: m(fortune.expected),
      expectedLow: null,
      expectedHigh: null,
      entered: fortune.entered === null ? null : m(fortune.entered),
      entries: fortune.entries,
      outsidePeriod: 0,
    },
    afterEverything: { entered: m(after.entered), expected: m(after.expected) },
  } as unknown as AofResults;
}

describe("AoF results", () => {
  it("counts the Fortune entered when the stake has wins entered, the sessions too", () => {
    // The stake: 410 entered over 300 expected; a balance of 1000 before the Fortune.
    const stake = results({ entered: 1410, expected: 1300 }, { entries: 1, entered: 410, expected: 300 });
    // Two sessions: the win entered in the second; the first has none (0 entered, 120 expected).
    const first = results({ entered: 600, expected: 720 }, { entries: 0, entered: 0, expected: 120 });
    const second = results({ entered: 810, expected: 580 }, { entries: 1, entered: 410, expected: 180 });
    const fortune = fortuneOf(stake);
    expect(fortune).toEqual({ value: { cents: 410, bb: 4.1 }, entered: true });
    const total = afterOf(stake, fortune.entered)?.cents;
    const sum = [first, second].reduce((acc, s) => acc + (afterOf(s, fortune.entered)?.cents ?? 0), 0);
    expect(total).toBe(1410);
    expect(sum).toBe(total);
    // The session's own basis (no win entered in it) would count its expected Fortune: 1530, not 1410.
    expect((afterOf(first, fortuneOf(first).entered)?.cents ?? 0) + (afterOf(second, fortuneOf(second).entered)?.cents ?? 0)).toBe(1530);
  });

  it("counts the expected Fortune when the stake has none entered", () => {
    const stake = results({ entered: 1000, expected: 1300 }, { entries: 0, entered: 0, expected: 300 });
    const fortune = fortuneOf(stake);
    expect(fortune).toEqual({ value: { cents: 300, bb: 3 }, entered: false });
    expect(afterOf(stake, fortune.entered)?.cents).toBe(1300);
  });
});

describe("AoF adjust", () => {
  it("shows the pool's best response, or one type's changes around the fish's seat", () => {
    const result = adjust();
    const pool = adjustSource(result, "pool", "BB", 4);
    expect(pool?.head).toEqual({ kind: "pool", noFish: null, table: 3.1, best: 4.6, gain: 1.5 });
    expect([...(pool?.spots.keys() ?? [])]).toEqual(["", "FJ"]);
    expect(pool?.fishSpots.size).toBe(0);
    expect(pool?.seat).toBeNull();

    const station = adjustSource(result, "station", "BB", 4);
    expect(station?.head).toMatchObject({ kind: "fish", noFish: -0.4, gain: 1.5 });
    expect([...(station?.spots.keys() ?? [])].sort()).toEqual(["", "FF"]);
    expect([...(station?.fishSpots ?? [])]).toEqual(rowSpots(3, 4));
    expect(station?.seat).toEqual({ seat: "BB", gain: 0.13, heroes: [{ seat: "CO", gain: 1 }, { seat: "SB", gain: 1 }] });

    expect(adjustSource(result, "station", "CO", 4)?.seat).toBeNull();
    expect(adjustSource(result, "nit", "BB", 4)).toBeNull();
  });

  it("lists the changes, the largest gain first", () => {
    const pool = adjustSource(adjust(), "pool", "BB", 4);
    expect(pool && adjustRows(pool, 4).map((s) => s.id)).toEqual(["FJ", ""]);
    const tokens = tokensOf(pool?.spots.get("FJ"));
    expect(tokens).toEqual([
      { cls: "A6o", up: true, table: 0.5, best: 1, gain: 0.5 },
      { cls: "K9o", up: false, table: 0.5, best: 1, gain: 0.4 },
    ]);
    expect(tokensOf(undefined)).toEqual([]);
  });

  it("moves the fish to the next seat round the table", () => {
    expect(seatAfter("CO", 4)).toBe("BTN");
    expect(seatAfter("BB", 4)).toBe("CO");
    expect(seatAfter("BB", 3)).toBe("BTN");
  });

  it("estimates the time left from the pace since the job was first seen", () => {
    const progress = { done: 30, total: 100, queued: false };
    expect(secondsLeft(progress, null, 10_000)).toBeNull();
    expect(secondsLeft(progress, { at: 0, done: 30 }, 10_000)).toBeNull();
    expect(secondsLeft(progress, { at: 0, done: 10 }, 10_000)).toBe(35);
    expect(secondsLeft({ ...progress, queued: true }, { at: 0, done: 10 }, 10_000)).toBeNull();
    expect(secondsLeft({ done: 100, total: 100, queued: false }, { at: 0, done: 10 }, 10_000)).toBe(0);
  });
});

describe("AoF graph", () => {
  it("draws one point per hand, in big blinds and in money", () => {
    const series = {
      playedAt: [Date.UTC(2026, 0, 10, 14, 0), Date.UTC(2026, 0, 10, 14, 1), null],
      winnings: [100, -50, 250],
      allInEv: [80, 0, 200],
      showdown: [100, 100, 300],
      nonShowdown: [0, -150, -50],
    };
    const graph = graphOf(series, 100, 2);
    expect(graph.hands).toBe(3);
    expect(graph.allInEv).toEqual({ allInHands: 2 });
    expect(graph.buckets.map((b) => b.cumNetBbMilli)).toEqual([1000, -500, 2500]);
    expect(graph.buckets.map((b) => b.cumNsdBbMilli)).toEqual([0, -1500, -500]);
    expect(graph.buckets.map((b) => b.cumEvNet)).toEqual([80, 0, 200]);
    expect(graph.buckets.map((b) => b.cumHands)).toEqual([1, 2, 3]);
    expect(graph.buckets[2]?.lastPlayedAt).toBeNull();
    // The tooltip reads the stored wall clock back as printed.
    const first = graph.buckets[0]?.firstPlayedAt;
    expect(first && new Date(first).getHours()).toBe(14);
  });

  it("buckets past a thousand hands, the last bucket ending on the last hand", () => {
    const n = 2500;
    const run = Array.from({ length: n }, (_, i) => (i + 1) * 10);
    const graph = graphOf({ playedAt: run.map(() => null), winnings: run, allInEv: run, showdown: run, nonShowdown: run }, 50, 0);
    expect(graph.buckets.length).toBeLessThanOrEqual(1000);
    expect(graph.buckets.reduce((sum, b) => sum + b.hands, 0)).toBe(n);
    expect(graph.buckets.at(-1)?.cumHands).toBe(n);
    expect(graph.buckets.at(-1)?.cumNetBbMilli).toBe(Math.round((n * 10 * 1000) / 50));
    expect(graphOf({ playedAt: [], winnings: [], allInEv: [], showdown: [], nonShowdown: [] }, 100, 0).buckets).toEqual([]);
  });
});
