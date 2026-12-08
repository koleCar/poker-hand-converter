"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { paths } from "../../lib/routes";
import { useDict } from "../../lib/i18n/client";
import { useMyProfile } from "../../lib/profile/context";
import type { Dict } from "../../lib/i18n/types";
import { AuthDialog } from "../auth/AuthDialog";
import { UserMenu } from "../auth/UserMenu";
import { NotificationsBell } from "../forum/NotificationsBell";
import { BrandMark } from "./BrandMark";
import { DbStatusChip } from "./DbStatusChip";
import { FeedbackButton } from "./FeedbackButton";
import { LanguageSwitch } from "./LanguageSwitch";
import { MobileNav } from "./MobileNav";
import { NavPending, NavPendingProvider, NavProgressLine, useNavPendingState } from "./NavProgress";
import { ProBadge } from "../plan/ProLock";
import { PlanBarLink } from "../plan/PlanBarLink";

/**
 * The bar, the tabs and the dialog — everything a signed-in screen has above
 * the content.
 *
 * The tab ids are the route names now (`convert`, `hands`, `reports`) rather
 * than the old `converter` / `replayer`, so there is one vocabulary for "which
 * screen is this" instead of two that have to be mapped onto each other. The
 * navigation itself is `next/link`: the hand-rolled `<Link>`/`navigate()` pair
 * that used to live in `routes/router.tsx` is gone, and with it the click
 * handler that re-implemented modifier-key and middle-click semantics.
 */
export type ShellTab =
  | "forum"
  | "convert"
  | "hands"
  | "reports"
  | "players"
  | "analysis"
  | "solver"
  | "trainer"
  | "aof"
  | "learn"
  | "download";

/**
 * The Solver library (`/solver`) is a tab for everyone, like the forum and the
 * converter: it reads the flop library, nothing of anyone's account. It goes
 * last and took Learn's place in the bar; the course's pages (`/learn/**`)
 * still work from a link and keep the `learn` tab id, but the bar no longer
 * offers them. The Trainer follows it, as in the desktop app's sidebar
 * (2026-11-30: it was a section of Analysis), behind the same gate as
 * Analysis. Reports and Players are the desktop app's two screens of the
 * same names, side by side as in its sidebar (2026-11-30: Players was a
 * switch under "Statistics"). A signed-out visitor sees three tabs (forum,
 * convert, solver) and a signed-in player with hands eight. The strip never
 * scrolls: on a narrow window the tabs wrap onto a second line
 * (`.shell__tabs`).
 *
 * "Get the app" (`/download`, the desktop app's page) is the strip's last
 * entry, for everyone, marked with the download arrow. It used to be a pill
 * of its own beside the status chip, which the tabs ran into once six of
 * them shared the row.
 */
const TABS: Array<{ id: ShellTab; label: (en: Dict) => string; path: string; download?: true }> = [
  { id: "forum", label: (en) => en.nav.forum, path: paths.home() },
  { id: "convert", label: (en) => en.nav.convert, path: paths.convert() },
  { id: "hands", label: (en) => en.nav.hands, path: paths.hands() },
  { id: "reports", label: (en) => en.nav.reports, path: paths.reports() },
  { id: "players", label: (en) => en.nav.players, path: paths.players() },
  // Analytics is Analysis' first tab and its default (`/analysis` redirects there).
  { id: "analysis", label: (en) => en.nav.analysis, path: paths.analysisStats() },
  { id: "solver", label: (en) => en.nav.solver, path: paths.solver() },
  { id: "trainer", label: (en) => en.nav.trainer, path: paths.trainer() },
  // All-in or Fold: the desktop app's section, for accounts with AoF access only (`aofAccess`).
  { id: "aof", label: (en) => en.nav.aof, path: paths.aof() },
  { id: "download", label: (en) => en.download.getApp, path: paths.download(), download: true },
];

/** Tabs offered to everyone, with or without a library. */
const OPEN_TABS: readonly ShellTab[] = ["forum", "convert", "solver", "download"];

interface AppShellProps {
  /** Null on routes with no tab (e.g. 404). */
  tab: ShellTab | null;
  /**
   * Whether the hand-history, Reports and Players tabs are offered at all.
   *
   * False for a visitor with nothing in them — signed out, or signed in with an
   * empty library. A tab that can only lead to "you have no hands" is an
   * invitation to a dead end, so it stays out of the bar until there is
   * something behind it, and the bar collapses to the one thing the app does
   * for a first-time visitor. Reports and Players sit behind the same gate for
   * the same reason, and a stronger one: a HUD over zero hands is not an empty
   * screen, it is a screen of dashes that looks broken. Analysis is the same
   * case as Reports.
   */
  showHistoryTab: boolean;
  dbConfigured: boolean;
  /** Tabs whose feature the account's plan lacks (R6.2): marked Pro. Empty while enforcement is off. */
  lockedTabs?: readonly ShellTab[];
  /** The content runs edge to edge with a small margin (the Solver library), not in the centred column. */
  wide?: boolean;
  children: ReactNode;
}

