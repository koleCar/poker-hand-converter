"use client";

import { isTab } from "@rail/ui/reports/ReportsScreen";
import { AppFrame } from "../../components/shell/AppFrame";
import { StatsTab } from "../../components/stats/StatsTab";

/**
 * Client half of `/reports`. See `page.tsx` for why there is no redirect here.
 * `live`: hands arriving from the desktop app re-read the numbers and get
 * their statistics derived without a click (Rail R1.10). `tab`: the
 * breakdown tab the address asked for (`?tab=`), when it is one.
 */
export function ReportsPage({ tab }: { tab: string | null }) {
  return (
    <AppFrame tab="reports" live>
      {({ refreshToken, arrival }) => <StatsTab refreshToken={refreshToken} arrival={arrival} initialTab={isTab(tab) ? tab : undefined} />}
    </AppFrame>
  );
}
