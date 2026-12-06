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
 *   - Pool, Adjust, Me: the tracker, design AT-B on the canvas page
 *     `ideas-aoftrack`. The spot matrix on the left (14 spots at 4-max, 6
 *     three-handed; 0 is every spot at once), and the picked spot, or every
 *     spot, through one lens on the right:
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
import { useCallback, useEffect, useMemo, useState } from "react";

import headerStyles from "../components/ScreenHeader.module.css";
import { StateMessage } from "../components/StateMessage";
import { useT } from "../i18n";
import {
  AOF_NOT_ALLOWED,
  errorText,
  inApp,
  ipc,
  onAofChanged,
  onManualImportChanged,
  onWatcherChanged,
  type AofConfig,
  type AofSettings,
  type AofStatus,
} from "../lib/ipc";
import { aofViewSource } from "../lib/aofSource";
import { useTablesOpen } from "../lib/useTablesOpen";
import { AdjustLeft, AdjustRight, adjustChip } from "./aof/AdjustLens";
import styles from "./aof/Aof.module.css";
import { Empty, Header, KeySheet, NoTable, SectionTabs } from "./aof/Chrome";
import { loadMeAll, loadMeSize, loadPool, loadSpot, resultOf, sizeKey, useAdjust, useLoaded } from "./aof/data";
import { Fortune } from "./aof/Fortune";
import { signed } from "./aof/format";
import { Matrix, type ChipView } from "./aof/Matrix";
import { MeLeft, MeRight, meChip, type MeUnit } from "./aof/MeLens";
import {
  adjustSource,
  chooseSize,
  chooseStake,
  FISH_TYPES,
  LENSES,
  readTab,
  stakeChoices,
  type Against,
  type Lens,
  type Tab,
} from "./aof/model";
import { PoolLeft, PoolRight, poolChip, poolViews } from "./aof/PoolLens";
import { Replay } from "./aof/Replay";
import { matrixKey, orderedSpots, seatsOf, spotAtSize, toSeat, type TableSize } from "./aof/spots";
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

/** What the screen shows, kept between visits. */
interface View {
  stake: string | null;
  size: TableSize | null;
  spot: string;
  all: boolean;
  against: Against;
  fishSeat: string;
  unit: MeUnit;
}

const VIEW_KEY = "rail.aof.view";

const FIRST_VIEW: View = { stake: null, size: null, spot: "", all: false, against: "pool", fishSeat: "BB", unit: "bb" };

function readView(): View {
  try {
    const raw = window.localStorage.getItem(VIEW_KEY);
    if (!raw) return FIRST_VIEW;
    const kept = JSON.parse(raw) as Partial<View>;
    return {
      stake: typeof kept.stake === "string" ? kept.stake : null,
      size: kept.size === 3 || kept.size === 4 ? kept.size : null,
      spot: typeof kept.spot === "string" && /^[JF]{0,3}$/.test(kept.spot) ? kept.spot : "",
      all: kept.all === true,
      against: kept.against === "pool" || FISH_TYPES.includes(kept.against as never) ? (kept.against as Against) : "pool",
      fishSeat: typeof kept.fishSeat === "string" ? kept.fishSeat : "BB",
      unit: kept.unit === "money" ? "money" : "bb",
    };
  } catch {
    return FIRST_VIEW;
  }
}

const loadConfig = (): Promise<[AofConfig, AofSettings]> => Promise.all([ipc.aofConfig(), ipc.aofSettings()]);

/** Now, every second while `ticking` (the job's time left). */
function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

