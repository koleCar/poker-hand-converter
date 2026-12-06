/**
 * (AoF tracker AT3, docs/AOF-TRACKER.md §10) The All-in or Fold screen, for
 * admins only (`lib/adminRoutes.ts`; every `aof_*` command refuses anyone
 * else). For now a shell over `aof_status`: the AF hands kept per stake and
 * table size, whether the AF hands an older build kept in Hands have been
 * moved out, and the equilibrium tables and rewards summaries downloaded
 * (with "Fetch now"). AT7 replaces it with the tracker itself. Read again
 * whenever the app says the AoF data changed (`aof-changed`).
 */
import { useCallback, useEffect, useState } from "react";

import headerStyles from "../components/ScreenHeader.module.css";
import { StateMessage } from "../components/StateMessage";
import { useT } from "../i18n";
import { liveDateFormat, liveNumberFormat } from "../i18n/format";
import { AOF_NOT_ADMIN, errorText, inApp, ipc, onAofChanged, type AofDownload, type AofStatus } from "../lib/ipc";
import styles from "./Aof.module.css";
import settings from "./settings/Settings.module.css";

const DAY = liveDateFormat({ dateStyle: "medium" });
const DAY_TIME = liveDateFormat({ dateStyle: "medium", timeStyle: "short" });
const COUNT = liveNumberFormat();

type Load = { kind: "loading" } | { kind: "failed"; reason: string } | { kind: "ready"; status: AofStatus };

function useAofStatus(): [Load, () => void] {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const reload = useCallback(() => {
    ipc
      .aofStatus()
      .then((status) => setLoad({ kind: "ready", status }))
      .catch((error: unknown) => setLoad({ kind: "failed", reason: errorText(error) }));
  }, []);
  useEffect(() => {
    if (!inApp) return;
    reload();
    return onAofChanged(reload);
  }, [reload]);
  return [load, reload];
}

export function Aof() {
  const t = useT();
  const [load, reload] = useAofStatus();
  return (
    <>
      <h1 className={headerStyles.visuallyHidden}>{t.screens.aof.title}</h1>
      {!inApp ? (
        <StateMessage kind="empty">{t.aof.unavailable}</StateMessage>
      ) : load.kind === "loading" ? (
        <StateMessage kind="loading">{t.aof.loading}</StateMessage>
      ) : load.kind === "failed" ? (
        <StateMessage kind="error">{load.reason === AOF_NOT_ADMIN ? t.aof.notAdmin : t.aof.failed(load.reason)}</StateMessage>
      ) : (
        <div className={settings.page}>
          <Hands status={load.status} />
          <Tables status={load.status} onDone={reload} />
        </div>
      )}
    </>
  );
}

/** The AF hands kept, per stake and table size, and the move of the older ones. */
function Hands({ status }: { status: AofStatus }) {
  const t = useT();
  const a = t.aof;
  return (
    <section className={settings.group} aria-labelledby="aof-hands">
      <h2 id="aof-hands" className={settings.groupLabel}>
        {a.hands}
      </h2>
      <div className={settings.card}>
        <div className={`${settings.row} ${settings.rowWide}`}>
          <span>{status.hands > 0 ? a.handsLine(status.hands, status.decisions, status.onTree) : a.noHands}</span>
        </div>
        {status.stakes.length > 0 && (
          <div className={styles.tableBox}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{a.stake}</th>
                  <th scope="col">{a.tableSize}</th>
                  <th scope="col" className={styles.number}>
                    {a.count}
                  </th>
                </tr>
              </thead>
              <tbody>
                {status.stakes.map((row) => (
                  <tr key={`${row.stake}|${row.players}`}>
                    <td>
                      {row.stakeLabel ?? row.stake}
                      {row.stakeLabel !== null && <span className={styles.note}>{row.stake}</span>}
                    </td>
                    <td>{a.handed(row.players)}</td>
                    <td className={styles.number}>{COUNT.format(row.hands)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className={`${settings.row} ${settings.rowWide}`}>
          <span>{a.moveLabel}</span>
          <span className={settings.muted}>{status.movedAt !== null ? a.moved(DAY.format(status.movedAt)) : a.moving}</span>
        </div>
      </div>
    </section>
  );
}

/** The tables kept, when they were fetched, and "Fetch now". */
function Tables({ status, onDone }: { status: AofStatus; onDone: () => void }) {
  const t = useT();
  const a = t.aof;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AofDownload | null>(null);
  const running = busy || status.download.running;
  // A failed fetch of this click, else of the last one the app ran on its own.
  const failed = error ?? (busy ? null : status.download.error);

  const fetchNow = () => {
    setBusy(true);
    setError(null);
    setResult(null);
    ipc
      .aofTablesDownload()
      .then(setResult)
      .catch((e: unknown) => setError(errorText(e)))
      .finally(() => {
        setBusy(false);
        onDone();
      });
  };

  return (
    <section className={settings.group} aria-labelledby="aof-tables">
      <h2 id="aof-tables" className={settings.groupLabel}>
        {a.tables}
      </h2>
      <div className={settings.card}>
        <div className={`${settings.row} ${settings.rowWide}`}>
          <span className={settings.value}>
            <span>{status.tablesFetchedAt !== null ? a.fetchedAt(DAY_TIME.format(status.tablesFetchedAt)) : a.neverFetched}</span>
            {failed !== null && <span className={settings.error}>{a.downloadFailed(failed)}</span>}
            {result !== null && result.dropped.length > 0 && (
              <span className={settings.warning}>{a.dropped(result.dropped.map((d) => d.id).join(", "))}</span>
            )}
          </span>
          <button type="button" className="btn btn--sm" onClick={fetchNow} disabled={running}>
            {running ? a.downloading : a.download}
          </button>
        </div>
        {status.tableSets.length === 0 ? (
          <div className={`${settings.row} ${settings.rowWide}`}>
            <span className={settings.muted}>{a.noTables}</span>
          </div>
        ) : (
          <div className={styles.tableBox}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{a.tables}</th>
                  <th scope="col">{a.stake}</th>
                  <th scope="col">{a.tableSize}</th>
                </tr>
              </thead>
              <tbody>
                {status.tableSets.map((set) => (
                  <tr key={set.id}>
                    <td>
                      {set.label}
                      <span className={styles.note}>
                        {a.kinds[set.kind]} · {set.id}
                      </span>
                    </td>
                    <td>{set.stake ?? a.noStake}</td>
                    <td>{set.players !== null ? a.handed(set.players) : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
