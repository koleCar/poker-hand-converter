/**
 * Reports (guideline §6 "Izvještaji": winnings and all-in EV graphs, results
 * by position and situation), on both surfaces (R4.5c). One filter row - the
 * Hands screen's chips, with the groups a report sums by, and Reports' own
 * saved filters where the surface keeps them - over:
 *
 * - the summary: hands, the result in the graph's unit (money or big
 *   blinds), bb/100 and the all-in EV bb/100;
 * - the win-rate graph (`stats/WinrateGraph`): total, showdown,
 *   non-showdown and all-in EV, cumulative over hands, in big blinds or in
 *   money;
 * - the statistics as matrices (`ReportStats.tsx`, as an opponent's
 *   profile shows them): by position, postflop by street, each with its
 *   reliability (R2.5), the user's own (R2.10, the desktop's) after them;
 * - the breakdowns (`Breakdown.tsx`).
 *
 * Every number is the surface's `ReportSource`'s (the desktop's store, the
 * web's server summaries), in the R2.4 `Shown` shape; money is refused as
 * the web always refused it (chips with cash: no result; two currencies: big
 * blinds only). On a library with both cash and tournaments the report
 * shows one kind - the Cash / Tournaments toggle's, else the one with more
 * hands (`hands/gameKind.ts`) - so there is always a result and a graph. A
 * surface that keeps the kind itself (the desktop's sidebar) passes it as
 * `kind`, and the screen has no toggle of its own.
 *
 * The desktop app's screen (R2.7b, `app/src/screens/Reports.tsx` before
 * R4.5c), lifted out of it: the filter, the tab and where they live (the
 * app's route and memory, the web's page state) are the surface's, and so
 * are the notices, the empty text and the states' look; the web adds its
 * own panels in the two slots (`afterSummary`, `footer`).
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { FilterBar } from "../hands/FilterBar";
import { EMPTY_FILTER, activeGroups, toQuery, type FilterState } from "../hands/filter";
import { bigBlindsIn, countIn, signedMoney, unitOf } from "../hands/format";
import { pinKind, type GameKind } from "../hands/gameKind";
import { groupsHiddenFor, holdSurfaceKind } from "../hands/groups";
import { KindToggle } from "../hands/KindToggle";
import type { HandFacets, HandFilter } from "../hands/model";
import { useUiStrings } from "../i18n";
import { RailLoader } from "../loader/RailLoader";
import { useStatTip } from "../stats/StatTip";
import { StatValue } from "../stats/StatValue";
import { WinrateGraph, type WinrateGraphMoney } from "../stats/WinrateGraph";
import { Breakdown, isTab, needsBreakdowns, type Tab } from "./Breakdown";
import { shownOf } from "./definitions";
import type { Definition, Report, ReportSource, Units } from "./model";
import styles from "./Reports.module.css";
import { ReportStats, type OnPickStat } from "./ReportStats";
import { useReport } from "./useReport";
import { Dismissible } from "../notice/Dismissible";

export { isTab, type Tab };

/** The money view's currency, when the sample has one (Analytics shares it). */
export function moneyOf(units: Units): WinrateGraphMoney | null {
  // Several currencies: money only when the app converted it into one.
  if (units.mixedKind || (units.mixedCurrency && !units.converted) || units.currency === null || units.minorUnits === null) {
    return null;
  }
  const unit = unitOf({ currency: units.currency, currencySymbol: units.symbol ?? "", minorUnits: units.minorUnits });
  const minorUnits = units.minorUnits;
  return { minorUnits, format: (amount: number) => signedMoney(unit, Math.round(amount * minorUnits)) };
}

export interface ReportsScreenProps {
  source: ReportSource;
  /** The definitions every `stats` list is matched to; `null` while they load. */
  definitions: readonly Definition[] | null;
  /** The reader's filter; `null` until they set one. */
  chosen: FilterState | null;
  onChoose: (filter: FilterState) => void;
  tab: Tab;
  onTab: (tab: Tab) => void;
  /** The heading's words, and its level on the surface's page. */
  title: string;
  titleTag?: "h1" | "h2";
  /**
   * The title for assistive technology only (the desktop, where the sidebar
   * names the screen): the header row is then the count on the left and the
   * Cash | Tournaments toggle on the right.
   */
  hideTitle?: boolean;
  /**
   * The kind of game the surface shows, chosen elsewhere (the desktop's
   * sidebar): the report holds to it and has no Cash / Tournaments toggle.
   */
  kind?: GameKind;
  /** Under the filters: the surface's lines (a recompute, a rebuild). */
  notice?: ReactNode;
  /** No hands at all, in the surface's words. */
  emptyText: string;
  /** The loading, empty and error states, in the surface's own look. */
  renderState: (kind: "loading" | "empty" | "error", text: string) => ReactNode;
  /** Hide the starting hands (the desktop while a poker table is open). */
  hideHandChart?: boolean;
  /**
   * (R6.4) The breakdowns by situation are held back (full reports are Pro):
   * this shows in their tabs instead, and they are never asked for.
   */
  situationsLock?: ReactNode;
  /** Between the summary and the graph: the surface's own panel (the web's HUD tiles). */
  afterSummary?: (report: Report) => ReactNode;
  /** After the breakdowns: the surface's own panels over the same filter (the web's sessions and opponents). */
  footer?: (query: HandFilter, report: Report | null) => ReactNode;
  /** A new value reads everything again (the web's rebuild finishing). */
  reloadToken?: unknown;
}

