"use client";

/**
 * (AoF tracker AT7) A Fortune win entered by hand (design AT-States,
 * "Fortune entry"): the All-In Fortune is paid outside the hand history, so
 * its wins are typed in — the day, the amount in the stake's money, the
 * stake — and listed with a delete each. Me counts the wins entered in place
 * of the expected Fortune once a stake has any.
 */
import { Dialog } from "../../dialog/Dialog";
import { useEffect, useId, useState } from "react";

import { useTrackerStrings } from "./strings";
import { liveDateFormat } from "./live";
import { errorText, type AofTrackerSource } from "./source";
import type { AofFortune } from "./types";
import { money } from "../../hands/format";
import styles from "./tracker.module.css";
import { fixed, parseCents, parseDay, printedDate, signed, todayField } from "./format";
import { currencyOf } from "./MeLens";
import type { StakeChoice } from "./model";

const DAY = liveDateFormat({ dateStyle: "medium" });

interface FortuneProps {
  source: AofTrackerSource;
  stakes: readonly StakeChoice[];
  stake: string;
  /** The current stake's expected Fortune (bb), when known. */
  expectedBb: number | null;
  /** The current stake's currency. */
  currency: string;
  onClose: () => void;
}

export function Fortune({ source, stakes, stake: initial, expectedBb, currency, onClose }: FortuneProps) {
  const t = useTrackerStrings().fortune;
  const ids = { date: useId(), amount: useId(), stake: useId() };
  const [date, setDate] = useState(() => todayField());
  const [amount, setAmount] = useState("");
  const [stake, setStake] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listed, setListed] = useState<{ stake: string; rows: AofFortune[]; version: number } | null>(null);
  const [version, setVersion] = useState(0);
  const unit = currencyOf(stake === initial ? currency : (stake.split(" ")[1] ?? currency));

  useEffect(() => {
    let live = true;
    source.fortuneList(stake).then(
      (rows) => {
        if (live) setListed({ stake, rows, version });
      },
      (e: unknown) => {
        if (live) setError(errorText(e));
      },
    );
    return () => {
      live = false;
    };
  }, [source, stake, version]);

  const save = () => {
    const wonAt = parseDay(date);
    const cents = parseCents(amount);
    if (wonAt === null) return setError(t.invalidDate);
    if (cents === null) return setError(t.invalidAmount);
    setBusy(true);
    setError(null);
    source
      .fortuneAdd(wonAt, cents, stake, null)
      .then(() => onClose())
      .catch((e: unknown) => {
        setError(t.failed(errorText(e)));
        setBusy(false);
      });
  };

  const remove = (row: AofFortune) => {
    setError(null);
    source
      .fortuneDelete(row)
      .then(() => setVersion((v) => v + 1))
      .catch((e: unknown) => setError(t.removeFailed(errorText(e))));
  };

  const rows = listed !== null && listed.stake === stake ? listed.rows : null;
  return (
    <Dialog title={t.title} onClose={busy ? () => undefined : onClose}>
      <p className={styles.note}>{t.sub}</p>
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className={styles.fields}>
          <label className={styles.field} htmlFor={ids.date}>
            <span>{t.date}</span>
            <input id={ids.date} className={styles.input} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <label className={styles.field} htmlFor={ids.amount}>
            <span>{t.amount}</span>
            <span className={styles.money}>
              <span className={styles.note}>{unit.symbol.trim()}</span>
              <input
                id={ids.amount}
                className={styles.input}
                inputMode="decimal"
                autoComplete="off"
                placeholder={fixed(0, 2)}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoFocus
              />
            </span>
          </label>
          {stakes.length > 1 ? (
            <label className={styles.field} htmlFor={ids.stake}>
              <span>{t.stake}</span>
              <select id={ids.stake} className={styles.input} value={stake} onChange={(e) => setStake(e.target.value)}>
                {stakes.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
        {error !== null ? (
          <p className={styles.errorText} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.row}>
          {stake === initial && expectedBb !== null ? <span className={styles.note}>{t.expected(signed(expectedBb, 1))}</span> : null}
          <span className={styles.spacer} />
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={onClose}>
            {t.cancel}
          </button>
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy}>
            {busy ? t.saving : t.save}
          </button>
        </div>
      </form>
      <div className={styles.fortuneList}>
        <h3 className={styles.fortuneHead}>{t.list}</h3>
        {rows === null ? null : rows.length === 0 ? (
          <span className={styles.note}>{t.none}</span>
        ) : (
          rows.map((row) => {
            const day = DAY.format(printedDate(row.wonAt));
            const value = money(currencyOf(row.currency), row.amount);
            return (
              <div key={row.id} className={styles.fortuneRow}>
                <span>{day}</span>
                <span className={`${styles.r} ${styles.pos}`}>{value}</span>
                <button type="button" className="btn btn--ghost btn--sm btn--icon" aria-label={t.remove(value, day)} title={t.remove(value, day)} onClick={() => remove(row)}>
                  ×
                </button>
              </div>
            );
          })
        )}
      </div>
    </Dialog>
  );
}
