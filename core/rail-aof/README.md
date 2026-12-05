# rail-aof

All-in or Fold (GGPoker's push/fold game, 4-max and 3-max) solved and
evaluated: equilibrium tables for any game config (stack, blinds, ante, pot
rake, jackpot fee, fixed per-hand fees, rakeback, promotions), evaluation of
any strategy profile under any config, best responses and exploitability.
Input and output are the `rail-aof/1` table sets of `docs/AOF-DATA.md`.

```text
aof solve   --game game.json --out table.json [--deals 4e9] [--threads 8] [--seed 1]
            [--target 0.002 | --no-target] [--id ID] [--label LABEL] [--eval-deals 2e9]
            [--lock profile.json] [--check-every 5e8] [--check-deals 4e8] [--max-seconds S]
            [--batch 2097152] [--alpha 1.5] [--beta 0] [--gamma 2] [--quiet]
aof eval    --game game.json --profile table.json --out table.json [--deals 1e9] [--seed 1]
aof br      --game game.json --profile table.json --seat BTN --out table.json [--deals 1e9]
aof compare --game game.json --profile a.json --baseline b.json [--deals 1e9]
            [--threshold 0.1] [--out report.json]
aof check   [--out-dir core/rail-aof/out/check] [--only accounting,equity,hu,convergence] [--quick]
aof bench
```

`--game` takes a bare `game` object or any document with one (a table set).
Tables go to `--out`; a JSON report of the run goes to stdout, progress to
stderr. Threads default to `min(8, cores)`. Build with `--release`.

- `solve`: the equilibrium of the game, then a fresh evaluation of it
  (`--eval-deals`) for the table's EVs and summary. Stops at `--deals`, at
  `--max-seconds`, or when the exploitability check (every `--check-every`
  deals, on `--check-deals` fresh deals) is below `--target`. `--lock`
  holds the (node, class) a table gives at its frequencies.
- `eval`: a profile's EVs, summary and exploitability under a game (the
  profile's own `game` is ignored).
- `br`: one seat's best response to a profile (the others keep theirs).
- `compare`: a profile against a baseline under one game, all on the same
  deals: both EVs and exploitabilities, per seat the EV of playing the
  profile while the others play the baseline (`seatSwap`), per node the
  classes whose frequency differs by more than `--threshold`.
- `check`: the slow self-checks (below), written to `--out-dir` (relative
  to the working directory; run from the repository root for the default).
  Never part of `cargo test`.

## Model

**Tree.** Seats in action order `CO`, `BTN`, `SB`, `BB`; each acts once,
all in (`J`) or fold (`F`); 14 decision nodes named by the actions before
the actor (`FJ`: SB facing a BTN jam after CO folded), 15 terminals (the set
of players all in; nobody all in is the walk). **3-max** is the same game
with `CO` not dealt in: positions `BTN`, `SB`, `BB`, nodes `""`, `F`, `J`,
`FJ`, `JF`, `JJ` (the 4-max nodes after `CO` folds, without its `F`: 3-max
`FJ` is BB facing a SB jam after BTN folded). `CO` still receives two
cards in the sampler, which it folds unseen: the other hands and the board
are then exactly as in a 3-handed deal (two random cards set aside change no
distribution); the exact jackpot chance below uses only the dealt seats'
cards.

**Money.** Everybody starts with `stackBb`, posts `anteBb` and the blinds.
A jam puts the whole stack in; the biggest bet is matched only up to the
second biggest (an uncalled jam, or the big blind on a walk, is returned).
The pot is what was matched. Two or more players all in: the board is dealt
and the best hands split the pot. Pot rake `rake.pct x pot` up to
`rake.capBb`, only from showdown pots when `noFlopNoDrop` (an uncontested
pot sees no flop); pot jackpot fee `jackpotFee.fixedBb + pct x pot` up to
`capBb`, from pots of at least `minPotBb`, uncontested pots exempt as the
rake's. Rake and fee are attributed to the seats (`rakebackAttribution`):
`contributed` (default: by what each put in) or `dealt` (equally among the
dealt players). Rakeback is `rakebackPct` of the attributed pot rake.

**Fixed fees** (`game.fees`: `rakeBb`, `jackpotBb`, `fortuneBb`, per dealt
player per hand, folds included; GG AoF has no pot rake) are the same for
every action, so they move no decision and appear in the summary only:
`evBb` subtracts them and adds `rakebackPct x fees.rakeBb`.

**EVs** (`nodes[].hands[].ev`): the actor's expected net result for the
whole hand, from its start, given the class at that node and the action,
everybody then playing the table: pot rake, pot fee, rakeback on pot rake
and bonuses included, fixed fees not (fold = `0`, `0`, `-0.5`, `-1`).
`bonus.J`: the bonus part of `ev.J` (written when the game has bonuses).
Where the profile never reaches a (node, class), a second pass with every
frequency clamped to [0.02, 0.98] supplies its EVs.

**Summary** (per hand; "Pct" fields are shares, 0..1):

| field | meaning |
|---|---|
| `evBb` | net result: chips after pot rake and fee, + rakeback (pot and fixed), + bonuses, - fixed fees |
| `rakeBb` | pot rake, whole table (0 with fixed fees only) |
| `bonusBb`, `rakebackBb` | the parts of `evBb` from bonuses and from rakeback (fixed-fee rakeback included) |
| `showdownPct` | hands with a showdown |
| `rakeContribBb`, `feeContribBb` | pot rake and pot jackpot fee attributed to the seat (fixed fees not included) |
| `sdBb` | standard deviation of the seat's chip result per hand (after pot rake and fee, before fees, rakeback and bonuses) |
| `allInPct` | hands the seat is all in (jam or call, called or not) |
| `showdownWinPct` | showdowns won per hand, a split pot counting its share |
| `allInShowdownPct` | hands the seat is all in at a showdown (leaderboard points) |
| `chipEvBb` | extension: the chip result `sdBb` is the spread of |
| `bonuses[]` | per bonus and seat: `prob`, the chance per hand the seat is paid; `evBb`, its expected amount |

## Game config

The contract's `game` object (`docs/AOF-DATA.md`): `players` (4 or 3),
`positions` (default for the size), `stackBb`, `sbBb` (0.5), `bbBb` (1),
`anteBb` (0), `stake` (echoed, unused), `rake`, `jackpotFee`, `fees`,
`rakebackPct`, `bonuses`. Extensions, all optional and only echoed when
given: `rakebackAttribution` (`"contributed"` | `"dealt"`),
`jackpotFee.fixedBb`, `jackpotFee.noFlopNoDrop`.

## Bonuses

Every bonus has an `id`, a `label` and a `kind`; amounts are bb (expected
values where the real prize is random). The solver sees only the sum, so a
new kind or condition is a change in `config.rs` and `bonus.rs`.

| kind | fields | pays |
|---|---|---|
| `perHand` | `evBb` | every dealt player, every hand |
| `perAllIn` | `evBb` | every player who goes all in (jam or call, called or not, won or lost); nobody on a walk. GG's Fortune: its value per all-in |
| `perShowdown` | `evBb`, `who` (`all` default, `winner`, `loser`), `split` (`each` default, `shared`) | players in an all-in showdown. A leaderboard paying `λ` bb per point: `{"kind": "perShowdown", "who": "all", "evBb": λ}` |
| `perRake` | `evBb`, `attribution` (default the game's) | `evBb` per bb of pot rake attributed to the player |
| `handOutcome` | `who`, `condition`, `payoutBb`, `probability` (1), `split` (`each`) | a prize when a showdown meets the condition |

`handOutcome.condition` is checked for each all-in player at the showdown;
absent fields do not constrain:

| field | the player's hand ... |
|---|---|
| `holeClasses` | is one of these classes (`"AA"`, `"T9s"`, ...) |
| `minCategory`, `maxCategory` | best five cards at least / at most this category |
| `usesBothHoleCards` | best five cards can (`true`) / cannot (`false`) be made with both hole cards |
| `bothHoleCardsMinCategory` | some five cards made of **both** hole cards and three board cards reach this category, whatever the best hand is |
| `result` | `win` (some of the pot), `lose`, `split`, `any` (default) |
| `minAllIn`, `maxAllIn` | players all in at the showdown |
| `minPotBb` | pot before rake |

Categories: `high_card`, `pair`, `two_pair`, `three_of_a_kind`,
`straight`, `flush`, `full_house`, `four_of_a_kind`, `straight_flush`,
`royal_flush` (also `one_pair`, `trips`, `set`, `quads`, `royal`).
`who`: `qualifier` (the players meeting it), `winner`, `loser`,
`allInPlayers`, `table` (every dealt player), `folded`. The prize triggers
once per hand when any all-in player qualifies; `split: shared` divides it
among the recipients.

GG's **AoF Jackpot** (a straight flush, royal included, the wheel and
broadway counting, made of both hole cards and three board cards, in an
all-in showdown, win or lose, paid to its maker):

```json
{"id": "aof-jackpot", "kind": "handOutcome", "who": "qualifier",
 "condition": {"bothHoleCardsMinCategory": "straight_flush"}, "payoutBb": 736}
```

A one-card straight flush (9h with 8h7h6h5h on the board) does not pay; a
straight flush on the board does not pay; no showdown, no prize. This exact
form (only `bothHoleCardsMinCategory` = `straight_flush` or `royal_flush`,
`who: qualifier`, `split: each`) is paid as its **exact chance**: at every
showdown the player is in, `payoutBb x probability x P(the hole cards make
it | every dealt hand)`, the chance in closed form (inclusion-exclusion over
the five-rank windows holding both hole cards, the other hands' cards
removed). Same expectation as paying on the sampled board, none of the
variance a 1-in-4,300 prize of 736 bb would add. Every other condition is
checked on the deal's own board.

## Algorithm

- **Deals.** One deal = 13 cards (four hands, a board) by partial
  Fisher-Yates from xoshiro256++; every task's stream is seeded from
  (`seed`, iteration, chunk), and chunk sums are merged in chunk order, so a
  run depends on the seed, never on the thread count.
- **Hands.** A 7-card lookup evaluator (rank-key perfect hash plus a flush
  table, the OMPEval scheme) built from `rail_core::eval` and tested against
  it on every rank multiset and on random hands; about 2.5 ns a hand
  against 16 ns. A deal reduces to the four hands' order (256 patterns);
  the payoff of every pattern and terminal (rake, fee, rakeback, bonuses
  that depend only on who wins) is precomputed.
- **Solve.** Chance-sampled CFR, full width over the two actions: each deal
  walks the tree once and adds, for every seat's node, the counterfactual
  advantage `reach of the others x (v(J) - v(F))` to its (class, node).
  An iteration is a batch of deals (2^21) against the fixed current
  strategy; regrets are discounted DCFR-style (alpha 1.5, beta 0) and the
  average strategy weights iteration t by t^2 (gamma 2).
- **Evaluate.** Per (class, node): the counterfactual reach and reach x
  value after `J` and after `F`; EV = ratio. Each seat acts once, so a best
  response picks the better action per (node, class) independently and the
  seat's **gain** is `sum max(VJ, VF) - (p VJ + (1 - p) VF)` per deal.
  Taken on the deals that pick the max it is biased up ("plug-in"); picked
  on one half of the deals and measured on the other it is biased down
  ("cross-fit"); the truth lies between. Exploitability = the sum over
  seats (`solve.exploitabilityBb` is the plug-in).

## Accuracy

`aof check` (out/check/check-*.json; about 5 minutes on 8 threads of an idle
M2 Pro, 12 on a busy one):

- **Money** (`check-accounting.json`): eight games (no rake; 5% rake
  capped at 1 bb, attributed by contribution and by the players dealt in;
  an ante; a perRake bonus; GG's fixed fees with Fortune, the AoF Jackpot
  and a leaderboard, 4-max and 3-max; plain 3-max), 1.7e7 deals each: the
  money is conserved (seat EVs, rake, fees, rakeback and bonuses balance to
  4e-7 bb), rake and fee are attributed in full, the terminal
  probabilities sum to 1, every fold is worth exactly the blind posted
  where there is no rake or ante, the per-hand, per-all-in and
  per-showdown bonuses pay exactly their rates, and the 3-max CO never
  plays.
- **Equities** (`check-equity.json`): the evaluator against
  `rail_equity`'s exhaustive enumeration in 6 hand-vs-hand and 4
  class-vs-class cases: largest difference 1.2e-14.
- **Heads-up** (`check-hu.json`): SB against BB at 8 bb solved exactly
  (all 1,712,304 boards of each of the 47,008 canonical matchups, under a
  minute; CFR+ to 7e-8 bb/hand). Against HoldemResources' published Nash
  chart (no ante), which as a strategy is 0.00017 bb/hand from this
  equilibrium: SB pushes 61.9% (chart 62.3%), BB calls 45.0% (45.4%);
  over 1-20 bb in 0.1 bb steps the chart's thresholds are met to 0.15 bb
  by 168 of 169 push and 169 of 169 call classes (Q4o pushes to 8.3 bb,
  the chart says 7.9). At 8 bb the chart also pushes 84s and 43s, which
  fold here by 0.0015 and 0.0028 bb: both have gaps in their push bands
  (84s pushes to 7.9 bb and again at 8.4-8.9) that a one-threshold chart
  cannot show. The Monte Carlo solver on the same game (CO and BTN locked
  to fold, 4e9 deals) ends 0.00007 bb/hand from the exact equilibrium, and
  the evaluator's class EVs are within 0.0012 (push) and 0.0021 (call) bb
  of the exact ones on average.
- **Convergence** (`check-convergence.json`): the no-rake 4-max game
  solved from two seeds, 4e9 deals each: exploitability 0.00038 and
  0.00037 bb/hand (plug-in; 0.00030 and 0.00028 cross-fit). The two jam
  rates agree to 0.25 points at every node; 30 of the 2,366 (node, class)
  cells differ by more than 0.05, all classes both seeds mix, 20 of them
  at the 3- and 4-way nodes reached in under 6% of hands.

Against GTO Wizard's 8 bb AoF tables (chip EV; `out/gtow`, not in the
repository). Evaluated here (4e9 deals), GTOW's tables are 0.00007 (4-max)
and 0.000004 (3-max) bb/hand from equilibrium (the seats' best-response
gains summed), and per seat they are worth what the solved tables are to
0.0002 bb. GTOW's class EVs agree with this evaluation of its tables
to 0.001-0.008 bb on average at every node but the 3- and 4-way spots of
4-max (reached in under 6% of hands): 0.02 bb there and 0.1 bb facing
three jams, where the Monte Carlo noise alone is 0.01 and 0.05 bb. The
solved tables jam within 0.25 points of GTOW at every node but one (4-max
BB facing three jams, reached in 0.3% of hands: 9.7% against 9.2%), and a
seat playing them against GTOW players gains or loses under 0.0001
bb/hand. Of the (node, class) cells, 39 of 2,366 (4-max) and 15 of 1,014
(3-max) differ from GTOW by more than 0.05: all within 0.02 bb of
indifference (EV(J) - EV(F)) at the nodes reached in over 10% of hands,
within 0.05 bb at the 3-max one below; the other 27 are 4-max 3- and 4-way
spots, 14 of them facing three jams.

