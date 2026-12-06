/**
 * (AoF tracker AT7) The AoF screen's frame (design AT-B, AT-States): the
 * section's tabs (Tables, then the lenses), the tracker's header (the tabs,
 * the sample, 4-max | 3-handed, the stake menu with
 * the equilibrium tables as its last item, the keyboard sheet's button), the
 * keyboard sheet, and the states before the tracker: no AoF hands yet (drop
 * or choose PokerCraft downloads), no table for the stake.
 */
import { Icon } from "@rail/ui/icon/Icon";
import { useCallback, useState } from "react";

import { useT } from "../../i18n";
import { errorText, ipc } from "../../lib/ipc";
import { go } from "../../lib/router";
import { useDrop } from "../Import";
import styles from "./Aof.module.css";
import { stakeTier, TABS, type Lens, type StakeChoice, type Tab } from "./model";
import { seatsOf, type TableSize } from "./spots";

/** The section's tabs: Tables (the web's /admin/aof), then the tracker's Pool, Adjust and Me. */
export function SectionTabs({ tab, onTab }: { tab: Tab; onTab: (tab: Tab) => void }) {
  const t = useT().aof;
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
  onManage: () => void;
  sheet: boolean;
  onSheet: (open: boolean) => void;
}

export function Header(props: HeaderProps) {
  const { lens, onTab, meta, size, onSize, stakes, stake, menu, onMenu, onStake, onManage, sheet, onSheet } = props;
  const t = useT().aof;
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
            <span className={styles.menuSep} role="separator" />
            <button type="button" role="menuitem" className={styles.menuItem} onClick={onManage}>
              {t.manage}
            </button>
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
  const t = useT().aof.sheet;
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
    <div className={styles.sheet} role="dialog" aria-label={useT().aof.keys}>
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

/** No AoF hands yet: drop PokerCraft downloads here, or choose them; the import runs on the Import screen. */
export function Empty() {
  const t = useT().aof.empty;
  const [error, setError] = useState<string | null>(null);
  const start = useCallback((paths: string[]) => {
    setError(null);
    ipc
      .manualImportStart(paths)
      .then(() => go("import"))
      .catch((reason: unknown) => setError(errorText(reason)));
  }, []);
  const over = useDrop(start, true);
  const choose = () => {
    ipc
      .pickImportFiles()
      .then((paths) => (paths && paths.length > 0 ? start(paths) : undefined))
      .catch((reason: unknown) => setError(errorText(reason)));
  };
  return (
    <div className={over ? `${styles.empty} ${styles.emptyOver}` : styles.empty}>
      <Icon name="upload" className={styles.emptyIcon} />
      <b>{over ? t.dropping : t.title}</b>
      <span className={styles.note}>{t.note}</span>
      <button type="button" className="btn btn--primary btn--sm" onClick={choose}>
        {t.choose}
      </button>
      {error !== null ? (
        <span className={styles.errorText} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/** The stake has no table at this size: it is solved on the web's /admin/aof and downloads here. */
export function NoTable({ stake, hands, onChecked }: { stake: string; hands: number; onChecked: () => void }) {
  const t = useT().aof.pool;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = () => {
    setError(null);
    ipc.accountOpenWebPage("admin-aof").catch((reason: unknown) => setError(t.openFailed(errorText(reason))));
  };
  const check = () => {
    setBusy(true);
    setError(null);
    ipc
      .aofTablesDownload()
      .catch((reason: unknown) => setError(errorText(reason)))
      .finally(() => {
        setBusy(false);
        onChecked();
      });
  };
  return (
    <div className={`${styles.empty} ${styles.emptySolid}`}>
      <b>{t.noTable(stake)}</b>
      <span className={styles.note}>{t.noTableNote(hands)}</span>
      <div className={styles.row}>
        <button type="button" className="btn btn--primary btn--sm" onClick={open}>
          {t.openAdmin}
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={check}>
          {busy ? t.checking : t.checkAgain}
        </button>
      </div>
      {error !== null ? (
        <span className={styles.errorText} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
