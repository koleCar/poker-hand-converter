/**
 * (AoF tracker AT3, kept by AT7) The hands kept and the equilibrium tables
 * downloaded, behind the stake menu's last item: the AF hands per stake and
 * table size, whether the older ones have left Hands, the table sets and
 * rewards summaries with "Fetch now".
 */
import styles from "@rail/ui/aof/tracker/tracker.module.css";
import { Dialog } from "@rail/ui/dialog/Dialog";
import { useState } from "react";

import { useT } from "../../i18n";
import { liveDateFormat, liveNumberFormat } from "../../i18n/format";
import { errorText, ipc, type AofDownload, type AofStatus } from "../../lib/ipc";
import settings from "../settings/Settings.module.css";

const DAY = liveDateFormat({ dateStyle: "medium" });
const DAY_TIME = liveDateFormat({ dateStyle: "medium", timeStyle: "short" });
const COUNT = liveNumberFormat();

export function TablesDialog({ status, onDone, onClose }: { status: AofStatus; onDone: () => void; onClose: () => void }) {
  const t = useT().aof;
  return (
    <Dialog title={t.tables} onClose={onClose} wide>
      <div className={styles.manage}>
        <Hands status={status} />
        <Tables status={status} onDone={onDone} />
      </div>
      <div className={styles.row}>
        <span className={styles.spacer} />
        <button type="button" className="btn btn--sm" onClick={onClose}>
          {t.close}
        </button>
      </div>
    </Dialog>
  );
}

/** The AF hands kept, per stake and table size, and the move of the older ones. */
function Hands({ status }: { status: AofStatus }) {
  const a = useT().aof;
  return (
    <section className={settings.group} aria-labelledby="aof-hands">
      <h3 id="aof-hands" className={settings.groupLabel}>
        {a.hands}
      </h3>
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
                      {row.stakeLabel !== null && <span className={styles.tableNote}>{row.stake}</span>}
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
  const a = useT().aof;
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
      <h3 id="aof-tables" className={settings.groupLabel}>
        {a.tables}
      </h3>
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
                      <span className={styles.tableNote}>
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
