# Rail

**A poker tracker, HUD and study suite for macOS and Windows, with a web app on
the same account and the same hands.**

Rail reads hand histories from almost every poker room, turns each hand into one
exact, canonical record (PHF), and builds everything else on that record:

- a **desktop app** that imports your hands while you play, keeps them on your
  computer, draws a **HUD** over your tables where the room allows one, tiles
  your tables, and holds your reports, opponents, analysis, solvers and a
  trainer;
- a **web app** that converts hand histories in the browser, keeps the same
  library, reports and analysis, browses the solver library, runs the Trainer
  and the Learn course, and hosts the community forum.

Both share one account and one database (Supabase). A hand played at the
desktop appears on the web within seconds, and a file uploaded on the web
appears on the desktop.

| | |
| --- | --- |
| Web app (production) | **https://poker-hand-converter.vercel.app** |
| Desktop app | `/download` on the web, or the [GitHub Releases](https://github.com/koleCar/poker-hand-converter/releases) (`app-v*` tags; latest `app-v0.23.0`) |
| User guide (every feature, for a player) | [`docs/GUIDE.md`](docs/GUIDE.md) |
| Product guideline (*what* we build) | [`docs/RAIL_GUIDELINE.md`](docs/RAIL_GUIDELINE.md) |
| Implementation plan (*how* and *in what order*) | [`docs/RAIL-PLAN.md`](docs/RAIL-PLAN.md) |
| Rules for working in this repository | [`CLAUDE.md`](CLAUDE.md) |
| Build history, phase by phase (the previous README) | [`docs/BUILD-HISTORY.md`](docs/BUILD-HISTORY.md) |

> **Status (2026-12-08).** Rail is in **early access**: the Free and Pro plans
> and Stripe billing are built, but enforcement is off, so every account can
> use every feature. The desktop app ships auto-updating releases for macOS
> and Windows (updater-signed; Apple notarisation and Windows code signing are
> still to come, so the first launch needs "Open Anyway" / "Run anyway"). The
> web app is live on `main`. The HUD is complete and tested on the table
> simulator; each real poker client needs its table windows captured in
> `config/sites.json` first (Winamax has been).

---

## Contents

1. [What Rail is for](#1-what-rail-is-for)
2. [Principles](#2-principles)
3. [The desktop app](#3-the-desktop-app)
4. [The web app](#4-the-web-app)
5. [How it fits together](#5-how-it-fits-together)
6. [Rooms, games and HUD policy](#6-rooms-games-and-hud-policy)
7. [Plans and billing](#7-plans-and-billing)
8. [Repository layout](#8-repository-layout)
9. [Getting started](#9-getting-started)
10. [Tests and CI](#10-tests-and-ci)
11. [Releases and deployment](#11-releases-and-deployment)
12. [Working in this repository](#12-working-in-this-repository)
13. [Documentation index](#13-documentation-index)

---

## 1. What Rail is for

Rail is a **study and tracking tool**. It combines what players otherwise buy
as four or five separate products:

| Need | Where it lives in Rail |
| --- | --- |
| Track every hand automatically | Desktop watcher + local store, synced to the account |
| See opponents' tendencies at the table | HUD (desktop), only on rooms that allow it |
| Know your results and where they come from | Live, Hands, Reports, Players |
| Find and fix leaks | Analysis (Analytics, Top leaks, multiway, bomb pots) |
| Study GTO | Solver (library, nodelocks, custom spots, 3-way flops) |
| Practise | Trainer (spots from your own leaks, or any street) |
| Learn from zero | Learn course (web) |
| Discuss hands | Forum, share links, embeds (web) |
| Play All-in or Fold profitably | AoF section (equilibrium tables + own-hand tracker) |
| Manage many tables | Table tiling, hotkeys, RNG box (desktop) |

Rail **never helps during play**. While a poker table is open, the desktop app
hides Analysis, Solver, Trainer and AoF, and any pot-odds or chart help inside
other screens (rule A10). The HUD shows opponents' statistics only, and only on
rooms whose rules allow a HUD.

---

## 2. Principles

| Principle | What it means in practice |
| --- | --- |
| **Works immediately** | After install Rail finds the hand-history folders itself; three steps to the first imported hand. |
| **Speed is a feature** | The HUD updates within a second of a hand ending; reports open instantly on large databases. |
| **Local-first** | The desktop app works offline; sync to Supabase runs in the background. |
| **One source of logic** | Parsing, statistics and equity live in the Rust core, used natively by the app and as WebAssembly by the web. |
| **Refuse when unsure** | A hand that cannot be read exactly is refused with a machine-readable reason and shown to the user. Never guessed, never silently dropped. |
| **Room rules first** | Compliance mode is on by default and cannot be overridden: HUD, tiling and RNG follow each room's published policy. |
| **The web follows the app** | Hands, Reports, Analysis and the Solver library change in the app first; the web mirrors them ([`docs/WEB-PARITY.md`](docs/WEB-PARITY.md)). |
| **No synthetic fixtures** | Every test hand is a real export; generated data only for labelled benchmarks. |

Performance targets (guideline §1), held by CI and the nightly benchmark:

| Measure | Target |
| --- | --- |
| Install to first HUD | < 5 min |
| HUD delay after a hand ends | < 1 s (measured p95 ≈ 0.52 s on twelve tables) |
| Local import of old hands | ≥ 5,000 hands/s (≈ 10,000 on an M2 Pro) |
| Opening a report over 1 million hands | < 1 s |
| Tables with a HUD and no slowdown | ≥ 12 |

---

## 3. The desktop app

Tauri 2 (Rust) + React + TypeScript in [`app/`](app/README.md), for macOS
(universal, macOS 11+) and Windows (x64). It runs in the tray / menu bar,
starts at login if you want, keeps one instance, and updates itself.

### 3.1 Sidebar and global controls

- **Search…** (Cmd/Ctrl + K): the command palette. Jump to a hand by number, a
  player, a screen, a report breakdown, a saved filter or a Settings section;
  run commands (pause import, sync now, theme, density, language).
- **Cash | Tournaments** switch: the one kind of game every screen shows.
- Cmd/Ctrl + 1–9 jumps to a screen; Cmd/Ctrl + B collapses the sidebar.
- A nodelock "solving" indicator, the update card ("Rail X is available" →
  Update → Install and restart), **Feedback** (bug / feature / question, up to
  three screenshots), and the account footer.
- English and Croatian (Hrvatski), every string, the tray included.

### 3.2 Screens

| Screen | What you do there |
| --- | --- |
| **Live** | The session being played (a 30-minute break ends it): status pill, session graph in bb, money or chips (winnings, all-in EV, showdown, non-showdown), statistics tiles against their targets, the session's hands. Offline: the last session, with "Open in Reports". |
| **Hands** | The full hand list over the local store, virtualised (a page in ~1 ms at 500k hands). Filter groups: Quick filters, Positions, Preflop action, Streets & line, Hero hand, Board & texture, Players, Stacks, Room & stakes, Date & time, Result & EV, Bet sizing, Hand strength, Tournament, Notes & tags; saved filters (synced with the web). Multi-select to replay, tag, export to `.txt` or delete. A hand opens in the **Replayer** window (action log, hand info, keyboard, tags, notes, **Share hand** → public link or "Post to the forum"). |
| **Reports** | Results and all-in EV over time, every statistic with its reliability, and breakdowns by Position, Stakes, Table size, Room, Game, Pot type, Stack depth, Players, Street reached and Starting hands (13×13). Mixed currencies are converted at the ECB daily rate. Custom statistics appear here too. |
| **Players** | Opponents of rooms that print screen names: profile ("Their statistics", breakdown by position, stakes, table size, game), colour tag, labels and note (the HUD can show them), "hands with this player". |
| **Analysis** | Your decisions graded by a background analysis (pause / resume). Tabs: **Analytics** (Overview, Streets, All stats, Pool — your statistics against their targets, with the cost of each leak), **Top leaks**, **Multiway**, **Bomb pots**. Any hand opens with its decision-by-decision grades. |
| **Solver** | **Library**: the clean GTO solve — preflop charts seat by seat (GTO Wizard sets), every library flop's strategy, turn and river solved on the spot. **My nodelocks**: lock a node in the library and re-solve on this computer, kept as a tree. **Custom**: your own spot (ranges, pot, stacks, every bet size) solved locally; save and open `.railsolve` files. **Multiway**: three-way flops solved locally. |
| **Trainer** | "What to practise": **For you** (spots from your own leaks, costliest first), **Preflop**, **Flop**, **Turn**, **River**. One spot or a whole hand, timebank, 1–4 tables, one action or a frequency mix; every answer graded with the strategy for the hand; review history. Sessions (name + settings) live in the account; answers stay on the device. |
| **HUD** | Status, "Panels locked", and two views. **Editor**: designs for Cash / Tournament / Spin from presets or your own, a panel grid built by dragging statistics in, colour thresholds, popup contents, your tags and labels, live preview drawn by the HUD's own renderer under each room's rules. **At the tables**: which design each game gets and where the HUD may run, with each room's policy and date. |
| **Tables** | Table tiling (free on every plan): on/off, Auto grid or your own layouts drawn on your displays to scale, rules that switch layout by table count, per-room permission, hotkeys (re-tile, next / previous layout, tiling on/off, roll the RNG, show / hide the RNG box). |
| **Import** | Choose files, a folder or drag and drop: a one-off import (subfolders included, duplicates skipped). Shows new hands, hands already in Rail, AoF hands (kept apart), refused hands and unrecognised files. |
| **All-in or Fold** | GG's All-in or Fold, for admin-approved Pro accounts: **Tables** (MCCFR equilibrium push/fold tables with rake, fees and promotions), and the tracker over your own AoF hands — **Pool**, **Adjust**, **Me**; spot matrix for 4-max and 3-handed, Fortune wins, replayer. Fed by PokerCraft downloads. |
| **Settings** | **Account** (sign in through the browser, public name set once, Plan and usage, Sync now / Pause, Your data: export and delete), **Hand histories** (watched folders, per-room override, refused hands), **Your statistics** (custom counters + formulas with a live preview on your last 5,000 hands), **Appearance** (theme, density, language), **Startup**, **RNG** (floating 1–100 box), **All-in or Fold** (Ocean Rewards tier), **About**, **Danger zone** (delete all hands, delete account). |

First launch opens the **setup** screen: the rooms' folders Rail found on this
computer (file counts, newest file), confirmed with "Import everything" or
"Only new hands". **Refused hands** lists every refused hand with its reason
and raw text, and "Try again after an update".

Extra windows: the **Replayer**, the **HUD popup** (Preflop / Flop / Turn /
River statistics and a note; opens without taking the keyboard from the
table) and the **RNG box**.

### 3.3 What runs in the background

| Service | Crate / module |
| --- | --- |
| Folder watcher (FSEvents / ReadDirectoryChangesW / inotify + 60 s rescan, network folders polled), incremental reads from stored offsets | `core/rail-watch` |
| Import pool (physical cores − 1), live files first, batches of 500 | `core/rail-watch`, `core/rail-store` |
| Local SQLite store `rail.db` (WAL): hands as compressed PHF, statistics rollups, hand list, notes, tags, analysis, outbox | `core/rail-store` |
| Statistics pass: rebuilds after a definition change, computes all-in EV, targeted recompute | `core/rail-stats`, `core/rail-equity` |
| Sign-in through the system browser (`rail://auth/callback`, refresh token in the OS keychain) | `core/rail-sync::auth` |
| Sync worker: outbox → `ingest_hands`, pull of the account's other hands, tags / notes / saved filters / HUD layouts both ways | `core/rail-sync` |
| Plan check with 14-day offline grace; remote room-policy list (stricter only) | `rail-sync::entitlements`, `rail-sync::policy` |
| HUD supervisor: starts the `rail-hud` sidecar, health-checks every 2 s, restarts with backoff | `app/src-tauri`, `hud/rail-hud-ipc` |
| Native solver threads for nodelock, custom and multiway solves | `core/rail-solver` |
| AoF solver and the "Adjust" job | `core/rail-aof` |
| Global hotkeys, tiling, RNG box, ECB exchange rates, updater, feedback | `app/src-tauri` |

The analysis and the Trainer run in Web Workers in the app's window, over the
same TypeScript library the web uses.

### 3.4 The HUD

`hud/rail-hud` is a **separate process** (a Tauri sidecar), so a stalled UI
never freezes overlays on live tables and vice versa. It talks to the app over
a Unix socket / named pipe only the user can open (per-process token, mutual
HMAC handshake), reads the store read-only, and attaches only to rooms whose
policy is `allowed`.

| Task | Windows | macOS |
| --- | --- | --- |
| Find tables | `EnumWindows`, titles and process names | `CGWindowList` for bounds, Accessibility API for titles |
| Overlay | layered, no-activate, click-through window owned by the table (Direct2D) | non-activating transparent `NSPanel` above the table (Core Graphics) |
| Follow moves and resizes | `SetWinEventHook` | `AXObserver` notifications |
| Permissions | none | Accessibility only — never Screen Recording or Input Monitoring |

Panels show 4–6 statistics per seat coloured by band and dimmed while the
sample is small; a click opens the popup. Each room's restrictions (e.g.
PokerStars: own hands only, numeric statistics, at most two colour thresholds,
no labels) are enforced by the editor *and* the renderer. The HUD is developed
against the **table simulator** (`hud/rail-hud-sim`), which opens windows
titled like real tables and writes real corpus hands at play speed — on any
machine and in CI. Details: [`hud/README.md`](hud/README.md).

---

## 4. The web app

Next.js 15 (App Router) + React 19 in [`web/`](web/README.md), deployed on
Vercel from `main`. Signed-out visitors get the forum, converter, solver
library, charts and Learn; an account adds the library and everything built
on it. Below 900 px a bottom tab bar replaces the top tabs (Forum, Hands,
Reports, Analysis + More; or Forum, Convert, Solver + More without a library).

Top tabs: **Forum · Convert · Hands · Reports · Players · Analysis · Solver ·
Trainer · AoF · Get the app**.

| Area | Routes | What it does |
| --- | --- | --- |
| **Forum (home)** | `/`, `/f/[board]`, `/f/[board]/[publicId]/[[...slug]]`, `/submit`, `/submit/preview`, `/p/[publicId]`, `/u/[username]`, `/search`, `/saved`, `/notifications`, `/mod`, `feed.xml` | Boards and threads, posts with attached hands, votes, polls, comments, public profiles, full-text search, bookmarks, notifications, moderation queue, RSS. |
| **Convert** | `/convert`, `/convert/manual` | Drop files, a folder or a zip, or paste text. Parsing runs **in the browser** (Rust core as WASM in a Web Worker), with zero server requests until you save. Desktop-sized drops stream, save while converting and resume. Refused hands are listed with the reason. Manual entry builds a hand action by action. A service worker keeps the converter working offline. |
| **Hands** | `/hands` | The app's Hands screen from `@rail/ui`: filters, saved filters, tags and notes (two-way sync with the app), replayer, multi-select, hand deletion. Hands synced from the desktop arrive live (Realtime). |
| **Reports** | `/reports?tab=` | The app's Reports screen: graph in bb or money, every statistic with reliability, the same breakdown tabs, currency conversion. |
| **Players** | `/players` | Opponent profiles and notes (Pro). |
| **Analysis** | `/analysis/stats[/stat]`, `/analysis/leaks`, `/analysis/multiway`, `/analysis/bomb`, `/analysis/h/[handId]`, `/analysis/hand?key=`, `/analysis/charts`, `/analysis/learn[/concept]` | Analytics (statistics against targets, drill-down per statistic, pool), top leaks, multiway and bomb pots, one hand's graded decisions next to the solver library, the public preflop chart browser and concept library. |
| **Solver** | `/solver` | The flop library, one decision at a time (public). Free and signed-out visitors open 3 distinct flops a day. No nodelocks on the web — those are desktop-only. |
| **Trainer** | `/trainer`, `/trainer/plan` | Spots on a table, drills of your own mistakes, the weekly study plan (Pro). |
| **Learn** | `/learn`, `/learn/[lesson]`, `/learn/placement`, `/learn/review`, `/learn/reference/[page]` | The course: preflop → flop by situation → turn → river → exploits; checkpoints graded by Rail's engine, a placement test, spaced-repetition review and a daily five-minute dose. |
| **AoF** | `/aof` | All-in or Fold: Tables, and the Pool / Adjust / Me tracker over the account's AoF hands (admin-approved Pro accounts). |
| **Sharing** | `/h/[slug]`, `/embed/h/[slug]`, `/embed/p/[publicId]`, `/og/*`, `/api/oembed` | Share links (names hidden unless the owner allows), iframe embeds, Open Graph images, oEmbed for the site's own links. |
| **Account** | `/settings`, `/settings/delete-account`, `/pricing`, `/billing/success`, `/billing/cancel` | Language, username (set once), plan panel, password, full data export, account deletion; Free vs Pro and Stripe Checkout. |
| **Desktop** | `/download`, `/download/[platform]`, `/auth/desktop` | The app's download page (installers from GitHub Releases) and the browser half of the desktop sign-in. |
| **Admin** | `/admin`, `/admin/users/[id]`, `/admin/reports`, `/admin/waitlist`, `/admin/aof` | Users (search, plan / Pro-until date, AoF access, username, role, ban), feedback reports, Pro waitlist, AoF tables. The database decides who is an admin. |
| **Legal** | `/terms`, `/privacy`, `/takedown` | Draft terms and privacy policy (English and Croatian, not yet in force), takedown requests. |
| **Workers** | `/api/derive`, `/api/derive/cron` | Process the derive queue (statistics, facts, pool rows) for the caller or for every account. |

Sign-in and sign-up are one dialog (email + password, Cloudflare Turnstile,
Google when enabled) opened from anywhere; `/auth/callback` finishes email
confirmations, resets and OAuth. Old addresses (`/library`, `/stats`,
`/upload`, …) redirect in `next.config.ts`. Full reference:
[`docs/WEB.md`](docs/WEB.md).

---

## 5. How it fits together

```mermaid
flowchart LR
  subgraph Desktop["Desktop app · macOS and Windows (Tauri 2)"]
    FW["rail-watch<br/>folders"] --> CORE["rail-core<br/>decode · detect · parse · validate"]
    CORE --> STATS["rail-stats + rail-equity"]
    STATS --> LDB[("rail-store<br/>SQLite, WAL")]
    LDB --> UI["App UI<br/>React + @rail/ui"]
    LDB -. read-only .-> HUD["rail-hud<br/>separate process"]
    FW -. "hand imported (IPC)" .-> HUD
    LDB --> SYNC["rail-sync<br/>outbox, pull"]
    UI --> SOLVE["rail-solver · rail-aof<br/>local solves"]
  end
  subgraph SB["Supabase (EU)"]
    PG[("Postgres 17 + RLS")]
    ST["Storage<br/>flop-library · feedback"]
    AU["Auth + Realtime"]
    EF["Edge Functions<br/>billing · handoff · feedback · delete"]
  end
  SYNC -- "ingest_hands / hands_since" --> PG
  WEB["Web app · Next.js on Vercel<br/>rail-core as WASM in a worker"] <--> SB
  STRIPE["Stripe Billing + Tax"] <--> EF
```

Rules that hold the picture together:

1. **Only the Rust core reads a hand-history file.** Everything downstream —
   store, statistics, HUD, replayer, web — works on the normalised hand (PHF,
   [`docs/PHF-SPEC.md`](docs/PHF-SPEC.md)).
2. **The HUD reads only the local database.** Supabase connects the app and
   the web; it is never on the HUD's path.
3. **The HUD is its own process.**
4. **Every client query runs as the signed-in user under RLS.** There is no
   service-role key in the app or the web; only Edge Functions use it.
5. **The database is the real plan gate** (`my_entitlements()`,
   `require_entitlement`, SQLSTATE `PT402`); the UI only mirrors it.
6. **Statistics are data.** Displayed statistics, analytics targets and stack
   buckets are JSON in `config/stats/`, evaluated identically in Rust and
   TypeScript.

### 5.1 The Rust workspace

| Crate | Purpose |
| --- | --- |
| `core/rail-core` | Decoding (UTF-8 / UTF-16 / Windows-1252), room detection, the 19 parsers, the PHF model, validation, serializer, anonymiser; the `rail-convert` binary |
| `core/rail-core-wasm` | WebAssembly build of `rail-core` for the web and the TypeScript tests |
| `core/rail-stats` | Per-seat counters, rollups, displayed statistics, reliability (Wilson intervals), custom-statistic predicates |
| `core/rail-equity` | All-in EV: exact Hold'em enumeration, seeded Monte Carlo for Omaha preflop |
| `core/rail-solver` | Native flop solver (DCFR, frozen nodes) for nodelocks, custom and multiway solves |
| `core/rail-aof` | All-in or Fold push/fold solver and evaluator (MCCFR tables, rake, fees, promotions) |
| `core/rail-store` | The app's SQLite store ([`SCHEMA.md`](core/rail-store/SCHEMA.md)) |
| `core/rail-watch` | Folder discovery, watching, incremental import |
| `core/rail-sync` | Desktop account, sync worker and pull, entitlements, room policy, flop-library files |
| `core/rail-config` | `config/sites.json` and `config/stats/` loader and validator |
| `hud/rail-hud` | HUD overlays, table finding, compliance, tiling |
| `hud/rail-hud-ipc` | App ↔ HUD protocol, framing, authentication, supervision |
| `hud/rail-hud-sim` | Table simulator for watcher and HUD tests |
| `app/src-tauri` (`rail-app`) | The Tauri shell: ~220 commands, windows, tray, services |

### 5.2 TypeScript side

- `web/src/lib/` — the pure library (no framework imports): PHF, the
  TypeScript parsers (the oracle and the converter's fallback), statistics,
  equity, the solver, analysis, Learn, hand facts. The app imports the same
  library for its analysis and Trainer workers.
- `packages/ui/` (`@rail/ui`) — design tokens and shared screens (Hands,
  Reports, Players, Analysis, AoF, replayer, charts, dialogs, command palette)
  rendered by both the web and the app.

### 5.3 Supabase

[`supabase/`](supabase/README.md): Postgres 17 in the EU, 123 migrations, 88
pgTAP test files, seven Edge Functions:

| Function | Purpose |
| --- | --- |
| `desktop-handoff` | One-time desktop sign-in token, encrypted to the app's key |
| `billing-checkout` | Prices; consents; Stripe Checkout session with Stripe Tax |
| `billing-portal` | Stripe Customer Portal session |
| `billing-webhook` | Applies Stripe subscription events (signature-verified) |
| `billing-cancel` | Cancels an account's subscriptions (service role only) |
| `account-delete` | Resumable account deletion |
| `feedback` | Bug reports / feature requests / questions with screenshots, rate-limited |

Main table groups: hands and the derive queue; `hand_stats` / `hand_stats_ev`
and report rollups; hand facts for filters; tags, notes and saved filters
(synced with the app); analysis, grades, leaks, study plan, session review,
charts, ICM; Trainer sessions; Learn progress and review cards; forum
(profiles, boards, posts, comments, votes, polls, notifications, moderation);
shares and published hands; desktop sign-in, ingest, pull, arrivals, HUD
layouts and tiling; plans, billing, consents and the Pro waitlist; data export
and deletion; feedback and admin; ECB `fx_rates`; AoF tables, access, hands
and Fortune. Storage buckets: `flop-library` (public, solved flops),
`feedback`, `hand-uploads` (legacy opt-in originals). `pg_cron` runs forum
recounts, rate-limit sweeps, deletion workers and the daily ECB rate fetch.

Schema, RLS, threat model and how migrations are applied:
[`docs/DATABASE.md`](docs/DATABASE.md). Migrations reach production only
through a promotion to `main`, never from `prestaging`.

---

## 6. Rooms, games and HUD policy

**19 parsers**, all in Rust (and in TypeScript as the oracle), plus Rail's own
text format:

| Room or network | HUD |
| --- | --- |
| PokerStars | allowed, with restrictions (own hands only, numeric statistics, ≤ 2 colour thresholds, no labels, no card-split statistics) |
| Winamax | allowed |
| Americas Cardroom (WPN) | allowed, with restrictions (own hands only, nothing from the hand in play, panels off ACR's graphics) |
| GGPoker | prohibited (hands imported from downloads; AoF via PokerCraft) |
| 888poker, iPoker network, Chico network (BetOnline, PayNoRake, ActionPoker, Gear, Tiger Gaming, SportsBetting) | unknown → treated as prohibited |
| partypoker, CoinPoker, Unibet Poker | prohibited |
| Ignition / Bovada / Bodog | no (anonymous tables) |
| WePlay | unknown → treated as prohibited |
| PokerBros | no desktop client |
| MicroGaming, Full Tilt, Ongame, Entraction, Run It Once | closed — import only |

Each policy is quoted from the room's own page and dated in
[`docs/research/HUD-POLICIES.md`](docs/research/HUD-POLICIES.md) and carried
in [`config/sites.json`](config/sites.json), together with hand-history
paths, table-window patterns, and tiling and RNG policy. Unknown counts as
prohibited; the release checklist fails when a policy check is too old, and
the app takes a stricter list from the web between releases.

**Games:** Hold'em, Omaha (4, 5 and 6 cards, Hi/Lo), Short Deck; NL, PL, FL;
cash and fast-fold pools (Zoom, Rush & Cash, …), MTT with bounties / PKO, SNG,
Spin; antes of every kind, straddles, button blinds; bomb pots (double board
included); run it twice; heads-up to 9-max. Stud, razz and draw are modelled
but refused by name. Formats Rail cannot read yet are logged (anonymised,
with consent) in [`docs/unsupported-formats.md`](docs/unsupported-formats.md).

---

## 7. Plans and billing

| | Free | Pro |
| --- | --- | --- |
| Converter, replayer, sharing, forum, preflop charts | ✓ | ✓ |
| Results graph and basic statistics | ✓ | ✓ |
| Table tiling and RNG box (desktop) | ✓ | ✓ |
| Hands stored on the server | 10,000 | unlimited |
| Hands saved per day (web + desktop) | 500 | unlimited |
| Solver library flops per day | 3 | unlimited |
| Desktop sync | ✓ | ✓ |
| HUD, full reports and Players | — | ✓ |
| Analysis and Trainer | — | ✓ |
| Learn (recorded progress, review cards) | — | ✓ |
| Nodelock | — | ✓ |

Pro costs **USD 25 a month, 119 every 6 months, 199 a year**, VAT included,
through Stripe Billing and Stripe Tax. Enforcement is a single switch
(`billing_settings.enforcement_enabled`), **off** today; until Stripe is
connected, "Upgrade" opens a Pro waitlist. The desktop keeps Pro for 14 days
offline. Owner's guide: [`docs/BILLING.md`](docs/BILLING.md).

---

## 8. Repository layout

| Path | Contents |
| --- | --- |
| `core/` | The Rust core crates ([`core/README.md`](core/README.md)) |
| `hud/` | HUD process, IPC and table simulator ([`hud/README.md`](hud/README.md)) |
| `app/` | Desktop app: `src-tauri/` (Rust) and `src/` (React) ([`app/README.md`](app/README.md)) |
| `web/` | Next.js web app; Vercel's root directory ([`web/README.md`](web/README.md)) |
| `packages/ui/` | Shared UI package `@rail/ui` ([`packages/ui/README.md`](packages/ui/README.md)) |
| `supabase/` | Migrations, Edge Functions, pgTAP tests ([`supabase/README.md`](supabase/README.md)) |
| `config/` | `sites.json` + schema, `stats/` (standard statistics, analytics catalogue, stack buckets), `hud/presets.json` |
| `tests/` | Vitest harness over the real corpus, goldens, parity, benchmarks ([`tests/README.md`](tests/README.md)) |
| `testdata/` | Goldens the Rust crates must match byte for byte (`golden`, `golden-stats`, `golden-ev`, `golden-facts`, `golden-analytics`, `aof-tracker`) |
| `fixtures/samples/`, `gg-hh/`, `weplay-hh/`, `tests/test/fixtures/` | The real hand-history corpus (marked binary in `.gitattributes`) |
| `tutorials/` | Remotion tutorial videos, one per feature, from real screenshots |
| `docs/` | Guideline, plan, user guide, specs, research, legal drafts |

There are no npm workspaces at the root: each JavaScript folder has its own
`package.json`, and `web/` and `app/` depend on `packages/ui` through
`file:` links.

---

## 9. Getting started

Prerequisites: **Node 22**, **Rust 1.99.0** (pinned in `rust-toolchain.toml`;
rustup installs it on the first `cargo` call), and for database work the
**Supabase CLI** with Docker.

### Web

```bash
cd web
npm install
cp .env.example .env.local   # Supabase URL and anon key; optional
npm run dev                  # http://localhost:3000
```

Without `.env.local` the web runs as an offline converter and says so.
Environment variables (names only): `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SITE_URL`,
`NEXT_PUBLIC_AUTH_GOOGLE`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`,
`NEXT_PUBLIC_APP_RELEASES_URL`, `NEXT_PUBLIC_FULL_SOLVE_BASE`; server only:
`CRON_SECRET`, `DERIVE_WORKER_JWT`.

### Desktop app

```bash
cd app
npm install
npm run tauri dev              # Vite on :1420 + the Rust shell, both reloading
npm run dev                    # the window alone in a browser, without Rust
RAIL_HUD=off npm run tauri dev # without the HUD
cargo build -p rail-hud        # put the HUD next to the dev binary
npm run hud:sidecar && npm run tauri -- build --config src-tauri/tauri.hud.conf.json
```

Sign-in targets are compiled in: `RAIL_SUPABASE_URL` and `RAIL_WEB_URL`
default to production; `RAIL_SUPABASE_ANON_KEY` has no default, and a build
without it runs offline with sign-in unavailable. Settings, logs and the store
live under the identifier `app.rail.desktop` (paths in Settings → About).

### Shared UI

```bash
cd packages/ui && npm ci
npm run lint && npm run lint:css && npm run typecheck
```

### Local Supabase

```bash
supabase start          # Postgres 54322, API 54321, Studio 54323, Inbucket 54324
supabase test db        # pgTAP
```

After a migration, regenerate `web/src/lib/db/database.types.ts`.

### Table simulator and HUD

```bash
cargo run -p rail-hud-sim -- --help
```

The simulator, the HUD process and the twelve-table kit are described in
[`hud/README.md`](hud/README.md) and
[`docs/research/REAL-CLIENT-CHECK.md`](docs/research/REAL-CLIENT-CHECK.md).

---

## 10. Tests and CI

**The oracle.** The TypeScript pipeline writes golden output for every corpus
file (`npm run golden:emit` in `tests/`); the Rust core, natively on three
operating systems and as WebAssembly, must reproduce it exactly, and so must
statistics, EV, hand facts and analytics. A change to a parser, statistic or
EV changes the goldens: commit `testdata/` with it.

Local checks before pushing (from [`CLAUDE.md`](CLAUDE.md)):

| You touched | Run |
| --- | --- |
| `tests/`, `web/src/lib` parsers, stats, equity | `npm test` in `tests/`; `npm run golden:emit` if output changed |
| `web/` | `npm run lint && npm run lint:css && npx tsc -b` |
| `packages/ui/` | its lint + typecheck, then `npx tsc -b` in `web/` and `npm run typecheck` in `app/` |
| `app/` frontend | `npm run lint && npm run lint:css && npm run typecheck` |
| Rust | `cargo fmt --all --check`, `cargo clippy -p <crate> --all-targets --locked -- -D warnings`, `cargo test -p <crate> --locked` |
| `supabase/migrations` | `supabase db start`, `supabase test db`, regenerate types, check for duplicate timestamps |
| `tutorials/` | `npm run typecheck` |

GitHub Actions:

| Workflow | When | What |
| --- | --- | --- |
| `ci.yml` | PRs into `staging` / `main`, pushes to `main` | Corpus tests + golden-fresh, web lint/typecheck/build, shared UI, tutorials, Rust core and desktop app on Linux / macOS / Windows, import benchmark, WASM shadow mode, migrations + pgTAP + generated types, web/app parity, Edge Functions (Deno), fixture bytes unchanged |
| `perf-nightly.yml` | nightly, manual, labelled PR | One-million-hand store: import speed, HUD delay, report times |
| `release-checklist.yml` | manual, or from `release.yml` | Fails when a room's HUD / tiling / RNG policy check is too old |
| `release.yml` | `app-v*` tag or manual | Builds and publishes the desktop release |

---

## 11. Releases and deployment

- **Web:** Vercel builds `web/` from `main` on every push (production).
  `staging` and `prestaging` do not deploy (`web/vercel.json`).
- **Desktop:** `release.yml` (`gh workflow run release.yml --ref main -f
  version=X.Y.Z`) runs the policy checklist and builds a **macOS universal**
  `Rail-macOS.dmg` + updater archive and a **Windows x64** NSIS
  `Rail-Windows-Setup.exe`, both with the HUD sidecar and signed for the updater
  (not yet notarised or code-signed); it publishes a GitHub Release with `SHA256SUMS.txt` and
  `latest.json`. The app checks `latest.json`, verifies the signature and
  installs. The web's `/download/[platform]` redirects to the newest
  installer.
- **Database:** migrations are applied to production when `staging` is
  promoted to `main` ([`docs/DATABASE.md`](docs/DATABASE.md)).

---

## 12. Working in this repository

```
your work ──push, no CI──▶ prestaging ──batch PR, full CI──▶ staging ──owner's go-ahead──▶ main
```

- Work in your own worktree cut from `origin/prestaging`; other sessions use
  the main checkout at the same time.
- Run the local checks for what you touched, then rebase and push to
  `prestaging`. Never force-push it.
- `staging` moves only by a batch PR from a snapshot of `prestaging`, when the
  owner asks, merged only when every check is green (`--merge`, never squash).
- `main` moves only on the owner's word in the current conversation.

Load-bearing rules (each with a lint rule or test behind it):

- A new room is a parser + golden tests + a `config/sites.json` entry, in the
  same change.
- A new statistic is a definition in `config/stats/`, not code.
- Database changes only through migrations in `supabase/`.
- The pure layer (`web/src/lib/{phf,parsers,replay,cards,format,stats}`) never
  imports `next/*`, `server-only` or `process.env`.
- Never normalise the fixture trees (CRLF, UTF-16 LE and Windows-1252 bytes
  must survive).
- CSS Modules and design tokens; no raw hex outside the token layer.
- Every user-facing string goes through i18n (English and Croatian).
- Server code resolves identity with `getUser()`, never `getSession()`.
- Hand-analysis help never appears while a table is open (A10).

Full rules: [`CLAUDE.md`](CLAUDE.md).

---

## 13. Documentation index

| Question | Document |
| --- | --- |
| How does each feature work for a player? | [`docs/GUIDE.md`](docs/GUIDE.md) |
| What are we building and why? | [`docs/RAIL_GUIDELINE.md`](docs/RAIL_GUIDELINE.md) |
| In what order, and what is still undecided? | [`docs/RAIL-PLAN.md`](docs/RAIL-PLAN.md) |
| How was each phase built (R0–R6, step by step)? | [`docs/BUILD-HISTORY.md`](docs/BUILD-HISTORY.md) |
| How does each part work inside? | [`core/`](core/README.md), [`app/`](app/README.md), [`hud/`](hud/README.md), [`web/`](web/README.md), [`packages/ui/`](packages/ui/README.md), [`supabase/`](supabase/README.md), [`tests/`](tests/README.md) |
| The web app in detail | [`docs/WEB.md`](docs/WEB.md), [`docs/WEB-PARITY.md`](docs/WEB-PARITY.md) |
| What is a hand? How do I write a parser? | [`docs/PHF-SPEC.md`](docs/PHF-SPEC.md) |
| What does each statistic mean? | [`docs/STATS-SPEC.md`](docs/STATS-SPEC.md) |
| Schema, RLS, threat model, migrations | [`docs/DATABASE.md`](docs/DATABASE.md) |
| Hand analysis and grading | [`docs/ANALYSIS-PLAN.md`](docs/ANALYSIS-PLAN.md) |
| Analytics (statistics against targets) | [`docs/ANALYTICS.md`](docs/ANALYTICS.md) |
| Field pool and derive queue | [`docs/POOL.md`](docs/POOL.md) |
| Trainer | [`docs/TRAINER.md`](docs/TRAINER.md) |
| Learn course | [`docs/LEARN-PLAN.md`](docs/LEARN-PLAN.md) |
| Preflop charts | [`docs/CHARTS.md`](docs/CHARTS.md), [`docs/PREFLOP-PLAN.md`](docs/PREFLOP-PLAN.md) |
| Nodelock, custom solver, multiway solver | [`docs/NODELOCK.md`](docs/NODELOCK.md), [`docs/CUSTOM-SOLVER.md`](docs/CUSTOM-SOLVER.md), [`docs/MULTIWAY.md`](docs/MULTIWAY.md) |
| All-in or Fold | [`docs/AOF-PLAN.md`](docs/AOF-PLAN.md), [`docs/AOF-DATA.md`](docs/AOF-DATA.md), [`docs/AOF-TRACKER.md`](docs/AOF-TRACKER.md), [`docs/AOF-SYNC.md`](docs/AOF-SYNC.md) |
| Billing and plans | [`docs/BILLING.md`](docs/BILLING.md) |
| Pool-wide data analysis (plan) | [`docs/MDA-PLAN.md`](docs/MDA-PLAN.md) |
| Formats we cannot read yet | [`docs/unsupported-formats.md`](docs/unsupported-formats.md) |
| Room formats, coverage, hand-history paths | [`docs/research/`](docs/research/) (`hh-formats/`, `FORMAT-MATRIX.md`, `COVERAGE-PLAN.md`, `VERIFYING-PATHS.md`) |
| HUD, tiling and RNG policy per room; capturing tables; real-client check | [`docs/research/HUD-POLICIES.md`](docs/research/HUD-POLICIES.md), [`docs/research/CAPTURING-TABLES.md`](docs/research/CAPTURING-TABLES.md), [`docs/research/REAL-CLIENT-CHECK.md`](docs/research/REAL-CLIENT-CHECK.md) |
| Terms and privacy (drafts) | [`docs/legal/`](docs/legal/) |
