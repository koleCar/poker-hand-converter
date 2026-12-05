# GGPoker All-in or Fold (AoF): rules, fees, hand histories

Research for the AoF programme ([../AOF-PLAN.md](../AOF-PLAN.md), step A1), written
2026-12-05. It covers AoF Hold'em cash games; AoF Omaha is noted briefly in §6.
Jackpots, Fortune, leaderboards and rakeback are only listed as leads in (c);
[GG-AOF-REWARDS.md](GG-AOF-REWARDS.md) covers them in depth.

## Summary

- **The game.** 4-max fixed tables (not a fast-fold pool). Every decision is All-in or
  Fold, there is no ante, and Hold'em is decided preflop. Each stack is the fixed buy-in:
  8 bb at most stakes and 10 bb at $0.05/$0.10 and at the $50/$100 featured table. The SB
  is 0.5 bb at every stake except $0.10/$0.25, where it is 0.4 bb.
- **No percentage rake.** Every player dealt in pays a fixed fee each hand, made of rake,
  the AoF Jackpot fee and the All-In Fortune fee. In bb the total is 0.20 at NL10, 0.12 at
  NL25, 0.14 at NL50, 0.15 from NL100 to NL2000 and 0.10 at NL10K (no Fortune there).
  - There is no cap and no "no flop no drop".
  - Folding does not avoid the fee. The winner pays his fee out of the pot; losers and
    folders pay theirs from the account balance, not the stack.
- **The fee does not change the equilibrium.** It is the same whatever a player does, so
  the push/fold equilibrium of GG's game is the no-rake (chip EV) equilibrium; each seat's
  EV just falls by the fee. GTO Wizard's "No rake" 4-max solution
  (`Cash4mGeneral_4mGGAIorFoldcEV`) is therefore already the right baseline at 8 bb with a
  0.5 bb SB.
  - Only rewards tied to all-ins move the strategy: the Fortune (2% chance per all-in
    move), the AoF Jackpot (a straight flush using both hole cards, at showdown) and
    leaderboard points per all-in that reaches showdown.
  - All three push towards looser jams and calls.
- **Two programme assumptions are wrong** (§3.5).
  - [AOF-PLAN.md](../AOF-PLAN.md) assumes GG rakes only called all-in pots, so the
    equilibrium would call tighter.
  - [AOF-DATA.md](../AOF-DATA.md) models rake as `{pct, capBb, noFlopNoDrop}` and the
    jackpot fee as `{pct, capBb, minPotBb}`.
  - GG's fee is neither: it is a constant per player per hand.
- **Break-even arithmetic.** If everyone plays the equilibrium, each seat averages minus the
  fee: −15 bb/100 at NL100 to NL2000, before rewards. To profit, a player's edge over the
  field plus everything paid back (rakeback, jackpot, Fortune, leaderboards) has to exceed
  the fee: 10 to 20 bb/100, depending on the stake.
- **Biggest unknowns:**
  1. The hand-history format. The only `Poker Hand #AF…` / `*** PREFLOP ***` example is a
     likely hand-made Omaha test fixture, and no real AoF Hold'em hand history was found.
  2. Whether stacks are topped up to the buy-in automatically every hand. Stacks above the
     buy-in are allowed.
  3. The action time, the table limit and hands per hour.
  4. Whether calling an all-in counts as an all-in move for the Fortune.
  5. Whether the Fortune replaced AoF Bingo in 2023 or in 2024.

  Section (b) lists what to read off the client.
- **Policy.** GG's Security & Ecology Policy (version 20261029) bans referring to charts of
  any kind during play, and third-party tools running alongside the client are banned from
  2026-12-01. The owner can study the solution away from the table but cannot use it as a
  live chart.

## Method and confidence

- **Read in full** with curl, HTML converted to text:
  - GGPoker.com's AoF page and its Polish mirror, which has an identical stake table.
  - GGPoker.ca (Ontario), Natural8 (a GG Network skin) and GGPoker Malaysia (Run Good N.V.).
  - GG's House Rules and Security & Ecology Policy.
  - GG's All-In Fortune, AoF Jackpot, Bad Beat Jackpot, EV Cashout and Smart HUD pages.
- **Seen only through search-engine snippets:**
  - help.ggpoker.com and help.ggpoker.ca, which are JavaScript-rendered and return no text.
  - The Two Plus Two and PokerStrategy forums, both blocked (HTTP 403 and Cloudflare).
  - gopoker.global (403).

  No attempt was made to get past the blocks.
- **Not used:** the built-in browser and Claude in Chrome, as instructed.
- **Confidence levels:**
  - **High:** a GG page read in full, or several GG-network pages that agree.
  - **Medium:** GG help seen only through snippets, reputable press, or a derivation from
    high-confidence facts.
  - **Low:** forums, affiliate guides, or a single unverified source.

## Sources

