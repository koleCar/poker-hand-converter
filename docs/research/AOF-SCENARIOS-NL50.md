# AoF $0.25/$0.50, Turtle: what the hero wins with 0 to 3 weak players

Net bb/100 for the hero, fees (0.14 bb a hand), All-In Fortune, AoF Jackpot
(883 bb) and Turtle rakeback included; the daily leaderboard is not (its
$0.25/$0.50 numbers are unknown). Mix = 86% 4-max + 14% 3-handed, the share
in the owner's 226 $0.25/$0.50 hands of 2026-12-05 (analysed outside the
repo, which is public).
Scripts: `tests/scripts/aof/scenarios.mjs`; outputs in `~/Projects/gtow-dumps/aof/rail/scenarios/`.

Weak players, all built from GTO Wizard's chip-EV tables: **gtow** plays them
as they are, **loose** jams and calls 1.5 times as many combos, **station**
jams the same and calls twice as many, **nit** jams and calls 0.6 times as many.
The other opponents play the hero's tables. *Table* = the hero plays the tables;
*exploit* = the hero's best response (knows exactly how the weak players play).

| Weak opponents | Hero on Rail's GG tables | exploit | Hero on GTO Wizard's tables | exploit |
|---|---|---|---|---|
| none | −0.2 | −0.2 | −6.0 | −3.2 |
| 1 × gtow | −1.2 | −1.1 | – | – |
| 2 × gtow | −2.4 | −2.1 | – | – |
| 3 × gtow | −3.7 | −3.2 | – | – |
| 1 × loose | +0.7 | +1.3 | −4.6 | −0.3 |
| 2 × loose | +1.5 | +2.5 | −3.7 | +1.9 |
| 3 × loose | +2.0 | +3.4 | −3.1 | +3.4 |
| 1 × station | +1.0 | +1.2 | −3.1 | −0.6 |
| 2 × station | +2.3 | +2.7 | −0.5 | +2.0 |
| 3 × station | +3.7 | +4.3 | +1.8 | +4.3 |
| 1 × nit | −0.5 | +1.2 | −5.3 | −0.4 |
| 2 × nit | −1.2 | +4.3 | −4.4 | +4.3 |
| 3 × nit | −2.1 | +11.7 | −3.5 | +11.7 |

- On GTO Wizard's tables the hero needs two or three calling stations to
  break even; on Rail's tables one loose player or one station is enough.
- Players on GTO Wizard's chip charts cost the hero on Rail's tables (−1.2
  bb/100 each): they call less, so fewer of the hero's all-ins reach the
  showdowns that pay the AoF Jackpot.
- Nits are the exception: playing the tables loses a little against them,
  but stealing their blinds (exploit) wins the most of any field.
- Per 1,000 hands at $0.25/$0.50, 1 bb/100 is $5.
- The pool in the owner's hands calls jams like Rail's equilibrium (31.6%,
  GTOW 22.4%), wider at SB vs BTN and BB vs BTN: between the "none" and
  the "station" rows on Rail's tables.

4-max and 3-handed columns per run: `scenarios-nl50-turtle-ours.md` (Rail's tables)
and `scenarios-nl50-turtle-gtow.md` (GTO Wizard's) next to the JSON.
