/**
 * The training plan from Analytics (canvas board PL-C-Session): Overview's
 * "Practise the plan ▸" brings its spots here (`planLink`), costliest first.
 * The sheet picks which spots and how many hands each; then the Trainer
 * deals them one after another, each in its own Analytics session (the one
 * "Practise ▸" on that row opens), with a strip over the table saying which
 * spot of how many and how many hands of it are done. At the end, every
 * spot's rate in this plan against the reference on the same hands.
 *
 * The run lives in the Trainer's state only: left halfway, each spot's
 * answers stay in its session, and the plan starts again from Analytics.
 */

"use client";

import { directionWords, percentText, statName } from "@rail/ui/analytics/findings";
import { spotName } from "@rail/ui/analytics/spot";
import { useUiStrings } from "@rail/ui/i18n";
import { useState } from "react";
import { ANALYTICS } from "../../lib/stats/analytics";
import { Chips } from "./Chips";
import { drillGoal, rateOf, type AnalyticsLink, type PlanSpot } from "./analytics";
import { useTrainerHost } from "./host";
import type { SessionAnswer } from "./sessions";
import styles from "./trainer.module.css";

/** Hands per spot the sheet offers. */
export const PLAN_PER = ["10", "20", "30"] as const;
const PER_KEY = "rail.trainer.planPer";

/** The hands per spot chosen last time, else 20. */
export function storedPer(): number {
  try {
    const value = Number(window.localStorage.getItem(PER_KEY));
    return PLAN_PER.includes(String(value) as (typeof PLAN_PER)[number]) ? value : 20;
  } catch {
    return 20;
  }
}

function storePer(per: number): void {
  try {
    window.localStorage.setItem(PER_KEY, String(per));
  } catch {
    // Not kept: the default next time.
  }
}

/** A plan being trained: its spots, the hands per spot, where it is, each spot's session and answers in this run. */
export interface PlanRun {
  spots: PlanSpot[];
  per: number;
  index: number;
  /** The session of each spot started so far, by index. */
  sessions: string[];
  /** The answers given in this run, by spot. */
  answers: SessionAnswer[][];
  done: boolean;
}

/** A spot in Analytics' words: the leak ("Folds too much · Turn fold vs bet") and where ("Any seat · 3-bet pot · as the caller"). */
function useSpotWords(): (link: AnalyticsLink) => { headline: string; where: string; cost: number | null } {
  const words = useUiStrings().analytics;
  return (link) => {
    const from = link.target.from;
    const stat = from ? ANALYTICS.get(from.stat) : undefined;
    if (!from || !stat) return { headline: from?.stat ?? "", where: "", cost: null };
    const direction = from.you !== null && from.ref !== null && from.you !== from.ref ? (from.you > from.ref ? "high" : "low") : null;
    const headline = direction ? `${directionWords(stat, direction, words)} · ${statName(stat, words)}` : statName(stat, words);
    return { headline, where: from.spot ? spotName(from.spot, words.spot) : "", cost: from.cost };
  };
}

