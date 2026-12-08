/**
 * (AoF tracker AT7) The app's own states around the shared tracker
 * (`@rail/ui/aof/tracker`): no AoF hands yet (drop or choose PokerCraft
 * downloads), no table for the stake (solve it on the web's /admin/aof, it
 * downloads here).
 */
import { Icon } from "@rail/ui/icon/Icon";
import styles from "@rail/ui/aof/tracker/tracker.module.css";
import { useCallback, useState } from "react";

import { useT } from "../../i18n";
import { errorText, ipc } from "../../lib/ipc";
import { go } from "../../lib/router";
import { useDrop } from "../Import";

/** No AoF hands yet: drop PokerCraft downloads here, or choose them; the import runs on the Import screen. */
export function Empty() {
  const t = useT().aof.empty;
  const [error, setError] = useState<string | null>(null);
  const start = useCallback((paths: string[]) => {
    setError(null);
    ipc
      .manualImportStart(paths)
      .then(() => go("import"))
      .catch((reason: unknown) => setError(errorText(reason)));
  }, []);
  const over = useDrop(start, true);
  const choose = () => {
    ipc
      .pickImportFiles()
      .then((paths) => (paths && paths.length > 0 ? start(paths) : undefined))
      .catch((reason: unknown) => setError(errorText(reason)));
  };
  return (
    <div className={over ? `${styles.empty} ${styles.emptyOver}` : styles.empty}>
      <Icon name="upload" className={styles.emptyIcon} />
      <b>{over ? t.dropping : t.title}</b>
      <span className={styles.note}>{t.note}</span>
      <button type="button" className="btn btn--primary btn--sm" onClick={choose}>
        {t.choose}
      </button>
      {error !== null ? (
        <span className={styles.errorText} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** The stake has no table at this size: it is solved on the web's /admin/aof and downloads here. */
export function NoTable({ stake, hands, onChecked }: { stake: string; hands: number; onChecked: () => void }) {
  const t = useT().aof.pool;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = () => {
    setError(null);
    ipc.accountOpenWebPage("admin-aof").catch((reason: unknown) => setError(t.openFailed(errorText(reason))));
  };
  const check = () => {
    setBusy(true);
    setError(null);
    ipc
      .aofTablesDownload()
      .catch((reason: unknown) => setError(errorText(reason)))
      .finally(() => {
        setBusy(false);
        onChecked();
      });
  };
  return (
    <div className={`${styles.empty} ${styles.emptySolid}`}>
      <b>{t.noTable(stake)}</b>
      <span className={styles.note}>{t.noTableNote(hands)}</span>
      <div className={styles.row}>
        <button type="button" className="btn btn--primary btn--sm" onClick={open}>
          {t.openAdmin}
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={check}>
          {busy ? t.checking : t.checkAgain}
        </button>
      </div>
      {error !== null ? (
        <span className={styles.errorText} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
