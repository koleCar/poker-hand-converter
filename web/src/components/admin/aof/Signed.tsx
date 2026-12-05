import { toneOf } from "./format";
import styles from "./aof.module.css";

/** A signed result: green above zero, red below, as it is shown at `digits` decimals; a dash for none. */
export function Signed({ value, digits, text }: { value: number | null; digits: number; text: (value: number) => string }) {
  if (value === null) return <span className={styles.none}>—</span>;
  return <span className={styles[toneOf(value, digits)]}>{text(value)}</span>;
}
