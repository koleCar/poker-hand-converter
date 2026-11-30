/**
 * Top leaks' address (`/analysis/leaks`), as the desktop app's
 * (`app/src/screens/analysis/view.ts`): `?period=all` for all time, the last
 * 30 days of play by default; and, the web having no sidebar to choose it,
 * `?kind=` (`analysisKind.ts`). A whitelist: anything else is dropped.
 */

import type { GameKind } from "@rail/ui/hands/gameKind";
import { parseTopPeriod, type TopPeriod } from "../../../lib/analysis/topLeaks";
import { KIND_KEY, parseKind } from "../analysisKind";

type Source = URLSearchParams | Record<string, string | string[] | undefined>;

export interface TopLeaksAddress {
  period: TopPeriod;
  kind: GameKind | null;
}

export function parseTopLeaksQuery(source: Source): TopLeaksAddress {
  const raw = source instanceof URLSearchParams ? source.get("period") : source.period;
  return { period: parseTopPeriod(Array.isArray(raw) ? raw[0] : raw) ?? "30d", kind: parseKind(source) };
}

/** The query without the `?`; empty for the default view. */
export function topLeaksQuery(address: TopLeaksAddress): string {
  const params = new URLSearchParams();
  if (address.period === "all") params.set("period", "all");
  if (address.kind) params.set(KIND_KEY, address.kind);
  return params.toString();
}

/** What a hand opened from Top leaks carries, so its Back link returns to the same view (`AnalysisHandView`). */
export function backFromTopLeaks(address: TopLeaksAddress): string {
  const query = topLeaksQuery(address);
  return query ? `from=leaks&${query}` : "from=leaks";
}
