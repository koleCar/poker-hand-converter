/**
 * A leak's trend as a word and a glyph, never colour alone: Top leaks' was /
 * now and the study plan's retrospective.
 */

"use client";

import type { Trend } from "../../../lib/analysis/leaks";
import { useDict } from "../../../lib/i18n/client";
import styles from "./leaks.module.css";

const TREND_GLYPH: Record<Trend, string> = {
  better: "▲",
  "leaning-better": "△",
  steady: "–",
  "leaning-worse": "▽",
  worse: "▼",
  "too-few": "·",
};

export function TrendTag({ trend }: { trend: Trend }) {
  const t = useDict().analysis.summary;
  const tone =
    trend === "better" || trend === "leaning-better"
      ? styles.better
      : trend === "worse" || trend === "leaning-worse"
        ? styles.worse
        : styles.neutral;
  return (
    <span className={`${styles.trendWord} ${tone}`}>
      <span aria-hidden="true">{TREND_GLYPH[trend]}</span>
      {t.trends[trend]}
    </span>
  );
}
