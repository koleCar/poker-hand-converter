# AoF ranges at $0.25/$0.50 (Turtle): which range set against which players

Every candidate range set played against every candidate field of opponents
in GG's All-in or Fold Hold'em at $0.25/$0.50 for an Ocean Rewards Turtle,
with Rail's solver: fees, All-In Fortune, the AoF Jackpot and rakeback
included, the daily leaderboard not. Computed on 2026-12-05. Every number is
the hero's **net result in bb/100**. The script is
`tests/scripts/aof/matrix.mjs`; the raw results are in
`~/Projects/gtow-dumps/aof/matrix-nl50-turtle/`.

## In short

- **Recommendation: play our equilibrium's ranges, and call tighter against
  players who jam as tight as GTO Wizard.** The set "Rail vs GTOW opens,
  Rail calls" (the pool set, the best response to the pool the hand analysis
  measured) does exactly this. It jams like our equilibrium (the few hands it
  changes are near-ties, worth nothing) and calls tighter.
  - Against that pool it is the best possible: −1.06, against −1.27 for our
    plain equilibrium and −3.46 for GTO Wizard's charts.
  - Against players who jam as wide as our equilibrium it is 0.19 behind; against
    loose jammers, 0.99 behind.
  - The measured pool goes all in first at 40.6%, between GTO Wizard (37.7%)
    and us (42.0%). Against it the two sets are about even, and our plain
    equilibrium is the safer single set.
- **Never GTO Wizard's charts.** Our equilibrium beats them against every
  field, by 1.3 to 5.1 bb/100.
- **"Rail vs GTO Wizard players" is only for real GTO Wizard players.** It
  gains 0.53 over our equilibrium against them, because it jams wider into
  players who call too little. This pool calls like our equilibrium (31.6% of
  291 calling decisions; ours 32.8%, GTO Wizard 22.4%), so here the wider jams
  cost 0.37 against the pool and 0.80 against players like us.
- **Most robust.** By the brief's rule, the best worst case, "Rail vs GTO
  Wizard players" comes first (−3.22; the pool set −3.51; our equilibrium
  −3.76). That only says GTO Wizard players are the hardest field for almost
  every set: they go all in least, so the least of GG's reward money reaches
  the table. Measured by what each set leaves on the table (the regret), our
  equilibrium is the most robust. Against any field but nits it is never
  more than 1.46 from the best possible. "Rail vs Station" (at most 2.24)
  and the pool set (at most 2.45, both against loose players) come next.
  The pool set has the best average over the six fields (−0.26; ours
  −0.32).
- **Weak players.** The sets made for loose players and stations gain 1.45
  and 0.68 over our equilibrium against those players and lose up to 5
  elsewhere. Nits are worth +11.67 to a set that steals with nearly every
  hand, but that set loses 13 to 32 bb/100 against anyone else. Use these
  sets only on a sure read.
- **Even the best set loses against GTO Wizard players (−3.22) and against
  the pool (−1.06).** Against them the fees (0.14 bb a hand) cost more than
  the rewards and their mistakes give back. The profit has to come from loose
  players, stations or nits.

## The matrix

The hero plays the row; every other seat plays the column. **Bold**: the best
set in that column. The ceiling is the most any strategy wins against that
field.

### Headline: 88% 4-max, 12% 3-handed

| Range set | GTO Wizard players | Rail players | Loose | Station | Nit | GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|---:|
| GTO Wizard (chip EV) | −6.04 | −3.53 | −3.17 | +1.68 | −3.48 | −3.46 |
| Rail equilibrium | −3.76 | **−0.22** | +1.91 | +3.57 | −2.15 | −1.27 |
| Rail vs GTO Wizard players | **−3.22** | −1.02 | −0.26 | +1.69 | +1.06 | −1.64 |
| Rail vs Loose | −5.97 | −1.41 | **+3.36** | +2.26 | −7.16 | −3.20 |
| Rail vs Station | −4.14 | −0.62 | +1.13 | **+4.25** | −3.11 | −1.31 |
| Rail vs Nit | −13.31 | −21.88 | −27.06 | −32.04 | **+11.67** | −21.93 |
| Rail vs GTOW opens, Rail calls | −3.51 | −0.41 | +0.92 | +3.75 | −1.23 | **−1.06** |
| *Ceiling (best possible)* | *−3.22* | *−0.21* | *+3.37* | *+4.25* | *+11.67* | *−1.06* |

