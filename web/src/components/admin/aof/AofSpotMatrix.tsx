"use client";

/**
 * The spots of a table set as a matrix: a row per seat to act (CO, BTN, SB,
 * BB at 4-max), a column per number of seats all in before it (open, vs 1,
 * vs 2, vs 3), every spot with its all-in share and, in a comparison, its
 * difference to the other set. The row of the spot shown is marked; its
 * number key (1-4) is printed beside the seat while the board has the keys.
 */

import { jamShare, spotRows } from "./model";
import { useAofFormat } from "./format";
import { Signed } from "./Signed";
import type { AofTableSet } from "../../../lib/db/aof";
import { useDict } from "../../../lib/i18n/client";
import styles from "./aof.module.css";

export function AofSpotMatrix({
  a,
  b,
  spot,
  onSpot,
  onSeat,
  nudge,
}: {
  a: AofTableSet;
  b: AofTableSet | null;
  spot: string;
  onSpot: (id: string) => void;
  /** A seat's button: the seat's nearest spot, or its next one when it is the seat to act already. */
  onSeat: (seat: number) => void;
  /** Bumped when a key does nothing here: the spot shown shakes. */
  nudge: number;
}) {
  const t = useDict().admin.aof;
  const fmt = useAofFormat();
  const positions = a.positions;
  const rows = spotRows(positions.length);
  const current = spot.length;
  const shakes = nudge > 0 ? (nudge % 2 === 0 ? styles.nudge0 : styles.nudge1) : "";

  return (
    <div
      className={styles.matrix}
      style={{ gridTemplateColumns: `max-content repeat(${positions.length}, max-content)` }}
      role="group"
      aria-label={t.matrix}
    >
      {rows.map((columns, seat) => (
        <div key={positions[seat]} className={seat === current ? `${styles.matrixRow} ${styles.matrixRowOn}` : styles.matrixRow}>
          <button
            type="button"
            className={styles.matrixSeat}
            title={seat === current ? t.seatNext(positions[seat]) : positions[seat]}
            onClick={() => onSeat(seat)}
          >
            <kbd className={styles.key}>{seat + 1}</kbd>
            <b>{positions[seat]}</b>
          </button>
          {columns.map((ids, column) => (
            <div key={column} className={styles.matrixCell}>
              {ids.map((id) => {
                const node = a.nodes.get(id) ?? null;
                const share = node ? jamShare(node) : null;
                const other = b?.nodes.get(id) ?? null;
                const shareB = other ? jamShare(other) : null;
                const on = id === spot;
                const against = [...id].flatMap((action, i) => (action === "J" ? [positions[i]] : []));
                return (
                  <button
                    key={id}
                    type="button"
                    className={on ? `${styles.chip} ${styles.chipOn} ${shakes}` : styles.chip}
                    aria-pressed={on}
                    disabled={!node}
                    title={t.spot(positions[seat], against)}
                    onClick={() => onSpot(id)}
                  >
                    <span className={styles.chipName}>{against.length === 0 ? t.open : t.vs(against)}</span>
                    <span className={styles.chipShare}>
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
      ))}
    </div>
  );
}
