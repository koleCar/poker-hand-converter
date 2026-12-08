# `web/` — the Rail web app

The Next.js 15 (App Router) site at **https://poker-hand-converter.vercel.app**:
the forum, the converter, Hands and the replayer, Reports, Players, Analysis,
the Solver library, the Trainer, the Learn course, All-in or Fold, share
links, the account and billing pages, the desktop download and `/admin`. It reads and writes the
same Supabase data as the desktop app, so a hand synced by the app shows up
here and a file converted here shows up in the app.

This README is the map of the folder. The long-form reference for the web
app — the pipeline, the refusal principle, the corpus, bulk upload, live
arrival, the load-bearing rules, deployment — is
[`docs/WEB.md`](../docs/WEB.md); this file links into it rather than repeating
it.

---

## What runs where

```
                      browser tab                                  Supabase (EU)
 ┌───────────────────────────────────────────────────────┐   ┌─────────────────────┐
 │ /convert  ─ File handles ─▶ workers/convert.worker.ts │   │                     │
 │                              │ lib/wasm/engine.ts     │   │ Postgres + RLS      │
 │                              ▼                        │   │  hands, hand_stats, │
 │                 rail-core (WASM) or lib/parsers (TS)  │   │  report summaries,  │
 │                              │ PhfHand[]              │   │  forum, profiles …  │
 │                              ▼                        │   │                     │
 │      download as text ◀── preview / replayer          │   │ Auth (cookies)      │
 │                              │ opt-in save            │   │ Realtime            │
 │                              ▼                        │   │ Storage (flop       │
 │                 lib/db/* (anon key + user session) ───┼──▶│  library, feedback) │
 │ /hands /reports /players /analysis  ◀─ RPCs under RLS─┼───│ Edge Functions      │
 └───────────────────────────────────────────────────────┘   └─────────────────────┘
         ▲  server renders (RSC) as the user or as anon:
         │  /, /f, /p, /u, /h, /learn, OG images, sitemap, feeds  (lib/server/*)
```

