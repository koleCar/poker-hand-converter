# All-in or Fold programme (GGPoker AoF Hold'em)

The owner's question (2026-12-05): is there a profitable strategy for GGPoker's
All-in or Fold Hold'em (4-max, 8 bb, no ante) once GG's fees and promotions are
counted? What we deliver:

- our own tables for every spot and position, with the EV of every hand;
- GTO Wizard's tables, evaluated under GG's real fees and promotions;
- every GG jackpot and reward written down, and what they pay per N hands,
  for every Ocean Rewards tier (Fish Buffet's successor);
- a test plan that tells us, with real hands, whether the model holds.

The tables are for admin accounts on the web only (`/admin/aof`), not for
users. Data formats: [AOF-DATA.md](AOF-DATA.md). Research:
[research/GG-AOF.md](research/GG-AOF.md) (rules) and
[research/GG-AOF-REWARDS.md](research/GG-AOF-REWARDS.md) (fees, jackpots,
leaderboard, rakeback; its section 0 holds the owner's client and hand
histories).

## What we know (2026-12-05)

- **GG does not rake AoF pots.** Every player pays a fixed fee per hand
  dealt, folds included: rake + AoF Jackpot fee + All-In Fortune fee =
  0.05 + 0.05 + 0.05 bb from $0.50/$1 up (0.20 bb at $0.05/$0.10, 0.12 at
  $0.10/$0.25, 0.14 at $0.25/$0.50). The owner's own hand histories prove it:
  pots are paid in full, and a player who could not top up lost exactly
  0.15 bb per hand at $1/$2 on top of his blinds.
- **Three rewards pay for going all in**, and only these move the strategy:
  - *All-In Fortune*: each all-in action (jam or call, won or lost, called or
    not) has a 2 % chance of a prize from the stake's pot; about 0.11 to
    0.17 bb per all-in from $0.50/$1 up.
  - *AoF Jackpot*: a straight flush made with both hole cards and three board
    cards, at showdown, pays the maker q % of a global pool: **736 bb** at
    most stakes with the pool at $735.9k on 2026-12-05 (883 bb at
    $0.25/$0.50, 589 bb at $0.10/$0.25). Worth up to +1.38 bb per showdown
    for JTs–54s.
  - *Daily leaderboard*: a point for every hand in which we are all in and it
    reaches showdown; $300 to $6,500 a day per stake in P$.
- **Rakeback (Ocean Rewards, since 2026-01-30)** pays GEMs on the rake part
  only (0.05 bb a hand from $0.50/$1): 15 % to 80 % by tier. It does not
  depend on how we play.
- **GTO Wizard** has AoF under Cash → Short → All-in or Fold, 3-max and 4-max,
  **"No rake" only**, chip EV, 1,695 stack situations. Since GG does not rake
  pots, that is the right fee-free baseline; what it misses are the three
  rewards. The 4-max 8-8-8-8 solution (`Cash4mGeneral_4mGGAIorFoldcEV`) was
  captured 2026-12-05: 14 spots in `~/Projects/gtow-dumps/aof/` (raw dump and
  `gtow-4max-8bb.rail-aof.json`; converter `~/Projects/gtow-dumps/bin/aof_convert.py`).
  Our solver's evaluation of them (4 billion deals, no rewards) finds a
  best-response gain of only 0.00007 bb a hand over all seats: for chips they
  are an equilibrium. Seat EVs: CO +0.193, BTN +0.252, SB −0.113, BB −0.332 bb
  a hand; all in 28.7 / 28.2 / 38.4 / 23.9 % of hands.
  Jam/call share of all hands per spot:

  | spot | CO | BTN (F) | BTN vs CO | SB (FF) | SB vs BTN | SB vs CO | SB vs CO+BTN |
  |---|---|---|---|---|---|---|---|
  | J % | 28.7 | 34.0 | 13.1 | 60.4 | 21.7 | 17.7 | 9.5 |

  | spot | BB vs SB | BB vs BTN | BB vs BTN+SB | BB vs CO | BB vs CO+SB | BB vs CO+BTN | BB vs 3 |
  |---|---|---|---|---|---|---|---|
  | call % | 41.9 | 27.0 | 17.8 | 23.9 | 13.5 | 11.4 | 9.2 |

- **Fixed 4-max tables, not a fast-fold pool**, so they run 3-handed (and
  2-handed) too: 15 of the owner's first 28 hands were 3-handed. We need
  3-max tables as well as 4-max.
- **Stacks and blinds by stake**: 8 bb with a 0.5 bb small blind, except
  $0.05/$0.10 (10 bb buy-in) and $0.10/$0.25 (small blind $0.10 = 0.4 bb).
  Those two stakes need their own solves. Everyone is topped up to the buy-in
  before each hand and winnings above it leave the table; a player without
  the balance to top up plays short (rare).
- **GG's rules for tools** (Security & Ecology Policy 20261029, see
  [research/GG-AOF.md](research/GG-AOF.md) §1): no charts of any kind may be
  consulted during play, third-party software that augments the client is
  banned from 2026-12-01, and mass data analysis is banned. Our tables are for
  study away from the table, never open beside it.
