"use client";

/**
 * (AoF tracker AT7) The Pool lens (design AT-B): how often the opponents jam
 * or call at each spot against our table's share, with its 95% interval
 * (only a spot whose interval misses ours is marked), the kinds of players
 * in the pool, the modelled range under ours on the 13x13, and the hands
 * shown down that our table never plays there (they open in the replayer).
 */
import { CLASS_NAMES } from "../../charts/model";

import type { AofTrackerStrings } from "../../i18n";
import { useTrackerStrings } from "./strings";
import type { AofAdjust, AofPool } from "./types";
import styles from "./tracker.module.css";
import { fixed, NONE, pct, points, signed, tone } from "./format";
import { Grid, PAINT, splitBar, type LegendItem } from "./Grid";
import { TONE, type ChipView } from "./Matrix";
import { FEW, markDigits, poolOrder, poolSpotView, type PoolSpotView } from "./model";
import { orderedSpots, spotParts, verbOf, type TableSize } from "./spots";

type Strings = AofTrackerStrings;

/** The pool chip: the pool's share and ours, the gap in points, the sample. */
export function poolChip(t: Strings, view: PoolSpotView | undefined): ChipView {
  if (!view || view.share === null || view.n === 0) return { v: NONE, a: t.chip.noHands, few: true };
  // A marked spot's share never prints on its interval's edge.
  const digits = markDigits(view);
  const interval = view.low === null || view.high === null ? null : `${pct(view.low, digits)}–${pct(view.high, digits)}`;
  return {
    v: pct(view.share),
    v2: pct(view.ours),
    a: points(view.gap, 0),
    aTone: view.mark ? "warn" : "muted",
    b: ` · ${view.n}`,
    mark: view.mark,
    few: view.few,
    title: t.chip.pool(pct(view.share, 1), view.k, view.n, pct(view.ours, Math.max(1, digits)), interval),
  };
}

/** The pool's spots by id. */
export function poolViews(pool: AofPool | null): Map<string, PoolSpotView> {
  return new Map((pool?.spots ?? []).map((s) => [s.id, poolSpotView(s)]));
}

const TYPE_ORDER = ["reg", "station", "loose", "jammer", "nit"] as const;
const TYPE_COLOUR: Record<(typeof TYPE_ORDER)[number], string> = {
  reg: "var(--chart-fold)",
  station: "var(--chart-check)",
  loose: "var(--chart-raise)",
  jammer: "var(--chart-allin)",
  nit: "var(--text-tertiary)",
};

interface LeftProps {
  pool: AofPool;
  views: Map<string, PoolSpotView>;
  spot: string;
  size: TableSize;
  all: boolean;
}

