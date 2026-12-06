/**
 * (All-in or Fold, the Tables tab) The shared view's source in the desktop
 * app (`@rail/ui/aof/source`'s `AofSource`, the web's is `aofSource` in
 * `web/src/lib/db/aof.ts`): the app's own commands over what it keeps of
 * `aof_tables` (`app/src-tauri/src/aof.rs`):
 *
 *   - `rows()`: `aof_view_rows`, the kept table sets and rewards summaries
 *     and the jackpot grid's points listed, newest first, read as the web
 *     reads its rows (`readRow`); the first time it waits for a download;
 *   - `document(id)`: `aof_view_document`, from the store (a jackpot grid's
 *     point fetched the first time and kept, so it works offline);
 *   - `rewardsDocuments()`: `aof_view_rewards`;
 *   - `isDenied`: the commands' refusal (`notAllowed`), which the view shows
 *     as its denied state. Any other error code becomes the app's sentence
 *     for it (`words`), shown with the view's retry.
 *
 * Built once per language (`useMemo`): the view wants a stable object.
 */
import { readRow, type AofRow } from "@rail/ui/aof/document";
import type { AofSource } from "@rail/ui/aof/source";

import { AOF_NOT_ALLOWED, errorText, type AofViewRow } from "./ipc";

/** The commands the source calls (`ipc`'s, or a test's). */
export interface AofViewCalls {
  aofViewRows(): Promise<AofViewRow[]>;
  aofViewDocument(id: string): Promise<unknown>;
  aofViewRewards(): Promise<unknown[]>;
}

/** A row from `aof_view_rows` as the view's `AofRow`; null for a kind the view does not know. */
export function viewRow(row: AofViewRow): AofRow | null {
  return readRow({
    id: row.id,
    kind: row.kind,
    label: row.label,
    updated_at: row.updatedAt,
    players: row.players,
    source: row.source,
    stake: row.stake,
    grid: row.grid,
  });
}

/** Whether an error is the commands refusing an account without AoF access. */
export function isAofRefusal(error: unknown): boolean {
  return errorText(error) === AOF_NOT_ALLOWED;
}

/**
 * The source over `calls`. `words` turns an error code (`signedOut`,
 * `unreachable`, ...) into a sentence; `null` keeps the code's own text. A
 * refusal stays as it came, for `isDenied`.
 */
export function aofViewSource(calls: AofViewCalls, words: (code: string) => string | null): AofSource {
  const said = (error: unknown): never => {
    if (isAofRefusal(error)) throw error;
    const code = errorText(error);
    throw new Error(words(code) ?? code);
  };
  return {
    rows: () => calls.aofViewRows().then((rows) => rows.flatMap((row) => viewRow(row) ?? []), said),
    document: (id) => calls.aofViewDocument(id).catch(said),
    rewardsDocuments: () => calls.aofViewRewards().catch(said),
    isDenied: isAofRefusal,
  };
}
