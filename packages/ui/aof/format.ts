"use client";

import { useMemo } from "react";
import type { AofStake } from "./document";
import { useUiStrings } from "../i18n";

/** A value as shown at `digits` decimals; -0 and what rounds to zero read as 0. */
export function rounded(value: number, digits: number): number {
  const scale = 10 ** digits;
  const out = Math.round(value * scale) / scale;
  return out === 0 ? 0 : out;
}

export type Tone = "pos" | "neg" | "zero";

/** Green above zero, red below, as the value is shown. */
export function toneOf(value: number, digits: number): Tone {
  const shown = rounded(value, digits);
  return shown > 0 ? "pos" : shown < 0 ? "neg" : "zero";
}

/**
 * The view's numbers in the reader's language (`UiStrings.intlLocale`): amounts in bb and rates in
 * bb/100 (signed, two decimals), totals over many hands (one decimal), shares
 * as percents, counts of hands.
 */
export function useAofFormat() {
  const locale = useUiStrings().intlLocale;
  return useMemo(() => {
    const signed = (digits: number) =>
      new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: "exceptZero" });
    const signed3 = signed(3);
    const signed2 = signed(2);
    const signed1 = signed(1);
    const share = new Intl.NumberFormat(locale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const shareShort = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
    const compact = new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 });
    const count = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
    return {
      /** A count of hands, short: "16.7K", "1.3M". */
      compact: (value: number) => compact.format(value),
      /** A count of hands in full: "16,667". */
      count: (value: number) => count.format(value),
      /** bb, signed, two decimals: "+1.23", "-0.50", "0.00". */
      bb: (value: number) => signed2.format(rounded(value, 2)),
      /** A small part of an EV (a bonus), signed, three decimals: "+0.003". */
      bbFine: (value: number) => signed3.format(rounded(value, 3)),
      /** A total over many hands (bb), signed, one decimal. */
      total: (value: number) => signed1.format(rounded(value, 1)),
      /** A share 0..1, one decimal: "36.0%". */
      share: (value: number) => share.format(value),
      /** A cell's share, whole percents: "37%". */
      shareShort: (value: number) => shareShort.format(value),
      /** A whole amount of money, e.g. a jackpot pool: "$650,000" (no currency: the number). */
      money: (value: number, currency: string | null) =>
        new Intl.NumberFormat(locale, {
          ...(currency ? { style: "currency", currency, currencyDisplay: "narrowSymbol" } : {}),
          maximumFractionDigits: 0,
        }).format(value),
      /** A currency's symbol, "$"; the code where there is none, and "" without a currency. */
      symbol: (currency: string | null) =>
        currency
          ? (new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "narrowSymbol" })
              .formatToParts(0)
              .find((part) => part.type === "currency")?.value ?? currency)
          : "",
      /** Money won or lost, signed, two decimals: "+$1.23", "-$0.50". */
      cash: (value: number, currency: string | null) =>
        new Intl.NumberFormat(locale, {
          ...(currency ? { style: "currency", currency, currencyDisplay: "narrowSymbol" } : {}),
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
          signDisplay: "exceptZero",
        }).format(rounded(value, 2)),
      /** A stake's blinds, cents only where there are any: "$0.50/$1". */
      stake: (stake: AofStake) => {
        const blind = (value: number) =>
          new Intl.NumberFormat(locale, {
            ...(stake.currency ? { style: "currency", currency: stake.currency, currencyDisplay: "narrowSymbol" } : {}),
            minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
            maximumFractionDigits: 2,
          }).format(value);
        return `${blind(stake.sb)}/${blind(stake.bb)}`;
      },
    };
  }, [locale]);
}

export type AofFormat = ReturnType<typeof useAofFormat>;
