"use client";

import { AppFrame } from "../../../components/shell/AppFrame";
import { TopLeaksTab } from "../../../components/analysis/leaks/TopLeaksTab";

/** Client half of `/analysis/leaks` (Top leaks): the shell, with the Analysis tab selected. */
export function LeaksScreen({ query }: { query: Record<string, string | string[] | undefined> }) {
  return (
    <AppFrame tab="analysis" live="notify">
      {({ refreshToken }) => <TopLeaksTab initialQuery={query} refreshToken={refreshToken} />}
    </AppFrame>
  );
}
