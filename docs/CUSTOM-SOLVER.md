# Custom solver (desktop app only)

The owner's brief (2026-11-30):

- A third tab in the Solver, beside Library and My nodelocks: **Custom**.
- The user enters **both ranges and their own sizes** and solves that spot.
- Ranges can be **saved** so they need not be entered every time, or **picked
  from Rail's library** (the charts' lines).
- Solving and viewing are **the same** as the nodelock's.
- A solve is **saved on this computer** and is **seen and loaded from the file
  manager** (the tree beside the solve, with folders, as My nodelocks').
- **Every rule of the solver holds for the nodelock** here too: a custom solve
  can be nodelocked, its turns are solved live, locks build on locks.

Like the nodelock it solves on this computer's CPU and memory, never on the
web, and nothing of it is synced.

## 1. The model: a nodelock with no locks

A custom spot (`web/src/lib/solver/customSpot.ts`) is what the user enters:

```ts
interface CustomSpot {
  version: 1;
  board: string;                 // the flop as entered, "Qs6h3d"
  players: [string, string];     // out of position first, names only
  ranges: [number[], number[]];  // 1,326 weights each, in the board's suits
  pot: number; stack: number;    // bb
  rake: { percent: number; cap: number };
  flop: CustomStreet; turn: CustomStreet; river: CustomStreet;   // { menus: [BetMenu, BetMenu], raiseCap }
  allInThreshold: number;
}
```

It is solved as a **nodelock lock set with no nodes** (`LockSet.custom`,
version 3):

```
LockSet { version: 3, spot: { set: "custom", line: "c-<hash>", flop: <canonical> },
          nodes: [], earlier: "none", targetPct, custom: CustomSpot }
```

- `spot.set` is `custom`, `spot.line` is `c-` + 12 hex of the spot's hash
  (`customLine`), `spot.flop` the canonical flop (`customFlopKey`). The game
  is the spot's own (`customFlopSpot`): its ranges relabelled into the
  canonical suits, its sizes on every street, the library's suit isomorphism.
- **The custom solve itself** (`isCustomSolve`: no nodes, no base, no range
  lock) is solved on **no baseline**: there is no library chunk. Its result
  header is `customHeader` (players, pot, stack, rake, `tree: "custom"`) plus
  `lockHash`, and `header.custom` holds the turn and river sizes.
- **A lock on a custom solve** is a based lock (§7.4 of `NODELOCK.md`):
  `base` = the custom solve's hash, solved on its chunk, its row the custom
  solve's child. Flop locks, turn locks, range locks, Edit lock and Remove
  this lock all go through `lineage.ts`, which maps "on the library" to "on
  the custom solve" (`inCustom`) and carries `custom` into every set.
- **Live turns** of a custom chunk use the spot's turn and river sizes
  (`liveTurnSpot` reads `header.custom`).
- `readLockSet` reads v3 only with a valid `custom` and `spot.set = custom`;
  v1 and v2 sets never carry one, so their hashes are unchanged.

## 2. Engines

Both engines take `baseline: null` for a custom solve:

- the worker engine (`engine/engine.ts`): no `checkBase`/`checkBaseline`, the
  spot from `nodelockSpotOf(set, null)`, no chart set;
- the native engine (`native.ts`, `rail_solver::nodelock`): `baseline: null`
  and a flop game with no earlier node to freeze; a lock that needs one is
  refused.

Parity: `core/rail-solver/tests/fixtures/custom.json` (written by
`npm run solver:fixtures`), checked bit for bit at 1 and 3 threads
(`custom_solve_matches_the_reference`). TypeScript:
`tests/test/solver/customSpot.test.ts`, `tests/test/appCustomSolver.test.ts`.

## 3. Storage (`core/rail-store`, migration `0031_custom_solver.sql`)

- Custom solves and the locks on them are `node_locks` rows with
  `set_id = 'custom'`; the chunk is the row's `result`, as a nodelock's.
- `node_lock_folders.scope`: `locks` (My nodelocks) or `custom` (the Custom
  solver). A subfolder takes its parent's; a save keeps a folder's.
- `range_presets (id, name, weights JSON, created_at, updated_at)`: the
  ranges the user saved. Commands `range_presets`, `range_preset_save`,
  `range_preset_delete` (`ipc.rangePresets*`).
- Never synced.

## 4. The UI (`app/src/solver/custom/`, `screens/Solver.tsx`)

- **Tabs**: `Library | My nodelocks | Custom` (`SolverTabs`). Routes:
  `#/solver/custom` (the form beside the tree), `#/solver/custom=<id>&…` (a
  solve open). A spinner on the tab whose solve runs.
- **The tree** (`NodelockTree` with `scope="custom"`): only custom rows and
  custom folders; new folders, rename, drag, delete, search, as My
  nodelocks'. A custom solve's menu has **Edit spot as new** (the form filled
  from it).
- **The form** (`CustomSetup.tsx`, state in `form.ts`):
  - name (default `BTN vs BB · Q♠6♥3♦`), players, pot, stack, rake and cap;
  - the flop on a 4×13 deck (or a random one);
  - ranges per player: the 13×13 grid painted at a weight, class shortcuts,
    All hands / Clear, the range as text; **From library** (a table and a
    line: both ranges, the pot, the stacks and the players, or one player's
    range) and **Saved ranges** (use, delete, save this one);
  - sizes per street and player: bets and raises in % of the pot (chips, at
    most 4 each), all-in, raises after the first bet (0–3); **Library
    sizes** resets them. Defaults are the library's tree, so a custom solve
    costs what a nodelock costs; a tree over 4× the library's says it will be
    slow;
  - accuracy (Standard 1 % / Quick 2.5 %), speed, the engine line, Solve.
  The form outlives the tab (another tab and back keeps it).
- **A solve open** is the library's view in custom mode (`SolverHost.custom`):
  no table, no preflop, no flop picker; the strip starts with the spot in a
  line; Strategy + EV, Ranges, filters, live turns and rivers, and the
  Nodelock action as on a library flop. Compare with GTO compares a lock
  with the custom solve. **New spot** in the top row goes back to the form.

## 5. Solves as files (`app/src-tauri/src/solve_file.rs`)

The owner's follow-up (2026-11-30): a solve must also be a **file** the user
can see in Finder, copy and open again.

- **Export to file…** (a tree row's menu, either tree; folders and several
  rows too): the system's save dialog, a `.railsolve` file. It holds each
  chosen solved row with the chain it is built on (its ancestors: a based
  lock is solved on its base's chunk) and every solved lock under it.
- **Open a solve file** (the tree's toolbar): the system's open dialog. Every
  row gets a new id; parents, names, stats and hashes (so the bases the
  chunks name) are kept; roots go to the top of their tree - a custom spot's
  to the Custom solver, a nodelock to My nodelocks - and the first one opens.
  A failed import takes back what it added.
- Format: `RAILSOLVE` 0x01, a u32 LE header length, the header JSON
  `{ format: "rail-solve", version: 1, rows: [NodeLockDto…] }` (parents
  first, `result_size` each chunk's length), then the chunks in row order.
  A newer version, a cut-short file, trailing bytes or a child before its
  parent are refused. Rows that are not solved (and their branches) stay out.
  (2026-12-02, docs/MULTIWAY.md §5 M4) A file with a multiway solve in it
  is `version: 2` (the same layout), so an app before M4 refuses it; a file
  without one is still version 1. A multiway root goes to the Multiway tab.
- Commands `solve_export(ids, fileName)`, `solve_import()`
  (`ipc.solveExport`, `ipc.solveImport`); tests in `solve_file.rs`.