### The $1/$2 share: 46% 4-max, 54% 3-handed

| Range set | GTO Wizard players | Rail players | Loose | Station | Nit | GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|---:|
| GTO Wizard (chip EV) | −5.41 | −3.02 | −1.72 | +3.54 | −2.76 | −3.01 |
| Rail equilibrium | −3.24 | **−0.02** | +3.17 | +5.28 | −1.48 | −0.96 |
| Rail vs GTO Wizard players | **−2.74** | −0.75 | +0.87 | +3.20 | +1.86 | −1.32 |
| Rail vs Loose | −5.68 | −1.48 | **+4.99** | +3.79 | −6.75 | −3.11 |
| Rail vs Station | −3.65 | −0.42 | +2.49 | **+5.94** | −2.47 | −1.06 |
| Rail vs Nit | −12.12 | −19.70 | −25.98 | −28.80 | **+12.46** | −19.55 |
| Rail vs GTOW opens, Rail calls | −3.04 | −0.16 | +2.30 | +5.45 | −0.73 | **−0.77** |
| *Ceiling (best possible)* | *−2.74* | *−0.01* | *+5.00* | *+5.94* | *+12.46* | *−0.77* |

### 4-max alone

| Range set | GTO Wizard players | Rail players | Loose | Station | Nit | GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|---:|
| GTO Wizard (chip EV) | −6.22 | −3.68 | −3.59 | +1.15 | −3.68 | −3.59 |
| Rail equilibrium | −3.90 | **−0.28** | +1.55 | +3.08 | −2.34 | −1.36 |
| Rail vs GTO Wizard players | **−3.36** | −1.09 | −0.58 | +1.26 | +0.84 | −1.73 |
| Rail vs Loose | −6.05 | −1.40 | **+2.90** | +1.82 | −7.27 | −3.23 |
| Rail vs Station | −4.28 | −0.68 | +0.74 | **+3.77** | −3.29 | −1.38 |
| Rail vs Nit | −13.66 | −22.51 | −27.37 | −32.97 | **+11.44** | −22.61 |
| Rail vs GTOW opens, Rail calls | −3.65 | −0.48 | +0.53 | +3.27 | −1.37 | **−1.15** |
| *Ceiling (best possible)* | *−3.36* | *−0.26* | *+2.90* | *+3.77* | *+11.45* | *−1.14* |

### 3-handed alone

| Range set | GTO Wizard players | Rail players | Loose | Station | Nit | GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|---:|
| GTO Wizard (chip EV) | −4.73 | −2.47 | −0.14 | +5.57 | −1.97 | −2.52 |
| Rail equilibrium | −2.67 | **+0.19** | +4.56 | +7.14 | −0.75 | −0.61 |
| Rail vs GTO Wizard players | **−2.22** | −0.46 | +2.11 | +4.85 | +2.73 | −0.98 |
| Rail vs Loose | −5.37 | −1.55 | **+6.78** | +5.48 | −6.30 | −3.01 |
| Rail vs Station | −3.11 | −0.20 | +3.98 | **+7.79** | −1.77 | −0.78 |
| Rail vs Nit | −10.80 | −17.30 | −24.80 | −25.25 | **+13.33** | −16.94 |
| Rail vs GTOW opens, Rail calls | −2.52 | +0.11 | +3.81 | +7.30 | −0.19 | **−0.45** |
| *Ceiling (best possible)* | *−2.22* | *+0.21* | *+6.78* | *+7.79* | *+13.33* | *−0.45* |

The earlier measurements come out again: everyone on GTO Wizard's charts
−6.22 / −4.73 (4-max / 3-handed); our tables against GTO Wizard players
−3.90 / −2.67 (measured before at −3.92 / −2.69); the best response to them
−3.36 / −2.22; everyone on ours −0.28 / +0.19.

## Best set per field, and the most robust

- **GTO Wizard players:** "Rail vs GTO Wizard players" −3.22, the ceiling.
  Then the pool set −3.51 and our equilibrium −3.76.
- **Rail players:** our equilibrium −0.22, 0.01 from the ceiling.
- **Loose:** "Rail vs Loose" +3.36. Our equilibrium +1.91 is the best of
  the others.
- **Station:** "Rail vs Station" +4.25. The pool set +3.75, our equilibrium
  +3.57.
