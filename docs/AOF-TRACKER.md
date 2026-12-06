# AoF tracker (desktop)

Plan, 2026-12-05. The owner's request: track the pool we play against at
GG All-in or Fold 4-max, show what it does suboptimally and how to adjust,
and analyse our own play. It is kept apart from the normal hand tracking.
He chose the desktop app. His choices are in [§9](#9-choices).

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
- **Existing hands moved out.** A one-time fill moves the AF hands already in
  `hands` (`ggpoker:AF…` and the old `standard:AF…`) into the AoF tables. It
  then deletes them through the normal delete path (`delete.rs`), so the
  statistics are rebuilt and the web copy goes too. See §9.3.

## 3. Storage

One migration, `0035_aof.sql`, in the same `rail.db`. Every table is
`STRICT` and documented in `SCHEMA.md`. The code is a `rail_store::aof`
module plus a thin app commands file, `app/src-tauri/src/aof.rs`.

| Table | One row per | Holds |
|---|---|---|
| `aof_hands` | hand | `hand_key`, played_at, `stake` (e.g. `nl100`), table, players dealt (2–4), button, hero position, hero net (cents), all-in showdown, jackpot hand, fee (from the stake table), the zstd PHF for the replayer |
| `aof_decisions` | decision | `hand_key`, order, node id (`""`…`JJJ`), position, `player` (GG's hashed id from the download; `Hero` for us), hand class if known (always ours; theirs if shown), action J/F, effective stack in bb, `on_tree` (live stacks 8 bb ± 0.5) |
| `aof_table_sets` | equilibrium table | the `rail-aof/1` document fetched from `/admin/aof`, by id and stake, with its `updated_at` |
| `aof_results` | computed answer | the cached pool fit, best responses and hero sums by (stake, players, data mark, table version), as JSON |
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
- **Result.** Net won, all-in EV (Monte Carlo equity, as in `analyse.mjs`),
  the fees, expected Fortune at the stake's rate and the Fortune wins entered
  by hand, Jackpot hits, leaderboard points, and rakeback at the tier set in
  Settings (on the rake part only, as confirmed on 2026-12-05). These add up
  to "after everything", per session (a gap of 30+ minutes starts a new
  one) and as a graph in the standard colours: green winnings, yellow EV.

## 8. The screen and who sees it

- **One screen, "AoF".** Tabs Pool · Adjust · Me, plus a hand list that
  opens the replayer. The look comes from the canvas round (§9.1).
- **Owner only.** `rail_sync::ingest::AccountProfile` gains `role` (the
  server's `my_profile()` already returns it). The sidebar shows the screen
  only for `role = 'admin'`, and every `aof_*` command refuses other users.
  The tables come from `aof_tables`, which only admins can read anyway.
- **Hidden during play.** The screen is classified in `SCREEN_HELP`, so it
  disappears while a poker table is open. GG forbids consulting charts
  during play (policy §2.3), and the tracker is for study between sessions.
- **No HUD.** The tracker never feeds the HUD or the RNG box, because GG
  bans third-party tools that augment the client (from 2026-12-01).

## 9. Choices

The owner took the recommendations on 2026-12-06 ("slažem se sa
preporukama"). Only the look is still open.

1. **Look: open.** Canvas page `ideas-aoftrack` ("Ideas — AoF tracker").
2. **Players: pool only.** The tab shows type shares and no player list.
   Two reasons: GG's Security & Ecology Policy §6.2–6.3 forbids screening
   for or targeting particular players, and PokerCraft downloads hash
   opponents (`4305dec4`), so it is not known yet whether a hash stays the
   same across downloads. Player ids are used only inside the type-mix fit.
   The tracker counts the ids it sees on more than one day, so the second
   question will answer itself.
3. **AoF hands already in Hands/Reports: moved out.** The fill in AT1 moves
   them into the AoF tables and deletes them from normal tracking, web copy
   included.
4. **Equilibrium tables: downloaded** from `/admin/aof`, so the app shows the
   same numbers as the web and does no solving on the laptop. Solving a
   missing stake or tier in the app with `rail_aof::solver` takes minutes; it
   can come later.

## 10. Steps

Sequential worktree agents off `prestaging`, as in the earlier programmes.
Each step lands on `prestaging` with `cargo fmt`, `clippy` and `test` run
locally, because prestaging PRs run no Rust CI.

| Step | What | Done when |
|---|---|---|
| AT1 | Migration 0035, `rail_store::aof`, the split in `from_conversion`, the writer path, the one-time move of existing AF hands | An AF file imports into `aof_*` only. Nothing reaches `hands`, `outbox`, stats, players or pool. Re-import is a no-op. The move leaves no `AF` key in `hands`. |
| AT2 | `rail_aof::hh` (positions, node ids, stacks, on-tree, money, jackpot, showdown) and filling `aof_decisions` | Parity with `parse.mjs` on fixtures (CI) and on the owner's downloads (local) |
| AT3 | Admin gate (`role`), table download into `aof_table_sets`, stake/fee/tier config, Settings: tier and leaderboard rate | A non-admin sees no screen, and the commands refuse. The tables for nl50/nl100 are local. |
| AT4 | Pool engine: frequencies, intervals, range fit, showdown check, type mix | Numbers match `analyse.mjs` on the same hands |
| AT5 | Adjustments: best response to the pool and to one type, gains, cache | Matches `matrix.mjs --br` and `scenarios.mjs` within noise |
| AT6 | Our play: decision EV loss, results, sessions, Fortune entry | Matches `analyse.mjs` hero numbers and a session reconciled by hand |
| AT7 | The screen as chosen on the canvas, SCREEN_HELP, i18n (en + hr) | Checked in the Tauri app on the owner's downloads |
| AT8 | SCHEMA.md, this doc's status, review pass | Batch PR and release on the owner's word |
