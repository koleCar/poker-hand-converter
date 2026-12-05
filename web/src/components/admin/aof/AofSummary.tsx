"use client";

/**
 * The table set's slim summary: each seat's win rate, their average (one
 * player's over every seat), and what pot rake, the fixed fees (GG's real
 * cost in AoF), bonuses and rakeback do to it, all per player in bb/100.
 * Each of those shows only where the table set has it; the fees' parts on
 * hover.
 */

import type { AofTableSet } from "../../../lib/db/aof";
import { useDict } from "../../../lib/i18n/client";
import { useAofFormat } from "./format";
import { Signed } from "./Signed";
import styles from "./aof.module.css";

interface Column {
  key: string;
  label: string;
  title?: string;
  /** Per player per hand (bb); shown per 100 hands. */
  value: (set: AofTableSet) => number | null;
  /** A cell's hover text, where the figure has parts. */
  detail?: (set: AofTableSet) => string | undefined;
}

/** The fixed fees per player per hand (bb), all three. */
const feeTotal = (set: AofTableSet) => (set.fees ? set.fees.rakeBb + set.fees.jackpotBb + set.fees.fortuneBb : 0);

const mean = (values: readonly number[]) => (values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

/** The average of a per-seat figure over the table set's seats; null when the document has none. */
function seatMean(set: AofTableSet, read: (summary: NonNullable<AofTableSet["summary"]>) => Readonly<Record<string, number>> | null) {
  const figure = set.summary ? read(set.summary) : null;
  return figure ? mean(set.positions.map((position) => figure[position] ?? 0)) : null;
}

const anyNonZero = (figure: Readonly<Record<string, number>> | null | undefined) =>
  !!figure && Object.values(figure).some((value) => value !== 0);

export function AofSummary({ set }: { set: AofTableSet }) {
  const t = useDict().admin.aof;
  const fmt = useAofFormat();
  const columns: Column[] = [
    ...set.positions.map((position) => ({
      key: position,
      label: position,
      value: (set: AofTableSet) => set.summary?.evBb[position] ?? null,
    })),
    { key: "avg", label: t.summary.avg, title: t.summary.avgTitle, value: (set) => seatMean(set, (s) => s.evBb) },
  ];
  if (set.rake || (set.summary?.rakeBb ?? 0) > 0) {
    columns.push({
      key: "rake",
      label: t.summary.rake,
      title: t.summary.rakeTitle,
      value: (set) => (set.summary?.rakeBb == null ? null : -set.summary.rakeBb / set.positions.length),
    });
  }
  if (feeTotal(set) > 0) {
    const per100 = (perHand: number) => fmt.bb(-perHand * 100);
    columns.push({
      key: "fees",
      label: t.summary.fees,
      title: t.summary.feesTitle,
      value: (set) => -feeTotal(set),
      detail: (set) =>
        set.fees ? t.summary.feeParts(per100(set.fees.rakeBb), per100(set.fees.jackpotBb), per100(set.fees.fortuneBb)) : undefined,
    });
  }
  if (set.bonuses.length > 0 || anyNonZero(set.summary?.bonusBb)) {
    columns.push({ key: "bonus", label: t.summary.bonus, title: t.summary.bonusTitle, value: (set) => seatMean(set, (s) => s.bonusBb) });
  }
  if (set.rakeback || anyNonZero(set.summary?.rakebackBb)) {
    columns.push({
      key: "rakeback",
      label: t.summary.rakeback,
      title: t.summary.rakebackTitle,
      value: (set) => seatMean(set, (s) => s.rakebackBb),
    });
  }

  return (
    <div className={styles.figuresWrap}>
      <table className={styles.figures}>
        <thead>
          <tr>
            <td className={styles.figureUnit} />
            {columns.map((column) => (
              <th key={column.key} scope="col" title={column.title}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row" className={styles.figureUnit}>
              {t.summary.unit}
            </th>
            {columns.map((column) => {
              const value = column.value(set);
              return (
                <td key={column.key} title={column.detail ? column.detail(set) : undefined}>
                  <Signed value={value === null ? null : value * 100} digits={2} text={fmt.bb} />
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