export function ReportsScreen({
  source,
  definitions,
  chosen,
  onChoose,
  tab,
  onTab,
  title,
  titleTag: Title = "h1",
  hideTitle = false,
  kind,
  notice,
  emptyText,
  renderState,
  hideHandChart = false,
  situationsLock,
  afterSummary,
  footer,
  reloadToken = 0,
}: ReportsScreenProps) {
  const ui = useUiStrings();
  const r = ui.reports;
  const [facetsSeen, setFacetsSeen] = useState<HandFacets | null>(null);
  // Cash and tournaments never add up: a filter that does not pick one kind
  // shows the one with more hands, and the toggle says which (the Game
  // chip's counts, which leave its own choice out, decide).
  const filter = useMemo(
    () =>
      kind === undefined
        ? pinKind(chosen ?? EMPTY_FILTER, facetsSeen).filter
        : holdSurfaceKind(chosen ?? EMPTY_FILTER, kind, facetsSeen),
    [chosen, kind, facetsSeen],
  );
  const query = useMemo(() => toQuery(filter), [filter]);
  // The first report waits for the counts that pick its kind.
  const state = useReport(source, query, facetsSeen !== null, reloadToken);
  const { report, facets, wantBreakdowns } = state;
  if (facets !== null && facets !== facetsSeen) {
    setFacetsSeen(facets);
  }
  const [unit, setUnit] = useState<"bb" | "money">("bb");
  const loadFacets = useCallback((draft: HandFilter) => source.facets(draft), [source]);

  const situationsLocked = situationsLock !== undefined && situationsLock !== null;
  useEffect(() => {
    if (needsBreakdowns(tab) && !situationsLocked) wantBreakdowns();
  }, [tab, wantBreakdowns, situationsLocked]);

  const money = report ? moneyOf(report.units) : null;
  const shownUnit = unit === "money" && money ? "money" : "bb";
  const filtered = activeGroups(filter) > 0;

  // Another filter's report on its way: the previous one stays, dimmed.
  const refetching = state.loading && report !== null;

  let body;
  if (state.error !== null && report === null) {
    body = renderState("error", r.storeError(state.error));
  } else if (report === null || definitions === null) {
    body = renderState("loading", r.loading);
  } else if (report.summary.hands === 0 && report.graph.hands === 0) {
    body = renderState("empty", filtered ? r.noMatch : emptyText);
  } else {
    body = (
      <ReportBody
        report={report}
        definitions={definitions}
        unit={shownUnit}
        money={money}
        onUnit={setUnit}
        afterSummary={afterSummary}
        // A cell clicked: its statistic's hands (and its position) join the filter.
        onPick={(stat, position) =>
          onChoose({ ...filter, ...(stat ? { stat } : {}), ...(position ? { positions: [position] } : {}) })
        }
      />
    );
  }

  return (
    <div className={styles.screen} aria-busy={state.loading}>
      <header className={hideTitle ? `${styles.top} ${styles.row}` : styles.top}>
        <Title className={hideTitle ? styles.visuallyHidden : styles.title}>{title}</Title>
        {report ? (
          <span className={styles.count} aria-live="polite">
            {r.count(report.graph.hands)}
          </span>
        ) : null}
        {refetching ? <RailLoader size="inline" label={r.loading} /> : null}
        {hideTitle ? <span className={styles.spacer} /> : null}
        {kind === undefined ? <KindToggle filter={filter} facets={facetsSeen} onChange={onChoose} /> : null}
      </header>
      <FilterBar
        filter={filter}
        facets={facets}
        onChange={onChoose}
        features={source.filters}
        hideGroups={groupsHiddenFor(kind)}
        screen="reports"
        saved={source.savedFilters}
        loadFacets={loadFacets}
      />
      {notice}
      {report?.units.mixedKind ? <Dismissible className={styles.warning}>{r.units.mixedKind}</Dismissible> : null}
      {report && !report.units.mixedKind && report.units.mixedCurrency ? (
        <Dismissible className={styles.notice}>
          {report.units.converted && report.units.currency ? r.units.converted(report.units.currency) : r.units.mixedCurrency}
        </Dismissible>
      ) : null}
      {report && report.graph.allInEv.pending > 0 ? (
        <Dismissible className={styles.notice} role="status" messageKey="ev-pending">
          {r.evPending(report.graph.allInEv.pending)}
        </Dismissible>
      ) : null}
      <div className={`${styles.results} rail-dims`} aria-busy={refetching}>
      {body}
      {report && definitions && (report.summary.hands > 0 || report.graph.hands > 0) ? (
        <Breakdown
          report={report}
          breakdowns={state.breakdowns}
          loading={state.breakdownsLoading}
          definitions={definitions}
          facets={facets}
          tab={tab}
          onTab={onTab}
          hideHandChart={hideHandChart}
          situationsLock={situationsLocked ? situationsLock : undefined}
        />
      ) : null}
      </div>
      {footer ? footer(query, report) : null}
    </div>
  );
}

