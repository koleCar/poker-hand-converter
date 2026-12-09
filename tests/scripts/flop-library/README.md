# The flop library batch runner (A5b)

Solves the flop library offline: every (preflop line, representative flop)
pair as a flop + turn + river game, keeping the flop-level strategies and EVs
as one chunk per pair (`web/src/lib/solver/flopLibrary.ts` has the
format, `docs/ANALYSIS-PLAN.md` §10 A5b the decisions and the pilot's numbers).

Not part of `npm test`: a solve takes minutes and a full run takes days.

```bash
cd tests
npm run floplib -- --estimate                       # what the full run costs, fitted on what is solved
npm run floplib -- --only 4 --threads 4             # the first four jobs of the queue
npm run floplib -- --lines btn-bb,btn-bb-3bet --flops Ts7h4d,AsKh7d --threads 4 --mem 8
npm run floplib -- --validate                       # mapped flops against their representatives
npm run floplib -- --validate --loo                 # each representative from its nearest other one (held out)
npm run floplib                                     # the full run: 12 lines x 100 flops
```

| Option | Default | |
|---|---|---|
| `--out DIR` | `tests/scripts/flop-library/out` (git-ignored) | where chunks go: `<out>/<set>/<tree>/<line>/<flop>.bin` |
| `--set ID` | `nlhe-cash-6max-100bb` | the chart set (`web/src/lib/charts/data/<ID>.json`) the ranges come from |
| `--lines a,b` | every line of the set's table (`flopLinesFor`: 12 for 6-max, 13 for the 9-max sets, 5 for the heads-up sets) | line ids |
| `--flops a,b` | the 100 representatives, most-covering first | any flops (any suits; canonicalised) |
| `--queue FILE` | | the jobs as a JSON list of `{ line, flop }` in order, instead of flops x lines; a line may be an extra `x-<key>` line, and one the set cannot play is skipped |
| `--only N` | all | the first N jobs of the queue (flops in order, each with every line) |
| `--threads N` | half the cores | solves at a time, one process each |
| `--mem GB` | half the RAM | no new solve starts while the predicted memory of those running would pass it |
| `--progress S` | 60 | seconds between progress lines per solve |
| `--dry` | | list the jobs to run and stop |
| `--estimate` | | print the full-run estimate and stop |
| `--validate` | | compare every solved non-representative flop with its representative, by hand category (the analysis's reading and the coarse one before `analysis/12`, with medians) |
| `--loo` | | with `--validate`: read every solved representative from its nearest other representative on the line instead (held out; `--lines` narrows it) |

**Heads-up sets.** `--set nlhe-cash-hu-100bb` and `--set nlhe-cash-hu-150bb`
(`charts/8`, `charts/9`) solve the five heads-up lines (`FLOP_LINES_HU`)
over the same 100 flops: the small blind's open called (`sb-bb`, key `rc`),
the limp checked (`sb-limp`, `ck`), the 3-bet pot (`sb-bb-3bet`, `rrc`), the
limp raised and called (`sb-limp-raise`, `crc`) and the 4-bet pot
(`sb-bb-4bet`, `rrrc`). Heads-up the small blind is the button, so the big
blind is player 0 (out of position) of every heads-up chunk. 500 solves a
set; run one set after the other into the same `--out`:

```bash
cd tests
npm run floplib -- --set nlhe-cash-hu-100bb --estimate      # after a pilot: core-hours and memory
nice -n 10 npm run floplib -- --out ~/Projects/rail-floplib-out --set nlhe-cash-hu-100bb --threads 6 --mem 12 \
  && nice -n 10 npm run floplib -- --out ~/Projects/rail-floplib-out --set nlhe-cash-hu-150bb --threads 6 --mem 12
```

Nothing reads them until a set's manifest is uploaded (`upload.sh <out>
nlhe-cash-hu-100bb`); the analysis already maps a heads-up hand to its line
(`chunkFor`). The 100bb set is uploaded and live since `analysis/36`, the
150bb set since `analysis/37`.

**A full solve of one job (flop, turn and river kept).** The library keeps
only the flop. `npm run floplib:full -- --line btn-bb --flop 7s5s3h` (options
`--set`, `--target` % pot, default 0.3, `--max-iterations`, `--out`, default
`~/Projects/rail-fullsolve-out`)
solves the same job on the same tree and writes the flop as a chunk plus one
solve blob per flop line and turn card (the turn with its rivers) and a
`manifest.json` (`full.ts`). Local only, a few hundred MB per flop: in
development `/solver` reads it from `web/public/full-solve` (a git-ignored
link to the out directory, or `NEXT_PUBLIC_FULL_SOLVE_BASE`) and then deals
the turn and the river (`components/solver/fullSolve.ts`).

```bash
ln -s ~/Projects/rail-fullsolve-out web/public/full-solve
```

**The nightly solves on the GTO Wizard sets (`analysis/43`; tree `flop-v2` since `analysis/48`).**
Rail's own library is gone with Rail's ranges; the GTO Wizard 6-max 100bb
sets (classic and ante) are solved flop by flop on the owner's machine,
every night, by `nightly.sh` (launchd: `rail-floplib-out/bin/start.sh` execs
it Mon-Fri 16:00 and Sat/Sun 00:00, `stop.sh` kills it Mon-Fri 08:00). Each
round it rebuilds the queue from the desktop app's store
(`nightlyQueue.test.ts`): the hands marked Review on their exact flop first,
then the 100 representative flops on every heads-up line each set plays to
the flop at least 0.001% of the time (the lines played at least 0.1% first,
by how often, weighted by the owner's hands per set: 150 lines, 15,000
spots), then the exact flops of the owner's heads-up hands, most played
first. It solves the next batch with `--queue` (the spots of one set, in
order) and uploads what is new with the manifest (`upload.sh`, incremental
through `.uploaded`). A set's manifest grows night by night; the analysis
and the Solver read a flop once it is listed, and the Solver solves its turn
and river live. Besides the fixed lines, any heads-up line the charts play to
the flop is solved as an extra line `x-<key>` (`libraryLine`: cold calls,
squeezes, blind 3-bets). Each chunk carries its line's `chartLineHash`, so a
set re-transcribed later keeps the solves of the lines it did not change.

**The flop sizes (`flop-v2`).** Each flop player bets the sizes of their
situation and raises those of their side (`FLOP_SIZES`, `flopMenusOf` in
`web/src/lib/analysis/flopLibrary.ts`), from the bet-size test's phase C:
single-raised pot, the raiser out of position 20%, the caller in position
66%, the caller out of position 25%, the raiser in position 33% and 66%;
3-bet pot, the 3-bettor out of position 50%, its caller in position 25%;
a raise in position 33%, a check-raise 33% and 100%. Not tested and set
for now: the 3-bettor in position 25% and 50% (its caller 25%), 4-bet pots
25%, limped pots 33%. The old tree `flop-m1` (33% and 75%, raise 50%, both
players) was deleted with the switch.

```bash
tests/scripts/flop-library/nightly.sh     # NIGHTLY_THREADS, NIGHTLY_MEM, NIGHTLY_BATCH, NIGHTLY_OUT, NIGHTLY_STORE
cd tests && npm run floplib -- --set nlhe-cash-6max-100bb --queue batch.json   # [{ "line": "btn-bb", "flop": "Ts7h4d" }, ...]
```

**Resumable.** Each solve runs in its own process and writes its chunk and a
stats file (`<flop>.json`: iterations, exploitability, time, memory)
atomically when it finishes. A job whose chunk exists is done; Ctrl-C kills
the solves in flight and loses only those. `manifest.json` is rebuilt from the
stats files after every solve.

**Deterministic.** A chunk depends only on its job: the chart set's ranges for
the line, the flop, the profile (`FLOP_PROFILE`). The same job writes the same
bytes on any machine; times and memory live in the stats and the manifest only.

**Memory.** A solve holds 0.2-2.5 GB (16-bit storage, `SolverConfig.storage`),
the widest single-raised and limped pots the most. The runner predicts each
job's peak from its two ranges and the turn cards it deals, calibrated on the
solves already finished, and keeps the total under `--mem`.

**The pilot** (`pilot/`, committed, < 1 MB) is ten chunks of the full run on
`charts/4` - the BTN-BB single-raised pot and its 3-bet pot on Ts7h4d, AsKh7d,
Qs8s4h, Ks6s3s and KhKs9d - copied from the run's `out/` with the manifest
filtered to them. `tests/test/flopLibraryPilot.test.ts` checks it and grades
real hands from it. A new chart set (its model hash) or tree makes it stale:
copy the same ten chunks from a new full run (or re-solve them with
`--lines btn-bb,btn-bb-3bet --flops Ts7h4d,AsKh7d,Qs8s4h,Ks6s3s,KhKs9d`).

**Serving.** The full 6-max 100bb run (1,200 chunks, 86 MB), the 9-max
100bb run (1,300 chunks, 92 MB), the 6-max 150bb run (1,200 chunks,
81 MB), the heads-up 100bb run (500 chunks, 43 MB) and the heads-up 150bb
run (500 chunks, 42 MB) are in the public, read-only Storage bucket `flop-library` (migration
`20270331090000_flop_library_bucket.sql`: no client policy, so nobody but
the service role can list or write). The analysis worker fetches
`<supabase>/storage/v1/object/public/flop-library/<set>/<tree>/manifest.json`
and then single chunks on demand (`FlopLibraryLoader`, `flopLibraryBase`);
they are never bundled into a page. Upload a run with

```bash
tests/scripts/flop-library/upload.sh ~/Projects/rail-floplib-out nlhe-cash-6max-100bb
```

on the owner's machine: it fetches the service-role key from the Management
API with the CLI's token (keychain), keeps it in the process, uploads the
chunks and then the manifest.

**Measuring a library on stored hands.** `npm run floplib:measure` analyses a
JSONL export of PHF hands (`FLOPLIB_HANDS`) with and without a local library
(`FLOPLIB_DIR`, the runner's `--out`) and reports how the hero's flop grades
change; `FLOPLIB_TURN_SAMPLE=N` adds the turn and river of the first N hands.
It also reports the hero's flop decisions in multiway pots (by source,
action and grade) and grades every heads-up flop call or fold the library
grades a second time by the approximate multiway flop call (`analysis/15`),
comparing the two. The same for the turn (`analysis/16`): the hero's turn
decisions in pots three or more saw the turn of, and, under
`FLOPLIB_TURN_SAMPLE`, every heads-up turn call or fold the turn solver
grades graded again by the approximate turn call, with its factor and with
R = 1. `FLOPLIB_TURN_BEFORE=0` skips the turn sample's pass without the
library (about 40 minutes for 5,448 hands instead of twice that). Since
`analysis/17` it also lists, at the approximate flop and turn grades, the
preflop lines of the opponents whose range is a placeholder.

**Multiway flop narrowing from the library (a study; nothing shipped).**
`npm run floplib:multiway-narrowing` (same `FLOPLIB_HANDS` and `FLOPLIB_DIR`)
scores the opponents shown down after a flop three or more saw on their
range as the turn came, narrowed through the flop by the heuristic and by a
narrowing read from the heads-up chunk of the closest line
(`multiwayLibrary.ts`, study code only), held out by player, and compares
the hero's approximate flop and turn call grades on both walks
(`FLOPLIB_EXAMPLES=1` prints the changed ones, `FLOPLIB_HAND=n` one hand).
About two minutes for 5,448 hands. `docs/ANALYSIS-PLAN.md` §10 2026-10-13.

**The multiway check trim (`analysis/22`).** `npm run floplib:check-trim`
(same variables) scores the same shown players, on the flop and the turn,
with multiway checks trimmed by a grid of `CHECK_VALUE`/`CHECK_AIR`/
`CHECK_DRAW` values and by a single scale on the trim, against
`analysis/21`'s constants, held out by player; a heads-up control applies
the same scales to heads-up checks. About five minutes.
`npm run floplib:check-trim-grades` with `CHECKTRIM_GRADES_OUT=file`
writes the hero's postflop grades on multiway flops (hand and action
indices, no names or cards); run it before and after a narrowing change,
the second time with `CHECKTRIM_GRADES_BEFORE=` the first file, to count the
grades that moved. Under a minute. `docs/ANALYSIS-PLAN.md` §10 2026-10-14.

**The heads-up check trim (`analysis/23`).** `npm run floplib:hu-check-trim`
(same variables) scores every shown player of a heads-up flop (with or
without the hero) and of a turn that began heads-up after a multiway flop,
with heads-up flop and turn checks trimmed by the same grid and scales,
against the shipped constants, held out by player. Each row is scored on the
heuristic walk and as analysed (the flop library's strategy where a chunk
covers the hero's flop), and the study says how many flop checks went
through the heuristic. About seven minutes. `CHECKTRIM_GRADES_HEADSUP=1`
makes `floplib:check-trim-grades` take the hero's heads-up flops instead.
`docs/ANALYSIS-PLAN.md` §10 2026-10-14 (the heads-up check trim).

**The river check trim (not shipped).** `npm run floplib:river-check-trim`
(same variables) scores every shown player who acted on the river, heads-up
or multiway flop, with or without the hero, on their range after their last
river action, with river checks trimmed by a grid of `CHECK_VALUE`/
`CHECK_AIR` values and by a single scale (heads-up, multiway and both
alike), held out by player; it also varies `CHECK_REPEAT` on every street,
scored on the flop, turn and river rows. About 13 minutes.
`docs/ANALYSIS-PLAN.md` §10 2026-10-14 (the river check trim).

**The library as an ordering of hands, multiway (not shipped).**
`npm run floplib:multiway-ordering` (same variables) scores the shown players
of multiway flops (flop rows and the turn after them) with every flop action
the library can read narrowed by a hybrid: the heuristic's share of the range
(Σ w·L) kept, the library's per-combo frequency deciding which combos carry
it (geometric, linear and rank blends, one α each), against `analysis/23`,
held out by player. About two minutes. `docs/ANALYSIS-PLAN.md` §10
2026-10-15.

**The coverage census.** `CENSUS_OUT=rows.jsonl npm run floplib:census`
(same variables) analyses every hand as the rebuild does (charts, the flop
library's shipped sets only - `CENSUS_SETS` - turn solves on, every
opponent's statistics summed over the file) and counts every hero decision
by street × outcome: graded by the charts or a solve, graded approximately
(by flag), analysed without a grade, not analysed by reason; also by table,
depth and heads-up or multiway. Rows (hand and action indices, no cards or
names) go to `CENSUS_OUT`; `CENSUS_SHARD=i/n` runs a share of the hands
(three shards: about 25 minutes on the owner's 5,448 hands, `CENSUS_TURN=0`
two). `CENSUS_REPORT=a.jsonl,b.jsonl` merges row files into one report, and
with `CENSUS_BEFORE=` an earlier census's files prints how each decision
moved. `docs/ANALYSIS-PLAN.md` §10 2026-10-16. Since `analysis/33` each
row also carries the grade's inputs (`evLoss`, `potBb`, `chosenFreq`,
`maxFreq`), so a threshold change can be tried on the rows of one census
before it is written (§10 2026-10-20, the big-blind floor).

**Bomb pots.** `FLOPLIB_HANDS=... npm run floplib:bomb-pots` scores the
multiway heuristic on the hands opponents show down in bomb pots (started
from any two cards) against the same in other multiway pots: the shown
combo's log-likelihood at the turn's and the river's start, minus its
likelihood in the unnarrowed starting range (the lift), clustered by player.
`BOMB_GRADES=1` prints every graded hero decision of the bomb pots for a
spot check (console only). About two minutes. `docs/ANALYSIS-PLAN.md` §10
2026-10-19.

**Multiway checks and bets (not shipped).** `FLOPLIB_HANDS=... npm run
floplib:multiway-bets` measures, in every pot three or more saw the flop of,
how the field answers a bet and bets when not facing one, against the
narrowing model's own answers (the MDF split) and a population model fitted
held out (five folds by hand); then a river check-or-bet model on it
(`multiwayRiver.ts`, study code): the EV of the hero's action against what was
won, the showdown share of the player who shows first against the share won
(with a heads-up control and harder check trims as a probe), and the
would-be grades (`MWBETS_GRADES=1` prints each, console only). About ten
minutes. `docs/ANALYSIS-PLAN.md` §10 2026-10-19 (multiway checks and bets).

**The players behind a multiway call (`analysis/29`).** `FLOPLIB_HANDS=...
npm run floplib:multiway-overcall` collects, at every call facing a bet in a
pot three or more saw the flop of, the next action of each player still to
answer (the approximate call's responders, every player), scores the
narrowing model's share (what `analysis/28` and earlier assumed) against
candidate tables and recalibrations held out (five folds by hand and by
player), then analyses the hero's multiway-flop hands with the theory and
with the chosen candidate fitted without the hand's fold and lists the grades
that move (`OVERCALL_GRADES=1` prints every approximate call with players
behind; `OVERCALL_PART2=0` stops after the held-out table, 20 seconds), and
checks the calls' EV against what was won and the river callers' ranges
against the bettor's shown share. About twelve minutes. Console only.
`docs/ANALYSIS-PLAN.md` §10 2026-10-20.

**Checked rivers (`analysis/30`).** `FLOPLIB_HANDS=... npm run
floplib:checked-ranges` counts who is shown at river showdowns (a later player
at a checked river is shown only when they win), then scores the walked
ranges at every river checked through on what is shown without selection: the
first to act's showdown share and own combo, and every later opponent's
combo or muck (ten seconds). `CR_GRID=1` adds the held-out candidates (five
folds by hand and by player; `CR_CANDS='[{"rt":0.3,"rtr":1}]'` for a list
instead of the grid, about fifteen minutes for the grid); `CR_GUARD='[...]'`
scores candidates on the earlier studies' shown-hand rows, paired. Console
only. `docs/ANALYSIS-PLAN.md` §10 2026-10-20 (checked rivers).

**Bets and the initiative (`analysis/32`).** `FLOPLIB_HANDS=... npm run
floplib:raiser-narrowing` scores every river showdown (one pot, nobody
all-in: 857 on the owner's hands) unselected, as `preflopWidth.test.ts`
does, with candidate changes of the heuristic's postflop likelihoods: a bet
to a power (`pow`) or a floor (`mid`), the initiative holder's bets only or
every bet, a check by the initiative holder to a power, per street and per
preflop line group (`RN_CANDS='[...]'` or a JSON file; the study's
`analysis/31` is the shipped heuristic with `analysis/32`'s flags off). It
prints the later players' mucks by preflop group, by postflop line and by
whether the flop library answers the hero's flop (`RN_LIB`, a JSON list of
hand indices from a census), the held-out choice (five folds by hand and by
the first to show), the shown-hand guard (`RN_GUARD`) and a fidelity line
(`RN_TWIN` against a `{"shipped": true}` candidate). About eleven seconds a
candidate. Console only. `docs/ANALYSIS-PLAN.md` §10 2026-10-20 (bets and
the initiative).

**Calling width against raisers (2026-10-26, nothing shipped).**
`FLOPLIB_HANDS=... npm run floplib:caller-width` scores the same 857 river
showdowns on the shipped ranges and narrowing, by preflop role (opener,
isolator or 3-bettor, 4-bettor, the callers of an open, an isolation, a
3-bet or a 4-bet, limpers) and pot type. Candidates (`CW_CANDS='[...]'` or a
JSON file) widen a role's preflop range (`k` times its width in its own
order, or `m` of any two cards) or raise its postflop likelihoods per action
kind to a power; it prints mucks by role and pot, the held-out choice (five
folds by hand and by the first to show, and a half split by hand and by
player in both directions) and the shown-hand guard (`CW_GUARD`). About
eleven seconds a candidate. Console only. `docs/ANALYSIS-PLAN.md` §10
2026-10-26 (calling width against raisers).

**The flop realisation table.** `FLOPLIB_DIR=... npm run floplib:realisation`
measures `FLOP_REALISATION` (`lib/analysis/multiway.ts`) on a local library
(`realisation.ts`: every node facing a bet, every third combo, exact equity
against the node's range) and prints it next to the committed table, then
its held-out agreement with the library (fitted on half the flops, judged on
the other half) at several margins. All-in calls are measured apart (they
realise their equity exactly) and left out of the fit (`analysis/17`). About
ten minutes for 1,700 chunks.

**The turn realisation table.** `npm run floplib:turn-realisation` measures
`TURN_REALISATION` on Rail's own turn solves (`turnRealisation.ts`): every
flop ending of a chunk that both ranges reach (3% or more) is dealt one fixed
turn card and solved with A5a's turn solver (plus a third of a pot to the bet
menu); every turn node facing a bet short of an all-in call is measured like
the flop's. Two steps, the first resumable and run in shards side by side:

    cd tests && FLOPLIB_DIR=... TURNREAL_OUT=/path/to/samples TURNREAL_SHARD=0/3 npm run floplib:turn-realisation   # also 1/3, 2/3
    cd tests && TURNREAL_OUT=/path/to/samples [TURNREAL_JUDGE=/path/to/other] npm run floplib:turn-realisation

The 6-max 100bb set (1,200 chunks, 6,505 turns) took about 1 h 40 min on three
processes beside the batch. The report prints the table (rows of 50+ nodes)
next to the committed one and the held-out agreement; `TURNREAL_JUDGE` judges
it on a second corpus too (`FLOPLIB_SETS=nlhe-cash-9max-100bb` with
`TURNREAL_SHARD=k/12` for a slice of the full-ring set).
