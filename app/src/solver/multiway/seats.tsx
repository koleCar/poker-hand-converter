/**
 * A three-way spot's seats as the Multiway tab shows them (MW-A, MW-B): the
 * order they act in after the flop, a 13×13 thumbnail of the range in the
 * seat's colour, the position and how much of the deck the range holds. In
 * the Library's door (read-only) and the setup (a button that picks whose
 * range the editor shows).
 */
import { useMemo, type CSSProperties, type ReactNode } from "react";

import { useT } from "../../i18n";
import { canonicalRange, classWeights } from "../door";
import styles from "./multiway.module.css";

const SEAT_CLASS = [styles.seatA, styles.seatB, styles.seatC];

/** The seat's colour class, by its order after the flop. */
export function seatClass(order: number): string {
  return SEAT_CLASS[order % SEAT_CLASS.length] ?? "";
}

/** Names as a list: `UTG, BTN and BB`. */
export function listText(names: readonly string[], and: string): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`;
}

/** A range's live combos and its share of them. */
export function rangeSize(weights: readonly number[], board: readonly number[]): { combos: number; share: number } {
  const live = canonicalRange(weights, board);
  const combos = live.reduce((sum, w) => sum + w, 0);
  const total = 1326 - (board.length ? board.length * 51 - (board.length * (board.length - 1)) / 2 : 0);
  return { combos, share: combos / total };
}

/** The 13×13 thumbnail: a cell per hand class, filled by its weight. */
export function MiniGrid({ weights, board }: { weights: readonly number[]; board: readonly number[] }) {
  const cells = useMemo(() => Array.from(classWeights(weights, board).weight), [weights, board]);
  return (
    <span className={styles.mini} aria-hidden="true">
      {cells.map((w, k) => (w > 0 ? <i key={k} data-w="" style={{ "--w": Math.min(1, w) } as CSSProperties} /> : <i key={k} />))}
    </span>
  );
}

export interface SeatChipProps {
  /** 0: first to act after the flop. */
  order: number;
  position: string;
  weights: readonly number[];
  board: readonly number[];
  /** A third line (how the range came: from the chart, edited). */
  note?: ReactNode;
  /** A picker (the setup): pressed when its range shows. */
  pressed?: boolean;
  onPick?: () => void;
}

export function SeatChip({ order, position, weights, board, note, pressed, onPick }: SeatChipProps) {
  const m = useT().nodelock.multiway;
  const size = useMemo(() => rangeSize(weights, board), [weights, board]);
  const body = (
    <>
      <span className={styles.order} title={m.actsTitle(order)}>
        {order + 1}
      </span>
      <MiniGrid weights={weights} board={board} />
      <span className={styles.seatText}>
        <b>{position}</b>
        <span>{m.combos(size.share, size.combos)}</span>
        {note ? <span>{note}</span> : null}
      </span>
    </>
  );
  return onPick ? (
    <button type="button" className={`${styles.seat} ${seatClass(order)}`} aria-pressed={pressed ?? false} onClick={onPick}>
      {body}
    </button>
  ) : (
    <div className={`${styles.seat} ${seatClass(order)}`}>{body}</div>
  );
}
