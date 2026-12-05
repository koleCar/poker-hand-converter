"use client";

/**
 * The 13 x 13 grid of one spot, read-only: each class's cell coloured by the
 * chosen view (the strategy's all-in share, or a signed value as a green or
 * red heat) with an optional value under its name. The charts' grid
 * (`@rail/ui/charts/ChartGrid`) draws a mix only, so this is the same grid in
 * the same style with room for a number.
 *
 * Pointing at a cell previews it (`onHover`), a click or Enter selects it;
 * the arrow keys move the focus and the selection together.
 */

import { useRef, useState, type KeyboardEvent } from "react";
import { CLASS_NAMES } from "@rail/ui/charts/model";
import styles from "./aof.module.css";

export interface AofGridCell {
  background: string | undefined;
  /** The number under the class name; null for none. */
  value: string | null;
  /** The cell's accessible name: the class and what it shows. */
  label: string;
}

export function AofGrid({
  cells,
  label,
  chips,
  selected,
  onSelect,
  onHover,
}: {
  cells: readonly AofGridCell[];
  label: string;
  /** Text on a light chip, for the strategy's dark all-in colour. */
  chips: boolean;
  selected: number | null;
  onSelect: (cls: number) => void;
  onHover: (cls: number | null) => void;
}) {
  const [focus, setFocus] = useState(0);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const tab = selected ?? focus;

  const key = (event: KeyboardEvent<HTMLButtonElement>, cls: number) => {
    const row = Math.floor(cls / 13);
    const col = cls % 13;
    const next =
      event.key === "ArrowRight" ? row * 13 + Math.min(12, col + 1)
      : event.key === "ArrowLeft" ? row * 13 + Math.max(0, col - 1)
      : event.key === "ArrowDown" ? Math.min(12, row + 1) * 13 + col
      : event.key === "ArrowUp" ? Math.max(0, row - 1) * 13 + col
      : event.key === "Home" ? row * 13
      : event.key === "End" ? row * 13 + 12
      : -1;
    if (next < 0) return;
    event.preventDefault();
    setFocus(next);
    onSelect(next);
    buttons.current[next]?.focus();
  };

  return (
    <div className={`${styles.grid}${chips ? ` ${styles.chips}` : ""}`} role="grid" aria-label={label} onMouseLeave={() => onHover(null)}>
      {Array.from({ length: 13 }, (_, row) => (
        <div key={row} role="row" className={styles.gridRow}>
          {Array.from({ length: 13 }, (_, col) => {
            const cls = row * 13 + col;
            const cell = cells[cls];
            return (
              <button
                key={cls}
                type="button"
                role="gridcell"
                ref={(element) => {
                  buttons.current[cls] = element;
                }}
                tabIndex={cls === tab ? 0 : -1}
                aria-selected={selected === cls}
                aria-label={cell?.label ?? CLASS_NAMES[cls]}
                className={`${styles.cell}${row === col ? ` ${styles.pair}` : ""}${selected === cls ? ` ${styles.cellOn}` : ""}`}
                style={cell?.background ? { background: cell.background } : undefined}
                onKeyDown={(event) => key(event, cls)}
                onMouseEnter={() => onHover(cls)}
                onClick={() => {
                  setFocus(cls);
                  onSelect(cls);
                }}
              >
                <span className={styles.cellName}>{CLASS_NAMES[cls]}</span>
                {cell?.value ? <span className={styles.cellValue}>{cell.value}</span> : null}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