| ID | Source | URL | Date |
|---|---|---|---|
| G1 | GGPoker: All-In or Fold page (stakes, fees, rules). Polish mirror identical | https://ggpoker.com/poker-games/all-in-or-fold/ · https://ggpokerpl05.net/poker-games/all-in-or-fold/ | undated, page © 2026; read 2026-12-05 |
| G2 | GGPoker Ontario: All-In or Fold page (Hold'em only, CAD, Fortune fee in bb) | https://ggpoker.ca/poker-games/all-in-or-fold/ | undated; read 2026-12-05 |
| G3 | Natural8 (GG Network skin): All-In or Fold page with FAQ, Fortune table, play-money table names | https://www.natural8.com/en/poker/all-in-poker | undated (shows Dec 2026 promotions); read 2026-12-05 |
| G4 | GGPoker Malaysia (Run Good N.V.): AoF page with FAQ | https://ggpokermalaysia.com/aof/ | undated, footer © 2016–2025, partly stale (still describes AoF Bingo); read 2026-12-05 |
| G5 | GGPoker: All-In Fortune | https://ggpoker.com/jackpots/all-in-fortune/ | undated; read 2026-12-05 |
| G6 | GGPoker: All-In or Fold Jackpot | https://ggpoker.com/jackpots/all-in-or-fold-jackpot/ | undated; read 2026-12-05 |
| G7 | GGPoker: House Rules | https://ggpoker.com/house-rules/ | undated; read 2026-12-05 |
| G8 | GGPoker: Security & Ecology Policy | https://ggpoker.com/network/security-ecology-policy/ | version 20261029; read 2026-12-05 |
| G9 | GGPoker: Smart HUD | https://ggpoker.com/poker-games/smart-hud/ | undated; read 2026-12-05 |
| G10 | GGPoker: EV Cashout | https://ggpoker.com/poker-games/ev-cashout/ | undated; read 2026-12-05 |
| G11 | GGPoker: Bad Beat Jackpot Rebirth | https://ggpoker.com/jackpots/bad-beat-jackpot-rebirth/ | undated; read 2026-12-05 |
| G12 | GGPoker: AoF Sit & Go | https://ggpoker.com/poker-games/aof-sit-go/ | undated; read 2026-12-05 |
| H1 | GG Help: All-in or Fold Cash Games – FAQ (and the .ca copy) | https://help.ggpoker.com/article/All-in-or-Fold-Cash-Games---Frequently-Asked-Questions · https://help.ggpoker.ca/article/All-in-or-Fold-Cash-Games---Frequently-Asked-Questions-ca | undated; snippets only |
| H2 | GG Help: All-in Fortune – FAQ | https://help.ggpoker.com/article/All-in-Fortune-Frequently-Asked-Questions-1717473258694 | the id is a timestamp for 2024-06-04; snippets only |
| H3 | GG Help: All-in or Fold tab (PokerCraft) – FAQ | https://help.ggpoker.com/article/All-in-or-Fold-tab---Frequently-Asked-Questions | undated; snippets only |
| H4 | GG Help (Ontario): All-in or Fold Cash Games – Game History | https://help.ggpoker.ca/article/All-in-or-Fold-Cash-Games-Game-History | undated; snippets only |
| P1 | pokerfuse: "Play Four-Hand All-In or Fold Poker Exclusively at GGPoker Ontario" | https://pokerfuse.com/news/poker-room-news/218846-play-four-hand-all-or-fold-poker-exclusively/ | 2023-02-22 |
| P2 | pokerfuse: GGPoker revamps time bank, new paid time bank | https://pokerfuse.com/news/poker-room-news/222021-ggpoker-revamps-time-bank-feature-new-paid-time/ | 2025-03-28 |
| P3 | yourpokerdream: "GGPoker All-In or Fold 2026: AoF Rake, Strategy & Profit" | https://www.yourpokerdream.com/overview-dealspartner/gg-poker-network/how-profitable-is-all-in-or-fold-aof/ | 2023-09-06, updated 2026-11-25 |
| P4 | PokerListings: PokerStars All-In Poker, compared with GG AoF | https://www.pokerlistings.com/news/pokerstars-launches-all-in-poker | updated 2025-07-02 |
| P5 | worldpokerdeals: EV Cashout at GGPoker | https://worldpokerdeals.com/blog/ev-cashout-at-ggpoker-everything-you-need-to-know | 2026-04-24 |
| P6 | worldpokerdeals: All-in or Fold on GGPoker guide | https://worldpokerdeals.com/blog/all-in-or-fold-on-ggpoker-all-you-need-to-know-about-the-game | undated; snippets |
| P7 | somuchpoker: AoF ultimate guide (Natural8) | https://somuchpoker.com/news/all-in-or-fold-aof-the-ultimate-guide-to-winning-on-natural8s-fast-action-tables | updated 2026-11-12 |
| P8 | iGameLink: "A Free Guide To Win at GG's All In Or Fold" | https://igamelink.com/news/a-free-guide-to-win-at-ggs-all-in-or-fold | 2024-03-22 |
| P9 | PokerScout: GGPoker All-In or Fold Festival | https://www.pokerscout.com/ggpoker-all-in-or-fold-festival/ | 2018-08-23 |
| P10 | PokerNews: Bestpoker launches $100,000 All-in or Fold Festival | https://www.pokernews.com/news/2018/08/bestpoker-launches-100-000-all-in-or-fold-festival-31936.htm | 2018-08-31 |
| P11 | PokerNews: GGPoker All-in or Fold Daily Flipout | https://www.pokernews.com/news/promotions/2020/06/win-share-10-000-ggpoker-all-in-or-fold-daily-flipout-37437.htm | 2020-06 |
| P12 | gopoker.global: GGPoker All-In Fortune | https://www.gopoker.global/en/ggpoker-news/ggpoker-all-in-fortune-20240110-0001/ | 2024-01-10 (from the URL; page blocked) |
| P13 | PokerNews: GGPoker bans HUDs | https://www.pokernews.com/news/2026/10/ggpoker-bans-huds-52622.htm | 2026-10-18 |
| P14 | worldpokerdeals: GGPoker third-party software ban | https://worldpokerdeals.com/blog/ggpoker-third-party-software-ban | 2026-10-17 |
| P15 | PokerStrategy: how GGPoker's third-party tool ban will work | https://www.pokerstrategy.com/news/world-of-poker/ggpoker-reveal-how-their-third-party-tool-ban-will-work/ | 2026-10-20 |
| P16 | worldpokerdeals: GG Network public roadmap, multi-tabling limits | https://worldpokerdeals.com/blog/gg-poker-network-s-public-roadmap-multi-tabling-limitations-and-more | 2019 (per snippet) |
| F1 | Two Plus Two: "AoF (All in or Fold) at GG Network, beatable?" | https://forumserver.twoplustwo.com/69/online-no-limit-holdem-cash/aof-all-fold-gg-network-beatable-1760618/ | about 2020; blocked, snippets |
| F2 | PokerStrategy forum: "All-in or Fold @ GGNetwork" | https://www.pokerstrategy.com/forum/other-poker-variants-1498/all-in-or-fold-ggnetwork-496400/ | about 2019–2020; blocked, snippets |
| F3 | CardsChat: "Allin or Fold GG" | https://www.cardschat.com/forum/tournament-poker-59/allin-fold-gg-565168/ | posts 2026-08-04 to 2026-08-06 |
| F4 | Wizard of Vegas forum: "Allin or Fold Poker" | https://wizardofvegas.com/forum/gambling/poker/38340-allin-or-fold-poker/ | 2023 |
| F5 | GitHub, Dawnfall/omahaAOFsolver README | https://github.com/Dawnfall/omahaAOFsolver | created 2025-04-06, last push 2026-01-12 |
| R1 | Repo: GG hand-history research | [hh-formats/ggpoker.md](hh-formats/ggpoker.md) §1, §4, §7 | in repo |
| R2 | Repo: fixture 33 and its provenance note | `fixtures/samples/ggpoker/33-fpdb3-cash-aof-omaha.txt`, `fixtures/samples/ggpoker/SOURCES.md` | upstream fpdb-3 commit 82475e4c5a (2026-07-30); in this repo since 2026-09-18 |
| R3 | fpdb-3 GG parser (AoF detection) | https://github.com/jejellyroll-fr/fpdb-3, `fpdb_3_legacy/GGPokerToFpdb.py` | 2026-07-30 |

## 1. Format

| Fact | Detail | Sources | Conf. |
|---|---|---|---|
| Players per table | 4-handed, at most 4 players. Natural8's play-money table list gives "Max Players 4". | G4, G3, P1, P7 | high |
| Fixed tables, not a pool | Named tables with seats. Opponents see your stack: GG suggests either keeping it at 8 bb or holding a large stack to intimidate. Rush & Cash is GG's fast-fold format; AoF is not described as one. | G1, G3, G4 | high |
| Tables can run short | Being fixed tables, they can run 2- or 3-handed; one forum mentions this. How often is unknown. | F4, derived | medium (that it happens), unknown (how often) |
| Buy-in | Fixed: 8 bb at most Hold'em stakes, 10 bb at $0.05/$0.10 ($1) and at $50/$100 ($1,000). Omaha 5 bb. GG's banner gives 8 bb for every stake, a simplification. GG help calls 8 bb the *maximum* initial buy-in, so buying in short may be possible (check). | G1, G2, G3, H1, P3 | high (amounts); medium (whether less is allowed) |
| Stacks above the buy-in | Allowed. Chips above the buy-in can be removed at any time, by hand or automatically ("remove chips" option). The repo's fixture shows a $2.24 stack at a $1 buy-in table. | G1, G3, G4, H1, R2 | high |
| Stacks below the buy-in | An automatic top-up to the buy-in is reported by a forum (after folding the BB), by a 2024 guide (which advises setting the stack to return to the buy-in) and by an affiliate guide. No GG page read says so. | F2, P8, P6 | low–medium |
| Blinds | SB/BB per stake in §3.1. SB is 0.5 bb everywhere except $0.10/$0.25 (0.4 bb). | G1, G2, G3 | high |
| Ante | None. No AoF table lists an ante, and the AoF Sit & Go structure shows ante 0. | G1, G12 | high |
| Stakes | Hold'em: $0.05/$0.10, $0.10/$0.25, $0.25/$0.50, $0.50/$1, $1/$2, $2/$4, $5/$10, $10/$20 and $50/$100 (featured). Omaha: $0.10/$0.20 to $5/$10 and $100/$200 (featured). Availability varies by jurisdiction. | G1, G3 | high |
| Number of tables | No AoF-specific limit found. A 2019 GG roadmap planned a 4-table cap on regular cash games; it may not cover AoF. A 2026 forum says regulars play 10–20 AoF tables. | P16, F3 | low |
| Hands per hour | No figure from GG. pokerfuse only says the format gives the most hands per hour. One guide suggests 6 tables at 250 hands per hour, which could be per table or in total. | P1, P8 | low |
| Anonymity | None. Nicknames are permanent except in rare cases. The built-in Smart HUD shows each opponent's AoF all-in tendencies, jackpot wins and hand distribution. | G7, G9 | high |
| Seat and table selection | Tables appear to be picked from the lobby's table list. The Security & Ecology Policy (§6.2–6.3) forbids screening for or targeting particular players. The leave-table penalty does not apply to AoF, so leaving after one hand costs nothing. | G8, G7, G3 | high (policy); medium (lobby choice) |
| Time to act | AoF is not part of the Time Bank Card system (2025 revamp). pokerfuse mentions a short time bank per player. Players who time out are folded automatically. The exact action clock is unknown. | P2, P1, G7 | medium; high for the auto-fold |
| Allowed tools | GG's Smart HUD is built in. From 2026-12-01 third-party software that interacts with or augments the client is banned. Window managers and standalone random number generators are reported as still allowed. Charts may not be consulted during play (policy §2.3), and mass data analysis is banned (§19). See [HUD-POLICIES.md](HUD-POLICIES.md), whose GG section was read on 2026-10-14, before the ban. | G8, P13, P14, P15 | high (policy text); medium (enforcement details) |

## 2. Hand flow (Hold'em)

| Fact | Detail | Sources | Conf. |
|---|---|---|---|
| Actions | Every seat has two buttons: All-in (bet the whole stack) or Fold. No limp, no raise size, no check-raise. Hold'em is decided preflop; there is no postflop betting. | G1, G3, G4 | high |
| Order (4-max) | CO acts first, then BTN, then SB; the BB acts last. | standard | high |
| BB check | The BB never gets a free check. If everyone folds, the hand ends; the BB acts only when facing a jam, and then can only go all-in (call) or fold. | derived from G1/G3 | high |
| Walks | If everyone folds to the BB, the BB wins the SB: 0.5 bb, or 0.4 bb at NL25. All players still pay the per-hand fee (§3.3). | derived | high |
| Calls | Facing a jam, "All-in" puts in the whole stack. With equal stacks every call is all-in. A covering player risks only the effective stack, and the uncalled excess is returned; the repo fixture shows a covering BB written as "calls". | G3, R2, standard | medium |
| Side pots | Possible only when stacks differ (someone kept chips above the buy-in) in a 3- or 4-way all-in. If everyone sits at the buy-in there are none. | derived | medium |
| Ties | Exact ties split the pot evenly. No AoF-specific odd-chip rule was found. | G7 | high (split); unknown (odd chip) |
| Deck | One 52-card deck, shuffled every hand. | G1 | high |
| Disconnection | Chips already committed stay in play; on a timeout the hand is folded. | G1, G7 | high |
| Run it twice | No evidence either way for AoF (GG has Run It Multiple Times elsewhere). It does not change EV. | none | unknown |
| EV Cashout / insurance | Not offered in AoF (worldpokerdeals). Even if it were, GG's terms need a pot above 20 BB. A heads-up all-in at 8 bb is at most 16.5 bb, below that; at the 10 bb stakes it can reach 20.5 bb. No AoF "All-in Insurance" found. | P5, G10 | medium (not offered); high (8 bb heads-up pots are below the minimum) |
| Bad Beat Jackpot | AoF is not among the games that fund or qualify for it. | G11 | high |

## 3. Rake and fees

### 3.1 Hold'em stake table

All fees are per player per hand dealt. bb means the table's big blind. G1 (GG.com),
G2 (Ontario, CAD, Fortune fee in bb) and G3 (Natural8) give the same values, and so does
GG.com's Polish mirror. Natural8 prints the $4 row as "$0.25 ~ $1", a typo for $0.25/$0.50.

| Stake | SB/BB | Buy-in | Stack (bb) | SB (bb) | Rake (bb) | Jackpot fee (bb) | Fortune fee | Fortune (bb) | **Total F (bb)** | F ($) | F per 100 hands | Jackpot payout (% of pool) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| NL10 | $0.05/$0.10 | $1 | 10 | 0.5 | 0.06 | 0.07 | $0.007 | 0.07 | **0.20** | $0.020 | 20 bb | 0.01% |
| NL25 | $0.10/$0.25 | $2 | 8 | 0.4 | 0.04 | 0.04 | $0.01 | 0.04 | **0.12** | $0.030 | 12 bb | 0.02% |
| NL50 | $0.25/$0.50 | $4 | 8 | 0.5 | 0.04 | 0.06 | $0.02 | 0.04 | **0.14** | $0.070 | 14 bb | 0.06% |
| NL100 | $0.50/$1 | $8 | 8 | 0.5 | 0.05 | 0.05 | $0.05 | 0.05 | **0.15** | $0.15 | 15 bb | 0.10% |
| NL200 | $1/$2 | $16 | 8 | 0.5 | 0.05 | 0.05 | $0.10 | 0.05 | **0.15** | $0.30 | 15 bb | 0.20% |
| NL400 | $2/$4 | $32 | 8 | 0.5 | 0.05 | 0.05 | $0.20 | 0.05 | **0.15** | $0.60 | 15 bb | 0.40% |
| NL1000 | $5/$10 | $80 | 8 | 0.5 | 0.05 | 0.05 | $0.50 | 0.05 | **0.15** | $1.50 | 15 bb | 1.00% |
| NL2000 | $10/$20 | $160 | 8 | 0.5 | 0.05 | 0.05 | $1 | 0.05 | **0.15** | $3.00 | 15 bb | 2.00% |
| NL10K (featured) | $50/$100 | $1,000 | 10 | 0.5 | 0.05 | 0.05 | none | 0 | **0.10** | $10.00 | 10 bb | 10.00% |

- **Play money** uses the same model. GG's table labels the fee "Rake %" but gives it as
  "0.06BB" with "Rake Cap: None" (Hold'em) and 0.03BB (Omaha). It is a bb amount, not a
  percentage (G1, G3; high).
- **Fortune fee.** The Fortune FAQ gives a flat 0.05 BB per player per hand (H2). That only
  holds from NL100 up; the stake table's dollar amounts are 0.04–0.07 bb (G1, G2).
  Featured tables have no Fortune and no fee (G1, G3, G5; high).
- **Jackpot share.** GG says half of the AoF fee goes to the jackpot (G1, G2, G6; high for
  the statement). It does not say which fee: 50% of rake plus jackpot fee matches NL100 and
  up exactly, but not NL10 or NL50. An older third-party source gives 44%. This is for the
  rewards agent.

### 3.2 How the fee is charged

| Fact | Sources | Conf. |
|---|---|---|
| The fees are fixed amounts per hand, not a percentage of the pot. | G1, P3, F1 | high |
| Every player dealt in pays rake, jackpot fee and Fortune fee every hand, including players who fold. The Fortune FAQ describes the Fortune fee as taken from each player for every hand dealt. | G3 FAQ, G4 FAQ, H2, F1 | high |
| The winner's fees come out of the pot. A player who goes all-in and loses pays from the account balance. A player who folds also pays from the balance, not from the table stack. | G3 FAQ, G4 FAQ | high |
| So there is no cap, no minimum pot and no "no flop no drop", and preflop all-in pots carry no extra rake: the charge does not depend on the pot at all. | derived from the above | high |
| PokerCraft's AoF win-loss excludes the rake, jackpot fee and Fortune fee. Rail cannot read fees off PokerCraft results and must subtract F per hand itself. | H4 | medium |
| The NL25 fee has been unchanged since about 2020 (the Fortune fee was added later): a 2+2 user described $0.01 rake every hand plus $0.01 for the jackpot. | F1 | medium |

### 3.3 Per-hand formula

For a hand at stake *s* with *n* players dealt in (normally 4, sometimes 2–3):

```
F_s       = rake_s + jackpotFee_s + fortuneFee_s           (bb, per player, per hand)
c_i       = chips won by player i minus chips he put in     (bb; sum over i of c_i = 0)
result_i  = c_i - F_s  [+ bonus_i]                          (bb, stack + balance together)
table     = sum over i of result_i = -n * F_s  [+ bonuses]
house     = n * rake_s; jackpot pool and Fortune pool are fed by n * jackpotFee_s and n * fortuneFee_s
```

- Where a player's fee is taken from (pot or balance) does not change the total he pays:
  F_s every hand, whatever happens.
- `bonus_i` is the only part that depends on actions and cards:
  - The Fortune pays a chance per all-in move.
  - The jackpot pays at showdown, only for hands that can make a straight flush using both
    hole cards.
  - Leaderboard points come per all-in that reaches showdown.
  - Rakeback is proportional to rake, and rake is a constant per hand, so rakeback is a
    constant too.

### 3.4 What this means for the equilibrium

1. **Rake and fees do not move the equilibrium.** F_s is added to every leaf of a player's
   payoffs in every hand, so best responses are unchanged.
   - The equilibrium of GG's game, without rewards, is GTO Wizard's chip-EV solution.
   - The A3 step ("GTOW under GG's rake") will find the same strategies and EV lower by
     exactly F_s per seat per hand.
2. **Each seat at equilibrium loses F_s per hand on average, before rewards.** Positions
   rotate, and chip EV sums to zero.
   - At NL100–NL2000 that is 15 bb/100.
   - A winning player needs chip edge plus returns above F: 10–20 bb/100, depending on
     stake.
3. **Rewards are the only strategy shift, and they loosen play.**
   - The Fortune is a fixed bonus per all-in action, so it widens jams and calls everywhere.
     Dawnfall's Omaha AoF solver treats it as a margin of about 0.1 bb per all-in (F5, low).
   - The jackpot adds EV only to suited hands that can make a straight flush with both hole
     cards, and only when the all-in is called.
   - Leaderboard points reward all-ins that reach showdown.
4. **New solves are needed only for:**
   - NL10 and NL10K, at 10 bb. GTOW covers seats from 1 to 8 bb.
   - NL25, where the SB is 0.4 bb.
   - Short-handed tables. GTOW also has 3-max.
   - Any reward EV that is added.

### 3.5 Corrections to the programme docs

These are flagged here only; this task does not edit other files.

- **[AOF-PLAN.md](../AOF-PLAN.md), "Why GTO Wizard's tables are not GG's game", item 1.**
  - It says: "GG rakes every all-in pot that is called … Rake is paid only when a jam is
    called, so … equilibrium calls tighter."
  - That is not GG's model. The charge is per player per hand, folds included, and it does
    not change the equilibrium (§3.4).
  - Item 2's "a jackpot fee taken from the pot works like extra rake" also does not apply.
    The jackpot fee is a per-hand constant too.
- **[AOF-DATA.md](../AOF-DATA.md), `game.rake {pct, capBb, noFlopNoDrop}` and
  `game.jackpotFee {pct, capBb, minPotBb}`.** GG needs a per-hand constant instead, for
  example:

  ```
  "fees": { "basis": "perPlayerPerHand", "rakeBb": 0.05, "jackpotBb": 0.05, "fortuneBb": 0.05 },
  "rake": null, "jackpotFee": null
  ```

  - The rewards (Fortune per all-in, jackpot per hand class at showdown, leaderboard per
    showdown) would go in the reward fields.
  - In the table result, the per-hand `rakeBb` for the whole table becomes `n * rakeBb`.
    Each seat's `rakeContribBb` becomes `rakeBb`, and `feeContribBb` becomes
    `jackpotBb + fortuneBb`.

### 3.6 Contradictions between sources

| Topic | Claim A | Claim B | Verdict |
|---|---|---|---|
| Who pays the fee | Every player dealt in, every hand, folders included (G3, G4, H2, F1) | A PokerStrategy moderator: no rake if you fold, or if you shove and everyone folds (F2, about 2019–2020). AOF-PLAN.md: rake only when a jam is called. | A. Two GG-network FAQs are explicit. F2 may predate the fixed fee or confuse rake with the jackpot fee. Confirm in the balance history ((b) item 3). |
| Rake size | Fixed bb amounts per hand (G1–G3) | A rake of 3–6% plus a jackpot fee equal to the rake (P4, 2025) | A. P4 read 0.03–0.06 BB as percentages. |
| Stack | 8 bb at most stakes, 10 bb at NL10 and NL10K (G1, P3) | 8 bb at every stake (GG banner); 4–8 bb depending on stake (F2, older) | Stake table wins. The 4 bb figure is historical (Omaha was once 4 bb). |
| Chips above the buy-in | Kept on the table unless the player removes them, by hand or automatically (G1, G3, G4) | Winnings above the stack are credited to the account automatically (P7) | A, with the automatic removal an option. Check the setting in the client. |
| Fortune fee | Per stake, 0.04–0.07 bb, $ amounts (G1, G2, G3) | Flat 0.05 BB (H2) | A. H2 describes the common case. |
| Fortune odds | 2% per all-in move (G3, H2) | Each all-in raises the chance cumulatively (G5 marketing) | Model 2% per all-in move; the G5 wording probably describes the animation. Low impact. |
| Bingo → Fortune date | January 2023 (H2 snippet) | Fortune announced 2024-01-10 (P12). The Feb 2023 Ontario article lists only rake and jackpot, about 0.1 bb (P1). The help article id dates to 2024-06-04. | Early 2024 is more likely. Low confidence. Does not affect today's model. |
| Jackpot share of fees | 50% (G1, G2, G6) | 44% (older third-party) | A is current. |
| AoF leaderboard size | $12K daily (Natural8 menu) | $20,000 daily (Natural8 link, P7); $25K daily (G4) | Varies by skin and over time. For the rewards agent. |
| HH prefix | `#AF…` with `*** PREFLOP ***` (repo fixture R2) | No real GG AoF hand history found anywhere (R1) | Settled 2026-12-05 by the owner's exports: `#AF…` ids on `AFH…` tables, in the ordinary `*** HOLE CARDS ***` layout; see §4. |

## 4. Hand histories

- **Rail today (2026-12-05).** Real AoF Hold'em hands (the owner's PokerCraft exports) use
  GG's ordinary cash layout with `#AF…` ids and a bare `Total pot`; Rail's GG parser files
  them under GGPoker (fixtures 36–38). Before that the generic reader read them correctly but
  filed them under Rail standard. The hand history never prints the fixed fee. The
  `*** PREFLOP ***` layout below is only in fixture 33, which stays refused.
- **Evidence for the `Poker Hand #AF…` prefix and the `*** PREFLOP ***` marker** (R1, R2, R3):
  - Only one file has them: fpdb-3's `tests/fixtures/hands/ggpoker/aof_omaha.txt`, copied
    here as fixture 33. Its header is
    `Poker Hand #AF443780601: Omaha No Limit ($0.1/$0.2) - 2026/07/28 10:02:32` on table
    `'AFORed5' 4-max`.
  - The repo's GG research ([hh-formats/ggpoker.md](hh-formats/ggpoker.md) §1, §4, §7)
    already flags it as likely hand-made, because the same batch of upstream fixtures has
    clearly synthetic files.
  - fpdb-3 detects AoF by a table name containing `AFO`, and treats the hand as having no
    FLOP marker, with the board read from SUMMARY. That logic was written against this one
    fixture (upstream commit 82475e4c5a).
  - **Confidence that the real format looks like this: low.** No real AoF Hold'em hand
    history was found in any public source.
- **What fits real rules in the fixture** (worth knowing, but does not prove it is real):
  - $0.10/$0.20 Omaha with $1 stacks is GG's real 5 bb Omaha AoF row.
  - One stack ($2.24) is above the buy-in, which GG allows.
  - The `shows` lines describe each hand as it stood on the flop (three of a kind, a
    straight), not on the river. That fits AoF Omaha, where action starts on the flop.
  - There is no `*** FLOP ***` line; the flop shows up only inside the TURN line.
- **What looks odd in the fixture:**
  - SUMMARY has only `Total pot $2.1`, with none of the optional `| Rake … | Jackpot … |
    Fortune …` fields that GG cash hands use (R1 §1, §9).
  - The winner collected the whole pot ($2.1), although GG says the winner's fees come out
    of the pot.
  - Either AoF fees are invisible in the hand history, or the file is synthetic.
- **Table names.** Natural8's play-money AoF tables are called `AFHP Yellow`, `AFHP White`,
  `AFOP Blue` and `AFOP Yellow` (G3). That suggests `AFH` = AoF Hold'em, `AFO` = AoF Omaha,
  and a trailing `P` = play money.
  - Real-money tables are then probably `AFH<colour><n>` / `AFO<colour><n>`, which fits
    `AFORed5`. Medium for the prefix logic, low for the exact real-money names.
- **Where to get them.** PokerCraft has its own All-in or Fold tab. Hand histories from the
  last 90 days can be downloaded as text; older hands can only be viewed (H3, medium).
  Fortune wins appear in the PokerCraft hand history and in the balance history (G5, high).
- **Policy tension, not chased here.**
  - The Security & Ecology Policy §7.2 allows importing hand histories only to track your
    own play, and forbids third-party tools that import or convert them from the tables or
    PokerCraft (G8, high).
  - GG help says the 90-day downloads can be exported to third-party programs (H3, medium).
  - See [HUD-POLICIES.md](HUD-POLICIES.md).

## 5. Changes over time

| Date | Change | Sources | Conf. |
|---|---|---|---|
| by 2018-08 | AoF is live on GGNetwork, with an "All-In or Fold Festival" promotion in September 2018, at 8 big blinds | P9, P10 | high (existence); medium (stack then) |
| about 2019–2020 | Stacks reported as 4–8 bb depending on stake (Omaha was 4 bb then; now 5 bb) | F2, H1 | low |
| 2019 | GG roadmap plans a 4-table limit for regular cash games (AoF coverage unclear) | P16 | low |
| 2019-11 | AoF Bingo added: hole cards mark a bingo board, with a fee per hand | P6, G4 | low–medium |
| about 2020 | NL25: $0.01 rake plus $0.01 jackpot per player per hand, the same as today | F1 | medium |
| 2020-06 | AoF Daily Flipout promotion; stakes then reportedly included $4/$8 | P11 | low–medium |
| 2023-02-22 | AoF launched on GGPoker Ontario. Fees about 0.1 bb per hand, split evenly between rake and jackpot; no Fortune fee yet | P1 | medium |
| January 2023 or 2024 | All-In Fortune replaces AoF Bingo (date conflict, §3.6) | H2, P12, P1 | low (date); high (Bingo gone today: G1 has no Bingo fee) |
| 2025-03-28 | GG revamps the time bank (paid Time Bank Cards); AoF is outside the Time Bank Card system | P2 | medium |
| 2026-01-30 | Ocean Rewards (up to 80% cashback, 8 tiers) replaces Fish Buffet | P3, G3 | medium |
| 2026-10-15 to 2026-10-20 | GG announces a ban on third-party software running with the client, from 2026-12-01 | P13, P14, P15 | medium–high |
| 2026-10-29 | Security & Ecology Policy version 20261029: chart ban (§2.3), hand-history import limits (§7.2), zero tolerance for auxiliary tools | G8 | high |
| 2026-12-05 | Current stakes and fees as in §3.1 | G1, G2, G3 | high |

## 6. AoF Omaha (brief)

- **Stakes and fees.** Per player per hand (G1, G3; high):

  | Stake | Buy-in (bb) | Rake | Jackpot fee | Fortune | Total F (bb) |
  |---|---|---|---|---|---|
  | $0.10/$0.20 | 5 | 0.03 | 0.035 | $0.007 = 0.035 | 0.10 |
  | $0.20/$0.40 | 5 | 0.025 | 0.025 | $0.01 = 0.025 | 0.075 |
  | $0.50/$1 to $5/$10 | 5 | 0.03 | 0.03 | 0.03 | 0.09 |
  | $100/$200 (featured) | 5 | 0.025 | 0.025 | none | 0.05 |

- **Flow.** Blinds are posted and the flop is dealt before anyone acts; the all-in-or-fold
  decision is made on the flop (G4, high). A forum describes check as an option there too
  (F2, low).
- **Jackpot.** A royal flush using two hole cards. It qualifies even if the royal is
  complete on the flop (G1, G6; high).
- **Solvers.** Omaha AoF solvers work per flop (F5).
- **Not modelled:** AoF Sit & Go (G12), with 3 stacks of 80 chips, rising blinds and no
  ante, and Flash Satellites (4-player winner-takes-all at 8 bb, per GG help snippets).

## (a) Model parameters

AoF Hold'em, one row per stake.

- **Players:** 4 at most. Tables can run 3- or 2-handed (frequency unknown).
- **Ante:** 0 at every stake.
- **Fee basis:** fixed per player per hand. There is no percentage and no cap. "No flop no
  drop" does not apply: the fee is charged every hand, folders included.

| Stake | Stack (bb) | SB (bb) | BB | Ante | Players | Rake % / cap | Rake (bb/hand) | NFND | Jackpot fee (bb/hand) | Fortune fee (bb/hand) | F total (bb/hand) | Confidence |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| NL10 ($0.05/$0.10) | 10 | 0.5 | 1 | 0 | 4 | none / none | 0.06 | n/a | 0.07 | 0.07 | 0.20 | high |
| NL25 ($0.10/$0.25) | 8 | 0.4 | 1 | 0 | 4 | none / none | 0.04 | n/a | 0.04 | 0.04 | 0.12 | high |
| NL50 ($0.25/$0.50) | 8 | 0.5 | 1 | 0 | 4 | none / none | 0.04 | n/a | 0.06 | 0.04 | 0.14 | high |
| NL100 ($0.50/$1) | 8 | 0.5 | 1 | 0 | 4 | none / none | 0.05 | n/a | 0.05 | 0.05 | 0.15 | high |
| NL200 ($1/$2) | 8 | 0.5 | 1 | 0 | 4 | none / none | 0.05 | n/a | 0.05 | 0.05 | 0.15 | high |
| NL400 ($2/$4) | 8 | 0.5 | 1 | 0 | 4 | none / none | 0.05 | n/a | 0.05 | 0.05 | 0.15 | high |
| NL1000 ($5/$10) | 8 | 0.5 | 1 | 0 | 4 | none / none | 0.05 | n/a | 0.05 | 0.05 | 0.15 | high |
| NL2000 ($10/$20) | 8 | 0.5 | 1 | 0 | 4 | none / none | 0.05 | n/a | 0.05 | 0.05 | 0.15 | high |
| NL10K ($50/$100, featured) | 10 | 0.5 | 1 | 0 | 4 | none / none | 0.05 | n/a | 0.05 | 0 | 0.10 | high |

Notes for the solver:

- **Strategy.** The baseline equilibrium is the chip-EV (no-rake) equilibrium at the stake's
  stack and SB.
  - Report net EV as chip EV minus F, per seat per hand.
  - The confidence here is high on the arithmetic and high on the fee being charged per
    player per hand; that rests on GG-network FAQs, so confirm it with (b) item 3.
- **Stack symmetry.** Model 8-8-8-8 (or 10-10-10-10). A player may sit with more than the
  buy-in, which only matters in multiway all-ins (side pots). Whether every stack is reset
  to the buy-in each hand depends on the top-up setting; see (b) item 4.
  Confidence: medium.
- **Short tables.** 3-handed and heads-up tables pay the same F per player but need their
  own equilibrium. Confidence: medium.
- **Rewards.** Rewards, not fees, are what change strategy. Inputs from the rewards agent
  and the client:
  - Fortune EV per all-in action.
  - Jackpot payout in bb, times the chance of a straight flush using both hole cards, for
    each hand class, at showdown.
  - Leaderboard value per all-in that reaches showdown.
  - Rakeback, which is a constant.

## (b) Check in the GG client

Each item says what to read and why it matters. The first three carry the most weight.

1. **Lobby → AoF tab → table information**, for the site the owner actually plays on: the
   stakes, buy-ins and SB/BB, and the rake, jackpot and Fortune fee per stake.
   - Confirms §3.1 for his jurisdiction, and whether NL25 still has a 0.4 bb SB.
2. **One AoF Hold'em session downloaded from PokerCraft** (All-in or Fold tab → Game
   History → download; only the last 90 days can be downloaded).
   - Read the hand-id prefix (`#AF`?), the table name (`AFH…`?), and the street markers
     (`*** HOLE CARDS ***` and/or `*** PREFLOP ***`).
   - Read whether SUMMARY carries `Rake | Jackpot | Fortune` fields, and whether `Total pot`
     and `collected` amounts are net of the winner's fee.
   - Read how walks, uncalled jams, top-ups and chip removal are written.
   - Rail's parser cannot be written without this. Send the file to the lead.
