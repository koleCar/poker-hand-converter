"use client";

/**
 * `/admin/aof`: All-in or Fold tables (docs/AOF-DATA.md), admins only.
 *
 * ```
 * [table set ▾]  Compare with [nothing ▾]   [Strategy | EV all-in | All-in − fold]
 * bb/100   CO  BTN  SB  BB  Avg  Rake  Fees  Bonus  Rakeback  (the table set's summary)
 * [CO] [BTN] [BTN vs CO] [SB] … [BB vs CO + BTN + SB]          (the spots)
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
  jamShare,
  mixBackground,
  scaleOf,
  spotGroups,
  spotParts,
  type AofView,
} from "./model";
import { Signed } from "./Signed";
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
      <div className={styles.spots} role="group" aria-label={t.spots}>
        {spotGroups(a.positions).map((group) => (
          <div key={group[0]} className={styles.spotGroup}>
            {group.map((id) => {
              const node = a.nodes.get(id) ?? null;
              const share = node ? jamShare(node) : null;
              const other = b?.nodes.get(id) ?? null;
              const shareB = other ? jamShare(other) : null;
              return (
                <button
                  key={id}
                  type="button"
                  className={id === spot ? `${styles.spot} ${styles.spotOn}` : styles.spot}
                  aria-pressed={id === spot}
                  disabled={!node}
                  onClick={() => onSpot(id)}
                >
                  <span className={styles.spotName}>{spotName(id)}</span>
                  <span className={styles.spotShare}>
                    {share === null ? "—" : fmt.share(share)}
                    {share !== null && shareB !== null ? (
                      <>
                        {" "}
                        <Signed value={share - shareB} digits={3} text={fmt.shareDelta} />
                      </>
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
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
