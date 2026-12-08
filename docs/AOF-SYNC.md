# AoF hands on the account

Plan, 2026-12-07. This plan replaces the "local only" rule of
[AOF-TRACKER.md](AOF-TRACKER.md) §2.

## Why

The owner uploaded All-in or Fold hands on 2026-12-06. On 2026-12-07 the
app's Pool tab was empty and asked for the files again. The cause is in the
design:

- The app keeps AF hands only in its local `aof_*` tables, so nothing goes
  to the account.
- The pull skips every AF key that the server serves. See `hands_present`
  and `import_pulled` in `core/rail-store/src/sync.rs` (store version 35).
  So hands uploaded on the web, or on another computer, never reach the
  tracker.
- On the web, AF hands are ordinary rows of `public.hands`. They count in
  Hands, Reports, Players, Analysis and the pool there.

The owner's words: *"trebale bi se spremati kao obične ruke ali analiza,
pregled i rezultati bi trebali biti vidljivi samo unutar all-in or fold
tab-a"*. He picked (2026-12-07):

- **sync with a production migration**;
- **the web also gets Pool, Adjust and Me**.

## Design

AF hands go in their **own account table**, `public.aof_hands`. Normal
tracking never reads that table, which mirrors the app's local `aof_hands`:

- **No existing web read changes.** Hands, Reports, Players, Analysis, the
  pool, `hand_facts` and the derive queue all read `public.hands`. They stop
  seeing AF hands because those rows leave `public.hands`.
- **"Saved like ordinary hands".** The rows are stored and deduplicated the
  same way as ordinary hands:
  - one row per `(owner, hand_key)`;
  - the key is `ggpoker:AF…`;
  - the row holds `phf`, `standard_text`, `source_text` and `played_at`;
  - row-level security gives each owner their own rows only.
  They are deleted with the account and by "Delete all hands".

## Steps

Each step is a worktree agent off `prestaging`, run one at a time. They run
outside Mon–Fri 08–16. Each step ends in a PR into `prestaging` that I review,
then merge once it is green. As before, `cargo fmt`, `clippy` and `test` run
locally, because prestaging PRs run no Rust CI.

| Step | What | Done when |
|---|---|---|
| S1 | **Server.** A migration adds `public.aof_hands` and its RLS. A `BEFORE INSERT` trigger on `public.hands` sends an AF key to `aof_hands` and returns `NULL`, so older apps and cached web clients land there too. A batched function `aof_hands_move(p_limit)` moves the AF rows already in `hands` through the normal deletion path, so rollups, facts, pool and players are taken back exactly. It adds the RPCs the sync needs: upsert a page, and a pull page after a cursor. Deletion: "Delete all hands" and account deletion include it. | pgTAP: an AF insert into `hands` ends up in `aof_hands` only. The move leaves no AF key in `hands`, and the sums match a rebuild. Re-upload is a no-op. |
| S2 | **App sync.** Local `aof_hands` get an outbox of their own (`aof_outbox`, or a `kind` on `outbox`) and upload through the S1 RPC. The pull reads `aof_hands` pages into the local `aof_*` tables, with decisions filled as on import. The two skips in `sync.rs` go. Hands kept locally before this build are queued once. | Rust tests. Locally a computer imports and a second one pulls, giving the same `aof_status`. On the local stack the parity test sees the same AF hands on both sides. |
| S3 | **Web upload.** The upload splits AF hands into `aof_hands`. The S1 trigger is the safety net; this step is the direct path. Hand counts on the upload page say how many went to All-in or Fold. | Uploading an AoF file shows nothing in Hands or Reports, and the hands are in `aof_hands`. |
| S4 | **Web tracker.** *Built 2026-12-07: `rail_aof::tracker` (the answers from rows, called by the app's commands and the WebAssembly core), `packages/ui/aof/tracker` (`AofTracker` behind `AofTrackerSource`), the web's `/aof` (`web/src/lib/aof/`, `workers/aof.worker.ts`), `aof_fortune`; parity: `core/rail-store/tests/aof_tracker_parity.rs` and its golden.* `rail-aof` goes into the web's wasm build (`core/rail-core-wasm`), so the web gives the app's numbers. The app's Pool, Adjust and Me move from `app/src/screens/aof` into `packages/ui/aof`, behind a source interface, as Tables did. The web runs the adjustment job in a worker and caches results per stake, size and data mark. The Fortune wins entered move to the account (`aof_fortune`), so both sides see them. | On the same hands the web and the app show the same Pool, Adjust and Me numbers (a parity test). The page is checked in the browser. |
| S5 | **Docs and release.** Update AOF-TRACKER.md §2/§9/§11 and SCHEMA.md. Batch PR to staging, promotion to main. The S1 migration goes to production, then `aof_hands_move` runs over the owner's account. App release. | The owner's AF hands are in `aof_hands` on production, and none are left in `hands`. |

## Open

- **Fortune wins.** On the account since S4 (`public.aof_fortune`,
  `20271207100000_aof_fortune.sql`; the app's store version 37 syncs them
  like the saved filters). The migration waits for S5 like S1's.
- **Adjust cache on the web.** It is in the browser only, so a new browser
  computes again. That costs minutes of the visitor's CPU, not the server's:
  the WebAssembly job runs on one thread (2·10⁷ deals a run, 35 runs at
  4-max), measured at about 3.4 s per 10⁵ deals, so roughly 10 to 15
  minutes for a 4-max stake. Splitting the deals over several workers would
  cut it; not done in S4.
- **Old app builds.** Before S2 they still keep AF hands local and skip them
  on pull. After the S1 trigger, an old build that uploads an AF hand
  (one from before store version 35) lands in `aof_hands`.