/** Left, under the matrix: the spot's figures (not in All spots), and the opponents. */
export function PoolLeft({ pool, views, spot, size, all }: LeftProps) {
  const t = useTrackerStrings();
  const view = views.get(spot);
  const parts = spotParts(spot, size);
  const verb = verbOf(spot);
  const mix = pool.types;
  const mixTotal = mix ? mix.types.reduce((sum, type) => sum + type.count, 0) : 0;
  const factor = (value: number | null) => (value === null ? NONE : fixed(value, 2));
  const digits = view ? markDigits(view) : 0;
  return (
    <>
      {all || !view ? null : (
        <section className={styles.panel}>
          <div className={styles.ph}>
            <h3>{t.spot(parts.actor, parts.vs)}</h3>
            {view.mark && view.gap !== null ? (
              <span className={styles.badge}>
                <i />
                {view.gap > 0 ? t.pool.wider(verb) : t.pool.tighter(verb)}
              </span>
            ) : null}
            {view.few ? (
              <>
                <span className={`${styles.badge} ${styles.badgeDim}`}>
                  <i />
                  {t.pool.tooFew}
                </span>
                <span className={styles.spacer} />
                <span className={styles.note}>{t.pool.need(view.n, FEW)}</span>
              </>
            ) : null}
          </div>
          <dl className={styles.kv}>
            <div>
              <dt>{t.pool.does(verb)}</dt>
              <dd className={styles.poolText}>
                {pct(view.share, 1)}
                <small>{t.pool.kOfN(view.k, view.n)}</small>
              </dd>
            </div>
            <div>
              <dt>{t.pool.ours}</dt>
              <dd className={styles.oursText}>{pct(view.ours, Math.max(1, digits))}</dd>
            </div>
            <div>
              <dt>{t.pool.gap}</dt>
              <dd className={view.few ? styles.zero : view.mark ? styles.warn : undefined}>{view.few ? NONE : points(view.gap)}</dd>
            </div>
            <div>
              <dt>{t.pool.interval}</dt>
              <dd className={view.low === null ? styles.zero : undefined}>
                {view.low === null || view.high === null ? NONE : `${pct(view.low, digits)}–${pct(view.high, digits)}`}
              </dd>
            </div>
          </dl>
          {view.few ? (
            <span className={styles.note}>{t.pool.fewNote(FEW)}</span>
          ) : (
            <div className={styles.ci} title={t.pool.intervalTitle}>
              {view.low !== null && view.high !== null ? (
                <span className={styles.band} style={{ left: `${view.low * 100}%`, width: `${(view.high - view.low) * 100}%` }} />
              ) : null}
              {view.share !== null ? <span className={styles.poolMark} style={{ left: `${view.share * 100}%` }} /> : null}
              {view.ours !== null ? <span className={styles.oursMark} style={{ left: `${view.ours * 100}%` }} /> : null}
            </div>
          )}
        </section>
      )}
      <section className={styles.panel}>
        <div className={styles.ph}>
          <h3>{t.pool.opponents}</h3>
          <span className={styles.note}>{t.pool.seen(pool.opponents, pool.opponentsOnSeveralDays)}</span>
          <span className={styles.spacer} />
          <span className={styles.note}>{t.pool.factors(factor(pool.firstIn.factor), factor(pool.vsJam.factor))}</span>
        </div>
        {mix && mixTotal > 0 ? (
          <>
            <div className={styles.mixbar} role="img" aria-label={t.pool.mix}>
              {TYPE_ORDER.map((id) => {
                const type = mix.types.find((x) => x.id === id);
                if (!type || type.count === 0) return null;
                return (
                  <i
                    key={id}
                    style={{ flex: `${type.count} 1 0`, background: TYPE_COLOUR[id] }}
                    title={t.pool.mixTitle(t.adjust.types[id], type.count, mixTotal)}
                  />
                );
              })}
            </div>
            <div className={styles.mixleg}>
              {TYPE_ORDER.map((id) => {
                const type = mix.types.find((x) => x.id === id);
                if (!type || type.count === 0) return null;
                return (
                  <span key={id} title={t.pool.mixTitle(t.adjust.types[id], type.count, mixTotal)}>
                    <i style={{ background: TYPE_COLOUR[id] }} />
                    {t.adjust.types[id]} <b>{pct(type.count / mixTotal)}</b>
                  </span>
                );
              })}
            </div>
          </>
        ) : null}
      </section>
    </>
  );
}

interface RightProps {
  views: Map<string, PoolSpotView>;
  adjust: AofAdjust | null;
  spot: string;
  size: TableSize;
  all: boolean;
  onSpot: (id: string) => void;
  onReplay: (hands: string[]) => void;
}

