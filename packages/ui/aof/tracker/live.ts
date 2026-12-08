/**
 * The tracker's numbers and dates in the reader's language: "live" formats,
 * made once at module level, that pick the language at each call (the
 * desktop app's `i18n/format.ts` pattern). The tracker sets the language
 * from `UiStrings.intlLocale` as it renders (`AofTracker`); the tests set it
 * to pin one. Pure.
 */
import { dateFormat as dateIn, numberFormat as numberIn } from "../../stats/format";

let tag = "en-GB";

/** The reader's BCP 47 tag (`en-GB`, `hr-HR`). */
export function setLiveLocale(next: string): void {
  tag = next;
}

/** The tag the formats use now. */
export function liveLocale(): string {
  return tag;
}

export interface LiveNumberFormat {
  format: (value: number) => string;
}

export interface LiveDateFormat {
  format: (value: Date | number) => string;
}

/** `new Intl.NumberFormat(<current language>, options)`, resolved at each call. */
export function liveNumberFormat(options: Intl.NumberFormatOptions = {}): LiveNumberFormat {
  return { format: (value) => numberIn(tag, options).format(value) };
}

/** `new Intl.DateTimeFormat(<current language>, options)`, resolved at each call. */
export function liveDateFormat(options: Intl.DateTimeFormatOptions = {}): LiveDateFormat {
  return { format: (value) => dateIn(tag, options).format(value) };
}
