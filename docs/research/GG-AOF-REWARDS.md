# GGPoker All-in or Fold (AoF) Hold'em: what GG pays back

Every jackpot, bonus, leaderboard and rakeback programme that applies to GG's
AoF Hold'em cash tables (4-max, 8 bb, no ante), with numbers, sources and a
model a simulation can implement. Companion to [GG-AOF.md](GG-AOF.md) (rules,
rake) and [../AOF-PLAN.md](../AOF-PLAN.md) (programme, steps A1 to A8).

**Status:** research only, read on 2026-12-05 from public pages without
signing in anywhere. GG's own pages were read directly; GG's help centre is a
script-only site, so its All-In Fortune FAQ was read through search-engine
extracts (marked as such). Confidence: **high** = GG's own current page,
**medium** = GG text read second-hand, or several independent secondary
sources that agree, **low** = one secondary source, an anecdote, or my
inference. Quotes are kept out; everything is paraphrased.

Names: GG calls the owner's "All-in Jackpot" the **All-In or Fold Jackpot**
(AoF Jackpot) and the owner's "Fortune Jackpot" **All-In Fortune** (its top
prize is the **Mega Fortune**).

## Summary

EV per hand for a player who plays GTO Wizard's 4-max 8 bb chip-EV ranges
(section 7), AoF jackpot pool $700k, Fortune returning all its fees, Fish
tier, PVI 1, leaderboard left out. bb = big blinds of the stake.

| Reward | Trigger (who gets paid) | Depends on our play? | EV per hand, $0.05/$0.10 | EV per hand, $0.50/$1 to $10/$20 | Confidence |
|---|---|---|---|---|---|
| Fees (rake + jackpot fee + Fortune fee) | charged to **every player for every hand dealt**, folds included | no (a constant) | **−0.200** | **−0.150** | medium-high |
| AoF Jackpot | our hand reaches showdown and we make a straight flush with **both** hole cards; we get q% of the pool (about 700 bb at a $700k pool) | **yes**: suited connected hands at showdown | +0.025 (1 hit per ~28,000 hands) | +0.025 | high (rule), medium (pool) |
| All-In Fortune | **every all-in action** (jam or call) has a 2% chance of a prize, win or lose | **yes**: number of all-ins, any hand | +0.056 to +0.070 | +0.040 to +0.050 | medium |
| AoF Daily Leaderboard | 1 point per hand in which we are all in **and** the hand reaches showdown (1.5 in Happy Hour); $20,000 a day in P$ | **yes**: all-in showdowns | unknown (0.18 points per hand; prize ladder not public) | unknown | high (rules), low (value) |
| Ocean Rewards (rakeback) | GEMs per $ of rake; only the rake part of the fee likely counts | no | +0.009 (Fish) | +0.0075 (Fish) | medium |
| GGCare & GGCheers | big hands / bad beats (undisclosed) → daily $100k Flipout ticket | yes, unknown how | ~0, not modelled | ~0 | low |
| Bad Beat Jackpot, Cash Drop | not on AoF tables | n/a | 0 | 0 | high |

Net, before leaderboard prizes: about **−9.6 to −11 bb/100** at $0.05/$0.10
and **−6.8 to −7.8 bb/100** at $0.50/$1 and up, against equal opponents. GG
gives back roughly half of what it takes; apart from the small rakeback, only
to players who go all in.

**Strategy effects** (the owner's question): the per-hand fees do not change
any decision, because every player pays them on every hand whatever he does.
Three rewards do: the Fortune adds about 0.11 to 0.24 bb to **every** all-in
action, the AoF Jackpot adds up to about **1.4 bb per showdown** to JTs, T9s,
98s, 87s, 76s, 65s and 54s (less to other suited hands), and the leaderboard
adds a little to every all-in that reaches showdown. Section 8 has the
formulas.

**Contradiction with AOF-PLAN.md (resolved 2026-12-05).** The first plan
assumed GG rakes each called all-in pot (percentage plus cap). Every AoF
source said otherwise, and the owner's own hand histories confirm it (section
0): no pot is raked, and the fee comes off each player per hand. GTO Wizard's
no-rake tables are therefore the right fee-free baseline, and only the
bonuses move the strategy away from them. [AOF-DATA.md](../AOF-DATA.md) now
has `game.fees` (fixed per player per hand) for this.

## 0. The owner's client and hand histories (2026-12-05)

Read by the lead from the owner's screenshot (about 15:30 Croatian time) and
from 28 of the owner's own AoF Hold'em hands (PokerCraft export, 13 Nov and
5 Dec 2026, $0.25/$0.50, $0.50/$1, $1/$2). **High**: first-hand data.

**Fees, from the hand histories.**
- No pot carries a rake or fee line: every summary is a bare `Total pot`, and
  the winner collects all of it (16.5 bb = 8 + 8 + 0.5; 24 bb in a 3-way pot;
  48 bb when three 8 bb stacks go in).
- The fee comes off the player, per hand: one player at $1/$2 could not top
  up after losing his stack. He started a hand with 4.295 bb, folded his
  small blind and started the next with 3.645 bb: 0.5 bb blind + **0.15 bb
  fee**. After winning a 7.79 bb pot he started the next hand with 7.64 bb:
  again **0.15 bb**. That is exactly R + J + F = 0.05 + 0.05 + 0.05 bb at
  $1/$2 (section 1). Players who can top up start every hand at 8 bb.
- Winnings above 8 bb leave the table: after the 7.64 bb jam won 16.28 bb the
  player started the next hand at 8 bb.
- **3-handed play is common:** 15 of the 28 hands were dealt to 3 players (a
  4-max table with an empty seat). The 3-max tree (BTN, SB, BB) matters as
  much as the 4-max one. It depends on the table: in the 85 hands of the
  same day's later export (analysed outside the repo) the $1/$2
  table played 15 of 26 hands 3-handed, the two $0.25/$0.50 tables 7 of 59
  (12%).
- **Unequal stacks happen** when a player cannot top up (4.295, 3.645, 7.64
  bb above); then a bigger stack can over-jam a short all-in, and the
  uncalled part is returned ($0.72, 0.36 bb, in hand AF1398688174). Rare; GTO Wizard
  covers it with 1,695 stack situations.
