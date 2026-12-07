/**
 * The web's own words around the All-in or Fold section (`/aof`,
 * `app/aof/AofSection.tsx`): its states before the shared tracker
 * (`@rail/ui/aof/tracker`, whose words are the package's) - the access gate,
 * reading the account's hands, none yet, no table for a stake. The tabs and
 * everything in them are the desktop app's.
 */

const n = (value: number) => value.toLocaleString("en-GB");

export const aofWebEn = {
  /** Signed out, or an account without AoF access. */
  signIn: "Sign in to see All-in or Fold.",
  notAllowed: "All-in or Fold is not enabled for this account.",
  /** Reading the account's AoF hands: each hand is read once, then kept in this browser. */
  reading: (done: number, total: number) => (total === 0 ? "Reading your All-in or Fold hands…" : `Reading your All-in or Fold hands… ${n(done)} of ${n(total)}`),
  readingNote: "Each hand is read once in this browser, then kept here.",
  failed: (reason: string) => `Could not read your All-in or Fold hands: ${reason}`,
  retry: "Try again",
  /** No AoF hands on the account yet. */
  noHands: "No All-in or Fold hands yet. Upload your PokerCraft downloads on Upload hand, or import them in the desktop app.",
  upload: "Upload hand",
  /** The stake has no equilibrium table at this size yet. */
  noTable: (stake: string) => `No table for ${stake} yet`,
  noTableNote: (hands: number) =>
    `${hands === 1 ? "1 hand" : `${n(hands)} hands`} kept. The tables are solved for the stakes played; this one shows here once it is.`,
};