export function AppShell({
  tab,
  showHistoryTab,
  dbConfigured,
  lockedTabs = [],
  wide = false,
  children,
}: AppShellProps) {
  const en = useDict();
  // The forum, the converter and the Solver library are for everyone; the
  // library, Reports and the rest wait until there is something in them.
  // All-in or Fold only for an account with AoF access (an admin, or an approved Pro), as in the app.
  const aofAccess = useMyProfile().profile?.aofAccess === true;
  const tabs = TABS.filter((entry) => (entry.id === "aof" ? aofAccess : OPEN_TABS.includes(entry.id) || showHistoryTab));
  // A press on a tab (or the logo) waits for the server; the bar says so.
  const navPending = useNavPendingState();

  return (
    <NavPendingProvider report={navPending.report}>
      <div className={`shell${tabs.length > 1 ? " shell--mnav" : ""}`}>
        <header className="shell__bar">
          <div className={`shell__bar-inner ${tabs.length > 1 ? "" : "shell__bar-inner--no-tabs"}`}>
            <BrandMark />

            {/* One tab is not a choice — rendering it would be a permanently
                selected label next to the logo. */}
            {tabs.length > 1 ? (
              <nav className="shell__tabs" role="tablist" aria-label={en.nav.sections}>
                {tabs.map((entry) => (
                  <Link
                    key={entry.id}
                    role="tab"
                    href={entry.path}
                    aria-selected={tab === entry.id}
                    className={`shell__tab ${entry.download ? "shell__tab--app" : ""} ${tab === entry.id ? "is-active" : ""}`}
                    title={entry.download ? en.download.getAppLabel : undefined}
                  >
                    <span className="shell__tab-label">
                      {entry.download ? <DownloadArrow /> : null}
                      <span className="shell__tab-text">{entry.label(en)}</span>
                      {lockedTabs.includes(entry.id) ? <ProBadge /> : null}
                    </span>
                    <NavPending />
                  </Link>
                ))}
              </nav>
            ) : null}

            <div className="shell__bar-end">
              <DbStatusChip configured={dbConfigured} />
              <NotificationsBell />
              <span className="shell__desk-only">
                <LanguageSwitch />
              </span>
              <PlanBarLink />
              <UserMenu />
            </div>
          </div>
          <NavProgressLine pending={navPending.pending} />
        </header>

        {/* Rendered by the shell, not by each screen, so `requestSignIn()` works
            from anywhere in the tree. The shared-hand page has no shell and
            therefore never shows it — a stranger following a link is not
            someone to put a sign-up form in front of. */}
        <AuthDialog />

        {!dbConfigured ? <p className="shell__offline-banner">{en.shell.offlineBanner}</p> : null}

        <main className={`shell__main${wide ? " shell__main--wide" : ""}`}>{children}</main>

        {/* R6.5: the terms, the privacy policy and the takedown path, from every page. */}
        <footer className="shell__footer">
          <nav aria-label={en.legal.links.label} className="shell__footer-links">
            <Link href={paths.terms()}>
              {en.legal.links.terms}
                <NavPending mark={false} />
            </Link>
            <Link href={paths.privacy()}>
              {en.legal.links.privacy}
                <NavPending mark={false} />
            </Link>
            <Link href={paths.takedown()}>
              {en.legal.links.takedown}
                <NavPending mark={false} />
            </Link>
          </nav>
        </footer>

        {/* Bug reports, feature requests and questions, from every page (on a
            phone it lives in the More sheet instead). */}
        <FeedbackButton />

        {/* < 900px: the bottom tab bar and its More sheet. */}
        {tabs.length > 1 ? (
          <MobileNav
            tabs={tabs.map((entry) => ({ id: entry.id, label: entry.label(en), path: entry.path }))}
            active={tab}
            hasHistory={showHistoryTab}
          />
        ) : null}
      </div>
    </NavPendingProvider>
  );
}

/** The download arrow on the "Get the app" tab. */
function DownloadArrow() {
  return (
    <svg
      className="shell__tab-icon"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M10 3v10M5.5 8.8 10 13.3l4.5-4.5M4 17h12" />
    </svg>
  );
}
