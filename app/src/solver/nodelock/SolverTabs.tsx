import { useT } from "../../i18n";
import { go } from "../../lib/router";
import { LockGlyph, Segmented } from "../door";
import styles from "./nodelock.module.css";

export type SolverTab = "library" | "mine" | "custom" | "multiway";

/**
 * The switch between the library (the clean solve), My nodelocks and the
 * Custom solver (`docs/CUSTOM-SOLVER.md`), at the start of the library's top
 * row in all three (SV-A): the library's own joined pill. Each side goes back
 * to where it was left; a spinner on the tab whose solve is running.
 *
 * The fourth, Multiway (`docs/MULTIWAY.md` §5 M5), shows only when
 * `multiwayShown` (`multiwayTabShown`: the Library's line ends three-way, a
 * multiway solve runs, saved ones exist, or it is the tab open).
 */
export function SolverTabs({
  tab,
  libraryParam,
  locksParam,
  customParam,
  multiwayParam,
  multiwayShown,
  solving,
}: {
  tab: SolverTab;
  libraryParam: string | null;
  locksParam: string;
  customParam: string;
  multiwayParam: string;
  multiwayShown: boolean;
  /** The tab whose solve is running, if any. */
  solving: "mine" | "custom" | "multiway" | null;
}) {
  const t = useT().nodelock;
  const spinner = (side: "mine" | "custom" | "multiway") =>
    solving === side ? (
      <span className={styles.tabSpinner} role="img" aria-label={side === "multiway" ? t.multiway.tabSolving : side === "custom" ? t.customSolver.sidebarSolving : t.sidebarSolving} />
    ) : null;
  return (
    <Segmented
      tabs
      label={t.tabsLabel}
      value={tab}
      options={[
        { value: "library", label: t.library, title: t.libraryHint },
        {
          value: "mine",
          title: t.mineHint,
          label: (
            <>
              <LockGlyph />
              {t.mine}
              {spinner("mine")}
            </>
          ),
        },
        {
          value: "custom",
          title: t.customSolver.tabHint,
          label: (
            <>
              {t.customSolver.tab}
              {spinner("custom")}
            </>
          ),
        },
        ...(multiwayShown
          ? [
              {
                value: "multiway" as const,
                title: t.multiway.tabHint,
                label: (
                  <>
                    <span className={styles.tabThree} aria-hidden="true">
                      3
                    </span>
                    {t.multiway.tab}
                    {spinner("multiway")}
                  </>
                ),
              },
            ]
          : []),
      ]}
      onChange={(side) =>
        go("solver", side === "mine" ? locksParam : side === "custom" ? customParam : side === "multiway" ? multiwayParam : libraryParam)
      }
    />
  );
}