3. **Cashier balance history around a few folded hands.**
   - Each fold at NL100 should take $0.15 (rake, jackpot and Fortune), and each hand won
     should be net of the same amount.
   - This proves the per-player, per-hand charge that the whole model rests on.
4. **Table settings: "Remove chips" (manual or automatic above the buy-in) and any auto
   top-up / auto-rebuy to the buy-in.**
   - Check whether a stack can start a hand below the buy-in (for example after folding
     the SB with top-up off), and whether a buy-in below 8 bb is offered.
5. **Opponents' stacks.** How often someone sits with more than the buy-in, and how often
   tables run 2- or 3-handed. This decides whether the 8-8-8-8 baseline is enough.
6. **Action clock.** Seconds per decision, and whether any time bank exists in AoF.
7. **Table limit.** The most AoF tables the client lets him open at once.
8. **Hands per hour.** From PokerCraft sessions: hands ÷ duration, per table.
9. **All-In Fortune.**
   - When he presses All-in to *call*, does the Fortune pot shake? That decides whether
     calls earn the 2% chance.
   - The current Fortune pot at his stake, and the prize list shown when the pot is
     clicked, including the Mega Fortune.
10. **AoF Jackpot.** The amount shown at his stake, and whether it is the whole pool or his
    stake's share (0.10% at NL100).
