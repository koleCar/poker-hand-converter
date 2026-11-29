/**
 * Overview under the graph (docs/ANALYTICS.md Step 7; canvas board
 * PL-A-Overview): the training plan - the costliest findings in order, each
 * a row with the spot to practise, the player against the target there on
 * the band track, the cost and "Practise ▸" - and "Practise the plan ▸",
 * which takes the trainable rows to the Trainer as one plan (board
 * PL-C-Session). A row opens to its why-sentence and the lead stat's spots
 * (`StatSpots`, as in All stats). Below them the stats in range as pills,
 * and the ways on to All stats and Pool. With nothing off target, one line
 * and the pills.
 *
 * Pro (`lock`): the graph above stays; the plan, the pills and the targets
 * are held back behind the surface's lock.
 */
import { useState, type ReactNode } from "react";

import { useUiStrings } from "../i18n";
import { RailLoader } from "../loader/RailLoader";
import type { Catalogue, CheckerResult } from "../model/checker";
import { fixedIn } from "../stats/format";
import { SPOTS_SHOWN, StatSpots, TONE, costIn, hoverOf, rateIn } from "./AllStats";
import { spotName } from "./spot";
import styles from "./Analytics.module.css";
import { findingHeadline, findingWhy, statName } from "./findings";
import { PendingLine, pendingOf } from "./States";
import { overviewOf, planOf, planQuery, trackOf, type AnalyticsView, type PlanItem } from "./view";
import { Dismissible } from "../notice/Dismissible";

export interface OverviewProps {
  catalogue: Catalogue;
  /** The checker's result; null while it loads, on the Free plan, or with no checker. */
  result: CheckerResult | null;
  /** The surface's Pro lock. */
  lock?: ReactNode;
  loading?: boolean;
  error?: string | null;
  /** The filter sets groups the checker does not follow. */
  partial?: boolean;
  /** Another tab: All stats, Pool. */
  onView: (view: AnalyticsView) => void;
  /** The Trainer's link for a query (a plan row's, the whole plan's `planQuery`); absent: "Practise" is not offered. */
  practiseHref?: (query: string) => string;
  /** The surface filling the checker's rows: hands left (Step 12). */
  filling?: number | null;
}

export function Overview({
  catalogue,
  result,
  lock,
  loading = false,
  error = null,
  partial = false,
  onView,
  practiseHref,
  filling = null,
}: OverviewProps) {
  const ui = useUiStrings();
  const words = ui.analytics;
  const s = words.screen;
  const o = s.overview;
  const locale = ui.intlLocale;
  const locked = lock !== undefined && lock !== null;
  // The first row is open (the board's); a click opens another or closes it.
  const [open, setOpen] = useState<number | null>(0);

  const links = (
    <div className={styles.links}>
      <button type="button" className={styles.link} onClick={() => onView("stats")}>
        {o.allStats}
      </button>
      <button type="button" className={styles.link} onClick={() => onView("pool")}>
        {o.pool}
      </button>
    </div>
  );
  if (locked) {
    return (
      <section className={styles.overview} aria-label={o.findings}>
        {lock}
        {links}
      </section>
    );
  }
  if (result === null) {
    if (error !== null) return <Dismissible className={styles.quiet} role="alert">{o.error(error)}</Dismissible>;
    if (loading) return <RailLoader size="small" label={s.stats.loading} showLabel centered />;
    return null;
  }
  const model = overviewOf(result);
  const plan = planOf(catalogue, result);
  const all = planQuery(plan);
  const left = pendingOf(result, filling);
  return (
    <section className={styles.overview} aria-label={o.findings}>
      <PendingLine left={left} />
      {partial ? <p className={styles.quiet}>{s.stats.partial}</p> : null}
      {model.state === "findings" ? (
        <div className={styles.plan}>
          {all && practiseHref ? (
            <div className={styles.planTop}>
              <a className="btn btn--primary btn--sm" href={practiseHref(all)}>
                {o.plan.practiseAll}
              </a>
            </div>
          ) : null}
          <div className={styles.planHead} aria-hidden="true">
            <span />
            <span />
            <span className={styles.end}>{o.plan.you}</span>
            <span />
            <span>{o.plan.target}</span>
            <span className={styles.end}>{s.figures.per100(s.figures.bb)}</span>
            <span />
          </div>
          {plan.map((item, index) => (
            <PlanRow
              key={`${item.finding.family}-${item.finding.lean}`}
              catalogue={catalogue}
              result={result}
              item={item}
              number={index + 1}
              open={open === index}
              onToggle={() => setOpen(open === index ? null : index)}
              practiseHref={practiseHref}
            />
          ))}
        </div>
      ) : model.state === "unanalysed" && left > 0 ? null : (
        <p className={styles.quiet}>{model.state === "clear" ? o.clear : o.unanalysed}</p>
      )}
      {model.inRange.length > 0 ? (
        <div className={styles.inRange}>
          <span className={styles.sub}>{o.inRange}</span>
          <div className={styles.pills}>
            {model.inRange.map((figures) => {
              const stat = catalogue.get(figures.id);
              if (!stat || figures.player === null) return null;
              return (
                <span key={stat.id} className={styles.pill} title={hoverOf(stat, words)}>
                  {statName(stat, words)} <b>{rateIn(figures.player, words, locale)}</b>
                </span>
              );
            })}
          </div>
        </div>
      ) : null}
      {links}
    </section>
  );
}

