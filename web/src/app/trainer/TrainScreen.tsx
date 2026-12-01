"use client";

import { AppFrame } from "../../components/shell/AppFrame";
import { TrainTab } from "../../components/analysis/train/TrainTab";

/** Client half of `/trainer`: the shell with the Trainer tab lit, behind the Analysis plan gate as before (`AppFrame`). */
export function TrainScreen({ query }: { query: Record<string, string | string[] | undefined> }) {
  return <AppFrame tab="trainer">{() => <TrainTab initialQuery={query} />}</AppFrame>;
}