function ReportBody({
  report,
  definitions,
  unit,
  money,
  onUnit,
  afterSummary,
  onPick,
}: {
  report: Report;
  definitions: readonly Definition[];
  unit: "bb" | "money";
  money: WinrateGraphMoney | null;
  onUnit: (unit: "bb" | "money") => void;
  afterSummary?: (report: Report) => ReactNode;
  onPick: OnPickStat;
}) {
  const ui = useUiStrings();
  const r = ui.reports;
  const tip = useStatTip();
  const [zoomSlot, setZoomSlot] = useState<HTMLDivElement | null>(null);
  const { units } = report;
  // The hands and the result are the graph's end - every hand whose money
  // moved, bomb pots included - so the figures and the curve agree. The
  // statistics (bb/100 with them) keep their own sample: bomb pots out.
  const end = report.graph.buckets[report.graph.buckets.length - 1];
  const summary = {
    ...report.summary,
    hands: Math.max(report.summary.hands, report.graph.hands),
    net: report.summary.net !== null && end?.cumNet != null ? end.cumNet : report.summary.net,
    netBbMilli: report.summary.netBbMilli !== null && end ? end.cumNetBbMilli : report.summary.netBbMilli,
  };
  const moneyUnit =
    units.currency !== null && units.minorUnits !== null
      ? unitOf({ currency: units.currency, currencySymbol: units.symbol ?? "", minorUnits: units.minorUnits })
      : null;
  const tone = (value: number | null) =>
    value === null || value === 0 ? "" : value > 0 ? styles.up : styles.down;
  const bb100 = shownOf(definitions, summary.stats, "bb_per_100", summary.ids);
  const ev100 = shownOf(definitions, summary.stats, "allin_ev_bb_per_100", summary.ids);

  return (
    <>
      <section className={styles.summary} aria-label={r.summary.label}>
        <dl className={`${styles.tiles} rail-stagger`}>
          <div className={styles.tile}>
            <dt>{r.summary.hands}</dt>
            <dd>{countIn(ui.intlLocale, summary.hands)}</dd>
          </div>
          <div className={styles.tile}>
            <dt>{r.summary.result}</dt>
            {/* One result, in the graph's unit: money or big blinds. */}
            {unit === "money" ? (
              <dd className={tone(summary.net)}>
                {summary.net !== null && moneyUnit ? signedMoney(moneyUnit, summary.net) : "—"}
              </dd>
            ) : (
              <dd className={tone(summary.netBbMilli)}>
                {summary.netBbMilli !== null ? `${bigBlindsIn(ui.intlLocale, summary.netBbMilli)} bb` : "—"}
              </dd>
            )}
          </div>
          {bb100 ? (
            <div className={styles.tile}>
              <dt {...tip.on({ definition: bb100.definition })}>{r.summary.bb100}</dt>
              <dd className={tone(bb100.shown.value)}>
                <StatValue shown={bb100.shown} unit={bb100.definition.format.unit} definition={bb100.definition} />
              </dd>
            </div>
          ) : null}
          {ev100 ? (
            <div className={styles.tile}>
              <dt {...tip.on({ definition: ev100.definition })}>{r.summary.evBb100}</dt>
              <dd className={tone(ev100.shown.value)}>
                <StatValue shown={ev100.shown} unit={ev100.definition.format.unit} definition={ev100.definition} />
              </dd>
            </div>
          ) : null}
        </dl>
        {tip.layer}
      </section>

      {afterSummary ? afterSummary(report) : null}

      <section className={styles.card} aria-labelledby="reports-graph">
        <div className={styles.cardHead}>
          <h2 id="reports-graph" className={styles.cardTitle}>
            {r.graph.heading}
          </h2>
          <div className={styles.graphTools}>
            {/* The graph's zoom controls land here, in the head row. */}
            <div ref={setZoomSlot} className={styles.zoomSlot} />
            <div className={styles.unitSwitch} role="group" aria-label={r.graph.unit}>
              <button type="button" aria-pressed={unit === "bb"} onClick={() => onUnit("bb")}>
                {r.graph.bigBlinds}
              </button>
              <button
                type="button"
                aria-pressed={unit === "money"}
                disabled={money === null}
                onClick={() => onUnit("money")}
              >
                {units.minorUnits !== null && units.minorUnits <= 1 ? r.graph.chips : r.graph.money}
              </button>
            </div>
          </div>
        </div>
        <WinrateGraph graph={report.graph} unit={unit} money={money} toolbarSlot={zoomSlot} />
      </section>

      <section className={styles.card} aria-label={r.stats.heading}>
        <ReportStats report={report} definitions={definitions} onPick={onPick} />
        <p className={styles.muted}>{r.stats.note}</p>
      </section>
    </>
  );
}
