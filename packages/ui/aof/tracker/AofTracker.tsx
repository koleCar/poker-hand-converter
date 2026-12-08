"use client";

/**
 * (AoF tracker AT7, docs/AOF-TRACKER.md §8; docs/AOF-SYNC.md S4) The All-in or
 * Fold tracker's Pool, Adjust and Me tabs, design AT-B on the canvas page
 * `ideas-aoftrack`: the spot matrix on the left (14 spots at 4-max, 6
 * three-handed; 0 is every spot at once), and the picked spot, or every
 * spot, through one lens on the right:
 *
 *   - Pool: the opponents' jams and calls against our table;
 *   - Adjust: the best response to the pool, or to one type in one seat (a
 *     job: asking starts it when its result is missing or stale; leaving the
 *     screen or a poker table opening stops it);
 *   - Me: our decisions and what the stake made; a decision opens its hand
 *     in the replayer.
 *
 * Moved from the desktop app's `screens/Aof.tsx` so the web shows the same
 * (as the Tables view did, `../AofScreen.tsx`). A surface supplies:
 *   - `source`: its client for the answers (`source.ts`; a stable object);
 *   - the words: `UiStrings.aofTracker` (`strings/aofTracker.{en,hr}.ts`);
 *   - `status`: the hands per stake and size and the tables it knows of;
 *   - the states around it: no hands yet, no table for the stake.
 *
 * The keys are the board's (`?` lists them; `[` and `]` step through the
 * lenses, not to Tables). What it shows (the stake, size, spot, opponent,
 * unit) is kept between visits under `storagePrefix`.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { AdjustLeft, AdjustRight, adjustChip } from "./AdjustLens";
import { Header, KeySheet } from "./Chrome";
import { loaders, resultOf, sizeKey, useAdjust, useLoaded } from "./data";
import { Fortune } from "./Fortune";
import { signed } from "./format";
import { Matrix, type ChipView } from "./Matrix";
import { MeLeft, MeRight, meChip, type MeUnit } from "./MeLens";
import { adjustSource, chooseSize, chooseStake, FISH_TYPES, LENSES, stakeChoices, type Against, type Lens, type Tab } from "./model";
import { PoolLeft, PoolRight, poolChip, poolViews } from "./PoolLens";
import { Replay } from "./Replay";
import type { AofTrackerSource, AofTrackerStatus } from "./source";
import { matrixKey, orderedSpots, seatsOf, spotAtSize, toSeat, type TableSize } from "./spots";
import { StateMessage } from "./State";
import { useTrackerStrings } from "./strings";
import styles from "./tracker.module.css";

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

/** Where the tracker keeps what it shows (`storagePrefix` + `.view`). */
const VIEW_SUFFIX = ".view";

const FIRST_VIEW: View = { stake: null, size: null, spot: "", all: false, against: "pool", fishSeat: "BB", unit: "bb" };

