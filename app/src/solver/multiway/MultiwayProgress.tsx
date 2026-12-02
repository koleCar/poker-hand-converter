/**
 * A multiway solve while it runs and once it ended (MW-C, MW-E): the
 * progress - the share and time left once the engine has a pace, the
 * iteration and the accuracy before that, a sparkline of the accuracy by
 * iteration down to the target, the memory - with Cancel; then how it ended
 * (at the target, stopped improving, cancelled, failed) and each player's
 * share of the pot. The three-way result view (M6) opens below the latter.
 *
 * Pure components: the tab (`MultiwayTab.tsx`) passes the store's state.
 */
import { useT } from "../../i18n";
import type { MultiwayDone, MultiwayStats, NodeLockRow } from "../../lib/ipc";
import { ToolButton } from "../door";
import { boardText } from "../nodelock/session";
import { seatClass } from "./seats";
import type { MultiwayRunning, MultiwaySample } from "./session";
import styles from "./multiway.module.css";

const SPARK = { width: 600, height: 150, pad: 10 };
const LOG_LO = Math.log(0.3);
const LOG_HI = Math.log(60);

/** The sparkline's y for an accuracy (log scale, 0.3–60% of the pot). */
function sparkY(pct: number): number {
  const v = (Math.log(Math.min(60, Math.max(0.3, pct))) - LOG_LO) / (LOG_HI - LOG_LO);
  return SPARK.height - SPARK.pad - v * (SPARK.height - 2 * SPARK.pad);
}

/** The accuracy measurements as a polyline's points, iterations across (at least `span` wide). */
export function sparkPoints(samples: readonly MultiwaySample[], span: number): string {
  const last = samples.at(-1)?.iteration ?? 0;
  const width = Math.max(span, last, 1);
  return samples.map((s) => `${(SPARK.pad + (s.iteration / width) * (SPARK.width - 2 * SPARK.pad)).toFixed(1)},${sparkY(s.pct).toFixed(1)}`).join(" ");
}

export function Sparkline({ samples, targetPct }: { samples: readonly MultiwaySample[]; targetPct: number }) {
  const m = useT().nodelock.multiway;
  const ty = sparkY(targetPct);
  return (
    <svg className={styles.spark} viewBox={`0 0 ${SPARK.width} ${SPARK.height}`} preserveAspectRatio="none" role="img" aria-label={m.sparkLabel}>
      <line className={styles.sparkTarget} x1={SPARK.pad} x2={SPARK.width - SPARK.pad} y1={ty} y2={ty} />
      {samples.length ? <polyline className={styles.sparkLine} points={sparkPoints(samples, 160)} /> : null}
    </svg>
  );
}

