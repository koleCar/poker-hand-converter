import type { Metadata } from "next";
import { ReportsPage } from "./ReportsPage";
import { getDict } from "../../lib/i18n/server";
import { paths } from "../../lib/routes";

/**
 * Reports: the desktop app's Reports screen (CLAUDE.md "The web follows the
 * app"; it was "Statistics" at `/stats` until 2026-11-30, which redirects
 * here). The breakdown tab is in the address (`?tab=`), as the app's
 * `#/reports/<tab>`.
 *
 * Deliberately *not* behind the `redirectWhenEmpty` gate the library uses. The
 * tab stays hidden from the bar until there is a library behind it, but a typed
 * or bookmarked `/reports` renders the screen and lets it explain itself —
 * "sign in", "nothing saved yet", "reports are not set up on this database".
 * Bouncing someone to the converter would answer a question they asked by
 * pretending they did not.
 */
export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return {
    title: en.meta.reports.title,
    description: en.meta.reports.description,
    alternates: { canonical: paths.reports() },
    robots: { index: false, follow: true },
  };
}

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  return <ReportsPage tab={typeof tab === "string" ? tab : null} />;
}
