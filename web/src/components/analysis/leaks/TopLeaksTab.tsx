/**
 * Analysis' Top leaks tab (`/analysis/leaks`): the desktop app's
 * (`app/src/screens/analysis/TopLeaks.tsx`, `potKind: "hu"`): the three
 * leaks that cost the most in heads-up pots, the last 30 days of play or all
 * time (`?period=all`). It replaced the full leak finder on 2026-11-30.
 *
 * The app takes the kind of game from its sidebar; the web has none, so the
 * Cash | Tournaments switch sits in the tab row (`?kind=`, `analysisKind.ts`).
 * Web-only too: the sign-in and no-database states, and the plan gate
 * (`AppFrame`, feature `analysis`).
 */

"use client";

import type { GameKind } from "@rail/ui/hands/gameKind";
import { KindSwitch } from "@rail/ui/hands/KindSwitch";
import { Dismissible } from "@rail/ui/notice/Dismissible";
import { useCallback, useEffect, useState } from "react";
import type { TopPeriod } from "../../../lib/analysis/topLeaks";
import { useAuth } from "../../../lib/auth";
import { DATABASE_NOT_CONFIGURED_MESSAGE, isDatabaseConfigured } from "../../../lib/db";
import { useDict } from "../../../lib/i18n/client";
import { paths } from "../../../lib/routes";
import { AnalysisNav } from "../AnalysisNav";
import { useAnalysisRunGeneration } from "../AnalysisRun";
import { rememberKind, useAnalysisKind } from "../analysisKind";
import { TopLeaks } from "./TopLeaks";
import { backFromTopLeaks, parseTopLeaksQuery, topLeaksQuery, type TopLeaksAddress } from "./topLeaksQuery";
import "../../../styles/stats.css";

export function TopLeaksTab({
  initialQuery,
  refreshToken,
}: {
  initialQuery: Record<string, string | string[] | undefined>;
  refreshToken: number;
}) {
  const dict = useDict();
  const auth = useAuth();
  const signedIn = isDatabaseConfigured && auth.isSignedIn;
  const [address, setAddress] = useState<TopLeaksAddress>(() => parseTopLeaksQuery(initialQuery));
  const kinds = useAnalysisKind(address.kind, signedIn, refreshToken);
  const kind = kinds.kind;
  const ran = useAnalysisRunGeneration();

  useEffect(() => {
    if (kind) rememberKind(kind);
  }, [kind]);

  const update = useCallback((patch: Partial<TopLeaksAddress>) => {
    setAddress((current) => {
      const next = { ...current, ...patch };
      window.history.replaceState(window.history.state, "", paths.analysisLeaks(topLeaksQuery(next) || undefined));
      return next;
    });
  }, []);

  const shown: TopLeaksAddress = { period: address.period, kind };
  return (
    <div className="stats">
      <AnalysisNav current="leaks">
        {signedIn ? <KindSwitch kind={kind} counts={kinds.counts} onChange={(next: GameKind) => update({ kind: next })} /> : null}
      </AnalysisNav>
      {!isDatabaseConfigured ? (
        <Dismissible className="notice notice--warn">{DATABASE_NOT_CONFIGURED_MESSAGE}</Dismissible>
      ) : !auth.isSignedIn ? (
        <div className="card stats-empty">
          <h3>{dict.analysis.tab.signInHeading}</h3>
          <p className="muted">{dict.analysis.tab.signInBody}</p>
          <button type="button" className="btn btn--primary" onClick={() => auth.requestSignIn()}>
            {dict.analysis.tab.signIn}
          </button>
        </div>
      ) : kind === null ? null : (
        <TopLeaks
          scopeKey={JSON.stringify({ gameKind: kind })}
          generation={refreshToken + ran}
          backQuery={backFromTopLeaks(shown)}
          period={address.period}
          onPeriod={(period: TopPeriod) => update({ period })}
          potKind="hu"
          heading={false}
          empty={
            <div className="card stats-empty">
              <p className="muted">{dict.analysis.tab.emptyHeading}.</p>
            </div>
          }
        />
      )}
    </div>
  );
}
