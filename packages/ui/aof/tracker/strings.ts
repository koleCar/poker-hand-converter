"use client";

/**
 * The tracker's words (`UiStrings.aofTracker`, `strings/aofTracker.{en,hr}.ts`),
 * and its numbers set to the reader's language as they are read
 * (`live.ts`).
 */
import { useUiStrings, type AofTrackerStrings } from "../../i18n";
import { setLiveLocale } from "./live";

export function useTrackerStrings(): AofTrackerStrings {
  const strings = useUiStrings();
  setLiveLocale(strings.intlLocale);
  return strings.aofTracker;
}
