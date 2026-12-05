"use client";

/**
 * Beside the grid: the class pointed at or selected, with its all-in share,
 * both actions' EVs, their difference and the bonus part; with nothing
 * selected, the spot itself (its all-in share, how often it is reached, what
 * the actor expects there).
 */

import { CLASS_NAMES } from "@rail/ui/charts/model";
import type { AofHand, AofNode } from "../../../lib/db/aof";
import { useDict } from "../../../lib/i18n/client";
import { useAofFormat } from "./format";
import { jamShare, spotEv } from "./model";
import { Signed } from "./Signed";
import styles from "./aof.module.css";

interface Line {
  key: string;
  label: string;
  title?: string;
  /** A share (0..1, shown as a percent), an amount in bb (signed), or a bonus: a small amount, a decimal more. */
  kind: "share" | "bb" | "bonus";
  value: number | null;
}

export function AofCellPanel({
  cls,
  spot,
  node,
}: {
  cls: number | null;
  /** The spot's name, the title when no class is shown. */
  spot: string;
  node: AofNode;
}) {
  const t = useDict().admin.aof;
  const fmt = useAofFormat();
  const hand = cls === null ? null : node.hands[cls];
  const pick = (read: (hand: AofHand) => number | null) => (hand ? read(hand) : null);
  const lines: Line[] =
    cls === null
      ? [
          { key: "jam", label: t.allIn, kind: "share", value: jamShare(node) },
          { key: "reach", label: t.reach, title: t.reachTitle, kind: "share", value: node.reach },
          { key: "ev", label: t.spotEv, title: t.spotEvTitle, kind: "bb", value: spotEv(node) },
        ]
      : [
          { key: "freq", label: t.allIn, kind: "share", value: pick((h) => h.freq) },
          { key: "evJ", label: t.evAllIn, kind: "bb", value: pick((h) => h.evJ) },
          { key: "evF", label: t.evFold, kind: "bb", value: pick((h) => h.evF) },
          { key: "diff", label: t.allInMinusFold, kind: "bb", value: pick((h) => h.evJ - h.evF) },
          { key: "bonus", label: t.bonus, kind: "bonus", value: pick((h) => h.bonusJ) },
        ];
  // The bonus line only where the table set has one.
  const shown = lines.filter((line) => line.key !== "bonus" || line.value !== null);
  const value = (line: Line) =>
    line.kind === "share" ? (
      line.value === null ? <span className={styles.none}>—</span> : fmt.share(line.value)
    ) : line.kind === "bonus" ? (
      <Signed value={line.value} digits={3} text={fmt.bbFine} />
    ) : (
      <Signed value={line.value} digits={2} text={fmt.bb} />
    );

  return (
    <aside className={styles.cellPanel} aria-live="polite">
      <p className={styles.cellTitle}>{cls === null ? spot : CLASS_NAMES[cls]}</p>
      <table className={styles.facts}>
        <tbody>
          {shown.map((line) => (
            <tr key={line.key}>
              <th scope="row" title={line.title}>
                {line.label}
              </th>
              <td>{value(line)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </aside>
  );
}
