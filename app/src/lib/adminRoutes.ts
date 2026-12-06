/**
 * (AoF tracker, docs/AOF-TRACKER.md §8) The routes only an admin may open:
 * the All-in or Fold tracker. Whether the account signed in now is one is the
 * app's kept profile (`account_admin`, `useAdmin`); signed out is never one.
 * For anyone else such a route is not in the sidebar or the palette and the
 * shell shows the default screen in its place. The `aof_*` commands refuse
 * anyone else on their own. Pure, so the tests run it
 * (`tests/test/appAdminRoutes.test.ts`).
 */
import type { Route } from "./router";

/** The admin-only routes. */
export const ADMIN_ROUTES: ReadonlySet<Route> = new Set<Route>(["aof"]);

/** Whether `route` may be opened (`admin`: the kept answer; `null`, not known yet, is no). */
export function routeAllowed(route: Route, admin: boolean | null): boolean {
  return admin === true || !ADMIN_ROUTES.has(route);
}

/** The screens this account may open, in their order. */
export function allowedScreens<S extends Route>(screens: readonly S[], admin: boolean | null): S[] {
  return screens.filter((screen) => routeAllowed(screen, admin));
}