Speed (M2 Pro, 8 threads): CFR about 110M deals/s (46M with the exact AoF
Jackpot), evaluation about 68M/s; a 4-max table (2e10 deals) takes under 4
minutes without the jackpot.

## Outputs (`out/`)

Solved 2026-12-05 on 8 threads, each to a fixed number of deals or until
the exploitability check fell below 0.0005 bb/hand; EVs, summaries and the
exploitability (plug-in, bb/hand) from 4e9 fresh deals.
`out/reports/*.solve.json` hold each run's exploitability history.

| table | game | deals | exploitability |
|---|---|---|---|
| `aof-4max-8bb-plain.json` | 8 bb, 0.5/1, no ante, no rake, no bonuses: chip EV, GTO Wizard's settings | 2e10 | 0.00017 |
| `aof-3max-8bb-plain.json` | the same, 3-max | 1e10 | 0.00010 |
| `aof-4max-8bb-gg-high.json` | GG $0.50/$1: fees 0.05 + 0.05 + 0.05 bb, Fortune 0.15 bb per all-in (`perAllIn`), AoF Jackpot 736 bb | 2e10 | 0.00018 |
| `aof-3max-8bb-gg-high.json` | the same, 3-max | 2e9 | 0.00019 |
| `aof-4max-8bb-gg-high-lb.json` | GG high + a leaderboard worth 0.05 bb per all-in showdown | 4e9 | 0.00037 |
| `aof-3max-8bb-gg-high-lb.json` | the same, 3-max | 2e9 | 0.00019 |

The GG promotions widen every range by 3 to 17 points, nearly all of it
suited hands: at 736 bb the AoF Jackpot is worth about 1.45 bb per all-in
showdown to a suited connector (four straight-flush windows), 0.37 bb to
AKs. The leaderboard adds up to 1.3 points more.

`games/*.game.json` are the six game configs. `games/game-nl50-turtle-*.json`
and `games/game-nl200-turtle-*.json` are GG's $0.25/$0.50 and $1/$2 games for
an Ocean Rewards Turtle (fixed fees, All-In Fortune per all-in, the AoF
Jackpot, 35% rakeback): the admin page's Rail tables are solved from them.
`check/` holds the `aof check` reports. `out/gtow/` (not in the repository: it quotes GTO Wizard's data)
holds the evaluations of GTO Wizard's 4-max and 3-max 8 bb tables under these
games and the `aof compare` reports against them.
