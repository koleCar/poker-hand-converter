"use client";

/**
 * (AoF tracker AT7) A spot's 13x13 as one lens paints it (design AT-B): each
 * class a cell with its own background and marks, the hovered class read out
 * under it, the lens's legend under that. Read-only.
 */
import { CLASS_NAMES } from "../../charts/model";
import { useState, type ReactNode } from "react";

import { useTrackerStrings } from "./strings";
import styles from "./tracker.module.css";

export type CellMark = "sd" | "up" | "down" | "mine" | "mis";

export interface CellPaint {
  background: string;
  marks?: readonly CellMark[];
}

export interface LegendItem {
  label: string;
  /** A swatch's background, or a mark's shape. */
  swatch: string | CellMark;
}

const MARK_CLASS: Record<CellMark, string | undefined> = {
  sd: styles.cellSd,
  up: styles.cellUp,
  down: styles.cellDown,
  mine: styles.cellMine,
  mis: styles.cellMis,
};

const SWATCH_CLASS: Partial<Record<CellMark, string | undefined>> = {
  sd: styles.swatchRing,
  mine: styles.swatchMine,
  mis: styles.swatchMis,
};

interface GridProps {
  /** The spot's name, for the grid's accessible name. */
  spot: string;
  paint: (cls: number) => CellPaint;
  /** The hovered class's line. */
  readout: (cls: number) => ReactNode;
  legend: readonly LegendItem[];
}

export function Grid({ spot, paint, readout, legend }: GridProps) {
  const t = useTrackerStrings().grid;
  const [hover, setHover] = useState<number | null>(null);
  return (
    <div className={styles.gridWrap}>
      <div className={styles.grid} role="img" aria-label={t.label(spot)} onMouseLeave={() => setHover(null)}>
        {CLASS_NAMES.map((cls, i) => {
          const cell = paint(i);
          const classes = [styles.cell];
          if (cls.length === 2) classes.push(styles.pair);
          for (const mark of cell.marks ?? []) {
            const name = MARK_CLASS[mark];
            if (name) classes.push(name);
          }
          if (hover === i) classes.push(styles.cellHover);
          return (
            <span key={cls} className={classes.join(" ")} style={{ background: cell.background }} onMouseEnter={() => setHover(i)}>
              <i>{cls}</i>
            </span>
          );
        })}
      </div>
      <div className={styles.readout} aria-live="polite">
        {hover === null ? <span className={styles.note}>{t.hover}</span> : readout(hover)}
      </div>
      <div className={styles.legend}>
        {legend.map((item) => {
          const mark = SWATCH_CLASS[item.swatch as CellMark];
          return (
            <span key={item.label}>
              {mark ? <i className={mark} /> : <i style={{ background: item.swatch }} />}
              {item.label}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/** A bar from the left: `colour` for `share` (0..1) of the width, `rest` after it. */
export function bar(colour: string, share: number, rest: string): string {
  const p = Math.round(Math.max(0, Math.min(1, share)) * 100);
  return `linear-gradient(90deg, ${colour} 0 ${p}%, ${rest} ${p}%)`;
}

/** The pool lens's cell: ours on the top half, the pool's on the bottom half. */
export function splitBar(top: string, topShare: number, bottom: string, bottomShare: number, rest: string): string {
  const a = Math.round(Math.max(0, Math.min(1, topShare)) * 100);
  const b = Math.round(Math.max(0, Math.min(1, bottomShare)) * 100);
  return (
    `linear-gradient(90deg, ${top} 0 ${a}%, transparent ${a}%) top / 100% 50% no-repeat, ` +
    `linear-gradient(90deg, ${bottom} 0 ${b}%, transparent ${b}%) bottom / 100% 50% no-repeat, ${rest}`
  );
}

/** The colours the cells paint with (semantic tokens). */
export const PAINT = {
  ours: "var(--accent-fg)",
  pool: "var(--chart-bet-medium)",
  rest: "var(--surface-inset)",
  dim: "color-mix(in srgb, var(--accent-fg) 30%, var(--surface-inset))",
  more: "color-mix(in srgb, var(--profit-fg) 72%, var(--surface-sunken))",
  moreRest: "color-mix(in srgb, var(--profit-fg) 22%, var(--surface-inset))",
  fewer: "color-mix(in srgb, var(--loss-fg) 30%, var(--surface-inset))",
  fewerSwatch: "color-mix(in srgb, var(--loss-fg) 45%, var(--surface-inset))",
} as const;
