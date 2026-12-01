/**
 * The three biggest leaks (R5.2, `docs/RAIL-PLAN.md`): Analysis' Top leaks
 * tab (heads-up pots, `TopLeaksTab.tsx`, as the desktop app's
 * `app/src/screens/analysis/TopLeaks.tsx`) and the Multiway tab's spots
 * (`potKind: "mw"`).
 *
 * - **Which three** is `rankTopLeaks` (`lib/analysis/topLeaks.ts`): EV lost in
 *   total, the leaks the sample can vouch for (A6's medium or high
 *   confidence) first, a thinner one with two mistakes or more only to fill an
 *   empty place, marked tentative. The leaks are `groupLeaks`' own.
 * - **Per leak**: what it is in words (the report's own title and spot), EV
 *   lost per 100 hands with the range the mistake rate's 95% interval gives,
 *   EV lost in all, how often (mistakes in the spot, with the interval),
 *   confidence, the target (the reference's best move; your actions against
 *   the reference's best move for the hands you held), was / now (the last 30
 *   days of play against the 30 before, A6's words), and up to five example
 *   hands, each opening its analysis at the decision.
 * - **Period**: the last 30 days of play (the default; counted back from the
 *   last day played) or all time. The scope (the kind of game) applies to
 *   both, and to the examples.
 *
 * The data are the stored leak sums (`analysis_top_leaks`,
 * `analysis_leak_examples`, `20270728090000_leak_summaries.sql`; a leak's
 * examples on its own table, `20271104120000_drills_by_table.sql`), so a
 * million hands open in well under a second. No AI-written summary: declined
 * for now (ANALYSIS-PLAN A8c).
 */

"use client";

import { RailLoader } from "@rail/ui/loader/RailLoader";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CardRow } from "@rail/ui/cards/PlayingCard";
import { encodePosition } from "@rail/ui/replayer/position";
import { groupLeaks, handsPot, handsTable, leakKind } from "../../../lib/analysis/leaks";
import {
  EXAMPLES_FETCH,
  TOP_PERIODS,
  leakSize,
  leakTrend,
  pickExamples,
  rankTopLeaks,
  type LeakTrend,
  type RankedLeak,
  type TopPeriod,
} from "../../../lib/analysis/topLeaks";
import { isMissingSchemaError } from "../../../lib/db/client";
import type { AnalysisFilters } from "../../../lib/db/analysis";
import { fetchLeakExamples, fetchTopLeaks, type LeakExampleRow, type TopLeaksReport } from "../../../lib/db/topLeaks";
import { useDict } from "../../../lib/i18n/client";
import { paths } from "../../../lib/routes";
import { dateFormat, useIntlLocale } from "../../stats/format";
import { GradeIcon } from "../GradeIcon";
import analysisStyles from "../analysis.module.css";
import reportStyles from "../reports/reports.module.css";
import { ConfidenceTag } from "./ConfidenceTag";
import { TrendTag } from "./TrendTag";
import styles from "./topLeaks.module.css";
import { Dismissible } from "@rail/ui/notice/Dismissible";

/** The migration the card needs, named in its not-installed note. An identifier, not prose. */
const TOP_LEAKS_MIGRATION = "supabase/migrations/20270728090000_leak_summaries.sql";

export interface TopLeakView extends RankedLeak {
  trend: LeakTrend;
}

interface Loaded {
  key: string;
  report: TopLeaksReport | null;
  top: TopLeakView[];
}

interface ExamplesAnswer {
  byLeak: Map<string, LeakExampleRow[]> | null;
  error: string | null;
}

interface Examples extends ExamplesAnswer {
  key: string;
}

/** The top three of a report: grouped, ranked, each with its was / now. Pure (exported for the tests). */
export function topOf(report: TopLeaksReport): TopLeakView[] {
  const leaks = groupLeaks(report.sample.rows, { hands: report.sample.hands });
  return rankTopLeaks(leaks).map((entry) => ({ ...entry, trend: leakTrend(entry.leak, report.now.rows, report.was.rows) }));
}

