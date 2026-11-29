/**
 * A row of the Trainer's settings sheet: a label and its choices as chips
 * (one click, no dropdown to open). A row's longer explanation sits behind
 * an ⓘ beside its label, shown on hover or focus (#423).
 */

"use client";

import { Icon } from "@rail/ui/icon/Icon";
import styles from "./trainer.module.css";

export interface ChipsProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (value: T) => void;
  /** What the chosen value does, in the ⓘ's hover box beside the label. */
  info?: string;
}

export function Chips<T extends string>({ label, value, options, onChange, info }: ChipsProps<T>) {
  return (
    <div className={styles.field} role="radiogroup" aria-label={label}>
      <span className={styles.fieldLabel}>
        {label}
        {info ? (
          <span className={styles.infoTip}>
            <button type="button" className={styles.infoButton} aria-label={info}>
              <Icon name="info" />
            </button>
            <span className={styles.infoBox} role="tooltip">
              {info}
            </span>
          </span>
        ) : null}
      </span>
      <span className={styles.chips}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            className={styles.chip}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </span>
    </div>
  );
}
