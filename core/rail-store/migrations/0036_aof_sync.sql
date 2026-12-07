-- rail-store schema, version 36 (2026-12-07, docs/AOF-SYNC.md S2): the
-- All-in or Fold hands go to the account, into `public.aof_hands`
-- (`supabase/migrations/20271207090000_aof_hands.sql`), and come back from
-- it, still apart from the normal tracking's hands.
--
-- - `aof_outbox`: the AoF hands still to be sent (`aof_hands_put`), one row
--   per hand, as `outbox` is for `hands`. A table of its own: the normal
--   outbox is read through `hands` (the PHF, the folder a batch is sent
--   under, the played time), sent with `ingest_hands` under a folder's
--   `hand_sources` row and counted against the plan's caps; none of that
--   applies here. A hand the server refused stays in it with its reason
--   (`rejected`), out of the send order, until the user asks to send the
--   refused hands again.
-- - `aof_hands` gains `synced_at` (the account has it) and `pulled_at` (it
--   came from the account, not from a file here). The migration's Rust step
--   adds them (`aof::add_sync_columns`), only when missing: the tests step
--   older stores back by version and run this one again.
-- - The AoF hands kept here before this version are queued once, by the
--   same Rust step (`aof::queue_local`).

CREATE TABLE IF NOT EXISTS aof_outbox (
  hand_key TEXT NOT NULL PRIMARY KEY REFERENCES aof_hands(hand_key) ON DELETE CASCADE,
  enqueued_at INTEGER NOT NULL,
  next_attempt_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  rejected TEXT,
  field TEXT,
  rejected_at INTEGER
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS aof_outbox_due_idx ON aof_outbox (next_attempt_at, enqueued_at)
  WHERE rejected IS NULL;
