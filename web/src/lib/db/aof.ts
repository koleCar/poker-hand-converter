/**
 * All-in or Fold for the admin page (`/admin/aof`): the rows and documents
 * of `aof_tables` (`20271205090000_aof_tables.sql`), read under its RLS, as
 * the shared view's source (`@rail/ui/aof/source`). An admin gets every row,
 * anyone else none, and the view shows "Admins only" then. The documents'
 * types and readers are the shared package's (`@rail/ui/aof/document`).
 */

import { readRow, type AofRow } from "@rail/ui/aof/document";
import type { AofSource } from "@rail/ui/aof/source";
import { isAdminRefusal } from "./admin";
import { requireDb } from "./client";

/** Every row, newest first, without the documents (a table set's size only). An empty list for anyone but an admin. */
export async function aofRows(): Promise<AofRow[]> {
  const { data, error } = await requireDb()
    .from("aof_tables")
    .select(
      "id, kind, label, updated_at, players:data->game->players, source:data->>source, stake:data->game->stake, grid:data->jackpotGrid",
    )
    .order("updated_at", { ascending: false })
    .order("id");
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data ?? []).flatMap((row) => readRow(row) ?? []);
}

/** One document as stored; null when the row is gone (or the caller may not read it). */
export async function aofDocument(id: string): Promise<unknown> {
  const { data, error } = await requireDb().from("aof_tables").select("data").eq("id", id).maybeSingle();
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data?.data ?? null;
}

/** Every rewards document, as stored (they are small). */
export async function aofRewardsDocuments(): Promise<unknown[]> {
  const { data, error } = await requireDb()
    .from("aof_tables")
    .select("data")
    .eq("kind", "rewards")
    .order("updated_at", { ascending: false })
    .order("id");
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return (data ?? []).map((row) => row.data);
}

/** The shared AoF view's source on the web: `aof_tables` under RLS; a refusal is "Admins only". */
export const aofSource: AofSource = {
  rows: aofRows,
  document: aofDocument,
  rewardsDocuments: aofRewardsDocuments,
  isDenied: isAdminRefusal,
};
