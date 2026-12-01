/**
 * The web's saved filters (web parity W3): the shared `SavedFiltersSource`
 * (`@rail/ui/hands/model`, the filter row's Saved line) over the account's
 * `saved_filters` (`20271130210000_saved_filters.sql`), which sync both ways
 * with the desktop app. One source for Hands and Reports (`screen`), as the
 * app's store keeps both.
 *
 * Read under RLS (live rows, by name, as the app lists them); written through
 * `put_saved_filters`: a save takes the id of the live filter with the same
 * name (the same name replaces), a delete is a tombstone. The last writer wins
 * by the client's time, so a write is never older than the row it replaces.
 */
import type { FilterScreen, SavedFilter, SavedFiltersSource } from "@rail/ui/hands/model";
import type { Json } from "./database.types";
import { requireDb, rpc } from "./client";

interface Row {
  id: string;
  name: string;
  filter: Json | null;
  updated_at: number;
}

async function rows(screen: FilterScreen): Promise<Row[]> {
  const { data, error } = await requireDb()
    .from("saved_filters")
    .select("id, name, filter, updated_at")
    .eq("screen", screen)
    .eq("deleted", false);
  if (error) throw new Error(error.message);
  // By name, ignoring case, as the app lists them (`hand_list::saved_filters`).
  return [...(data ?? [])].sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id),
  );
}

function shown(list: Row[]): SavedFilter[] {
  return list.map((row) => ({ id: row.id, name: row.name, filter: JSON.stringify(row.filter ?? {}) }));
}

/** Now, and never older than the row a write replaces. */
function stamp(replaces: Row | undefined): number {
  return Math.max(Date.now(), (replaces?.updated_at ?? 0) + 1);
}

async function put(row: Record<string, unknown>): Promise<void> {
  await rpc("put_saved_filters", { p_rows: [row] });
}

export const webSavedFilters: SavedFiltersSource = {
  async list(screen) {
    return shown(await rows(screen));
  },
  async save(name, filter, screen) {
    const trimmed = name.trim();
    const parsed = JSON.parse(filter) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("A saved filter is a JSON object.");
    }
    const same = (await rows(screen)).find((row) => row.name === trimmed);
    await put({
      id: same?.id ?? crypto.randomUUID(),
      screen,
      name: trimmed,
      filter: parsed,
      deleted: false,
      updatedAt: stamp(same),
    });
    return shown(await rows(screen));
  },
  async remove(id, screen) {
    const row = (await rows(screen)).find((candidate) => candidate.id === String(id));
    if (row) {
      await put({ id: row.id, screen, name: row.name, deleted: true, updatedAt: stamp(row) });
    }
    return shown(await rows(screen));
  },
};
