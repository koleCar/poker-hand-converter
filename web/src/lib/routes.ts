/**
 * The addresses the app has, and the one URL it has to be able to write down.
 *
 * This is what is left of `src/routes/routes.ts` after the App Router took over
 * matching. The matcher (`matchRoute`), the alias table (`ALIASES`), the pattern
 * list (`PATTERNS`), the base-path helpers (`BASE` / `toAppPath` / `toHref`) and
 * the `RouteMatch` type are all gone: Next's file-system router matches, and
 * `next.config.ts` redirects. Keeping a second, hand-rolled answer to "what does
 * this path mean" alongside the framework's is how the two drift apart.
 *
 * What stays is the part the framework does not own: a typed table of paths so a
 * rename is one edit rather than a grep, and `sharedHandUrl`, which is the only
 * place in the app that needs an *absolute* URL.
 *
 * NOTE (see docs/WEB.md, "The rule that keeps the test harness alive"): this file is
 * `lib/`, but it is not one of the pure-TypeScript modules the test harness
 * imports — `lib/{phf,parsers,replay,cards,format,stats}`. Those may never touch
 * `process.env`. This one may, and does, for `NEXT_PUBLIC_SITE_URL`.
 */

export const paths = {
  /** The feed. As of #27 this is the landing page, not the converter. */
  home: () => "/",
  convert: () => "/convert",
  /** Manual hand entry: build a hand action by action. Makes no server requests either. */
  convertManual: () => "/convert/manual",
  hands: () => "/hands",
  /**
   * Reports: the desktop app's Reports screen ("Statistics" at `/stats` until
   * 2026-11-30; `next.config.ts` redirects the old address). `tab` is the
   * breakdown tab (`?tab=`, the app's `#/reports/<tab>`); none is Position.
   */
  reports: (tab?: string) => (tab ? `/reports?tab=${encodeURIComponent(tab)}` : "/reports"),
  /** The shared Players screen (R4.5c): the opponents of your hands, a tab of its own as in the app. A top-level segment, so `players` is a reserved username (`20270714090000_players_screen.sql`). */
  players: () => "/players",
  /**
   * The Analysis tab: the desktop app's Analysis screen (CLAUDE.md "The web
   * follows the app"). It has no page of its own: `next.config.ts` sends it
   * to Analytics, its first tab (`analysisStats`). The prefix of every
   * private `/analysis` page (`robots.ts`).
   */
  analysis: () => "/analysis",
  /**
   * The concept library (`docs/ANALYSIS-PLAN.md` §6.0 *Learn*). Public and
   * indexable, unlike the rest of `/analysis`: it reads no account data.
   */
  analysisLearn: () => "/analysis/learn",
  /** Analytics (docs/ANALYTICS.md), a section of Analysis: your stats against their targets. */
  analysisStats: () => "/analysis/stats",
  /** One stat's drill-down in Analytics (Step 8): spots, bet sizes, hand classes, hands. */
  analysisStat: (statId: string) => `/analysis/stats/${encodeURIComponent(statId)}`,
  /** Top leaks: the three that cost the most, heads-up pots. Private; `query` is `period=all` (the last 30 days by default). */
  analysisLeaks: (query?: string) => (query ? `/analysis/leaks?${query}` : "/analysis/leaks"),
  /** analysis/45: the multiway pots on their own (three or more players at a decision). Private. */
  analysisMultiway: () => "/analysis/multiway",
  /** analysis/45: the bomb pots on their own. Private. */
  analysisBomb: () => "/analysis/bomb",
  /**
   * The Trainer (`docs/TRAINER.md`): a top-level tab, as in the desktop app
   * (it was `/analysis/train` until 2026-11-30). Private; `query` is the
   * mode, its settings and, for "Practise this", a finding's spot keys.
   */
  trainer: (query?: string) => (query ? `/trainer?${query}` : "/trainer"),
  /**
   * All-in or Fold (docs/AOF-SYNC.md S4): the desktop app's section of the
   * same name - the equilibrium tables, then the tracker's Pool, Adjust and
   * Me over the account's AoF hands. Private; AoF access only.
   */
  aof: () => "/aof",
  /** The study plan (phase A8b): this week's focus and its checklist, reached from the Trainer. Private. */
  trainerPlan: () => "/trainer/plan",
  /**
   * The preflop chart browser (phase A2b). Public and indexable like the
   * concept library: the charts are our own data and read no account. `line`
   * is a chart line key (`""` is the UTG open) and `hand` a class to
   * highlight — what the hand view's Study link passes.
   */
  analysisCharts: (line?: string | null, hand?: string | null, set?: string | null) => {
    const params = new URLSearchParams();
    // `set` is a chart set id (`lib/charts/registry.ts`); absent is the default set.
    if (set) params.set("set", set);
    if (line !== undefined && line !== null) params.set("line", line === "" ? "-" : line);
    if (hand) params.set("hand", hand);
    const query = params.toString();
    return query ? `/analysis/charts?${query}` : "/analysis/charts";
  },
  /**
   * The Solver library tab: the flop library's solves, one decision at a
   * time. Public and in the sitemap, like the chart browser. `?set=` a
   * table, `?line=` the preflop line (the charts' letters), `?flop=` the flop
   * as picked and `?node=` the flop decision pick the view; `?walk=` is a hand's line to a
   * decision on any street (`lib/analysis/solverWalk.ts`), what the analysis links with. A
   * top-level segment, so `solver` is a reserved username (`20271020090000_solver_route.sql`).
   */
  solver: (view?: { set?: string; line?: string; flop?: string; node?: number; turn?: string; walk?: string }) => {
    const params = new URLSearchParams();
    if (view?.set) params.set("set", view.set);
    if (view?.line) params.set("line", view.line);
    if (view?.flop) params.set("flop", view.flop);
    if (view?.turn) params.set("turn", view.turn);
    if (view?.node) params.set("node", String(view.node));
    if (view?.walk) params.set("walk", view.walk);
    const query = params.toString();
    return query ? `/solver?${query}` : "/solver";
  },
  /** The Solver library at a hand's spot (`lib/analysis/handSpot.ts`: the desktop app's parameters, `path`, `hero`, `pos` too). */
  solverAt: (query: string) => (query ? `/solver?${query}` : "/solver"),
  /**
   * The Learn tab (Learn L1, `docs/LEARN-PLAN.md`): the course map. Public and
   * indexable: the course reads no account data on the server (a learner's
   * progress is read in the browser). A top-level segment, so `learn` is a
   * reserved username (`20270317090000_learn_progress.sql`).
   */
  learn: () => "/learn",
  /** One lesson. `id` is a `LessonId` from `lib/learn/course.ts`. */
  lesson: (id: string) => `/learn/${encodeURIComponent(id)}`,
  /** The review queue: missed quiz items on their spaced-repetition schedule. */
  learnReview: () => "/learn/review",
  /** The placement test (Learn L5): a short mixed test per track; a module passed tests out its lessons. */
  learnPlacement: () => "/learn/placement",
  /**
   * One reference page (Learn L1.1): an idea the course assumes, kept from L1's
   * orientation, maths and range lessons. `id` is a `ReferenceId`.
   */
  learnReference: (id: string) => `/learn/reference/${encodeURIComponent(id)}`,
  /** One concept page. `id` is a `ConceptId` from `lib/learn/concepts.ts`. */
  analysisConcept: (id: string) => `/analysis/learn/${encodeURIComponent(id)}`,
  /** One hand's analysis: the decisions with their grades beside the Solver (`?t=a<n>` opens at a decision, `?from=` names where Back goes). */
  analysisHand: (handId: string, query?: string) =>
    `/analysis/h/${encodeURIComponent(handId)}${query ? `?${query}` : ""}`,
  /** A hand of the library by its dedupe key (the desktop app's "Open on the web"): resolves to `analysisHand`. */
  analysisHandByKey: (handKey: string, position?: string | null) =>
    `/analysis/hand?key=${encodeURIComponent(handKey)}${position ? `&t=${encodeURIComponent(position)}` : ""}`,
  sharedHand: (slug: string) => `/h/${encodeURIComponent(slug)}`,
  /**
   * A public profile. Every top-level segment here is also a row in
   * `username_reservations` (seeded by `20261007090000_forum_identity.sql`), so
   * a new top-level route belongs in that seed in the same change.
   */
  profile: (username: string) => `/u/${encodeURIComponent(username)}`,
  settings: () => "/settings",
  /** Deleting the account: its own page, linked from Settings' danger zone and the desktop app. */
  deleteAccount: () => "/settings/delete-account",
  /** Account -> Plan: the plan, its limits and usage (R6.2). */
  settingsPlan: () => "/settings#plan",
  /**
   * The pricing page: Free against Pro, the three billing periods, and the
   * upgrade (a confirmation, then Stripe Checkout). Public. `period` opens
   * it on that period; `from=app` is the desktop app's link.
   */
  pricing: (period?: "month" | "half_year" | "year") => (period ? `/pricing?period=${period}` : "/pricing"),
  /** Where "Upgrade" and "See Pro" lead: the pricing page. */
  upgrade: () => "/pricing",
  /**
   * Where Stripe Checkout returns (R6.3): after paying, and when the buyer
   * goes back. The owner sets these as `BILLING_SUCCESS_URL` and
   * `BILLING_CANCEL_URL` (docs/BILLING.md) on the site's origin.
   */
  billingSuccess: () => "/billing/success",
  billingCancel: () => "/billing/cancel",
  /**
   * Signs the Rail desktop app in through this browser (R1.7). The app opens it
   * with `?v=1&pub=..&state=..&t=..`; see `lib/auth/desktop.ts`.
   */
  desktopSignIn: () => "/auth/desktop",
  /** The forum. `/` is the all-boards feed; a board has its own. */
  board: (slug: string) => `/f/${encodeURIComponent(slug)}`,
  /**
   * A post. The slug is decoration: the id is the key, and a stale or wrong
   * slug 308s to the current one, so an edited title never breaks a link.
   */
  post: (board: string, publicId: string, slug: string) =>
    `/f/${encodeURIComponent(board)}/${encodeURIComponent(publicId)}/${encodeURIComponent(slug)}`,
  /** A comment permalink: the post, plus `#c-<seq>`. Never the comment's uuid. */
  comment: (board: string, publicId: string, slug: string, seq: number) =>
    `/f/${encodeURIComponent(board)}/${encodeURIComponent(publicId)}/${encodeURIComponent(slug)}#c-${seq}`,
  submit: () => "/submit",
  /**
   * A hand's forum post, previewed before it is posted: a library hand by its
   * row id, or a hand not saved yet by the key of its local draft
   * (`lib/forum/postPreview.ts`). Opened in a new tab from the share popover.
   */
  postPreview: (source: { hand: string } | { draft: string }) =>
    "hand" in source
      ? `/submit/preview?hand=${encodeURIComponent(source.hand)}`
      : `/submit/preview?draft=${encodeURIComponent(source.draft)}`,
  notifications: () => "/notifications",
  saved: () => "/saved",
  mod: () => "/mod",
  /** Admins only (`20271119100000_admin.sql`): every account. `admin` is a reserved (staff) username. */
  admin: () => "/admin",
  adminUser: (id: string) => `/admin/users/${encodeURIComponent(id)}`,
  /** The feedback reports, optionally one account's. */
  adminReports: (user?: string) => (user ? `/admin/reports?user=${encodeURIComponent(user)}` : "/admin/reports"),
  /** The Pro waitlist (`20271119210000_pro_waitlist.sql`). */
  adminWaitlist: () => "/admin/waitlist",
  /** All-in or Fold tables (`20271205090000_aof_tables.sql`, docs/AOF-DATA.md). */
  adminAof: () => "/admin/aof",
  takedown: () => "/takedown",
  /** The desktop app for macOS and Windows: what it does, and the two installers. Public; a reserved username (`20271103100000_download_route.sql`). */
  download: () => "/download",
  /** The terms of use (R6.5, `docs/legal/TERMS*.md`). Top-level: `terms` is a reserved username. */
  terms: () => "/terms",
  /** The privacy policy (R6.5, `docs/legal/PRIVACY*.md`). Top-level: `privacy` is a reserved username. */
  privacy: () => "/privacy",
  search: (query?: string) => (query ? `/search?q=${encodeURIComponent(query)}` : "/search"),
  /** A published hand. Public, indexable — unlike `/h/:slug`. */
  publishedHand: (publicId: string) => `/p/${encodeURIComponent(publicId)}`,
} as const;

