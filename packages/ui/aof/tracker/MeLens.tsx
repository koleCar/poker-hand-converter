"use client";

/**
 * (AoF tracker AT7) The Me lens (design AT-B): our decisions judged against
 * our table and against the best response to the pool (EV lost, mistakes,
 * the worst ones, every one at a spot), and what the stake made at every
 * table size (said beside the figures when it has more than one): the
 * figures down to "after everything" (fees, Fortune, Jackpot, leaderboard,
 * rakeback, the balance), the graph in the standard colours and the
 * sessions. Results are signed and coloured, in big blinds or the stake's
 * money (cents always); rates are bb/100. A decision opens its hand in the
 * replayer.
 */
import { CLASS_NAMES } from "../../charts/model";
import type { CurrencyUnit } from "../../model/phf";
import { useUiStrings } from "../../i18n";
import { WinrateGraph, type SeriesKey } from "../../stats/WinrateGraph";
import { useMemo, useState } from "react";

import type { AofTrackerStrings } from "../../i18n";
import { useTrackerStrings } from "./strings";
import { liveDateFormat } from "./live";
import type { AofJudged, AofMe, AofMoney, AofSpotSums } from "./types";
import styles from "./tracker.module.css";
import { cents, count, fixed, NONE, pct, per100, printedDate, printedTime, signed, signedCents, tone } from "./format";
import { bar, Grid, PAINT, type LegendItem } from "./Grid";
import { TONE, type ChipView } from "./Matrix";
import { afterOf, fortuneOf, graphOf, poolFigure, type PoolSpotView } from "./model";
import { spotParts, verbOf, type TableSize } from "./spots";

type Strings = AofTrackerStrings;

export type MeUnit = "bb" | "money";

/** EV lost worth printing (two decimals). */
const LOST = 0.005;

/** The Me chip: EV lost at the spot, mistakes, how often we were there. */
export function meChip(t: Strings, sums: AofSpotSums | undefined): ChipView {
  if (!sums || sums.decisions === 0) return { v: NONE, a: t.chip.seen(0), few: true };
  const lost = sums.evLostBb > LOST;
  return {
    v: lost ? signed(-sums.evLostBb, 2) : fixed(0, 2),
    vTone: lost ? "down" : "flat",
    a: sums.mistakes > 0 ? t.chip.mistakes(sums.mistakes) : "",
    aTone: "down",
    b: `${sums.mistakes > 0 ? " · " : ""}${t.chip.seen(sums.decisions)}`,
    title: t.chip.me(sums.decisions, sums.mistakes, signed(-sums.evLostBb, 2)),
  };
}

const SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", GBP: "£" };

/** The stake's money (cents). */
export function currencyOf(code: string): CurrencyUnit {
  return { code, symbol: SYMBOLS[code] ?? `${code} `, minorUnits: 100, kind: "cash" };
}

/** A loss as printed: `−1.80`, `0.00`. */
function lostText(bb: number | null | undefined): string {
  if (bb === null || bb === undefined) return NONE;
  return bb > LOST ? signed(-bb, 2) : fixed(0, 2);
}

function lostTone(bb: number | null | undefined): string | undefined {
  return bb !== null && bb !== undefined && bb > LOST ? styles.neg : styles.zero;
}

interface DecisionRowsProps {
  rows: readonly AofJudged[];
  size: TableSize;
  /** Show the spot (the worst over every spot). */
  withSpot: boolean;
  /** The judgement against the pool is of hands before the last ones: dimmed. */
  poolStale: boolean;
  onReplay: (hands: string[], at: number) => void;
}

