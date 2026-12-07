"use client";

/**
 * (AoF tracker AT7) The spot matrix (design AT-B): "0 All spots" with the
 * lens's sum, then a row per seat to act (its key, 1-4) and a column per
 * number of all-ins before it; each spot a chip in the lens's figure. The
 * spot shown is ringed; marked chips (the pool's interval misses ours) carry
 * a dot; a sample too small is dashed; a spot the fish plays is greyed.
 */
import { useTrackerStrings } from "./strings";
import styles from "./tracker.module.css";
import type { Tone } from "./format";
import { rowSpots, seatsOf, spotParts, spotRows, toSeat, type TableSize } from "./spots";

/** One chip in the lens's figure. */
export interface ChipView {
  v: string;
  vTone?: Tone | "muted";
  /** A second figure beside the first (the pool's: ours). */
  v2?: string;
  /** The small line: a figure, then plain text. */
  a?: string;
  aTone?: Tone | "warn" | "muted";
  b?: string;
  mark?: boolean;
  few?: boolean;
  off?: boolean;
  title?: string;
}

export const TONE: Record<Tone | "warn" | "muted", string | undefined> = {
  up: styles.pos,
  down: styles.neg,
  flat: styles.zero,
  warn: styles.warn,
  muted: styles.zero,
};

interface MatrixProps {
  size: TableSize;
  spot: string;
  all: boolean;
  chip: (id: string) => ChipView;
  allSum: { text: string; tone: Tone | "warn" | "muted" };
  /** Changes on every bump (a key at an edge): the spot shown shakes. */
  nudge: number;
  onSpot: (id: string) => void;
  onAll: () => void;
  /** A chip that cannot be shown was pressed. */
  onBump: () => void;
}

export function Matrix({ size, spot, all, chip, allSum, nudge, onSpot, onAll, onBump }: MatrixProps) {
  const t = useTrackerStrings();
  const seats = seatsOf(size);
  const rows = spotRows(size);
  const current = Math.min(spot.length, size - 1);
  const shaking = nudge > 0 ? (nudge % 2 === 0 ? styles.nudge0 : styles.nudge1) : "";
  return (
    <>
      <button type="button" className={styles.all} aria-pressed={all} title={t.allTitle} onClick={onAll}>
        <kbd className={styles.key}>0</kbd>
        <span>{t.allSpots}</span>
        <span className={`${styles.sum} ${TONE[allSum.tone] ?? ""}`}>{allSum.text}</span>
      </button>
      <div
        className={styles.matrix}
        role="group"
        aria-label={t.matrixLabel}
        style={{ gridTemplateColumns: `max-content repeat(${size}, max-content)` }}
      >
        <div className={styles.mhead}>
          <span />
          {rows.map((_, c) => (
            <span key={c}>{t.column(c)}</span>
          ))}
        </div>
        {rows.map((cols, seat) => {
          const here = seat === spot.length && !all;
          const row = rowSpots(seat, size);
          const next = here ? (row[(row.indexOf(spot) + 1) % row.length] ?? spot) : toSeat(spot, seat, size);
          return (
            <div key={seat} className={here ? `${styles.mrow} ${styles.cur}` : styles.mrow}>
              <button
                type="button"
                className={styles.mseat}
                title={seat === current ? t.nextSpot(seats[seat] ?? "") : seats[seat]}
                onClick={() => onSpot(next)}
              >
                <kbd className={styles.key}>{seat + 1}</kbd>
                <b>{seats[seat]}</b>
              </button>
              {cols.map((ids, c) => (
                <div key={c} className={styles.mcell}>
                  {ids.map((id) => {
                    const m = chip(id);
                    const parts = spotParts(id, size);
                    const on = id === spot && !all;
                    const classes = [styles.chip];
                    if (on) classes.push(styles.on, shaking);
                    if (m.mark) classes.push(styles.mark);
                    if (m.few) classes.push(styles.few);
                    if (m.off) classes.push(styles.off);
                    const name = t.spot(parts.actor, parts.vs);
                    return (
                      <button
                        key={id}
                        type="button"
                        className={classes.join(" ")}
                        aria-pressed={on}
                        aria-disabled={m.off ? true : undefined}
                        title={m.title ? `${name} · ${m.title}` : name}
                        onClick={() => (m.off ? onBump() : onSpot(id))}
                      >
                        <span className={styles.cl}>{t.chipLabel(parts.vs)}</span>
                        <span className={styles.cvs}>
                          <span className={`${styles.cv} ${m.vTone ? (TONE[m.vTone] ?? "") : ""}`}>{m.v}</span>
                          {m.v2 ? <span className={styles.cv2}>{m.v2}</span> : null}
                        </span>
                        <span className={styles.cs}>
                          {m.a ? <span className={`${styles.ca} ${m.aTone ? (TONE[m.aTone] ?? "") : ""}`}>{m.a}</span> : null}
                          {m.b}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}