const mb = (x: number) => (x >= 1000 ? `${Math.round(x / 100) / 10} GB` : `${Math.round(x)} MB`);
const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const pctText = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100) / 100}%`);

/** The running solve: its bar, line, sparkline, Cancel, and the numbers beside them. */
export function ProgressPanel({ running, onCancel }: { running: MultiwayRunning; onCancel: () => void }) {
  const m = useT().nodelock.multiway;
  const progress = running.progress;
  const name = running.name ?? (running.board.length ? boardText(running.board) : "");
  const line = !progress
    ? m.starting
    : progress.phase === "saving"
      ? m.saving
      : m.line(running.share, progress.etaMs === null ? null : progress.etaMs / 1000, progress.percentPot, progress.iteration);
  const busy = running.share === null;
  const target = progress?.targetPct ?? null;
  return (
    <section className={styles.progress} aria-label={m.solving(name)}>
      <div className={styles.progressMain}>
        <h3 className={styles.progressTitle}>{m.solving(name)}</h3>
        <div className={styles.bar} role="progressbar" aria-label={m.solving(name)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={busy ? undefined : Math.floor(running.share! * 100)}>
          <i className={`${styles.barFill} ${busy ? styles.barBusy : ""}`} style={busy ? undefined : { inlineSize: `${running.share! * 100}%` }} />
        </div>
        <p className={styles.message} role="status">
          {line}
        </p>
        <Sparkline samples={running.samples} targetPct={target ?? 2.5} />
        <div className={styles.actions}>
          <ToolButton onClick={onCancel} disabled={progress?.phase === "saving"}>
            {m.cancel}
          </ToolButton>
          <span className={styles.quiet}>{m.leave}</span>
        </div>
      </div>
      <dl className={styles.stats}>
        <div className={styles.stat}>
          <dt>{m.stats.iteration}</dt>
          <dd>{progress ? progress.iteration : "–"}</dd>
        </div>
        <div className={styles.stat}>
          <dt>{m.stats.accuracy}</dt>
          <dd>{pctText(progress?.percentPot ?? null)}</dd>
        </div>
        <div className={styles.stat}>
          <dt>{m.stats.elapsed}</dt>
          <dd>{progress ? clock(progress.elapsedMs) : "–"}</dd>
        </div>
        <div className={styles.stat}>
          <dt>{m.stats.left}</dt>
          <dd>{progress?.etaMs != null ? clock(progress.etaMs) : "–"}</dd>
        </div>
        <div className={styles.stat}>
          <dt>{m.stats.memory}</dt>
          <dd>{progress ? mb(progress.memoryMb) : "–"}</dd>
        </div>
        {target !== null ? (
          <div className={styles.stat}>
            <dt>{m.accuracy}</dt>
            <dd>{m.target(target)}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  );
}

/** How a solve ended, from its done event (this window) or its row (`summary_json`). */
export interface SolveEnd {
  status: "solved" | "cancelled" | "failed" | "deleted";
  stats: MultiwayStats | null;
  error: string | null;
}

export function solveEnd(row: Pick<NodeLockRow, "status" | "summary_json"> | null, done: MultiwayDone | null): SolveEnd | null {
  if (done) {
    const status = done.ok ? "solved" : done.error === "cancelled" ? "cancelled" : done.error === "deleted" ? "deleted" : "failed";
    return { status, stats: done.stats ?? ((row?.summary_json as MultiwayStats | null) || null), error: done.ok ? null : done.error };
  }
  if (!row || row.status === "solving" || row.status === "draft") return null;
  const status = row.status === "solved" ? "solved" : row.status === "cancelled" ? "cancelled" : "failed";
  return { status, stats: (row.summary_json as MultiwayStats | null) || null, error: null };
}

/** The badge: at the target, stopped short of it, cancelled, failed. */
export function endBadge(end: SolveEnd, targetPct: number | null): { tone: "ok" | "warn" | "bad"; kind: "target" | "stopped" | "cancelled" | "failed" } {
  if (end.status === "cancelled" || end.status === "deleted") return { tone: "bad", kind: "cancelled" };
  if (end.status === "failed") return { tone: "bad", kind: "failed" };
  const pct = end.stats?.nashConvPct ?? null;
  const reached = end.stats?.stoppedBy === "target" || (pct !== null && targetPct !== null && pct <= targetPct);
  return reached ? { tone: "ok", kind: "target" } : { tone: "warn", kind: "stopped" };
}

/** A solve that ended: the badge, how it ran, each player's share of the pot, and what next. */
export function EndPanel({
  name,
  end,
  targetPct,
  onAgain,
}: {
  name: string;
  end: SolveEnd;
  targetPct: number | null;
  /** The spot back in the setup (Solve again); null when the row has no spot to give. */
  onAgain: (() => void) | null;
}) {
  const m = useT().nodelock.multiway;
  const badge = endBadge(end, targetPct);
  const pct = end.stats?.nashConvPct ?? null;
  const badgeText =
    badge.kind === "target"
      ? m.badge.target(pct ?? 0)
      : badge.kind === "stopped"
        ? m.badge.stopped(pct ?? 0)
        : badge.kind === "cancelled"
          ? m.badge.cancelled
          : m.badge.failed;
  const why =
    end.status === "deleted"
      ? m.deletedWhy
      : end.status === "cancelled"
        ? m.cancelledWhy
        : end.status === "failed"
          ? m.failedWhy(end.error ?? "")
          : badge.kind === "stopped"
            ? m.stoppedWhy
            : null;
  const stats = end.stats;
  const tone = badge.tone === "ok" ? styles.badgeOk : badge.tone === "warn" ? styles.badgeWarn : styles.badgeBad;
  return (
    <section className={`${styles.progress} ${styles.single}`} aria-label={name}>
      <div className={styles.progressMain}>
        <h3 className={styles.progressTitle}>
          {name}
          <span className={`${styles.badge} ${tone}`}>{badgeText}</span>
        </h3>
        {stats && stats.iterations > 0 ? <p className={styles.message}>{m.done(stats.iterations, stats.seconds, stats.peakMb)}</p> : null}
        {why ? <p className={styles.message}>{why}</p> : null}
        {end.status === "solved" && stats ? (
          <>
            <div className={styles.evs} title={m.evTitle}>
              {stats.seats.map((seat, k) => (
                <span key={seat} className={`${styles.ev} ${seatClass(k)}`}>
                  <b>{seat}</b>
                  {m.ev} {m.bb(stats.values[k] ?? 0)}
                </span>
              ))}
            </div>
            <p className={styles.quiet}>{m.resultNext}</p>
          </>
        ) : null}
        {onAgain ? (
          <div className={styles.actions}>
            <ToolButton onClick={onAgain}>{m.solveAgain}</ToolButton>
          </div>
        ) : null}
      </div>
    </section>
  );
}
