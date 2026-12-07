/**
 * Strings for the converter components, English. Spread into `en.ts` as `converter`;
 * `converter.hr.ts` is the same shape. See the header of `en.ts`.
 *
 * Covers the upload screen (single-hand paste box, batch drop zone, results,
 * failures, preview) and the hand-history library (list, filters, pager).
 *
 * Parser failure *messages* are not here: they come from `lib/parsers` /
 * `lib/phf` and stay in English. The reason *codes* the failure panel maps to
 * human sentences are (`failures.reasons`).
 */

const num = (value: number) => value.toLocaleString("en-GB");
const hands = (count: number) => (count === 1 ? "hand" : "hands");

export const converterEn = {
  /** `upload/UploadBox` and `upload/ReplayPanel`: the one box for a pasted hand or dropped files. */
  upload: {
    title: "Paste a hand, or drop your files",
    hint: "Paste anywhere on the page · .txt, .zip or a whole export folder",
    areaLabel: "Paste a hand history",
    chooseFiles: "Choose files",
    chooseFolder: "Choose a folder",
    dropToConvert: "Drop to convert",
    dropHint: "Files, zips and folders. Anything that is not a hand history is skipped.",
    veil: "Drop anywhere to convert",
    reading: "Reading…",
    handCount: (count: number) => `${num(count)} ${hands(count)}`,
    replay: "Replay",
    convertAll: (count: number) => `Convert all ${num(count)}`,
    clear: "Clear",
    notRecognised: "Not a hand history we recognise",
    couldNotRead: "That could not be read.",
    rooms: (count: number) => `${num(count)} rooms`,
  },

  /** Saving one loaded hand, from the paste box or from the library viewer. */
  save: {
    signInReason: "Sign in to keep this hand. Only you will see it.",
    alreadySaved: "Already in your library.",
    saved: "Saved to your library.",
    failed: "Saving failed.",
    button: "Save to my library",
    saving: "Saving…",
  },

  /** `ConverterTab`: the batch controls, the progress card and its notices. */
  batch: {
    unknownFormat: "Format we do not know yet",
    pastedText: "Pasted text",
    pastedTextNumbered: (index: number) => `Pasted text ${index}`,
    autoSave: "Save to my library",
    autoSaveUnavailable: "Unavailable in this build.",
    autoSaveSignedOut: "Convert now, sign in after.",
    startOver: "Start over",
    dbNotConfigured:
      "Database is not connected. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY to enable saving, browsing and sharing hands. Conversion and download work without it.",
    held: (count: number) =>
      `${num(count)} ${hands(count)} converted. Sign in to keep ${count === 1 ? "it" : "them"}.`,
    heldSignInReason: (count: number) =>
      `Sign in to save ${num(count)} converted ${hands(count)} to your library.`,
    signInAndSave: "Sign in and save",
    notNow: "Not now",
    readingFiles: "Reading your files…",
    convertingFile: (name: string) => `Converting ${name}`,
    converting: "Converting…",
    stop: "Stop",
    noWorker:
      "This browser would not start a background worker, so conversion ran on the page itself. Large files may have felt slow.",
    workerStopped: "The conversion worker stopped unexpectedly.",
    /** The Storage opt-in next to "Save to my library" (A2, R4.2). Off by default. */
    /** Progress of a drop read as a stream (R4.2): `read` / `total` are formatted sizes. */
    progressBulk: (handsDone: number, files: number, read: string, total: string, percent: number) =>
      `${num(handsDone)} ${hands(handsDone)} converted · ${num(files)} ${files === 1 ? "file" : "files"} · ${read} of ${total} (${percent}%)`,
    /** The save while it runs. */
    /** `aof`: new GG All-in or Fold hands, kept for that tab only (docs/AOF-SYNC.md S3). */
    saveLive: (inserted: number, duplicates: number, refused: number, aof: number) =>
      [
        inserted || !aof ? `${num(inserted)} saved to your library` : "",
        aof ? `${num(aof)} All-in or Fold` : "",
        duplicates ? `${num(duplicates)} already there` : "",
        refused ? `${num(refused)} refused` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    saveRetrying: (seconds: number) => `Connection trouble — trying again in ${num(seconds)} s.`,
    saveWaitingBudget: (time: string) =>
      `This account's upload budget is used up for a few minutes — continuing at ${time}.`,
    savePausedOffline: "Saving stopped: the server cannot be reached. The converted hands wait in this tab.",
    savePausedSignedOut: "Your session ended. Sign in again, then try again.",
    savePausedDayBudget:
      "This account has saved as many hands as it can in one day. Drop the same files again tomorrow to finish; what is saved stays saved.",
    saveRetry: "Try again",
    /** An upload that stopped before it finished, offered when the page opens. */
    resumeNotice: (date: string, files: number, inserted: number) =>
      `An upload from ${date} did not finish: ${num(files)} ${files === 1 ? "file" : "files"} (${num(inserted)} ${hands(inserted)}) saved. Drop the same files or folder again to finish it — what is already saved is skipped.`,
    resumeForget: "Forget it",
    resumed: (files: number) =>
      `Resuming: ${num(files)} ${files === 1 ? "file" : "files"} saved earlier ${files === 1 ? "is" : "are"} skipped.`,
    skippedOther: (files: number) =>
      `${num(files)} ${files === 1 ? "file that is not a hand history was" : "files that are not hand histories were"} left out.`,
    heldTooMany: (count: number) =>
      `${num(count)} ${hands(count)} converted — too many to hold in this tab until you sign in. Sign in, then drop the same files again to save them.`,
  },

  /** Why a file never reached the converter (`converter/inputs`). */
  problems: {
    empty: "The file is empty.",
    noText: "The file has no text in it.",
    binary: "This looks like a binary file, not a hand history. Check you picked the right file.",
    notZip: "This is not a readable zip archive.",
    encryptedEntry: "Encrypted zip entries are not supported.",
    cannotUnzip: "This browser cannot unzip files. Unzip it yourself and drop the .txt files in.",
    unreadableEntry: "Could not read this archive entry.",
    emptyArchive: "The archive has no files in it.",
    tooLarge: (size: string) => `That file is ${size}. Hand histories are not that big — this one is skipped.`,
    unreadableFile: "Could not read this file.",
    nothingPasted: "There was nothing in the box.",
  },

  /** `converter/ResultsPanel`. */
  results: {
    heading: (count: number, stopped: boolean) =>
      `${num(count)} ${hands(count)} converted${stopped ? " so far" : ""}`,
    savingOffBuild: "Saving is off in this build — download the file to keep your hands.",
    savingSwitchedOff: "Saving is switched off. Your hands stay in this tab only.",
    savingProgress: (done: number, total: number) => `Saving to your library… ${num(done)} of ${num(total)}`,
    savedLine: (inserted: number, duplicates: number, aof: number) =>
      `${[
        inserted || !aof ? `${num(inserted)} saved to your library` : "",
        aof ? `${num(aof)} All-in or Fold` : "",
        duplicates ? `${num(duplicates)} already there` : "",
      ]
        .filter(Boolean)
        .join(", ")}.`,
    saveError: "Some hands could not be saved. Your converted file is still complete.",
    downloadAll: "Download all",
    /** Name of the combined download; `stamp` is the local date, YYYY-MM-DD. */
    downloadAllName: (stamp: string, count: number) => `pokerconverter ${stamp} - ${count} ${hands(count)}.txt`,
    /** Suffix of a per-file download: "session - converted.txt". */
    fileSuffix: "converted",
    /** Stem when the source name has nothing usable left in it. */
    fileStemFallback: "hands",
    writeRefused: "The database refused the write.",
    retrySave: "Try saving again",
    statHands: (count: number) => hands(count),
    statFiles: (total: number) => `of ${num(total)} ${total === 1 ? "file" : "files"}`,
    statSaved: "saved",
    statDuplicates: "already in your library",
    statAof: "All-in or Fold",
    statFailed: "not converted",
    sitesDetected: "Sites detected",
    handsChip: (count: number) => `${num(count)} ${hands(count)}`,
    skippedChip: (count: number) => `${num(count)} skipped`,
    stopped: "stopped",
    download: "Download",
    detail: "Detail",
    hideDetail: "Hide detail",
    moreFailures: (count: number) => `${num(count)} more — see the panel below.`,
    /** Past the file rows the list renders (R4.2). */
    moreFiles: (count: number) => `…and ${num(count)} more ${count === 1 ? "file" : "files"}`,
    /** A drop too big to keep every hand in the tab (R4.2). */
    notAllKept: (kept: number) =>
      `Too many hands to keep in this tab: the list shows the first ${num(kept)} and downloads are off for this drop.`,
    convertedHands: "Converted hands",
    showMore: (left: number) => `Show more — ${num(left)} left`,
    players: (count: number) => `${num(count)} ${count === 1 ? "player" : "players"}`,
    pot: (amount: string) => `pot ${amount}`,
    preview: "Preview",
    replay: "Replay",
  },

  /** `converter/FailurePanel`. */
  failures: {
    heading: (count: number, refusedOnly: boolean) =>
      `${num(count)} ${hands(count)} we could not convert${refusedOnly ? "" : " yet"}`,
    downloadForCopy: "Download them below for your own copy.",
    notKeptNoDb: "Nothing left your browser — this build has no database.",
    notKeptSavingOff: "Nothing left your browser; saving is switched off.",
    keeping: "Keeping a copy so we can write a converter…",
    /**
     * What we did with the samples. Re-uploading the same unsupported file is
     * the common case, so "0 new" has to read as the non-event it is.
     */
    kept: (created: number, updated: number) => {
      if (created > 0 && updated > 0) {
        return `We kept ${num(created)} new ${hands(created)} and already had ${num(updated)}. They are the queue we write the next converters from.`;
      }
      if (created > 0) {
        return `We kept ${num(created)} new ${hands(created)}. They are the queue we write the next converters from.`;
      }
      if (updated > 0) {
        return `We already had ${updated === 1 ? "this one" : `all ${num(updated)} of these`} — your upload moved ${updated === 1 ? "it" : "them"} up the queue.`;
      }
      return "We could not keep a copy of these, so download them if you want us to see them.";
    },
    notSupported: "Not supported",
    showHand: "Show hand",
    hideHand: "Hide hand",
    copied: "Copied",
    copySample: "Copy sample",
    downloadCount: (count: number) => `Download ${num(count)}`,
    moreLikeThis: (count: number) => `${num(count)} more like this — download the group to see them all.`,
    /** Download name for one group; unsafe characters are replaced afterwards. */
    fileName: (site: string, reason: string) => `unconverted - ${site} - ${reason}.txt`,
    /** Rooms we have decided not to support, keyed by the panel's refusal id. */
    refusals: {
      "wpt-global":
        "This is a WPT Global hand. WPT Global removed hand-history export from its client in June 2026, so files like this one can no longer be produced and we are not adding a converter for them. Your file still downloads below.",
      pppoker:
        "This is a PPPoker hand. PPPoker has no hand-history export — whatever produced this file is not the client, so we cannot convert it reliably and are not adding a converter for it.",
    },
    /** What we are going to do about a failure, by pipeline stage. */
    stages: {
      detect: "Unsupported format",
      split: "Could not be split into hands",
      parse: "Could not be read",
      validate: "Did not pass our checks",
      serialize: "Could not be written out",
    },
    /**
     * A parser / validator reason code, for the person who uploaded the file.
     * Unknown codes fall back to the parser's own (English) message.
     */
    reasons: {
      "unknown-site": "We do not recognise this hand history format yet.",
      "no-hands": "We recognised the format but found no complete hands in the text.",
      "split-failed": "We could not split this file into individual hands.",
      "parser-error": "Our converter hit something it did not expect in this hand.",
      "tournament-in-cash-mode": "Tournament hand, skipped because the converter was set to cash games only.",
      "bomb-pot": "Bomb pot, skipped by request.",
      "chip-mismatch": "The chips in this hand do not add up, so converting it would give you wrong numbers.",
      "duplicate-card": "The same card appears twice in this hand.",
      "bb-only-walk": "Everyone folded to the big blind, so there is no hand to replay.",
      "uncalled-exceeds-commitment": "The returned uncalled bet is larger than what was actually bet.",
      "normalized-unparseable": "The hand cleaned up correctly but our reader still could not make sense of it.",
      "invalid-hand": "The converted hand failed our consistency checks.",
    },
  },

  /** `converter/HandPreview`. */
  preview: {
    dialogLabel: (handId: string) => `Hand ${handId}`,
    heading: (handId: string) => `Hand #${handId}`,
    close: "Close",
    openInReplayer: "Open in replayer",
    copied: "Copied",
    copyText: "Copy text",
    download: "Download",
    fileName: (handId: string) => `hand-${handId}.txt`,
  },

  /** `library/LibraryHands`: the hand-history screen around the shared Hands screen (R4.5b). */
  library: {
    /** The screen's name, the desktop app's (`screens.hands.title`): read by screen readers only. */
    heading: "Hands",
    noDatabase: "No database configured.",
    privateToAccount: "Private to your account.",
    count: (count: number) => `${num(count)} ${hands(count)}`,
    loadHandFailed: "Could not load this hand.",
    fromConverter: "From the converter — not saved to your library.",
    signInPrompt: "Sign in to see the hands you have saved.",
    signInReason: "Sign in to open your hands.",
    signIn: "Sign in",
    /** A desktop app synced into this account in the last few minutes. */
    syncing: (device: string | null) =>
      device ? `Hands arriving from ${device}` : "Hands arriving from the desktop app",
    syncingTitle: (time: string) => `Last sync: ${time}`,
    /** No hand saved at all (the shared Hands screen, R4.5b). */
    empty: "No hands saved yet. Convert your hand histories on the Converter tab, or upload a single hand there.",
    loadingHand: "Loading the hand…",
    openInNewTab: "Open in a new tab",
    /** Rail's own re-import format, in the Room column. */
    standardFormat: "Standard format",
    /** The open hand's header: the desktop app's words (`analysis.hand.open`, `hands.panel.openInSolver`). */
    analysis: "Analysis",
    analysisTitle: "Open this hand's decision-by-decision grades",
    solver: "Solver",
    solverTitle: "Open the Solver at this spot of the hand",
    solverLooking: "Finding the spot…",
    solverNone: "The Solver has no spot here: three or more saw the flop, or no table or line of the hand is in the charts.",
    /** Tags put on or taken off the chosen hands (the menu's submenu, the bar's dropdown): the app's `hands.actions.mark`. */
    tag: "Tag",
    /** The chosen hands as one hand-history .txt: the desktop app's `hands.actions` words. */
    exportText: {
      action: (count: number) => (count === 1 ? "Export hand to .txt" : `Export ${num(count)} hands to .txt`),
      button: "Export .txt",
      exporting: (done: number, total: number) => `Exporting… ${num(done)} / ${num(total)}`,
      /** The file's name, with today as YYYY-MM-DD. */
      fileName: (date: string) => `Rail hands ${date}.txt`,
      missing: (count: number) => `${num(count)} ${hands(count)} no longer in your account, left out`,
      failed: (reason: string) => `The hands were not saved: ${reason}`,
    },
    /** Deleting hands: a row's menu, the bar of chosen hands, the replayer, Settings (20271119200000). */
    delete: {
      menuLabel: (count: number) => `${num(count)} ${hands(count)}`,
      action: (count: number) => (count === 1 ? "Delete" : `Delete ${num(count)} hands`),
      button: "Delete",
      deleteHand: "Delete hand",
      chosen: (count: number) => `${num(count)} selected`,
      clear: "Clear the choice",
      /** Phones, choosing hands with none chosen yet. */
      pickHint: "Tap hands to select",
      title: (count: number) => (count === 1 ? "Delete this hand?" : `Delete ${num(count)} hands?`),
      body: (count: number) =>
        `${count === 1 ? "Its" : "Their"} statistics and analysis go too. Forum posts stay. This cannot be undone.`,
      cancel: "Cancel",
      deleting: (done: number, total: number) => `Deleting… ${num(done)} / ${num(total)}`,
      failed: (message: string) => `Deleting failed: ${message}`,
      allTitle: "Delete all hands",
      allHint: "Every saved hand, with its statistics and analysis.",
      allOpen: "Delete…",
      allEmpty: "Your library is empty.",
      allDialogTitle: (count: number) => `Delete all ${num(count)} ${hands(count)}?`,
      allBody: "Every hand in your library goes, with its statistics and analysis. Forum posts stay. This cannot be undone.",
      allType: "Type DELETE to confirm",
      allWord: "DELETE",
      allConfirm: "Delete all",
      allDone: (count: number) => `${num(count)} ${hands(count)} deleted.`,
    },
  },
} as const;
