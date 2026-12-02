# Multiway solver (desktop app only) — plan

Status (2026-12-02): **M0–M7 built on `prestaging`**. M0 on the canvas
(page `ideas-multiway`, MW-A…E); the owner left no comments, so its
defaults are applied (§6). M1–M7: the engine `core/rail-solver/src/multi`
(tests `core/rail-solver/tests/multi.rs` and `multi_chunk.rs`), the decoder
`web/src/lib/solver/multiway.ts`, the app's backend
`app/src-tauri/src/multiway_solve.rs` and store migration 34, the app's
Multiway tab `app/src/solver/multiway/` with the result view, river
re-solves and live turns with finer sizes (§5). Next: the owner walks a
solved spot to the river in the real app (M6's done-when, not yet seen in
the Tauri window or on Windows); the known gaps are listed under M7.
M2's benchmark (§4): **go**, Fast to 2.5% as the default (5–6 min on a
single-raised pot), Standard as the slower choice (10–11 min). M3's result
chunk stores the flop and every turn (7–21 MB a solve, §5).

The owner's brief (2026-12-01):

- 3-way postflop solving, **in the app only**, as **another tab** in the
  Solver, offered when the user picks a spot that is 3-way.
- **No pre-solved library**: the user solves the spot **on their own
  computer**.

Today the Library tab ends such a line with "A multiway flop (UTG, BTN, BB):
the library solves heads-up flops only." (`SolverLibrary.tsx`, the
`PreflopEnd` `multiway` from `preflop.ts`). That notice is where this starts.

## 0. What RocketSolver does (read 2026-12-01)

From rocketsolver.ai (home, docs, changelog). Their algorithm is not named;
the rest is what they state.

- Windows desktop, local solves, up to 9 players, USD 299 lifetime.
- **Two engines**: an exact heads-up postflop engine, and a multiway engine
  with **card abstraction** - hands grouped into clusters ("buckets") that play
  alike. The first street is exact; later streets use buckets, or "Perfect"
  (none).
- **No exploitability for multiway** ("computationally infeasible" for large
  trees). They show an **Entropy** figure instead and the solve runs until the
  user stops it.
- Nodelock, free trees by street/position/pot type, rake, straddles, antes,
  a job queue.

What we take from it: a separate multiway engine beside the heads-up one,
narrow trees, a convergence figure the user can read, solving until a target
or a stop. What we do **not** take in v1: buckets (§3.4).

## 1. Scope

**v1**

- Exactly **3 players** at the flop, no one all-in, any preflop line of a
  chart set that ends that way (single-raised and 3-bet pots alike).
- Ranges from the charts along the line (editable), the pot and stacks from
  the line, the flop the user picks, a tree from presets (§4).
- Flop, turn and river solved in one solve; the result browsed as a library
  flop is (strategy, EV, ranges per player, every turn and river).
- Saved on this computer (folders, rename, delete, `.railsolve` export and
  import), never synced.
- Turns re-solved live with finer turn and river sizes (§5 M7, built after
  the optional step was run).

**Not in v1** (later, each its own decision): nodelock on a multiway solve;
4+ players; card buckets;
opening a 3-way hand from the replayer or Analysis in this tab; side pots
(unequal stacks); anything on the web (the web keeps its notice). The web
follows the app elsewhere (`web-follows-app`); here the owner chose app only.

## 2. The flow

1. **Library**: the user walks a preflop line to a 3-way flop. The notice
   gets a button **Solve this 3-way spot**, and the **Multiway** tab appears
   beside `Library | My nodelocks | Custom`.
