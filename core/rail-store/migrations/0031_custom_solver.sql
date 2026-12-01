-- rail-store schema, version 31 (2026-11-30, docs/CUSTOM-SOLVER.md): the
-- Solver tab's Custom solver.
--
-- - A custom solve is a `node_locks` row on the spot `custom/c-<hash>/<flop>`
--   (`set_id = 'custom'`), its lock set carrying the user's spot; the locks
--   made on it are its children, as locks on locks (§7.4).
-- - `node_lock_folders.scope`: which tree a folder belongs to, `locks` (My
--   nodelocks) or `custom` (Custom solver). Existing folders are My
--   nodelocks'.
-- - `range_presets`: ranges the user saved to use again, 1,326 weights each
--   (a JSON array, `combos.ts` order). A new store has none.
-- - Still **never synced**.

ALTER TABLE node_lock_folders ADD COLUMN scope TEXT NOT NULL DEFAULT 'locks'
  CHECK (scope IN ('locks', 'custom'));

CREATE TABLE range_presets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  weights TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX range_presets_name ON range_presets(name);