- **Parsing happens in the browser.** A dropped file is read, decoded,
  detected, parsed and serialized in a Web Worker; nothing leaves the tab
  unless the signed-in user saves. See
  [docs/WEB.md, "The converter makes no server requests"](../docs/WEB.md#the-converter-makes-no-server-requests).
- **Every query runs as the user.** There is no service-role key anywhere in
  this app. The browser and the server both talk to Supabase with the public
  anon key plus the reader's session cookie, and RLS decides what exists
  (`lib/supabase/server.ts` explains why that line does not move).
- **The server renders only what needs it**: the session cookie, and public
  pages that must be the same for everyone (forum, published hands, profiles,
  share links, course pages, Open Graph images). Public pages read as `anon`.
- **Without Supabase configured** the app is an offline converter: convert,
  preview, download and replay work; the library and sharing say they are
  unavailable.

---

## Routes

Everything under [`src/app/`](src/app/). `src/lib/routes.ts` (`paths`) is the
typed list of addresses the code links to; every top-level segment is also a
reserved username (see the comment on `paths.profile`).

### Converting and your hands

| Route | What it is |
| --- | --- |
| `/convert` | The converter: drop files, a folder or a zip, or paste text. Conversion in `workers/convert.worker.ts`; optional save to the library while converting; refused hands listed with their reason. [WEB.md: bulk upload](../docs/WEB.md#bulk-upload-r42). |
| `/convert/manual` | Manual hand entry: build a hand action by action (`lib/manual/`). Kept in `localStorage` until finished; leaves the tab only on an explicit save. |
| `/hands` | The app's Hands screen (`@rail/ui/hands`) over `lib/db/handsSource.ts`: the universal filter row (every builder group, `hand_facts`), saved filters, tags and notes synced with the desktop (`savedFilters.ts`, `annotations.ts`), multi-select, hand deletion (`handDeletion.ts`), the replayer beside the list. Not indexed. |
| `/reports` | The app's Reports screen (`@rail/ui/reports`) over `lib/db/reportSource.ts`, the breakdown in `?tab=`; mixed currencies converted at the ECB daily rate. |
| `/players` | The shared Players screen (`@rail/ui/players`) over `lib/db/playersSource.ts`. Pro feature `reports_full`. |
| `/h/[slug]` | A share link: a capability URL to one hand, server-rendered with Open Graph tags, `noindex`; names hidden unless the owner turned them on. [WEB.md: share links](../docs/WEB.md#share-links-and-names-r45). |
| `/embed/h/[slug]` | The same share as a bare replayer for an `<iframe>`; never indexed. |

### Analysis (`/analysis/*`)

The app's Analysis section, tab for tab ([`CLAUDE.md`](../CLAUDE.md), "The
web follows the app"). All private and not indexed (one account's rows
behind RLS), except the two public study pages. `/analysis` redirects to
`/analysis/stats`. Pro parts are gated by the feature `analysis` (see
[Plans](#plans-and-the-pro-lock)). Specified in
[`docs/ANALYSIS-PLAN.md`](../docs/ANALYSIS-PLAN.md) and
[`docs/ANALYTICS.md`](../docs/ANALYTICS.md).

| Route | What it is |
| --- | --- |
| `/analysis/stats` | **Analytics**, the default tab: your statistics against their targets with the cost of each gap (Overview, Streets, All stats, Pool). Not gated as a whole: the free part shows, Pro parts carry an inline lock. |
| `/analysis/stats/[stat]` | One statistic's drill-down: its spots, hands and the Trainer link. |
| `/analysis/leaks` | Top leaks: the heads-up spots that cost the most EV, ranked. |
| `/analysis/multiway`, `/analysis/bomb` | Multiway pots and bomb pots on their own (`lib/db/potKinds.ts`). |
| `/analysis/h/[handId]` | One hand in the replayer with its graded decisions beside the Solver library. |
| `/analysis/hand?key=` | The desktop app's "Open on the web": finds a hand by its `hand_key`. |
| `/analysis/my-charts` | Redirects to `/analysis/charts` (own charts left the UI on 2026-11-16; `preflop_chart_sets` remains). |
| `/analysis/charts` | **Public, indexable.** Rail's preflop chart browser ([`docs/CHARTS.md`](../docs/CHARTS.md)). |
| `/analysis/learn`, `/analysis/learn/[concept]` | **Public, indexable.** The concept library. |

### Solver, Trainer and All-in or Fold

| Route | What it is |
| --- | --- |
| `/solver` | **Public, indexable.** The Solver library (`components/solver/`): preflop charts and every library flop one decision at a time, turn and river solved in `workers/liveTurn.worker.ts`. Free and signed-out visitors open 3 distinct flops a UTC day (`solver_open_flop`); nodelock is a locked Pro control (nodelocks run only in the desktop app). |
| `/trainer` | The Trainer ([`docs/TRAINER.md`](../docs/TRAINER.md)): spots on a table, drills of your own mistakes (`workers/training.worker.ts`); sessions (name + settings) in the account (`trainerSessions.ts`). Pro feature `analysis`. |
| `/trainer/plan` | The weekly study plan with a checklist (`studyPlan.ts`). |
| `/aof` | All-in or Fold: Tables (`aof_tables`) and the tracker lenses Pool, Adjust and Me over the account's `aof_hands`, computed by the WASM core in `workers/aof.worker.ts`. Only accounts with AoF access (Pro + admin approval, `my_profile().aofAccess`). [`docs/AOF-SYNC.md`](../docs/AOF-SYNC.md). |

### Learn (`/learn/*`)

The course ([`docs/LEARN-PLAN.md`](../docs/LEARN-PLAN.md)). Pages render the
catalogue on the server and read no account there; progress is read in the
browser, from the account when signed in and from browser storage otherwise.

| Route | What it is |
| --- | --- |
| `/learn` | The course map, the "how Rail teaches" panel and the reference pages. Public. |
| `/learn/[lesson]` | One lesson: sections, checkpoints, practice graded by Rail's engine. Public. |
| `/learn/placement` | The placement test: a module passed marks its lessons "tested out". Not indexed. |
| `/learn/review` | The review queue of missed quiz items (spaced repetition) and the daily dose. Not indexed. |
| `/learn/reference/[page]` | One reference page; `/learn/reference` itself redirects to the course map. |

### Community

| Route | What it is |
| --- | --- |
| `/` | The forum: every board's threads (server-rendered as `anon`). RSS at `/feed.xml`. |
| `/f` | Redirects to `/`. |
| `/f/[board]` | One board's threads; RSS at `/f/[board]/feed.xml`. |
| `/f/[board]/[publicId]/[[...slug]]` | A thread. The id is the key; a stale board or slug redirects (308) to the canonical address. |
| `/submit` | New post; `?hand=<published id>` attaches one of your published hands. |
| `/submit/preview` | The post preview the share popover and the desktop app's "Post to the forum" open. |
| `/p/[publicId]` | A published hand: a scrubbed copy its owner chose to make public. Unlike `/h/`, indexable. |
| `/embed/p/[publicId]` | A published hand as a bare replayer for an `<iframe>`. |
| `/u/[username]` | A public profile from the `profiles_public` view; an old name redirects to the current one for a year. |
| `/search` | Full-text search over the forum (`?q=`). Not indexed. |
| `/saved` | Your bookmarked posts (`my_saved_posts`). |
| `/notifications` | Your notifications (`my_notifications`). |
| `/mod` | The moderation queue; every action is gated per caller by the RPCs (`lib/db/moderation.ts`). |
| `/takedown` | How a room or a player asks for a hand to be taken down (the `hh-takedown` report reason and the mod queue). |

### Account, billing and legal

| Route | What it is |
| --- | --- |
| `/pricing` | Free vs Pro, the three billing periods and the upgrade button (`?from=app` from the desktop). Until Stripe is connected, "Upgrade" opens the Pro waitlist. |
| `/settings` | Language, username (chosen once), posting, the Plan panel (`#plan`), password, "Your data" (export) and account deletion. Client-rendered; not indexed. |
| `/billing/success`, `/billing/cancel` | Where Stripe Checkout returns. They grant nothing — the webhook does — and the success page waits for the plan to show it. |
| `/terms`, `/privacy` | The drafts in `docs/legal/`, copied into `src/lib/legal/texts.generated.ts` by `scripts/legal-docs.mjs`. |
| `/auth/callback` | Route handler: every sign-in returns here; exchanges `?code=` for a cookie session; `?next=` must be in a fixed allow-list (`lib/auth/nextPath.ts`). |
| `/auth/desktop` | Signs the desktop app in through this browser (R1.7). See [Auth](#auth). |
| `/download` | The desktop app page (macOS and Windows); on phones it explains the app instead of offering a download. |
| `/download/[platform]` | Route handler: `/download/mac`, `/download/windows` check `my_entitlements()` and redirect to the newest installer on GitHub Releases (`lib/download.ts`); otherwise back to `/download`. |

### Admin (`/admin/*`)

The database decides who is an admin (`lib/db/admin.ts`); everyone else sees
"Admins only".

| Route | What it is |
| --- | --- |
| `/admin` | Every account: search, sort, 50 a page. |
| `/admin/users/[id]` | One account's holdings and reports; edit the plan (Free, Pro until a date or with no end), AoF access, username, role, ban. |
| `/admin/reports` | Feedback reports (bug / feature / question, with screenshots). |
| `/admin/waitlist` | The Pro waitlist. |
| `/admin/aof` | The AoF equilibrium tables. |

### Machine-facing

| Route | What it is |
| --- | --- |
| `/api/oembed` | oEmbed for this site's own `/p/` and `/h/` links only; never fetches the given URL. |
| `/api/derive` | Works out one time-boxed slice of the caller's own `derive_queue` (statistics, facts, pool rows), **as the user**; the upload calls it right after storing hands. [`docs/POOL.md`](../docs/POOL.md). |
| `/api/derive/cron` | The scheduled worker that drains every account's queue; needs `CRON_SECRET` and `DERIVE_WORKER_JWT`. |
| `/og/p/[publicId]`, `/og/post/[publicId]` | Open Graph images for a published hand and a forum thread. |
| `/icons/[size]` | The manifest's PNG icons (192, 512). |
| `apple-icon.tsx`, `manifest.ts`, `sitemap.ts`, `robots.ts` | Touch icon, PWA manifest (opens on the converter), `/sitemap.xml` (public, stable pages only), `/robots.txt` (`/h/` and the private screens disallowed). |
| `/sites.json` | Not a route: `scripts/sites-json.mjs` copies `config/sites.json` to `public/sites.json` before every dev and build; the desktop app downloads it to keep its HUD room policy current (stricter only). |

Old addresses redirect in `next.config.ts`: `/upload`, `/converter` →
`/convert`; `/library`, `/replay`, `/replayer` → `/hands`; `/stats`,
`/statistics`, `/graph` → `/reports` (`/stats/:stat` →
`/analysis/stats/:stat`); `/analysis/session`, `/analysis/progress`,
`/analysis/reports` → `/analysis/stats`; `/analysis/train` → `/trainer`;
`/analysis/plan` → `/trainer/plan`.

On phones (below 900 px) `components/shell/MobileNav.tsx` shows a bottom tab
bar — Forum, Hands, Reports, Analysis and More with a library; Forum,
Convert, Solver and More without one — and More opens a sheet with the other
screens, language, theme, feedback and legal links.

`public/sw.js` is a service worker that keeps the converter working with no
network (static assets cache-first, pages network-first, `/convert` precached).

---

## Key modules (`src/`)

| Path | What it does |
| --- | --- |
| `middleware.ts` | One job: refresh the Supabase session cookie before every render (`lib/supabase/middleware.ts`). Static assets are excluded. |
| `lib/supabase/` | The only modules that construct a Supabase client: `config.ts` (the two public env vars and `isSupabaseConfigured`), `browser.ts` (cookie sessions, PKCE, `detectSessionInUrl: false`), `server.ts` (as the user, or as `anon` for shared renders; never the service role), `middleware.ts`. |
| `lib/db/` | Browser-side data layer. `client.ts` is the only importer of supabase-js (`rpc()`, the not-configured branch, plan refusals); one file per area (`hands.ts`, `shares.ts`, `stats*.ts`, `analysis*.ts`, `forum.ts`, `learn.ts`, `entitlements.ts`, `accountData.ts` …); the shared screens' sources (`handsSource.ts`, `reportSource.ts`, `playersSource.ts`, `sessionReview.ts`, `preflopCharts.ts`, `dataSource.ts`). Server code must not import it. |
| `lib/server/` | `server-only` readers for server renders: shares, published hands, profiles, the forum, shared analyses. |
| `lib/phf/` | The hand format: `types.ts` (re-exports the types generated from the Rust model), `validate.ts`, `serialize.ts`, `detect.ts`. Spec: [`docs/PHF-SPEC.md`](../docs/PHF-SPEC.md). |
| `lib/parsers/` | The 19 TypeScript parsers and their registry: the fallback engine and CI's oracle for the Rust core. |
| `lib/wasm/` | `rail-core/` (the committed WebAssembly build — CI's Linux build, never a local one), `core.ts` (loader), `engine.ts` (picks `wasm` or `typescript` once per page or worker). [WEB.md: the WASM core](../docs/WEB.md#the-conversion-core-is-webassembly-r41). |
| `workers/` | `convert.worker.ts` (conversion and bulk upload), `analysis.worker.ts` (analysis rebuilds and river/turn study solves), `training.worker.ts` (dealing and grading Trainer spots), `liveTurn.worker.ts` (the Solver library's turn and river), `aof.worker.ts` (the AoF tracker over the WASM core). |
| `lib/stats/`, `lib/equity/` | The statistics engine (`stats/2`; displayed statistics from `definitions.json`, a copy of `config/stats/standard.json`) and all-in EV. Spec: [`docs/STATS-SPEC.md`](../docs/STATS-SPEC.md). |
| `lib/analysis/`, `lib/solver/`, `lib/charts/`, `lib/training/` | Hand analysis and Analytics, the postflop solver (DCFR, nodelock primitives), the preflop chart library, the Trainer's jobs. |
| `lib/derive/`, `lib/aof/` | The derive queue's passes; the AoF tracker's source and cache. |
| `lib/learn/` | The course: catalogue, lessons, practice generators, mastery and review scheduling. |
| `lib/replay.ts`, `lib/cards.ts`, `lib/format.ts` | PHF → replay frames; cards; number formatting. |
| `lib/auth/` | `AuthProvider`, `session.ts` (auth calls with user-facing errors), `nextPath.ts` (the redirect allow-list), `desktop.ts` (the desktop sign-in handoff). |
| `lib/entitlements/` | `EntitlementsProvider` (reads `my_entitlements()` once), `planRefusal.ts` (routes every `PT402` refusal to one upgrade prompt). |
| `lib/live/` | Pure rules for live updates: `arrivals.ts` (when a `hand_arrivals` signal becomes a refetch), `activity.ts` (upload progress across tabs). The sockets are in `components/live/`. |
| `lib/i18n/` | `en.ts`, `hr.ts`, namespaces in `ns/`; `server.ts` picks the request's locale (the `rail.locale` cookie, else `Accept-Language`, else English); `ui.ts` cuts the shared package's `UiStrings` from these dictionaries. |
| `lib/account/` | The data export (a ZIP built in the browser) and the account deletion loop. |
| `lib/billing/checkout.ts` | Calls the `billing-checkout` / `billing-portal` Edge Functions as the user; holds no secret. |
| `components/` | The web's own screens and pieces: `converter/`, `library/`, `stats/`, `players/`, `analysis/`, `learn/`, `forum/`, `share/`, `shell/` (`AppShell`, `AppFrame`, `ServerFrame`, `MobileNav`), `solver/`, `trainer/`, `admin/`, `download/`, `plan/`, `account/`, `live/`, `auth/` … |
| `styles/` | The web's global CSS, imported in a pinned order from `app/layout.tsx`. New components use CSS Modules. |

The shared screens (Hands, Reports, Players, Analysis, AoF, charts, the
replayer, stat tiles) live in [`packages/ui`](../packages/ui/); the web
implements their `*Source` interfaces over Supabase. See
[`packages/ui/README.md`](../packages/ui/README.md).

---

## Auth

- **Cookie sessions** through `@supabase/ssr`. Email and password; Google when
  configured (`NEXT_PUBLIC_AUTH_GOOGLE=off` hides the button); Cloudflare
  Turnstile when its site key is set.
- **`getUser()`, never `getSession()`, on the server.** `getSession()` does not
  verify the JWT signature. `lib/db/client.ts` uses `getSession()` and is
  therefore browser-only.
- **One return address.** Every sign-in (Google, confirmation mail, password
  reset) lands on `/auth/callback`, which exchanges the code server-side. A
  failed exchange goes to `/?auth=failed`. `?next=` is one of a fixed set of
  relative paths or `/`.
- **The desktop app** opens `/auth/desktop?v=1&pub=..&state=..&t=..` in the
  system browser. The page moves the values into `sessionStorage`, has the
  user sign in if needed, asks for confirmation, calls the Edge Function
  `desktop-handoff` with the user's own token, and redirects to
  `rail://auth/callback` with a one-time token encrypted to the app's key.
  Threat model: [`docs/DATABASE.md`](../docs/DATABASE.md), "Desktop sign-in".
- **A guest is simply signed out.** Converting and replaying work; nothing is
  stored. The converter keeps a finished run (up to 20 000 hands) and offers
  to save it after sign-in.

## Plans and the Pro lock

The database is the gate. `my_entitlements()` (migration
`20270908090000_entitlements.sql`) says what the account may use; every
gated function calls `require_entitlement` and refuses a Free account with
SQLSTATE `PT402` (HTTP 402) once `billing_settings.enforcement_enabled` is
on. **Today it is off, so every account is effectively Pro and nothing
renders locked.**

The UI only says it first: `components/plan/ProLock.tsx` replaces a screen
when `useEntitlements().locked(feature)` is true. Features
(`lib/db/entitlements.ts`): `desktop_sync` (free), `hud`, `reports_full`
(the situation breakdowns, sessions, opponents and `/players`), `analysis`
(Analysis' Pro parts and the Trainer), `learn` (recording lesson results and
review cards), `solver_unlimited` (more than 3 solver flops a day) and
`nodelock`; plus Free's caps in `plan_limits`: 10 000 stored hands, 500 saved
a UTC day. Basic statistics (the report, graph and chips), the converter,
replayer, sharing, forum and preflop charts are never gated. Screens are
gated per tab in `components/shell/AppFrame.tsx`. Stripe setup: [`docs/BILLING.md`](../docs/BILLING.md).

## Live updates

Signed in, the library's screens follow the account through Supabase
Realtime: the per-account `hand_arrivals` row (the desktop app or another
tab saved hands) and presence on the private `activity:<uid>` channel (an
upload running in another tab or device). `/hands` and `/reports` refresh by
themselves; the analysis screens offer "new hands arrived — refresh". No
hand content travels this way.
Details: [WEB.md, "Live progress and arrival"](../docs/WEB.md#live-progress-and-arrival-r110-r43).

---

## Build, run, test

```bash
cd web
npm install                  # also links @rail/ui from ../packages/ui
cp .env.example .env.local   # optional; without it the app is an offline converter
npm run dev                  # http://localhost:3000 (Turbopack); dev:webpack is the fallback
npm run build && npm start   # production build
npm run lint                 # ESLint (framework-free lib, i18n rule, …)
npm run lint:css             # stylelint: no primitive tokens, no raw hex
npm run typecheck            # tsc --noEmit (CI runs `npx tsc -b`)
```

`dev` and `build` first run `scripts/sites-json.mjs` (publishes
`config/sites.json` as `/sites.json`; refuses a file that is not JSON v1) and
`scripts/legal-docs.mjs` (regenerates the legal texts module). After editing
`docs/legal/`, run one of them before committing, or the `legalPages` test
fails. `scripts/contrast-sweep.js` is a WCAG contrast check to paste into the
browser console; it is not in CI.

Environment variables (`.env.example`; set in Vercel for all three
environments):

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The project and its public anon key. Unset: offline converter. |
| `NEXT_PUBLIC_SITE_URL` | Canonical origin for absolute URLs and the OAuth redirect; defaults to the current `*.vercel.app` host. |
| `NEXT_PUBLIC_AUTH_GOOGLE` | `off` hides "Continue with Google". |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile; must match the secret configured in Supabase Auth. |
| `NEXT_PUBLIC_APP_RELEASES_URL` | Where `/download/[platform]` finds the installers; defaults to this repository's GitHub Releases. |
| `NEXT_PUBLIC_FULL_SOLVE_BASE` | Where the Solver library fetches full solves; `/full-solve` in development. |
| `CRON_SECRET`, `DERIVE_WORKER_JWT` | Server only: the derive cron worker's caller check and the token it works with. |

The web has no test runner of its own. Its libraries are tested from
[`tests/`](../tests/) (Vitest over the real corpus, `npm test` there), which
imports `web/src/lib/**` directly — which is why that layer may not import
the framework. CI job **"Lint, typecheck, build"** runs lint, `lint:css`,
`tsc -b` and `npm run build` here; the parity, WASM and share-names checks
run from `tests/`.

---

## Rules that bind this folder

Each has a lint rule or test behind it; reasons in
[WEB.md, "Rules that are load-bearing"](../docs/WEB.md#rules-that-are-load-bearing).

- **Refuse when unsure.** A hand that cannot be converted faithfully is
  refused with a reason and shown to the user, never approximated.
  [WEB.md, "The refusal principle"](../docs/WEB.md#the-refusal-principle).
- **Hand histories never leave the tab** on `/convert` and
  `/convert/manual` unless the signed-in user saves. Original files are
  never uploaded.
- **The pure layer is framework-free.** Nothing under
  `src/lib/{phf,parsers,replay,cards,format,stats}` imports `next/*`,
  `server-only` or reads `process.env`.
- **No service-role key, ever.** Server code is a typed wrapper around an RPC
  run as the user.
- **User-facing strings go through `lib/i18n/`** (enforced on `src/app/**`).
- **CSS Modules and design tokens**; the global CSS import order in
  `app/layout.tsx` is load-bearing — do not sort it.
- **Displayed statistics are data** (`config/stats/`), never a formula in a
  component.
- **The committed WASM build is CI's.** After a core change run
  `npm run wasm:web-from-ci` in `tests/` and commit
  `src/lib/wasm/rail-core/`.
- **Money is integer minor units**, as in PHF.

## Deployment

Vercel, root directory `web`, framework pinned in `vercel.json` (which also
disables deployments from `staging` and `prestaging`). The build needs `../packages/ui`, so
"Include files outside the root directory in the Build Step" must stay on.
Production deploys from `main`. Runbook:
[WEB.md, "Deployment (Vercel)"](../docs/WEB.md#deployment-vercel).

## Further reading

| Question | Document |
| --- | --- |
| How the web app works in depth | [`docs/WEB.md`](../docs/WEB.md) |
| Schema, RLS, migrations | [`docs/DATABASE.md`](../docs/DATABASE.md), [`supabase/`](../supabase/) |
| The hand format and writing a parser | [`docs/PHF-SPEC.md`](../docs/PHF-SPEC.md) |
| What each statistic means | [`docs/STATS-SPEC.md`](../docs/STATS-SPEC.md) |
| Analysis, the course, the charts | [`docs/ANALYSIS-PLAN.md`](../docs/ANALYSIS-PLAN.md), [`docs/LEARN-PLAN.md`](../docs/LEARN-PLAN.md), [`docs/CHARTS.md`](../docs/CHARTS.md) |
| Paid plans and Stripe | [`docs/BILLING.md`](../docs/BILLING.md) |
| The plan and its steps (R-numbers) | [`docs/RAIL-PLAN.md`](../docs/RAIL-PLAN.md) |
