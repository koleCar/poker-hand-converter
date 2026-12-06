# AoF tracker (desktop)

Plan, 2026-12-05. The owner's request: track the pool we play against at
GG All-in or Fold 4-max, show what it does suboptimally and how to adjust,
and analyse our own play. It is kept apart from the normal hand tracking.
He chose the desktop app. His choices are in [§9](#9-choices).

**Status, 2026-12-06:** AT1–AT7 are built on `prestaging`. The steps and
their commits are in [§10](#10-steps), and what is still open is in
[§11](#11-open). Nothing is released yet. The tracker now lives in one
**All-in or Fold** section of the app, whose first tab, **Tables**, is the
web's `/admin/aof` view ([§8](#8-the-screen-and-who-sees-it)), for admins
and admin-approved Pro accounts.

Background: [AOF-PLAN.md](AOF-PLAN.md) (the study, the solver, the stake
tables) and [AOF-DATA.md](AOF-DATA.md) (the `rail-aof/1` table format).

## 1. What it answers

| Tab | Question | Answer on screen |
|---|---|---|
| **Pool** | What does the pool do differently from the equilibrium? | The 14 spots (seat to act × all-ins before it) as the `/admin/aof` matrix. Each spot shows the pool's jam or call %, ours, the gap, and the sample. A spot is marked only when its 95% interval misses ours. Click a spot: the 13×13 grid of our range against the range the pool seems to play, with the hands it showed down that we never play. |
| **Adjust** | How do we exploit it, and what is it worth? | Our best response to the measured pool, as changes per spot ("BB vs SB: call +Q6o, +J8s …"), each with its gain in bb/100. Also the same against one known type in a seat ("a jammer in the SB"): GG's own Smart HUD shows opponents' AoF all-in rates, so this is what to study before a session. |
| **Me** | Where do we lose EV, and what do we actually make? | Every decision against our table at that stake: EV lost, worst hands first, sums per spot. Then the result: net won, all-in EV, fees, Fortune, Jackpot, leaderboard points and rakeback at our tier, one line per session and a graph. |

All numbers are per stake (a field is GG · AoF · stake), 4-handed and
3-handed apart, as the tables are.

## 2. Kept apart from normal tracking

AoF hands are the GG hands whose id starts with `AF` (table `AFH…`). Today
they go into the normal `hands` table under `ggpoker`. From there they reach
every statistic, Reports, Players, the Pool tab, the analysis runner and the
sync to the web. Desktop segments and web pool fields both put 4-max AoF in
with ordinary GG ≤6-max cash at the same stake, so AoF hands pollute those
numbers.

After this plan:

- **Split at import.** `ImportBatch::from_conversion`
  (`core/rail-store/src/batch.rs`) is the one place every import path goes
  through: the watcher, manual import and `import_file`. An AF hand goes into
  `batch.aof`, never into `hands`.
- **Written in the same transaction.** The writer stores AoF rows in the same
  transaction as the file offset, so the crash-safety and dedupe rules stay
  the same. Nothing goes to `outbox`, `stats`, `hand_list`, `players`, the
  pool pass or the analysis queue.
- **Local only.** The AoF tables are never synced, like `node_locks` and the
  custom solver.
- **Existing hands moved out.** The AF hands already in `hands`
  (`ggpoker:AF…` and the old `standard:AF…`) move into the AoF tables once.
  This happens in the background pass (`aof::move_step`, a page of 500 per
  transaction behind the cursor `kv` `aof.move_after`), not in the
  migration. Only a hand that is in `aof_hands` afterwards leaves `hands`; a
  hand whose PHF does not read stays in `hands` untouched (logged), and the
  pass pages past it. The moved hands leave through the normal delete path
  (`delete.rs`) **on this computer only**: the statistics, rollups, players
  and hand list are rebuilt, a pending upload goes with its `outbox` row,
  and no deletion is owed to the account, so the web copy stays (§9.3).
  `kv` `aof.moved_at` records when the pass reached the end, and the log
  says how many were left behind.
- **Delete all hands** (Settings, Danger zone) empties `aof_hands`,
  `aof_decisions` and `aof_results` too, and keeps the downloaded tables and
  the Fortune wins entered by hand. A wipe of the account from elsewhere
  (`apply_server_wipe`) leaves the AoF tables alone: they were never on the
  server.

## 3. Storage

One migration, `0035_aof.sql`, in the same `rail.db`. Every table is
`STRICT` and documented in `SCHEMA.md`. The code is a `rail_store::aof`
module plus a thin app commands file, `app/src-tauri/src/aof.rs`.

| Table | One row per | Holds |
|---|---|---|
| `aof_hands` | hand | `hand_key`, played_at, currency and blinds (the stake key `0.5/1 USD` is built from them), table, players dealt (2–4), button, hero position, hero net and contributed (cents), all-in showdown, jackpot hand, the zstd PHF for the replayer. The fee is not stored: it comes from `rail_aof::stakes::GgStakes` when the results are read. |
| `aof_decisions` | decision | `hand_key`, order, node id (`""`…`JJJ`), position, `player` (GG's hashed id from the download; `Hero` for us), hand class if known (always ours; theirs if shown), action J/F, effective stack in bb, `on_tree` (live stacks 8 bb ± 0.5) |
| `aof_table_sets` | equilibrium table | the `rail-aof/1` document fetched from `/admin/aof`, by id and stake, with its `updated_at` |
| `aof_results` | computed answer | cached answers as JSON, by (kind, stake, players). Kind `adjust` holds the best responses, which are stale when the data mark (hand count, newest played, newest imported) or the table version with `ADJUST_VERSION` changes. Kind `me-equity` holds the all-in EVs of our showdowns, one row per stake, and only grows. |
| `aof_fortune` | Fortune win entered by hand | date, amount. Fortune wins are not in the hand history. |

## 4. Reading a hand

New module `rail_aof::hh`, built from the `PhfHand` the GG parser already
gives (positions, actions with `all_in`, hole and shown cards, nets). It
ports `derive()` from `tests/scripts/aof/hh/parse.mjs`:

- the seats dealt in, and positions CO/BTN/SB/BB (3-handed BTN/SB/BB);
- each preflop decision as a node id with the effective stack, and whether it
  is on our 8 bb tree;
- money: net and contributed, plus the fixed fee from the stake table (the
  fee is not in the hand history);
- all-in showdown (one leaderboard point) and the AoF Jackpot condition
  (straight flush with both hole cards).

`rail-store` gains `rail-aof` as a dependency. It already pulls in
`rail-equity`, so the build hardly grows.

**Parity:** a test compares `rail_aof::hh` with `parse.mjs` on the repo's AoF
fixtures (`core/rail-core/tests/psgg_parsers.rs`). Locally it also runs on
the owner's downloads in `gtow-dumps/aof/hh`, which never go into the repo
(the repo is public).

## 5. Pool analysis

Per stake, 4-handed and 3-handed:

- **Frequencies.** Per spot: chances `n`, jams or calls `k`, the pool's share
  with a Wilson 95% interval, our table's share (reach-weighted over the 169
  classes), and the gap. A spot counts as different only when the interval
  misses our share.
- **The range the pool plays.** Per spot, the pool is modelled as playing the
  top hands in our table's EV order, as wide as its measured share. This is
  the `weaken` model that `matrix.mjs` and `scenarios.mjs` already use.
  Hands shown down outside that range are listed, so a wrong guess shows.
- **Overall style.** One jam factor and one call factor for the whole pool,
  fitted like `--weak name:fJam:fCall`.
- **Type mix.** Within the downloaded hands each opponent has one hashed id.
  Each id's jam and call factors, shrunk toward the pool, put it in station,
  loose, jammer, nit or reg. The tab shows only the shares ("about 1 in 5
  opponents plays like a station"), with no list of players: see §9.2.

## 6. Adjustments

- **Against the pool.** The fitted pool becomes a `rail_aof::profile::Profile`.
  `rail_aof::evaluate(...).best_response(seat)` gives our best response, the
  hands that flip between J and F per spot, and the gain of each spot,
  weighted by how often it comes up.
- **Against one type in one seat.** The same, with one seat set to station,
  loose, jammer or nit, and the rest left as the pool. This is what
  `scenarios.mjs` does. A pool close to the equilibrium leaves little to
  exploit; one fish leaves much more, on top of what our equilibrium already
  wins from them.
- **How it runs.** On a background thread from an async command
  (`Result<_, String>`, the Tauri rule), about 2·10⁷ deals at 8 threads. The
  result is cached in `aof_results` until new hands or a new table arrive.

## 7. Our play

- **Decisions.** Each on-tree decision gets EV(J) and EV(F) from our table at
  that stake. A mistake is the chosen action when it is worse by more than
  0.01 bb, or when it is a mixed hand played under 5%. The tab shows EV lost
  in bb and bb/100, per spot, and the worst hands. A second column judges
  the same decisions against the best response to the pool. Off-tree
  decisions are counted and skipped.
- **Result.** The result is made of these parts:
  - net won;
  - all-in EV, with exact equity over every board (`analyse.mjs` samples it);
  - the fees;
  - expected Fortune at the stake's rate, and the Fortune wins entered by
    hand;
  - Jackpot hits;
  - leaderboard points;
  - rakeback at the tier set in Settings, on the rake part only, as
    confirmed on 2026-12-05.

  They add up to "after everything", per session (a gap of 30+ minutes
  starts a new one) and as a graph in the standard colours: green winnings,
  yellow EV, blue showdown, red non-showdown. The balance is net − fees +
  Fortune entered + Jackpot. "After everything" adds the leaderboard and
  rakeback, and is shown once with the Fortune entered and once with the
  expected Fortune instead. Fortune is kept per stake, not per table size,
  and entries outside the days of the hands are counted apart.
- **Second judgement.** The adjust result keeps EV(J) and EV(F) per node and
  class against the pool (`nodeEvs`). The decisions are then judged against
  the best response too. A hand played at 0% in our table counts as a
  mistake, the same as one under 5%.

## 8. The screen and who sees it

- **One section, "All-in or Fold"** (the sidebar and the palette name it so,
  en and hr), with four tabs in one strip: **Tables**, then the tracker's
  **Pool · Adjust · Me** (`app/src/screens/Aof.tsx`, `SectionTabs`). The tab
  is kept between visits (`rail.aof.tab`); the first visit opens on Tables.
- **Tables** is the equilibrium tables view exactly as the web's
  `/admin/aof` shows it: the shared `@rail/ui/aof/AofScreen`, unchanged, on
  the app's own source (`app/src/lib/aofSource.ts`, `aofViewSource`). Stake,
  4-max | 3-handed, the jackpot field with Calculate, the rakeback tier, the
  strategy / EV / all-in − fold grid, the cell panel and the rewards, with
  the view's own keys and `?` sheet; the jackpot and tier entered are kept
  under `rail.aof.tables.*`.
  - **Where the data comes from.** What the app keeps of `aof_tables`
    (`aof_table_sets`, §3), so the tab works offline with the last
    download. `aof_view_rows` lists it: our equilibria and the rewards
    summaries kept, and the jackpot grid's points the download listed
    (`kv` `aof.grid_index`), newest first; on a computer that never
    downloaded, it waits for a download first. `aof_view_document`
    answers a document from the store; a grid point (~34 of ~200 KB each,
    not part of the download) is fetched the first time it is asked for,
    kept, and fetched again only when the list names a newer one; offline,
    a kept copy is shown. `aof_view_rewards` returns the rewards
    summaries. A download that changes the data (`aof-changed`) mounts the
    view again.
  - **Refusals.** The three commands are gated by `profile::aof_allowed`
    like every `aof_*` command; their `notAllowed` is the view's denied
    state (`isDenied`), worded as the app words it ("not enabled for this
    account", not the web's "Admins only"). Other codes (`signedOut`, `unreachable`) become the
    app's sentences, shown with the view's retry.
  - **Keys.** The view listens on the window, so it is mounted only while
    Tables is the tab; the tracker's keys are mounted only on its tabs.
    Neither takes a key with a modifier (the palette's ⌘K, ⌘1–9, the
    sidebar's ⌘B), typed into a field, or (the view) inside a `<dialog>`.
    The tracker's `[` and `]` step through Pool · Adjust · Me only; on
    Tables the view takes them for the previous and next spot.
- **The tracker tabs**, in design B (§9.1).
  - The spot matrix is on the left. Key 0 selects all spots, and 1–4 pick the
    seat.
  - The panel on the right shows the selected spot or all spots through
    three lenses, Pool · Adjust · Me, switched with `[` and `]`.
  - Above them are the stake menu and the 4-max | 3-handed switch.
  - Decision rows open the shared replayer in a dialog (`aof_hand` reads
    only `aof_hands`). The dialog has no tags, notes, share or delete, so
    nothing writes AF hands into the normal tables.
  - Fortune wins are entered in a dialog.
  - "Equilibrium tables…" in the stake menu shows the downloaded tables
    (and the jackpot grid points the Tables tab fetched).
  - The adjust job starts by itself when its result is missing or stale, and
    never while a poker table is open. Only the stake and size asked for last
    runs or waits. Leaving the screen or a poker table opening stops it
    (`aof_adjust_cancel`; the job also checks for an open table between runs
    and inside them). A stopped job keeps nothing: the result before it
    stays, dimmed, and the job resumes when the screen asks again.
- **AoF access only** (2026-12-06, `20271206120000_aof_access.sql`; was
  admins only). Access is an admin, or a Pro account an admin approved
  (`profiles.aof_access`, the "AoF access" row of the admin's Edit card,
  `admin_set_aof_access`), while it has Pro; a ban in force blocks anyone,
  admins included. "Pro" is the account's own plan whatever the enforcement
  switch says, so a Pro that ends (or a ban) takes the access and leaves the
  approval. The server's rule is `aof_access_of`;
  `my_profile()` returns `aofAccess` and `aofAccessUntil` (the Pro's end),
  read by `AccountProfile::aof` and kept by the app (`profile::aof_allowed`,
  the command `account_aof_allowed`, the hook `useAofAccess`), which closes
  the section by itself at that end. The sidebar, the palette and Settings
  show it only then, and every `aof_*` command refuses others (`notAllowed`),
  the Tables tab's `aof_view_*` included.
  The tables come from `aof_tables`, whose RLS (`has_aof_access`) lets only
  those accounts read anyway.
- **Hidden during play.** The section is classified in `SCREEN_HELP`, so
  all of it, Tables included, disappears while a poker table is open. GG forbids consulting charts
  during play (policy §2.3), and the tracker is for study between sessions.
- **No HUD.** The tracker never feeds the HUD or the RNG box, because GG
  bans third-party tools that augment the client (from 2026-12-01).

## 9. Choices

The owner took the recommendations on 2026-12-06 ("slažem se sa
preporukama") and picked the look the same day.

1. **Look: B.** Canvas page `ideas-aoftrack` ("Ideas — AoF tracker"), board
   `AT-B-Spot`, with the states from `AT-States`. The owner said "Build B"
   on 2026-12-06.
2. **Players: pool only.** The tab shows type shares and no player list.
   Two reasons: GG's Security & Ecology Policy §6.2–6.3 forbids screening
   for or targeting particular players, and PokerCraft downloads hash
   opponents (`4305dec4`), so it is not known yet whether a hash stays the
   same across downloads. Player ids are used only inside the type-mix fit.
   The tracker counts the ids it sees on more than one day, so the second
   question will answer itself.
3. **AoF hands already in Hands/Reports: moved out.** The fill in AT1 moves
   them into the AoF tables and deletes them from normal tracking on each
   computer. The web copy is **not** included any more (review, 2026-12-06):
   a deletion owed to the account reaches the owner's other computers, which
   apply it (`apply_server_deletions`, `apply_server_wipe`) without moving
   the AF hands first. An older build would, and so would a new build whose
   pull lands before its own move. Their files are already read, so those
   hands would be gone for good. Without the deletion no computer loses a
   hand. Removing the old AF hands from the web copy is a separate step that
   waits on the owner's word.
4. **Equilibrium tables: downloaded** from `/admin/aof`, so the app shows the
   same numbers as the web and does no solving on the laptop. Solving a
   missing stake or tier in the app with `rail_aof::solver` takes minutes; it
   can come later.

## 10. Steps

Sequential worktree agents off `prestaging`, as in the earlier programmes.
Each step lands on `prestaging` with `cargo fmt`, `clippy` and `test` run
locally, because prestaging PRs run no Rust CI.

| Step | What | Done when | Status |
|---|---|---|---|
| AT1 | Migration 0035, `rail_store::aof`, the split in `from_conversion`, the writer path, the one-time move of existing AF hands | An AF file imports into `aof_*` only. Nothing reaches `hands`, `outbox`, stats, players or pool. Re-import is a no-op. The move leaves no `AF` key in `hands`. | `4e270fcd` |
| AT2 | `rail_aof::hh` (positions, node ids, stacks, on-tree, money, jackpot, showdown) and filling `aof_decisions` | Parity with `parse.mjs` on fixtures (CI) and on the owner's downloads (local) | `ce131c9d`: 0 differences |
| AT3 | Admin gate (`role`), table download into `aof_table_sets`, stake/fee/tier config, Settings: tier and leaderboard rate | A non-admin sees no screen, and the commands refuse. The tables for nl50/nl100 are local. | `1a506a72` |
| AT4 | Pool engine: frequencies, intervals, range fit, showdown check, type mix | Numbers match `analyse.mjs` on the same hands | `f893a0cc`: 0 differences |
| AT5 | Adjustments: best response to the pool and to one type, gains, cache | Matches `matrix.mjs --br` and `scenarios.mjs` within noise | `f893a0cc` |
| AT6 | Our play: decision EV loss, results, sessions, Fortune entry | Matches `analyse.mjs` hero numbers and a session reconciled by hand | `8325d0d1`: 0 differences, session to the cent |
| AT7 | The screen as chosen on the canvas, SCREEN_HELP, i18n (en + hr) | Checked in the Tauri app on the owner's downloads | `217ffdcd`, checked against mock and real data; the owner checks it signed in |
| AT8 | SCHEMA.md, this doc's status, review pass | Batch PR and release on the owner's word | this commit |

## 11. Open

- **Tables tab, signed in.** Checked in a browser preview of the app's
  frontend on the commands' real answers from the local test stack, against
  the web page on the same data (identical inside the view); the real
  signed-in window is the owner's to check.
- **The signed-in check.** The admin gate and the real window can only be
  checked with the owner signed in, because the session is in the keychain
  under the app's identifier.
- **Cards in decision rows.** These rows show the hand class, because
  `Judged` carries no cards.
- **Folder counts.** `source_totals`, which feeds the remove-folder sentence
  and the tray's "hands today", leaves AF hands out. A backfill does count
  them (`rail-watch`).
- **Adjust tokens.** There is no "small change" threshold for its tokens.
- **Sessions.** They carry no table count.
- **Solving in the app.** A stake or tier with no downloaded table could be
  solved in the app (§9.4).
- **The web copy of the old AF hands.** The move no longer deletes it
  (§9.3). Cleaning it up is a separate step, on the owner's word.
- **Unreadable AF hands.** A hand whose PHF does not read stays in `hands`,
  where it still counts in the normal statistics. The log gives the count.
- **Delete all hands' dialog** counts the normal hands only. With AoF hands
  alone it says there is nothing to delete, so they cannot be cleared from
  there.
- **Sessions to the cent.** A session's "after everything" uses the stake's
  Fortune basis, so the sessions add up to the stake. Rounding per session,
  and a Fortune win outside every session, can still leave a few cents.