- **PokerCraft's AoF win/loss leaves the fees out**, so any result we read
  from it must have the fee per hand subtracted.
- **Hand histories** use GG's normal layout (`Poker Hand #AF…`,
  `*** HOLE CARDS ***`). Since 2026-12-05 Rail's GG parser files them under
  GGPoker (fixtures 36–38); before that the generic reader read them
  correctly but filed them under Rail standard. They never print the fixed
  fee, so Rail's AoF results are before the fee (0.14 bb a hand dealt at
  $0.25/$0.50).

## First pass: is it profitable? (2026-12-05)

Every player plays GTO Wizard's 4-max ranges (research simulation: 0.298
all-ins, 0.181 all-in showdowns and 1 AoF Jackpot in 28,200 hands per
player-hand), so the chip result is 0 and only GG's money decides. bb/100,
`tests/scripts/aof/rewards.mjs` with `tests/scripts/aof/gg-stakes-2026-12-05.json`:

| Stake | Fees | AoF Jackpot | Fortune | Leaderboard | Fish | Shrimp | Crab | Turtle | Octopus | Dolphin | Whale | Shark |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| $0.05/$0.10 | −20.0 | +2.6 | +5.7 | ? | −10.7 | −10.3 | −10.0 | −9.6 | −9.1 | −8.7 | −8.2 | −7.8 |
| $0.10/$0.25 | −12.0 | +2.1 | +3.3 | ? | −6.0 | −5.7 | −5.5 | −5.2 | −4.9 | −4.6 | −4.3 | −4.0 |
| $0.25/$0.50 | −14.0 | +3.1 | +3.3 | ? | −7.0 | −6.7 | −6.5 | −6.2 | −5.9 | −5.6 | −5.3 | −5.0 |
| $0.50/$1 … $5/$10 | −15.0 | +2.6 | +4.1 | ? | −7.5 | −7.2 | −6.9 | −6.5 | −6.2 | −5.8 | −5.4 | −5.0 |
| $10/$20 | −15.0 | +2.6 | +4.1 | +0.5 | −7.0 | −6.7 | −6.4 | −6.0 | −5.7 | −5.3 | −4.9 | −4.5 |

- **No tier makes equilibrium play profitable at any stake.** GG keeps 4 to 11
  bb/100 net. A winning player has to take more than that from the field's
  mistakes; the bonus-aware tables (A4) add a little on top.
- A tier needs Tide Points in the calendar year (100 per $1 of rake). Hands a
  year to reach each tier: at $10/$20 ($1 rake a hand) Shrimp 100, Crab 500,
  Turtle 2,000, Octopus 7,500, Dolphin 20,000, Whale 50,000, Shark 100,000;
  at $0.25/$0.50 ($0.02 a hand) 50× more, so Shark is out of reach there.