11. **Bingo.** Confirm there is no Bingo board or Bingo fee any more.
12. **Run It Multiple Times or EV Cashout** offers on AoF all-ins. Expected: none. Neither
    changes EV.
13. **Ocean Rewards.** Do AoF hands count, and is cashback computed on rake only or on all
    AoF fees?
14. **Leaderboard.** The current AoF daily leaderboard: prize pool, points per all-in at
    showdown, and any stake multiplier.
15. **New player at a table.** Must he post a big blind to be dealt in, or wait for the big
    blind? This is minor; it affects only the first hand at a table.

## (c) Leads for the rewards agent

Not chased here; numbers are as found.

- **AoF Jackpot** (G1, G6, G3).
  - Hold'em: a straight flush or better using both hole cards, at showdown. Omaha: a royal
    flush using two hole cards.
  - The payout share of the pool by stake is in §3.1. In bb that is about pool($) × 0.001 at
    every Hold'em stake (×0.0008 at NL25, ×0.0012 at NL50). For Omaha it is about 0.0005–0.00065.
  - Natural8 advertises AoF jackpots of up to $8 million.
  - A 2024 guide says the NL100 jackpot sits around $750 (P8, low).
  - CardsChat regulars report about 10,000–15,000 hands per hit (F3, low).
  - The EV is concentrated in suited hands with a gap of 3 or less, A2s–A5s included. It
    needs P(straight flush using both hole cards | showdown) per hand class.