/** One row of the plan: the finding, its spot, you against the target there, the cost, "Practise ▸"; open: why and the spots. */
function PlanRow({
  catalogue,
  result,
  item,
  number,
  open,
  onToggle,
  practiseHref,
}: {
  catalogue: Catalogue;
  result: CheckerResult;
  item: PlanItem;
  number: number;
  open: boolean;
  onToggle: () => void;
  practiseHref?: (query: string) => string;
}) {
  const ui = useUiStrings();
  const words = ui.analytics;
  const s = words.screen;
  const o = s.overview;
  const locale = ui.intlLocale;
  const { finding } = item;
  const lead = catalogue.get(finding.lead);
  const cost = costIn(finding.cost, locale);
  const tone = TONE[item.tone] ?? styles.none;
  const track = trackOf(item.bandLow, item.bandHigh, item.player);
  const where = item.spot ? spotName(item.spot, words.spot) : o.plan.everySpot;
  const count = new Intl.NumberFormat(locale).format(item.n);
  // The spots table under it names the spots and their numbers: the why keeps the hands, not the spot again.
  const spotsShown = lead?.kind === "rate";
  const why = findingWhy(catalogue, spotsShown ? { ...finding, why: { ...finding.why, spot: null } } : finding, words, locale);
  return (
    <div className={`${styles.planItem}${open ? ` ${styles.open}` : ""}`}>
      <div className={styles.planRow}>
        <span className={styles.planNumber}>{number}</span>
        <button type="button" className={styles.planOpen} aria-expanded={open} onClick={onToggle}>
          <b>{findingHeadline(catalogue, finding, words)}</b>
          <span title={o.plan.decisions(count)}>{lead ? `${statName(lead, words)}${words.spot.separator}${where}` : where}</span>
        </button>
        <span className={`${styles.you} ${tone}`}>{item.player === null ? "—" : rateIn(item.player, words, locale)}</span>
        <span className={styles.track}>
          {track ? (
            <>
              <i className={styles.band} style={{ insetInlineStart: `${track.bandLeft}%`, inlineSize: `${track.bandWidth}%` }} />
              {track.dot !== null ? <i className={`${styles.dot} ${tone}`} style={{ insetInlineStart: `${track.dot}%` }} /> : null}
            </>
          ) : null}
        </span>
        <span className={styles.target}>
          {item.bandLow !== null && item.bandHigh !== null ? s.stats.range(fixedIn(locale, 0)(item.bandLow), fixedIn(locale, 0)(item.bandHigh)) : "—"}
        </span>
        <span className={`${styles.cost}${cost ? ` ${styles.loss}` : ` ${styles.nil}`}`}>{cost ?? "—"}</span>
        <span className={styles.planGo}>
          {practiseHref && item.query ? (
            <a className="btn btn--ghost btn--sm" href={practiseHref(item.query)}>
              {o.plan.practise}
            </a>
          ) : null}
        </span>
      </div>
      {open ? (
        <div className={styles.findingDetail}>
          {why ? (
            <div className={styles.why}>
              <p>{why}</p>
            </div>
          ) : null}
          {lead ? <StatSpots catalogue={catalogue} result={result} stat={lead} className={styles.findingSpots} limit={SPOTS_SHOWN} practiseHref={practiseHref} /> : null}
        </div>
      ) : null}
    </div>
  );
}