- Over N hands at $10/$20, Fish (mean; 10th–90th percentile including the
  game's own spread of about 35 bb/100):

  | hands | AoF Jackpot | chance of ≥ 1 | Fortune | net, Fish | chance ahead | net, Shark | chance ahead |
  |---|---|---|---|---|---|---|---|
  | 1,000 | +25 bb | 3 % | +41 bb | −72 (−243…+70) | 22 % | −48 | 28 % |
  | 10,000 | +256 bb | 29 % | +406 bb | −711 (−1,365…+63) | 12 % | −464 | 20 % |
  | 50,000 | +1,312 bb | 83 % | +2,047 bb | −3,507 | 1 % | −2,269 | 5 % |
  | 100,000 | +2,604 bb | 97 % | +4,096 bb | −7,045 | 0 % | −4,570 | 1 % |

  (In dollars at $10/$20, multiply by 20: 10,000 hands at Fish ≈ −$14,200.)

These numbers change when A4 (our bonus-aware tables, 4-max and 3-max) and
the solver's exact spread replace the research simulation; they will not turn
positive on their own.

## Programme

| step | what | who | status |
|---|---|---|---|
| A1 | Rules, fees, every reward with numbers and sources | research agents | done 2026-12-05 |
| A2 | Solver `core/rail-aof`: equilibrium, evaluation of fixed tables, best response, bonuses as config, 3-max | solver agent | running |
| A3 | GTOW's tables evaluated: as they are (validation) and with GG's rewards (what they leave behind) | lead | waits on A2 |
| A4 | Our tables, 4-max and 3-max: Fortune per all-in + AoF Jackpot per showdown + leaderboard per point | lead | waits on A2 |
| A5 | Rewards per N hands for every stake and tier | lead | first pass done (above) |
| A6 | Admin page `/admin/aof` + table `aof_tables` (admins only) | web agent | built on `aof/admin` (not pushed); Ocean Rewards tier picker in progress |
| A7 | Population and exploits: AoF hand histories → what the field does per spot → best response against it, and how big the field's mistakes must be to beat the fees | lead | needs AoF parsing and the owner's hands |
| A8 | Live test: a fixed sample at one stake, compared with the model | owner | after A4, A7 |

## Test plan

### 1. The solver is right (A2)

- **Accounting:** every hand's chip results sum to zero; fees are a
  constant per player per hand.
- **Equities:** Monte Carlo against `rail-equity`'s exact enumeration
  (AA vs KK ≈ 81.9 %, AKs vs QQ ≈ 46 %, a few 3- and 4-way pots).
- **Heads-up:** CO and BTN forced to fold; the SB-vs-BB equilibrium at 8 bb
  must match published heads-up Nash push/fold tables and an exact heads-up
  solve.
- **GTO Wizard:** our equilibrium without bonuses must reproduce GTOW's
  frequencies (each spot's share within 1 %, no class off by more than 10 %
  except near-indifferent ones), and `aof eval` of GTOW's table must
  reproduce GTOW's per-hand EVs (within 0.02 bb). Same for 3-max once it is
  captured.
- **AoF Jackpot condition:** hand-picked boards (straight flush with both
  hole cards → paid; with one hole card → not; wheel → paid; no showdown →
  not), and the per-class hit rates against the exact table in the research.
- **Convergence:** exploitability below 0.002 bb per hand; two seeds give the
  same tables.

### 2. GTOW with GG's rewards (A3)

- Each seat's EV per hand when everyone plays GTOW's tables and GG pays its
  rewards.
- Each seat's best-response gain against GTOW's tables with the rewards: what
  GTOW's tables leave on the table at GG.

### 3. Our tables (A4)

- 4-max and 3-max, with the stake's reward values (the AoF Jackpot payout in bb
  differs at $0.10/$0.25 and $0.25/$0.50; the Fortune value per all-in by fee).
