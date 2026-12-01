import type { Metadata } from "next";
import { LeaksScreen } from "./LeaksScreen";
import { getDict } from "../../../lib/i18n/server";
import { paths } from "../../../lib/routes";

/**
 * Top leaks: the three spots that cost the most EV in heads-up pots, as the
 * desktop app's Analysis tab of the same name (2026-11-30; it replaced the
 * full leak finder of phase A6).
 *
 * Private and not indexed, like `/analysis`: every number on it is one
 * account's own decisions behind RLS (`robots.ts` keeps `/analysis` disallowed
 * apart from the public learn and charts pages). The period and the kind live
 * in the query string, read here so the first render is the view the address
 * names.
 */

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return {
    title: en.meta.analysisLeaks.title,
    description: en.meta.analysisLeaks.description,
    alternates: { canonical: paths.analysisLeaks() },
    robots: { index: false, follow: false },
  };
}

export default async function AnalysisTopLeaksPage({ searchParams }: PageProps) {
  return <LeaksScreen query={await searchParams} />;
}
