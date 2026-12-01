/**
 * The Analysis screen's views in the address (R5.4): `#/analysis/<view>`.
 *
 * - `stats` (Analytics, docs/ANALYTICS.md: the default), with
 *   `?view=streets|stats|pool` (Overview by default) or `?stat=<id>` (a
 *   stat's drill-down, Step 8);
 * - `leaks`, with `?period=all` (the last 30 days of play by default);
 * - `multiway`, `bomb`: the pot kinds' own tabs (analysis/45);
 * - `hand`, with `?key=<hand key>&a=<action index>&back=<the view it came from>`.
 *
 * The Hand review tab (`session`) is gone (2026-11-30): Analytics took its
 * place, so an old `#/analysis/session` link opens Analytics.
 *
 * Pure: the tests run it.
 */
import { isAnalyticsView, type AnalyticsView } from "@rail/ui/analytics/view";

export type AnalysisTab = "stats" | "leaks" | "multiway" | "bomb";

/** Analytics first (the default); analysis/45: Leaks reads heads-up pots only, multiway and bomb pots have their own tabs. */
export const ANALYSIS_TABS: readonly AnalysisTab[] = ["stats", "leaks", "multiway", "bomb"];

export type AnalysisView =
  | { kind: "leaks"; period: "30d" | "all" }
  | { kind: "stats"; view: AnalyticsView; stat: string | null }
  | { kind: "multiway" }
  | { kind: "bomb" }
  | { kind: "hand"; key: string; actionIndex: number | null; back: string | null };

function split(param: string | null): [string, URLSearchParams] {
  if (!param) return ["", new URLSearchParams()];
  const at = param.indexOf("?");
  return at < 0 ? [param, new URLSearchParams()] : [param.slice(0, at), new URLSearchParams(param.slice(at + 1))];
}

export function parseView(param: string | null): AnalysisView {
  const [name, q] = split(param);
  if (name === "leaks") return { kind: "leaks", period: q.get("period") === "all" ? "all" : "30d" };
  if (name === "multiway") return { kind: "multiway" };
  if (name === "bomb") return { kind: "bomb" };
  if (name === "hand") {
    const key = q.get("key");
    if (key) {
      const a = Number(q.get("a"));
      return { kind: "hand", key, actionIndex: q.has("a") && Number.isInteger(a) && a >= 0 ? a : null, back: q.get("back") };
    }
  }
  // Analytics, the default: `stats`, nothing, or an old `session` link.
  const view = name === "stats" ? q.get("view") : null;
  return { kind: "stats", view: isAnalyticsView(view) ? view : "overview", stat: (name === "stats" && q.get("stat")) || null };
}

export function viewParam(view: AnalysisView): string {
  const q = new URLSearchParams();
  if (view.kind === "leaks") return view.period === "all" ? "leaks?period=all" : "leaks";
  if (view.kind === "multiway" || view.kind === "bomb") return view.kind;
  if (view.kind === "hand") {
    q.set("key", view.key);
    if (view.actionIndex !== null) q.set("a", String(view.actionIndex));
    if (view.back) q.set("back", view.back);
    return `hand?${q}`;
  }
  if (view.view !== "overview") q.set("view", view.view);
  if (view.stat) q.set("stat", view.stat);
  return q.toString() ? `stats?${q}` : "stats";
}

/** The tab a view belongs to (a hand: the one it came from). */
export function tabOf(view: AnalysisView): AnalysisTab {
  if (view.kind === "hand") {
    const back = view.back ? parseView(view.back) : null;
    return back && back.kind !== "hand" ? back.kind : "stats";
  }
  return view.kind;
}
