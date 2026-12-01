import type { Metadata } from "next";
import { PlanScreen } from "./PlanScreen";
import { getDict } from "../../../lib/i18n/server";
import { paths } from "../../../lib/routes";

/**
 * The study plan (`docs/ANALYSIS-PLAN.md` §7, phase A8b): this week's focus
 * from the leak finder, and its checklist.
 *
 * Reached from the Trainer's plan card (`/analysis/plan` redirects here).
 * Private and not indexed: the plan is one account's own leaks and hands
 * behind RLS, and `robots.ts` disallows `/trainer`.
 */

export async function generateMetadata(): Promise<Metadata> {
  const en = await getDict();
  return {
    title: en.meta.trainerPlan.title,
    description: en.meta.trainerPlan.description,
    alternates: { canonical: paths.trainerPlan() },
    robots: { index: false, follow: false },
  };
}

export default function TrainerPlanPage() {
  return <PlanScreen />;
}
