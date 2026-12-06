/**
 * (AoF tracker AT7) The AoF screen's numbers, in the window's language
 * (`i18n/format.ts`: Croatian groups thousands with a dot and writes a
 * decimal comma). Results are signed (`+1.4`, `−0.18`, zero unsigned) and
 * coloured by their sign; shares are percentages; rates are bb/100. Pure, so
 * the tests run it (`tests/test/appAof.test.ts`).
 */
import { liveNumberFormat, type LiveNumberFormat } from "../../i18n/format";

const SIGNED = new Map<number, LiveNumberFormat>();
const FIXED = new Map<number, LiveNumberFormat>();

function signedFormat(digits: number): LiveNumberFormat {
  let format = SIGNED.get(digits);
  if (!format) {
    format = liveNumberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: "exceptZero" });
    SIGNED.set(digits, format);
  }
  return format;
}

function fixedFormat(digits: number): LiveNumberFormat {
  let format = FIXED.get(digits);
  if (!format) {
    format = liveNumberFormat({ minimumFractionDigits: digits, maximumFractionDigits: digits });
    FIXED.set(digits, format);
  }
  return format;
}

/** The figure when there is none. */
export const NONE = "—";

/** Rounded to `digits`, so a figure that prints as zero is zero. */
function rounded(value: number, digits: number): number {
  const f = 10 ** digits;
  const r = Math.round(value * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

/** `+1.4`, `−0.18`, `0.00`; {@link NONE} for `null`. */
export function signed(value: number | null | undefined, digits: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NONE;
  return signedFormat(digits).format(rounded(value, digits));
}

/** `12.5`, without a sign. */
export function fixed(value: number | null | undefined, digits: number): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NONE;
  return fixedFormat(digits).format(rounded(value, digits));
}

/** Money (cents) with its cents always, unsigned: `$12.00`, `$0.50`. */
export function cents(symbol: string, amount: number): string {
  const text = `${symbol}${fixed(Math.abs(amount) / 100, 2)}`;
  return amount < 0 ? `-${text}` : text;
}

/** Money (cents) with its cents always, signed as {@link signed} signs: `+$12.00`, `-$0.50`, `$0.00`. */
export function signedCents(symbol: string, amount: number): string {
  const text = signed(amount / 100, 2);
  const sign = /^[+\-\u2212]/.test(text) ? text.charAt(0) : "";
  return `${sign}${symbol}${text.slice(sign.length)}`;
}

/** A share (0..1) as `47%` or `47.1%`. */
export function pct(share: number | null | undefined, digits = 0): string {
  if (share === null || share === undefined || !Number.isFinite(share)) return NONE;
  return `${fixed(share * 100, digits)}%`;
}

/** A gap between two shares in percentage points: `+19.3`. */
export function points(gap: number | null | undefined, digits = 1): string {
  return gap === null || gap === undefined ? NONE : signed(gap * 100, digits);
}

/** A count: `1,204` / `1.204`. */
export function count(value: number): string {
  return fixedFormat(0).format(value);
}

export type Tone = "up" | "down" | "flat";

/** A figure's colour by its sign, as printed at `digits`. */
export function tone(value: number | null | undefined, digits: number): Tone {
  if (value === null || value === undefined || !Number.isFinite(value)) return "flat";
  const r = rounded(value, digits);
  return r > 0 ? "up" : r < 0 ? "down" : "flat";
}

/** Bb per 100 hands; `null` without hands. */
export function per100(bb: number, hands: number): number | null {
  return hands > 0 ? (100 * bb) / hands : null;
}

/**
 * A time as the hand history printed it: the store keeps it as that wall
 * clock in milliseconds (`aof_hands.played_at`), so it is read in UTC.
 */
export function printedTime(ms: number | null): string {
  if (ms === null) return "";
  const d = new Date(ms);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** The printed time as a local `Date` with the same wall clock (for `Intl` date formats). */
export function printedDate(ms: number): Date {
  const d = new Date(ms);
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds());
}

/** A local date (a day picked in a form) as the stored wall-clock milliseconds at its midnight. */
export function dayAsPrinted(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day);
}

/** `YYYY-MM-DD` (a date field's value) as {@link dayAsPrinted}; `null` when it is not one. */
export function parseDay(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ms = dayAsPrinted(y, mo, d);
  const back = new Date(ms);
  return back.getUTCMonth() === mo - 1 && back.getUTCDate() === d ? ms : null;
}

/** Today (the computer's date) as a date field's value. */
export function todayField(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * An amount typed in the stake's currency (`12.5`, `12,50`, `1.234,56`) as
 * cents; `null` unless it reads as more than nothing with at most two
 * decimals.
 */
export function parseCents(text: string): number | null {
  let t = text.trim().replace(/[\s$€£]/g, "");
  if (t === "") return null;
  const comma = t.lastIndexOf(",");
  const dot = t.lastIndexOf(".");
  // The last mark is the decimal one when two or fewer digits follow it.
  const mark = Math.max(comma, dot);
  if (mark >= 0 && t.length - mark - 1 <= 2) {
    const whole = t.slice(0, mark).replace(/[.,]/g, "");
    t = `${whole}.${t.slice(mark + 1)}`;
  } else {
    t = t.replace(/[.,]/g, "");
  }
  if (!/^\d+(\.\d{0,2})?$/.test(t)) return null;
  const cents = Math.round(Number(t) * 100);
  return cents > 0 && Number.isSafeInteger(cents) ? cents : null;
}
