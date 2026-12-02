/**
 * The Multiway tab's main column, beside its tree (`NodelockSide` with
 * `scope="multiway"`):
 *
 * - `#/solver/multiway`: the running solve's progress if one runs (the tab
 *   opened again, or another window started it), else the setup, else one
 *   quiet line pointing at the Library;
 * - `#/solver/multiway=<id>`: that solve - its progress while it runs, how it
 *   ended once it has (M6's three-way result view opens below a solved one).
 */
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { useEffect, useState } from "react";

import { useT } from "../../i18n";
import { onNodelocksChanged, type NodeLockRow } from "../nodelock/data";
import { multiwayData, multiwayLockOf } from "./native";
import { EndPanel, ProgressPanel, solveEnd } from "./MultiwayProgress";
import { MultiwaySetup } from "./MultiwaySetup";
import { cancelMultiway, editMultiwayAsNew, useMultiway } from "./session";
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
  const again = row.row && lock ? () => editMultiwayAsNew(row.row!, row.row!.name) : null;
  return (
    <div className={styles.page}>
      <EndPanel name={row.row?.name ?? ""} end={end} targetPct={lock?.targetPct ?? null} onAgain={again} />
    </div>
  );
}