/**
 * Canonical origin, for the paths that have to be absolute — a clipboard link,
 * an `og:url`, a sitemap entry, an OAuth redirect.
 *
 * It is a variable rather than a literal because the product is on a free
 * `*.vercel.app` host until `rail.poker` is registered, and moving should be a
 * config change rather than a code change. **The default keeps the current host
 * working with nothing set**, which is the whole point: a missing env var must
 * not silently produce `https://undefined/h/abc` in somebody's clipboard.
 *
 * `NEXT_PUBLIC_` because `sharedHandUrl` runs in the browser as well as on the
 * server; Next inlines the literal `process.env.NEXT_PUBLIC_SITE_URL` at build
 * time, so it must be written out in full here rather than looked up
 * dynamically.
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://poker-hand-converter.vercel.app"
).replace(/\/+$/, "");

/**
 * Absolute URL for a share slug — what actually gets copied to the clipboard.
 *
 * In the browser the live origin is always right and is used directly, so a
 * preview deploy copies preview links rather than production ones. `SITE_URL`
 * only covers the case where there is no browser: `generateMetadata`, the
 * sitemap, the OAuth redirect.
 */
export function sharedHandUrl(slug: string): string {
  const origin = typeof window === "undefined" ? SITE_URL : window.location.origin;
  return `${origin}${paths.sharedHand(slug)}`;
}

/**
 * Absolute URL for any app-relative path.
 *
 * Server-side only by intent — it always uses `SITE_URL`, because the two
 * callers (`generateMetadata` and `sitemap.ts`) want the canonical host even
 * when rendering happens on a preview deployment.
 */
export function canonicalUrl(path: string): string {
  return `${SITE_URL}${path}`;
}
