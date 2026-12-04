/** The two-sided 95% normal quantile, as the web has always used it. */
export const WILSON_Z = 1.959964;
/** The opacity of a value with (almost) no sample. */
export const OPACITY_FLOOR = 0.6;
/** The largest `sample.min` a definition may have (`compileStats` and `rail_config` refuse more). */
export const MAX_SAMPLE_MIN = 1_000_000_000;

export type Reliability = "insufficient" | "low" | "ok";

/** A rate's interval, in percentage points. */
export interface RateInterval {
  low: number;
  high: number;
}

/**
 * The 95% Wilson score interval of `made` out of `opportunities`, in
 * percentage points; null unless `opportunities > 0` and
 * `0 <= made <= opportunities`.
 */
export function wilson(made: number, opportunities: number): RateInterval | null {
  const n = opportunities;
  if (!Number.isFinite(made) || !Number.isFinite(n) || !(n > 0) || made < 0 || made > n) return null;
  const z2 = WILSON_Z * WILSON_Z;
  const centre = made + z2 / 2;
  const spread = WILSON_Z * Math.sqrt((made * (n - made)) / n + z2 / 4);
  const denominator = n + z2;
  let low = made === 0 ? 0 : ((centre - spread) * 100) / denominator;
  let high = made === n ? 100 : ((centre + spread) * 100) / denominator;
  // Only for absurd inputs (n near 1e306, where `* 100` overflows).
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  if (low < 0) low = 0;
  if (high > 100) high = 100;
  return { low, high };
}

/** The level and opacity of a value over `sample`, for a definition's `min`. */
export function sampleReliability(sample: number | null, min: number): { level: Reliability; opacity: number } {
  if (min === 0) return { level: "ok", opacity: 1 };
  if (sample === null || !(sample > 0)) return { level: "insufficient", opacity: OPACITY_FLOOR };
  if (!(sample < min)) return { level: "ok", opacity: 1 };
  return {
    level: sample * 4 < min ? "insufficient" : "low",
    opacity: OPACITY_FLOOR + 0.4 * Math.sqrt(sample / min),
  };
}
