"use client";

/**
 * The All-in or Fold tables view (docs/AOF-DATA.md): the web's `/admin/aof`,
 * and the desktop app's All-in or Fold section's Tables tab
 * (`app/src/screens/Aof.tsx`, source `app/src/lib/aofSource.ts`).
 *
 * MOUNT POINT. `<AofScreen source={…} />` is the whole view: the toolbar
 * (stake, size switch, jackpot field + Calculate, view switch, the "?" sheet
 * of keys), the summary, the spot matrix, the grid, the cell panel and the
 * rewards. A surface supplies three things:
 *   - `source`: an `AofSource` (`source.ts`), its own client for the rows and
 *     documents of `aof_tables` (the web's is `aofSource`,
 *     `web/src/lib/db/aof.ts`; pass a stable object, not one per render);
 *   - the words: `UiStrings.aof` under its `UiStringsProvider`
 *     (`strings/aof.{en,hr}.ts`, spread in by both surfaces' builders);
 *   - the page around it: the view is one column as wide as its parent, and
 *     listens to the window's keys while mounted (none with a modifier, none
 *     typed into a field or inside a `<dialog>`), so a surface mounts it
 *     only while it is shown (the app: its Tables tab).
 * `storagePrefix` names where this browser keeps the jackpot entered and
 * the rakeback tier picked (`<prefix>.jackpot`, `<prefix>.tier`; default
 * `rail.admin.aof`).
 *
 * What it draws:
 *
 * ```
 * $0.50/$1   [4-max | 3-handed]   [Jackpot $][Calculate]   [Crab 27.8% ▾]   [Strategy | EV all-in | All-in − fold]   ?
 * bb/100   CO  BTN  SB  BB  Avg  Fees  Bonus  Rakeback  (the table set's summary)
 * CO   [open]                                                    (the spots: a row
 * BTN  [open] [vs CO]                                             per seat to act, a
 * SB   [open] [vs CO] [vs BTN]  [vs CO + BTN]                     column per seats all
 * BB   [open] [vs CO] … [vs CO + BTN + SB]                        in before it; keys ?)
 * 13 x 13 grid of the spot                  the class pointed at or selected
 * rewards worked out with these tables: per 100 hands, then per horizon
 * ```
 *
 * Only the optimal range for the level we play (the owner, 2026-12-06): our
 * equilibrium at the stake of the newest one, one table set per size
 * (`optimalSets`). Best responses, GTO Wizard's sets and older stakes stay in
 * `aof_tables` but are not offered, and nothing is compared. 4-max has 14
 * spots from CO, 3-handed 6 from BTN; switching size starts again at its
 * first spot.
 *
 * The jackpot field re-fits the shown table set to the AoF Jackpot pool
 * entered (Calculate): the two solved points of the set's jackpot grid
 * around it (`jackpotGrid`, `bracket`) blended (`blendSets`), every range,
 * EV and bonus with them. A blank field goes back to the set itself; a pool
 * outside the grid takes its nearest end and says so. The pool is kept in
 * this browser.
 *
 * The rakeback tier (Ocean Rewards, Fish to Shark; Crab until one is picked,
 * kept in this browser) works the summary out with that tier's rakeback
 * (`withRakeback`, after the jackpot blend). Rakeback is paid on the rake
 * part of GG's fixed fees, the same on every action, so the ranges and EVs
 * never change with it; it shows only where the set has fees on the rake.
 *
 * The rows come from the source (on the web `aof_tables` under its RLS): no
 * rows means the caller is no admin ("Admins only"), as does a refusal
 * (`AofSource.isDenied`). A table set's document loads
 * when it is picked, and stays loaded.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { RailLoader } from "../loader/RailLoader";
import { CLASS_NAMES } from "../charts/model";
import { useUiStrings, type AofStrings } from "../i18n";
import { readTableSet, type AofNode, type AofRow, type AofStake, type AofTableSet } from "./document";
import type { AofSource } from "./source";
import { AofError, AofNote, failure } from "./AofState";
import { AofCellPanel } from "./AofCellPanel";
import { AofGrid, type AofGridCell } from "./AofGrid";
import { AofRewards } from "./AofRewards";
import { AofSummary } from "./AofSummary";
import { useAofFormat } from "./format";
import {
  AOF_DEFAULT_TIER,
  AOF_TIERS,
  AOF_VIEWS,
  aofStakes,
  aofTier,
  blendSets,
  bracket,
  cellValues,
  heatBackground,
  mixBackground,
  scaleOf,
  jackpotGrid,
  lineStep,
  optimalSets,
  parseJackpot,
  rowSpots,
  spotInRow,
  spotOrder,
  spotParts,
  stakeKey,
  type AofTierId,
  type AofView,
  withRakeback,
} from "./model";
import { AofSpotMatrix } from "./AofSpotMatrix";
import styles from "./aof.module.css";

type RowsLoad = { status: "loading" } | { status: "ready"; rows: AofRow[] } | { status: "error"; denied: boolean; reason: string };
type SetLoad = { status: "loading" } | { status: "ready"; set: AofTableSet | null } | { status: "error"; denied: boolean; reason: string };

/** Where the web has always kept the jackpot entered: `rail.admin.aof.jackpot`. */
export const AOF_STORAGE_PREFIX = "rail.admin.aof";