- **Nit:** "Rail vs Nit" +11.67. Next "Rail vs GTO Wizard players" +1.06;
  our equilibrium −2.15.
- **GTOW opens, Rail calls:** the pool set −1.06, the ceiling. Of the sets
  in the brief, our equilibrium is best at −1.27, then "Rail vs Station"
  −1.31 and "Rail vs GTO Wizard players" −1.64.

Robustness, headline mix (regret = the ceiling minus the set's result: what
it leaves on the table against that field):

| Range set | Worst field | Its result | Biggest regret | Biggest regret leaving out Nit | Mean of the six fields |
|---|---|---:|---:|---:|---:|
| GTO Wizard (chip EV) | GTO Wizard players | −6.04 | 15.15 (Nit) | 6.54 (Loose) | −3.00 |
| Rail equilibrium | GTO Wizard players | −3.76 | 13.82 (Nit) | 1.46 (Loose) | −0.32 |
| Rail vs GTO Wizard players | GTO Wizard players | −3.22 | 10.61 (Nit) | 3.62 (Loose) | −0.56 |
| Rail vs Loose | Nit | −7.16 | 18.83 (Nit) | 2.75 (GTO Wizard players) | −2.02 |
| Rail vs Station | GTO Wizard players | −4.14 | 14.78 (Nit) | 2.24 (Loose) | −0.63 |
| Rail vs Nit | Station | −32.04 | 36.29 (Station) | 36.29 (Station) | −17.43 |
| Rail vs GTOW opens, Rail calls | GTO Wizard players | −3.51 | 12.90 (Nit) | 2.45 (Loose) | −0.26 |

