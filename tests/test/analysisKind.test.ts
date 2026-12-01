/**
 * One kind of game on the web's Analysis screens (the owner's rule,
 * 2026-11-04: cash and tournament hands are never combined in a view): the
 * address's `kind`, Top leaks' address (the app's `?period=all`, plus the
 * kind the web has no sidebar for) and the trainer's drills.
 */
import { describe, expect, it } from "vitest";

import { parseKind } from "../../web/src/components/analysis/analysisKind";
import { backFromTopLeaks, parseTopLeaksQuery, topLeaksQuery } from "../../web/src/components/analysis/leaks/topLeaksQuery";
import { parseTrainState, trainQuery } from "../../web/src/components/analysis/train/trainState";

describe("the address's kind", () => {
  it("reads cash or tournament, nothing else", () => {
    expect(parseKind({ kind: "cash" })).toBe("cash");
    expect(parseKind(new URLSearchParams("kind=tournament"))).toBe("tournament");
    expect(parseKind({ kind: "chips" })).toBeNull();
    expect(parseKind({})).toBeNull();
  });
});

describe("Top leaks", () => {
  it("opens on the last 30 days; `period=all` is all time, as in the desktop app", () => {
    expect(parseTopLeaksQuery({})).toEqual({ period: "30d", kind: null });
    expect(parseTopLeaksQuery({ period: "all", kind: "tournament" })).toEqual({ period: "all", kind: "tournament" });
    expect(parseTopLeaksQuery(new URLSearchParams("period=7d&kind=chips"))).toEqual({ period: "30d", kind: null });
  });

  it("writes the default view as no query, and round-trips", () => {
    expect(topLeaksQuery({ period: "30d", kind: null })).toBe("");
    const address = { period: "all", kind: "cash" } as const;
    expect(topLeaksQuery(address)).toBe("period=all&kind=cash");
    expect(parseTopLeaksQuery(new URLSearchParams(topLeaksQuery(address)))).toEqual(address);
  });

  it("a hand opened from it knows its way back", () => {
    expect(backFromTopLeaks({ period: "30d", kind: null })).toBe("from=leaks");
    const back = backFromTopLeaks({ period: "all", kind: "tournament" });
    expect(back).toBe("from=leaks&period=all&kind=tournament");
    expect(parseTopLeaksQuery(new URLSearchParams(`t=a4&${back}`))).toEqual({ period: "all", kind: "tournament" });
  });
});

describe("the trainer's drills", () => {
  it("keep the kind in the drills' address only", () => {
    const drills = parseTrainState({ mode: "drills", kind: "tournament" });
    expect(drills.kind).toBe("tournament");
    expect(trainQuery(drills)).toBe("mode=drills&kind=tournament");
    expect(trainQuery({ ...drills, mode: "preflop" })).not.toContain("kind");
  });
});