function DecisionRows({ rows, size, withSpot, poolStale, onReplay }: DecisionRowsProps) {
  const t = useTrackerStrings();
  const keys = rows.map((r) => r.handKey);
  return (
    <div className={styles.list}>
      {rows.map((row, i) => {
        const parts = spotParts(row.spot, size);
        return (
          <button
            key={`${row.handKey}|${row.spot}|${i}`}
            type="button"
            className={`${styles.lr} ${withSpot ? styles.worstCols : styles.decisionCols} ${row.mistake ? styles.isMis : ""}`}
            onClick={() => onReplay(keys, i)}
          >
            <span className={styles.sub}>{printedTime(row.playedAt)}</span>
            {withSpot ? <span className={styles.nm}>{t.shortSpot(parts.actor, parts.vs)}</span> : null}
            <span className={styles.cls}>{row.class}</span>
            <span>{t.me.actions[row.action]}</span>
            <span className={`${styles.sub} ${styles.nowrap}`}>{t.me.tableFreq(t.verbs[verbOf(row.spot)], pct(row.freq))}</span>
            <span className={`${styles.r} ${lostTone(row.evLostBb)}`}>{lostText(row.evLostBb)}</span>
            <span className={`${styles.r} ${lostTone(row.pool?.evLostBb)} ${poolStale ? styles.stale : ""}`}>{lostText(row.pool?.evLostBb)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Worst first: against the table, then against the pool. */
function byLoss(a: AofJudged, b: AofJudged): number {
  return b.evLostBb - a.evLostBb || (b.pool?.evLostBb ?? 0) - (a.pool?.evLostBb ?? 0);
}

interface LeftProps {
  me: AofMe | null;
  decisions: AofJudged[] | null;
  size: TableSize;
  all: boolean;
  /** The best response's job runs for this stake and size. */
  computing: boolean;
  onReplay: (hands: string[], at: number) => void;
}

/** Left, under the matrix: the EV lost and the mistakes, then the worst decisions or the spot's. */
export function MeLeft({ me, decisions, size, all, computing, onReplay }: LeftProps) {
  const t = useTrackerStrings();
  const d = me?.decisions ?? null;
  // Against the pool's best response: no figure while it is missing, dimmed while it is of older hands.
  const figure = poolFigure(me?.sizes.map((s) => s.pool) ?? [], computing);
  const vsPool = figure.show ? (d?.vsPool ?? null) : null;
  const label = figure.label === null ? null : figure.label === "outOfDate" ? t.me.outOfDate : figure.label === "noTable" ? t.me.noTable : t[figure.label];
  const spotRows = useMemo(() => [...(decisions ?? [])].sort(byLoss), [decisions]);
  const worst = useMemo(
    () =>
      (d?.worst ?? [])
        .filter((row) => row.players === size && (row.evLostBb > LOST || (row.pool?.evLostBb ?? 0) > LOST))
        .sort(byLoss)
        .slice(0, 40),
    [d, size],
  );
  const spotLost = spotRows.reduce((sum, row) => sum + row.evLostBb, 0);
  const spotMistakes = spotRows.filter((row) => row.mistake).length;
  return (
    <>
      <section className={styles.panel}>
        <dl className={styles.kv}>
          <div>
            <dt>{t.me.lost}</dt>
            <dd className={d ? lostTone(d.evLostBb) : styles.zero}>
              {d ? lostText(d.evLostBb) : NONE}
              <small>{t.inBb100(d && d.evLostBb100 !== null ? lostText(d.evLostBb100) : NONE)}</small>
            </dd>
          </div>
          <div>
            <dt>{t.me.mistakes}</dt>
            <dd>
              {d ? d.mistakes : NONE}
              <small>{t.me.ofDecisions(d?.decisions ?? 0)}</small>
            </dd>
          </div>
          <div>
            <dt>{t.me.toBest}</dt>
            <dd className={`${vsPool ? lostTone(vsPool.evLostBb) : styles.zero} ${figure.stale ? styles.stale : ""}`}>
              {vsPool ? lostText(vsPool.evLostBb) : NONE}
              {d === null ? null : (
                <small>{label ?? (vsPool ? t.inBb100(vsPool.evLostBb100 !== null ? lostText(vsPool.evLostBb100) : NONE) : NONE)}</small>
              )}
            </dd>
          </div>
        </dl>
      </section>
      {all ? (
        <section className={`${styles.panel} ${styles.listPanel}`}>
          <div className={styles.ph}>
            <h3>{t.me.worst}</h3>
            <span className={styles.spacer} />
            <span className={styles.note}>{t.me.worstNote}</span>
          </div>
          <DecisionRows rows={worst} size={size} withSpot poolStale={figure.stale} onReplay={onReplay} />
        </section>
      ) : (
        <section className={`${styles.panel} ${styles.listPanel}`}>
          <div className={styles.ph}>
            <h3>{t.me.decisions}</h3>
            <span className={styles.note}>{t.me.decisionsSub(spotRows.length, spotMistakes)}</span>
            <span className={styles.spacer} />
            <b className={lostTone(spotLost)}>{lostText(spotLost)}</b>
            <span className={styles.note}>{t.me.bbLost}</span>
          </div>
          {spotRows.length > 0 ? (
            <DecisionRows rows={spotRows} size={size} withSpot={false} poolStale={figure.stale} onReplay={onReplay} />
          ) : decisions !== null ? (
            <span className={`${styles.note} ${styles.listNote}`}>{t.me.notPlayed}</span>
          ) : null}
        </section>
      )}
    </>
  );
}

interface RightProps {
  /** Every size at the stake: results, sessions, the graph. */
  meAll: AofMe | null;
  /** The stake has hands at more than one size: the results say they are of every size. */
  everySize: boolean;
  decisions: AofJudged[] | null;
  views: Map<string, PoolSpotView>;
  size: TableSize;
  spot: string;
  all: boolean;
  unit: MeUnit;
  onUnit: (unit: MeUnit) => void;
  tierLabel: string | null;
  onFortune: () => void;
}

/** Right: the spot's 13x13 with our hands, or the figures, the graph and the sessions. */
export function MeRight({ meAll, everySize, decisions, views, size, spot, all, unit, onUnit, tierLabel, onFortune }: RightProps) {
  const t = useTrackerStrings();
  if (!all) {
    const view = views.get(spot);
    const parts = spotParts(spot, size);
    const name = t.spot(parts.actor, parts.vs);
    const mine = new Map<string, AofJudged[]>();
    for (const row of decisions ?? []) mine.set(row.class, [...(mine.get(row.class) ?? []), row]);
    const legend: LegendItem[] = [
      { label: t.me.legendOurs, swatch: PAINT.dim },
      { label: t.me.legendMine, swatch: "mine" },
      { label: t.me.legendMistake, swatch: "mis" },
    ];
    const count = decisions?.length ?? 0;
    return (
      <section className={styles.panel}>
        <div className={styles.ph}>
          <h3>{name}</h3>
          <span className={styles.note}>{t.verbs[verbOf(spot)]}</span>
          <span className={styles.spacer} />
          <b>{count}</b>
          <span className={styles.note}>{t.me.figure(count)}</span>
        </div>
        <Grid
          spot={name}
          paint={(i) => {
            const played = mine.get(CLASS_NAMES[i] ?? "");
            return {
              background: bar(PAINT.dim, view?.table?.[i] ?? 0, PAINT.rest),
              marks: played ? [played.some((row) => row.mistake) ? "mis" : "mine"] : [],
            };
          }}
          readout={(i) => {
            const cls = CLASS_NAMES[i] ?? "";
            const played = mine.get(cls) ?? [];
            return (
              <>
                <span className={styles.roName}>{cls}</span>
                <span>{t.grid.table(pct(view?.table?.[i] ?? null))}</span>
                {played.length > 0 ? (
                  <span className={played.some((row) => row.mistake) ? styles.neg : undefined}>
                    {t.grid.played(played.length, played.map((row) => (row.action === "J" ? t.grid.allIn : t.grid.fold)).join(", "))}
                  </span>
                ) : null}
              </>
            );
          }}
          legend={legend}
        />
      </section>
    );
  }
  if (!meAll) return null;
  return <Results me={meAll} everySize={everySize} unit={unit} onUnit={onUnit} tierLabel={tierLabel} onFortune={onFortune} />;
}

/** The lines in the toolbar's order (the standard colours: `stats-key--*`). */
const LINES: readonly SeriesKey[] = ["total", "allInEv", "showdown", "nonShowdown"];

const SESSION_DAY = liveDateFormat({ day: "numeric", month: "short" });

interface ResultsProps {
  me: AofMe;
  everySize: boolean;
  unit: MeUnit;
  onUnit: (unit: MeUnit) => void;
  tierLabel: string | null;
  onFortune: () => void;
}

function Results({ me, everySize, unit, onUnit, tierLabel, onFortune }: ResultsProps) {
  const t = useTrackerStrings();
  const series = useUiStrings().winrateGraph.series;
  const [hidden, setHidden] = useState<ReadonlySet<SeriesKey>>(() => new Set());
  const r = me.results;
  const code = me.currency;
  const currency = currencyOf(code);
  const symbol = currency.symbol;
  const graphMoney = useMemo(() => {
    const unit = currencyOf(code).symbol;
    return { minorUnits: 100, format: (value: number) => signedCents(unit, Math.round(value * 100)) };
  }, [code]);
  const inMoney = unit === "money";
  /** An amount in the chosen unit, signed; money with its cents always. */
  const amount = (m: AofMoney | null | undefined, negate = false): string => {
    if (!m) return NONE;
    const sign = negate ? -1 : 1;
    return inMoney ? signedCents(symbol, sign * m.cents) : signed(sign * m.bb, 1);
  };
  const toneOf = (m: AofMoney | null | undefined, negate = false): string | undefined =>
    m ? TONE[tone((negate ? -1 : 1) * (inMoney ? m.cents / 100 : m.bb), inMoney ? 2 : 1)] : styles.zero;
  const rate = (m: AofMoney | null | undefined, hands: number) => {
    const v = m ? per100(m.bb, hands) : null;
    return { text: t.inBb100(signed(v, 1)), tone: TONE[tone(v, 1)] };
  };
  const fortune = fortuneOf(r);
  const after = afterOf(r, fortune.entered);
  const evaluated = r.equityExact + r.equitySampled;
  const graph = useMemo(() => graphOf(me.series, me.bigBlind, evaluated), [me.series, me.bigBlind, evaluated]);
  const withEv = evaluated > 0;
  const lines = LINES.filter((key) => key !== "allInEv" || withEv);
  const toggle = (key: SeriesKey) =>
    setHidden((was) => {
      const next = new Set(was);
      if (next.has(key)) next.delete(key);
      else if (lines.some((other) => other !== key && !next.has(other))) next.add(key);
      return next;
    });
  const f = t.me.figures;
  const fee = r.feePerHand ? (inMoney ? cents(symbol, r.feePerHand.cents) : t.inBb(fixed(r.feePerHand.bb, 2))) : NONE;
  // Three by three: the hands, the rewards, then what GG's balance moved by beside after everything.
  const figures: { key: string; label: string; value: string; tone: string | undefined; sub: string; title?: string; add?: boolean; big?: boolean }[] = [
    { key: "net", label: f.net, value: amount(r.net), tone: toneOf(r.net), sub: rate(r.net, r.hands).text },
    { key: "ev", label: f.allInEv, value: amount(r.allInEv), tone: toneOf(r.allInEv), sub: rate(r.allInEv, r.hands).text },
    { key: "fees", label: f.fees, value: amount(r.fees, true), tone: toneOf(r.fees, true), sub: t.me.perHand(fee) },
    {
      key: "fortune",
      label: f.fortune,
      value: amount(fortune.value),
      tone: toneOf(fortune.value),
      sub: fortune.entered ? t.me.entered(r.fortune.entries) : t.me.expected,
      add: true,
    },
    { key: "jackpot", label: f.jackpot, value: amount(r.jackpot.value), tone: toneOf(r.jackpot.value), sub: t.me.hits(r.jackpot.hits) },
    {
      key: "leaderboard",
      label: f.leaderboard,
      value: amount(r.leaderboard.value),
      tone: toneOf(r.leaderboard.value),
      sub: t.me.points(r.leaderboard.points),
    },
    {
      key: "rakeback",
      label: f.rakeback,
      value: amount(r.rakeback),
      tone: toneOf(r.rakeback),
      sub: r.rakebackShare !== null && tierLabel !== null ? t.me.tier(tierLabel, r.rakebackShare) : NONE,
    },
    { key: "balance", label: f.balance, value: amount(r.balance), tone: toneOf(r.balance), sub: rate(r.balance, r.hands).text, title: t.me.balanceTitle },
    { key: "after", label: f.after, value: amount(after), tone: toneOf(after), sub: rate(after, r.hands).text, big: true },
  ];
  const sessions = [...me.sessions].reverse();
  return (
    <>
      {everySize ? <span className={styles.scope}>{t.me.everySize}</span> : null}
      <dl className={styles.figs}>
        {figures.map((fig) => (
          <div key={fig.key} className={fig.big ? `${styles.fig} ${styles.figBig}` : styles.fig} title={fig.title}>
            <dt>
              {fig.label}
              {fig.add ? (
                <button type="button" className={styles.add} aria-label={t.me.addFortune} title={t.me.addFortune} onClick={onFortune}>
                  +
                </button>
              ) : null}
            </dt>
            <dd className={fig.tone}>{fig.value}</dd>
            <span>{fig.sub}</span>
          </div>
        ))}
      </dl>
      <section className={styles.panel} aria-label={t.me.graph}>
        <div className={styles.row}>
          <span className={styles.lines} role="group" aria-label={t.me.lines}>
            {lines.map((key) => {
              const off = hidden.has(key);
              return (
                <button
                  key={key}
                  type="button"
                  className={off ? `${styles.line} ${styles.lineOff}` : styles.line}
                  aria-pressed={!off}
                  onClick={() => toggle(key)}
                >
                  <span className={`stats-key stats-key--${key}`} aria-hidden="true" />
                  {series[key].label}
                </button>
              );
            })}
          </span>
          <span className={styles.spacer} />
          <div className={styles.unitSwitch} role="group" aria-label={t.me.unit}>
            <button type="button" className={!inMoney ? styles.unitOn : undefined} aria-pressed={!inMoney} onClick={() => onUnit("bb")}>
              {t.bb}
            </button>
            <button type="button" className={inMoney ? styles.unitOn : undefined} aria-pressed={inMoney} onClick={() => onUnit("money")}>
              {currency.symbol.trim()}
            </button>
          </div>
        </div>
        <WinrateGraph
          graph={graph}
          unit={inMoney ? "money" : "bb"}
          money={graphMoney}
          legend={false}
          hidden={hidden}
        />
        <div className={styles.sessions}>
          <div className={`${styles.lh} ${styles.sessionCols}`}>
            <span>{t.me.columns.session}</span>
            <span className={styles.r}>{t.me.columns.hands}</span>
            <span className={styles.r}>{t.me.columns.net}</span>
            <span className={styles.r}>{t.me.columns.allInEv}</span>
            <span className={styles.r}>{t.me.columns.after}</span>
            <span className={styles.r}>{t.me.columns.rate}</span>
          </div>
          {sessions.map((s) => {
            const sAfter = afterOf(s, fortune.entered);
            const sRate = sAfter ? per100(sAfter.bb, s.hands) : null;
            return (
              <div key={`${s.start ?? 0}|${s.end ?? 0}`} className={`${styles.sessionRow} ${styles.sessionCols}`}>
                <span className={styles.when}>
                  <b>
                    {printedTime(s.start)}–{printedTime(s.end)}
                  </b>
                  <span className={styles.sub}>{s.start !== null ? SESSION_DAY.format(printedDate(s.start)) : ""}</span>
                </span>
                <span className={styles.r}>{count(s.hands)}</span>
                <span className={`${styles.r} ${toneOf(s.net)}`}>{amount(s.net)}</span>
                <span className={`${styles.r} ${toneOf(s.allInEv)}`}>{amount(s.allInEv)}</span>
                <span className={`${styles.r} ${toneOf(sAfter)}`}>
                  <b>{amount(sAfter)}</b>
                </span>
                <span className={`${styles.r} ${TONE[tone(sRate, 1)]}`}>{signed(sRate, 1)}</span>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
