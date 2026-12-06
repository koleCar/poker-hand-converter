/**
 * Where the AoF view's documents come from (`AofScreen`): the surface's own
 * client. The web reads `aof_tables` under its RLS
 * (`web/src/lib/db/aof.ts`, `aofSource`); the desktop app reads what it
 * keeps of them through its commands (`app/src/lib/aofSource.ts`,
 * `aofViewSource`).
 *
 * A source that may refuse the caller (no admin) says so through
 * `isDenied`, and the view shows "Admins only" instead of the error. A source
 * that returns no rows at all is treated the same way: under RLS that is what
 * anyone but an admin gets.
 */

import type { AofRow } from "./document";

export interface AofSource {
  /** Every row, newest first, without the documents (`readRow` builds one from a query's row). */
  rows(): Promise<AofRow[]>;
  /** One document as stored; null when the row is gone (or the caller may not read it). */
  document(id: string): Promise<unknown>;
  /** Every rewards document, as stored, newest first (they are small). */
  rewardsDocuments(): Promise<unknown[]>;
  /** Whether an error is the source refusing the caller ("Admins only"); none: never. */
  isDenied?(error: unknown): boolean;
}