2. **Multiway tab, setup**: the three players (first to act first), pot,
   stack, the three ranges (from the charts, each editable with the Custom
   solver's `RangeEditor`), the flop (4×13 deck or random), a tree preset,
   the accuracy, and a line with the estimated **memory and time** on this
   computer (refusing a tree that does not fit, as the nodelock does).
3. **Solve**: progress (iteration, accuracy, elapsed, ETA, memory), cancel;
   a spinner on the tab while it runs, so the user can browse elsewhere.
4. **Result**: saved in the tab's tree (left), opened as a solve view with
   three seats.

## 3. The engine (`core/rail-solver`, a new `multi` module)

Native Rust only: the app is the only user, so unlike the heads-up engine
there is **no TypeScript twin and no parity rule**. Its reference is a
brute-force evaluator in its own tests (§3.5).

### 3.1 The game

- Seats in postflop order (e.g. BB, UTG, BTN). Each has a hand set (1,326
  weights, the board's dead cards removed).
- **A fold does not end the hand**: the other two play on heads-up; the
  folder's chips stay in the pot and **its hand still blocks cards**.
- Terminals: everyone but one folded; a 3-way showdown; a 2-way showdown
  (three possible pairs) after a fold. Ties split, 3-way ties included.
- **One effective stack** (the smallest of the three); no side pots in v1.
- Rake as the heads-up engine's (percent of the final pot, capped).
- `FlatTree` today holds two players (`payoff` is six numbers, `menus: [BetMenu; 2]`).
  `multi` gets its own tree with `players: u8`, per-player payoffs per
  terminal, and a menu per seat. The betting rules (min bet/raise, all-in
  threshold, merges, raise cap) are `betting.rs`'s, generalised to N seats.

### 3.2 Discounted CFR for three

- The heads-up engine passes "the opponent's reach" down (`1 - p` all
  through `cfr.rs`). With three, a traversal for player p passes **the two
  opponents' reach vectors**. Their joint reach is the product (each
  strategy depends only on its own hand), so nothing grows past two vectors.
  Card conflicts are dealt with at the terminals.
- DCFR with the library's parameters to start (α 1.5, β 0, γ 2), one
  traversal per player per iteration. As built, a traversal also carries
  the traverser's own reach (it weighs the average strategy), regrets are
  discounted when a node is next updated (as the heads-up engine), and a
  subtree is skipped once an opponent can no longer be in it.
- **A skipped subtree still updates the traverser** (M3, 2026-12-02). Its
  values are all 0, so it is not valued, but the traverser's decisions in
  it get what a full walk gives them: the regrets discounted and the
  strategy sums the current strategy weighted by its own reach
  (`sums_only`, no terminal evaluated). M1/M2 skipped them outright, so the
  average left out every iteration in which an opponent did not reach a
  node, and a solve could stall: a heads-up turn with raises sat at 0.9%
  of the pot from 200 to 500 iterations (0.02% with the fix, bit for bit
  the result of walking everything). On the M2 spots it costs nothing
  an iteration and lowers the figure a little at every check: UTG Fast
  (γ 3) 2.75/1.63/1.09/0.78% at 60/80/100/120 iterations against
  2.81/1.69/1.12/0.81%, 3.6 s an iteration both; the 3-bet pot's Fast
  8.9/2.3/0.97% at 20/40/60 against 9.9/2.4/1.01% (1% at 60 iterations
  instead of 80). The M1 reference solver
  (`reference.rs`) still skips; it is only used for values and best
  responses of a given profile. Since M3 the default parameters are
  `MULTI_DCFR` (γ 3, §4.1).
- **Parallel turns** as §2.2 of `NODELOCK.md`: collect above the turn
  deals, solve each turn subtree on its own thread, back up in order,
  deterministic for any thread count.
- **Storage** f32, or i16 when f32 does not fit two fifths of memory, as
  `nodelock_solve.rs` chooses.

### 3.3 Terminal values without O(n²)

For hand i of the traverser, a showdown's value sums over pairs (j, k) of the
two opponents' hands. Done naively it is n_q × n_r per hand per board, too
slow. The fast form, as the heads-up `below[p][t]` sweep:

- sort the three ranges by strength on the board once;
- "both opponents weaker than i" is (q's mass below i) × (r's mass below i),
  corrected for card removal by inclusion–exclusion over the 52 cards
  (pairs sharing a card with i, with each other, or both), per-card prefix
  sums kept during the sweep;
- ties at each strength level the same way;
- after a fold, the 2-way showdown is the heads-up sweep with the folder's
  reach as a blocker-only weight (the same correction).

About O((n_p + n_q + n_r) · 52) per board. The brute-force evaluator checks
it on random ranges and boards (§3.5).

As built (M2, `multi/terminal.rs`): every terminal kind is a sum of **pair
sums** `P(i; Q, R) = Σ Q[j]·R[k]` over the opponents' hands disjoint from i
and from each other, each `Q'R' - Σ_x Q'(x)R'(x) + Σ_h Q[h]R[h]` from a
set's total, per-card weights and 52 × 52 hand matrix: one pass over the
cards per hand of the traverser. A fold win is `u · P(all, all)`; the
two-way showdown after a fold is one pair sum (q's weaker hands count the
pot, equal ones half, the folder's hand blocks); the three-way showdown is
`P(S,S) + ½P(T,S) + ½P(S,T) + ⅓P(T,T)` (S weaker, T equal), by bilinearity
two pair sums plus q's tie class hand by hand. Two more savings: a fold and
a call that are both terminals (the river's last decision) are summed in
one sweep, and a traverser's own fold is answered without walking what
follows (it loses what it put in on every deal still possible). The card
sums are `f64` for `f64` storage and the tests, `f32` (twice the lanes)
for `f32` and 16-bit solves.

### 3.4 Accuracy we can show

- **NashConv** - the sum over players of what a best response gains against
  the other two fixed - is 0 exactly at an equilibrium and costs one
  best-response walk per player (as our exploitability does today). Shown in
  % of the pot, like the heads-up engine's figure, and it is the stop target.
- CFR has **no convergence guarantee** with three players. It converges in
  practice for poker subgames (Pluribus), but the solve also stops on a
  **plateau** (the figure stops falling), as the sizing test's chains do.
  `stoppedBy`: `target | plateau | maxIterations | cancelled`.
- **No buckets in v1**: ranges at a 3-way flop are already narrow (a cold
  caller often 50–100 combos, the others 150–250), so buckets would save
  little and add a whole abstraction pipeline and its error. They stay the
  lever if M2's numbers miss (and for 4+ players).

### 3.5 Tests

- 3-player Kuhn: the known equilibrium family (Szafron et al., 2013) -
  NashConv near 0 and strategies inside the family.
- 3-player Leduc: NashConv falls under a set bound.
- Terminal evaluator against brute force: random ranges, boards, every
  terminal kind, to 1e-9.
- Heads-up subgame consistency: a 3-way tree in which one seat always folds
  equals the heads-up engine's solve of the rest (within float noise). As
  built (M3): the engine with **two seats** against the heads-up engine on
  a river and a turn with raises: each player's value of the game within
  0.2% of the pot, NashConv under 0.1% (it caught the stall above).
- Determinism: 1, 3 and 9 threads give the same bits.

## 4. Trees and cost

**Measured (M2, 2026-12-02)** with `examples/bench_multi.rs` on the M2 Pro
(10 cores, 16 GB), 9 threads. Spots from the 6-max 100bb chart set
(`tests/scripts/rail-solver/multiway.test.ts`: each seat's preflop range,
the pot and stack at the flop), flop Ks5h3s, the set's rake (5%, cap 3 bb);
all-in on every street (at most 3 pots), all-in threshold 0.1, minimum bet
1, no raises; DCFR α 1.5, β 0, γ 2. Accuracy is **NashConv, the sum of the
three players' best-response gains, in % of the pot**, measured every 20
iterations; times include the measurements (one costs about two
iterations) and are to the first measurement under the mark. Hands are the
combos left once the board is out (BB, opener, caller).

| Spot (pot, stack, hands) | Preset | Nodes | Entries | Memory f32 / i16 | f32: to 2.5% · to 1% | i16: to 2.5% · to 1% |
|---|---|---|---|---|---|---|
| UTG open, BTN and BB call (8, 97.5; 218/274/159) | **Fast** | 2.71 M | 557 M | 5.0 / 2.8 GB | 80 it 4.9 min · 120 it 7.3 min | 80 it 4.8 min · 140 it 8.4 min |
| | **Standard** | 4.60 M | 944 M | 7.8 / 4.7 GB | 80 it 9.6 min · 140 it 15.7 min ¹ | 100 it 9.6 min · 160 it 15.2 min |
| CO open, BTN and BB call (8, 97.5; 253/393/161) | **Fast** | 2.71 M | 691 M | 6.0 / 3.3 GB | 80 it 5.8 min · 120 it 8.8 min | 80 it 5.8 min · 120 it 8.8 min |
| | **Standard** | 4.60 M | 1,171 M | 10.3 ² / 5.6 GB | not run ² | 80 it 10.9 min · 140 it 19.0 min ³ |
| CO open, BTN calls, BB squeezes, both call (45.5, 85; 247/104/80) | **Fast** | 0.86 M | 97 M | 1.0 / 0.6 GB | 60 it 0.9 min · 80 it 1.2 min | 60 it 0.9 min · 80 it 1.2 min |
| | **Standard** | 1.26 M | 139 M | 1.4 / 0.8 GB | 60 it 1.2 min · 80 it 1.6 min | 60 it 1.3 min · 80 it 1.6 min |

¹ 7.8 GB of f32 on a 16 GB machine pages (550 s of system time): slower
per iteration than 16-bit. The app's rule (f32 only within two fifths of
memory, 6.4 GB here) picks 16-bit for it, rightly. ² Over the 10 GB cap of
these runs; estimated by `memory_estimate`. ³ 8.1 s an iteration, with
390 s of system time: at 5.6 GB beside the desktop's own use the machine
was already compressing memory.

Memory is the process's peak (resident). `memory_estimate`, which counts
the tree without building it (under a second) and so can refuse a tree
before anything is allocated, was never below it and within 5% of it
(8% for the run that paged). Storage is
8 bytes an entry in f32 and 4 in 16-bit; the rest (the game's nodes, the
boards' tables, the scratch) is about 0.5 GB on these trees. 16-bit
storage costs a few more iterations to 1% and nothing per iteration.

Per iteration (9 threads, measurements included): Fast 3.6 s (UTG) and
4.4 s (CO, wider ranges), Standard 5.7 s (UTG) and 8.1 s (CO), the 3-bet
pot 0.9 and 1.2 s. About two thirds of it is terminal values (§3.3, a
profile of one thread): the river holds most of a flop tree's terminals.

**Reading the figure.** The heads-up engine's % of the pot is the
exploitability, half its NashConv (the mean over two players). The figure
here is the sum over three players, so 2.5% here is about 0.8% per player:
on a par with the library's 1% target; 1% here is stricter than the
library.

**Chance sampling does not pay.** River sampling (`MultiConfig.sampling`,
the heads-up engine's strata: an iteration walks a quarter of the river
cards, weighted up) makes an iteration 3× cheaper (1.9 s against 5.7 s on
UTG Standard) but each river node is updated a quarter as often: 13.4% of
the pot after 100 sampled iterations (194 s) against 7.6% after 40 full
ones (226 s). Stopped there. Sampling only
the first 60 iterations does no better: 11.8% at 233 s and 6.2% at 350 s,
against 7.6% at 226 s and 3.9% at 343 s without.

The library-like tree (flop-m1: two flop sizes and a raise) is about three
times Standard's (the plan's count of edges), so by these figures roughly
20+ GB in f32, 12 in 16-bit and three quarters of an hour (not run). Not
for v1.

Plus a **Custom sizes** editor (the Custom solver's chips, per street and
seat), with the same "a tree over N× Standard will be slow" line.

### 4.1 Go / no-go

**Go**, with Fast as the default and Standard as the slower choice:

- **Fast, to 2.5% of the pot, is the default.** About 5–6 minutes on a
  single-raised three-way flop and a minute in a 3-bet pot; 7–9 minutes to
  1% for whoever wants it. 5–6 GB in f32, which fits two fifths of a 16 GB
  machine, so f32; 16-bit (3 GB) on 8–12 GB machines at the same speed.
  2.5% here is about 0.8% per player, the library's own accuracy.
- **Standard is viable as an opt-in preset, not as the default.** 16-bit
  on 16 GB (4.7–5.6 GB; f32 would page): 10–11 minutes to 2.5% on
  single-raised pots, 15–19 to 1%; a 3-bet pot in under 2. The setup
  line shows the estimate, so the user chooses knowingly.
- **If Standard has to become the default**, the narrowest change is its
  accuracy, not its tree: Standard to 2.5% (10–11 min) instead of 1%
  (15–19). Sampling is measured as a loss above; buckets are out of scope.
  The engine's own next steps (summing more sibling terminals in one
  sweep, keeping a folded player's blocker set across a street's
  terminals) are worth perhaps 1.3–1.5×, not 2×. Finer turn and river
  sizes stay with M7's live re-solve of one turn.
- These are the defaults the app's setup uses: target 2.5%, check every 20
  iterations, plateau stop at under 5% in 60 iterations (none of the runs
  above plateaued before 1%), f32 when `memory_estimate` fits two fifths
  of memory, else 16-bit, refusing a tree whose 16-bit estimate does not;
  DCFR with γ 3, the library's own (`TURN_DCFR`): on UTG Fast it is 12–15%
  lower than γ 2 at every check (2.81/1.69/1.12/0.81% at 60/80/100/120
  iterations against 3.18/1.95/1.31/0.95%), about a tenth fewer
  iterations, at no cost. The table above is γ 2.

## 5. Steps

The Rail way: each step a worktree agent, a PR into `prestaging`, reviewed
and merged when CI is green; benchmarks and long solves only outside Mon–Fri
08–16. UI is designed on the canvas first.

| Step | What | Done when |
|---|---|---|
| **M0** | Canvas page `ideas-multiway`: the notice's button, the tab, the setup, the progress, the 3-seat result view | the owner approves it |
| **M1** | `multi` game and tree for 3 seats (§3.1), DCFR (§3.2) with the brute-force terminals, NashConv; 3p Kuhn and Leduc | §3.5's Kuhn, Leduc and brute-force tests pass |
| **M2** | Fast terminals (§3.3), parallel turns, f32/i16; `examples/bench_multi.rs` on real 3-way spots from the charts (UTG–BTN–BB SRP, CO–BTN–BB SRP, a 3-bet pot) | evaluator matches brute force; deterministic across threads; **benchmark table filled in §4**, presets fixed (go/no-go) |
| **M3** | Result format: chunk header with `players: 3` and the seats, per-seat strategies, EV and ranges per node; Rust encoder, TS decoder in `web/src/lib/solver` (the app reads it from there) | round-trip test; an older app refuses the chunk cleanly |
| **M4** | App backend: `multiway_solve_start / result / cancel`, `multiway://progress` and `done` events, one solve at a time (shared with the nodelock's lock), memory refusal; rows in `node_locks` with `set_id = 'multiway'`, folders with scope `multiway` (migration 0034); `.railsolve` carries them | commands and store tests; export → import → same chunk (done, below) |
| **M5** | App UI: the notice's button, the **Multiway** tab, the setup prefilled from the line (charts' ranges for the three seats - the range walk extended past two seats), presets, solve and progress | from the screenshot's line (UTG open, BTN call, BB call) to a running solve |
| **M6** | Result view: three seats on the strip, the actor's strategy grid, EV and ranges for each player, filters, turns and rivers from the solve | the owner walks a solved spot to the river |
| **M7** (optional) | Live turn re-solve with finer turn and river sizes, as the library's live turns | measured after M6 (done: below) |

M1 and M2 are the risk; nothing in the app starts before M2's go/no-go.

**M1 as built (2026-12-01).** `rail_solver::multi`: `game.rs` (the tree for
2–3 seats: limit and no-limit streets, a fold leaves the others playing, one
stack, exact chance weights), `cfr.rs` (`MultiSolver`: DCFR, brute-force
terminals, `values`, `nash_conv`), `toy.rs` (Kuhn, Leduc), `holdem.rs`
(`build_holdem`: board, a range per seat, menus per street). Tests: heads-up
Kuhn -1/18 and Leduc -0.0856; three-player Kuhn NashConv under 1e-6 after
3,000 iterations, the second player's value -1/48 and the first never betting
J, as in every equilibrium; three-player Leduc 0.54% of the pot after 400; a
three-way river under 0.04% of the pot after 300, its values adding up to the
pot; the menu's merge and all-in rules as the heads-up builder's. Not yet:
fast terminals, parallel turns, f32/16-bit storage, a plateau stop (M2).

**M2 as built (2026-12-02).** `rail_solver::multi`: `terminal.rs` (the
fast terminals of §3.3: every kind as pair sums by inclusion-exclusion over
the 52 cards, from a set's total, per-card weights and 52 × 52 hand matrix;
the three-way showdown as two pair sums plus its tie class; a fold and a
call that are both terminals summed in one sweep; f64 card sums for f64
storage and the tests, f32 for f32 and 16-bit solves), `solver.rs`
(`MultiSolver`: a flat tree, per-depth scratch, f64/f32/16-bit storage,
the turn subtrees on a rayon pool with the heads-up engine's
collect/solve/back-up split, a traverser's own fold answered without
walking what follows, optional river sampling, `nash_conv`, `run` with
target, plateau, cap, cancel and progress events), `spot.rs`
(`MultiSpotInput`, the JSON the app sends; `memory_estimate` from a counted
tree, before anything is allocated), `reference.rs` (M1's solver, the
reference). Tests (`tests/multi.rs`, 18): fast terminals equal brute force
to 1e-9 on random ranges over five river boards (a board everyone plays,
paired boards, rake, heads-up), Kuhn, Leduc and a turn; values and best
responses equal the reference's; 1, 3 and 9 threads give the same bits;
every storage solves a three-way river; the run loop's four stops; the
memory estimate within 0.8-1.5× of what the solver holds. The benchmark:
`examples/bench_multi.rs` on spots from the 6-max 100bb charts
(`tests/scripts/rail-solver/multiway.test.ts` writes them). Not yet: the
heads-up subgame consistency test of §3.5 (a seat that always folds against
the heads-up engine), and per-node EVs and ranges for the result (M3).

**M3 as built (2026-12-02).** The result chunk: `multi/chunk.rs`
(`encode_multi_chunk`, a decoder for tests and the app's backend,
`stored_nodes`), `MultiSolver::node_values` (per-node EVs) and the
TypeScript decoder `web/src/lib/solver/multiway.ts` (`decodeMultiwayChunk`,
exported from `lib/solver`), which the app reads it with. No TypeScript
encoder (§3: no twin).

- **A sibling of the flop library chunk, not a new layout of it.** The
  envelope is `flopLibrary.ts`'s byte for byte (magic, u16 layout, u16,
  u32 header length, a JSON header, the binary padded to 4), with its own
  magic `RMWY` and the u16 after the layout holding the player count
  (`RFLB` keeps a reserved 0 there). The body is not an `encodeSolution`
  (three seats, chance nodes, two streets), so a layout 2 of `RFLB` would
  have every heads-up reader branch on the layout for a body it cannot
  read. With a magic of its own every heads-up reader, of any app version,
  refuses it at the first four bytes ("not a flop library chunk"; this
  build's `chunkHeader` and the native `chunk::decode` name it: "a
  3-player multiway chunk, not a heads-up …"), and the multiway reader
  refuses a heads-up chunk the same way. Header `version: "multiway/1"`;
  another layout, version or a player count other than 2 or 3 is refused
  by name ("multiway chunk layout 2, this build reads 1", "a 4-player
  chunk: this build reads 2 or 3 players"), as are cut-short and run-on
  bytes. An older app that finds such a row (`openLock`) does not open it:
  `decodeChunk` throws and it returns false.
- **Header** (`MultiChunkHeader`): `version`, `players`, `seats` (names,
  first to act first), `board`, `pot` (no one's) and `stack` (each seat's
  chips behind), `rake`, `tree` (the menus per street and seat, raise caps,
  all-in threshold, minimum bet: what a re-solve below the stored streets
  needs), `streets` (stored, e.g. `["flop", "turn"]`), `iterations`,
  `stoppedBy`, `nashConvPct`, `gains`, `values` (each seat's EV of the
  game), `storage`, `dcfr`, `n` (hands per seat), `source` (free-form: what
  the app solved it from - set, line, names) and `nodes`. A node: `kind`,
  `player` (-1 for a deal), `street`, `labels` (an action node's:
  `F X C B6.6 R20 A97.5`, a bet's street total as the heads-up labels),
  `children` (chunk indices, -1 where the hand ends; `[]` for a deal below
  the stored streets), `contrib` (each seat's chips in since the root) and
  `live` (a bit per seat still in). Nodes are in pre-order from the root;
  a parent is not stored (its children say it) and a deal's `cards` only
  when they are not every card off the board in card order (today they
  always are). The decoder fills in parents, paths (`X-X-B2.64-C-C|Td|X`,
  as the heads-up chunk's), the pot, to-call, behind and each action's
  `ActionInfo` (amount, street total, size in pots) from the
  contributions.
- **Per hand**: each seat's combo indices (u16) and initial weights (f32);
  then per action node the actor's average strategy `[action][hand]` as
  u16 (1/65535, renormalised on decode, as the heads-up chunk), the
  actor's **EV per action** and every other live seat's **EV at the node**
  as i16 blocks with an f32 scale each (max |EV| / 32767: 0.003 bb at
  100 bb). EVs are net chips from the root given the hand is held at the
  node (the heads-up chunk's convention: the counterfactual value over the
  weight of the opponents' deals compatible with the hand), from one
  evaluation walk per player recording at the stored nodes. 16 bits, not
  the heads-up chunk's float32: they are half of a turn chunk, and nothing
  grades hands against a multiway solve. A folded seat has no EV block; the
  actor's EV at the node is its strategy times its action EVs. **Ranges are
  not stored**: a seat's reach at a node is its initial weight times its
  own strategy along the path, the hands holding a dealt card removed
  (`ranges(node)`; within the strategies' quantisation, under 1e-3).
- **No compression in the format**, as the heads-up chunk. gzip takes a
  flop-and-turn chunk to 55–60% (zstd -3 the same); the app may keep it
  zstd-compressed at rest (`rail-store` links zstd) if the size matters.
- **Which streets: the flop and the turn, rivers re-solved** (the app's
  `streets: 2`; `1` stores the flop only, `3` everything). Measured with
  `examples/bench_multi.rs --chunk` on the M2 spots (Fast and the 3-bet
  pot solved to 2.5%; Standard single-raised pots encoded unsolved, the
  same bytes but for the numbers):

  | Spot | Preset | Turn decisions | Flop only | Flop and turn (JSON of it) | gzip |
  |---|---|---|---|---|---|
  | UTG–BTN–BB SRP | Fast | 3,528 | 37 KB | 9.2 MB (0.7) | 5.5 MB |
  | | Standard | 6,468 | 60 KB | 16.8 MB (1.3) | - |
  | CO–BTN–BB SRP | Fast | 3,528 | 46 KB | 11.2 MB (0.7) | 6.9 MB |
  | | Standard | 6,468 | 80 KB | 20.5 MB (1.3) | - |
  | CO–BTN–BB 3-bet pot | Fast | 3,969 | 44 KB | 7.3 MB (0.9) | 4.0 MB |
  | | Standard | 6,909 | 63 KB | 12.6 MB (1.5) | 6.7 MB |

  Every street of the 3-bet pot's Fast tree is **581 MB** (304 gzipped):
  the rivers are 98–99% of a tree's strategy entries (1.18 M river
  decisions against 3,528 turn ones on UTG Fast), so they cannot be
  stored. The flop alone is tiny but leaves every turn to a re-solve that
  differs from the solve the user waited for. Stored turns show every turn
  card exactly as solved, at once; a river is then a three-way river
  re-solved from the stored ranges at its deal (not measured: by UTG
  Fast's figures one river subtree is about 0.25 ms of one core an
  iteration, 3.5 s × 9 threads over ~134,000 of them, so a few hundred
  iterations well under a second). Encoding takes 1–8 s (one evaluation walk per player)
  inside the solve's memory (UTG Fast: 4.93 GB peak against the 4.99 GB
  estimate); decoding 60 ms (UTG Fast) to 110 ms (3-bet Standard) in
  TypeScript, and a node's strategy, EVs and ranges under 0.2 ms.
- **Tests.** `tests/multi_chunk.rs`: a three-way turn with a raise
  encoded with every street and with the turn only (the river deals cut)
  decodes to the solver's tree, strategies (5e-5), EVs (one 16-bit
  quantum) and reach (1e-3); the EVs are consistent (a fold's EV is minus
  what the actor put in, an action's EV is the actor's EV at the decision
  below, the seats' values add to the pot less rake, folded seats have
  none); a run's measurement and the `source` reach the header; bad bytes
  are refused by name, and the heads-up decoder refuses the chunk. The
  fixture `tests/fixtures/multiway-chunk.{bin,json}` - a three-way flop
  stored as the app stores it, with the solver's own numbers - is decoded
  by `tests/test/solver/multiwayChunk.test.ts` (TypeScript: the tree, the
  numbers within quantisation, the betting, the cut river deals, and the
  refusals of the heads-up readers, of an app before M3 and of the
  multiway reader) and by the Rust test. `RAIL_MULTIWAY_FIXTURE=1 cargo
  test --release -p rail-solver --test multi_chunk write_the_fixture --
  --ignored` rewrites it.
- **Engine follow-ups.** `MULTI_DCFR` (γ 3) is the multiway default
  (§4.1; `bench_multi` uses it). The §3.5 consistency test (two seats
  against the heads-up engine) found the stall of §3.2, now fixed.

**M4 as built (2026-12-02).** The app's backend, `app/src-tauri/src/multiway_solve.rs`
(registered in both handler lists of `lib.rs`), the store's migration 34,
and the TypeScript bindings. No UI.

- **Commands.**
  - `multiway_memory_estimate(spot, storage?, threads?)` → `MemoryEstimate`
    `{ storage: "f32"|"i16", memoryMb, f32Mb, i16Mb, totalMemoryMb|null,
    budgetMb|null, fits, refusal|null, threads, nodes, decisions, entries,
    hands[] }` (MB = 10⁶ bytes, rounded up). Async: the tree is counted,
    not built (under a second).
  - `multiway_solve_start(req)` → the row's id (also the job's). `req` is
    `MultiwayRequest` (camelCase): `spot` (`MultiSpotInput`), `seats` (a
    name per seat, first to act first), `name`, `folderId?`, `preset?`
    (kept on the row), `targetPct?` (2.5), `maxIterations?` (1000),
    `checkEvery?` (20), `storage?` (`auto` | `f32` | `i16`), `threads?`
    (all cores but one), `source?` (into the chunk's header and the row).
    Plateau stop as §4.1 (under 5% in 60 iterations), DCFR `MULTI_DCFR`.
    Refused: seats that do not match the ranges, a bad spot, **a tree over
    the memory** (below), **another solve running** - nodelock, Custom or
    multiway: `nodelock_solve.rs`'s `Running` is now one slot for both
    kinds ("a nodelock or Custom solve is running: …" / "a multiway solve
    is running: …"; a nodelock start keeps "a nodelock solve is already
    running"). Before the solver is built the nodelock's warm solver is
    freed (`release_warm`). The row is saved `solving` before the answer.
  - `multiway_solve_cancel(id)` → bool. `multiway_solve_status()` → `{ id,
    progress|null }` of the running solve, or null (a window that opens
    while one runs). `multiway_solve_result(id)` → the solved row and its
    chunk as one frame (`nodelock_get`'s: u32 LE JSON length, the row's
    JSON, the chunk), no bytes unless the row is a multiway row, `solved`
    and has a chunk. `multiway_list()` → the Multiway rows (DTOs as
    `nodelock_list`'s), newest change first.
  - Open any row with `nodelock_get`; rename (`nodelock_rename`), delete
    (`nodelock_delete`, `nodelock_delete_preview`), move (`nodelock_move`),
    folders (`nodelock_folders`, `nodelock_folder_save` with `scope:
    "multiway"`, `nodelock_folder_delete`) and files (`solve_export`,
    `solve_import`) are the nodelock store's commands, unchanged.
- **Events.** `multiway://progress` `{ id, phase: "solving"|"saving",
  iteration, percentPot|null, elapsedMs, etaMs|null, memoryMb, targetPct }`,
  at most ten a second and at every measurement; `saving` once, while the
  chunk is encoded and stored (1–8 s on real spots). `multiway://done` `{
  id, ok, error|null, stats|null }`, sent after the row is saved and the
  slot freed; `error` is `cancelled`, `deleted` (the row was deleted while
  it ran: it is not brought back) or why it failed (a panic too); `stats`
  (`MultiwayStats`) `{ iterations, nashConvPct|null, stoppedBy, seconds,
  peakMb, threads, storage, values[], gains[], chunkBytes, seats[] }`
  whenever iterations ran.
- **Memory**, as the nodelock: `auto` takes float32 when its estimate fits
  two fifths of the computer's memory, else 16-bit; a start whose storage's
  estimate is over two fifths is refused ("This tree needs about 7.8 GB in
  16-bit storage; a solve may take two fifths of this computer's 16.0 GB,
  6.4 GB. Choose fewer sizes or narrower ranges."; a forced float32 that
  16-bit would fit says "Choose 16-bit storage"). The memory is asked of
  the OS on macOS only (`hw.memsize`, as `nodelock_engine_info`): on
  Windows `totalMemoryMb` is null, `auto` takes 16-bit and nothing is
  refused - the same gap the nodelock has (follow-up below).
- **Rows** (`node_locks`, `set_id = 'multiway'`, `rail_store::MULTIWAY_SET_ID`):
  `line` `m-` + 12 hex of `lock_hash` (SHA-256 of `[spot, seats]` as JSON),
  `flop` the board's first three cards (`Qs7h2d`), `turn`/`river` and
  `street` for a later board, `node_path` empty, no parent, `engine`
  `native`, `preset`, `lock_json` = `LockJson` `{ version: 1, kind:
  "multiway", spot, seats, preset, targetPct, maxIterations, checkEvery,
  storage, threads, source }` (what "Edit spot as new" needs),
  `summary_json` = `MultiwayStats`, `iterations`, `exploitability_pct`
  (NashConv % of the pot), `seconds`, `peak_mb`, `threads`; `result` the
  `RMWY` chunk, flop and turn (`streets: 2`). Statuses: `solving` →
  `solved` | `cancelled` (no chunk, its stats kept) | `failed`; a row still
  `solving` at the next start becomes `cancelled` (`cancel_solving`).
- **Compression.** The store keeps a multiway row's chunk zstd-compressed
  (level 3): `save_node_lock` compresses when `set_id = 'multiway'`,
  `Reader::node_lock` decompresses any blob that starts with zstd's magic
  `28 b5 2f fd` (no chunk starts so: `RFLB`, `RMWY` are ASCII) and gives
  `result_size` as the chunk's own size; a listing's `result_size` is the
  stored, compressed size. No column, nothing for a reader to do.
- **Migration 34** (`0034_multiway_solves.sql`): `node_lock_folders` rebuilt
  so `scope` takes `multiway` (SQLite cannot change a CHECK); rows, parents,
  places and the cascade kept (the copy's foreign key points at itself until
  the rename, foreign keys deferred to the commit). `SCHEMA.md` updated.
- **Older apps.** An app before M4 cannot open a version-34 store (the
  store refuses a newer schema). Within this build `Reader::node_locks`
  (`nodelock_list`) leaves multiway rows out, so My nodelocks and the
  Custom tree never see one, and the trees' `inScope` is by
  `scopeOfRow(row)` (`locks` / `custom` / `multiway`). A **`.railsolve`
  with a multiway solve is written as version 2** (else 1, as before): an
  older app refuses it ("a newer Rail wrote this file") rather than
  importing a multiway row as a nodelock. The file carries the chunk as
  solved (uncompressed); import gives it a new id, the top level of the
  Multiway tab.
- **TypeScript.** `app/src/lib/ipc.ts`: types `MultiwaySpot`,
  `MultiwayBetMenu`, `MultiwaySolveRequest`, `MultiwayStorageChoice`,
  `MultiwayMemoryEstimate`, `MultiwayProgress`, `MultiwayDone`,
  `MultiwayStats`, `MultiwaySolveStatus`, `MultiwayLockJson`; constants
  `MULTIWAY_SET_ID`, `MULTIWAY_PROGRESS_EVENT`, `MULTIWAY_DONE_EVENT`;
  `ipc.multiwayMemoryEstimate(spot, storage = "auto", threads = null)`,
  `ipc.multiwaySolveStart(req)`, `ipc.multiwaySolveCancel(id)`,
  `ipc.multiwaySolveStatus()`, `ipc.multiwaySolveResult(id)` (a
  `NodeLock` or null), `ipc.multiwayList()`; `onMultiwayProgress(cb)`,
  `onMultiwayDone(cb)`; `NodeLockScope` takes `"multiway"`.
  `app/src/solver/multiway/native.ts`: `solveMultiway(req, onProgress,
  signal, onStart?)` (listens first, early events kept, cancel on the
  signal → `AbortError`, resolves `{ id, stats }`), `multiwayData` (`list`,
  `estimate`, `status`, `cancel`, `open(id)` → `{ row, chunk }` decoded),
  `multiwayLockOf(row)`, `isMultiwayRow`. `nodelock/data.ts`:
  `isMultiwayRow`, `scopeOfRow`, `nodelockData.multiway()`;
  `NodelockTree` with `scope="multiway"` lists `multiwayList`'s rows and
  the `multiway` folders. `src/solver/door.ts` exports
  `decodeMultiwayChunk`, `isMultiwayChunk`, `multiwayChunkHeader` and
  their types (the app's one door to the web's solver library).
- **Tests.** `rail-store` (`node_locks.rs`):
  `multiway_solves_are_compressed_and_kept_apart` (stored as a zstd frame,
  read back byte for byte, out of the history, `multiway_solves`, folders,
  move, rename, folder delete), `migration_34_keeps_the_folders` (a
  subfolder copied before its parent, scopes, the cascade, the renamed
  foreign key). `rail-app`: `multiway_solve::tests` (`storage_and_refusal`,
  `the_rows_shape`, and `commands::a_solve_through_the_commands` on Tauri's
  mock runtime with a store: the estimate, a tiny three-way turn solved
  into a Multiway folder - progress, `saving`, done, the saved row and its
  chunk decoded with the stored turn and river, the lists - then a long
  solve: a second multiway start and a nodelock start refused, the status,
  a cancel, the row `cancelled` with no result);
  `solve_file::tests::a_multiway_solve_exports_and_imports_the_same_chunk`
  (a real chunk saved compressed, exported as `solve_export` reads it, a
  version-2 file, imported into another store: the same bytes). The
  nodelock's and the multiway's command tests take turns
  (`nodelock_solve::SOLVE_TESTS`). Vitest `tests/test/appMultiwayNative.test.ts`
  (the commands' arguments, early events, cancel, refusal, `open` decoding
  the M3 fixture, the trees' scopes); the event stub
  (`tests/test/support/tauriEvent.ts`) now delivers `fireEvent`s.

**For M5.** Show the memory line from `multiwayData.estimate(spot,
storage)` (debounced: it counts the tree); disable Solve with
`estimate.refusal` when `!fits`. Start with `solveMultiway(req, onProgress,
signal, onStart)`: `onStart` gives the row id at once (the row is already
in `multiwayList()` as `solving`; call `nodelockData`'s change signal or
re-read the tree), progress has `phase`, `iteration`, `percentPot`,
`etaMs`, `memoryMb`. On the tab's mount, `multiwayData.status()` says
whether a solve runs (and its last progress): subscribe with
`onMultiwayProgress` / `onMultiwayDone` to follow it. The tree is
`NodelockTree scope="multiway"` (its route param and empty text are still
My nodelocks': M5 gives it its own); folders are saved with `scope:
"multiway"`. A solved row opens with `multiwayData.open(id)` (row + decoded
chunk); "Edit spot as new" reads `multiwayLockOf(row)`. Nothing refuses a
drag of a multiway row into a My nodelocks folder in the store (as with
Custom rows): the tree only offers its own folders.

**Left for later.** Windows (and Linux) memory: the OS is asked on macOS
only, so a Windows start is never refused and `auto` takes 16-bit
(`GlobalMemoryStatusEx` would close it, for the nodelock too). The
TypeScript worker nodelock engine (the web's, not used by the app's
native path) does not take the backend's slot.

**For M4–M6.** M4: after `run`, `encode_multi_chunk(&mut solver,
&MultiChunkInput { spot, seats, run: Some(&result), streets: 2, dcfr:
MULTI_DCFR, source })` gives the row's `result` (set_id `multiway`); a
`.railsolve` carries it as any chunk. An app before M4 lists rows of any
set: make sure it does not offer a `multiway` row as a nodelock (it would
fail to open it, cleanly). M6: `decodeMultiwayChunk` gives the tree and,
per node, the actor's strategy and action EVs, every live seat's EV and
every seat's reach. A river is a deal with `cut: true`: re-solve it from
`ranges(deal)` (each seat's hands are `hands[seat]`, combo indices), the
board plus the path's cards, pot `header.pot + Σ contrib`, stack
`header.stack - contrib` of a live seat, `header.tree`'s last-street menus
and rake. A seat that folded earlier still blocks cards there: the game
cannot yet start with a seat folded (`GameSpec` has no live mask at the
root), so M6 adds one or plays the two live seats with the folder's
blockers dropped.

**M5 as built (2026-12-02).** The app's UI: the Library's door, the
**Multiway** tab, the setup prefilled from the line, the solve and its
progress, how it ended. No result view yet (M6). Built on the canvas boards
MW-A (the "card" door), MW-B, MW-C and MW-E.

- **What the user sees.** (1) The Library walked to a three-way flop (UTG
  opens, BTN and BB call): the old notice becomes a card - "A 3-way flop:
  UTG, BTN and BB. The library solves heads-up flops only; this one you can
  solve on this computer." - with the three seats (order after the flop, a
  13×13 thumbnail of the chart range in the seat's colour, % and combos) and
  **Solve this 3-way spot** ("Opens the Multiway tab. Nothing starts yet.").
  A line with four or more players says why Multiway cannot take it. The
  switch gains **3 Multiway** while that line is on screen. (2) The button
  opens `#/solver/multiway`: the tree of saved multiway solves on the left
  (`NodelockTree scope="multiway"`), the setup on the right - Spot (the
  seats' preflop acts as pills, who folded, pot, stack, rake, an optional
  name, default `UTG · BTN · BB · Q♠7♥2♦`), Ranges (the three seats as
  pickers, "From chart" / "Edited"; the Custom solver's `RangeEditor` with
  From chart and Saved ranges), Flop (the Custom solver's deck, Random,
  Clear), Sizes (**Fast** | Standard | Custom sizes; the bets and raises per
  street as chips, editable on Custom), Accuracy (**Quick · 2.5%** | Fine ·
  1%), and a footer: the memory bar against the computer's memory with the
  tick at two fifths ("About 5 GB of 17.2 GB · float32"), a rough time
  ("About 4–7 min here · an estimate") and **Solve on this computer** ("Pick
  three flop cards" until there is a flop). A tree over two fifths shows the
  backend's refusal in red and Solve stays off; a nodelock or Custom solve
  running says so ("A nodelock is solving (…). Start this one when it is
  done.") and Solve waits. (3) Solve: the row is saved, the route becomes
  `#/solver/multiway=<id>` (the row selected in the tree, a spinner on the
  tab and the row), and the progress panel shows the bar (busy until the
  engine has a pace, then the share), "62% · about 1:20 left · 3.1% of the
  pot", a log-scale sparkline of the accuracy by iteration with the target
  dashed, Cancel, and Iteration / Accuracy / Elapsed / Left / Memory /
  Target. "Saving the solve…" while the chunk is stored. (4) Done: the same
  route shows how it ended - a badge (green "Accuracy 2.31%" at the target,
  amber "Stopped at 3.4%" on a plateau or the cap, red Cancelled / Failed),
  iterations, time and peak memory, each seat's EV (share of the pot, bb,
  bordered in the seat's colour), "The three players' strategies open
  here." (M6's place) and **Solve again** (the spot back in the setup).
  New spot (top row) goes back to the setup.
- **The range walk past two seats.** `multiwayLineSpot(charts, lineKey)` in
  `web/src/lib/analysis/flopJob.ts`: every player who sees the flop, first
  to act after it first, each seat's range read as `lineSpot`'s walk does
  (`preflopRangeOf` before the first postflop action), the pot, each seat's
  stack behind, the effective (smallest) stack and the set's rake. It gives
  the M2 benchmark fixtures exactly and `lineSpot`'s ranges on heads-up
  lines (tests). The app reaches it through `solver/door.ts`.
- **The door.** A new host slot `multiway?: (end) => ReactNode` (`host.tsx`,
  `SolverMultiwayEnd { set, line, players }`), rendered by `SolverLibrary`
  where the preflop end is `multiway`; the web sets none and keeps its
  notice. The app's `multiwayDoor` (`MultiwayDoor.tsx`) reads the line's
  ranges (`lineInput`, cached per line) for the seat chips and notes the line
  as three-way for the switch.
- **The tab's rule** (`multiwayTabShown`): shown while it is the tab open,
  the Library's line ends three-way (set by the door, cleared by the next
  library view of another line), a multiway solve runs, or saved multiway
  solves exist (`multiway_list`, read when the Solver opens and after each
  solve). Route: `#/solver/multiway`, `#/solver/multiway=<id>`
  (`MULTIWAY_PARAM`, `multiwayParam`, `multiwayIdOf`).
- **The request** (`spot.ts`, pure): `setupFromLine` → `MultiwaySetup` (seats,
  acts, folded, chart ranges, ranges, pot, stack, rake, board, preset,
  Custom's sizes, target, name) → `spotOf` / `multiwayRequestOf`. Every
  seat the same menu: Fast flop 33%, turn and river 75%; Standard flop 33%
  and 75%; all-in up to 3 pots; no raises (`raiseCaps` 0, or 1 on a street
  where Custom has raise sizes); all-in threshold 0.1, minimum bet 1; the
  set's rake; `storage: "auto"`; `source` `{ set, line, seats, acts, folded,
  preset }` (so Edit spot as new / Solve again can rebuild the pills:
  `setupFromLock`). `timeEstimate`: M2's figures (≈ 6.5 ns an entry an
  iteration over 9 threads + 0.3 s; 80 iterations to 2.5%, 130 to 1%),
  shown as a range ×0.75–×1.4 and labelled an estimate.
- **The store** (`session.ts`, a small external store as the nodelock's):
  the form (kept across tabs), the running solve (progress, the accuracy
  samples, the share), the last end, the saved count, the three-way line.
  `attachMultiway()` (the Solver's mount) listens to `multiway://progress` /
  `done` for the window's life and asks `multiway_solve_status`: the tab
  opened again, or another window, finds the running solve and follows it.
  `startMultiway(req)` runs `solveMultiway` (its own progress; the events
  cover a re-attached solve) and resolves at the start's answer: a refusal
  comes back as its message. `cancelMultiway` aborts its own request or
  calls `multiway_solve_cancel` for a re-attached one.
- **The tree** (`NodelockTree`, scope `multiway`): its home param, "No
  multiway solves yet", the label "Multiway solves"; a row opens its tab at
  any status (progress, or how it ended); the running multiway solve gives
  the row its spinner, bar and Cancel; Edit spot as new fills the setup from
  `lock_json`; no nodelock queue rows, no import auto-open. Hover cards hide a
  multiway row's line hash and name its preset.
- **Files.** New `app/src/solver/multiway/{spot.ts, session.ts, seats.tsx,
  MultiwayDoor.tsx, MultiwaySetup.tsx, MultiwayProgress.tsx, MultiwayTab.tsx,
  multiway.module.css}`; changed `screens/Solver.tsx`,
  `nodelock/SolverTabs.tsx` (the fourth tab, its "3" and spinner),
  `nodelock/tree/{NodelockTree,HoverCard}.tsx`, `custom/CustomSetup.tsx`
  (`BoardPicker`, `PresetMenu` exported), `solver/door.ts`, `i18n/{en,hr}.ts`
  (`nodelock.multiway`), and on the web side `components/solver/{host.tsx,
  SolverLibrary.tsx}`, `lib/analysis/flopJob.ts`.
- **Tests.** `tests/test/appMultiwayTab.test.ts` (25): the walk equals the
  three M2 fixtures (UTG–BTN–BB, CO–BTN–BB, the 3-bet pot) to 1e-6, the
  seats' order, `lineSpot` on heads-up lines; the tab's rule and route, the
  switch with and without the tab; the form from the screenshot's line and
  its Fast request (menus, caps, rake, name, source), Standard, Custom,
  problems, `setupFromLock` round trip, the time estimate; the store - a
  solve started, its progress samples and share, its end, a refusal, a solve
  re-attached; and rendered: the setup (line, presets, memory and time, a
  refusal, another solve, no flop), the progress, the end (target, plateau,
  cancelled), the door (three seats and four). `appI18n` takes "Multiway"
  as the same word in Croatian.
- **Seen in a browser** (the app's Vite server with Tauri's IPC mocked in
  the page): the Library door on `rffcfc`, the setup, a random flop with the
  memory line and estimate, Standard refused at 7.8 GB, Custom's chips, a
  solve's progress and its end with the row selected.

**For M6.** The result view plugs into `MultiwayTab.tsx`'s `SavedSolve`:
where the row is `solved`, open it with `multiwayData.open(id)` (row +
`decodeMultiwayChunk`) and render the three-seat view below (or in place of)
`EndPanel`; the line "The three players' strategies open here." marks the
spot. It has the row (`lock_json` = `MultiwayLockJson`: spot, seats,
preset, target, `source` with set, line, acts, folded), `summary_json`
(`MultiwayStats`: iterations, nashConvPct, stoppedBy, values, gains, seats)
and the chunk. The seat colours are `seatClass(order)` in `seats.tsx`
(`--seat`: check blue, bet-small amber, call green), first to act first.
The route stays `#/solver/multiway=<id>`; M6 adds its view params after it
(as `lockParam` does) if it keeps a node.

**Left for later (M5).** The canvas' "new" dot on the tab until it is first
opened; the sidebar's solving card for a multiway solve (the tab and the
row show it); a Windows memory refusal (the backend's, §5 M4); a nodelock
started while a multiway solve runs is refused by the backend and shows the
nodelock's own start error.

**M6 as built (2026-12-02).** The three-way result view, rivers re-solved
natively when opened, and the engine's seat out at the root. Built on the
canvas boards MW-D (result) and MW-E (states).

- **What the user sees.** A solved row of the Multiway tab opens in place of
  M5's end panel (`MultiwayTab.tsx` → `Solved` → `MultiwayResult.tsx`). (1)
  **The strip** (the Library's `Strip` and card styles): the flop with its
  pot, then a card per decision on the way - the seat in its colour (left
  edge, `seatClass`), the pot, every option with its share of the seat's
  range, the one taken lit; an option walks it, the seat goes back to that
  decision. After a fold that leaves two, a dashed card "BTN folds ·
  Heads-up from here: BB vs CO · BTN's hand still blocks cards". A dealt
  card is a street card (click: pick another). The end is the card to pick
  (the deck below the strip, four rows of thirteen, the board's cards off),
  "River · Solving the river…" while a river is re-solved, or "Hand over ·
  BB wins the pot" / "Showdown". (2) **The tools**: Strategy + EV | Ranges,
  the hand filters' chips, each seat's **EV here** (signed and coloured, bb,
  net from the flop; the actor's chip raised, a folded seat greyed
  "folded"), the accuracy badge, Back, Flop, and **Lock** disabled (its
  tooltip: nodelock on a 3-way solve comes after this version). (3) **Strategy
  + EV**: the Library's `StrategyView` - the actor's 13×13 grid, the panel
  (`BB to act · Pot 45.5 bb`, the mix bar, each action's combos, share and
  EV, the hovered hand's combos) and the hand filters (made hands, draws,
  suits; no equity buckets - there is no three-way equity table). (4)
  **Ranges**: the three seats' ranges at the node side by side across the
  width, each a 13×13 grid in the seat's colour, its combos and EV; a
  folded seat's greyed ("Out of the hand; its hands still block cards").
- **Route.** `#/solver/multiway=<id>&at=<steps>&view=ranges&in=…&out=…`
  (`multiwayViewOf` / `multiwayViewParam` in `spot.ts`; defaults left out).
  Steps are the edge labels and dealt cards from the flop joined by `-`
  (`B15.02-F-C-2s-X-X-7h`); a step that does not fit the solve (an old link)
  is dropped from the route.
- **Pure parts.** `walk.ts`: `walk(stored, steps, river)` → the decisions
  and deals passed and where it stands (`decision` in layer 0 the stored
  chunk or 1 a river's, `deal` to pick, `river` to solve, `over`), a river
  without decisions (an all-in called) is the showdown, not a re-solve.
  `view.ts`: `strategyModel` (the `StrategyModel` the Library's grid reads),
  `seatsAt` (each seat's range by class and EV), `filterData`/`filterMask`
  (the hand filters on the actor's hands), `compatibleWeights`. EVs: a
  chunk's hand EV is over the opponents' deals compatible with it, so a
  seat's (and an action's) EV over its range weighs each hand by its reach
  **times the weight of the other two seats' compatible deals** (by
  inclusion-exclusion over the cards, O(n²)): at the root it equals the
  header's `values` (the fixture's within 0.01 bb; the heads-up view's
  own-reach mean was 0.18 bb off there). `river.ts`: `riverRequestOf` (as
  M3's note: `ranges(deal)` as 1,326 weights, board + path cards + the river
  card, pot `header.pot + Σ contrib`, stack `header.stack − contrib` of a seat
  in, the last street's menus and raise cap, rake, `folded` for the seats
  out), `riverOffset` (minus each seat's chips in at the deal: a river's EVs
  read net from the flop), `solveRiver` (a promise per solve, deal and card
  kept for the window's life, 96 at most; a failure is not kept).
- **The river re-solve.** `multiway_river_solve(req)` (`RiverRequest`:
  `spot`, `seats`, `targetPct?` 0.3, `maxIterations?` 600) → the river's own
  `RMWY` chunk (`streets: ["river"]`, its root the river's first decision,
  EVs net from the river), decoded by the same `decodeMultiwayChunk`.
  `spawn_blocking`, float32, **one thread**, **not the solve slot**: a
  river is small (refused over 512 MB, `RIVER_MEMORY_CAP`), so it runs beside
  a running solve (a nodelock's or another multiway's) instead of waiting
  for it. Measured on the real 3-bet pot below (each river single-threaded,
  release): three-way rivers 7–34 ms (50–100 iterations to 0.07–0.26% of
  the pot, 239/101/74 hands), rivers below a fold 1–2 ms (50 iterations to
  0.09–0.17%), the river chunk 2–41 KB. The view's state while it solves is
  the strip's river card and a loader; a failure shows the error and Try
  again.
- **A seat out at the root** (`core/rail-solver/src/multi/game.rs`):
  `GameSpec::folded` (a bit per seat), `MultiGame::root_live`; `root_state`
  starts with them out, `check` refuses a seat that is not one and fewer
  than two in; `HoldemSpot::folded`, `MultiSpotInput::folded` (seat
  indices, serde default, **not written when empty**, so the spot hash of
  every M4 row is unchanged). The folded seat's hands are its range (its
  reach where it folded): they block cards as below an in-tree fold and
  weigh every terminal (the fast terminals already took a non-live
  traverser and the two-way showdown with a third hand). `MultiSolver`:
  `live()` starts from `root_live`; a seat out is never a traverser
  (`iterate` skips it, `nash_conv` gives it no gain) and its value is minus
  what it had put in (`root_value`). Chosen over playing the two seats
  heads-up without the folder's blockers: exact, and a few lines.
- **Tests.** Rust (`tests/multi.rs`): a seat out that blocks nothing leaves
  exactly the two-seat game (the same tree, strategies and values to 1e-9
  after 200 iterations); a seat out that blocks cards is valued and
  best-responded to as the brute-force reference does (1e-9, each of the
  three seats out), then solves to under 0.5% with the pot shared by the two
  in; refusals (fewer than two in, no such seat, `folded` not written when
  empty); and **a river below an in-tree fold re-solved from the ranges at
  its deal values the two seats as the whole turn tree's solve does** (within
  2% of the pot). `rail-app` (`multiway_solve::tests`):
  `a_river_resolved_below_the_stored_turn` (a turn solve with its rivers
  stored: re-solved below a fold the two seats get the stored river's values
  within 2% of the pot, the folder out at the root and without an EV, a
  three-way river to its target, the pot less rake shared; refusals: not
  five cards, seats that do not match), `the_river_fixture_is_current` (the
  fixture `core/rail-solver/tests/fixtures/multiway-river.{json,bin}`:
  the request the backend builds below the M3 fixture's first turn fold
  and the river's chunk; `RAIL_MULTIWAY_FIXTURE=1 cargo test -p rail-app
  --lib the_river_fixture` rewrites it), and the commands test now
  re-solves a river through `multiway_river_solve` on the mock runtime (and
  refuses four cards). Ignored: `a_real_solve_through_the_commands` (below),
  `rivers_of_a_real_chunk` (`RAIL_MULTIWAY_CHUNK=<file>`: rivers of a real
  chunk timed), `river_from_file` (the browser check's backend). Vitest
  `tests/test/appMultiwayResult.test.ts` (15): the walk (root, actions and
  the turn card, a river pending then walked in its chunk, a fold to one
  and an all-in's showdown, steps that do not fit, the route's steps),
  **`riverRequestOf` equal to the backend's request** (the river fixture,
  ranges to 1e-9), the river cache (once, a failure not kept), each seat's
  EV and range (the root's equal the game's values; below the fold the
  folder has none), the grid model (shares, classes, combos, a filter that
  passes nothing), the route, and rendered: the root (three EV chips, Lock
  off), a fold's heads-up card and the river deck, a river being solved,
  the three ranges, a hand won.
- **End to end (2026-12-02, 05:44, before working hours).** The CO-BTN-BB
  3-bet pot of the M2 fixtures, Fast to 2.5%, **through the commands** on
  Tauri's mock runtime with a store (`a_real_solve_through_the_commands`):
  36.5 s on 9 threads, 40 iterations to 2.31%, float32, 944 MB at most,
  7.34 MB chunk, saved, read back, decoded; eight rivers below its turns
  re-solved through `multiway_river_solve` (times above). Then **the app's
  Vite server with Tauri's IPC mocked in the page** (a throwaway config,
  not committed) served that row and chunk, and `multiway_river_solve` was
  answered by the same backend function (`river_from_file`, the test binary
  run per request): the flop's decision (BB checks 28%, bets 33% 72%; EVs
  BB +20.09, CO +13.51, BTN +8.91 = the solve's values), BB bets, CO folds,
  BTN calls (the heads-up card), the turn 2♠ from the deck, checks, the
  river 7♥ picked from the deck and re-solved (BB checks 85%, all-in 15%;
  BB +3.9, CO folded, BTN +38.6 - the pot of 75.5 less rake and their
  30.04), the Ranges tab, a three-way river (BB +16.8, CO +13.42, BTN
  +12.48: the river chunk's own values), a hand won. Not seen in the real
  app window (Tauri), nor on Windows.

**For M7** (live turn re-solve with finer sizes, optional). The same shape
as the river: `riverRequestOf` becomes a request at a turn deal (four board
cards, `ranges(deal)`, the pot and stack at the deal, `folded`) with the
user's finer turn and river menus; the backend solves turn and river
(`streets: 2` of a turn root: a turn chunk is bigger - the M3 table's turn
subtrees are 98–99% rivers, so a turn with two sizes is seconds and tens of
MB, and it **should take the solve slot** (`Running`) or a smaller thread
budget than the river's one-thread exemption); the walk gets a third layer
(stored flop → live turn → its rivers, which then are stored in the live
turn's chunk or re-solved from it as here), and the strip a way to pick the
sizes (the Custom solver's chips). The EV offset is the same
`riverOffset` at the turn deal.

**Left for later (M6).** The preflop summary card of the canvas (the acts
are in `source`; left out for a quieter strip); the hovered-hand zoom's
"made hand" label per class (`category`, needs `filterData` per class);
equity (no three-way equity table: the Ranges tab shows ranges and EVs,
not equities); the canvas' "Players here" block (the EV chips carry it).

**M7 as built (2026-12-02).** Live turns with finer sizes, as the
Library's live turns: a turn of a three-way solve re-solved on this
computer with the user's own turn and river sizes, from each seat's range
where the turn is dealt; its rivers then re-solved from it.

- **What the user sees.** Once the walk reaches a turn of the stored solve
  (the turn's deck, a turn card, or anything below it) a bar sits under the
  strip: **Turn sizes [As solved | Finer]**, then the sizes in force ("Turn
  75% · all-in · River 75% · all-in", or "Turn 33 · 75 · 125% · all-in ·
  raise 75% · River 33 · 75 · 125% · all-in") and, on Finer, **Edit sizes**:
  the setup's chips (`SizesRow`, Bets / Raises × Turn / River, three a kind
  at most), the memory and a rough time ("About 0.3 GB · 15–40 s here · an
  estimate", "Too big for a live turn: choose fewer sizes") and **Solve with
  these sizes**. With Finer on, every turn card walked is re-solved: the
  strip's turn card shows the card and "Solving 45%" with a bar (the
  Library's), the body the Library's live-turn block - spinner, "Solving
  the turn · A♣", the bar, "Iteration 40 · 1.6% of the pot", "Solved on this
  computer from the flop's ranges with your sizes, kept for this session.",
  **Cancel** (back to the solve's own turn). Then the turn walks as a stored
  one - its decisions in the finer sizes, the turn card tagged **live**
  (tooltip: the sizes), each seat's EV net from the flop - and a river below
  it is re-solved from the live turn with its river sizes. A failure shows
  why, **Try again** and **Use the solve's turn**. As solved goes back to the
  stored turn at the same steps. Names follow the Library's (`solving.*`
  strings, the strip card, "live").
- **Default finer sizes** (`LIVE_TURN_SIZES`): turn 33/75/125% and a 75%
  raise (one raise), river 33/75/125%, no river raise; all-in on both up to
  the stored tree's limit (3 pots). A river raise as well is a click away,
  but roughly doubles the tree and the time (below). The last sizes used
  are kept for the window.
- **Accuracy**: NashConv 1% of the turn's pot (`TURN_TARGET_PCT`), at most
  400 iterations, a measurement every 10, the plateau stop; about a third of
  a percent a player, tighter than the Library's live turns (0.5%
  exploitability, half a heads-up NashConv). Rivers below it to 0.3% as
  M6's.
- **Backend** (`multiway_solve.rs`). `multiway_turn_solve(req)` (`TurnRequest`:
  `key`, `spot` - four cards, each seat's reach at the deal as 1,326
  weights, the pot then, the chips behind, the turn and river menus and
  caps, the chunk's threshold, minimum bet and rake, `folded` - `seats`,
  `targetPct?`, `maxIterations?`, `threads?`) → the turn's own `RMWY` chunk:
  **the turn stored, its river deals cut** (`streets: 1` of a turn root; EVs
  net from the turn). With every street it would be 10–100× bigger (the
  rivers are 98–99% of a tree's entries, §5 M3) for nothing a river re-solve
  does not give in well under a second. `multiway_turn_cancel(key?)` → bool.
  Progress `multiway://turn-progress` `{ key, iteration, percentPot,
  elapsedMs, targetPct, maxIterations }` (ten a second at most, and every
  measurement). Refused: not four cards, seats that do not match, a tree
  whose float32 estimate is over **2 GB or two fifths of this computer's
  memory** ("this turn needs about 2.3 GB; a live turn may take 2.0 GB.
  Choose fewer sizes.") - checked before anything is built.
- **The slot**: a live turn **takes the solve slot** (`Running`, new kind
  `LiveTurn`) and every core but one, float32. Measured: seconds on a 3-bet
  pot, 15–40 s and 0.2–0.4 GB on a wide single-raised pot's turn - too much
  to run beside a five-minute flop solve on its cores, and too slow on one
  core (M6's river exemption is one thread for 7–95 ms). So while a
  multiway, nodelock or Custom solve runs a live turn is refused ("a
  multiway solve is running: wait for it to finish or cancel it", shown in
  the view with Try again) and while a live turn runs those starts are
  refused ("a multiway turn is being re-solved: wait a moment or cancel
  it"). A live turn asked while another runs cancels it and takes its slot
  (the Library's one at a time), waiting up to 10 s for it to stop. The
  nodelock's warm solver is kept (a live turn is small).
- **Frontend.** `turn.ts`: `LIVE_TURN_SIZES`, `turnSizesText` /
  `parseTurnSizes` (`33-75-125r75_33-75-125`), `turnRequestOf(chunk, deal,
  card, sizes, key)` (pure; `river.ts`'s `spotAtDeal` shared with
  `riverRequestOf`), `solveTurn` (12 kept per solve, deal, card and sizes;
  the same key joins the running solve, another cancels it; a failure is not
  kept; progress for its own key), `cancelTurn`, `turnShare`,
  `turnTimeEstimate` (about 110 iterations at 7 ns an entry an iteration over
  9 threads). `walk.ts`: a third layer - `walk(stored, steps, river, live)`
  with `live` the live turn's chunk (null while it solves: the place `turn`)
  - stored flop → live turn → river; each layer's EV offset is the one above
  less what each seat had in where it was dealt (`Walk.layers`); deals and
  pending rivers carry their layer. `LiveTurn.tsx`: `TurnSizesBar`,
  `TurnSolving`. The route keeps the sizes: `#/solver/multiway=<id>&at=…&live=
  33-75-125r75_33-75-125`; a reload solves the live turn again (as the
  Library's live turns: nothing is stored).
- **Measured** (2026-12-02, 06:25-06:30, before working hours; M2 Pro, 9
  threads, release; `live_turns_of_a_real_chunk` on the M3/M6 real chunks,
  the default finer sizes to 1%; time · iterations · float32 estimate ·
  chunk; a river below each 2–95 ms on one thread):

  | Spot (real chunk) | Checked to the turn | Flop bet called | Heads-up below a flop fold |
  |---|---|---|---|
  | CO–BTN–BB 3-bet pot (pot 45.5) | 2.5–2.8 s · 70 it · 56–61 MB · 195–210 KB | 0.6 s · 50 it · 25–27 MB · 77–82 KB | 0.06 s · 40 it · 14–16 MB · 13 KB |
  | UTG–BTN–BB SRP (pot 8) | 21–28 s · 100–120 it · 281–305 MB · 281–304 KB | 14–22 s · 100–150 it · 184–195 MB | 1.2–1.3 s · 80–90 it · 46–50 MB |
  | CO–BTN–BB SRP (pot 8) | 32–40 s · 110–150 it · 349–376 MB · 345–371 KB | 18–21 s · 110–120 it · 214–227 MB | 1.3–1.7 s · 70–100 it · 60–65 MB |

  The process peaked at 494 MB (the CO run, the decoded 11 MB stored chunk
  included). With the preflop ranges at the turn (an upper bound, `bench_multi
  --bets 0.33,0.75,1.25:0.33,0.75,1.25 --raises 0.75:` on Ks5h3s2d): the 3-bet
  pot 4.2 s and 56 MB, UTG SRP 36 s and 0.30 GB to 0.5%; a river raise too
  makes UTG SRP 0.73 GB and over two minutes (0.73% at 120 s) - why the
  default has none. `bench_multi` takes `--bets` / `--raises` per street now.
- **Tests.** Rust (`multiway_solve::tests`): `a_live_turn_meets_the_stored_turn`
  (a flop solve stored with its turns, each seat's value at a live turn with
  the stored turn's own menus equals the stored turn's - measured 0.04% of
  the pot heads-up below a flop fold, 0.5% three-way; tolerance 1% and 1.5%;
  the chunk the turn only, its river deals cut, the folded seat out at the
  root without an EV, a river below it re-solved), `live_turn_refusals_and_the_slot`
  (four cards, seats, the memory cap; refused while a multiway solve holds
  the slot, a nodelock refused while a live turn does, a second live turn
  cancels the first and takes the slot, cancel by key, a cancelled run
  answers "cancelled"), `the_turn_fixture_is_current` (the fixture
  `core/rail-solver/tests/fixtures/multiway-turn.{json,bin}`: the M3
  fixture's first three-way turn and the request the view builds with the
  default sizes, and its chunk; `RAIL_MULTIWAY_FIXTURE=1 cargo test -p
  rail-app --lib the_turn_fixture` rewrites it), and the commands test now
  solves a live turn through `multiway_turn_solve` on the mock runtime
  (progress under its key, three cards refused, refused while a multiway
  solve runs). Ignored: `live_turns_of_a_real_chunk` (the table above,
  `RAIL_MULTIWAY_CHUNK=<file>`), `turn_from_file` (the browser check's
  backend). Vitest `tests/test/appMultiwayTurn.test.ts` (12): **`turnRequestOf`
  equal to the backend's request** (the fixture, ranges to 1e-9), the sizes'
  text, the walk's third layer (pending, walked, the offsets added up, a
  river below the live turn with the live river's sizes), `storedTurnAt`, the
  cache (once, joined, another cancels, no failure kept, progress by key),
  the share and the time, the route, and rendered: the sizes bar (stored,
  Finer with the editor), a live turn being solved, a live turn walked with
  its tag. `appMultiwayResult.test.ts` follows the layered places.
- **End to end (2026-12-02, 06:45-06:50).** The app's Vite server with
  Tauri's IPC mocked in the page (a throwaway config, not committed) on M6's
  real 3-bet pot row: `multiway_turn_solve` and `multiway_river_solve`
  answered by the backend functions (`turn_from_file`, `river_from_file`,
  the release test binary per request; the progress events were the mock's,
  the real ones are the mock-runtime test's). Finer → the turn 2♠ after
  three checks solved in 3.2 s (BB checks 58%, bets 33% 41%, 75% 1.5%; EVs
  BB +19.04, CO +12.32, BTN +11.18, adding to the pot less the rake), its
  decisions in the finer sizes, the river 7♥ below it re-solved with the
  live river's sizes (BB checks 79%, 75% 0.1%, 125% 1.2%, all-in 20%), As
  solved back to the stored turn's river (M6's +16.8 / +13.42 / +12.48), a
  reload of a live route (`X-X-B15.02-C-C-Ac&live=…`) solving its turn again
  (0.6 s), Edit sizes with a 75% river raise added and solved. Not seen in
  the real Tauri window nor on Windows; Cancel was seen only in the tests
  (the 3-bet pot's turns finish before a click).
- **Known gaps (the whole multiway program).**
  - **Not seen in the real app window (Tauri) nor on Windows**: every end to
    end check ran through Tauri's mock runtime or the Vite server with the
    IPC mocked. The owner's walk of a solved spot (M6's done-when) is open.
  - **Windows (and Linux) memory**: the OS is asked on macOS only - a
    Windows flop solve is never refused and `auto` takes 16-bit; a live turn
    there is capped at the fixed 2 GB (`GlobalMemoryStatusEx` would close it,
    for the nodelock too).
  - **Live turns hold the solve slot**: none while a flop solve runs (the
    stored turns and rivers still open), and for its seconds a live turn
    holds back a nodelock or Custom start; leaving the view does not cancel
    one (the Library's behaviour: it finishes and is kept).
  - **Live turns are not saved**: kept for the window (12), re-solved after
    a reload or on another computer. Wide single-raised pots take 20–40 s a
    turn with the default sizes; the time line is a rough estimate from the
    tree's entries.
  - No nodelock on a multiway solve (Lock off), no three-way equity table,
    four or more players out of scope; M5's and M6's "left for later" (the
    sidebar's solving card, the tab's "new" dot, the preflop summary card,
    the made-hand label per class).

## 6. Decisions for the owner

The owner left no comments on the canvas, so the recommended defaults are
**applied in M5 (2026-12-02)**; each can still be changed.

1. **The tab**: shown only when the Library line is 3-way (and while a
   multiway solve runs, or saved ones exist) - recommended - or always.
   *Applied: the recommendation (`multiwayTabShown`).*
2. **Free or Pro**: the Custom solver has no gate today. *Applied: no gate.*
3. **Default preset and accuracy**: Standard at 1% of the pot, or Fast / 2.5%.
   M2 measured it (§4.1): Fast / 2.5% recommended. *Applied: Fast at 2.5%;
   Standard and Custom sizes offered, 1% offered.*
4. **Stacks**: one effective stack in v1 (no side pots) - recommended.
   *Applied: the smallest stack behind among the three.*
5. **Ranges**: from the charts and editable (recommended), or charts only.
   *Applied: from the charts, editable per seat, From chart puts one back.*
