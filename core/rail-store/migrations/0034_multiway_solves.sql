-- rail-store schema, version 34 (2026-12-02, docs/MULTIWAY.md §5 M4): the
-- Solver tab's Multiway solver.
--
-- - A three-way solve is a `node_locks` row with `set_id = 'multiway'`
--   (`line` its `m-<hash>`, `flop` its board, `lock_json` the spot and
--   settings the app solved). Its `result` is the `RMWY` chunk, stored
--   zstd-compressed (the writer compresses a multiway row's chunk, every
--   reader of `node_lock` decompresses a blob that starts with zstd's magic;
--   no column says so). Nothing in the table's shape changes for it.
-- - `node_lock_folders.scope` takes `multiway` too: the Multiway tab's
--   folders. SQLite cannot change a CHECK, so the table is rebuilt, rows
--   kept. The copy points its own foreign key at itself until the rename
--   (a copy that pointed at `node_lock_folders` would lose its subfolders
--   to the old table's DROP, whose implicit DELETE cascades), and the
--   foreign keys are deferred to the commit, so a subfolder may be copied
--   before its parent.
-- - Still **never synced**.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE node_lock_folders_34 (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT REFERENCES node_lock_folders_34(id) ON DELETE CASCADE,
  sort REAL NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  scope TEXT NOT NULL DEFAULT 'locks' CHECK (scope IN ('locks', 'custom', 'multiway'))
);

INSERT INTO node_lock_folders_34 (id, name, parent_id, sort, created_at, updated_at, scope)
SELECT id, name, parent_id, sort, created_at, updated_at, scope FROM node_lock_folders;

DROP TABLE node_lock_folders;
ALTER TABLE node_lock_folders_34 RENAME TO node_lock_folders;
CREATE INDEX node_lock_folders_parent ON node_lock_folders(parent_id);
