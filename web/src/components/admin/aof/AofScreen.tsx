"use client";

/**
 * `/admin/aof`: All-in or Fold tables (docs/AOF-DATA.md), admins only.
 *
 * ```
 * [table set ▾]  Compare with [nothing ▾]   [Strategy | EV all-in | All-in − fold]
 * bb/100   CO  BTN  SB  BB  Avg  Rake  Fees  Bonus  Rakeback  (the table set's summary)
 * CO   [open]                                                    (the spots: a row
 * BTN  [open] [vs CO]                                             per seat to act, a
 * SB   [open] [vs CO] [vs BTN]  [vs CO + BTN]                     column per seats all
 * BB   [open] [vs CO] … [vs CO + BTN + SB]                        in before it; keys ?)
 * 13 x 13 grid of the spot                  the class pointed at or selected
 * rewards: per 100 hands, then per horizon
 * ```
 *
 * A table set is one table size: 4-max (14 spots from CO) or 3-max (6 from
 * BTN). The picker groups the sets by size, and a set compares only with one
 * of its size; picking another size starts again at its first spot.
 *
 * The rows come from `aof_tables` under its RLS: no rows means the caller is
 * no admin ("Admins only"), as does a refusal. A table set's document loads
 * when it is picked, and stays loaded.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { CLASS_NAMES } from "@rail/ui/charts/model";
import { aofDocument, aofRows, readTableSet, type AofNode, type AofRow, type AofTableSet } from "../../../lib/db/aof";
import { isAdminRefusal } from "../../../lib/db/admin";
import { useDict } from "../../../lib/i18n/client";
import { AdminError } from "../AdminShell";
import { AofCellPanel } from "./AofCellPanel";
import { AofGrid, type AofGridCell } from "./AofGrid";
import { AofRewards } from "./AofRewards";
import { AofSummary } from "./AofSummary";
import { rounded, useAofFormat } from "./format";
import {
  AOF_VIEWS,
  CELL_DIGITS,
  cellValues,
  heatBackground,
  mixBackground,
  scaleOf,
  lineStep,
  rowSpots,
  spotInRow,
  spotOrder,
  spotParts,
  type AofView,
} from "./model";
import { AofSpotMatrix } from "./AofSpotMatrix";
import adminStyles from "../admin.module.css";
import styles from "./aof.module.css";

type RowsLoad = { status: "loading" } | { status: "ready"; rows: AofRow[] } | { status: "error"; denied: boolean; reason: string };
type SetLoad = { status: "loading" } | { status: "ready"; set: AofTableSet | null } | { status: "error"; denied: boolean; reason: string };

const failure = (error: unknown) => ({
  status: "error" as const,
  denied: isAdminRefusal(error),
  reason: error instanceof Error ? error.message : String(error),
});

export function AofScreen() {
  const t = useDict().admin;
  const [load, setLoad] = useState<RowsLoad>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    aofRows()
      .then((rows) => {
        if (current) setLoad({ status: "ready", rows });
      })
      .catch((error: unknown) => {
        if (current) setLoad(failure(error));
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  if (load.status === "error") {
    return <AdminError denied={load.denied} reason={load.reason} onRetry={() => setAttempt((a) => a + 1)} />;
  }
  if (load.status === "loading") return <RailLoader label={t.loading} />;
  // RLS returns nothing to anyone but an admin.
  if (load.rows.length === 0) return <p className={adminStyles.state}>{t.denied}</p>;
  return <AofBody rows={load.rows} />;
}

/**
 * The documents of the table sets in `ids`, each fetched once and kept;
 * `retry` fetches a failed one again.
 */
