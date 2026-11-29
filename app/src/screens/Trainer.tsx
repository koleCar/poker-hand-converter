/**
 * The Trainer screen: the web's Trainer (`/analysis/train`) in the app - a
 * spot on a table, the moves as buttons, the grade, the strategy for the
 * hand and why; "For you" deals the spots of your own biggest leaks from
 * this computer's analysed hands. A Pro feature (`ROUTE_FEATURE`), and a
 * screen that helps with play: hidden while a poker table is open (A10).
 *
 * From Analytics (docs/ANALYTICS.md Step 9) the screen's route parameter is
 * the Trainer's query (`#/trainer/<from=analytics&stat=…>`): that spot's
 * session opens straight away, and the parameter is dropped once it has
 * (a reload then continues the session, it does not deal "Play it" again).
 * Overview's "Practise the plan ▸" brings `from=plan&p=…`: the plan's sheet,
 * then its spots one after another.
 */
import { useEffect, useState } from "react";
import { RailLoader } from "@rail/ui/loader/RailLoader";

import { useT } from "../i18n";
import { useAppKind } from "../lib/gameKind";
import { replaceParam, useRouteParam } from "../lib/router";
import { analyticsLink, planLink, Trainer as WebTrainer, TrainerHostProvider, type AnalyticsLink, type PlanSpot } from "../trainer/door";
import { storedSettings, useAppTrainerHost, useOutboxFlush } from "../trainer/host";

/** What the route parameter brings from Analytics: one spot's link, or the plan's spots. */
interface FromAnalytics {
  link: AnalyticsLink | null;
  plan: PlanSpot[] | null;
}

/** An Analytics link (one spot, or Overview's plan) in the route parameter, or null. */
export function linkOfParam(param: string | null, set: string): FromAnalytics | null {
  if (!param) return null;
  const query = new URLSearchParams(param);
  const plan = planLink(query, set);
  if (plan) return { link: null, plan };
  const link = analyticsLink(query, set);
  return link ? { link, plan: null } : null;
}

export function Trainer() {
  const t = useT();
  const [initial] = useState(storedSettings);
  const param = useRouteParam();
  // A link read once per arrival: a new one (another "Practise") opens its session anew.
  const readLink = (value: string | null) => {
    const read = linkOfParam(value, initial.set);
    return read && value ? { param: value, link: read } : null;
  };
  const [seen, setSeen] = useState(param);
  const [link, setLink] = useState<{ param: string; link: FromAnalytics } | null>(() => readLink(param));
  if (param !== seen) {
    setSeen(param);
    const read = readLink(param);
    if (read) setLink(read);
  }
  // Once read, the link leaves the address.
  useEffect(() => {
    if (link) replaceParam("trainer", null);
  }, [link]);
  // "For you" deals the leaks of the kind of game chosen in the sidebar.
  const kinds = useAppKind();
  const host = useAppTrainerHost(kinds.kind);
  useOutboxFlush();
  // "For you" reads one kind of game's leaks: wait for the kind (a moment, once).
  if (kinds.kind === null) return <RailLoader size="page" centered label={t.analysis.loading} />;
  return (
    <TrainerHostProvider host={host}>
      <WebTrainer key={link?.param ?? ""} initial={initial} analytics={link?.link.link ?? null} plan={link?.link.plan ?? null} />
    </TrainerHostProvider>
  );
}