- **All-In Fortune** (G3, G5, H2).
  - A 2% chance per all-in move; no showdown is needed. Featured tables are excluded.
  - Natural8's table: normal prizes of 3%, 1.5%, 0.6% and 0.3% of the Fortune pot, with
    frequencies of 9,996, 39,984, 149,940 and 799,680 per million hits.
  - A special (Mega) prize of $140 (NL10), $200 (NL25), $400 (NL50) and $1,000, $2,000,
    $4,000, $10,000 and $20,000 from NL100 to NL2000, with a frequency of 400 per million
    hits.
  - So EV per all-in ≈ 0.02 × (0.0042 × Fortune pot + 0.0004 × special prize).
  - Dawnfall's solver uses about 0.1 bb per all-in (F5).
- **Leaderboards.** AoF daily leaderboard: $12K (Natural8 menu), $20,000 (Natural8 page and
  P7, 1 point per all-in that reaches showdown), $25K (G4). The GG.com amount has not been
  checked. CardsChat posters say most of the format's EV is there (F3).
- **Rakeback.** Ocean Rewards: up to 80% cashback over 8 tiers since 2026-01-30 (G3, P3). The
  earlier Fish Buffet paid up to 60% (P7). Whether it applies to rake only or to all AoF
  fees is unknown; see (b) item 13.
- **Bad Beat Jackpot.** Does not apply to AoF (G11).
- **Older AoF promotions**, useful for history only: the 2018 All-In or Fold Festival (P9,
  P10), the 2020 AoF Daily Flipout (P11) and AoF Bingo, now gone (G4).
