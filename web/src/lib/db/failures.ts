/**
 * The failure corpus.
 *
 * Hands we could not convert are kept on purpose, not logged and forgotten:
 * they are the raw material for the next parser. Recording one is deliberately
 * forgiving — the server truncates over-long fields and skips malformed records
 * rather than rejecting the batch, because losing a sample we cannot reproduce
 * is worse than storing a slightly lossy one.
 */

import type { ConversionFailure } from "../phf/detect";
import { requireUserId, rpc } from "./client";
import type { RecordFailuresResult } from "./types";

/** Server-side cap per call. */
const MAX_FAILURES_PER_REQUEST = 200;

/**
 * Records conversion failures, deduping on `fingerprint`.
 *
 * Re-uploading the same unsupported file bumps an occurrence counter instead of
 * creating another row, so `occurrences` is a real popularity signal for
 * "which format hurts most". Never throws for an individual bad record; check
 * `result.errors` for transport-level problems and `result.skipped` for records
 * the server refused.
 */
export async function recordConversionFailures(
  failures: ConversionFailure[],
): Promise<RecordFailuresResult> {
  const result: RecordFailuresResult = {
    received: failures.length,
    created: 0,
    updated: 0,
    skipped: 0,
    errors: [],
  };
  if (failures.length === 0) {
    return result;
  }
  // A sample is raw text somebody uploaded, so it is stored against the account
  // that submitted it and a guest contributes nothing.
  await requireUserId("Sign in to contribute samples of hands we cannot convert yet.");

  for (let i = 0; i < failures.length; i += MAX_FAILURES_PER_REQUEST) {
    const batch = failures.slice(i, i + MAX_FAILURES_PER_REQUEST);
    try {
      const payload = await rpc<{ created: number; updated: number; skipped: number }>(
        "record_conversion_failures",
        { p_failures: batch },
      );
      result.created += payload.created ?? 0;
      result.updated += payload.updated ?? 0;
      result.skipped += payload.skipped ?? 0;
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error));
      result.skipped += batch.length;
    }
  }

  return result;
}