function readView(key: string): View {
  try {
    const raw = window.localStorage.getItem(key);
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

export interface AofTrackerProps {
  source: AofTrackerSource;
  status: AofTrackerStatus;
  /** Bumped whenever the AoF data changed (a download, a sync, a Fortune win): everything is read again. */
  changes: number;
  lens: Lens;
  onTab: (tab: Tab) => void;
  /** Where this browser or app keeps what is shown (`<prefix>.view`). */
  storagePrefix: string;
  /** A poker table is open: no adjustment job runs (the app's rule; the web has none). */
  tablesOpen?: boolean;
  /** Pot odds on the replayer. */
  potOdds?: boolean;
  /** The stake has no table at this size: the surface's state (the app: solve it on the web; the web: ask an admin). */
  noTable: (stake: string, hands: number) => ReactNode;
  /** The stake menu's last item (the app's kept tables); none: no item. */
  onManage?: () => void;
}

/**
 * The tracker's tabs (Pool, Adjust, Me) over a source with hands: the
 * header, the spot matrix and the lens's panels, the keys, the replayer and
 * the Fortune dialog. Mounted only while one of its tabs is shown (it
 * listens to the window's keys).
 */
export function AofTracker({
  source,
  status,
  changes,
  lens,
  onTab,
  storagePrefix,
  tablesOpen = false,
  potOdds = true,
  noTable: renderNoTable,
  onManage,
}: AofTrackerProps) {
  const t = useTrackerStrings();
  const viewKey = `${storagePrefix}${VIEW_SUFFIX}`;
  const choices = useMemo(() => stakeChoices(status), [status]);
  const [view, setView] = useState<View>(() => readView(viewKey));
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [fortune, setFortune] = useState(false);
  const [replay, setReplay] = useState<{ hands: string[]; at: number } | null>(null);
  const [nudge, setNudge] = useState(0);
  const [wantMe, setWantMe] = useState(lens === "me");
  const [meVersion, setMeVersion] = useState(0);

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
      window.localStorage.setItem(viewKey, JSON.stringify(view));
    } catch {
      // Not kept: the next visit starts from the first view.
    }
  }, [viewKey, view]);

  const version = `${changes}|${status.hands}`;
  const key = sizeKey(stake, size);
  const load = useMemo(() => loaders(source), [source]);
  const pool = useLoaded(key, version, load.pool);
  const config = useLoaded("config", String(changes), load.config);
  const hasTable = pool.data ? pool.data.table !== null : choice.tables[size];
  const onAdjustDone = useCallback(() => setMeVersion((n) => n + 1), []);
  const [adjust, retryAdjust] = useAdjust(source, hasTable && !tablesOpen ? key : null, version, onAdjustDone);
  // A job runs only while the screen is open and no poker table is: leaving or a table opening stops it (nothing kept).
  useEffect(() => {
    if (tablesOpen) source.adjustCancel().catch(() => undefined);
  }, [source, tablesOpen]);
  useEffect(
    () => () => {
      source.adjustCancel().catch(() => undefined);
    },
    [source],
  );
  const meVersionKey = `${version}|${meVersion}`;
  const meSize = useLoaded(wantMe ? key : null, meVersionKey, load.meSize);
  const meAll = useLoaded(wantMe ? stake : null, meVersionKey, load.meAll);
  const decisions = useLoaded(lens === "me" && !all ? `${key}|${spot}` : null, meVersionKey, load.spot);
  const now = useNow(adjust.kind === "computing");

  const views = useMemo(() => poolViews(pool.data), [pool.data]);
  const result = resultOf(adjust);
  const adjustView = useMemo(() => (result ? adjustSource(result, against, fishSeat, size) : null), [result, against, fishSeat, size]);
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
        ? adjustChip(t, adjust, adjustView, against, id)
        : meChip(t, meSize.data?.decisions.spots.find((s) => s.players === size && s.id === id));
  const allSum = ((): { text: string; tone: "up" | "down" | "flat" | "warn" | "muted" } => {
    if (lens === "pool") {
      const marked = orderedSpots(size).filter((id) => views.get(id)?.mark).length;
      return { text: t.differ(marked, orderedSpots(size).length), tone: marked > 0 ? "warn" : "muted" };
    }
    if (lens === "adjust") {
      if (!adjustView) return { text: adjust.kind === "computing" ? t.computing : t.notComputed, tone: "muted" };
      // One type in one seat: what the changes gain with him there (the panel's headline is the rotation's).
      const gain = adjustView.seat?.gain ?? adjustView.head.gain;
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
        onManage={
          onManage
            ? () => {
                setMenu(false);
                onManage();
              }
            : undefined
        }
        sheet={sheet}
        onSheet={setSheet}
      />
      {pool.error !== null && pool.data === null ? (
        <StateMessage kind="error">{t.failed(pool.error)}</StateMessage>
      ) : pool.data === null ? (
        <StateMessage kind="loading">{t.loading}</StateMessage>
      ) : noTable ? (
        renderNoTable(choice.label, sizeHands)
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
                source={adjustView}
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
              <AdjustRight state={adjust} source={adjustView} views={views} against={against} size={size} spot={spot} all={all} onSpot={goSpot} />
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
      {replay ? (
        <Replay
          source={source}
          potOdds={potOdds}
          hands={replay.hands}
          at={replay.at}
          onAt={(at) => setReplay({ ...replay, at })}
          onClose={() => setReplay(null)}
        />
      ) : null}
      {fortune ? (
        <Fortune
          source={source}
          stakes={choices}
          stake={stake}
          expectedBb={meAll.data?.results.fortune.expected?.bb ?? null}
          currency={meAll.data?.currency ?? stake.split(" ")[1] ?? "USD"}
          onClose={() => setFortune(false)}
        />
      ) : null}
    </div>
  );
}
