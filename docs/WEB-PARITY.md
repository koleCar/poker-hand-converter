# The web follows the app

The owner's rule of 2026-11-30 (see `CLAUDE.md`): Analysis, Reports, Hands
and the Solver library carry the desktop app's names, tabs and contents on
the web. A change lands in the app first, then the same change goes into
the web.

## Phase 1: names, tabs, layout (2026-11-30)

| Step | Commit | What |
| --- | --- | --- |
| App: Hand review tab dropped | 856a474c | Analytics is the first tab and the default |
| Web Analysis | 918ec2c7 | Analytics · Top leaks · Multiway ≈ · Bomb pots ≈; Trainer is a top-level tab; Charts and Learn stay as pages |
| Web Reports | e7f2a157 | `/stats` → `/reports`; Players is a top-level tab; Sessions/Opponents panels gone |
| Web Hands + Solver label | 79f0b3cc | `/library` → `/hands`; Analysis link and Solver button in the hand panel; "Solver" label |

## Phase 2: what needs the database (owner's decisions, 2026-11-30)

1. **Tags, notes, saved filters: two-way sync** between the app's local
   store (`core/rail-store/migrations/0007_hands_screen.sql`) and Supabase,
   built like HUD layouts (`supabase/migrations/20270602090000_hud_layouts.sql`:
   a definer `put_*` function, select-own RLS, last writer wins by the
   client's `updated_at`, deletes kept as tombstones; the app's `dirty`
   column as in `0015_hud_designs.sql`). A Review mark set on the web reaches
   the desktop's `rail.db` at the next sync and so the nightly solve queue.
   Deleting a hand on the web keeps its tags and notes, as in the app.
2. **Custom stats ("Yours"): made in the app only.** The app syncs its
   definitions up; the web counts them in the derive pass and shows them. No
   editor on the web.
3. **Custom stats are stored as totals only.** Under a filter the totals
   can't answer, "Yours" says it is not available there. No per-hand rows
   (database size).
4. **Analysis: the web gets the status line** (progress by month, no Pause:
   the web analyses on the server) **and the app's hand-analysis view**
   (`app/src/screens/analysis/HandAnalysis.tsx`) moves into `packages/ui`
   so both surfaces use the same one.

### Steps, in order (each lands on its own; migrations first)

- **M1** `hand_annotations` migration: `hand_tags`, `hand_notes` keyed by
  `(owner_id, hand_key)`, `put_hand_annotations`, `mark_hands`; tag and
  note predicates in `library_where`, tags/hasNote in `library_page`, tag
  counts in `library_facets`; `account_export` updated.
- **M2** `saved_filters` migration and `put_saved_filters`.
- **M3** `library_page` sorts: potAsc, stakes, stakesAsc, position,
  positionDesc (the cursor pages on a whitelisted expression; position order
  from `core/rail-store/src/hand_list.rs`). Measure on a 1M-hand account.
- **S1** Desktop sync of tags, notes and saved filters (store migration with
  `dirty`/`updated_at`/tombstones; `core/rail-sync/src/worker.rs`).
  *Done:* store version 33 (`0033_hand_marks_sync.sql`,
  `rail_store::marks_sync`): every write dirty and stamped
  `max(now, updated_at + 1)`, removals kept as tombstones until pushed (every
  reader, the nightly queue too, reads `deleted = 0`), filters keyed on the
  server by a uuid. The worker sends dirty rows each pass
  (`put_hand_annotations` 1,000 / `put_saved_filters` 200 a call), pulls
  every minute by cursor (`kv` `sync.marks.<user>`, `sync.filters.<user>`),
  last writer wins, a tie keeps the local row. Rows the server refuses (out
  of bounds: found by halving; the account's cap: new rows parked, removals
  still sent) are parked, sent again on "Sync now". Like the HUD's layouts,
  nothing syncs while signed out, on another account, or while the plan
  holds desktop sync.
- **W1** Shared `HandNotes` and `MarkPanel` in `packages/ui/hands/` behind an
  optional `HandsSource.annotations` (app first), then the web: notes in the
  hand panel, Tag in the menu and selection bar, the new sorts. Done
  2026-11-30; the pot's and the result's orders follow the list's unit (bb
  unless it shows money) with `20271130230000_library_page_sort_unit.sql`.
- **W2** Replay several hands on the web (the list part of the app's
  replayer window moves into `packages/ui`).
- **W3** Saved filters on web Hands and Reports. Done 2026-11-30
  (`web/src/lib/db/savedFilters.ts`, one source for both screens).
- **C1** Custom stats: synced definitions, totals filled by the web derive
  pass (`web/src/lib/derive/onePass.ts`), "Yours" in web Reports.
- **A1** Analysis status line on the web; **A2** the shared hand-analysis view.

Production migrations are applied only on the owner's word.