- **Best worst case** (the brief's rule): "Rail vs GTO Wizard players",
  −3.22. All sets but two have GTO Wizard players as their worst field, so
  this rule just picks the best set against them.
- **Smallest regret:** with nits counted, "Rail vs GTO Wizard players" again
  (10.61), because it steals more than the others against nits. Nits are the
  one field where every set but its own leaves 10 bb/100 or more on the
  table. Leaving them out, our equilibrium is clearly the most robust (1.46),
  then "Rail vs Station" (2.24) and the pool set (2.45).
- **Average over the six fields:** the pool set (−0.26), then our
  equilibrium (−0.32).

With the $1/$2 mix the order is the same. Our equilibrium's biggest regret
outside nits is 1.82; the averages are +0.51 (pool set), +0.46 (ours) and
+0.19 ("Rail vs GTO Wizard players").

## What a best-response set costs when the field is different

Regret in bb/100, headline mix: what the set leaves on the table against each
field.

| Range set | GTO Wizard players | Rail players | Loose | Station | Nit | GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|---:|
| GTO Wizard (chip EV) | 2.82 | 3.33 | 6.54 | 2.57 | 15.15 | 2.40 |
| Rail equilibrium | 0.54 | 0.01 | 1.46 | 0.68 | 13.82 | 0.21 |
| Rail vs GTO Wizard players | 0 | 0.81 | 3.62 | 2.56 | 10.61 | 0.58 |
| Rail vs Loose | 2.75 | 1.21 | 0 | 2.00 | 18.83 | 2.14 |
| Rail vs Station | 0.92 | 0.42 | 2.24 | 0 | 14.78 | 0.25 |
| Rail vs Nit | 10.09 | 21.68 | 30.42 | 36.29 | 0 | 20.87 |
| Rail vs GTOW opens, Rail calls | 0.29 | 0.20 | 2.45 | 0.50 | 12.90 | 0 |

The same against our plain equilibrium (the set minus our equilibrium):

| Range set | GTO Wizard players | Rail players | Loose | Station | Nit | GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|---:|
| GTO Wizard (chip EV) | −2.29 | −3.31 | −5.08 | −1.89 | −1.33 | −2.19 |
| Rail vs GTO Wizard players | +0.53 | −0.80 | −2.17 | −1.88 | +3.21 | −0.37 |
| Rail vs Loose | −2.21 | −1.19 | +1.45 | −1.32 | −5.01 | −1.93 |
| Rail vs Station | −0.38 | −0.40 | −0.78 | +0.68 | −0.95 | −0.04 |
| Rail vs Nit | −9.56 | −21.66 | −28.97 | −35.61 | +13.82 | −20.66 |
| Rail vs GTOW opens, Rail calls | +0.24 | −0.19 | −0.99 | +0.18 | +0.92 | +0.21 |

- **Rail vs GTO Wizard players:** gives back its 0.53 and more as soon as the
  others call wider than GTO Wizard: 0.37 to 2.2 behind our equilibrium,
  except against nits, who call even less.
- **Rail vs Loose:** jams tighter and calls much wider (the BB calls an SB
  jam with 67% of hands; ours 51%). Against anyone who is not loose it is 1.2
  to 5.0 behind our equilibrium.
- **Rail vs Station:** jams about like GTO Wizard and calls a bit tighter
  than ours against a single jam. It is the mildest exploit: within 0.4 of our equilibrium
  against GTO Wizard players, Rail players and the pool, 0.8 to 1.0 behind
  against loose players and nits.
- **Rail vs Nit:** jams 95% of hands from the CO and 100% from the BTN and
  SB, and calls very tight. Against anyone who calls, it leaves 10 to 36
  bb/100 on the table. Do not play it as a set; at most steal more from
  players you know fold too much.
- **The pool set:** never more than 0.19 behind our equilibrium except
  against loose jammers (0.99).

## How the "vs GTO Wizard players" set differs from our equilibrium

The pattern: **jam wider first in, call tighter.** GTO Wizard's charts ignore
GG's rewards, so their players call too little and jam too little for this
game. Against them every open jam is worth a bit more and every call a bit
less. At 4-max the changes are worth about 0.55 bb/100 (measured in the
matrix: 0.54): 0.24 from the first-in jams and 0.31 from the calls. At
3-handed they are worth about 0.44 (measured: 0.45): 0.26 from first-in jams
and 0.18 from calls.

Jam % per spot (combo-weighted share of hands that go all in; reach = how
often the spot comes up when the other players play GTO Wizard's charts):

**4-max**

| Spot | Reach | GTO Wizard (chip EV) | Rail equilibrium | Rail vs GTO Wizard players | Rail vs GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|
| CO first in | 100% | 28.7 | 33.4 | 38.2 | 34.2 |
| BTN first in | 71% | 34.0 | 38.7 | 45.1 | 38.5 |
| BTN vs CO jam | 29% | 13.1 | 21.7 | 19.8 | 18.9 |
| SB first in | 47% | 60.4 | 63.4 | 72.9 | 63.8 |
| SB vs BTN jam | 25% | 21.7 | 30.5 | 26.5 | 27.5 |
| SB vs CO jam | 25% | 17.7 | 28.4 | 23.5 | 23.5 |
| SB vs CO jam + BTN call | 4% | 9.5 | 20.4 | 15.7 | 20.2 |
| BB vs SB jam | 29% | 41.9 | 50.6 | 48.7 | 48.7 |
| BB vs BTN jam | 19% | 27.0 | 37.9 | 34.2 | 34.2 |
| BB vs BTN jam + SB call | 5% | 17.8 | 29.5 | 24.7 | 29.3 |
| BB vs CO jam | 21% | 23.9 | 36.6 | 30.9 | 30.9 |
| BB vs CO jam + SB call | 4% | 13.5 | 28.8 | 19.8 | 25.9 |
| BB vs CO jam + BTN call | 3% | 11.4 | 27.8 | 19.8 | 26.2 |
| BB vs CO jam + BTN + SB call | 0.3% | 9.2 | 23.8 | 17.2 | 22.9 |

**3-handed**

| Spot | Reach | GTO Wizard (chip EV) | Rail equilibrium | Rail vs GTO Wizard players | Rail vs GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|
| BTN first in | 100% | 34.4 | 39.3 | 46.0 | 39.7 |
| SB first in | 66% | 61.7 | 64.0 | 74.7 | 63.8 |
| SB vs BTN jam | 34% | 22.0 | 32.4 | 27.6 | 28.1 |
| BB vs SB jam | 41% | 43.3 | 51.3 | 50.8 | 50.8 |
| BB vs BTN jam | 27% | 28.6 | 39.0 | 35.1 | 35.1 |
| BB vs BTN jam + SB call | 7% | 18.3 | 30.8 | 24.7 | 29.9 |

The ten biggest changes in all-in frequency per table size. They are ranked
by how much they change how often you go all in: the change in frequency
times how often you hold the hand in that spot, per 1000 hands played at that
size. Hands where the two actions are within 0.02 bb of each other are left
out, because there either choice is as good. EV(all in) − EV(fold) is
measured against GTO Wizard players. Worth = what the change adds there, in
bb/100.

**4-max**

| Spot | Hand | Rail equilibrium | Rail vs GTO Wizard players | EV(all in) − EV(fold), bb | All-ins per 1000 hands | Worth, bb/100 |
|---|---|---:|---:|---:|---:|---:|
| CO first in | A2o | 0% | 100% | +0.07 | +2.26 | 0.015 |
| BTN first in | 98o | 0% | 100% | +0.02 | +1.61 | 0.004 |
| BTN first in | J9o | 1% | 100% | +0.08 | +1.60 | 0.012 |
| BTN first in | T9o | 1% | 100% | +0.11 | +1.59 | 0.017 |
| BTN first in | Q9o | 8% | 100% | +0.04 | +1.49 | 0.006 |
| SB first in | 96o | 0% | 100% | +0.03 | +1.06 | 0.004 |
| SB first in | 65o | 0% | 100% | +0.05 | +1.06 | 0.005 |
| SB first in | 86o | 0% | 100% | +0.08 | +1.05 | 0.009 |
| SB first in | 76o | 0% | 100% | +0.11 | +1.05 | 0.012 |
| SB first in | Q3o | 1% | 100% | +0.02 | +1.04 | 0.002 |

526 hand-and-spot cells change with at least 0.02 bb between the two
actions, and 22 more are near-ties. The changes worth the most mix jams and
folds: 74s CO first in (now a jam), T9o BTN first in (jam), K9o BB vs a CO
jam (now a fold), QJo SB vs a CO jam (fold), JTo BB vs a CO jam (fold) and
A2o CO first in (jam).

**3-handed**

| Spot | Hand | Rail equilibrium | Rail vs GTO Wizard players | EV(all in) − EV(fold), bb | All-ins per 1000 hands | Worth, bb/100 |
|---|---|---:|---:|---:|---:|---:|
| BTN first in | J9o | 1% | 100% | +0.06 | +3.00 | 0.017 |
| BTN first in | T9o | 1% | 100% | +0.10 | +2.98 | 0.029 |
| SB first in | 96o | 0% | 100% | +0.03 | +1.98 | 0.006 |
| SB first in | 65o | 0% | 100% | +0.06 | +1.98 | 0.011 |
| SB first in | 86o | 0% | 100% | +0.08 | +1.98 | 0.016 |
| SB first in | J6o | 1% | 100% | +0.02 | +1.97 | 0.005 |
| SB first in | 76o | 1% | 100% | +0.12 | +1.97 | 0.023 |
| BTN first in | Q9o | 42% | 100% | +0.04 | +1.74 | 0.007 |
| SB first in | Q3o | 23% | 100% | +0.05 | +1.52 | 0.008 |
| SB vs BTN jam | A4o | 100% | 0% | −0.03 | −1.04 | 0.004 |

122 cells change with at least 0.02 bb between the two actions, and 17 more
are near-ties. Worth the most: T9o BTN first in (jam), QTo SB vs a BTN jam
(fold), 63s BTN first in (jam), 76o SB first in (jam), 52s BTN first in (jam)
and K8o BB vs a BTN jam (fold).

Each single change is small: no hand is worth more than 0.03 bb/100. The
0.5 bb/100 comes from several hundred of them together.

**The pool set** ("Rail vs GTOW opens, Rail calls") jams like our
equilibrium. Where ours mixes a hand, the pool set, being a best response,
always jams it or always folds it. The biggest of those moves are near-ties
(at 4-max K6s, JTo and A3o from the CO, K3s and Q7s on the BTN, J2s in the
SB). Together its changes to the jams are worth 0.001 bb/100 at 4-max and
0.003 at 3-handed, which is nothing. It differs in the calls, which are
worth 0.22 bb/100 at 4-max and 0.16 at 3-handed against the pool. Against a
single jam it calls almost exactly like "Rail vs GTO Wizard players",
because in both fields the jammer opens like GTO Wizard. Against a jam and a
call it calls wider than that set, because the caller in front calls like
our equilibrium, with a wider range. The calls worth the most against the
pool are all folds: A5o, A6o, QJo and KTo in the SB vs a CO jam, QTo in the
SB vs a BTN jam, K9o and JTo in the BB vs a CO jam, K8o in the BB vs a BTN
jam, KJo on the BTN vs a CO jam; 3-handed, QTo, A3o and K9o in the SB vs a
BTN jam.

In short: **your jams follow how the others call; your calls follow how the
others jam.** This pool calls like our equilibrium, so jam like it. It jams
about as tight as GTO Wizard, so call tighter than our equilibrium.

## Noise

Four cells and two ceilings were run again on other deals (seed 23 against
seed 7), 200 million deals each:

| Cell | 4-max, seed 7 | 4-max, seed 23 | 3-handed, seed 7 | 3-handed, seed 23 |
|---|---:|---:|---:|---:|
| Rail equilibrium vs GTO Wizard players | −3.90 | −3.91 | −2.67 | −2.68 |
| Rail equilibrium vs GTOW opens, Rail calls | −1.36 | −1.35 | −0.61 | −0.61 |
| Rail vs GTO Wizard players vs GTO Wizard players | −3.36 | −3.36 | −2.22 | −2.22 |
| Rail vs GTO Wizard players vs GTOW opens, Rail calls | −1.73 | −1.72 | −0.98 | −0.95 |
| Ceiling vs GTO Wizard players | −3.36 | −3.36 | −2.22 | −2.21 |
| Ceiling vs GTOW opens, Rail calls | −1.14 | −1.14 | −0.45 | −0.44 |

- A cell moves by at most 0.03 bb/100 between the two seeds, usually by less
  than 0.01.
- The gap between two sets in one column moves by at most 0.02, because
  every cell is measured on the same deals.
- The plug-in and cross-fit ceilings agree within 0.02.
- Every best-response set, measured on other deals than the ones it was
  chosen on, comes within 0.01 of its own field's ceiling.

So every difference above about 0.05 bb/100 in these tables is real **for
these models of the opponents**. The models themselves are much less
certain than that (see the caveats).

## Method

**The game.** GG's All-in or Fold Hold'em at $0.25/$0.50 for an Ocean
Rewards Turtle, as in `game-nl50-turtle-4max.json` and
`game-nl50-turtle-3max.json` (in `~/Projects/gtow-dumps/aof/rail/`):

- 8 bb stacks, no ante;
- fixed fees of 0.14 bb a hand from every player dealt in (0.04 rake, 0.06
  jackpot, 0.04 Fortune);
- All-In Fortune, worth 0.110 bb per all-in action, jam or call;
- the AoF Jackpot, 883 bb for a straight flush made with both hole cards,
  paid at its exact chance;
- 35% rakeback on the 0.04 bb rake fee.

The daily leaderboard is not counted.

**The range sets (rows).**

- **GTO Wizard (chip EV)**: `gtow-4max-8bb-chip.json` and
  `gtow-3max-8bb-chip.json`, GTO Wizard's 8 bb charts, which ignore GG's
  rewards.
- **Rail equilibrium**: `rail-4max-8bb-nl50-turtle.json` and
  `rail-3max-8bb-nl50-turtle.json`, our own equilibrium of this game.
- **Rail vs X**: for each field X, every seat's best response to X
  (`aof br`, 200 million deals a seat), each seat's spots taken from its own
  run. A best response is a pure strategy: in every spot a hand either
  always goes all in or always folds.

**The fields (columns).** Every opponent plays the same tables.

- **GTO Wizard players**: GTO Wizard's chip-EV charts.
- **Rail players**: our equilibrium.
- **Loose, Station, Nit**: GTO Wizard's charts made wider or tighter by
  `weaken` (`tests/scripts/aof/scenarios.mjs`).
  - Loose jams and calls 1.5 times as many combos as GTO Wizard.
  - Station jams like GTO Wizard and calls twice as many.
  - Nit jams and calls 0.6 times as many.

  Hands are added or dropped in GTO Wizard's own EV order, so each is the
  least costly way to be that loose or that tight.
- **GTOW opens, Rail calls**: GTO Wizard's charts where nobody has jammed
  yet, our equilibrium facing a jam, spot by spot. That is the pool the hand
  analysis found at $0.25/$0.50 (the owner's hands, analysed outside the
  repo). It goes all in first
  40.6% of the time (GTO Wizard 37.7%, ours 42.0%) and calls 92 of 291 jams,
  31.6% (GTO Wizard 22.4%, ours 32.8%).

How wide each field plays at 4-max, % of hands that go all in:

| Spot | GTO Wizard players | Rail players | Loose | Station | Nit | GTOW opens, Rail calls |
|---|---:|---:|---:|---:|---:|---:|
| CO first in | 28.7 | 33.4 | 43.0 | 28.7 | 17.2 | 28.7 |
| BTN first in | 34.0 | 38.7 | 51.0 | 34.0 | 20.4 | 34.0 |
| BTN vs CO jam | 13.1 | 21.7 | 19.7 | 26.2 | 7.9 | 21.7 |
| SB first in | 60.4 | 63.4 | 90.6 | 60.4 | 36.2 | 60.4 |
| SB vs BTN jam | 21.7 | 30.5 | 32.6 | 43.5 | 13.0 | 30.5 |
| SB vs CO jam | 17.7 | 28.4 | 26.5 | 35.3 | 10.6 | 28.4 |
| SB vs CO jam + BTN call | 9.5 | 20.4 | 14.3 | 19.1 | 5.7 | 20.4 |
| BB vs SB jam | 41.9 | 50.6 | 62.8 | 83.8 | 25.1 | 50.6 |
| BB vs BTN jam | 27.0 | 37.9 | 40.4 | 53.9 | 16.2 | 37.9 |
| BB vs BTN jam + SB call | 17.8 | 29.5 | 26.7 | 35.7 | 10.7 | 29.5 |
| BB vs CO jam | 23.9 | 36.6 | 35.8 | 47.7 | 14.3 | 36.6 |
| BB vs CO jam + SB call | 13.5 | 28.8 | 20.3 | 27.0 | 8.1 | 28.8 |
| BB vs CO jam + BTN call | 11.4 | 27.8 | 17.1 | 22.9 | 6.9 | 27.8 |
| BB vs CO jam + BTN + SB call | 9.2 | 23.8 | 13.8 | 18.4 | 5.5 | 23.8 |

**A cell.** For each seat, the hero plays the row in that seat while every
other seat plays the field, and `aof eval` gives the hero's net result over
200 million deals. The hero sits in every seat equally often, so the cell is
the mean over the seats. This is the same number as `aof compare`'s
`seatSwap`: a full `aof compare` of one cell (our equilibrium against GTO
Wizard players, 4-max) gave the same result for every seat, to 0.001
bb/100. Every
cell uses the same deals (seed 7).

**The ceiling** of a field is the most any strategy wins against it: per
seat, the field's own result plus the best-response gain, from one
evaluation of the field. The plug-in estimate picks the best action on the
deals it is measured on and comes out a little high. The cross-fit estimate
picks on one half of the deals and measures on the other, and comes out a
little low. Here they agree within 0.02.

**The best responses** were chosen on other deals (seed 11) than the cells
measure them on (seed 7), so their results in the matrix are honest. A best
response measured on the deals that chose it looks better than it is.

**The mix.** 88% 4-max and 12% 3-handed is the owner's $0.25/$0.50 share:
7 of the 59 hands in the first export. The day's later export (226 hands at
this stake) gives 32, 14%; that moves no mix figure by more than 0.09
bb/100 (0.15 for "Rail vs Nit"). The 46/54 mix is the $1/$2 table's share.

**Runs.** 350 solver runs of 200 million deals each, with 5 threads:
35 best responses, 285 evaluations for the matrix and 30 for the noise
check. They took about 86 minutes of wall time (17:18 to 18:45 CET on
2026-12-05) and 5,157 solver-seconds.
Other solver jobs and test suites shared the machine (load average 5 to
117), so an evaluation took 7 to 40 seconds and a best response 14 to 80.
The command:

```sh
R=~/Projects/gtow-dumps/aof/rail
node tests/scripts/aof/matrix.mjs --aof ~/Projects/gtow-dumps/aof/bin/aof \
  --out-dir ~/Projects/gtow-dumps/aof/matrix-nl50-turtle \
  --game4 $R/game-nl50-turtle-4max.json --game3 $R/game-nl50-turtle-3max.json \
  --set gtow=$R/gtow-4max-8bb-chip.json,$R/gtow-3max-8bb-chip.json \
  --set rail=$R/rail-4max-8bb-nl50-turtle.json,$R/rail-3max-8bb-nl50-turtle.json \
  --weak loose:1.5:1.5,station:1:2,nit:0.6:0.6 --split pool=gtow:rail \
  --br gtow,loose,station,nit,pool \
  --label gtow="GTO Wizard (chip EV)" --label rail="Rail equilibrium" \
  --field-label gtow="GTO Wizard players" --field-label rail="Rail equilibrium players" \
  --field-label loose=Loose --field-label station=Station --field-label nit=Nit \
  --field-label pool="GTOW opens, Rail calls" \
  --br-id 'rail-{players}max-8bb-nl50-turtle-vs-{fieldId}' \
  --br-label 'Rail vs {field} {size} 8bb · $0.25/$0.50 GG, Turtle' \
  --br-row-label 'Rail vs {field}' \
  --diff vs-gtow:rail --deals 2e8 --seed 7 --br-seed 11 --threads 5 --mix3 0.12,0.54
```

The noise check is the same command with `--seed 23 --rows rail,vs-gtow
--fields gtow,pool --name noise-seed23`.

**More rows later.** Every solver run is kept in
`~/Projects/gtow-dumps/aof/matrix-nl50-turtle/runs/` under a hash of its
inputs. The same command with one more `--row id=guide-4max.json,guide-3max.json`
(a third-party guide's ranges converted to rail-aof/1) runs only the new
cells: 42 evaluations, 5 to 10 minutes on a quiet machine. `--field` adds a
column the same way, and `--set` adds both. A set with only one table size
gets cells at that size and no mix.

## Caveats

- **The fields are models.** Each column has every opponent playing the same
  way. Real tables mix player types, and a player who is loose in one spot
  may be tight in another. The weak fields stretch or shrink GTO Wizard's
  ranges evenly, which real players do not.
- **The pool model rests on few hands:** 291 calling decisions and the
  first-in rate. The pool goes all in first a little wider than GTO Wizard
  (40.6% against 37.7%), closer to our 42.0%. Against players who open like
  our equilibrium, the pool set's tighter calls cost 0.19 instead of gaining
  0.21. Against the measured pool, then, the pool set and our equilibrium
  are about even. The hand analysis also saw the pool call wider than both
  in some spots (SB vs BTN, BB vs BTN) and tighter 3-handed, on small
  samples.
- **Best-response sets are brittle by design.** Each is tuned to one field
  and has no mixed hands. "Rail vs Nit" loses 13 to 32 bb/100 against anyone
  else.
- **The rewards are estimates.** The Fortune is valued at its long-run
  average (0.110 bb per all-in), the AoF Jackpot at 883 bb (it follows the
  pool's size), and rakeback at the Turtle's 35% of the rake fee. The
  leaderboard is not counted. It pays for all-in showdowns and would make
  every set jam and call a little wider.
- **Only 8 bb stacks.** Hands against a player with a different stack (one
  sat with up to 74 bb) are off this tree.
- **Seat by seat.** The results average the hero over the seats, and each
  best-response set is a best response seat by seat. The "all-ins per 1000
  hands" ranking ignores card removal.
- **Study only.** GG's Security & Ecology Policy bans consulting charts
  during play, and from 2026-12-01 GG bans third-party software that
  interacts with the client (see [GG-AOF.md](GG-AOF.md)).

## Files

- `~/Projects/gtow-dumps/aof/rail/rail-4max-8bb-nl50-turtle-vs-gtow.json`
  and `rail-3max-8bb-nl50-turtle-vs-gtow.json`: "Rail vs GTO Wizard
  players" (rail-aof/1). Each seat's nodes, EVs and summary come from its own
  best-response run, so the summary is the hero's result against GTO Wizard
  players. Both pass the loader check (`tests/scripts/aof/to-sql.mjs` in the
  aof-admin worktree).
- `~/Projects/gtow-dumps/aof/matrix-nl50-turtle/sets/`: every best-response
  set in the same form (`-vs-gtow`, `-vs-loose`, `-vs-station`, `-vs-nit`,
  and `-vs-pool`, the pool set). All pass the loader.
- `~/Projects/gtow-dumps/aof/matrix-nl50-turtle/matrix.json` and
  `matrix.md`: the whole matrix, per seat and per table size (format
  `rail-aof-matrix/1`). `noise-seed23.*` is the rerun; `runs/` holds every
  solver run and `runs/log.txt`.
- The admin page (`/admin/aof`, production and local, 2026-12-05): all ten
  best-response sets, with the pool set labelled "Rail vs the pool (GTOW
  opens, Rail calls)". It was loaded last, so the page opens on its 4-max set.
