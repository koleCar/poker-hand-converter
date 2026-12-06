/**
 * (AoF tracker AT3, docs/AOF-TRACKER.md §9) Settings, All-in or Fold - for
 * admins only (Settings shows the group to them alone; `aof_settings` and
 * `aof_set_settings` refuse anyone else). Two rows:
 *
 * - the **Ocean Rewards tier** (Fish … Shark, Crab by default), each with
 *   its rakeback share of the rake part of GG's fee (`aof_config`);
 * - the **leaderboard's value**, bb per point (one point per all-in
 *   showdown), 0.02 by default.
 *
 * The tier saves at once; the number when it reads as one in range and the
 * typing pauses. Kept in `settings.json` (`settings::AofSettings`).
 */
import { useEffect, useId, useRef, useState } from "react";

import { useT } from "../../i18n";
import { errorText, ipc, type AofConfig, type AofSettings as Saved } from "../../lib/ipc";
import styles from "./Settings.module.css";

/** A number is saved this long after the last keystroke. */
const SAVE_AFTER_MS = 400;

/** The leaderboard field's text as a value in range, or `null`. */
function parseLeaderboard(text: string, max: number): number | null {
  const value = Number(text.trim().replace(",", "."));
  return text.trim() !== "" && Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

export function AofSettings() {
  const t = useT().settings;
  const ids = { tier: useId(), leaderboard: useId() };
  const [config, setConfig] = useState<AofConfig | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<number | null>(null);

  useEffect(() => {
    let live = true;
    Promise.all([ipc.aofConfig(), ipc.aofSettings()])
      .then(([nextConfig, nextSaved]) => {
        if (!live) return;
        setConfig(nextConfig);
        setSaved(nextSaved);
        setText(String(nextSaved.leaderboardBbPerPoint));
      })
      .catch((e: unknown) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (pending.current !== null) window.clearTimeout(pending.current);
    },
    [],
  );

  const save = (tier: string, leaderboard: number) => {
    setError(null);
    ipc
      .aofSetSettings(tier, leaderboard)
      .then(setSaved)
      .catch((e: unknown) => setError(errorText(e)));
  };

  if (config === null || saved === null) {
    return error !== null ? <p className={styles.error}>{error}</p> : null;
  }

  const max = config.maxLeaderboardBbPerPoint;
  const value = parseLeaderboard(text, max);

  // A number still waiting to be saved goes with the tier.
  const changeTier = (tier: string) => {
    if (pending.current !== null) window.clearTimeout(pending.current);
    pending.current = null;
    setSaved({ ...saved, tier });
    save(tier, value ?? saved.leaderboardBbPerPoint);
  };

  const changeLeaderboard = (next: string) => {
    setText(next);
    if (pending.current !== null) window.clearTimeout(pending.current);
    const parsed = parseLeaderboard(next, max);
    if (parsed === null || parsed === saved.leaderboardBbPerPoint) return;
    pending.current = window.setTimeout(() => {
      pending.current = null;
      save(saved.tier, parsed);
    }, SAVE_AFTER_MS);
  };

  return (
    <div className={styles.card}>
      <div className={`${styles.row} ${styles.rowWide}`} title={t.aof.tierHint}>
        <label htmlFor={ids.tier}>{t.aof.tier}</label>
        <select id={ids.tier} className={styles.input} value={saved.tier} onChange={(e) => changeTier(e.target.value)}>
          {config.tiers.map((tier) => (
            <option key={tier.id} value={tier.id}>
              {t.aof.tierOption(tier.label, tier.rakebackShare)}
            </option>
          ))}
        </select>
      </div>
      <div className={`${styles.row} ${styles.rowWide}`} title={t.aof.leaderboardHint(max)}>
        <span className={styles.value}>
          <label htmlFor={ids.leaderboard}>{t.aof.leaderboard}</label>
          {value === null ? (
            <span className={styles.error}>{t.aof.invalid(max)}</span>
          ) : (
            error !== null && <span className={styles.error}>{error}</span>
          )}
        </span>
        <input
          id={ids.leaderboard}
          className={`${styles.input} ${styles.inputShort} ${styles.mono}`}
          type="text"
          inputMode="decimal"
          size={8}
          value={text}
          aria-invalid={value === null}
          onChange={(e) => changeLeaderboard(e.target.value)}
          onBlur={() => value !== null && setText(String(value))}
        />
      </div>
    </div>
  );
}