/** The sheet before the plan starts: the spots (all on), the hands per spot, Start. */
export function PlanSheet({ spots, onStart, onClose }: { spots: readonly PlanSpot[]; onStart: (spots: PlanSpot[], per: number) => void; onClose: () => void }) {
  const host = useTrainerHost();
  const { t } = host;
  const p = t.plan;
  const name = useSpotWords();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [per, setPer] = useState(storedPer);
  const chosen = spots.filter((spot) => !off.has(spot.query));
  const toggle = (query: string) =>
    setOff((current) => {
      const next = new Set(current);
      if (next.has(query)) next.delete(query);
      else next.add(query);
      return next;
    });
  return (
    <div className={styles.sheetLayer} onKeyDown={(event) => event.key === "Escape" && onClose()}>
      <button type="button" className={styles.scrim} aria-label={t.close} onClick={onClose} />
      <div className={styles.sheet} role="dialog" aria-modal="true" aria-label={p.title} tabIndex={-1}>
        <div className={styles.sheetHead}>
          <strong>{p.title}</strong>
          <button type="button" className={styles.linkButton} onClick={onClose}>
            {t.close}
          </button>
        </div>
        <ul className={styles.planSpots}>
          {spots.map((spot, index) => {
            const words = name(spot.link);
            const on = !off.has(spot.query);
            return (
              <li key={spot.query}>
                <label className={styles.planSpot} data-off={on ? undefined : true}>
                  <input type="checkbox" checked={on} onChange={() => toggle(spot.query)} />
                  <span className={styles.planRank}>{index + 1}</span>
                  <span className={styles.planName}>
                    <strong>{words.headline}</strong>
                    {words.where ? <span className={styles.muted}>{words.where}</span> : null}
                  </span>
                  {words.cost !== null && words.cost > 0 ? <span className={styles.focusCost}>{t.analytics.costs(words.cost)}</span> : null}
                </label>
              </li>
            );
          })}
        </ul>
        <Chips
          label={p.perSpot}
          value={String(per)}
          options={PLAN_PER.map((value) => ({ value, label: value }))}
          onChange={(value) => setPer(Number(value))}
        />
        <div className={styles.startRow}>
          <span className={styles.muted}>{p.total(chosen.length * per)}</span>
          <button type="button" className={styles.linkButton} onClick={onClose}>
            {p.cancel}
          </button>
          <button
            type="button"
            className={styles.next}
            disabled={chosen.length === 0}
            onClick={() => {
              storePer(per);
              onStart(chosen, per);
            }}
          >
            {p.start}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Over the table while the plan runs: a segment per spot, which spot of how many, its hands, and on to the next. */
export function PlanStrip({ run, onNext, onEnd }: { run: PlanRun; onNext: () => void; onEnd: () => void }) {
  const { t } = useTrainerHost();
  const p = t.plan;
  const name = useSpotWords();
  const spot = run.spots[run.index];
  if (!spot) return null;
  const done = run.answers[run.index]?.length ?? 0;
  const full = done >= run.per;
  const last = run.index === run.spots.length - 1;
  const words = name(spot.link);
  return (
    <div className={styles.planStrip}>
      <div className={styles.planBars} aria-hidden="true">
        {run.spots.map((one, index) => {
          const count = run.answers[index]?.length ?? 0;
          const fill = index < run.index ? 100 : index === run.index ? Math.min(100, (count / run.per) * 100) : 0;
          return (
            <i key={one.query}>
              <b style={{ inlineSize: `${fill}%` }} />
            </i>
          );
        })}
      </div>
      <div className={styles.planNow}>
        <span className={styles.muted}>{p.spotOf(run.index + 1, run.spots.length)}</span>
        <strong>{words.headline}</strong>
        {words.where ? <span className={styles.muted}>{words.where}</span> : null}
        {spot.link.approximate ? <span className={styles.muted}>{t.analytics.approximate}</span> : null}
        <span className={styles.planCount}>{p.count(Math.min(done, run.per), run.per)}</span>
        <span className={styles.planActions}>
          <button type="button" className={styles.linkButton} onClick={onEnd}>
            {p.end}
          </button>
          <button type="button" className={full ? styles.next : styles.chip} onClick={onNext}>
            {full ? (last ? p.finish : p.next) : p.skip}
          </button>
        </span>
      </div>
    </div>
  );
}

const TONE: Record<string, string | undefined> = { ok: styles.toneOk, off: styles.toneOff, far: styles.toneFar };

/** The plan is over: each spot's hands, the player's rate in this plan and the reference's on the same hands. */
export function PlanDone({ run, onAgain, onSessions }: { run: PlanRun; onAgain: () => void; onSessions: () => void }) {
  const host = useTrainerHost();
  const p = host.t.plan;
  const words = useUiStrings().analytics;
  const name = useSpotWords();
  const pct = (value: number) => percentText(value, words, host.locale);
  return (
    <div className={styles.trainer}>
      <div className={styles.planDone}>
        <strong>{p.done}</strong>
        <div className={styles.planTable}>
          <div className={styles.planTableHead} aria-hidden="true">
            <span />
            <span>{p.hands}</span>
            <span>{p.drill}</span>
            <span>{p.target}</span>
          </div>
          {run.spots.map((spot, index) => {
            const answers = run.answers[index] ?? [];
            const from = spot.link.target.from;
            const rate = rateOf(from ? ANALYTICS.get(from.stat) : undefined);
            const goal = rate ? drillGoal(answers, rate.class) : null;
            const one = name(spot.link);
            const back = from ? host.analyticsHref?.(from.stat) : undefined;
            return (
              <div key={spot.query} className={styles.planTableRow}>
                <span className={styles.planName}>
                  {back ? (
                    <a className={styles.linkButton} href={back}>
                      {one.headline}
                    </a>
                  ) : (
                    <strong>{one.headline}</strong>
                  )}
                  {one.where ? <span className={styles.muted}>{one.where}</span> : null}
                </span>
                <span>{answers.length}</span>
                <span className={goal ? TONE[goal.tone] : undefined}>{goal?.rate == null ? "—" : pct(goal.rate)}</span>
                <span className={styles.muted}>{goal?.ref == null ? "—" : pct(goal.ref)}</span>
              </div>
            );
          })}
        </div>
        <div className={styles.startRow}>
          <button type="button" className={styles.linkButton} onClick={onSessions}>
            {p.sessions}
          </button>
          <button type="button" className={styles.next} onClick={onAgain}>
            {p.again}
          </button>
        </div>
      </div>
    </div>
  );
}