- Per spot, the hands that change action against GTOW, and the EV gained per
  hand and per seat against a GTOW field.

### 4. Rewards (A5)

- Per hand and per horizon (1k to 500k hands), per stake and tier: fees,
  AoF Jackpot (hits ~ Poisson), Fortune (prizes drawn from GG's distribution,
  Mega included), leaderboard, rakeback; next to the game's own spread, with
  the chance of being ahead.
- Re-run with our tables' rates, and with the client's live numbers (pool,
  leaderboard ladder) as they change.

### 5. Weak players at the table (owner, 2026-12-05)

The owner's question: what does the game pay when everyone plays optimally,
and with one, two or three weak players at the table?
`tests/scripts/aof/scenarios.mjs` answers it at one stake and tier:

- **Good players** play the equilibrium (now GTO Wizard's tables, chip EV;
  later our reward-aware tables from A4).
- **Weak players** jam `fJam` times and call `fCall` times as many combos as
  the equilibrium at every spot, adding (or dropping) hands in the
  equilibrium's own order of all-in minus fold EV: the cheapest way to be
  that loose or tight, so their losses are a lower bound. Three types:
  loose (1.5 / 1.5), calling station (1 / 2), nit (0.6 / 0.6).
- **Seats are random:** every placement of the k weak players among the
  hero's opponents counts once, and the hero moves through every position.
- **The hero** plays either the equilibrium ("table") or the best response
  to the table as it is ("exploit": knows who is weak and how).
- **Money** comes from `aof eval` / `aof br` under the stake's GG game:
  chips, All-In Fortune per all-in action, AoF Jackpot for a straight flush
  with both hole cards, the leaderboard where its value is known, minus the
  fixed fees, plus the tier's rakeback on the rake fee.
- **4-max and 3-handed:** the same table plays 3-handed when one of the
  hero's opponents sits out (15 of the owner's 28 hands), so k weak of three
  leaves 0 to 2 weak of two with the hypergeometric chances; the mix weights
  the two by the 3-handed share.

Once the owner's hands are in (A7), each weak type's factors come from the
field's measured jam and call shares per spot instead.

### 6. Population (A7)

- Done 2026-12-05: the GG parser files AoF hands under GGPoker (the `AF`
  prefix; fixtures 36–38). Still open: Rail shows AoF results before GG's
  fixed fee, and hands imported earlier sit under Rail standard
  (`standard:AF…`), so a re-import stores them twice until a site fix like
  desktop migration 21 moves them.
- From the owner's hands: per spot, how often the field jams and calls, and
  the hands it shows down; compare with GTOW.
- Best response against the measured field; the EV gain is the only thing
  that can beat the fees. Before there is enough data: the gain against a few
  plausible fields (too loose calls, too tight calls, jam-happy).

### 7. Live test (A8)

- Play our tables at one stake for a fixed sample (size from the solver's
  spread: about 35 bb/100, so 10,000 hands give a 95 % interval of about
  ±7 bb/100), and import the hands.
- Compare the all-in-EV-adjusted result, the fees paid, and every reward
  received (PokerCraft, Ocean Rewards, leaderboard) with the model; a gap
  larger than the interval means the model misses something.

## Open questions for the owner

- Which stake you will play: the leaderboard screenshot is $10/$20, the
  jackpot list highlights $0.25/$0.50.
- Your Ocean Rewards tier and Tide Points for 2026.
- The $10/$20 leaderboard's final standings near 08:59 (ranks 1–50 and their
  points) on a couple of days: that fixes the leaderboard's value per point.
- More AoF hand histories from PokerCraft, for A7.
- Whether `aof_tables` and `/admin/aof` may go to production (a migration on
  the production database, then the usual prestaging → staging → main path).
