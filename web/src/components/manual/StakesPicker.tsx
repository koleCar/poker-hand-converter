"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useDict } from "../../lib/i18n/client";
import { formatAmount, type Amount, type CurrencyUnit } from "../../lib/phf/types";
import styles from "./manual.module.css";

/** Blinds in major units (dollars, or chips): the stakes people actually play. */
const CASH: Array<[number, number]> = [
  [0.01, 0.02], [0.02, 0.05], [0.05, 0.1], [0.1, 0.2], [0.1, 0.25], [0.25, 0.5], [0.5, 1], [1, 2], [1, 3],
  [2, 4], [2, 5], [3, 6], [5, 10], [10, 20], [25, 50], [50, 100], [100, 200], [200, 400],
];
const CHIP_LEVELS: Array<[number, number]> = [
  [10, 20], [15, 30], [20, 40], [25, 50], [30, 60], [40, 80], [50, 100], [60, 120], [75, 150], [100, 200],
  [125, 250], [150, 300], [200, 400], [250, 500], [300, 600], [400, 800], [500, 1000], [600, 1200],
  [750, 1500], [1000, 2000], [1500, 3000], [2000, 4000], [2500, 5000], [3000, 6000], [5000, 10000],
];

interface Option {
  key: string;
  smallBlind: Amount;
  bigBlind: Amount;
  label: string;
  /** Cash games only: NL50 for $0.25/$0.50. */
  tag: string;
  custom?: boolean;
}

interface StakesPickerProps {
  smallBlind: Amount;
  bigBlind: Amount;
  unit: CurrencyUnit;
  /** Chips (a tournament, or a cash game in chips): levels, no NL tag. */
  chips: boolean;
  onPick: (smallBlind: Amount, bigBlind: Amount) => void;
}

const norm = (text: string) => text.toLowerCase().replace(/[\s$€£,]/g, "");

/** What was typed, read as blinds: "0.5" is a big blind, "1/2" or "1-2" a small and a big blind. */
function typedBlinds(text: string): [number, number] | null {
  const cleaned = text.trim().replace(/[$€£\s]/g, "").replace(/,/g, ".");
  const pair = cleaned.match(/^(\d*\.?\d+)[/-](\d*\.?\d+)$/);
  if (pair) {
    const sb = Number(pair[1]);
    const bb = Number(pair[2]);
    return sb > 0 && bb >= sb ? [sb, bb] : null;
  }
  if (/^\d*\.?\d+$/.test(cleaned)) {
    const bb = Number(cleaned);
    return bb > 0 ? [bb / 2, bb] : null;
  }
  return null;
}

/**
 * The stakes as a list with a search box built in: type "50", "NL50", "0.5"
 * or "1/2" and the list narrows; a big blind (or a pair of blinds) that is not
 * in the list can still be used as typed. Arrow keys move, Enter picks,
 * Escape closes.
 */
export function StakesPicker({ smallBlind, bigBlind, unit, chips, onPick }: StakesPickerProps) {
  const t = useDict().manual.stakes;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const minor = unit.minorUnits;
  const fmt = (amount: Amount) => formatAmount(amount, unit, "minimal", minor === 1);

  const all = useMemo<Option[]>(
    () =>
      (chips ? CHIP_LEVELS : CASH).map(([sb, bb]) => {
        const small = Math.round(sb * minor);
        const big = Math.round(bb * minor);
        return {
          key: `${small}/${big}`,
          smallBlind: small,
          bigBlind: big,
          label: `${formatAmount(small, unit, "minimal", minor === 1)}/${formatAmount(big, unit, "minimal", minor === 1)}`,
          tag: chips ? "" : `NL${Math.round(bb * 100)}`,
        };
      }),
    [chips, minor, unit],
  );

  const options = useMemo<Option[]>(() => {
    const q = norm(query);
    if (!q) return all;
    const typed = typedBlinds(query);
    const matches = all.filter((option) => {
      if (norm(option.label).includes(q) || norm(option.tag).includes(q)) return true;
      if (!typed) return false;
      const [sb, bb] = typed;
      return Math.round(bb * minor) === option.bigBlind && (query.includes("/") || query.includes("-") ? Math.round(sb * minor) === option.smallBlind : true);
    });
    // An exact name ("nl50", "0.25/0.5") goes to the top.
    matches.sort((x, y) => Number(norm(y.tag) === q || norm(y.label) === q) - Number(norm(x.tag) === q || norm(x.label) === q));
    if (typed) {
      const small = Math.round(typed[0] * minor);
      const big = Math.round(typed[1] * minor);
      if (big > 0 && small > 0 && !matches.some((option) => option.smallBlind === small && option.bigBlind === big)) {
        matches.push({ key: `custom-${small}/${big}`, smallBlind: small, bigBlind: big, label: `${fmt(small)}/${fmt(big)}`, tag: "", custom: true });
      }
    }
    return matches;
    // `fmt` only reads `unit` and `minor`, both listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, query, minor, unit]);

  // Opening puts the current stakes under the cursor and the caret in the box.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    const at = all.findIndex((option) => option.smallBlind === smallBlind && option.bigBlind === bigBlind);
    setActive(Math.max(0, at));
    inputRef.current?.focus();
    // Only on opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // The active option stays in view as the arrows move it.
  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, open, listId]);

  const pick = (option: Option | undefined) => {
    if (!option) return;
    onPick(option.smallBlind, option.bigBlind);
    setOpen(false);
  };

  const onKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") setActive((i) => Math.min(options.length - 1, i + 1));
    else if (event.key === "ArrowUp") setActive((i) => Math.max(0, i - 1));
    else if (event.key === "Enter") pick(options[active]);
    else if (event.key === "Escape") setOpen(false);
    else return;
    event.preventDefault();
  };

  return (
    <div className={styles.stakes} ref={boxRef}>
      <button
        type="button"
        className={`btn btn--sm ${styles.stakesBtn}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
      >
        <span className={styles.stakesLabel}>{t.label}</span>
        <strong>{`${fmt(smallBlind)}/${fmt(bigBlind)}`}</strong>
        <span aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div className={styles.stakesPop}>
          <input
            ref={inputRef}
            type="text"
            inputMode="decimal"
            className={styles.stakesSearch}
            placeholder={t.search}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
            role="combobox"
            aria-label={t.search}
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={options[active] ? `${listId}-${active}` : undefined}
            autoComplete="off"
          />
          <ul className={styles.stakesList} id={listId} role="listbox" aria-label={t.label}>
            {options.length === 0 ? <li className={styles.dim}>{t.none}</li> : null}
            {options.map((option, i) => {
              const current = option.smallBlind === smallBlind && option.bigBlind === bigBlind;
              return (
                <li
                  key={option.key}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={current}
                  className={`${styles.stakesOption} ${i === active ? styles.stakesActive : ""}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => pick(option)}
                >
                  <span>{option.custom ? t.custom(option.label) : option.label}</span>
                  {option.tag ? <span className={styles.dim}>{option.tag}</span> : null}
                  {current ? <span aria-hidden="true">✓</span> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
