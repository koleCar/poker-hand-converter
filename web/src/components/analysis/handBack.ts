/**
 * Where a hand's analysis (`/analysis/h/<id>`, `AnalysisHandView.tsx`) goes
 * Back to, by the `?from=` of the link that opened it: an Analytics stat's
 * drill-down (`from=stats&stat=<id>`), Top leaks with its period and kind
 * (`from=leaks`), Multiway (`from=multiway`), Bomb pots (`from=bomb`),
 * Hands (`from=hands`); anything else, Analytics. Pure: the tests run it.
 */

import { paths } from "../../lib/routes";
import { parseTopLeaksQuery, topLeaksQuery } from "./leaks/topLeaksQuery";

export type HandQuery = Record<string, string | string[] | undefined>;

export interface HandBack {
  href: string;
  /** Which words the link says: "Back to the stat", "Back to Hands", "Back to analysis". */
  to: "stat" | "hands" | "analysis";
}

export function backOf(query: HandQuery): HandBack {
  const stat = query.from === "stats" && typeof query.stat === "string" && query.stat !== "" ? query.stat : null;
  if (stat) return { href: paths.analysisStat(stat), to: "stat" };
  if (query.from === "leaks") return { href: paths.analysisLeaks(topLeaksQuery(parseTopLeaksQuery(query)) || undefined), to: "analysis" };
  if (query.from === "multiway") return { href: paths.analysisMultiway(), to: "analysis" };
  if (query.from === "bomb") return { href: paths.analysisBomb(), to: "analysis" };
  if (query.from === "hands") return { href: paths.library(), to: "hands" };
  return { href: paths.analysisStats(), to: "analysis" };
}