- Hand pace at $1/$2: a hand every 5 to 20 seconds per table.
- The hand histories use GG's normal layout (`Poker Hand #AF…`,
  `*** HOLE CARDS ***`, `*** FLOP ***`, …), not the `*** PREFLOP ***`
  layout Rail's GG parser refuses. Table names: `AFHBronze10`,
  `AFHPurple14`, `AFHSilver5`.

**AoF Jackpot, from the client** ("AoF Jackpot Information", about 15:30):
- Pool **$735,9xx** (the last digits were animating).
- Payouts per blind (Hold'em): $50/$100 $73,609.52 (10% of the pool);
  $10/$20 $14,721.90 (2%); $5/$10 $7,360.95 (1%); $2/$4 $2,944.38 (0.4%);
  $1/$2 $1,472.19 (0.2%); $0.50/$1 $736.10 (0.1%); $0.25/$0.50 $441.66
  (0.06%); $0.10/$0.25 $147.22 (0.02%); $0.05/$0.10 $73.61 (0.01%). In big
  blinds: **736 bb** at every stake except $0.25/$0.50 (**883 bb**) and
  $0.10/$0.25 (**589 bb**). Omaha: $100/$200 $73,609.52, $5/$10 $4,784.62,
  $2/$4 $1,913.85, $1/$2 $956.92, $0.50/$1 $441.66, $0.20/$0.40 $147.22.
- The client's own note: "You must use both hole cards for Hold'em".
- Recent winners, 5 Dec: $1,938.24 at $2/$4 Omaha 15:30; **$447.15**
  ($0.25/$0.50, 6-4) 15:26; **$446.53** ($0.25/$0.50, 7-6) 15:19;
  **$745.01** ($0.50/$1, A-5) 15:13; **$446.18** ($0.25/$0.50, 5-4) 15:09.
  Three Hold'em hits at $0.25/$0.50 within 17 minutes, all with small
  connected or one-gap cards (straight flushes using both hole cards, the
  A-5 a wheel), and each paid one player the stake's full share: only the
  maker is paid. Weekly top: $81,282.63 at $100/$200 Omaha, 2 Dec.

**AoF Daily Leaderboard, $10/$20, 5 Dec, at about 15:30** (6.5 hours into
the day that runs 09:00 to 08:59 Croatian time; prizes in P$):

| Rank | Points | Prize |
|---|---|---|
| 1 | 388 | P$1,100 |
| 2 | 385 | P$750 |
| 3 | 339 | P$500 |
| 4 | 327 | P$350 |
| 5 | 247 | P$230 |
| 6 | 224 | P$170 |
| 7 | 205 | P$130 |
| 8 | 197 | P$130 |
| 9 | 185 | P$130 |
| 10 | 169 | P$110 |

Ranks 1 to 10 take P$3,600 of the $6,500 day (section 5), leaving P$2,900
for ranks 11 to 50 (P$72.50 on average). The points are partial: the final
standings come at 08:59.

## 1. The fees everything is measured against

GG's AoF page lists, per stake, a rake, a jackpot fee, an All-In Fortune fee
and the AoF Jackpot payout. Hold'em rows, read 2026-12-05 from
<https://ggpoker.com/poker-games/all-in-or-fold/> (**high**):

| Stake | Buy-in (bb) | Rake R | Jackpot fee J | Fortune fee F | Fees per hand | AoF Jackpot payout q (share of pool) | Mega Fortune |
|---|---|---|---|---|---|---|---|
| $0.05/$0.10 | $1 (10 bb, see below) | 0.06 bb | 0.07 bb | $0.007 = 0.07 bb | **0.20 bb** | 0.01% | $140 = 1,400 bb |
| $0.10/$0.25 | $2 (8 bb) | 0.04 | 0.04 | $0.01 = 0.04 | 0.12 | 0.02% | $200 = 800 bb |
| $0.25/$0.50 | $4 | 0.04 | 0.06 | $0.02 = 0.04 | 0.14 | 0.06% | $400 = 800 bb |
| $0.50/$1 | $8 | 0.05 | 0.05 | $0.05 = 0.05 | 0.15 | 0.10% | $1,000 = 1,000 bb |
| $1/$2 | $16 | 0.05 | 0.05 | $0.10 | 0.15 | 0.20% | $2,000 |
| $2/$4 | $32 | 0.05 | 0.05 | $0.20 | 0.15 | 0.40% | $4,000 |
| $5/$10 | $80 | 0.05 | 0.05 | $0.50 | 0.15 | 1.00% | $10,000 |
| $10/$20 | $160 | 0.05 | 0.05 | $1 | 0.15 | 2.00% | $20,000 |
| $50/$100 (featured) | $1,000 (10 bb) | 0.05 | 0.05 | none | 0.10 | 10.00% | none |

The Mega Fortune column is not on GG's page; it comes from a GG-network
partner's copy of GG's payout table (section 3, **medium**). Omaha rows
(not needed here) run from $0.10/$0.20 to $100/$200 with R and J of 0.025 to
0.035 bb.

**How the fees are charged: per player, per hand dealt** (**medium-high**).

- GG's All-In Fortune FAQ says the Fortune pot is funded by a fee taken from
  each player for every hand dealt at eligible tables (0.05 bb in the FAQ's
  wording; the table above gives the per-stake amounts). Search-engine
  extracts of
  <https://help.ggpoker.com/article/All-in-Fortune-Frequently-Asked-Questions-1717473258694>
  (article id dates it to June 2024).
- 2+2 posters (2019 to 2022) describe AoF as 0.05 bb rake plus 0.05 bb
  jackpot fee per player per hand (plus a Bingo fee then), about 0.1 bb per
  player per hand in all; a 2024 repost of a Reddit guide gives $0.05 rake
  plus $0.05 jackpot per hand at $0.50/$1, "$10 per 100 hands" (via
  search extracts of
  <https://forumserver.twoplustwo.com/32/beginners-general-questions/gg-poker-aof-ring-fees-confusing-1812454/>,
  <https://forumserver.twoplustwo.com/32/beginners-general-questions/anybody-know-gg-aof-bingo-fee-rakeback-65311-a-1757961/>,
  and <https://igamelink.com/news/a-free-guide-to-win-at-ggs-all-in-or-fold>, 2024-03-22).
- YourPokerDream (updated 2026-11-25) adds all three: $0.020 per hand at
  $0.05/$0.10 = 20 bb per 100 charged hands, 15 bb/100 from $0.50/$1 to
  $10/$20
  (<https://www.yourpokerdream.com/overview-dealspartner/gg-poker-network/how-profitable-is-all-in-or-fold-aof/>).
- Pokerfuse's GGPoker Ontario page (2023-02-22, re-verified Dec 2026): about
  0.1 bb in total fees per hand, half rake, half jackpot
  (<https://pokerfuse.com/news/poker-room-news/218846-play-four-hand-all-or-fold-poker-exclusively/>).
- The pool size fits it too: with per-player fees the AoF Jackpot pool would
  settle near $1.4M if everyone played GTOW ranges, about $0.35M with
  per-table fees; the observed $0.62M to $0.74M fits per-player fees and a
  looser field (more showdowns with suited hands) better (my inference, **low**).
- Contradicting: a PokerStrategy forum moderator (2018) said folders pay no
  rake; GG's generic house rules say rake is charged on each pot at cash
  tables (<https://ggpoker.com/house-rules/>). Neither is AoF-specific or
  current.

Other fee facts:

- GG's page says 50% of the AoF fee goes to the jackpot (**high**); older
  2+2 posts quote 44% and 42% (history).
- The Play Money AoF table lists rake 0.06 bb with no cap, consistent with a
  fixed per-hand fee (**high**).
- **Buy-in:** GG's table lists a $1 buy-in at $0.05/$0.10 (10 bb) and
  $1,000 at $50/$100 (10 bb); every other Hold'em stake is 8 bb, and GG's
  own text, PokerListings (2025) and Pokerfuse all say 8 bb. Check NL10 in
  the client (**low**, possibly a page error).
- No ante is mentioned anywhere; stacks above 8 bb may be kept (players can
  sit with a bigger stack).

## 2. AoF Jackpot (the owner's "All-in Jackpot")

Sources: <https://ggpoker.com/jackpots/all-in-or-fold-jackpot/> and the AoF
page above (read 2026-12-05, **high** unless marked).

- **Trigger.** A straight flush or better (royal included) made with **both
  hole cards and three board cards**; the hand must reach showdown. In AoF
  that means at least two players all in and the board run out; an uncalled
  jam never qualifies. (Omaha: a royal flush with two hole cards; a royal
  completed on the flop qualifies without showdown.)
- **Who is paid.** The player who makes the hand. No share for the loser or
  the rest of the table is mentioned on any GG page or in any secondary
  source (**medium**: absence of evidence). Whether the maker must also win
  the pot is not stated; it almost always does. Two qualifying players in one
  hand: not covered.
- **How much.** A fixed share q of the whole progressive pool, by stake
  (table in section 1): 0.01% at $0.05/$0.10 up to 2% at $10/$20 (10% at the
  featured $50/$100). Paid instantly at the end of the hand. In big blinds
  the payout is X = q · Pool / BB, which is almost the same at every stake:
  1.0e-3 bb per dollar of pool (0.8e-3 at $0.10/$0.25, 1.2e-3 at
  $0.25/$0.50). At a $700k pool: 700 bb (560 at $0.10/$0.25, 840 at
  $0.25/$0.50).
- **Funding.** The per-hand jackpot fee J (table), charged to every player
  dealt in. One pool for all AoF stakes (and, it seems, Omaha).
- **Seed and reset.** Not published. A hit pays a percentage, so the pool
  never resets; it falls by q (0.01% to 2%, 10% at featured tables).
- **Current size.** $621,098 to $742,407 in the client lobby, 4 to 8 Oct
  2026 (VIP-Grinders' test,
  <https://www.vip-grinders.com/rakeback-deals/ggpoker-review/>, updated
  2026-12-03, **medium**); "almost always around $750" at $0.50/$1, i.e.
  ~$750k (the 2024 Reddit repost, **low**). Read the live value in the client.
- **Hit statistics.** None published. Computed (section 7): one hit per
  ~7,000 table-hands with GTOW ranges, i.e. per player one per ~28,000 hands.
  A 2019 2+2 poster: +$768 over 9,000 hands, of which $763 was one jackpot
  (via search extracts of
  <https://forumserver.twoplustwo.com/69/online-no-limit-holdem-cash/aof-all-fold-gg-network-beatable-1760618/>, **low**).
- **History.** Same trigger and the same payout shares in Feb 2023 (Ontario,
  Pokerfuse) and Jul 2024 (WorldPokerDeals guide,
  <https://worldpokerdeals.com/blog/all-in-or-fold-on-ggpoker-all-you-need-to-know-about-the-game>);
  the jackpot share of the fee was 44% and 42% in 2019-2022 posts, 50% now.

**Probability of the hand**, exact, for a 5-card board from the 50 unseen
cards (ignores the other players' cards):

| Straight-flush windows containing both hole cards | P(hit at showdown) | Classes |
|---|---|---|
| 4 | 0.1976% (1 in 506) | JTs T9s 98s 87s 76s 65s 54s |
| 3 | 0.1487% (1 in 672) | QJs QTs J9s T8s 97s 86s 75s 64s 53s 43s |
| 2 | 0.0999% (1 in 1,001) | KQs KJs KTs Q9s J8s T7s 96s 85s 74s 63s 52s 42s 32s |
| 1 | 0.0510% (1 in 1,960) | AKs AQs AJs ATs A5s A4s A3s A2s K9s Q8s J7s T6s 95s 84s 73s 62s |
| 0 | 0 | every pair, every offsuit hand, and suited hands four or more ranks apart (A9s-A6s, K8s-K2s, Q7s-Q2s, J6s-J2s, T5s-T2s, 94s-92s, 83s, 82s, 72s) |

A random hand: 0.0150%. At a 700 bb payout the jackpot is worth **+1.38,
+1.04, +0.70, +0.36 bb per showdown** for 4-, 3-, 2- and 1-window hands. The
2024 Reddit repost estimated "+1.5 bb" for the same seven suited connectors
and showed 54s turning from a fold (−0.88) into a call; GTOW's own EV gaps
agree (section 7).

## 3. All-In Fortune (the owner's "Fortune Jackpot")

Sources: <https://ggpoker.com/jackpots/all-in-fortune/> (**high**); GG's
FAQ via search extracts (**medium**); 7XL Poker's page and its two payout
images, uploaded May 2024, a GG-network partner
(<https://7xl-poker.app/all-in-fortune/>, **medium**); PokerNews launch,
2022-12-22; Gipsyteam; Natural8; PokerListings 2025-07-02.

- **Trigger.** Every all-in move at an eligible table shakes a pot of gold;
  each one has a chance to break it. GG's FAQ and 7XL: **2% per all-in
  move**. GG's page also says each all-in raises the chance of a hit
  cumulatively; my reading is that 2% is the average (**medium**).
- **Eligibility.** All AoF tables except featured ones. Any all-in action
  counts: an open jam, an over-jam, and a call (in AoF a call is the All-in
  button). Winning the hand is not required, so an uncalled jam counts too.
  A walk (no action) does not. No other condition (no minimum pot, no
  showdown, no raked-pot rule) is stated (**medium**).
- **Prize.** A share of that stake's own Fortune pot (each blind level has
  its own pot; the shares are the same at every level). Per hit
  (7XL's table, consistent with GG's FAQ range of 0.3% to 3%):

  | Prize | Share of hits |
  |---|---|
  | 0.3% of the stake's pot | 79.968% |
  | 0.6% | 14.994% |
  | 1.5% | 3.9984% |
  | 3% | 0.9996% |
  | **Mega Fortune**, a fixed amount | 0.04% (400 per million hits) |

  Mean normal prize: 0.4198% of the pot. Mega Fortune (Hold'em): $140 at
  $0.05/$0.10 (1,400 bb), $200 and $400 at $0.10/$0.25 and $0.25/$0.50
  (800 bb), 1,000 bb from $0.50/$1 to $10/$20 ($20,000 there, matching GG's
  "up to $20,000"). Omaha: 600 bb at most stakes. Per all-in the Mega
  chance is 2% · 0.04% = 1 in 125,000. The prize is paid instantly (7XL:
  added to the stack).
- **Funding.** The Fortune fee F (section 1), per player per hand dealt. GG
  does not say whether all of it goes to the pots (**low**: I assume so).
- **Current sizes.** Not published per stake. If the pots pay out what they
  take in (they converge within roughly 10,000 hands at a stake, because
  each hit removes a share), a stake's pot settles at
  (n·F/A − 8e-6·Mega)/8.4e-5 bb, where A is all-in actions per hand: with A
  between 1.19 (GTOW) and 1.5, about 2,100 to 2,700 bb at $0.05/$0.10 (a
  typical 0.3% prize of 6 to 8 bb, a 3% prize of 63 to 80 bb) and 1,500 to
  1,900 bb from $0.50/$1 up. Summed over all stakes (Hold'em about $56k to
  $72k, Omaha about $16k to $20k) that is $72k to $92k;
  Natural8's page shows a "Jackpot Amount" of 78,086 (unit and scope not
  stated) (my inference, **low**).
- **Hit statistics.** None published; the client lists recent winners
  (Fortune icon) and PokerCraft shows one's own wins. With GTOW ranges a
  player makes 0.30 all-in actions per hand, so about 6 Fortune prizes per
  1,000 hands and one Mega per ~420,000 hands.
- **Contradictions.** Mega maximum: $6,000 (Omaha, at launch, PokerNews
  2022), $16,000 (Natural8 FAQ), $20,000 (GG now). Funding: GG's promo pages
  say the buy-ins include a fixed jackpot fee; the FAQ and the fee table say
  per hand. Fee size: FAQ 0.05 bb, table 0.04 to 0.07 bb by stake.
- **History.** Announced 2022-12-22 (PokerNews) on AoF Omaha only (Mega up
  to $6,000 = 600 bb); replaced AoF Bingo in January 2023 (GG FAQ via extracts);
  Gipsyteam lists the Omaha-only promo from 2023-01-09 to 2024-01-29, and by
  May 2024 the payout table covers Hold'em, so all AoF tables have had it
  since about early 2024 (**medium** on the date).

## 4. Other jackpots and bonuses on AoF tables

| Programme | On AoF? | Notes | Confidence |
|---|---|---|---|
| Bad Beat Jackpot "Rebirth" | **no** | Hold'em, PLO 4/5/6, Short Deck, Rush & Cash only; funded by 1 bb from pots of 30 bb or more (<https://ggpoker.com/jackpots/bad-beat-jackpot-rebirth/>) | high |
| Cash Drop | **no** evidence | Hold'em and Omaha drop rates only; funded by 0.5 bb from pots of 30 bb or more (<https://ggpoker.com/poker-games/cash-drop-tracker/>). AoF has no pot-based fee. | medium |
| AoF Bingo | retired Jan 2023 | Grid on the table; a cell was crossed when its card appeared and you jammed and won at showdown. Fee 0.1 bb per hand, halved to 0.05 bb on 2020-01-31 with prizes of 8 bb (85.5%), 20 (8%), 40 (4%), 80 (2%), 100 bb (0.5%) (<https://poker-akademia.com/hirek/poker_termek/ggpoker_februar_februari_kozponti_promociok_a_teremben_megvaltozik_az_aof_bingo_is/>). Replaced by All-In Fortune. | medium |
| GGCare & GGCheers | **yes** | AoF named among eligible games (PokerStrategy, updated 2026-02-20). Big hands and big pots (Cheers), bad beats, coolers, suckouts (Care) earn a ticket to the daily $100,000 #ThanksGG Flipout; criteria undisclosed, stack depends on how lucky or unlucky. Dec 26-31 2026: $1M #Thanks2026 Flipout with 10x boosted qualification (<https://ggpoker.com/monthly-rewards/end-of-year-giveaway/>). | medium (eligibility), low (value) |
| Seasonal AoF cash drops | occasionally | e.g. Bounty Hunters Series, 4-27 Oct 2026: Flipout chips for winning AoF Hold'em pots of 16 bb or more (WorldPokerDeals 2026-10-04). Not running now. | medium |
| Royal / big-hand bonuses, hand of the day, Splash | none found | | medium |

## 5. AoF Daily Leaderboard

Source: <https://ggpoker.com/poker-promotions/aof-daily-leaderboard/>, the
current run 2026-12-01 to 2026-12-31 (**high**).

- **Period.** Daily, 00:00:00 to 23:59:59 UTC−8 (09:00 to 08:59:59 next
  day, Croatian winter time). Prizes within 24 hours, paid in **P$** (Poker
  Dollars, formerly Cash Dollars C$: usable for buy-ins, not withdrawable;
  winnings from them are cash; WorldPokerDeals 2026-10-04 and
  <https://worldpokerdeals.com/blog/c-dollar-at-ggpoker-what-are-they>).
- **Points.** One point for each hand in which you are all in **and** the
  hand reaches showdown (your jam called, or your call). An uncalled jam
  earns nothing. The table must have at least 3 active (not sitting out)
  players. Featured tables excluded. **Happy Hour** 22:00:00 to 23:59:59
  UTC−8 (07:00-08:59 Croatian winter time): 1.5 points. Ties go to whoever
  got there first. (The terms also carry a stock line that rank depends on
  raked hands and stake; the point rule above is the specific one.)
- **Prizes, Hold'em, per day** (each stake is its own leaderboard):

  | Stake | Daily prize | Paid places |
  |---|---|---|
  | $10/$20 | $6,500 | 50 |
  | $5/$10 | $4,000 | 80 |
  | $2/$4 | $2,500 | 100 |
  | $1/$2 | $1,500 | 120 |
  | $0.50/$1 | $1,000 | 140 |
  | $0.25/$0.50 | $600 | 160 |
  | $0.10/$0.25 | $450 | 180 |
  | $0.05/$0.10 | $300 | 250 |

  Hold'em $16,850 plus Omaha $3,150 = $20,000 a day. The prize per rank is
  not on the page (only in the client and the embedded leaderboard widget).
- **Points needed to cash.** Nothing public. The widget behind the GG page
  (<https://pml.good-game-service.com/pm-leaderboard/group?groupId=1480&lang=en&timezone=UTC-8>,
  also groups 1481, 1505, 1506; likely Hold'em/Omaha, this and last month)
  shows live standings in a browser; its data feed is encrypted, so it was
  not read here. Anecdote (Reddit guide reposted 2024, era 2021-22): 6 to 8
  hours a day on 6 tables at $0.50/$1 earned about $70 a day, $30 to $60 for
  a top-ten finish (**low**). GTOW ranges earn 0.18 points per hand.
- **History.** $20k a day in Sep 2024 (same point rule) and in Oct 2026
  ($600k a month); $600k in Dec 2025, $650k in May 2026. In Dec 2022
  (PokerNews) every all-in earned a point, no showdown needed. In Jun 2020 a
  Daily AoF Flipout ran instead (100 hands at a stake = entry).

## 6. Rakeback: Ocean Rewards (Fish Buffet's successor)

Sources: <https://ggpoker.com/monthly-rewards/ocean-rewards/> (**high** for
what it states); PokerNews 2026-01-30; Pokerfuse (updated 2026-10-23);
WorldPokerDeals 2026-09-29 (<https://worldpokerdeals.com/blog/ggpoker-fish-buffet>);
VIP-Grinders (test 4-8 Oct 2026); PokerStrategy 2026-02-20.

- **Since 2026-01-30**, replacing Fish Buffet (max 60%). Tiers by Tide
  Points (TP) collected in the calendar year; a tier is kept to the end of
  the following year; TP reset on 1 January.
- **TP:** 100 per $1 of rake (GG page). GEMs are earned separately, by a
  tier multiplier, and exchanged in the Gem Store; GG says GEMs are not a
  direct function of TP (**high**).
- **Tiers** (TP thresholds and rough cashback from PokerNews, Pokerfuse;
  GEMs per $1 rake from WorldPokerDeals and VIP-Grinders, who measured
  exactly 1.5 GEMs per TP at Fish, i.e. 15.0% back at the 5,000-GEM package;
  **medium**):

  | Tier | TP a year | Rake needed | GEMs per $1 rake | Quoted cashback |
  |---|---|---|---|---|
  | Fish | 0 | $0 | 150 | ~16% |
  | Shrimp | 10,000 | $100 | 200 | ~25% |
  | Crab | 50,000 | $500 | 250 | ~30% |
  | Turtle | 200,000 | $2,000 | 300 | ~40% |
  | Octopus | 750,000 | $7,500 | 350 | ~50% |
  | Dolphin | 2,000,000 | $20,000 | 400 | ~60% |
  | Whale | 5,000,000 | $50,000 | 450 | ~70% |
  | Shark | 10,000,000 | $100,000 | 500 | ~80% |

  Contradictions: PokerStrategy's worked example implies 200/250/250 at
  Fish/Shrimp/Crab; VIP-Grinders' May 2026 page quotes 24% to 80%;
  PokerNews says GEMs come at about 100 per $1.
- **Gem Store:** 1,000 GEMs per $1 at the smallest package ($5 for 5,000),
  900 at $100, 800 at $1,000, 660 at $50,000, 620 at $100,000 (GG page and
  WorldPokerDeals). Effective rakeback = GEMs per $1 / GEMs per $ in the
  store: Fish 15-16.7%, Shrimp 20-22%, Crab 25-28%, Turtle 30-34% for
  package sizes a micro player can reach.
- **What counts as rake in AoF:** most likely **only the rake column R**,
  not the jackpot or Fortune fee. 2+2 posters (Fish Buffet era) got back
  about 15% of the rake and nothing on the jackpot and Bingo fees (**low**,
  old). GG's house rules say the amount depends on game type and player
  activity.
- **Contributed vs dealt:** moot for AoF if the fee is per player per hand:
  each player pays his own R on every hand dealt, whatever he does, so the
  rakeback does not depend on the strategy.
- **PVI:** GG says rewards depend on individual activity; Fish Buffet's PVI
  (0 to 2) is widely assumed to continue. Regulars on 2+2 report 0.2 to 0.3
  (anecdotal); VIP-Grinders' small Fish test saw no cut (**low**).
- **December 2026:** GEM accrual is halved from 14 to 25 December (TP
  unchanged) (<https://ggpoker.com/monthly-rewards/end-of-year-giveaway/>,
  **high**). A Black Friday Gem Store sale ran 16-30 Nov.
- **Typical at micro stakes:** at $0.05/$0.10 the rake is $0.006 per hand,
  so Shrimp takes 16,700 hands, Crab 83,000, Turtle 333,000 (PVI 1); at
  $0.50/$1 ($0.05 per hand) 2,000, 10,000 and 40,000 hands. A
  $0.05/$0.10 player will sit at Fish or Shrimp: **0.9 to 1.2 bb/100** back
  on 20 bb/100 of fees.

## 6a. Other programmes, briefly

- **Welcome bonus** (new depositors only): either $52 of tickets plus an
  AoF challenge paying P$6 a day for 200 AoF hands on each of 6 days (+P$12
  for all six), or a 100% match up to $600 released $1 per $5 of net rake
  (+20% of rake for 90 days) (<https://ggpoker.com/welcome-bonus/welcome-bonus/>).
- **Honeymoon** (first 30 days of an account): daily missions, some on AoF
  Hold'em, $400 in rewards in all.
- **Daily Freebie, $100K Weekly Freeroll, 12 Days of Christmas gift boxes
  (14-25 Dec 2026, log in daily):** not tied to AoF play.
- **November King** (1-14 Nov 2026, weekly from daily leaderboard points):
  over; similar overlays appear in most monthly giveaways.

The owner has an existing account, so only the giveaways apply.

## 7. Baseline numbers (computed)

GTO Wizard's 4-max 8 bb chip-EV ranges (`gtow-4max-8bb.rail-aof.json`,
captured 2026-12-05) played by all four seats, 3 million simulated hands
(scripts were throwaway, numbers to about 1%):

| Seat | All-in actions per hand | All in and showdown (= leaderboard points per hand) | AoF Jackpot hits per hand |
|---|---|---|---|
| CO | 0.287 | 0.126 | 3.17e-5 |
| BTN | 0.282 | 0.140 | 3.19e-5 |
| SB | 0.385 | 0.219 | 4.02e-5 |
| BB | 0.240 | 0.240 | 3.84e-5 |
| **Average** | **0.298** | **0.181** | **3.55e-5** (1 in 28,100) |

Whole table: A = 1.19 all-in actions per hand; showdown in 35.2% of hands
(2-way 33.2%, 3-way 2.0%, 4-way 0.02%); walks 18.0%; AoF Jackpot once per
7,030 hands.

EV per hand in bb, same assumptions as the summary (pool $700k, Fortune
full return with A_pop 1.19 to 1.5, Fish 15%, PVI 1, no leaderboard):

| Stake | Fees | Rakeback | AoF Jackpot | Fortune | Back in all | Net |
|---|---|---|---|---|---|---|
| $0.05/$0.10 | −0.200 | +0.009 | +0.025 | +0.056 to +0.070 | +0.090 to +0.104 | −0.110 to −0.096 |
| $0.10/$0.25 | −0.120 | +0.006 | +0.020 | +0.032 to +0.040 | +0.058 to +0.066 | −0.062 to −0.054 |
| $0.25/$0.50 | −0.140 | +0.006 | +0.030 | +0.032 to +0.040 | +0.068 to +0.076 | −0.072 to −0.064 |
| $0.50/$1 to $10/$20 | −0.150 | +0.0075 | +0.025 | +0.040 to +0.050 | +0.073 to +0.083 | −0.078 to −0.068 |

Per horizon (GTOW play): AoF Jackpot hits expected 0.04 / 0.36 / 1.8 /
3.6 / 17.8 in 1k / 10k / 50k / 100k / 500k hands, chance of at least one
3.5% / 30% / 83% / 97% / ~100%; Fortune prizes about 6 per 1,000 hands; a
Mega Fortune 0.2% / 2.4% / 11% / 21% / 70%.

Where the bonuses move GTOW's decisions (EV of jam/call minus fold from the
GTOW file, before bonuses): at **BB vs SB jam** GTOW folds 98s (−0.11),
87s (−0.47), 76s (−0.67), 65s (−0.85), 54s (−0.94), 86s (−0.67), 75s
(−0.93), 64s (−1.07); a call adds 1.04 to 1.38 bb of jackpot plus about
0.2 bb of Fortune, so all of these become calls. **CO first in**: 76s
(−0.04), 65s (−0.11), 54s (−0.19), 86s (−0.09), 75s (−0.17), 64s (−0.25)
are folds; a jam gets the Fortune bonus always and the jackpot bonus only
when called (CO jams are called 44% of the time under GTOW), so these turn
into jams. Hands with no straight-flush window (offsuit, pairs) move only by
the Fortune amount: e.g. K7s (−0.01 at CO), A2o (−0.04 at CO), Q9o (−0.06
at BTN).

## 8. Model spec

Notation: stake s with big blind BB_s ($); n = players dealt (4, sometimes
3); our hand: a = 1 if we take an all-in action (jam or call), SD = 1 if at
least two players are all in (board run out). Amounts in bb of the stake.
Population values carry the subscript pop.

### 8.0 Fees (constant)

- **EV per hand** = −(R_s + J_s + F_s), from the table in section 1:
  0.06 + 0.07 + 0.07 at $0.05/$0.10, 0.04 + 0.04 + 0.04 at $0.10/$0.25,
  0.04 + 0.06 + 0.04 at $0.25/$0.50, 0.05 + 0.05 + 0.05 from $0.50/$1.
- **Strategy:** independent; paid on every hand dealt, folds included. Leave
  it out of the equilibrium; subtract it in the result. If the client check
  (section 9) shows the fee is taken from pots instead, switch to that.

### 8.1 AoF Jackpot

- **EV per hand** = X_s · E_σ[ a · SD · p_SF(hand) ], with
  X_s = q_s · Pool / BB_s.
- **Parameters:** q_s from section 1 (0.0001 at $0.05/$0.10, 0.0002,
  0.0006, 0.0010, 0.0020, 0.0040, 0.0100, 0.0200); Pool default $700,000,
  range $550k to $800k (read from the client); X_s default 700 bb (560 at
  $0.10/$0.25, 840 at $0.25/$0.50). p_SF from the class table in section 2,
  or exact on the dealt cards.
- **Strategy:** dependent: only hands that reach showdown, only suited hands
  whose ranks are at most four apart (A counts low too).
- **Exact condition on a dealt board:** the hand reaches showdown, our two
  hole cards share a suit s, and three of the five board cards are of suit
  s such that those five cards have five consecutive ranks (A-2-3-4-5 and
  T-J-Q-K-A both count). Paid to us whether or not we win the pot; no share
  for anyone else. If a second player qualifies in the same hand, pay both
  (unspecified by GG; negligible).
- **In the solver:** add X_s · p_SF(our hole cards | all known hole cards)
  to our payoff in every showdown we are in. Ignoring card removal from the
  opponents' hands changes p_SF by a few percent at most.
- **In the simulation:** hits per N hands ~ Poisson(N · rate), rate from
  the strategy (3.55e-5 per hand for GTOW). Each hit lowers the pool by q_s;
  ignore below $10/$20.

### 8.2 All-In Fortune

- **EV per all-in action** v_s, two ways:
  1. From the pot shown in the client:
     v_s = 0.02 · (0.004198 · Pot_s + 0.0004 · Mega_s)
         = 8.40e-5 · Pot_s + 8.0e-6 · Mega_s.
  2. Steady state (pot unknown): v_s = ρ · n · F_s / A_pop.
- **EV per hand** = v_s · E_σ[number of our all-in actions] (0 or 1 per
  hand in AoF).
- **Parameters:** hit chance h = 0.02 per all-in; prize distribution in
  section 3 (0.3% / 0.6% / 1.5% / 3% of Pot_s with weights 0.79968 /
  0.14994 / 0.039984 / 0.009996, Mega with 0.0004); Mega_s = 1,400 bb at
  $0.05/$0.10, 800 bb at $0.10/$0.25 and $0.25/$0.50, 1,000 bb from $0.50/$1;
  ρ (share of the fee paid back) default 1.0, range 0.8 to 1.0; A_pop
  (all-in actions per table-hand in the real field) default 1.19 (GTOW),
  range 1.19 to 1.6, measure from hand histories; n = 4. Resulting v_s for
  A_pop 1.19 to 1.5: 0.19 to 0.24 bb at $0.05/$0.10, 0.11 to 0.13 at $0.10/$0.25 and
  $0.25/$0.50, 0.13 to 0.17 from $0.50/$1.
- **Strategy:** dependent, but only through how often we go all in. Hand
  strength and result do not matter. If everyone widens, A_pop rises and
  v_s falls (the pot is shared).
- **Exact condition:** we press All-in (open jam, over-jam or call), at a
  non-featured AoF table. Uncalled jams count; a walk does not.
- **In the solver:** add v_s to the payoff of every J action (CO, BTN, SB,
  BB alike). It does not change pot sizes.
- **In the simulation:** per all-in a Bernoulli(0.02) hit; a hit pays a
  draw from the distribution above. Pot_s fixed at the client value or at
  the steady state (n·F_s/A_pop − 8e-6·Mega_s)/8.40e-5.

### 8.3 AoF Daily Leaderboard

- **EV per day** = φ · L_s(rank(points_day)), with points_day = Σ over the
  day's hands of m(t) · a · SD · 1[at least 3 active players]; m = 1.5 from
  22:00 to 23:59:59 UTC−8, else 1. L_s is the prize ladder by rank at our
  stake, and rank comes from the other players' point totals.
- **Per hand** ≈ λ_s · E_σ[a · SD] · E[m], where λ_s = the marginal prize
  per point at our usual finishing rank, in bb.
- **Parameters:** φ (cash value of P$) 0.95 to 1.0; L_s and the points at
  each rank: from the client (none public); hands per day H_d (the payout is
  not linear in volume: a player below the last paid place gets 0); λ_s
  rough 0.02 to 0.05 bb per point for a high-volume player at $0.50/$1
  (from the 2021-22 anecdote), unknown at $0.05/$0.10. Default λ = 0 until
  read from the client.
- **Strategy:** dependent: all-ins that reach showdown. A call always
  reaches showdown, a jam only when called, so it favours calling slightly.
- **In the simulation:** one draw per day: points_day from the strategy
  (0.181 per hand for GTOW) and H_d, prize from the step function L_s(points)
  read off the client over several days.

### 8.4 Ocean Rewards (rakeback)

- **EV per hand** = R_s · PVI · g_tier / c_store (bb), times 0.5 for hands
  played 14 to 25 Dec 2026.
- **Parameters:** R_s from section 1 (rake column only; set the basis to
  R_s + J_s + F_s only if the client check shows the fees count); g_tier =
  GEMs per $1: 150 Fish, 200 Shrimp, 250 Crab, 300 Turtle, 350 Octopus, 400
  Dolphin, 450 Whale, 500 Shark; c_store = GEMs per $1 at the package
  redeemed (1,000 at $5, 900 at $100, 800 at $1,000); PVI default 1.0,
  range 0.2 to 1.0. Tier from TP accumulated in the year:
  TP per hand = 100 · PVI · R_s · BB_s; thresholds 10k / 50k / 200k / 750k /
  2M / 5M / 10M.
- **Strategy:** independent (fixed fee per hand dealt).
- **In the simulation:** deterministic, N · EV, with the tier stepping up as
  TP pass thresholds; GEMs are paid in $5+ packages (round down).

### 8.5 GGCare & GGCheers

- **EV:** unknown; default 0. Rough upper bound: a few Flipout tickets a
  month at micro stakes, worth a few dollars each.
- **Strategy:** dependent (big pots, bad beats), undisclosed. Not modelled.

### 8.6 How the pieces fit

- Our payoff per hand = poker result − (R + J + F) + 1[a] · v_s +
  1[a · SD] · (X_s · p_SF + λ_s) + R · PVI · g/c.
- Only v_s, X_s · p_SF and λ_s enter the equilibrium; fees and rakeback are
  constants added afterwards.
- The two pots (AoF Jackpot, Fortune) are shared with the field, so their
  value depends on the field (A_pop, pool size), not on an equilibrium among
  four copies of us. Use the client's live numbers where possible.

## 9. Check in the GG client

1. **Fees and how they are taken.** At the stake played: the table info
   (rake, jackpot fee, All-In Fortune fee). Then fold the CO or the button
   and see whether the stack drops by the fees (8.00 to 7.80 bb at
   $0.05/$0.10). In PokerCraft hand histories, the summary line
   (Total pot / Rake / Jackpot / Bingo / Fortune / Tax) of a folded hand and
   of a played hand. This settles section 1.
2. **Buy-in at $0.05/$0.10:** 8 bb ($0.80) or 10 bb ($1)?
3. **AoF Jackpot pool:** the amount in the lobby or at the table, read on a
   few days.
4. **All-In Fortune:** the Fortune icon at the table: the pot at the stake
   (if shown), the list of recent winners and their amounts, the Mega
   amount; one's own Fortune wins in PokerCraft and the balance history.
   That gives Pot_s and lets ρ be checked (wins ÷ fees paid).
5. **Leaderboard** (Promotions → Daily Leaderboards, or the table banner):
   the prize for every rank at the stake, the points of ranks 1, 10, 50,
   100 and the last paid place near the end of the day (several days), and
   whether prizes arrive as P$.
6. **Ocean Rewards:** tier, TP for 2026, GEM balance, Gem Store prices
   (and any sale). TP before and after a known number of AoF hands at one
   stake: TP gain ÷ (hands · R · BB · 100) is the PVI, and shows whether the
   jackpot and Fortune fees count.
7. **GGCare/GGCheers:** Flipout tickets received after AoF hands (count per
   10,000 hands).
8. **Seasonal:** this month's giveaway page (December: GEMs halved 14-25
   Dec; $1M Flipout 26-31 Dec).

## 10. Sources

GG's own pages (read 2026-12-05):
<https://ggpoker.com/poker-games/all-in-or-fold/>,
<https://ggpoker.com/jackpots/all-in-or-fold-jackpot/>,
<https://ggpoker.com/jackpots/all-in-fortune/>,
<https://ggpoker.com/poker-promotions/aof-daily-leaderboard/>,
<https://ggpoker.com/monthly-rewards/ocean-rewards/>,
<https://ggpoker.com/jackpots/bad-beat-jackpot-rebirth/>,
<https://ggpoker.com/poker-games/cash-drop-tracker/>,
<https://ggpoker.com/monthly-rewards/ggcheers/>,
<https://ggpoker.com/monthly-rewards/end-of-year-giveaway/>,
<https://ggpoker.com/monthly-rewards/november-giveaway/>,
<https://ggpoker.com/welcome-bonus/welcome-bonus/>,
<https://ggpoker.com/welcome-bonus/honeymoonfornewcomers/>,
<https://ggpoker.com/house-rules/>, <https://ggpoker.com/terms-conditions/>
(11.7: P$, T$, C$, TP and GEMs are promotional, no cash value).
GG help FAQ (via search extracts):
<https://help.ggpoker.com/article/All-in-Fortune-Frequently-Asked-Questions-1717473258694>.

Network partners: 7XL Poker <https://7xl-poker.app/all-in-fortune/>
(images 2024-05); Natural8 <https://www.natural8.com/en/promotions/all-in-fortune>.

Secondary: VIP-Grinders GGPoker review (updated 2026-12-03);
YourPokerDream AoF (2026-11-25); Pokerfuse Ocean Rewards (2026-10-23)
<https://pokerfuse.com/online-poker/international/ggpoker-ocean-rewards/>;
WorldPokerDeals Ocean Rewards (2026-09-29), October giveaway (2026-10-04)
<https://worldpokerdeals.com/blog/monthly-giveaway-promo-ggpoker>, AoF guide
(2024-07-05), C$ guide (2024-11-21); PokerNews Ocean Rewards (2026-01-30)
<https://www.pokernews.com/news/2026/01/ggpoker-ocean-rewards-new-loyalty-program-50498.htm>;
PokerStrategy Ocean Rewards (2026-02-20)
<https://www.pokerstrategy.com/news/pokerstrategy/GGPoker:-How-will-Ocean-Rewards-benefit-you_139134/>,
GGCare/GGCheers (2026-02-20)
<https://www.pokerstrategy.com/news/pokerstrategy/Daily-$100K-Flipouts-with-GGCheers-GGCare_119610/>;
PokerListings All-In Fortune (2025-07-02)
<https://www.pokerlistings.com/fortune-favours-the-all-in-with-all-in-fortune-at-ggpoker>;
PokerNews All-In Fortune launch (2022-12-22)
<https://www.pokernews.com/news/promotions/2022/12/fortune-favors-the-all-in-in-ggpoker-s-all-in-fortune-42777.htm>;
Gipsyteam All-In Fortune Omaha
<https://www.gipsyteam.com/pokerrooms/special-offers/ggpoker/new-jackpot-for-all-in-or-fold-omaha-players>;
Pokerfuse Ontario AoF (2023-02-22); Pokerfuse GGCheers (2021-09-14);
PokerNews AoF Daily Flipout (2020-06-15); Poker Akadémia Bingo change
(2020-01-31); Cardmates GGPoker rake (2026-05-15); igamelink Reddit repost
(2024-03-22); 2+2 threads 1760618, 1812454, 1757961 (2019-2022, via
search extracts; the forum refuses scripted reads).