interface TopLeaksProps {
  /** The scope (the kind of game), as JSON. */
  scopeKey: string;
  /** Bumped after an upload: read again. */
  generation: number;
  /** The page's own address query, so a hand's Back link returns to it. */
  backQuery: string;
  /** The period to open on (tests; the card's toggle changes it). */
  initialPeriod?: TopPeriod;
  /** The period, when the page keeps it (Top leaks: in its address); else the card's own. */
  period?: TopPeriod;
  onPeriod?: (period: TopPeriod) => void;
  /** analysis/45: heads-up spots (default) or the Multiway page's (`mw`). */
  potKind?: "hu" | "mw";
  /** The card's heading is shown (the Multiway page's section); Top leaks is the tab's name already. */
  heading?: boolean;
  /** Shown when nothing is graded at all (Top leaks); the Multiway page shows nothing. */
  empty?: ReactNode;
}

export function TopLeaks({
  scopeKey,
  generation,
  backQuery,
  initialPeriod = "30d",
  period: asked,
  onPeriod,
  potKind = "hu",
  heading = true,
  empty = null,
}: TopLeaksProps) {
  const t = useDict().analysis.topLeaks;
  const [own, setOwn] = useState<TopPeriod>(initialPeriod);
  const period = asked ?? own;
  const setPeriod = onPeriod ?? setOwn;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [examples, setExamples] = useState<Examples | null>(null);
  const [error, setError] = useState<{ key: string; message: string; missing: boolean } | null>(null);
  const requestKey = `${scopeKey}|${period}|${generation}|${potKind}`;

  useEffect(() => {
    let live = true;
    const scope = JSON.parse(scopeKey) as AnalysisFilters;
    (async () => {
      const report = await fetchTopLeaks(scope, period, potKind);
      if (!live) return;
      const top = report ? topOf(report) : [];
      setLoaded({ key: requestKey, report, top });
      setError(null);
      if (!report || top.length === 0) {
        setExamples({ key: requestKey, byLeak: new Map(), error: null });
        return;
      }
      try {
        const byLeak = await fetchLeakExamples(scope, {
          // Each leak's own table (a spot key names none): a heads-up leak's examples, not the 6-max blinds'.
          // And, postflop, its own pot's: a 3-bet pot leak's examples, not the single-raised pots'.
          leaks: top.map(({ leak }) => ({ id: leak.id, keys: leak.keys, table: handsTable(leak.attrs, leak.level), pot: handsPot(leak.attrs) })),
          window: period === "30d" ? report.current : null,
          limit: EXAMPLES_FETCH,
        });
        if (live) setExamples({ key: requestKey, byLeak, error: null });
      } catch (reason) {
        if (live) setExamples({ key: requestKey, byLeak: null, error: reason instanceof Error ? reason.message : String(reason) });
      }
    })().catch((reason: unknown) => {
      if (live) {
        setError({
          key: requestKey,
          message: reason instanceof Error ? reason.message : String(reason),
          missing: isMissingSchemaError(reason),
        });
      }
    });
    return () => {
      live = false;
    };
  }, [scopeKey, period, generation, potKind, requestKey]);

  const current = loaded?.key === requestKey ? loaded : null;
  const failed = error?.key === requestKey ? error : null;
  const loading = !current && !failed;
  // Keep the last answer on screen while the next one loads.
  const shown = current ?? (failed ? null : loaded);
  const shownExamples = examples && shown && examples.key === shown.key ? examples : null;

  // Nothing graded at all.
  if (shown && !shown.report && !loading) return <>{empty}</>;

  return (
    <section
      data-card="top-leaks"
      className={`card stats-group ${styles.card}`}
      aria-labelledby={heading ? "top-leaks" : undefined}
      aria-label={heading ? undefined : t.heading}
      aria-busy={loading}
    >
      <div className={styles.head}>
        {heading ? (
          <h3 id="top-leaks" className={styles.heading}>
            {t.heading}
          </h3>
        ) : null}
        <div className={styles.periods} role="group" aria-label={t.period}>
          {TOP_PERIODS.map((value) => (
            <button
              key={value}
              type="button"
              className="btn btn--sm btn--ghost"
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
            >
              {t.periods[value]}
            </button>
          ))}
        </div>
      </div>

      {failed ? (
        failed.missing ? (
          <p className="muted">
            {t.notInstalledBefore}
            <code>{TOP_LEAKS_MIGRATION}</code>
            {t.notInstalledAfter}
          </p>
        ) : (
          <Dismissible className="notice notice--error">{t.failed(failed.message)}</Dismissible>
        )
      ) : null}
      {loading && !shown ? <RailLoader label={t.loading} showLabel centered /> : null}
      {shown?.report ? (
        <div className={`${styles.body} rail-dims`} aria-busy={loading}>
          <TopLeaksBody
            key={shown.key}
            report={shown.report}
            top={shown.top}
            examples={shownExamples}
            backQuery={backQuery}
          />
        </div>
      ) : null}
    </section>
  );
}

