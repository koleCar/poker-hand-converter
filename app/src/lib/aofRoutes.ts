/**
 * (AoF tracker, docs/AOF-TRACKER.md §8) The routes only an account with All-in
 * or Fold access may open: the AoF tracker. Access is an admin, or a Pro
 * account an admin approved, while it has Pro (`20271206120000_aof_access.sql`);
 * whether the account signed in now has it is the app's kept profile
 * (`account_aof_allowed`, `useAofAccess`); signed out never has it. For anyone
 * else such a route is not in the sidebar or the palette and the shell shows
 * the default screen in its place. The `aof_*` commands refuse anyone else on
 * their own. Pure, so the tests run it (`tests/test/appAofRoutes.test.ts`).
 */
import type { Route } from "./router";

/** The routes behind AoF access. */
export const AOF_ROUTES: ReadonlySet<Route> = new Set<Route>(["aof"]);

/** Whether `route` may be opened (`aof`: the kept answer; `null`, not known yet, is no). */
export function routeAllowed(route: Route, aof: boolean | null): boolean {
  return aof === true || !AOF_ROUTES.has(route);
}

/** The screens this account may open, in their order. */
export function allowedScreens<S extends Route>(screens: readonly S[], aof: boolean | null): S[] {
  return screens.filter((screen) => routeAllowed(screen, aof));
}
