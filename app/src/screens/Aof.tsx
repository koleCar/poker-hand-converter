/**
 * (AoF tracker AT7, docs/AOF-TRACKER.md §8, §10) The All-in or Fold section,
 * for accounts with AoF access only (`lib/aofRoutes.ts`; every `aof_*`
 * command refuses anyone else). Its tabs (`SectionTabs`):
 *
 *   - Tables: the equilibrium tables exactly as the web's /admin/aof shows
 *     them, the shared view `@rail/ui/aof/AofScreen` on the app's own
 *     source (`lib/aofSource.ts`: what the app keeps of `aof_tables`,
 *     offline too). Mounted only while it is the tab, so its keys (it listens
 *     on the window) never meet the tracker's. Mounted again when the AoF data
 *     changed (`aof-changed`: a download), to list what came;
 *   - Pool, Adjust, Me: the tracker, the shared `@rail/ui/aof/tracker/AofTracker`
 *     (the web shows the same) on the app's own source
 *     (`lib/aofTrackerSource.ts`: the commands below), design AT-B on the
 *     canvas page `ideas-aoftrack`. The spot matrix on the left (14 spots at
 *     4-max, 6 three-handed; 0 is every spot at once), and the picked spot,
 *     or every spot, through one lens on the right:
 *
 *   - Pool: the opponents' jams and calls against our table (`aof_pool`);
 *   - Adjust: the best response to the pool, or to one type in one seat
 *     (`aof_adjust`, a background job: asking starts it when its cache is
 *     missing or stale, never while a poker table is open; leaving the
 *     screen or a table opening stops it, `aof_adjust_cancel`);
 *   - Me: our decisions and what the stake made (`aof_me`,
 *     `aof_spot_decisions`); a decision opens its hand in the replayer
 *     (`aof_hand`: AF hands never enter Hands).
 *
 * The tracker's keys are the board's (`?` lists them; `[` and `]` step
 * through its lenses, not to Tables, whose view takes them for its spots).
 * The whole section, Tables included, is hidden while a poker table is open
 * (`lib/duringPlay.ts`: `aof` is help during play). What it shows (the tab,
 * and the tracker's stake, size, spot, opponent) is kept between visits.
 * The tracker reads again whenever the app says the AoF data changed
 * (`aof-changed`) or hands arrived.
 */
import { AofScreen } from "@rail/ui/aof/AofScreen";
import { AofTracker } from "@rail/ui/aof/tracker/AofTracker";
import { readTab, type Lens, type Tab } from "@rail/ui/aof/tracker/model";
import styles from "@rail/ui/aof/tracker/tracker.module.css";
import { useCallback, useEffect, useMemo, useState } from "react";

import headerStyles from "../components/ScreenHeader.module.css";
import { StateMessage } from "../components/StateMessage";
import { useT } from "../i18n";
import { SectionTabs } from "@rail/ui/aof/tracker/Chrome";
import { hiddenDuringPlay } from "../lib/duringPlay";
import { AOF_NOT_ALLOWED, errorText, inApp, ipc, onAofChanged, onManualImportChanged, onWatcherChanged, type AofStatus } from "../lib/ipc";
import { aofViewSource } from "../lib/aofSource";
import { aofTrackerSource } from "../lib/aofTrackerSource";
import { useTablesOpen } from "../lib/useTablesOpen";
import { Empty, NoTable } from "./aof/Chrome";
import { TablesDialog } from "./aof/Tables";

type Load = { kind: "loading" } | { kind: "failed"; reason: string } | { kind: "ready"; status: AofStatus };

/** The status, read again when the AoF data changed or hands arrived; `changes` counts the AoF data's changes. */
function useAofStatus(): [Load, number, () => void] {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [changes, setChanges] = useState(0);
  const reload = useCallback(() => {
    ipc
      .aofStatus()
      .then((status) => setLoad({ kind: "ready", status }))
      .catch((error: unknown) => setLoad({ kind: "failed", reason: errorText(error) }));
  }, []);
  useEffect(() => {
    if (!inApp) return;
    reload();
    const stops = [
      onAofChanged(() => {
        setChanges((n) => n + 1);
        reload();
      }),
      onWatcherChanged(reload),
      onManualImportChanged(reload),
    ];
    return () => stops.forEach((stop) => stop());
  }, [reload]);
  return [load, changes, reload];
}

/** Where the section keeps its tab. */
const TAB_KEY = "rail.aof.tab";

/** Where the Tables tab keeps the jackpot entered and the rakeback tier picked (`<prefix>.jackpot`, `<prefix>.tier`). */
export const AOF_TABLES_STORAGE = "rail.aof.tables";