/** The card's body for one answer (exported for the tests: it renders without a database). */
export function TopLeaksBody({
  report,
  top,
  examples,
  backQuery,
}: {
  report: TopLeaksReport;
  top: readonly TopLeakView[];
  examples: ExamplesAnswer | null;
  backQuery: string;
}) {
  const t = useDict().analysis.topLeaks;
  const sample = report.sample;
  const window = report.period === "30d" ? report.current : null;
  return (
    <>
      <p className={styles.sample}>
        {sample.graded > 0 ? t.sample(sample.graded, sample.hands) : t.noneInPeriod}{" "}
        {window ? <span className="muted">{t.window(window.from, window.to)}</span> : null}
      </p>
      <p className={`muted ${styles.rule}`}>{t.rule}</p>
      {sample.graded > 0 && top.length === 0 ? <p className="muted">{t.none}</p> : null}
      {top.length > 0 ? (
        <ol className={`${styles.list} rail-stagger`}>
          {top.map((entry) => (
            <TopLeakItem
              key={entry.leak.id}
              entry={entry}
              examples={examples?.byLeak?.get(entry.leak.id) ?? null}
              examplesError={examples?.error ?? null}
              examplesLoading={!examples}
              backQuery={backQuery}
            />
          ))}
        </ol>
      ) : null}
    </>
  );
}

function TopLeakItem({
  entry,
  examples,
  examplesError,
  examplesLoading,
  backQuery,
}: {
  entry: TopLeakView;
  examples: LeakExampleRow[] | null;
  examplesError: string | null;
  examplesLoading: boolean;
  backQuery: string;
}) {
  const en = useDict().analysis;
  const t = en.topLeaks;
  const { leak, rank, tentative, trend } = entry;
  const title = en.leaks.title(leakKind(leak.attrs.taken, leak.attrs.best), leak.attrs);
  const context = en.leaks.fullContext(leak.attrs, leak.level, leak.partial);
  const name = en.leaks.name(title, context, leak.attrs.street);
  const size = leakSize(leak);
  const headingId = `top-leak-${rank}`;
  return (
    <li className={styles.leak} aria-labelledby={headingId}>
      <h4 id={headingId} className={styles.leakHead}>
        <span className={styles.rank}>{t.rank(rank)}</span>
        <span className={styles.name}>
          <span className={styles.title}>{title}</span>
          <span className={styles.context}>
            {context} · {en.leaks.streets[leak.attrs.street] ?? leak.attrs.street}
          </span>
        </span>
        {tentative ? <span className={styles.tentative}>{t.tentative}</span> : null}
      </h4>

      <div className={styles.figures}>
        <p className={styles.big}>
          <strong>{t.per100(leak.per100)}</strong>
          {size ? <span className="muted"> {t.per100Range(size.per100Interval.low, size.per100Interval.high)}</span> : null}
        </p>
        <p className="muted">{t.total(leak.evLossBb)}</p>
      </div>

      <p className={styles.line}>
        {size ? t.how(leak.mistakes, leak.spotDecisions, size.rate, size.rateInterval.low, size.rateInterval.high) : null}{" "}
        <ConfidenceTag leak={leak} />
      </p>
      {tentative ? <Dismissible className="notice notice--warn">{t.tentativeNote}</Dismissible> : null}

      <p className={styles.line}>
        <strong>{t.target(leak.attrs.best)}</strong>
      </p>
      <dl className={styles.mixes}>
        <div>
          <dt>{t.you}</dt>
          <dd>{en.leaks.detail.mix(leak.taken)}</dd>
        </div>
        <div>
          <dt>{t.reference}</dt>
          <dd>{en.leaks.detail.mix(leak.best)}</dd>
        </div>
      </dl>

      <p className={styles.line}>
        <span className="muted">{t.trendLabel}: </span>
        {t.trend(trend.now.mistakes, trend.now.spot, trend.was.mistakes, trend.was.spot)} <TrendTag trend={trend.trend} />
      </p>

      <ExampleHands
        leakName={name}
        rows={examples}
        error={examplesError}
        loading={examplesLoading}
        backQuery={backQuery}
      />
    </li>
  );
}

