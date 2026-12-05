"use client";

/**
 * Beside the grid: the class pointed at or selected, with its all-in share,
 * both actions' EVs, their difference and the bonus part; with nothing
 * selected, the spot itself (its all-in share, how often it is reached, what
 * the actor expects there). In a comparison, both table sets and their
 * difference side by side.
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
  a: number | null;
  b: number | null;
}

export function AofCellPanel({
  cls,
  spot,
  a,
  b,
  labelA,
  labelB,
}: {
  cls: number | null;
  /** The spot's name, the title when no class is shown. */
  spot: string;
  a: AofNode;
  b: AofNode | null;
  labelA: string;
  labelB: string | null;
}) {
  const t = useDict().admin.aof;
  const fmt = useAofFormat();
  const handA = cls === null ? null : a.hands[cls];
  const handB = cls === null || !b ? null : b.hands[cls];
  const pick = (hand: AofHand | null, read: (hand: AofHand) => number | null) => (hand ? read(hand) : null);
  const lines: Line[] =
    cls === null
      ? [
          { key: "jam", label: t.allIn, kind: "share", a: jamShare(a), b: b ? jamShare(b) : null },
          { key: "reach", label: t.reach, title: t.reachTitle, kind: "share", a: a.reach, b: b?.reach ?? null },
          { key: "ev", label: t.spotEv, title: t.spotEvTitle, kind: "bb", a: spotEv(a), b: b ? spotEv(b) : null },
        ]
      : [
          { key: "freq", label: t.allIn, kind: "share", a: pick(handA, (h) => h.freq), b: pick(handB, (h) => h.freq) },
          { key: "evJ", label: t.evAllIn, kind: "bb", a: pick(handA, (h) => h.evJ), b: pick(handB, (h) => h.evJ) },
          { key: "evF", label: t.evFold, kind: "bb", a: pick(handA, (h) => h.evF), b: pick(handB, (h) => h.evF) },
          {
            key: "diff",
            label: t.allInMinusFold,
            kind: "bb",
            a: pick(handA, (h) => h.evJ - h.evF),
            b: pick(handB, (h) => h.evJ - h.evF),
          },
          { key: "bonus", label: t.bonus, kind: "bonus", a: pick(handA, (h) => h.bonusJ), b: pick(handB, (h) => h.bonusJ) },
        ];
  // The bonus line only where a table set has one.
  const shown = lines.filter((line) => line.key !== "bonus" || line.a !== null || line.b !== null);
  const value = (line: Line, v: number | null) =>
    line.kind === "share" ? (
      v === null ? <span className={styles.none}>—</span> : fmt.share(v)
    ) : line.kind === "bonus" ? (
      <Signed value={v} digits={3} text={fmt.bbFine} />
    ) : (
      <Signed value={v} digits={2} text={fmt.bb} />
    );
  const delta = (line: Line) => {
    if (line.a === null || line.b === null) return <span className={styles.none}>—</span>;
    const d = line.a - line.b;
    return line.kind === "share" ? (
      <Signed value={d} digits={3} text={fmt.shareDelta} />
    ) : line.kind === "bonus" ? (
      <Signed value={d} digits={3} text={fmt.bbFine} />
    ) : (
      <Signed value={d} digits={2} text={fmt.bb} />
    );
  };

  return (
    <aside className={styles.cellPanel} aria-live="polite">
      <p className={styles.cellTitle}>{cls === null ? spot : CLASS_NAMES[cls]}</p>
      <table className={styles.facts}>
        {b ? (
          <thead>
            <tr>
              <td />
              <th scope="col" title={labelA}>
                <span className={styles.factHead}>{labelA}</span>
              </th>
              <th scope="col" title={labelB ?? undefined}>
                <span className={styles.factHead}>{labelB}</span>
              </th>
              <th scope="col">{t.delta}</th>
            </tr>
          </thead>
        ) : null}
        <tbody>
          {shown.map((line) => (
            <tr key={line.key}>
              <th scope="row" title={line.title}>
                {line.label}
              </th>
              <td>{value(line, line.a)}</td>
              {b ? <td>{value(line, line.b)}</td> : null}
              {b ? <td>{delta(line)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </aside>
  );
}
