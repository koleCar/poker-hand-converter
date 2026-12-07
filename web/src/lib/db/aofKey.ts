/**
 * GG All-in or Fold hand keys (docs/AOF-SYNC.md). Those hands live in
 * `public.aof_hands`, never in `public.hands`, so the upload sends them with
 * `aof_hands_put` instead of `ingest_hands`.
 *
 * The rule of the server's `aof_key_of` (`20271207090000_aof_hands.sql`),
 * `rail_aof::hh::is_aof_id` and `rail_store::aof::aof_key`: `AF` and digits,
 * read by GG's parser (`ggpoker:`) or the generic reader (`standard:`).
 */

const AOF_KEY = /^(ggpoker|standard):AF[0-9]+$/;

/** Whether a hand key (`handKeyOf`, `<site>:<id>`) is a GG All-in or Fold hand's. */
export function isAofHandKey(key: string): boolean {
  return AOF_KEY.test(key.trim());
}
