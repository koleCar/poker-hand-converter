import { useT } from "../../i18n";
import { go } from "../../lib/router";
import { LockGlyph, Segmented } from "../door";
import styles from "./nodelock.module.css";

export type SolverTab = "library" | "mine" | "custom";

/**
 * The switch between the library (the clean solve), My nodelocks and the
 * Custom solver (`docs/CUSTOM-SOLVER.md`), at the start of the library's top
 * row in all three (SV-A): the library's own joined pill. Each side goes back
 * to where it was left; a spinner on the tab whose solve is running.
 */
export function SolverTabs({
  tab,
  libraryParam,
  locksParam,
  customParam,
  solving,
}: {
  tab: SolverTab;
  libraryParam: string | null;
  locksParam: string;
  customParam: string;
  /** The tab whose solve is running, if any. */
  solving: "mine" | "custom" | null;
}) {
  const t = useT().nodelock;
  const spinner = (side: "mine" | "custom") =>
    solving === side ? <span className={styles.tabSpinner} role="img" aria-label={t.sidebarSolving} /> : null;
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
      ]}
      onChange={(side) => go("solver", side === "mine" ? locksParam : side === "custom" ? customParam : libraryParam)}
    />
  );
}
