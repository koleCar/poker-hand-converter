import { lazy, Suspense, useEffect, type JSX } from "react";

import styles from "./App.module.css";
import { Palette } from "./components/Palette";
import { FeedbackHost } from "./components/Feedback";
import { ProLockView } from "./components/ProLock";
import { ROUTE_FEATURE, ROUTE_LINE, useEntitlements } from "./lib/useEntitlements";
import { useLocale } from "./i18n";
import { Sidebar } from "./components/Sidebar";
import { StateMessage } from "./components/StateMessage";
import { useT } from "./i18n";
import { routeAllowed } from "./lib/aofRoutes";
import { screenHiddenDuringPlay } from "./lib/duringPlay";
import { onOpenPlayer } from "./lib/ipc";
import { DEFAULT_SCREEN, go, REFUSED, SETUP, useRoute, type Route } from "./lib/router";
import { useAofAccess } from "./lib/useAofAccess";
import { FirstRun } from "./screens/FirstRun";
import { Hands } from "./screens/Hands";
import { Hud } from "./screens/Hud";
import { Import } from "./screens/Import";
import { Players } from "./screens/Players";
import { Refused } from "./screens/Refused";
import { playerParam } from "./screens/players/param";
import { Reports } from "./screens/Reports";
import { Settings } from "./screens/settings/Settings";
import { Tables } from "./screens/Tables";
import { Live } from "./screens/Live";
import { useTablesOpen } from "./lib/useTablesOpen";

// (R5.4) The analysis screens are loaded when first opened: their code (the
// shared review and charts screens) stays out of the window's first load.
const Analysis = lazy(() => import("./screens/Analysis").then((m) => ({ default: m.Analysis })));

function AnalysisScreen() {
  const t = useT();
  return (
    <Suspense fallback={<StateMessage kind="loading">{t.analysis.loading}</StateMessage>}>
      <Analysis />
    </Suspense>
  );
}

// The Solver library (the web's, in place) loads when the tab is first opened too.
const Solver = lazy(() => import("./screens/Solver").then((m) => ({ default: m.Solver })));

function SolverScreen() {
  const t = useT();
  return (
    <Suspense fallback={<StateMessage kind="loading">{t.analysis.loading}</StateMessage>}>
      <Solver />
    </Suspense>
  );
}

// The Trainer (the web's, in place) loads when the tab is first opened too.
const Trainer = lazy(() => import("./screens/Trainer").then((m) => ({ default: m.Trainer })));

function TrainerScreen() {
  const t = useT();
  return (
    <Suspense fallback={<StateMessage kind="loading">{t.analysis.loading}</StateMessage>}>
      <Trainer />
    </Suspense>
  );
}

// (AoF tracker) The All-in or Fold tracker, for accounts with AoF access only, loads when first opened too.
const Aof = lazy(() => import("./screens/Aof").then((m) => ({ default: m.Aof })));

function AofScreen() {
  const t = useT();
  return (
    <Suspense fallback={<StateMessage kind="loading">{t.aof.loading}</StateMessage>}>
      <Aof />
    </Suspense>
  );
}

const SCREEN_COMPONENTS: Record<Route, () => JSX.Element> = {
  live: Live,
  hands: Hands,
  reports: Reports,
  players: Players,
  analysis: AnalysisScreen,
  solver: SolverScreen,
  trainer: TrainerScreen,
  hud: Hud,
  tables: Tables,
  import: Import,
  aof: AofScreen,
  settings: Settings,
  [SETUP]: FirstRun,
  [REFUSED]: Refused,
};

export function App() {
  const asked = useRoute();
  // (AoF tracker) An AoF route opened by an account without AoF access (or before the
  // kept answer is read) shows the default screen in its place.
  const aof = useAofAccess();
  const route = routeAllowed(asked, aof) ? asked : DEFAULT_SCREEN;
  const locale = useLocale();
  const t = useT();
  // A10: while a poker table is open, a screen that helps with play is not shown.
  const tablesOpen = useTablesOpen();
  // (R3.8) "Open in Rail" from the HUD popup: the player's profile.
  useEffect(() => onOpenPlayer((player) => go("players", playerParam(player.site, player.name))), []);
  // (R6.4) A Pro screen the plan holds back shows its lock instead.
  const plan = useEntitlements();
  const feature = ROUTE_FEATURE[route];
  const line = ROUTE_LINE[route];
  const lock =
    feature !== undefined && plan.status !== null && plan.locked(feature) ? (
      <ProLockView
        feature={feature}
        status={plan.status}
        onSignIn={plan.signIn}
        onUpgrade={plan.upgrade}
        onCheck={plan.checkNow}
        checking={plan.checking}
        line={line ? t.plan.screens[line] : undefined}
      />
    ) : null;
  const Current = SCREEN_COMPONENTS[route];
  return (
    <div className={styles.shell}>
      {/* The first-run screen and the refused hands belong to Settings (where they are reached). */}
      {/* A10 (R3.10): the sidebar and the palette leave out a screen that helps with play while a table is open. */}
      <Sidebar current={route === SETUP || route === REFUSED ? "settings" : route} tablesOpen={tablesOpen} aof={aof} />
      {/* Another screen (a click, Cmd/Ctrl + 1-9, the palette) fades in on a
          fresh <main> at its top (`.rail-fade`, opacity only, skipped under
          reduced motion); one that reads first shows its loader. */}
      <main key={route} className={`${styles.main} rail-fade`}>
        {/* A new language mounts the screen again: every number and date
            on it is formatted in that language (`i18n/format.ts`). */}
        {screenHiddenDuringPlay(route, tablesOpen) ? (
          <StateMessage kind="empty">{t.duringPlay.hidden}</StateMessage>
        ) : (
          (lock ?? <Current key={locale} />)
        )}
      </main>
      <Palette tablesOpen={tablesOpen} aof={aof} />
      <FeedbackHost />
    </div>
  );
}
