import type { Metadata } from "next";
import { HandsRoute } from "./HandsRoute";
import { getDict } from "../../lib/i18n/server";
import { paths } from "../../lib/routes";

/**
 * Hands - browse, filter and replay saved hands: the desktop app's Hands
 * screen, under its name (2026-11-30, "the web follows the app"; it was the
 * "Hand history" at `/library`).
 *
 * `/library`, `/replay` and `/replayer` all 308 here from `next.config.ts`.
 *
 * Not indexed, and not server-rendered with content: everything on it is one
 * account's own rows behind RLS. There is nothing here for a crawler and
 * nothing a shared render could safely cache.
 */
export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return {
    title: en.meta.hands.title,
    description: en.meta.hands.description,
    alternates: { canonical: paths.hands() },
    robots: { index: false, follow: true },
  };
}

export default function HandsPage() {
  return <HandsRoute />;
}