function stored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storedJackpot(key: string): number | null {
  const value = Number(stored(key));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function store(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Private mode: the pool and the tier last until the page closes.
  }
}

export interface AofScreenProps {
  /** The surface's rows and documents (`source.ts`); a stable object. */
  source: AofSource;
  /** Where this browser keeps the jackpot (`<prefix>.jackpot`); default `rail.admin.aof`. */
  storagePrefix?: string;
}

export function AofScreen({ source, storagePrefix = AOF_STORAGE_PREFIX }: AofScreenProps) {
  const t = useUiStrings().aof;
  const [load, setLoad] = useState<RowsLoad>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    source
      .rows()
      .then((rows) => {
        if (current) setLoad({ status: "ready", rows });
      })
      .catch((error: unknown) => {
        if (current) setLoad(failure(error, source));
      });
    return () => {
      current = false;
    };
  }, [source, attempt]);

  if (load.status === "error") {
    return <AofError denied={load.denied} reason={load.reason} onRetry={() => setAttempt((a) => a + 1)} />;
  }
  if (load.status === "loading") return <RailLoader label={t.loading} />;
  // RLS returns nothing to anyone but an admin.
  if (load.rows.length === 0) return <AofNote>{t.denied}</AofNote>;
  return <AofBody source={source} rows={load.rows} storagePrefix={storagePrefix} />;
}

/**
 * The documents of the table sets in `ids`, each fetched once and kept;
 * `retry` fetches a failed one again.
 */