function Tracker({
  status,
  changes,
  lens,
  onTab,
  onReload,
}: {
  status: AofStatus;
  changes: number;
  lens: Lens;
  onTab: (tab: Tab) => void;
  onReload: () => void;
}) {
  const t = useT().aof;
  const choices = useMemo(() => stakeChoices(status), [status]);
  const [view, setView] = useState<View>(readView);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [manage, setManage] = useState(false);
  const [fortune, setFortune] = useState(false);
  const [replay, setReplay] = useState<{ hands: string[]; at: number } | null>(null);
  const [nudge, setNudge] = useState(0);
  const [wantMe, setWantMe] = useState(lens === "me");
  const [meVersion, setMeVersion] = useState(0);
  const tablesOpen = useTablesOpen();

  // What is shown: the stake and size kept if they still have hands, the spot if the size has it.
  const choice = chooseStake(choices, view.stake) ?? (choices[0] as (typeof choices)[number]);
  const size = chooseSize(choice, view.size);
  const stake = choice.key;
  const seats = seatsOf(size);
  const spot = orderedSpots(size).includes(view.spot) ? view.spot : (orderedSpots(size)[0] as string);
  const fishSeat = seats.includes(view.fishSeat) ? view.fishSeat : (seats[seats.length - 1] as string);
  const { all, against } = view;

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_KEY, JSON.stringify(view));
    } catch {
      // Not kept: the next visit starts from the first view.
    }
  }, [view]);

  const version = `${changes}|${status.hands}`;
  const key = sizeKey(stake, size);
  const pool = useLoaded(key, version, loadPool);
  const config = useLoaded("config", String(changes), loadConfig);
  const hasTable = pool.data ? pool.data.table !== null : choice.tables[size];
  const onAdjustDone = useCallback(() => setMeVersion((n) => n + 1), []);
  const [adjust, retryAdjust] = useAdjust(hasTable && !tablesOpen ? key : null, version, onAdjustDone);
  // A job runs only while the screen is open and no poker table is: leaving or a table opening stops it (nothing kept).
  useEffect(() => {
    if (tablesOpen) ipc.aofAdjustCancel().catch(() => undefined);
  }, [tablesOpen]);
  useEffect(
    () => () => {
      ipc.aofAdjustCancel().catch(() => undefined);
    },
    [],
  );
  const meVersionKey = `${version}|${meVersion}`;
  const meSize = useLoaded(wantMe ? key : null, meVersionKey, loadMeSize);
  const meAll = useLoaded(wantMe ? stake : null, meVersionKey, loadMeAll);
  const decisions = useLoaded(lens === "me" && !all ? `${key}|${spot}` : null, meVersionKey, loadSpot);
  const now = useNow(adjust.kind === "computing");

  const views = useMemo(() => poolViews(pool.data), [pool.data]);
  const result = resultOf(adjust);
  const source = useMemo(() => (result ? adjustSource(result, against, fishSeat, size) : null), [result, against, fishSeat, size]);
  const tierLabel = useMemo(() => {
    if (!config.data) return null;
    const [cfg, settings] = config.data;
    return cfg.tiers.find((tier) => tier.id === settings.tier)?.label ?? null;
  }, [config.data]);

  // ------------------------------------------------------------ moving --
  const update = useCallback((change: Partial<View>) => setView((was) => ({ ...was, ...change })), []);
  const goSpot = useCallback(
    (id: string) => {
      setMenu(false);
      update({ spot: id, all: false });
    },
    [update],
  );
  const setTab = useCallback(
    (next: Tab) => {
      if (next === "me") setWantMe(true);
      onTab(next);
    },
    [onTab],
  );
  const setAgainst = useCallback(
    (next: Against) => {
      // A fish plays his own seat: the spot moves to the next seat.
      const move = next !== "pool" && seats[spot.length] === fishSeat;
      update({ against: next, fishSeat, spot: move ? toSeat(spot, (seats.indexOf(fishSeat) + 1) % seats.length, size) : spot });
    },
    [update, seats, spot, fishSeat, size],
  );
  const setFishSeat = useCallback(
    (seat: string) => {
      const move = seats[spot.length] === seat;
      update({ fishSeat: seat, spot: move ? toSeat(spot, (seats.indexOf(seat) + 1) % seats.length, size) : spot });
    },
    [update, seats, spot, size],
  );
  const setSize = (next: TableSize) => update({ size: next, spot: spotAtSize(spot, size, next) });
  const setStake = (next: string) => {
    setMenu(false);
    update({ stake: next });
  };
  const bump = useCallback(() => setNudge((n) => n + 1), []);

  // -------------------------------------------------------------- keys --
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, select, textarea, [contenteditable='true']")) return;
      if (document.querySelector("dialog[open]")) return;
      const k = event.key;
      const lower = k.length === 1 ? k.toLowerCase() : k;
      const done = () => event.preventDefault();
      if (k === "?") {
        setMenu(false);
        setSheet((open) => !open);
        return done();
      }
      if (k === "Escape") {
        if (menu || sheet) {
          setMenu(false);
          setSheet(false);
        } else if (all) update({ all: false });
        else goSpot("");
        return done();
      }
      if (k === "0") {
        setMenu(false);
        update({ all: !all });
        return done();
      }
      if (k === "[" || k === "]") {
        const i = LENSES.indexOf(lens);
        setTab(LENSES[(i + (k === "]" ? 1 : LENSES.length - 1)) % LENSES.length] as Lens);
        return done();
      }
      if (lens === "adjust" && lower === "t") {
        const order: Against[] = ["pool", ...FISH_TYPES];
        setAgainst(order[(order.indexOf(against) + 1) % order.length] as Against);
        return done();
      }
      if (lens === "adjust" && lower === "s" && against !== "pool") {
        setFishSeat(seats[(seats.indexOf(fishSeat) + 1) % seats.length] as string);
        return done();
      }
      const next = matrixKey(k, spot, size, all);
      if (next === null) return;
      done();
      if (next === "bump") bump();
      else goSpot(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, sheet, all, lens, against, spot, size, seats, fishSeat, update, goSpot, setTab, setAgainst, setFishSeat, bump]);

  // ------------------------------------------------------------ figures --
  const chip = (id: string): ChipView =>
    lens === "pool"
      ? poolChip(t, views.get(id))
      : lens === "adjust"
        ? adjustChip(t, adjust, source, against, id)
        : meChip(t, meSize.data?.decisions.spots.find((s) => s.players === size && s.id === id));
  const allSum = ((): { text: string; tone: "up" | "down" | "flat" | "warn" | "muted" } => {
    if (lens === "pool") {
      const marked = orderedSpots(size).filter((id) => views.get(id)?.mark).length;
      return { text: t.differ(marked, orderedSpots(size).length), tone: marked > 0 ? "warn" : "muted" };
    }
    if (lens === "adjust") {
      if (!source) return { text: adjust.kind === "computing" ? t.computing : t.notComputed, tone: "muted" };
      // One type in one seat: what the changes gain with him there (the panel's headline is the rotation's).
      const gain = source.seat?.gain ?? source.head.gain;
      return { text: t.inBb100(signed(gain, 2)), tone: gain >= 0.005 ? "up" : gain <= -0.005 ? "down" : "flat" };
    }
    const lost = meSize.data?.decisions.evLostBb ?? null;
    if (lost === null) return { text: "…", tone: "muted" };
    return { text: t.inBb(lost > 0.005 ? signed(-lost, 2) : signed(0, 2)), tone: lost > 0.005 ? "down" : "muted" };
  })();
  const sizeHands = choice.bySize[size];
  const meta = pool.data ? t.meta(sizeHands, pool.data.decisions) : null;
  const openReplay = (hands: string[], at = 0) => {
    if (hands.length > 0) setReplay({ hands, at });
  };

  const noTable = pool.data !== null && pool.data.table === null;
  return (
    <div className={styles.screen}>
      <Header
        lens={lens}
        onTab={setTab}
        meta={meta}
        size={size}
        onSize={setSize}
        stakes={choices}
        stake={choice}
        menu={menu}
        onMenu={setMenu}
        onStake={setStake}
        onManage={() => {
          setMenu(false);
          setManage(true);
        }}
        sheet={sheet}
        onSheet={setSheet}
      />
      {pool.error !== null && pool.data === null ? (
        <StateMessage kind="error">{t.failed(pool.error)}</StateMessage>
      ) : pool.data === null ? (
        <StateMessage kind="loading">{t.loading}</StateMessage>
      ) : noTable ? (
        <NoTable stake={choice.label} hands={sizeHands} onChecked={onReload} />
      ) : (
        <div className={styles.body}>
          <div className={styles.left}>
            <Matrix
              size={size}
              spot={spot}
              all={all}
              chip={chip}
              allSum={allSum}
              nudge={nudge}
              onSpot={goSpot}
              onAll={() => update({ all: !all })}
              onBump={bump}
            />
            {lens === "pool" ? <PoolLeft pool={pool.data} views={views} spot={spot} size={size} all={all} /> : null}
            {lens === "adjust" ? (
              <AdjustLeft
                state={adjust}
                result={result}
                source={source}
                against={against}
                fishSeat={fishSeat}
                size={size}
                spot={spot}
                all={all}
                decisions={pool.data.decisions}
                now={now}
                onAgainst={setAgainst}
                onFishSeat={setFishSeat}
                onRetry={retryAdjust}
              />
            ) : null}
            {lens === "me" ? (
              <MeLeft me={meSize.data} decisions={decisions.data} size={size} all={all} computing={adjust.kind === "computing"} onReplay={openReplay} />
            ) : null}
          </div>
          <div className={styles.right}>
            {lens === "pool" ? (
              <PoolRight views={views} adjust={result} spot={spot} size={size} all={all} onSpot={goSpot} onReplay={openReplay} />
            ) : null}
            {lens === "adjust" ? (
              <AdjustRight state={adjust} source={source} views={views} against={against} size={size} spot={spot} all={all} onSpot={goSpot} />
            ) : null}
            {lens === "me" ? (
              meAll.error !== null && meAll.data === null ? (
                <StateMessage kind="error" compact>
                  {t.failed(meAll.error)}
                </StateMessage>
              ) : (
                <MeRight
                  meAll={meAll.data}
                  everySize={choice.bySize[3] > 0 && choice.bySize[4] > 0}
                  decisions={decisions.data}
                  views={views}
                  size={size}
                  spot={spot}
                  all={all}
                  unit={view.unit}
                  onUnit={(unit) => update({ unit })}
                  tierLabel={tierLabel}
                  onFortune={() => setFortune(true)}
                />
              )
            ) : null}
          </div>
        </div>
      )}
      {menu || sheet ? (
        <button
          type="button"
          className={styles.scrim}
          tabIndex={-1}
          aria-label={t.close}
          onClick={() => {
            setMenu(false);
            setSheet(false);
          }}
        />
      ) : null}
      {sheet ? <KeySheet size={size} /> : null}
      {replay ? <Replay hands={replay.hands} at={replay.at} onAt={(at) => setReplay({ ...replay, at })} onClose={() => setReplay(null)} /> : null}
      {fortune ? (
        <Fortune
          stakes={choices}
          stake={stake}
          expectedBb={meAll.data?.results.fortune.expected?.bb ?? null}
          currency={meAll.data?.currency ?? stake.split(" ")[1] ?? "USD"}
          onClose={() => setFortune(false)}
        />
      ) : null}
      {manage ? <TablesDialog status={status} onDone={onReload} onClose={() => setManage(false)} /> : null}
    </div>
  );
}
