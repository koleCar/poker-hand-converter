"use client";

/**
 * (AoF tracker AT7) The AoF screen's frame (design AT-B, AT-States): the
 * section's tabs (Tables, then the lenses), the tracker's header (the tabs,
 * the sample, 4-max | 3-handed, the stake menu with
 * the equilibrium tables as its last item, the keyboard sheet's button), the
 * keyboard sheet. The states before the tracker (no AoF hands yet, no table
 * for the stake) are each surface's own.
 */
import { useTrackerStrings } from "./strings";
import styles from "./tracker.module.css";
import { stakeTier, TABS, type Lens, type StakeChoice, type Tab } from "./model";
import { seatsOf, type TableSize } from "./spots";

/** The section's tabs: Tables (the web's /admin/aof), then the tracker's Pool, Adjust and Me. */
export function SectionTabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const t = useTrackerStrings();
  return (
    <div className={styles.tabs} role="tablist" aria-label={t.lensLabel}>
      {TABS.map((id) => (
        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
          {id === "tables" ? t.tablesTab : t.lenses[id]}
        </button>
      ))}
    </div>
  );
}

interface HeaderProps {
  lens: Lens;
  onTab: (tab: Tab) => void;
  meta: string | null;
  size: TableSize;
  onSize: (size: TableSize) => void;
  stakes: readonly StakeChoice[];
  stake: StakeChoice;
  menu: boolean;
  onMenu: (open: boolean) => void;
  onStake: (key: string) => void;
  /** The stake menu's last item (the app's kept tables); none: no item. */
  onManage?: () => void;
  sheet: boolean;
  onSheet: (open: boolean) => void;
}

export function Header(props: HeaderProps) {
  const { lens, onTab, meta, size, onSize, stakes, stake, menu, onMenu, onStake, onManage, sheet, onSheet } = props;
  const t = useTrackerStrings();
  // The tier of the table each stake uses, not Settings' tier (that one is the rakeback's).
  const label = (choice: StakeChoice) => {
    const tier = stakeTier(choice, size);
    return tier !== null ? t.stakeTier(choice.label, tier) : choice.label;
  };
  return (
    <div className={styles.head}>
      <SectionTabs tab={lens} onTab={onTab} />
      <span className={styles.hint} title={t.lensKeys}>
        <kbd className={styles.key}>[</kbd> <kbd className={styles.key}>]</kbd>
      </span>
      <span className={styles.spacer} />
      {meta !== null ? <span className={styles.meta}>{meta}</span> : null}
      <div className={styles.seg} role="group" aria-label={t.sizeLabel}>
        {([4, 3] as const).map((z) => (
          <button
            key={z}
            type="button"
            aria-pressed={size === z}
            aria-disabled={stake.bySize[z] === 0 ? true : undefined}
            onClick={() => (stake.bySize[z] === 0 ? undefined : onSize(z))}
          >
            {z === 4 ? t.sizes.four : t.sizes.three}
          </button>
        ))}
      </div>
      <div className={styles.dropdown}>
        <button
          type="button"
          className={styles.select}
          aria-label={t.stakeLabel}
          aria-haspopup="menu"
          aria-expanded={menu}
          onClick={() => {
            onSheet(false);
            onMenu(!menu);
          }}
        >
          <span>{label(stake)}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
        {menu ? (
          <div className={styles.menu} role="menu" aria-label={t.stakeLabel}>
            {stakes.map((choice) => {
              const table = choice.tables[size] || choice.tables[4] || choice.tables[3];
              return (
                <button
                  key={choice.key}
                  type="button"
                  role="menuitemradio"
                  aria-checked={choice.key === stake.key}
                  className={styles.menuItem}
                  onClick={() => onStake(choice.key)}
                >
                  {choice.label}
                  <span className={table ? undefined : styles.warn}>
                    {table ? t.stakeHands(choice.hands, stakeTier(choice, size)) : t.stakeNoTable(choice.hands)}
                  </span>
                </button>
              );
            })}
            {onManage ? (
              <>
                <span className={styles.menuSep} role="separator" />
                <button type="button" role="menuitem" className={styles.menuItem} onClick={onManage}>
                  {t.manage}
                </button>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      <button
        type="button"
        className={styles.help}
        aria-label={t.keys}
        title={t.keysTitle}
        aria-expanded={sheet}
        onClick={() => {
          onMenu(false);
          onSheet(!sheet);
        }}
      >
        ?
      </button>
    </div>
  );
}

/** The keyboard sheet (`?`). */
export function KeySheet({ size }: { size: TableSize }) {
  const t = useTrackerStrings().sheet;
  const seats = seatsOf(size);
  const rows: { keys: string[]; label: string }[] = [
    { keys: ["[", "]"], label: t.lens },
    { keys: ["0"], label: t.all },
    { keys: [`1–${size}`], label: t.seats(seats.join(" · ")) },
    { keys: ["←", "↑", "→", "↓"], label: t.move },
    { keys: ["F", "A", "⌫"], label: t.line },
    { keys: ["T", "S"], label: t.against },
    { keys: ["Esc"], label: t.escape(seats[0] ?? "") },
    { keys: ["?"], label: t.list },
  ];
  return (
    <div className={styles.sheet} role="dialog" aria-label={useTrackerStrings().keys}>
      {rows.map((row) => (
        <div key={row.label} className={styles.sheetRow}>
          <span className={styles.sheetKeys}>
            {row.keys.map((k) => (
              <kbd key={k} className={styles.key}>
                {k}
              </kbd>
            ))}
          </span>
          <span>{row.label}</span>
        </div>
      ))}
    </div>
  );
}