/** The section's tab, kept between visits; Tables the first time. */
function useTab(): [Tab, (tab: Tab) => void] {
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return readTab(window.localStorage.getItem(TAB_KEY)) ?? "tables";
    } catch {
      return "tables";
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(TAB_KEY, tab);
    } catch {
      // Not kept: the next visit opens on Tables.
    }
  }, [tab]);
  return [tab, setTab];
}

export function Aof() {
  const t = useT();
  const [tab, setTab] = useTab();
  return (
    <>
      <h1 className={headerStyles.visuallyHidden}>{t.screens.aof.title}</h1>
      {!inApp ? (
        <StateMessage kind="empty">{t.aof.unavailable}</StateMessage>
      ) : tab === "tables" ? (
        <TablesTab onTab={setTab} />
      ) : (
        <TrackerTab lens={tab} onTab={setTab} />
      )}
    </>
  );
}

/** How many times the app said the AoF data changed (`aof-changed`). */
function useAofChanges(): number {
  const [changes, setChanges] = useState(0);
  useEffect(() => onAofChanged(() => setChanges((n) => n + 1)), []);
  return changes;
}

/**
 * The Tables tab: the shared view, as on the web, on what the app keeps.
 * Its load failures say what the commands' codes mean; a refusal is its
 * denied state.
 */
function TablesTab({ onTab }: { onTab: (tab: Tab) => void }) {
  const a = useT().aof;
  const changes = useAofChanges();
  const source = useMemo(() => aofViewSource(ipc, (code) => (code in a.viewErrors ? a.viewErrors[code as keyof typeof a.viewErrors] : null)), [a]);
  return (
    <div className={styles.screen}>
      <div className={styles.head}>
        <SectionTabs tab="tables" onTab={onTab} />
      </div>
      <AofScreen key={changes} source={source} storagePrefix={AOF_TABLES_STORAGE} />
    </div>
  );
}

/** The tracker's tabs: its states before the tracker, with the section's tabs above them. */
function TrackerTab({ lens, onTab }: { lens: Lens; onTab: (tab: Tab) => void }) {
  const t = useT();
  const [load, changes, reload] = useAofStatus();
  if (load.kind === "ready" && load.status.stakes.length === 0) return <NoHands status={load.status} lens={lens} onTab={onTab} onReload={reload} />;
  if (load.kind === "ready") return <Tracker status={load.status} changes={changes} lens={lens} onTab={onTab} onReload={reload} />;
  return (
    <div className={styles.screen}>
      <div className={styles.head}>
        <SectionTabs tab={lens} onTab={onTab} />
      </div>
      {load.kind === "loading" ? (
        <StateMessage kind="loading">{t.aof.loading}</StateMessage>
      ) : (
        <StateMessage kind="error">{load.reason === AOF_NOT_ALLOWED ? t.aof.notAllowed : t.aof.failed(load.reason)}</StateMessage>
      )}
    </div>
  );
}

/** No AoF hands yet: the drop target, and the tables behind a small button. */
function NoHands({ status, lens, onTab, onReload }: { status: AofStatus; lens: Lens; onTab: (tab: Tab) => void; onReload: () => void }) {
  const t = useT().aof;
  const [manage, setManage] = useState(false);
  return (
    <div className={styles.screen}>
      <div className={styles.head}>
        <SectionTabs tab={lens} onTab={onTab} />
        <span className={styles.spacer} />
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setManage(true)}>
          {t.manage}
        </button>
      </div>
      <Empty />
      {manage ? <TablesDialog status={status} onDone={onReload} onClose={() => setManage(false)} /> : null}
    </div>
  );
}

/** Where the tracker keeps what it shows (`rail.aof.view`). */
const TRACKER_STORAGE = "rail.aof";

/**
 * The tracker with hands: the shared `AofTracker` on the app's commands,
 * with the app's states around it (no table: solve it on the web) and its
 * kept tables behind the stake menu.
 */
function Tracker({ status, changes, lens, onTab, onReload }: { status: AofStatus; changes: number; lens: Lens; onTab: (tab: Tab) => void; onReload: () => void }) {
  const [manage, setManage] = useState(false);
  const tablesOpen = useTablesOpen();
  return (
    <>
      <AofTracker
        source={aofTrackerSource}
        status={status}
        changes={changes}
        lens={lens}
        onTab={onTab}
        storagePrefix={TRACKER_STORAGE}
        tablesOpen={tablesOpen}
        potOdds={!hiddenDuringPlay("potOdds", tablesOpen)}
        noTable={(stake, hands) => <NoTable stake={stake} hands={hands} onChecked={onReload} />}
        onManage={() => setManage(true)}
      />
      {manage ? <TablesDialog status={status} onDone={onReload} onClose={() => setManage(false)} /> : null}
    </>
  );
}
