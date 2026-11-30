-- rail-store schema, version 33 (docs/WEB-PARITY.md phase 2, S1): a hand's
-- tags and note, and the saved filters, sync two ways with the account
-- (Supabase `20271130200000_hand_annotations.sql`,
-- `20271130210000_saved_filters.sql`), built like the HUD's layouts (15).
--
-- The three tables of version 7 are rebuilt (their CHECKs change), rows
-- kept:
--
-- - `updated_at` (ms since the epoch, this computer's clock; the server
--   compares it): **last writer wins**. A local write stamps
--   `max(now, the row's updated_at + 1)`, so it is newer than anything this
--   computer has seen of the row.
-- - `dirty`: 1 written here since the last sync (the app's writes set it;
--   a push that saw the row unchanged clears it), 2 refused by the server
--   (out of its bounds, or the account full) and parked until the row is
--   written again or the user asks "Sync now". A pulled row is written
--   clean.
-- - `deleted`: a tombstone. Taking a tag off, blanking a note or deleting
--   a filter keeps the row, `deleted = 1` (`note` / `filter` NULL), until
--   the push has sent it; then it goes. **Every reader filters
--   `deleted = 0`.**
-- - `saved_filters.uuid`: the filter's id on the server (a v4 uuid, made
--   here or there); `id` stays the app's local id. One live filter per
--   (screen, name): the unique index now leaves tombstones out.
--
-- The pull cursors are `kv` rows, per account (`sync.marks.<user id>`,
-- `sync.filters.<user id>`). Every row of an older store starts dirty, so
-- the first sync uploads every existing mark (the server keeps the newer
-- of two).
--
-- Rerunnable on the new shape (the tests step stores back by version
-- without knowing these tables changed): the copies read only columns both
-- shapes have, and live rows only.

CREATE TABLE hand_notes_33 (
  hand_key   TEXT    NOT NULL PRIMARY KEY,
  -- NULL on a tombstone
  note       TEXT    CHECK (note IS NULL OR note <> ''),
  updated_at INTEGER NOT NULL,
  dirty      INTEGER NOT NULL DEFAULT 1 CHECK (dirty IN (0, 1, 2)),
  deleted    INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  CHECK (deleted = (note IS NULL))
) STRICT, WITHOUT ROWID;

-- A time the server takes (2020 up to now), else now.
INSERT INTO hand_notes_33 (hand_key, note, updated_at, dirty, deleted)
SELECT hand_key, note,
       CASE WHEN updated_at BETWEEN 1577836800000
                                AND CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            THEN updated_at
            ELSE CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) END,
       1, 0
  FROM hand_notes
 WHERE note IS NOT NULL;

DROP TABLE hand_notes;
ALTER TABLE hand_notes_33 RENAME TO hand_notes;

-- The push's read.
CREATE INDEX hand_notes_dirty_idx ON hand_notes (hand_key) WHERE dirty = 1;

CREATE TABLE hand_tags_33 (
  hand_key   TEXT    NOT NULL,
  tag        TEXT    NOT NULL CHECK (tag <> ''),
  -- when the tag was put on (the nightly queue's order); kept by a pull
  -- that only moves `updated_at`
  added_at   INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  dirty      INTEGER NOT NULL DEFAULT 1 CHECK (dirty IN (0, 1, 2)),
  deleted    INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  PRIMARY KEY (hand_key, tag)
) STRICT, WITHOUT ROWID;

INSERT INTO hand_tags_33 (hand_key, tag, added_at, updated_at, dirty, deleted)
SELECT hand_key, tag, added_at,
       CASE WHEN added_at BETWEEN 1577836800000
                              AND CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            THEN added_at
            ELSE CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) END,
       1, 0
  FROM hand_tags;

DROP TABLE hand_tags;
ALTER TABLE hand_tags_33 RENAME TO hand_tags;

-- The hands of a tag (the list's tag filter), and the tags in use: live
-- rows only.
CREATE INDEX hand_tags_tag_idx ON hand_tags (tag, hand_key) WHERE deleted = 0;
CREATE INDEX hand_tags_dirty_idx ON hand_tags (hand_key, tag) WHERE dirty = 1;

CREATE TABLE saved_filters_33 (
  id         INTEGER NOT NULL PRIMARY KEY,
  -- the server's id (a v4 uuid)
  uuid       TEXT    NOT NULL UNIQUE CHECK (length(uuid) = 36),
  -- 'hands' or 'reports'
  screen     TEXT    NOT NULL,
  name       TEXT    NOT NULL CHECK (name <> ''),
  -- the filter as JSON; NULL on a tombstone
  filter     TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  dirty      INTEGER NOT NULL DEFAULT 1 CHECK (dirty IN (0, 1, 2)),
  deleted    INTEGER NOT NULL DEFAULT 0 CHECK (deleted IN (0, 1)),
  CHECK (deleted = (filter IS NULL))
) STRICT;

INSERT INTO saved_filters_33 (id, uuid, screen, name, filter, created_at, updated_at, dirty, deleted)
SELECT id,
       lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4'
         || substr(lower(hex(randomblob(2))), 2) || '-'
         || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(lower(hex(randomblob(2))), 2)
         || '-' || lower(hex(randomblob(6))),
       screen, name, filter, created_at,
       CASE WHEN created_at BETWEEN 1577836800000
                                AND CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            THEN created_at
            ELSE CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) END,
       1, 0
  FROM saved_filters
 WHERE filter IS NOT NULL;

DROP TABLE saved_filters;
ALTER TABLE saved_filters_33 RENAME TO saved_filters;

-- One live filter per screen and name (saving under a name replaces it).
CREATE UNIQUE INDEX saved_filters_live_name_uidx ON saved_filters (screen, name) WHERE deleted = 0;
