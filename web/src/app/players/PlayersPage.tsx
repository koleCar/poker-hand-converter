"use client";

import { AppFrame } from "../../components/shell/AppFrame";
import { PlayersTab } from "../../components/players/PlayersTab";

/**
 * Client half of `/players`, a tab of its own as in the desktop app. `live`:
 * hands arriving from the desktop app get their statistics (and, with
 * opponent statistics on, their opponents) derived and the list reads again
 * (Rail R1.10). Part of full reports (Pro, R6.2; the tab's feature in
 * `AppFrame`): locked when the plan lacks them and enforcement is on.
 */
export function PlayersPage() {
  return (
    <AppFrame tab="players" live>
      {({ refreshToken, arrival }) => <PlayersTab refreshToken={refreshToken} arrival={arrival} />}
    </AppFrame>
  );
}
