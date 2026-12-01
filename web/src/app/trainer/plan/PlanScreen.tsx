"use client";

import { AppFrame } from "../../../components/shell/AppFrame";
import { PlanTab } from "../../../components/analysis/plan/PlanTab";

/** Client half of `/trainer/plan`: the shell, with the Trainer tab lit. */
export function PlanScreen() {
  return <AppFrame tab="trainer" live="notify">{({ refreshToken }) => <PlanTab refreshToken={refreshToken} />}</AppFrame>;
}