/** Right: the spot's 13x13 and the hands shown down, or every spot's figures. */
export function PoolRight({ views, adjust, spot, size, all, onSpot, onReplay }: RightProps) {
  const t = useTrackerStrings();
  if (all) {
    const rows = poolOrder(orderedSpots(size).map((id) => views.get(id)).filter((v): v is PoolSpotView => v !== undefined));
    const marked = rows.filter((r) => r.mark).length;
    return (
      <section className={`${styles.panel} ${styles.listPanel}`}>
        <div className={styles.ph}>
          <h3>{t.pool.allHead}</h3>
          <span className={styles.spacer} />
          <span className={styles.note}>{t.pool.outside(marked)}</span>
        </div>
        <div className={`${styles.lh} ${styles.poolCols}`}>
          <span>{t.pool.columns.spot}</span>
          <span className={styles.r}>{t.pool.columns.pool}</span>
          <span className={styles.r}>{t.pool.columns.ours}</span>
          <span className={styles.r}>{t.pool.columns.gap}</span>
          <span className={styles.r}>{t.pool.columns.interval}</span>
          <span className={styles.r}>{t.pool.columns.n}</span>
        </div>
        <div className={styles.list}>
          {rows.map((row) => {
            const parts = spotParts(row.id, size);
            const none = row.share === null || row.n === 0;
            const digits = markDigits(row);
            return (
              <button
                key={row.id}
                type="button"
                className={`${styles.lr} ${styles.poolCols} ${none || row.few ? styles.isFew : ""}`}
                title={none ? t.pool.rowNone : row.few ? t.pool.rowFew : undefined}
                onClick={() => onSpot(row.id)}
              >
                <span className={styles.nm}>
                  <i className={row.mark ? `${styles.dot} ${styles.dotOn}` : styles.dot} />
                  {t.shortSpot(parts.actor, parts.vs)}
                </span>
                <span className={`${styles.r} ${styles.poolText}`}>{none ? NONE : pct(row.share)}</span>
                <span className={`${styles.r} ${styles.oursText}`}>{none ? "" : pct(row.ours, digits)}</span>
                <span className={`${styles.r} ${row.mark ? styles.warn : styles.zero}`}>{none ? "" : points(row.gap)}</span>
                <span className={`${styles.r} ${styles.sub}`}>
                  {none || row.low === null || row.high === null ? "" : `${fixed(row.low * 100, digits)}–${pct(row.high, digits)}`}
                </span>
                <span className={`${styles.r} ${styles.sub}`}>{row.n}</span>
              </button>
            );
          })}
        </div>
      </section>
    );
  }

  const view = views.get(spot);
  const parts = spotParts(spot, size);
  const name = t.spot(parts.actor, parts.vs);
  const shown = new Map((view?.shown ?? []).map((s) => [s.class, s]));
  const evs = adjust?.pool.nodeEvs.find((n) => n.id === spot) ?? null;
  const legend: LegendItem[] = [
    { label: t.pool.legendOurs, swatch: PAINT.ours },
    { label: t.pool.legendPool, swatch: PAINT.pool },
    { label: t.pool.legendShown, swatch: "sd" },
  ];
  const shownTotal = (view?.shown ?? []).reduce((sum, s) => sum + s.count, 0);
  return (
    <section className={styles.panel}>
      <div className={styles.ph}>
        <h3>{name}</h3>
        <span className={styles.note}>{t.verbs[verbOf(spot)]}</span>
        <span className={styles.spacer} />
        <b>{view && view.share !== null ? `${pct(view.share)} · ${pct(view.ours)}` : NONE}</b>
        <span className={styles.note}>{t.pool.figure}</span>
      </div>
      <Grid
        spot={name}
        paint={(i) => ({
          background: splitBar(PAINT.ours, view?.table?.[i] ?? 0, PAINT.pool, view?.range?.[i] ?? 0, PAINT.rest),
          marks: shown.has(CLASS_NAMES[i] ?? "") ? ["sd"] : [],
        })}
        readout={(i) => {
          const cls = CLASS_NAMES[i] ?? "";
          const sd = shown.get(cls);
          const j = evs?.j[i] ?? null;
          const f = evs?.f[i] ?? null;
          return (
            <>
              <span className={styles.roName}>{cls}</span>
              <span className={styles.oursText}>{t.grid.ours(pct(view?.table?.[i] ?? null))}</span>
              <span className={styles.poolText}>{t.grid.pool(pct(view?.range?.[i] ?? null))}</span>
              {sd ? <span className={styles.roShown}>{t.grid.shown(sd.count)}</span> : null}
              {j !== null ? <span>{t.grid.evAllIn(signed(j, 2))}</span> : null}
              {j !== null && f !== null ? (
                <span className={TONE[tone(j - f, 2)]}>{t.grid.allInMinusFold(signed(j - f, 2))}</span>
              ) : null}
            </>
          );
        }}
        legend={legend}
      />
      <div className={styles.ph}>
        <h4>{t.pool.shownHead}</h4>
        <span className={styles.spacer} />
        {shownTotal > 0 ? <span className={styles.note}>{t.pool.shownCount(shownTotal)}</span> : null}
      </div>
      {view && view.shown.length > 0 ? (
        <div className={styles.toks}>
          {view.shown.map((s) => (
            <button
              key={s.class}
              type="button"
              className={`${styles.tok} ${styles.tokShown}`}
              title={t.pool.shownTitle(s.class, s.count)}
              onClick={() => onReplay(s.hands)}
            >
              {s.count > 1 ? `${s.class} ×${s.count}` : s.class}
            </button>
          ))}
        </div>
      ) : (
        <span className={styles.note}>{t.pool.shownNone}</span>
      )}
    </section>
  );
}
