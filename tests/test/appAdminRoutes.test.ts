/**
 * (AoF tracker AT3, docs/AOF-TRACKER.md §8) The All-in or Fold screen is for
 * admins only: it is not in the sidebar or the palette for anyone else, the
 * shell shows the default screen in its place, and Settings shows its group
 * to an admin alone. A signed-out user, and one whose answer is not read yet,
 * is not an admin. The pure gate (`app/src/lib/adminRoutes.ts`) and the
 * places that ask it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ADMIN_ROUTES, allowedScreens, routeAllowed } from "../../app/src/lib/adminRoutes.js";

/** `app/src/lib/router.ts`'s `SCREENS` (that module needs React). */
const SCREENS = ["live", "hands", "reports", "players", "analysis", "solver", "trainer", "hud", "tables", "import", "aof", "settings"] as const;

const APP_SRC = join(__dirname, "../../app/src");
const read = (path: string) => readFileSync(join(APP_SRC, path), "utf8");

describe("AoF tracker: admin-only routes", () => {
  it("lets an admin alone open the AoF screen; every other route is anyone's", () => {
    expect([...ADMIN_ROUTES]).toEqual(["aof"]);
    expect(routeAllowed("aof", true)).toBe(true);
    expect(routeAllowed("aof", false)).toBe(false);
    expect(routeAllowed("aof", null)).toBe(false);
    for (const screen of SCREENS.filter((s) => s !== "aof")) {
      expect(routeAllowed(screen, false), screen).toBe(true);
      expect(routeAllowed(screen, null), screen).toBe(true);
    }
    expect(routeAllowed("setup", false)).toBe(true);
    expect(routeAllowed("refused", false)).toBe(true);
  });

  it("lists the screens in their order, the AoF one for an admin alone", () => {
    expect(allowedScreens(SCREENS, true)).toEqual([...SCREENS]);
    expect(allowedScreens(SCREENS, false)).toEqual(SCREENS.filter((s) => s !== "aof"));
    expect(allowedScreens(SCREENS, null)).toEqual(SCREENS.filter((s) => s !== "aof"));
  });

  it("is asked by the shell, the sidebar, the palette and Settings", () => {
    const app = read("App.tsx");
    expect(app).toMatch(/const route = routeAllowed\(asked, admin\) \? asked : DEFAULT_SCREEN;/);
    expect(app).toMatch(/aof: AofScreen,/);
    expect(app).toMatch(/<Sidebar [^>]*admin=\{admin\}/);
    expect(app).toMatch(/<Palette [^>]*admin=\{admin\}/);
    const sidebar = read("components/Sidebar.tsx");
    expect(sidebar).toMatch(/allowedScreens\(offeredScreens\(SCREENS, tablesOpen\), admin\)/);
    const palette = read("components/Palette.tsx");
    // The list of screens and the Cmd/Ctrl + digit shortcut.
    expect(palette.match(/routeAllowed\(screen, admin\)/g)?.length).toBe(2);
    const settings = read("screens/settings/Settings.tsx");
    expect(settings).toMatch(/\{admin === true && \(\s*<Group id="aof"/);
  });

  it("keeps the first nine screens' Cmd/Ctrl + digit shortcuts where they were", () => {
    const router = read("lib/router.ts");
    expect(router).toContain(`export const SCREENS = ${JSON.stringify(SCREENS).replaceAll(",", ", ")} as const;`);
    expect(SCREENS.indexOf("aof")).toBeGreaterThanOrEqual(9);
    expect(read("components/Palette.tsx")).toMatch(/index < DIGIT_SHORTCUTS \? \{ shortcut:/);
  });
});
