"use client";

/**
 * The web's All-in or Fold section (`/aof`, docs/AOF-SYNC.md S4), as the
 * desktop app's (`app/src/screens/Aof.tsx`; "the web follows the app"):
 * the same tabs in one strip -
 *
 *   - Tables: the shared equilibrium tables view (`@rail/ui/aof/AofScreen`)
 *     on `aof_tables` under RLS (`aofSource`), as `/admin/aof`;
 *   - Pool, Adjust, Me: the shared tracker (`@rail/ui/aof/tracker/AofTracker`)
 *     on the web's source (`lib/aof/trackerSource.ts`): the account's
 *     `aof_hands`, the answers from the WebAssembly core in a worker, the
 *     adjustment computed in this browser and kept here.
 *
 * For accounts with AoF access only (`my_profile().aofAccess`, the server's
 * rule; the bar shows the tab only then), as in the app. The tab is kept in
 * this browser (`rail.aof.tab`); the first visit opens on Tables. The
 * hands are read the first time a tracker tab is opened, and again when the
 * page is opened again.
 */

import Link from "next/link";
import { AofScreen } from "@rail/ui/aof/AofScreen";
import { AofTracker } from "@rail/ui/aof/tracker/AofTracker";
import { SectionTabs } from "@rail/ui/aof/tracker/Chrome";
import { readTab, type Lens, type Tab } from "@rail/ui/aof/tracker/model";
import type { AofTrackerStatus } from "@rail/ui/aof/tracker/source";
import { StateMessage } from "@rail/ui/aof/tracker/State";
import styles from "@rail/ui/aof/tracker/tracker.module.css";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppFrame } from "../../components/shell/AppFrame";
import { aofSource } from "../../lib/db/aof";
import { useAuth } from "../../lib/auth/context";
import { useDict } from "../../lib/i18n/client";
import { useMyProfile } from "../../lib/profile/context";
import { paths } from "../../lib/routes";
import { AOF_TABLES_STORAGE, webTrackerSource, type AofLoadProgress, type WebTrackerSource } from "../../lib/aof/trackerSource";

/** Where the section keeps its tab, and the tracker what it shows (`rail.aof.view`): the app's keys. */
const TAB_KEY = "rail.aof.tab";
const TRACKER_STORAGE = "rail.aof";

export function AofSection() {
  return <AppFrame tab="aof">{() => <AofGate />}</AppFrame>;
}

/** Signed in, with AoF access: the section; else why not. */
function AofGate() {
  const auth = useAuth();
  const profile = useMyProfile();
  const t = useDict().aofWeb;
  const user = auth.isSignedIn ? (auth.user?.id ?? null) : null;
  if (auth.status === "loading" || (user !== null && (profile.status === "loading" || profile.status === "none"))) {
    return <StateMessage kind="loading">{t.reading(0, 0)}</StateMessage>;
  }
  if (user === null) return <StateMessage kind="empty">{t.signIn}</StateMessage>;
  if (profile.profile?.aofAccess !== true) return <StateMessage kind="empty">{t.notAllowed}</StateMessage>;
  return <AofBody key={user} owner={user} />;
}

/** The section's tab, kept between visits; Tables the first time. (Rendered on the client only: after the sign-in is known.) */
function useTab(): [Tab, (tab: Tab) => void] {
  const [tab, setTab] = useState<Tab>(() => {
    try {
      return readTab(window.localStorage.getItem(TAB_KEY)) ?? "tables";
    } catch {
      return "tables";
    }
  });
  const choose = useCallback((next: Tab) => {
    setTab(next);
    try {
      window.localStorage.setItem(TAB_KEY, next);
    } catch {
      // Not kept: the next visit opens on Tables.
    }
  }, []);
  return [tab, choose];
}

type Load = { kind: "idle" } | { kind: "loading"; progress: AofLoadProgress } | { kind: "failed"; reason: string } | { kind: "ready"; status: AofTrackerStatus };

function AofBody({ owner }: { owner: string }) {
  const [tab, setTab] = useTab();
  const [changes, setChanges] = useState(0);
  const bump = useCallback(() => setChanges((n) => n + 1), []);
  // One source for the page: its worker keeps the hands read; closed when the page goes (and opened again on use).
  const source = useMemo(() => webTrackerSource(owner, bump), [owner, bump]);
  const [load, setLoad] = useState<Load>({ kind: "idle" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => () => source.close(), [source]);

  // The hands are read the first time a tracker tab is shown (and on Try again).
  const [requested, setRequested] = useState(false);
  if (tab !== "tables" && !requested) setRequested(true);
  useEffect(() => {
    if (!requested) return;
    let live = true;
    source
      .load((progress) => {
        if (live) setLoad({ kind: "loading", progress });
      })
      .then(
        (status) => {
          if (live) setLoad({ kind: "ready", status });
        },
        (error: unknown) => {
          if (live) setLoad({ kind: "failed", reason: error instanceof Error ? error.message : String(error) });
        },
      );
    return () => {
      live = false;
    };
  }, [source, requested, attempt]);

  if (tab === "tables") {
    return (
      <div className={styles.screen}>
        <div className={styles.head}>
          <SectionTabs tab="tables" onTab={setTab} />
        </div>
        <AofScreen source={aofSource} storagePrefix={AOF_TABLES_STORAGE} />
      </div>
    );
  }
  return (
    <TrackerTab
      source={source}
      load={load}
      lens={tab}
      onTab={setTab}
      changes={changes}
      onRetry={() => {
        setLoad({ kind: "idle" });
        setAttempt((n) => n + 1);
      }}
    />
  );
}

function TrackerTab({
  source,
  load,
  lens,
  onTab,
  changes,
  onRetry,
}: {
  source: WebTrackerSource;
  load: Load;
  lens: Lens;
  onTab: (tab: Tab) => void;
  changes: number;
  onRetry: () => void;
}) {
  const t = useDict().aofWeb;
  const noTable = useMemo(
    () => (stake: string, hands: number) => (
      <StateMessage kind="empty">
        <b>{t.noTable(stake)}</b>
        <br />
        {t.noTableNote(hands)}
      </StateMessage>
    ),
    [t],
  );
  if (load.kind === "ready" && load.status.stakes.length > 0) {
    return <AofTracker source={source} status={load.status} changes={changes} lens={lens} onTab={onTab} storagePrefix={TRACKER_STORAGE} noTable={noTable} />;
  }
  return (
    <div className={styles.screen}>
      <div className={styles.head}>
        <SectionTabs tab={lens} onTab={onTab} />
      </div>
      {load.kind === "failed" ? (
        <StateMessage kind="error">
          {t.failed(load.reason)}{" "}
          <button type="button" className="btn btn--sm" onClick={onRetry}>
            {t.retry}
          </button>
        </StateMessage>
      ) : load.kind === "ready" ? (
        <StateMessage kind="empty">
          {t.noHands} <Link href={paths.convert()}>{t.upload}</Link>
        </StateMessage>
      ) : (
        <div>
          <StateMessage kind="loading">{load.kind === "loading" ? t.reading(load.progress.done, load.progress.total) : t.reading(0, 0)}</StateMessage>
          <p className={styles.note}>{t.readingNote}</p>
        </div>
      )}
    </div>
  );
}
