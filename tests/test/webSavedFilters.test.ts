/**
 * The web's saved filters (web parity W3, `web/src/lib/db/savedFilters.ts`):
 * listed by name as the app lists them, the filter as the bar's JSON; a save
 * of a name already saved replaces that filter (its id, never older than it),
 * a delete is a tombstone with the row's name - both through
 * `put_saved_filters`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
let stored: { id: string; name: string; filter: unknown; updated_at: number }[] = [];
const asked: unknown[][] = [];

function builder() {
  const chain = {
    select: (...args: unknown[]) => (asked.push(["select", ...args]), chain),
    eq: (...args: unknown[]) => (asked.push(["eq", ...args]), chain),
    then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
      Promise.resolve({ data: stored.map((row) => ({ ...row })), error: null }).then(resolve),
  };
  return chain;
}

vi.mock("../../web/src/lib/db/client.js", () => ({
  rpc: (...args: unknown[]) => rpc(...args),
  requireDb: () => ({ from: (table: string) => (asked.push(["from", table]), builder()) }),
}));

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue([]);
  asked.length = 0;
  stored = [
    { id: "b", name: "btn 3bet", filter: { positions: ["BTN"] }, updated_at: 1_000 },
    { id: "a", name: "All in", filter: { allIn: true }, updated_at: 4_102_444_800_000 },
  ];
});

describe("the web's saved filters", () => {
  it("lists a screen's live filters by name, ignoring case, the filter as JSON", async () => {
    const { webSavedFilters } = await import("../../web/src/lib/db/savedFilters.js");
    const list = await webSavedFilters.list("reports");
    expect(list).toEqual([
      { id: "a", name: "All in", filter: JSON.stringify({ allIn: true }) },
      { id: "b", name: "btn 3bet", filter: JSON.stringify({ positions: ["BTN"] }) },
    ]);
    expect(asked).toContainEqual(["from", "saved_filters"]);
    expect(asked).toContainEqual(["eq", "screen", "reports"]);
    expect(asked).toContainEqual(["eq", "deleted", false]);
  });

  it("replaces a filter of the same name, never older than it", async () => {
    const { webSavedFilters } = await import("../../web/src/lib/db/savedFilters.js");
    await webSavedFilters.save(" All in ", JSON.stringify({ allIn: true, sizes: ["6max"] }), "hands");
    const [fn, args] = rpc.mock.calls[0] as [string, { p_rows: Record<string, unknown>[] }];
    expect(fn).toBe("put_saved_filters");
    expect(args.p_rows).toEqual([
      {
        id: "a",
        screen: "hands",
        name: "All in",
        filter: { allIn: true, sizes: ["6max"] },
        deleted: false,
        updatedAt: 4_102_444_800_001,
      },
    ]);
  });

  it("saves a new name under a new id, and deletes as a tombstone with the name", async () => {
    const { webSavedFilters } = await import("../../web/src/lib/db/savedFilters.js");
    await webSavedFilters.save("Sb vs bb", "{}", "hands");
    const saved = (rpc.mock.calls[0] as [string, { p_rows: Record<string, unknown>[] }])[1].p_rows[0];
    expect(saved?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(saved?.id).not.toBe("a");
    await webSavedFilters.remove("b", "hands");
    const removed = (rpc.mock.calls[1] as [string, { p_rows: Record<string, unknown>[] }])[1].p_rows[0];
    expect(removed).toMatchObject({ id: "b", screen: "hands", name: "btn 3bet", deleted: true });
    expect(removed).not.toHaveProperty("filter");
  });
});
