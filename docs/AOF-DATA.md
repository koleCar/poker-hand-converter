# All-in or Fold: data contract (`rail-aof/1`)

The solver (`core/rail-aof`), the GTO Wizard converter and the admin page
(`/admin/aof`) exchange two JSON documents: a **table set** (strategies and
EVs for every spot) and a **rewards** summary (what GG's promotions pay over a
number of hands). Both are stored in `public.aof_tables`, readable by admins
only. See [AOF-PLAN.md](AOF-PLAN.md) for the programme.

## Units and positions

- Every amount is in **big blinds (bb)**. Money amounts (rake caps, jackpot
  prizes) are converted with the stake's big blind.
- 4-max, preflop order: `CO`, `BTN`, `SB`, `BB`.
- Hand classes use the chart names: `AA`, `AKs`, `AKo`, `72o` (all 169), the
  same as `CLASS_NAMES` in `packages/ui/charts/model.ts`.

## Spots (node ids)

A node id is the actions taken before the actor, one letter per player in seat
order from `CO`: `J` = all chips in (a jam, or a call of a jam), `F` = fold.

| id | actor | spot |
|---|---|---|
| `` (empty) | CO | first in |
| `F` | BTN | CO folded |
| `J` | BTN | vs CO jam |
| `FF` | SB | CO, BTN folded |
| `FJ` | SB | vs BTN jam |
| `JF` | SB | vs CO jam |
| `JJ` | SB | vs CO jam + BTN call |
| `FFJ` | BB | vs SB jam |
| `FJF` | BB | vs BTN jam |
| `FJJ` | BB | vs BTN jam + SB call |
| `JFF` | BB | vs CO jam |
| `JFJ` | BB | vs CO jam + SB call |
| `JJF` | BB | vs CO jam + BTN call |
| `JJJ` | BB | vs CO jam + BTN call + SB call |

`FFF` is a walk (the big blind wins the small blind) and has no decision.
14 decision nodes in all.

**3-max** (a 4-max table with an empty seat; 15 of the owner's first 28 real
hands were 3-handed): positions `BTN`, `SB`, `BB`, ids counted from `BTN`,
6 decision nodes; `FF` is the walk.

| id | actor | spot |
|---|---|---|
| `` (empty) | BTN | first in |
| `F` | SB | BTN folded |
| `J` | SB | vs BTN jam |
| `FJ` | BB | vs SB jam |
| `JF` | BB | vs BTN jam |
| `JJ` | BB | vs BTN jam + SB call |

A table set holds one table size; `game.players` and `game.positions` say
which, and `nodes` lists that size's nodes.

## Table set

```jsonc
{
  "format": "rail-aof/1",
  "id": "gtow-4max-8bb",            // kebab-case, unique
  "label": "GTOW 4-max 8bb",        // short, for a selector
  "source": "gtow",                 // "gtow" | "solve" | "eval"
  "createdAt": "2026-12-05T12:00:00Z",
  "notes": null,                    // free text: what was assumed
  "jackpotGrid": null,              // or { "base": "rail-4max-8bb-nl100-crab", "poolUsd": 650000 }
  "game": {
    "players": 4,
    "positions": ["CO", "BTN", "SB", "BB"],
    "stackBb": 8, "sbBb": 0.5, "bbBb": 1, "anteBb": 0,
    "stake": { "sb": 0.05, "bb": 0.1, "currency": "USD" },          // or null
    "rake": { "pct": 0.05, "capBb": 1, "noFlopNoDrop": true },       // pot rake, or null (GG AoF: null)
    "jackpotFee": { "pct": 0.01, "capBb": 0.5, "minPotBb": 2 },      // pot fee, or null (GG AoF: null)
    "fees": { "rakeBb": 0.05, "jackpotBb": 0.05, "fortuneBb": 0.05 },// per player per hand dealt, or null
    "rakebackPct": 0.3,                                              // of rake (pot rake + fees.rakeBb), or null
    "bonuses": []                                                    // see below
  },
  "solve": { "iterations": 0, "deals": 0, "exploitabilityBb": 0, "seconds": 0 },  // or null
  "summary": {
    "evBb":       { "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // per hand, net, everything included
    "rakeBb": 0,                                            // whole table, per hand
    "bonusBb":    { "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // part of evBb from bonuses
    "rakebackBb": { "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // part of evBb from rakeback
    "showdownPct": 0,                                       // share of hands with a showdown
    // Optional, for the rewards simulation (per hand, per seat):
    "rakeContribBb": { "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // rake attributed to the seat
    "feeContribBb":  { "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // jackpot fee attributed to the seat
    "sdBb":          { "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // standard deviation of the seat's result
    "allInPct":      { "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // share of hands the seat is all in
    "showdownWinPct":{ "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },  // share of hands the seat wins a showdown
    "allInShowdownPct":{ "CO": 0, "BTN": 0, "SB": 0, "BB": 0 },// share of hands the seat is all in at a showdown (leaderboard points)
    "bonuses": [                                             // per bonus: chance per hand the seat is paid, and its EV
      { "id": "allin-jackpot", "seats": { "CO": { "prob": 0, "evBb": 0 }, "BTN": { "prob": 0, "evBb": 0 }, "SB": { "prob": 0, "evBb": 0 }, "BB": { "prob": 0, "evBb": 0 } } }
    ]
  },
  "nodes": [
    {
      "id": "JF",
      "actor": "SB",
      "reach": 0.12,                // P(the hand reaches this node), over all deals
      "hands": {
        "AA": { "freq": 1, "ev": { "J": 9.1, "F": -0.5 }, "bonus": { "J": 0.01 } }
        // ... all 169 classes
      }
    }
    // ... all 14 nodes, in the table's order
  ]
}
```

