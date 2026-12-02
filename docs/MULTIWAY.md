# Multiway solver (desktop app only) — plan

Status (2026-12-01): **M0** on the canvas (page `ideas-multiway`, MW-A…E),
waiting for the owner's comments. **M1 built** (`core/rail-solver/src/multi`,
tests `core/rail-solver/tests/multi.rs`, §5).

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

**Not in v1** (later, each its own decision): nodelock on a multiway solve;
live turn re-solves with finer sizes (§5 M7); 4+ players; card buckets;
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
  traversal per player per iteration.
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
  equals the heads-up engine's solve of the rest (within float noise).
- Determinism: 1, 3 and 9 threads give the same bits.

## 4. Trees and cost

Rough public-tree sizes, counted by a script (no stack merges, no suit
isomorphism, all-in on every street; strategy entries = edges × the actor's
hands):

| Tree | Heads-up edges | 3-way edges | × |
|---|---|---|---|
| flop-m1 (library: flop 33/75 + raise, turn and river 75, all-in) | 0.90 M | 16.0 M | 17.9 |
| flop 33/75, no raise; turn and river 75 | 0.50 M | 5.6 M | 11.2 |
| flop 1 size + 1 raise; turn and river 1 size | 0.50 M | 8.3 M | 16.7 |
| one size per street, no raise | 0.30 M | 3.1 M | 10.4 |

Scaled from the heads-up benchmark (flop-m1, 3.1 GB f32 / 1.1 GB i16, 75 s
to 1% at 9 threads on the M2 Pro, `NODELOCK.md`), with about a third of the
heads-up hand counts and three traversals instead of two. **Estimates only**;
M2's benchmark replaces them:

| Preset | Tree | Memory f32 / i16 | Time to target, 9 threads |
|---|---|---|---|
| **Fast** | one size per street (flop 33%, turn and river 75%), all-in, no raise | ~4 / ~1.5 GB | ~3–8 min |
| **Standard** (default) | flop 33/75, turn and river 75, all-in, no raise | ~7 / ~2.5 GB | ~5–15 min |
| Library-like | flop-m1 | ~20 / ~7 GB | too slow for v1; shown only if M2 says otherwise |

Plus a **Custom sizes** editor (the Custom solver's chips, per street and
seat), with the same "a tree over N× Standard will be slow" line.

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
| **M4** | App backend: `multiway_solve_start / result / cancel`, `multiway://progress` and `done` events, one solve at a time (shared with the nodelock's lock), memory refusal; rows in `node_locks` with `set_id = 'multiway'`, folders with scope `multiway` (migration 0034); `.railsolve` carries them | commands and store tests; export → import → same chunk |
| **M5** | App UI: the notice's button, the **Multiway** tab, the setup prefilled from the line (charts' ranges for the three seats - the range walk extended past two seats), presets, solve and progress | from the screenshot's line (UTG open, BTN call, BB call) to a running solve |
| **M6** | Result view: three seats on the strip, the actor's strategy grid, EV and ranges for each player, filters, turns and rivers from the solve | the owner walks a solved spot to the river |
| **M7** (optional) | Live turn re-solve with finer turn and river sizes, as the library's live turns | measured after M6 |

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

## 6. Decisions for the owner

1. **The tab**: shown only when the Library line is 3-way (and while a
   multiway solve runs, or saved ones exist) - recommended - or always.
2. **Free or Pro**: the Custom solver has no gate today.
3. **Default preset and accuracy**: Standard at 1% of the pot, or Fast / 2.5%.
4. **Stacks**: one effective stack in v1 (no side pots) - recommended.
5. **Ranges**: from the charts and editable (recommended), or charts only.