function useTableSets(ids: ReadonlyArray<string | null>) {
  const [loads, setLoads] = useState<ReadonlyMap<string, SetLoad>>(() => new Map());
  const [again, setAgain] = useState(0);
  const asked = useRef(new Set<string>());
  const wanted = ids.filter((id): id is string => id !== null).join("\n");

  useEffect(() => {
    for (const id of wanted.split("\n")) {
      if (!id || asked.current.has(id)) continue;
      asked.current.add(id);
      aofDocument(id).then(
        (json) => setLoads((prev) => new Map(prev).set(id, { status: "ready", set: readTableSet(json) })),
        (error: unknown) => {
          asked.current.delete(id);
          setLoads((prev) => new Map(prev).set(id, failure(error)));
        },
      );
    }
  }, [wanted, again]);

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

function AofBody({ rows }: { rows: AofRow[] }) {
  const admin = useDict().admin;
  const t = admin.aof;
  const tables = rows.filter((row) => row.kind === "table");
  const hasRewards = rows.some((row) => row.kind === "rewards");
  const [setId, setSetId] = useState<string | null>(tables[0]?.id ?? null);
  const [vsId, setVsId] = useState<string | null>(null);
  const [view, setView] = useState<AofView>("strategy");
  const [spot, setSpot] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [nudge, setNudge] = useState(0);
  const [sheet, setSheet] = useState(false);
  const docs = useTableSets([setId, vsId]);
  const loadA = docs.get(setId);
  const loadB = docs.get(vsId);
  const setA = loadA?.status === "ready" ? loadA.set : null;
  const loadedB = loadB?.status === "ready" ? loadB.set : null;
  // Only the same seats compare spot by spot.
  const setB = setA && loadedB && loadedB.positions.join() === setA.positions.join() ? loadedB : null;
  const sizeOf = (id: string | null) => tables.find((row) => row.id === id)?.players ?? null;
  const comparable = tables.filter((row) => row.id !== setId && row.players === sizeOf(setId));
  const groups = bySize(tables);
  const option = (row: AofRow) => (
    <option key={row.id} value={row.id}>
      {row.label}
    </option>
  );

  const pickSet = (next: string) => {
    // Another size has other seats and spots: start again at its first.
    if (sizeOf(next) !== sizeOf(setId)) {
      setSpot("");
      setSelected(null);
      setHovered(null);
    }
    setSetId(next);
    if (next === vsId || sizeOf(vsId) !== sizeOf(next)) setVsId(null);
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
      {tables.length > 0 ? (
        <div className={styles.toolbar}>
          <select
            className={`${adminStyles.input} ${styles.select}`}
            aria-label={t.set}
            value={setId ?? ""}
            onChange={(event) => pickSet(event.target.value)}
          >
            {groups.length > 1
              ? groups.map((group) =>
                  group.players === null ? (
                    group.rows.map(option)
                  ) : (
                    <optgroup key={group.players} label={t.size(group.players)}>
                      {group.rows.map(option)}
                    </optgroup>
                  ),
                )
              : tables.map(option)}
          </select>
          {comparable.length > 0 ? (
            <label className={styles.pick}>
              <span>{t.compareWith}</span>
              <select
                className={`${adminStyles.input} ${styles.select}`}
                value={vsId ?? ""}
                onChange={(event) => setVsId(event.target.value || null)}
              >
                <option value="">{t.noCompare}</option>
                {comparable.map(option)}
              </select>
            </label>
          ) : null}
          <div className={adminStyles.segmented} role="group" aria-label={t.view}>
            {AOF_VIEWS.map((option) => (
              <button
                key={option}
                type="button"
                className={option === view ? `${adminStyles.segment} ${adminStyles.segmentOn}` : adminStyles.segment}
                aria-pressed={option === view}
                onClick={() => setView(option)}
              >
                {t.views[option]}
              </button>
            ))}
          </div>
          {setA ? <ShortcutSheet positions={setA.positions} open={sheet} onOpen={setSheet} /> : null}
        </div>
      ) : null}

      {loadB?.status === "error" && vsId ? (
        <AdminError denied={loadB.denied} reason={loadB.reason} onRetry={() => docs.retry(vsId)} />
      ) : null}

      {loadA === null ? null : loadA.status === "error" && setId ? (
        <AdminError denied={loadA.denied} reason={loadA.reason} onRetry={() => docs.retry(setId)} />
      ) : loadA.status === "loading" ? (
        <RailLoader label={admin.loading} />
      ) : setA === null ? (
        <p className={adminStyles.state}>{t.unreadable}</p>
      ) : (
        <TableSetView
          a={setA}
          b={setB}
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

      {hasRewards ? <AofRewards tableId={setId} /> : null}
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
  const t = useDict().admin.aof.keys;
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

/** The table sets by size, largest first (newest first within a size); an unknown size last. */
function bySize(tables: readonly AofRow[]): Array<{ players: number | null; rows: AofRow[] }> {
  const groups = new Map<number | null, AofRow[]>();
  for (const row of tables) groups.set(row.players, [...(groups.get(row.players) ?? []), row]);
  return [...groups.entries()]
    .map(([players, rows]) => ({ players, rows }))
    .sort((x, y) => (y.players ?? -1) - (x.players ?? -1));
}

function TableSetView({
  a,
  b,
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
  a: AofTableSet;
  b: AofTableSet | null;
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
  const t = useDict().admin.aof;
  const fmt = useAofFormat();
  const nodeA = a.nodes.get(spot) ?? null;
  const nodeB = b?.nodes.get(spot) ?? null;
  const spotName = (id: string) => {
    const parts = spotParts(id, a.positions);
    return t.spot(parts.actor, parts.against);
  };
  const cells = useMemo(
    () => (nodeA ? gridCells(view, nodeA, nodeB, fmt, t) : []),
    [view, nodeA, nodeB, fmt, t],
  );

  return (
    <>
      <AofSummary a={a} b={b} />
      <AofSpotMatrix a={a} b={b} spot={spot} onSpot={onSpot} onSeat={onSeat} nudge={nudge} />
      {nodeA ? (
        <div className={nodeB ? `${styles.main} ${styles.mainCompare}` : styles.main}>
          <AofGrid
            cells={cells}
            label={t.grid(spotName(spot))}
            chips={view === "strategy" && !nodeB}
            selected={selected}
            onSelect={onSelect}
            onHover={onHover}
          />
          <AofCellPanel
            cls={hovered ?? selected}
            spot={spotName(spot)}
            a={nodeA}
            b={nodeB}
            labelA={a.label}
            labelB={b ? b.label : null}
          />
        </div>
      ) : (
        <p className={adminStyles.state}>{t.missingSpot}</p>
      )}
    </>
  );
}

/**
 * Each cell for the view: the strategy's mix (its share under the name where
 * it is mixed), or a signed value as a heat - the EV of all-in, all-in minus
 * fold, or in a comparison this table set's value minus the other's.
 */
function gridCells(
  view: AofView,
  a: AofNode,
  b: AofNode | null,
  fmt: ReturnType<typeof useAofFormat>,
  t: ReturnType<typeof useDict>["admin"]["aof"],
): AofGridCell[] {
  const values = cellValues(view, a, b);
  // Full strength at the grid's largest value, but never for a tiny one:
  // 5 points of a share, 0.1 bb of a difference, 1 bb of an EV.
  const scale = scaleOf(values, view === "strategy" ? 0.05 : b ? 0.1 : 1);
  return values.map((value, cls) => {
    const name = CLASS_NAMES[cls];
    const shown = value.shown;
    if (shown === null) return { background: undefined, value: null, label: name };
    if (view === "strategy" && !b) {
      const mixed = shown > 0.005 && shown < 0.995;
      return {
        background: mixBackground(shown),
        value: mixed ? fmt.shareShort(shown) : null,
        label: t.cell(name, `${t.allIn} ${fmt.share(shown)}`),
      };
    }
    const text = view === "strategy" ? fmt.points(shown) : fmt.bb(shown);
    const zero = rounded(shown, CELL_DIGITS) === 0;
    return {
      background: heatBackground(shown, scale),
      // A comparison leaves equal cells blank, so the differences stand out.
      value: b && zero ? null : text,
      label: t.cell(name, text),
    };
  });
}