- `freq`: probability of `J` (0..1).
- `ev.J`, `ev.F`: the actor's expected **net result for the whole hand**, in bb,
  measured from the start of the hand. So folding is `0` for CO and BTN, `-0.5`
  for SB and `-1` for BB. Conditional on the actor holding that class at this
  node, taking that action, and every player then following this table's
  strategies. Pot rake, pot jackpot fee, rakeback on pot rake and bonuses from
  `game` are included. The fixed per-hand `game.fees` (and rakeback on them)
  are **not**: they shift every action by the same amount, so node EVs stay
  readable (fold = 0 / 0 / -0.5 / -1); `summary.evBb` includes them.
  Always present for all 169 classes, also where a class rarely gets there.
- `bonus.J` (optional): the part of `ev.J` that comes from `game.bonuses`.
- A table set from GTO Wizard (`source: "gtow"`) carries GTOW's frequencies;
  its EVs are converted from GTOW's "fold = 0" convention by adding the
  actor's fold result (`0`, `-0.5` or `-1`).

- `jackpotGrid` (optional): this set is `base` solved again with the AoF
  Jackpot pool at `poolUsd` (the stake's currency), everything else the
  same. `/admin/aof` never offers such a set; with a jackpot entered it
  blends the two grid points around it in place of `base`, so a grid wants
  points close enough for that (`tests/scripts/aof/jackpot-grid.mjs`
  turns solver output into them).

### Bonuses

`game.bonuses` lists the promotions modelled as extra payoffs. Each has an
`id`, a `label`, a `kind` and kind-specific fields; amounts are in bb (an
expected value where the prize itself is random). The solver documents the
kinds it supports in `core/rail-aof/README.md`; the page only shows `label`.

## Rewards

```jsonc
{
  "format": "rail-aof-rewards/1",
  "id": "rewards-nl10",
  "label": "NL10 rewards",
  "createdAt": "2026-12-05T12:00:00Z",
  "notes": null,
  "table": "rail-4max-8bb-nl10",    // the table set whose strategy was played
  "stake": { "sb": 0.05, "bb": 0.1, "currency": "USD" },
  "perHand": {
    "items": [
      { "id": "rakeback", "label": "Rakeback", "evBb": 0.01, "hitProb": null, "avgPayoutBb": null },
      { "id": "allin-jackpot", "label": "All-in Jackpot", "evBb": 0.002, "hitProb": 0.00001, "avgPayoutBb": 200 }
    ],
    "totalBb": 0.012
  },
  "horizons": [
    {
      "hands": 10000,
      "items": { "allin-jackpot": { "mean": 20, "p10": 0, "p50": 0, "p90": 200, "pAny": 0.09 } },
      "total": { "mean": 120, "p10": 80, "p50": 100, "p90": 300 }
    }
  ]
}
```

`horizons[].items[id]` are totals over that many hands in bb; `pAny` is the
chance of at least one hit (null for items paid every hand).

Optional, written by `tests/scripts/aof/rewards.mjs`: `game` (`evBb`, `sdBb`
per hand: the poker result after rake, without rewards) and, per horizon,
`game` and `net` (game + rewards; `net.pPositive` = the chance the whole
thing is ahead after that many hands), each with `mean`, `p10`, `p50`, `p90`.
GG's fixed fees are the item `fees` (a negative `evBb`), so `total` and `net`
include them.

Optional, GG's Ocean Rewards tiers (rakeback depends on the tier; written by
`rewards.mjs`, one entry per tier, Fish to Shark):

```jsonc
"perHand": {
  "items": [ /* as above, the same for every tier */ ],
  "totalBb": -0.078,                       // items + game, without rakeback
  "byTier": [
    { "id": "fish", "label": "Fish",
      "handsToReach": 0,                   // hands a year at this stake that reach the tier
      "rakebackBb": [0.0075, 0.008],       // per hand, low and high estimate
      "netBb": [-0.0705, -0.07] }          // per hand, game + items + rakeback (low, high)
  ]
},
"horizons": [
  { "hands": 1000, "items": {}, "total": {}, "game": {}, "net": {},   // without rakeback
    "tiers": {
      "fish": { "rakeback": { "mean": 7.75, "p10": 7.75, "p50": 7.75, "p90": 7.75 },
                "total": { /* total + rakeback */ },
                "net": { /* net + rakeback, with pPositive */ } } } }
]
```

Rakeback over a horizon is the mid of the tier's range. A page that shows a
rewards document with `byTier` lets the reader pick the tier.

## Storage

`public.aof_tables`: `id text primary key`, `kind text` (`table` or
`rewards`), `label text`, `data jsonb`, `updated_at timestamptz`. Row level
security on; `select` only where `public.is_admin()`; no client writes. Data
goes in with SQL as the service role (an upsert per document).
