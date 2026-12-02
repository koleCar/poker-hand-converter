/**
 * The Multiway tab's main column, beside its tree (`NodelockSide` with
 * `scope="multiway"`):
 *
 * - `#/solver/multiway`: the running solve's progress if one runs (the tab
 *   opened again, or another window started it), else the setup, else one
 *   quiet line pointing at the Library;
 * - `#/solver/multiway=<id>`: that solve - its progress while it runs, how it
 *   ended once it has; a solved one opens in the three-way result view (§5
 *   M6, `MultiwayResult`), where it stands kept after the id
 *   (`&at=…&view=ranges&in=…&out=…`, `multiwayViewOf`).
 */
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { useCallback, useEffect, useState } from "react";

import { useT } from "../../i18n";
import { replaceParam, useRouteParam } from "../../lib/router";
import { onNodelocksChanged, type NodeLockRow } from "../nodelock/data";
import { multiwayData, multiwayLockOf, type MultiwayOpened } from "./native";
import { EndPanel, endBadge, ProgressPanel, solveEnd, type SolveEnd } from "./MultiwayProgress";
import { MultiwayResult } from "./MultiwayResult";
import { MultiwaySetup } from "./MultiwaySetup";
import { cancelMultiway, editMultiwayAsNew, useMultiway } from "./session";
import { multiwayParam, multiwayViewOf, multiwayViewParam, type MultiwayView } from "./spot";
import styles from "./multiway.module.css";

export function MultiwayTab({ id }: { id: string | null }) {
  const m = useT().nodelock.multiway;
  const mw = useMultiway();
  const running = mw.running;

  if (running && (id === null || id === running.id)) {
    return (
      <div className={styles.page}>
        <ProgressPanel running={running} onCancel={cancelMultiway} />
      </div>
    );
  }
  if (id !== null) return <SavedSolve key={id} id={id} />;
  if (mw.setup) return <MultiwaySetup key={mw.generation} setup={mw.setup} />;
  if (mw.loadingLine) return <RailLoader label={m.loadingLine} centered />;
  return (
    <div className={styles.page}>
      <p className={mw.lineError ? `${styles.notice} ${styles.noticeBad}` : styles.quiet}>{mw.lineError ? m.lineError : m.empty}</p>
    </div>
  );
}

/** A solve that is not running: how it ended, read from its row (and this window's done event). */
function SavedSolve({ id }: { id: string }) {
  const m = useT().nodelock.multiway;
  const mw = useMultiway();
  const [row, setRow] = useState<{ status: "loading" } | { status: "ready"; row: NodeLockRow | null }>({ status: "loading" });

  useEffect(() => {
    let live = true;
    const read = () =>
      void multiwayData.list().then(
        (rows) => live && setRow({ status: "ready", row: rows.find((r) => r.id === id) ?? null }),
        () => live && setRow({ status: "ready", row: null }),
      );
    read();
    const stop = onNodelocksChanged(read);
    return () => {
      live = false;
      stop();
    };
  }, [id, mw.finished]);

  if (row.status === "loading") return <RailLoader label={m.loadingLine} centered />;
  const done = mw.finished?.id === id ? mw.finished : null;
  const end = solveEnd(row.row, done);
  if (!row.row && !done) {
    return (
      <div className={styles.page}>
        <p className={styles.quiet}>{m.notFound}</p>
      </div>
    );
  }
  if (!end) return <RailLoader label={m.loadingLine} centered />;
  const lock = row.row ? multiwayLockOf(row.row) : null;
  if (end.status === "solved" && row.row) return <Solved id={id} end={end} targetPct={lock?.targetPct ?? null} />;
  const again = row.row && lock ? () => editMultiwayAsNew(row.row!, row.row!.name) : null;
  return (
    <div className={styles.page}>
      <EndPanel name={row.row?.name ?? ""} end={end} targetPct={lock?.targetPct ?? null} onAgain={again} />
    </div>
  );
}

/** A solved spot: its chunk read and decoded once, then the three-way view where the route stands. */
function Solved({ id, end, targetPct }: { id: string; end: SolveEnd; targetPct: number | null }) {
  const m = useT().nodelock.multiway;
  const param = useRouteParam();
  const view = multiwayViewOf(param);
  const [opened, setOpened] = useState<{ status: "loading" } | { status: "ready"; value: MultiwayOpened } | { status: "error" }>({ status: "loading" });
  useEffect(() => {
    let live = true;
    multiwayData.open(id).then(
      (value) => live && setOpened(value ? { status: "ready", value } : { status: "error" }),
      () => live && setOpened({ status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [id]);
  const onView = useCallback((next: MultiwayView) => replaceParam("solver", multiwayParam(id, multiwayViewParam(next))), [id]);
  if (opened.status === "loading") return <RailLoader label={m.loadingLine} centered />;
  if (opened.status === "error") {
    return (
      <div className={styles.page}>
        <p className={`${styles.notice} ${styles.noticeBad}`}>{m.result.openError}</p>
      </div>
    );
  }
  const badge = endBadge(end, targetPct);
  const pct = end.stats?.nashConvPct ?? null;
  const tone = badge.tone === "ok" ? styles.badgeOk : styles.badgeWarn;
  return (
    <MultiwayResult
      id={id}
      row={opened.value.row}
      chunk={opened.value.chunk}
      view={view}
      onView={onView}
      badge={
        pct !== null ? (
          <span className={`${styles.badge} ${tone}`} title={m.accuracyHint}>
            {badge.kind === "target" ? m.badge.target(pct) : m.badge.stopped(pct)}
          </span>
        ) : null
      }
    />
  );
}