function ExampleHands({
  leakName,
  rows,
  error,
  loading,
  backQuery,
}: {
  leakName: string;
  rows: LeakExampleRow[] | null;
  error: string | null;
  loading: boolean;
  backQuery: string;
}) {
  const en = useDict().analysis;
  const t = en.topLeaks;
  const locale = useIntlLocale();
  const picked = useMemo(() => (rows ? pickExamples(rows) : []), [rows]);
  const when = (iso: string | null) =>
    iso ? dateFormat(locale, { day: "2-digit", month: "2-digit", year: "2-digit" }).format(new Date(iso)) : "";
  return (
    <div className={styles.examples}>
      <h5 className={styles.examplesHead}>{t.examples}</h5>
      {error ? <Dismissible className="notice notice--error">{t.examplesFailed(error)}</Dismissible> : null}
      {loading ? <RailLoader size="small" label={t.examplesLoading} showLabel /> : null}
      {!loading && !error && picked.length === 0 ? <p className="muted">{t.examplesNone}</p> : null}
      {picked.length > 0 ? (
        <>
          <p className="muted">{t.examplesNote}</p>
          <ul className={`${reportStyles.handList} rail-stagger`}>
            {picked.map((row) => {
              const cards = row.heroCards.join(" ");
              const at = `t=${encodePosition({ kind: "action", actionIndex: row.actionIndex })}`;
              return (
                <li key={`${row.handId}-${row.ord}`} className={reportStyles.handRow}>
                  <Link
                    href={paths.analysisHand(row.handId, backQuery ? `${at}&${backQuery}` : at)}
                    className={reportStyles.handLink}
                    aria-label={t.openHand(cards || row.handClass || row.handId, leakName)}
                  >
                    {row.heroCards.length ? <CardRow cards={row.heroCards} size="xs" /> : null}
                    <span className={reportStyles.handClass}>{row.handClass ?? ""}</span>
                    <span className={reportStyles.muted}>{row.position ?? ""}</span>
                  </Link>
                  <span className={reportStyles.handWhat}>
                    <span>
                      {en.leaks.hands.took(en.leaks.actions[row.taken] ?? row.taken, en.leaks.actions[row.best] ?? row.best)}
                    </span>
                  </span>
                  <span className={reportStyles.handGrade}>
                    {row.grade ? (
                      <span className={`${analysisStyles.gradeTag} ${analysisStyles[row.grade] ?? ""}`}>
                        <GradeIcon grade={row.grade} />
                        {en.grades[row.grade] ?? row.grade}
                      </span>
                    ) : null}
                    {row.evLossBb !== null && row.evLossBb > 0 ? <span className="num">{t.evLoss(row.evLossBb)}</span> : null}
                    <span className={reportStyles.muted}>{when(row.playedAt)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
