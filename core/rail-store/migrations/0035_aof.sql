-- rail-store schema, version 35 (2026-12-06, docs/AOF-TRACKER.md §2-§3): the
-- All-in or Fold tracker's own tables, kept apart from the normal tracking.
--
-- - GG All-in or Fold hands (an `AF` + digits id, GG's parser or the generic
--   reader) no longer go to `hands`: the import splits them off
--   (`ImportBatch::from_conversion`) and the writer stores them here, in the
--   same transaction as the file's offset, deduplicated by `hand_key`. They
--   never reach `outbox`, the statistics, `hand_list`, `players`, the Pool
--   tab or the analysis.
-- - `aof_hands`: one row per hand; `aof_decisions`: its preflop decisions
--   (`rail_aof::hh`). `aof_table_sets`, `aof_results`, `aof_fortune`: the
--   equilibrium tables downloaded from `/admin/aof`, the cached answers and
--   the Fortune wins entered by hand, for the later steps (AT3-AT6); empty
--   here.
-- - **Never synced**: `rail-sync` reads and sends none of it, like
--   `node_locks`. `IF NOT EXISTS`: the tests step older stores back by
--   version without knowing of these tables.
-- - The AF hands already in `hands` move here after this version, once, in
--   the background pass (`aof::move_step`, marked in `kv` `aof.moved_at`),
--   and leave `hands` through the normal delete path on this computer only
--   (statistics taken back, nothing owed to the account; a hand whose PHF
--   does not read stays in `hands`). Not in this migration: the delete
--   path reads and writes some twenty tables that later versions will change,
--   and a migration's Rust fill runs with the code of the build that opens
--   the store, whatever version the tables are at.
--
-- Empty; nothing to rebuild.

CREATE TABLE IF NOT EXISTS aof_hands (
  hand_key TEXT NOT NULL PRIMARY KEY,
  site_hand_id TEXT NOT NULL,
  played_at INTEGER,
  variant TEXT NOT NULL,
  currency TEXT NOT NULL,
  small_blind INTEGER NOT NULL,
  big_blind INTEGER NOT NULL,
  table_name TEXT,
  players INTEGER NOT NULL,
  button_seat INTEGER,
  hero_position TEXT,
  hero_net INTEGER,
  hero_contributed INTEGER,
  showdown INTEGER NOT NULL CHECK (showdown IN (0, 1)),
  jackpot INTEGER NOT NULL CHECK (jackpot IN (0, 1)),
  hero_jackpot INTEGER NOT NULL CHECK (hero_jackpot IN (0, 1)),
  irregular INTEGER NOT NULL CHECK (irregular IN (0, 1)),
  phf BLOB NOT NULL,
  phf_size INTEGER NOT NULL,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  imported_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS aof_hands_played_idx ON aof_hands(played_at);
CREATE INDEX IF NOT EXISTS aof_hands_file_idx ON aof_hands(file_id);
CREATE INDEX IF NOT EXISTS aof_hands_stake_idx ON aof_hands(currency, big_blind, small_blind, players);

CREATE TABLE IF NOT EXISTS aof_decisions (
  hand_key TEXT NOT NULL REFERENCES aof_hands(hand_key) ON DELETE CASCADE,
  ord INTEGER NOT NULL,
  node TEXT NOT NULL,
  position TEXT,
  player TEXT NOT NULL,
  class INTEGER CHECK (class BETWEEN 0 AND 168),
  act TEXT NOT NULL CHECK (act IN ('J', 'F')),
  eff_bb REAL NOT NULL,
  on_tree INTEGER NOT NULL CHECK (on_tree IN (0, 1)),
  PRIMARY KEY (hand_key, ord)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS aof_table_sets (
  id TEXT NOT NULL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('table', 'rewards')),
  label TEXT NOT NULL,
  stake TEXT,
  players INTEGER,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS aof_results (
  kind TEXT NOT NULL,
  stake TEXT NOT NULL,
  players INTEGER NOT NULL,
  data_mark TEXT NOT NULL,
  table_version TEXT NOT NULL,
  result TEXT NOT NULL,
  computed_at INTEGER NOT NULL,
  PRIMARY KEY (kind, stake, players)
) STRICT, WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS aof_fortune (
  id INTEGER PRIMARY KEY,
  won_at INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  stake TEXT,
  note TEXT,
  created_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS aof_fortune_won_idx ON aof_fortune(won_at);