function useTableSets(source: AofSource, ids: ReadonlyArray<string | null>) {
  const [loads, setLoads] = useState<ReadonlyMap<string, SetLoad>>(() => new Map());
  const [again, setAgain] = useState(0);
  const asked = useRef(new Set<string>());
  const wanted = ids.filter((id): id is string => id !== null).join("\n");

  useEffect(() => {
    for (const id of wanted.split("\n")) {
      if (!id || asked.current.has(id)) continue;
      asked.current.add(id);
      source.document(id).then(
        (json) => setLoads((prev) => new Map(prev).set(id, { status: "ready", set: readTableSet(json) })),
        (error: unknown) => {
          asked.current.delete(id);
          setLoads((prev) => new Map(prev).set(id, failure(error, source)));
        },
      );
    }
  }, [source, wanted, again]);

  return {
    get: (id: string | null): SetLoad | null => (id === null ? null : (loads.get(id) ?? { status: "loading" })),
    retry: (id: string) => {
      setLoads((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      setAgain((n) => n + 1);
    },
  };
}

function AofBody({ source, rows, storagePrefix }: { source: AofSource; rows: AofRow[]; storagePrefix: string }) {
  const jackpotKey = `${storagePrefix}.jackpot`;
  const tierKey = `${storagePrefix}.tier`;
  const stakeStoreKey = `${storagePrefix}.stake`;
  const t = useUiStrings().aof;
  const fmt = useAofFormat();
  const stakes = aofStakes(rows);
  const [stakeId, setStakeId] = useState<string | null>(() => stored(stakeStoreKey));
  const stake = stakes.find((entry) => stakeKey(entry) === stakeId) ?? null;
  const sets = optimalSets(rows, stake);
  const [setId, setSetId] = useState<string | null>(sets[0]?.id ?? null);
  const [view, setView] = useState<AofView>("strategy");
  const [spot, setSpot] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [nudge, setNudge] = useState(0);
  const [sheet, setSheet] = useState(false);
  // AofBody mounts only once the rows have loaded in the browser, so localStorage is there.
  const [jackpot, setJackpot] = useState<number | null>(() => storedJackpot(jackpotKey));
  const [jackpotText, setJackpotText] = useState(() => (jackpot === null ? "" : String(jackpot)));
  const [jackpotBad, setJackpotBad] = useState(false);
  const [tier, setTier] = useState<AofTierId>(() => aofTier(stored(tierKey)) ?? AOF_DEFAULT_TIER);
  const tierPct = AOF_TIERS.find((entry) => entry.id === tier)?.pct ?? null;
  const row = sets.find((entry) => entry.id === setId) ?? null;
  const shownStake = row?.stake ?? sets[0]?.stake ?? null;
  const currency = row?.stake?.currency ?? null;
  const grid = jackpotGrid(rows, setId);
  const fit = jackpot !== null ? bracket(grid, jackpot) : null;
  const docs = useTableSets(source, [setId, fit?.low.id ?? null, fit?.high.id ?? null]);
  const loadBase = docs.get(setId);
  const loadLow = fit ? docs.get(fit.low.id) : null;
  const loadHigh = fit ? docs.get(fit.high.id) : null;
  // With a jackpot: the grid's blend, loading until both points are; else the set itself.
  const loadA: SetLoad | null = !fit
    ? loadBase
    : loadLow?.status === "error"
      ? loadLow
      : loadHigh?.status === "error"
        ? loadHigh
        : loadLow?.status === "ready" && loadHigh?.status === "ready"
          ? { status: "ready", set: null }
          : { status: "loading" };
  const lowSet = loadLow?.status === "ready" ? loadLow.set : null;
  const highSet = loadHigh?.status === "ready" ? loadHigh.set : null;
  const blended =
    fit && jackpot !== null && lowSet && highSet
      ? blendSets(lowSet, highSet, fit.weight, t.jackpot.label(fmt.money(jackpot, currency)))
      : null;
  const solved = fit ? blended : loadBase?.status === "ready" ? loadBase.set : null;
  // The summary at the tier's rakeback; the ranges and EVs are the solve's.
  const setA = solved && tierPct !== null ? withRakeback(solved, tierPct) : solved;
  const failedId = fit ? (loadLow?.status === "error" ? fit.low.id : fit.high.id) : setId;

  const calculate = () => {
    const value = parseJackpot(jackpotText);
    if (value === null && jackpotText.trim() !== "") {
      setJackpotBad(true);
      return;
    }
    setJackpotBad(false);
    setJackpot(value);
    store(jackpotKey, value === null ? null : String(value));
    if (value !== null) setJackpotText(fmt.money(value, currency));
  };

  const pickSet = (next: string) => {
    if (next === setId) return;
    // Another size has other seats and spots: start again at its first.
    setSpot("");
    setSelected(null);
    setHovered(null);
    setSetId(next);
  };

  const pickStake = (next: string) => {
    const picked = stakes.find((entry) => stakeKey(entry) === next) ?? null;
    if (!picked) return;
    setStakeId(next);
    store(stakeStoreKey, next);
    // The same size at the other stake where it is solved, else its largest.
    const others = optimalSets(rows, picked);
    const same = others.find((entry) => entry.players === row?.players) ?? others[0];
    setSpot("");
    setSelected(null);
    setHovered(null);
    setSetId(same?.id ?? null);
  };

  // The spot a seat's button or number key goes to: the seat's nearest spot,
  // or its next one when it is the seat to act already.
  const seatSpot = (seat: number): string | null => {
    if (!setA || seat < 0 || seat >= setA.positions.length) return null;
    const players = setA.positions.length;
    if (seat !== spot.length) return spotInRow(spot, seat, players);
    const row = rowSpots(players, seat);
    return row[(row.indexOf(spot) + 1) % row.length] ?? null;
  };
  const goTo = (id: string | null) => {
    if (id !== null && id !== spot && setA?.nodes.has(id)) setSpot(id);
    else setNudge((n) => n + 1);
  };

  useEffect(() => {
    if (!setA) return;
    const players = setA.positions.length;
    const order = spotOrder(players);
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }
      // A dialog over the page (the desktop app's palette, a prompt) keeps its keys.
      if (target instanceof Element && target.closest("dialog")) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const row = rowSpots(players, spot.length);
      const inRow = row.indexOf(spot);
      const inOrder = order.indexOf(spot);
      const seat = spot.length;
      let next: string | null | undefined;
      if (/^[1-9]$/.test(key)) next = seatSpot(Number(key) - 1);
      else if (key === "ArrowLeft") next = row[inRow - 1] ?? null;
      else if (key === "ArrowRight") next = row[inRow + 1] ?? null;
      else if (key === "ArrowUp") next = seat > 0 ? spotInRow(spot, seat - 1, players) : null;
      else if (key === "ArrowDown") next = seat < players - 1 ? spotInRow(spot, seat + 1, players) : null;
      else if (key === "f") next = lineStep(spot, "fold", players);
      else if (key === "a" || key === "j") next = lineStep(spot, "allIn", players);
      else if (key === "Backspace") next = lineStep(spot, "back", players);
      else if (key === "Home") next = order[0] ?? null;
      else if (key === "End") next = order[order.length - 1] ?? null;
      else if (key === "n" || key === "]") next = order[inOrder + 1] ?? null;
      else if (key === "p" || key === "[") next = order[inOrder - 1] ?? null;
      else if (key === "Escape") {
        if (sheet) setSheet(false);
        else next = "";
      } else if (key === "s" || key === "e" || key === "d") {
        setView(key === "s" ? "strategy" : key === "e" ? "ev" : "diff");
      } else if (key === "?") setSheet((open) => !open);
      else return;
      event.preventDefault();
      if (next !== undefined) goTo(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className={styles.screen}>
      {sets.length > 0 ? (
        <div className={styles.toolbar}>
          {stakes.length > 1 && shownStake ? (
            <label className={styles.tier} title={t.stakeTitle}>
              <select
                className={styles.tierSelect}
                value={stakeKey(shownStake)}
                aria-label={t.stake}
                onChange={(event) => pickStake(event.target.value)}
              >
                {stakes.map((entry) => (
                  <option key={stakeKey(entry)} value={stakeKey(entry)}>
                    {fmt.stake(entry)}
                  </option>
                ))}
              </select>
            </label>
          ) : shownStake ? (
            <span className={styles.level} title={row?.label}>
              {fmt.stake(shownStake)}
            </span>
          ) : null}
          {sets.length > 1 ? (
            <div className={styles.segmented} role="group" aria-label={t.sizes}>
              {sets.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={entry.id === setId ? `${styles.segment} ${styles.segmentOn}` : styles.segment}
                  aria-pressed={entry.id === setId}
                  title={entry.label}
                  onClick={() => pickSet(entry.id)}
                >
                  {entry.players === null ? entry.label : t.size(entry.players)}
                </button>
              ))}
            </div>
          ) : null}
          {grid.length > 0 ? (
            <form
              className={styles.jackpot}
              onSubmit={(event) => {
                event.preventDefault();
                calculate();
              }}
            >
              <input
                className={jackpotBad ? `${styles.jackpotInput} ${styles.jackpotBad}` : styles.jackpotInput}
                type="text"
                inputMode="decimal"
                value={jackpotText}
                placeholder={t.jackpot.placeholder}
                aria-label={t.jackpot.field}
                aria-invalid={jackpotBad}
                title={t.jackpot.title(fmt.money(grid[0].poolUsd, currency), fmt.money(grid[grid.length - 1].poolUsd, currency))}
                onChange={(event) => {
                  setJackpotText(event.target.value);
                  setJackpotBad(false);
                }}
              />
              <button type="submit" className={styles.jackpotButton}>
                {t.jackpot.calculate}
              </button>
            </form>
          ) : null}
          {(setA?.fees?.rakeBb ?? 0) > 0 ? (
            <label className={styles.tier} title={t.tier.title}>
              <select
                className={styles.tierSelect}
                value={tier}
                aria-label={t.tier.field}
                onChange={(event) => {
                  const next = aofTier(event.target.value) ?? AOF_DEFAULT_TIER;
                  setTier(next);
                  store(tierKey, next);
                }}
              >
                {AOF_TIERS.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {t.tier.option(t.tier.names[entry.id], fmt.share(entry.pct))}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className={styles.segmented} role="group" aria-label={t.view}>
            {AOF_VIEWS.map((option) => (
              <button
                key={option}
                type="button"
                className={option === view ? `${styles.segment} ${styles.segmentOn}` : styles.segment}
                aria-pressed={option === view}
                onClick={() => setView(option)}
              >
                {t.views[option]}
              </button>
            ))}
          </div>
          {setA ? <ShortcutSheet positions={setA.positions} open={sheet} onOpen={setSheet} /> : null}
        </div>
      ) : (
        <AofNote>{t.noOptimal}</AofNote>
      )}
      {jackpotBad ? <p className={styles.jackpotNote}>{t.jackpot.invalid}</p> : null}
      {fit?.clamped && jackpot !== null ? (
        <p className={styles.jackpotNote}>
          {t.jackpot.clamped(
            fmt.money(grid[0].poolUsd, currency),
            fmt.money(grid[grid.length - 1].poolUsd, currency),
            fmt.money(fit.low.poolUsd, currency),
          )}
        </p>
      ) : null}

      {loadA === null ? null : loadA.status === "error" && failedId ? (
        <AofError denied={loadA.denied} reason={loadA.reason} onRetry={() => docs.retry(failedId)} />
      ) : loadA.status === "loading" ? (
        <RailLoader label={t.loading} />
      ) : setA === null ? (
        <AofNote>{t.unreadable}</AofNote>
      ) : (
        <TableSetView
          stake={shownStake}
          set={setA}
          view={view}
          spot={spot}
          onSpot={setSpot}
          onSeat={(seat) => goTo(seatSpot(seat))}
          nudge={nudge}
          selected={selected}
          onSelect={setSelected}
          hovered={hovered}
          onHover={setHovered}
        />
      )}

      {sets.length > 0 ? <AofRewards source={source} tables={sets.map((entry) => entry.id)} /> : null}
    </div>
  );
}

/** The "?" button and the list of the keys it opens. */
function ShortcutSheet({
  positions,
  open,
  onOpen,
}: {
  positions: readonly string[];
  open: boolean;
  onOpen: (open: boolean) => void;
}) {
  const t = useUiStrings().aof.keys;
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !box.current?.contains(event.target)) onOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, onOpen]);

  const rows: Array<[string[], string]> = [
    [positions.map((_, seat) => String(seat + 1)), t.rows(positions)],
    [["←", "→", "↑", "↓"], t.move],
    [["F", "A"], t.line],
    [["⌫"], t.back],
    [["Esc"], t.first(positions[0] ?? "")],
    [["N", "P"], t.step],
    [["S", "E", "D"], t.views],
    [["?"], t.sheet],
  ];

  return (
    <div className={styles.help} ref={box}>
      <button
        type="button"
        className={styles.helpButton}
        aria-label={t.button}
        title={t.button}
        aria-expanded={open}
        onClick={() => onOpen(!open)}
      >
        ?
      </button>
      {open ? (
        <div className={styles.sheet} role="dialog" aria-label={t.title}>
          <p className={styles.sheetTitle}>{t.title}</p>
          {rows.map(([keys, text]) => (
            <div key={text} className={styles.sheetRow}>
              <span className={styles.sheetKeys}>
                {keys.map((key) => (
                  <kbd key={key} className={styles.key}>
                    {key}
                  </kbd>
                ))}
              </span>
              <span>{text}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function TableSetView({
  set,
  stake,
  view,
  spot,
  onSpot,
  onSeat,
  nudge,
  selected,
  onSelect,
  hovered,
  onHover,
}: {
  set: AofTableSet;
  stake: AofStake | null;
  view: AofView;
  spot: string;
  onSpot: (id: string) => void;
  onSeat: (seat: number) => void;
  nudge: number;
  selected: number | null;
  onSelect: (cls: number) => void;
  hovered: number | null;
  onHover: (cls: number | null) => void;
}) {
  const t = useUiStrings().aof;
  const fmt = useAofFormat();
  const node = set.nodes.get(spot) ?? null;
  const spotName = (id: string) => {
    const parts = spotParts(id, set.positions);
    return t.spot(parts.actor, parts.against);
  };
  const cells = useMemo(() => (node ? gridCells(view, node, fmt, t) : []), [view, node, fmt, t]);

  return (
    <>
      <AofSummary set={set} stake={stake} />
      <AofSpotMatrix set={set} spot={spot} onSpot={onSpot} onSeat={onSeat} nudge={nudge} />
      {node ? (
        <div className={styles.main}>
          <AofGrid
            cells={cells}
            label={t.grid(spotName(spot))}
            chips={view === "strategy"}
            selected={selected}
            onSelect={onSelect}
            onHover={onHover}
          />
          <AofCellPanel cls={hovered ?? selected} spot={spotName(spot)} node={node} />
        </div>
      ) : (
        <AofNote>{t.missingSpot}</AofNote>
      )}
    </>
  );
}

/**
 * Each cell for the view: the strategy's mix (its share under the name where
 * it is mixed), or a signed value as a heat - the EV of all-in, or all-in
 * minus fold.
 */
function gridCells(
  view: AofView,
  node: AofNode,
  fmt: ReturnType<typeof useAofFormat>,
  t: AofStrings,
): AofGridCell[] {
  const values = cellValues(view, node);
  // Full strength at the grid's largest value, but never for a tiny one:
  // 5 points of a share, 1 bb of an EV.
  const scale = scaleOf(values, view === "strategy" ? 0.05 : 1);
  return values.map((value, cls) => {
    const name = CLASS_NAMES[cls];
    if (value === null) return { background: undefined, value: null, label: name };
    if (view === "strategy") {
      const mixed = value > 0.005 && value < 0.995;
      return {
        background: mixBackground(value),
        value: mixed ? fmt.shareShort(value) : null,
        label: t.cell(name, `${t.allIn} ${fmt.share(value)}`),
      };
    }
    const text = fmt.bb(value);
    return { background: heatBackground(value, scale), value: text, label: t.cell(name, text) };
  });
}
