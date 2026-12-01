import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/**
 * Next.js configuration.
 *
 * ## Why the App Router lives under `src/`
 *
 * `tests/test/*.ts` imports `../../web/src/lib/phf/serialize.js` and a
 * dozen more relative paths, and 3114 tests across 435 fixtures hang off them.
 * Hoisting `src/` a level would break every one of them. So the App Router
 * lives at `web/src/app/`, which Next resolves natively. (The folder was
 * `frontend/` until R0.14 renamed it.)
 *
 * ## Redirects
 *
 * Permanent (308), because these addresses have been shared and indexed. The
 * product decision behind them is #27: `/` is the feed now, so the converter —
 * which used to *be* `/` — moves to `/convert`, and the replayer becomes the
 * Hands screen (`/hands`; it was `/library` until 2026-11-30, when the web took
 * the desktop app's name for it).
 *
 * `/convert` itself was an alias for `/` in the old hand-rolled matcher, so a
 * link to `/convert` written any time in the past lands exactly where it always
 * did. That is the one alias that got *more* correct by moving.
 *
 * ## The shared UI package
 *
 * `@rail/ui` (`packages/ui`, R2.6) is TypeScript and CSS source outside this
 * folder, linked as `file:../packages/ui`; `transpilePackages` compiles it like
 * the app's own code. `next build` (webpack) follows the link on its own. The
 * development server (`next dev --turbopack`) only reads files under its root,
 * which is this folder unless told otherwise, so in development the root is the
 * repository. The production build keeps its default root (this folder), so
 * its output and file tracing are what they were before the package existed.
 * On Vercel the root directory is `web` (R0.14); the build needs the
 * repository's other files, which Vercel includes by default ("Include files
 * outside the root directory in the Build Step", docs/WEB.md).
 */
const REPOSITORY = join(dirname(fileURLToPath(import.meta.url)), "..");

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // The shared UI package: see "The shared UI package" above.
  transpilePackages: ["@rail/ui"],

  async redirects() {
    return [
      // The converter's old addresses. `/` is deliberately NOT in this list:
      // it is the feed now, and redirecting it would make the feed unreachable.
      { source: "/upload", destination: "/convert", permanent: true },
      { source: "/converter", destination: "/convert", permanent: true },

      // The replayer became the library, and the library the app's Hands (2026-11-30).
      { source: "/library", destination: "/hands", permanent: true },
      { source: "/replay", destination: "/hands", permanent: true },
      { source: "/replayer", destination: "/hands", permanent: true },

      // Statistics became Reports, the desktop app's name (2026-11-30), with
      // the spellings the old ALIASES table carried. A stat's old drill-down
      // (`/stats/<id>`, while Analytics stood in for Reports) is Analytics'.
      { source: "/stats", destination: "/reports", permanent: true },
      { source: "/stats/:stat", destination: "/analysis/stats/:stat", permanent: true },
      { source: "/statistics", destination: "/reports", permanent: true },
      { source: "/graph", destination: "/reports", permanent: true },

      // Analysis follows the desktop app (2026-11-30): Analytics is its first
      // tab and the default, so `/analysis` opens it (not permanent: it is the
      // section's address). Overview, Sessions, Trends and Reports went with
      // the app's Hand review tab; their old addresses open Analytics.
      { source: "/analysis", destination: "/analysis/stats", permanent: false },
      { source: "/analysis/session", destination: "/analysis/stats", permanent: true },
      { source: "/analysis/progress", destination: "/analysis/stats", permanent: true },
      { source: "/analysis/reports", destination: "/analysis/stats", permanent: true },
      // The Trainer is a top-level tab, as in the app; its study plan with it.
      { source: "/analysis/train", destination: "/trainer", permanent: true },
      { source: "/analysis/plan", destination: "/trainer/plan", permanent: true },
    ];
  },

  async headers() {
    return [
      {
        // Clickjacking: nothing on this site may be framed by another origin —
        // a framed /settings or /mod under a transparent overlay is a click
        // nobody meant to make. `frame-ancestors` is the standard; the legacy
        // header is for browsers that predate it.
        //
        // Except `/embed/*` (#52), which exists to be framed and holds nothing
        // but a replayer of a hand that is already public or link-shared.
        source: "/((?!embed/).*)",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      {
        // The service worker must be re-checked on every load, or a deploy that
        // changes it waits for a cache to expire before any browser sees it.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        // The desktop app's HUD policy (docs/RAIL-PLAN.md R3.10), copied from
        // `config/sites.json` at build (`scripts/sites-json.mjs`). Revalidated
        // on every request (the app sends If-None-Match), so a re-check that
        // switches a room off reaches the apps with the deploy, not after a
        // cache expires; `nosniff` keeps it JSON.
        source: "/sites.json",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        source: "/embed/:path*",
        headers: [{ key: "Content-Security-Policy", value: "frame-ancestors *" }],
      },
      {
        // Fonts are versioned in the filename (see `public/fonts/`), because
        // `public/` is copied verbatim and cannot be content-hashed.
        source: "/fonts/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default function config(phase: string): NextConfig {
  return phase === PHASE_DEVELOPMENT_SERVER ? { ...nextConfig, turbopack: { root: REPOSITORY } } : nextConfig;
}
