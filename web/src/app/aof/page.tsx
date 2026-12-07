import type { Metadata } from "next";
import { AofSection } from "./AofSection";
import { getDict } from "../../lib/i18n/server";
import { paths } from "../../lib/routes";

/**
 * All-in or Fold (docs/AOF-SYNC.md S4): the desktop app's section of the
 * same name, with its tabs - the equilibrium tables, then the tracker's
 * Pool, Adjust and Me over the account's AoF hands (`public.aof_hands`).
 *
 * Private and not indexed: one account's own hands behind RLS, and only for
 * accounts with AoF access (`robots.ts` disallows `/aof`). Client-rendered.
 */
export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return {
    title: en.meta.aof.title,
    description: en.meta.aof.description,
    alternates: { canonical: paths.aof() },
    robots: { index: false, follow: false },
  };
}

export default function AofPage() {
  return <AofSection />;
}
