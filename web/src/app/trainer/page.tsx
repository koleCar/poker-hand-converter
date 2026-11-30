import type { Metadata } from "next";
import { TrainScreen } from "./TrainScreen";
import { getDict } from "../../lib/i18n/server";
import { paths } from "../../lib/routes";

/**
 * The Trainer (`docs/TRAINER.md`, phase A7): spots on a table and drills of
 * your own mistakes. A top-level tab since 2026-11-30, as in the desktop app
 * (`/analysis/train` redirects here, `next.config.ts`).
 *
 * Private and not indexed: drills are one account's own decisions behind
 * RLS, and `robots.ts` disallows `/trainer`. The mode and its settings live
 * in the query string, read here so the first render is the trainer the
 * address names (Analytics' "Practise this" is a link).
 */

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return {
    title: en.meta.trainer.title,
    description: en.meta.trainer.description,
    alternates: { canonical: paths.trainer() },
    robots: { index: false, follow: false },
  };
}

export default async function TrainerPage({ searchParams }: PageProps) {
  return <TrainScreen query={await searchParams} />;
}
