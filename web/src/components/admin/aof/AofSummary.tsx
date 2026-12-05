"use client";

/**
 * The table set's slim summary: each seat's win rate, their average (one
 * player's over every seat), and what rake, bonuses and rakeback do to it,
 * all per player in bb/100. Rake, bonus and rakeback show only where a table
 * set has them. In a comparison, a row per table set and their difference.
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
}

const mean = (values: readonly number[]) => (values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

/** The average of a per-seat figure over the table set's seats; null when the document has none. */
function seatMean(set: AofTableSet, read: (summary: NonNullable<AofTableSet["summary"]>) => Readonly<Record<string, number>> | null) {
  const figure = set.summary ? read(set.summary) : null;
  return figure ? mean(set.positions.map((position) => figure[position] ?? 0)) : null;
}

const anyNonZero = (figure: Readonly<Record<string, number>> | null | undefined) =>
  !!figure && Object.values(figure).some((value) => value !== 0);

export function AofSummary({ a, b }: { a: AofTableSet; b: AofTableSet | null }) {
  const t = useDict().admin.aof;
  const fmt = useAofFormat();
  const sets = b ? [a, b] : [a];
  const columns: Column[] = [
    ...a.positions.map((position) => ({
      key: position,
      label: position,
      value: (set: AofTableSet) => set.summary?.evBb[position] ?? null,
    })),
    { key: "avg", label: t.summary.avg, title: t.summary.avgTitle, value: (set) => seatMean(set, (s) => s.evBb) },
  ];
  if (sets.some((set) => set.rake || (set.summary?.rakeBb ?? 0) > 0)) {
    columns.push({
      key: "rake",
      label: t.summary.rake,
      title: t.summary.rakeTitle,
      value: (set) => (set.summary?.rakeBb == null ? null : -set.summary.rakeBb / set.positions.length),
    });
  }
  if (sets.some((set) => set.bonuses.length > 0 || anyNonZero(set.summary?.bonusBb))) {
    columns.push({ key: "bonus", label: t.summary.bonus, title: t.summary.bonusTitle, value: (set) => seatMean(set, (s) => s.bonusBb) });
  }
  if (sets.some((set) => set.rakeback || anyNonZero(set.summary?.rakebackBb))) {
    columns.push({
      key: "rakeback",
      label: t.summary.rakeback,
      title: t.summary.rakebackTitle,
      value: (set) => seatMean(set, (s) => s.rakebackBb),
    });
  }
  const rows = b
    ? [
        { key: "a", label: a.label, value: (column: Column) => column.value(a) },
        { key: "b", label: b.label, value: (column: Column) => column.value(b) },
        {
          key: "delta",
          label: t.delta,
          value: (column: Column) => {
            const va = column.value(a);
            const vb = column.value(b);
            return va === null || vb === null ? null : va - vb;
          },
        },
      ]
    : [{ key: "a", label: t.summary.unit, value: (column: Column) => column.value(a) }];

  return (
    <div className={styles.figuresWrap}>
      <table className={styles.figures}>
        <thead>
          <tr>
            <td className={styles.figureUnit}>{b ? t.summary.unit : null}</td>
            {columns.map((column) => (
              <th key={column.key} scope="col" title={column.title}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className={row.key === "delta" ? styles.deltaRow : undefined}>
              <th scope="row" className={b ? styles.figureSet : styles.figureUnit} title={row.label}>
                {row.label}
              </th>
              {columns.map((column) => {
                const value = row.value(column);
                return (
                  <td key={column.key}>
                    <Signed value={value === null ? null : value * 100} digits={2} text={fmt.bb} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
