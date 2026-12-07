/**
 * Every user-facing string of the desktop app, in English - the source
 * locale. `hr.ts` has the same shape, checked against `Dict` (`types.ts`), so
 * a key cannot exist in one language and not the other.
 *
 * The same pattern as the web's `web/src/lib/i18n/en.ts`, much smaller:
 * nested plain objects, `as const`; a string that takes an argument is a
 * function, so the argument is type-checked and a translator sees the whole
 * sentence. Components get the dictionary from `useT()` (`index.tsx`); the
 * lint rule in `eslint.config.js` rejects bare JSX text and bare
 * `title` / `aria-label` / `placeholder` / `alt` literals in `src/**`.
 *
 * Numbers inside a sentence are formatted here (`countIn`), so each language
 * groups digits its own way and picks the noun's form from the number
 * (Croatian has three, `plural`); a count is passed as a number, not as text.
 *
 * The tray menu is drawn by the Rust side, which has its own copy of the
 * `tray` strings (`src-tauri/src/strings.rs`); keep the two in step.
 */
import { handsUiEn } from "@rail/ui/strings/hands.en";
import { playersUiEn } from "@rail/ui/strings/players.en";
import { reportsUiEn } from "@rail/ui/strings/reports.en";
import { countIn, monthIn } from "./format";

/** Counts in English digits ("1,204"), whatever the window's language. */
const n = countIn("en");
const monthLong = monthIn("en", "long");
const monthShort = monthIn("en", "short");

/** A share as a percentage, one decimal at most ("41.5%"). */
function pct(share: number): string {
  return `${n(Math.round(share * 1000) / 10)}%`;
}

/** Seconds as m:ss ("2:05"), or h:mm:ss. */
function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Megabytes (10⁶ bytes) as GB with one decimal ("5.1 GB"), or MB under a gigabyte. */
function gb(mb: number): string {
  return mb >= 1000 ? `${n(Math.round(mb / 100) / 10)} GB` : `${n(Math.max(1, Math.round(mb / 10) * 10))} MB`;
}

/** Seconds as whole minutes, at least 1. */
function minutes(seconds: number): string {
  return n(Math.max(1, Math.round(seconds / 60)));
}

/** A rough time from `low` to `high` seconds: "3–8 s", or in minutes past a minute and a half. */
function span(low: number, high: number): string {
  return high < 90 ? `${n(Math.max(1, Math.round(low)))}–${n(Math.max(1, Math.round(high)))} s` : `${minutes(low)}–${minutes(high)} min`;
}

/** "1 hand", "1,204 hands". */
function hands(count: number): string {
  return count === 1 ? "1 hand" : `${n(count)} hands`;
}

export const en = {
  brand: {
    name: "Rail",
  },

  nav: {
    label: "Main",
    live: "Live",
    hands: "Hands",
    reports: "Reports",
    players: "Players",
    analysis: "Analysis",
    solver: "Solver",
    trainer: "Trainer",
    hud: "HUD",
    tables: "Tables",
    import: "Import",
    aof: "All-in or Fold",
    settings: "Settings",
    search: "Search…",
    collapse: "Collapse sidebar",
    expand: "Expand sidebar",
    searchLabel: "Search or run a command",
    account: "Account",
    signIn: "Sign in",
    signingIn: "Signing in…",
    offline: "offline",
    /** The update card above the account (`updates.rs`): shown whenever a
     * newer Rail is found, with its steps - download, install and restart. */
    update: {
      available: (version: string) => `Rail ${version} is available`,
      whatsNew: "What's new",
      download: "Update",
      downloading: (version: string) => `Downloading Rail ${version}…`,
      progress: (done: string, total: string, percent: number) => `${done} of ${total} MB (${percent} %)`,
      progressUnknown: (done: string) => `${done} MB`,
      ready: (version: string) => `Rail ${version} is ready to install`,
      install: "Install and restart",
      tablesOpen: "A poker table is open: the HUD goes away while Rail restarts.",
      installing: (version: string) => `Installing Rail ${version}…`,
      failed: {
        check: "Could not check for updates.",
        download: "The download did not finish.",
        install: "The update could not be installed.",
      },
      kinds: {
        network: "Rail could not reach the update server; check the connection and try again.",
        noRelease: "No update information has been published yet.",
        noBuild: "The newest release has no package for this computer.",
        signature: "The package's signature did not match, so Rail did not use it.",
        other: (reason: string) => reason,
      },
      tryAgain: "Try again",
      downloadPage: "Download from the website",
      blockers: {
        devBuild: "A development build: only a release build installs updates.",
        readOnlyLocation:
          "Rail is running from the disk image or another read-only place. Move it to Applications to update it here, or download the new version from the website.",
      },
    },
  },

  placeholder: "Not built yet.",

  screens: {
    live: {
      title: "Live",
      lead: "The session you are playing: its graph, statistics and hands as they land.",
    },
    hands: {
      title: "Hands",
      lead: "Every hand, with filters, the replayer, tags and notes.",
    },
    reports: {
      title: "Reports",
      lead: "Winnings and all-in EV over time, results by position and situation.",
    },
    players: {
      title: "Players",
      lead: "Opponent profiles, notes and colour labels.",
    },
    analysis: {
      title: "Analysis",
      lead: "Your decisions graded: the hand review, your top leaks, your own charts.",
    },
    solver: {
      title: "Solver",
      /** Not shown: the command palette's keywords. */
      lead: "Rail's own solves: preflop charts, every flop's strategy, any turn and river solved on the spot.",
    },
    trainer: {
      title: "Trainer",
      /** Not shown: the command palette's keywords. */
      lead: "Practise spots against the reference: your own leaks first, or any preflop, flop, turn or river spot, graded, with the strategy for the hand and why.",
    },
    hud: {
      title: "HUD",
      /** Not shown under the title: the command palette's keywords. */
      lead: "What the HUD's panels show, at which tables, with a preview.",
    },
    tables: {
      title: "Tables",
      /** Not shown: the command palette's keywords. */
      lead: "Tile every table side by side or in your layout, re-tile, hotkeys.",
    },
    import: {
      title: "Import",
      /** Not shown: the command palette's keywords. */
      lead: "Import hand histories from files or a folder, once.",
    },
    aof: {
      title: "All-in or Fold",
      /** Not shown: the command palette's keywords. */
      lead: "GG All-in or Fold: the equilibrium tables, the pool against them, how to adjust, your own play. Admins and approved Pro accounts.",
    },
    settings: {
      title: "Settings",
      lead: "Folders, rooms, account and appearance.",
    },
  },

  /**
   * (AoF tracker AT7) The All-in or Fold screen, admins only: the spot
   * matrix and one lens on the right (Pool, Adjust, Me), design AT-B on the
   * canvas page ideas-aoftrack; the equilibrium tables behind the stake menu.
   */
  aof: {
    unavailable: "The All-in or Fold tracker is only available inside the Rail app.",
    loading: "Loading…",
    notAllowed: "All-in or Fold is not enabled for this account.",
    failed: (reason: string) => `Could not read the All-in or Fold tracker: ${reason}`,

    /** The hands kept and the tables downloaded (the stake menu's last item). */
    manage: "Equilibrium tables…",
    hands: "Hands",
    handsLine: (count: number, decisions: number, onTree: number) =>
      `${hands(count)} · ${n(decisions)} decisions, ${n(onTree)} on the 8 bb tree`,
    noHands: "No All-in or Fold hands yet. They are kept apart from Hands as they are imported.",
    stake: "Stake",
    tableSize: "Table",
    handed: (players: number) => `${players}-handed`,
    count: "Hands",
    moveLabel: "Older AoF hands",
    moved: (date: string) => `Moved out of Hands on ${date}`,
    moving: "Not yet: the background pass moves them",
    tables: "Equilibrium tables",
    noTables: "No tables kept yet.",
    kinds: { table: "Table", rewards: "Rewards" },
    noStake: "No stake",
    fetchedAt: (date: string) => `Fetched ${date}`,
    neverFetched: "Never fetched",
    download: "Fetch now",
    downloading: "Fetching…",
    downloadFailed: (reason: string) => `The tables were not fetched: ${reason}`,
    dropped: (ids: string) => `Not kept (did not read as a table): ${ids}`,
    close: "Close",

    /** No AoF hands yet. */
    empty: {
      title: "Drop PokerCraft downloads",
      note: "All-in or Fold · .txt",
      choose: "Choose files",
      dropping: "Drop to import",
    },

    /** The header: the section's tabs, the tables first, then the tracker's lenses. */
    lensLabel: "All-in or Fold",
    tablesTab: "Tables",
    lenses: { pool: "Pool", adjust: "Adjust", me: "Me" },
    /** The Tables tab's load failures, by the commands' codes (the view adds its retry). */
    viewErrors: {
      signedOut: "sign in to fetch the tables.",
      unreachable: "Rail could not reach the server. The tables show once they are fetched.",
      unavailable: "the account is not ready yet.",
    },
    lensKeys: "Previous · next",
    meta: (count: number, decisions: number) => `${hands(count)} · ${n(decisions)} opponent decisions`,
    sizeLabel: "Table size",
    sizes: { four: "4-max", three: "3-handed" },
    stakeLabel: "Stake",
    stakeTier: (stake: string, tier: string) => `${stake} · ${tier}`,
    stakeHands: (count: number, tier: string | null) => (tier === null ? hands(count) : `${hands(count)} · ${tier}`),
    stakeNoTable: (count: number) => `${hands(count)} · no table`,
    keys: "Keyboard shortcuts",
    keysTitle: "Keyboard shortcuts (?)",

    /** The keyboard sheet. */
    sheet: {
      lens: "Previous · next lens",
      all: "All spots, again: back to the spot",
      seats: (seats: string) => `${seats}, again: next spot`,
      move: "Move in the matrix",
      line: "Fold · all-in, then the next seat · undo",
      against: "Adjust: against the pool or a type · its seat",
      escape: (first: string) => `Close · leave All spots · back to ${first}`,
      list: "This list",
    },

    /** Spots. */
    /** `vs`: the seats all in before the actor, joined by "+" (`spotParts`); empty first in. */
    spot: (actor: string, vs: string) => (vs === "" ? `${actor} open` : `${actor} vs ${vs.split("+").join(" + ")}`),
    shortSpot: (actor: string, vs: string) => (vs === "" ? `${actor} open` : `${actor} vs ${vs}`),
    chipLabel: (vs: string) => (vs === "" ? "open" : vs),
    column: (allIns: number) => (allIns === 0 ? "open" : `vs ${allIns}`),
    verbs: { jam: "jam", call: "call" },
    bb: "bb",
    bb100: "bb/100",
    inBb: (value: string) => `${value} bb`,
    inBb100: (value: string) => `${value} bb/100`,

    /** The matrix. */
    allSpots: "All spots",
    allTitle: "Every spot at once (0)",
    matrixLabel: "Spots: the seat to act, and how many are all in before it",
    nextSpot: (seat: string) => `Next spot of ${seat}`,
    differ: (marked: number, total: number) => `${n(marked)} of ${n(total)} differ`,
    notComputed: "not computed",
    computing: "computing…",
    chip: {
      noHands: "no hands",
      pool: (pool: string, k: number, count: number, ours: string, interval: string | null) =>
        `pool ${pool} (${n(k)} of ${n(count)}), ours ${ours}${interval === null ? ", too few hands" : `, 95% ${interval}`}`,
      changed: (count: number) => (count === 1 ? "1 hand" : `${n(count)} hands`),
      small: "small changes",
      none: "no change",
      playsHere: "plays here",
      actsHere: (type: string) => `the ${type} acts here`,
      mistakes: (count: number) => `${n(count)} ✕`,
      seen: (count: number) => `n ${n(count)}`,
      me: (decisions: number, mistakes: number, loss: string) =>
        `${n(decisions)} decisions, ${n(mistakes)} mistakes, EV lost ${loss} bb`,
    },

    /** The 13x13. */
    grid: {
      label: (spot: string) => `${spot}: every hand`,
      hover: "Hover a hand",
      ours: (share: string) => `Ours ${share}`,
      pool: (share: string) => `Pool ${share}`,
      shown: (count: number) => `Shown ${n(count)}×`,
      table: (share: string) => `Table ${share}`,
      best: (share: string) => `Best response ${share}`,
      evAllIn: (ev: string) => `EV all-in ${ev}`,
      allInMinusFold: (ev: string) => `All-in − fold ${ev}`,
      played: (count: number, actions: string) => `${n(count)} played: ${actions}`,
      allIn: "all-in",
      fold: "fold",
    },

    /** Pool: the opponents against our table. */
    pool: {
      wider: (verb: "jam" | "call") => (verb === "jam" ? "Pool jams wider" : "Pool calls wider"),
      tighter: (verb: "jam" | "call") => (verb === "jam" ? "Pool jams tighter" : "Pool calls tighter"),
      tooFew: "Too few hands",
      does: (verb: "jam" | "call") => (verb === "jam" ? "Pool jams" : "Pool calls"),
      kOfN: (k: number, count: number) => `${n(k)} of ${n(count)}`,
      ours: "Our table",
      gap: "Gap",
      interval: "95% interval",
      intervalTitle: "Pool's 95% interval (orange) against our share (blue)",
      need: (count: number, few: number) => `${n(count)} of ${n(few)} hands`,
      fewNote: (few: number) => `No interval and no modelled pool range below ${n(few)} hands`,
      opponents: "Opponents",
      seen: (count: number, days: number) => `${n(count)} seen · ${n(days)} on 2+ days`,
      factors: (jam: string, call: string) => `Jams ×${jam} · calls ×${call}`,
      mix: "Type mix",
      mixTitle: (type: string, count: number, total: number) => `${type}: ${n(count)} of ${n(total)}`,
      figure: "pool · ours",
      legendOurs: "Our table (top)",
      legendPool: "Pool, modelled (bottom)",
      legendShown: "Shown down",
      shownHead: "Shown down, we never play",
      shownCount: (count: number) => `${n(count)} shown`,
      shownTitle: (cls: string, count: number) => `${cls} shown ${n(count)}×: our table never plays it here`,
      shownNone: "None in this spot",
      allHead: "Pool against our table",
      outside: (count: number) => `${n(count)} outside the 95% interval`,
      columns: { spot: "Spot", pool: "Pool", ours: "Ours", gap: "Gap", interval: "95%", n: "n" },
      rowNone: "no hands",
      rowFew: "too few hands for an interval",
      noTable: (stake: string) => `No table for ${stake}`,
      noTableNote: (count: number) => `${hands(count)} kept · solve it on /admin/aof, it downloads here`,
      openAdmin: "Open /admin/aof",
      checkAgain: "Check again",
      checking: "Checking…",
      openFailed: (reason: string) => `The browser did not open: ${reason}`,
    },

    /** Adjust: the best response to the pool, or to one type in one seat. */
    adjust: {
      label: "Adjust against",
      pool: "The pool",
      poolTitle: "The measured pool",
      types: { station: "Station", loose: "Loose", jammer: "Jammer", nit: "Nit", reg: "Reg" },
      typeNames: { station: "station", loose: "loose", jammer: "jammer", nit: "nit", reg: "reg" },
      typeTitle: (type: string, jam: string, call: string) =>
        `One ${type} (jams ×${jam}, calls ×${call}), the rest play our table`,
      in: "in",
      seat: "Seat",
      noFish: "No fish",
      ours: "Our table",
      best: "Best response",
      gained: "Gained",
      poolHead: "Against the measured pool",
      fishHead: (type: string) => `One ${type} at the table, the seats rotating every hand`,
      withHim: (seat: string) => `With him in ${seat}:`,
      split: (parts: string) => `(us in ${parts})`,
      missing: "Best response to this pool not computed yet",
      computingHead: "Best response to the pool",
      computingWhat: (size: string, decisions: number) => `${size} · ${n(decisions)} opponent decisions`,
      queued: "Waiting for another job",
      left: (seconds: number) => (seconds < 60 ? "under a minute" : `about ${minutes(seconds)} min`),
      failed: (reason: string) => `The best response was not computed: ${reason}`,
      retry: "Try again",
      stopped: "Stopped before it finished",
      resume: "Resume",
      more: (count: number) => `+${n(count)} more`,
      fishPlays: (type: string) => `The ${type} plays this spot`,
      small: "Only small changes",
      none: "No change: our table is already the best response",
      notComputed: "Not computed yet",
      token: (cls: string, from: string, to: string, gain: string) => `${cls}: ${from} → ${to} · ${gain} bb/100`,
      legendOurs: "Our table",
      legendMore: "More all-ins",
      legendFewer: "Fewer",
      columns: { spot: "Spot", changes: "Changes", gain: "bb/100" },
      noChange: "No change",
    },

    /** Me: our decisions against the table and the pool, and what we made. */
    me: {
      lost: "EV lost to our table",
      mistakes: "Mistakes",
      ofDecisions: (count: number) => `of ${n(count)}`,
      toBest: "To the best response",
      outOfDate: "out of date",
      noTable: "no table",
      worst: "Worst decisions",
      worstNote: "EV lost, bb · table · best response",
      decisions: "Decisions",
      decisionsSub: (count: number, mistakes: number) => (mistakes > 0 ? `${n(count)} · ${n(mistakes)} ✕` : n(count)),
      bbLost: "bb lost",
      notPlayed: "Not played yet",
      actions: { J: "All-in", F: "Fold" },
      tableFreq: (verb: string, share: string) => `${verb} ${share}`,
      figure: (count: number) => (count === 1 ? "decision" : "decisions"),
      legendOurs: "Our table",
      legendMine: "We played it",
      legendMistake: "A mistake",
      figures: {
        net: "Net won",
        allInEv: "All-in EV",
        fees: "Fees",
        fortune: "Fortune",
        jackpot: "Jackpot",
        leaderboard: "Leaderboard",
        rakeback: "Rakeback",
        balance: "Balance",
        after: "After everything",
      },
      balanceTitle: "Net − fees + Fortune entered + Jackpot: what the GG balance moved by",
      everySize: "all table sizes",
      perHand: (fee: string) => `${fee} a hand`,
      expected: "expected",
      entered: (count: number) => (count === 1 ? "1 entered" : `${n(count)} entered`),
      hits: (count: number) => (count === 0 ? "no hits" : count === 1 ? "1 hit" : `${n(count)} hits`),
      points: (count: number) => (count === 1 ? "1 point" : `${n(count)} points`),
      tier: (tier: string, share: number) => `${tier} ${pct(share)}`,
      addFortune: "Enter a Fortune win",
      unit: "Unit",
      lines: "Lines",
      graph: "Results by hand",
      sessions: "Sessions",
      columns: { session: "Session", hands: "Hands", net: "Net", allInEv: "All-in EV", after: "After", rate: "bb/100" },
      rate: "/100",
    },

    /** A Fortune win entered by hand (not in the hand history). */
    fortune: {
      title: "Fortune win",
      sub: "not in the hand history",
      date: "Date",
      amount: "Amount",
      stake: "Stake",
      expected: (value: string) => `Expected at this stake ${value} bb`,
      cancel: "Cancel",
      save: "Save",
      saving: "Saving…",
      invalidAmount: "An amount above zero, at most two decimals.",
      invalidDate: "Pick a date.",
      failed: (reason: string) => `Not saved: ${reason}`,
      list: "Entered at this stake",
      none: "None entered at this stake.",
      remove: (amount: string, date: string) => `Delete the win of ${amount} on ${date}`,
      removeFailed: (reason: string) => `Not deleted: ${reason}`,
    },

    /** The replayer over an AoF hand. */
    replay: {
      label: "Replayer",
      previous: "Previous hand (↑)",
      next: "Next hand (↓)",
      position: (at: number, total: number) => `${n(at)} of ${n(total)}`,
      missing: "This hand is no longer kept.",
      failed: (reason: string) => `The hand did not open: ${reason}`,
      loading: "Loading the hand…",
    },
  },

  /** The Import screen: files or a folder picked by hand, read once. */
  manualImport: {
    unavailable: "Import is only available inside the Rail app.",
    pickFiles: "Choose files…",
    pickFolder: "Choose a folder…",
    drop: "or drop files and folders here",
    dropActive: "Drop to import",
    hint: "Subfolders included · hands already in Rail are skipped",
    finding: "Looking for hand histories…",
    progress: (done: number, total: number) => `${n(done)} / ${n(total)} files`,
    stop: "Stop",
    done: "Imported",
    stopped: "Stopped",
    failed: (reason: string) => `The import failed: ${reason}`,
    nothingFound: "No hand histories found there.",
    inserted: (count: number) => (count === 1 ? "1 new hand" : `${n(count)} new hands`),
    duplicates: (count: number) => `${n(count)} already in Rail`,
    aof: (count: number) =>
      count === 1 ? "1 All-in or Fold hand, kept apart" : `${n(count)} All-in or Fold hands, kept apart`,
    refused: (count: number) => `${n(count)} refused`,
    unrecognized: (count: number) => (count === 1 ? "1 file not recognised" : `${n(count)} files not recognised`),
    unreadable: (count: number) => (count === 1 ? "1 path could not be read" : `${n(count)} paths could not be read`),
    openHands: "Open Hands",
    openRefused: "Refused hands",
    again: "Import more",
  },

  /** The Live screen: the session being played, as it is played. */
  live: {
    unavailable: "Live sessions are only available inside the Rail app.",
    loading: "Reading your session…",
    error: (reason: string) => `The session did not load: ${reason}`,
    status: {
      playing: "Playing now",
      offline: "Offline",
      noSession: "no session",
    },
    duration: (minutes: number) =>
      minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`,
    tables: (count: number) => (count === 1 ? "1 table" : `${n(count)} tables`),
    handsCount: (count: number) => (count === 1 ? "1 hand" : `${n(count)} hands`),
    bb: (value: string) => `${value} bb`,
    perHundred: {
      bb: "bb/100",
      money: (symbol: string) => `${symbol}/100`,
      chips: "chips/100",
    },
    rateTitle: "Won per 100 hands over the session so far",
    mixedKind: "This session mixes tournament chips with cash, so it has no result to add up.",
    mixedCurrency: "This session spans more than one currency: its result is in big blinds only.",
    graph: {
      label: "Session graph",
      unit: "Graph unit",
      lines: "Lines on the graph: click one to hide or show it",
      bigBlinds: "bb",
      money: "Money",
      chips: "chips",
      loading: "Drawing the graph…",
      error: (reason: string) => `The graph did not load: ${reason}`,
    },
    stats: {
      label: "Session statistics",
      target: (range: string) => `Target ${range}`,
      below: "below",
      inRange: "in range",
      above: "above",
    },
    handList: {
      label: "Session hands",
      loading: "Reading the session's hands…",
      error: (reason: string) => `The hands did not load: ${reason}`,
      columns: {
        hand: "Hand",
        board: "Board",
        position: "Pos",
        pot: "Pot",
        result: "Result",
        open: "Open",
      },
      preflop: "Preflop",
      newest: "New",
      openHand: (id: string) => `Open hand #${id} in Hands`,
      bb: (value: string) => `${value} bb`,
      pages: "Hands pages",
      previous: "Previous page",
      next: "Next page",
      page: (page: number) => `Page ${page}`,
      perPage: "Hands per page",
      all: "All",
      range: (from: number, to: number, total: number) => `${n(from)}–${n(to)} of ${n(total)}`,
    },
    empty: {
      title: "No session in progress",
      hint: "Your session shows up here with the first hand you play.",
      last: "Last session",
      range: (from: string, to: string) => `${from} – ${to}`,
      reports: "Open in Reports",
      reportsTitle: "Open in Reports, filtered to this session",
    },
  },

  /** The folders' states, as Settings, Folders lists them (R1.3). */
  watch: {
    states: {
      watching: "Watching",
      polling: "Polling (network folder)",
      unavailable: "Not available",
      error: "Cannot be read",
      disabled: "Off",
    },
  },

  /** Folders discovery found, as the first-run screen and Settings list them. */
  foundFolders: {
    room: "Room",
    folder: "Folder",
    files: "Files",
    lastHand: "Last hand",
    watch: (path: string) => `Watch ${path}`,
    atLeast: (count: string) => `${count}+`,
    noFiles: "None yet",
    unknown: "Unknown",
    watched: "Already watched",
    manual: "Added by you",
    unverified: "This default folder has not been confirmed on a real install yet.",
    notThisRoom: "The newest files here do not look like this room's hand histories.",
  },

  /** "Import everything" or "Only new hands", wherever a folder is added. */
  importChoice: {
    importAll: "Import everything",
    importAllHint: "Every hand already there, then each new hand as you play.",
    onlyNew: "Only new hands",
    onlyNewHint: "Leave what is there now; import only hands played from now on.",
  },

  /** The first-run screen (R1.4; guideline §3 and §6). */
  firstRun: {
    title: "Welcome to Rail",
    lead: "Three steps to your first HUD: sign in, confirm your hand-history folders, open a table.",
    unavailable: "Setup is only available inside the Rail app.",
    skip: "Skip for now",

    signIn: {
      heading: "1. Sign in",
      useOffline: "Use offline",
      offlineChosen: "Rail works offline. You can sign in any time in Settings, Account.",
    },

    folders: {
      heading: "2. Confirm your hand-history folders",
      searching: "Looking for your poker rooms' folders…",
      found: (count: number) =>
        count === 1 ? "Rail found 1 folder on this computer." : `Rail found ${count} folders on this computer.`,
      lead: "Untick a folder to leave it out. You can change this later in Settings.",
      empty: "Rail did not find any hand-history folders on this computer.",
      lookedFor: (rooms: string) => `It looked in the default folders of: ${rooms}.`,
      noRooms: "No poker room's default folder is known for this system yet.",
      verifying:
        "We are checking each room's default folder on real installs, so this list grows with updates. If your room saves hand histories somewhere else, add the folder yourself.",
      addManually: "Add a folder manually…",
      choosing: "Choosing…",
      existingHeading: "Hands already in these folders",
      confirm: (count: number) => (count === 1 ? "Watch 1 folder" : `Watch ${count} folders`),
      adding: "Adding…",
      added: (count: number) => (count === 1 ? "Rail is watching 1 folder." : `Rail is watching ${count} folders.`),
      discoverFailed: (reason: string) => `Could not look for folders: ${reason}`,
      addFailed: (reason: string) => `Could not add the folders: ${reason}`,
    },

    table: {
      heading: "3. Open a table",
      body: "Play as usual. Rail reads each hand as your poker room writes it, and Today shows them arriving.",
      done: "Go to Today",
    },
  },

  /** The desktop account (R1.7): Settings, Account; the first-run screen; Today. */
  account: {
    heading: "Account",
    loading: "Loading…",
    notConfigured:
      "This build of Rail has no account service. Everything works on this computer; nothing is synced.",
    signedOut:
      "Sign in to keep your hands in sync with the web. Rail opens the sign-in page in your browser, where your password manager and Google sign-in work as usual.",
    signIn: "Sign in in your browser",
    waiting: (time: string) => `Finish signing in in your browser (${time} left).`,
    waitingHint: "Already signed in on the web? Confirm there with Sign in to Rail.",
    openAgain: "Open the page again",
    cancel: "Cancel",
    signedInAs: (email: string) => `Signed in as ${email}`,
    online: "Connected.",
    offline: "Offline. Rail keeps working and reconnects by itself.",
    signOut: "Sign out",
    notSignedIn: "Not signed in: your hands stay on this computer.",
    signingInShort: "Signing in in your browser…",
    signingOut: "Signing out…",
    /** Settings' account tile. */
    signInShort: "Sign in",
    notSignedInShort: "Not signed in",
    waitingShort: "Finish signing in in your browser",
    timeLeft: (time: string) => `${time} left`,
    offlineBadge: "Offline",
    failed: (reason: string) => `That did not work: ${reason}`,
    notices: {
      cancelled: "Signing in was cancelled in the browser.",
      timedOut: "Signing in took longer than ten minutes. Start again.",
      notInProgress: "That sign-in link was for an earlier attempt, or Rail was restarted since. Start again.",
      invalidLink: "That sign-in link was not valid. Start again.",
      linkRejected: "That sign-in expired or was already used. Start again.",
      offline: "Rail could not reach the server to finish signing in. Check the connection and start again.",
      sessionEnded:
        "You were signed out: the session ended on the server (for example after a password change). Sign in again.",
      keychainUnavailable:
        "Rail could not use the system keychain, so it will ask you to sign in again after it restarts.",
      signedOutLocally: "Signed out on this computer. Rail could not reach the server to end the session there.",
      browserFailed: "Rail could not open your browser. Use Open the page again.",
    },
    /** Settings' name row: the public name, chosen once (2026-11-16). */
    name: {
      label: "Name",
      notChosen: "Not chosen yet",
      hint: "Others see this name instead of your email. You choose it once: it cannot be changed later.",
      locked: "Your public name. It cannot be changed.",
      choose: "Choose",
      rules: "3–24 characters: letters, numbers and underscores.",
      confirm: (name: string) => `Your name will be ${name}, for good.`,
      save: "Save name",
      saving: "Saving…",
      saved: (name: string) => `Saved. You are ${name}.`,
      loadFailed: "Your name could not be loaded.",
      retry: "Try again",
      offline: "Rail could not reach the server. Try again when you are online.",
      tooShort: "Names are at least 3 characters.",
      tooLong: "Names are at most 24 characters.",
      badCharacters: "Names can use only letters, numbers and underscores.",
      badStart: "Names start with a letter or a number.",
      refused: {
        taken: "That name is taken.",
        notAvailable: "That name is not available.",
        notAllowed: "That name is not allowed.",
        alreadySet: "Your name is already set. It cannot be changed.",
        reservedPrefix: "Names starting with \"user_\" are reserved for new accounts.",
      },
    },
    /** (R6.5) What this computer keeps, and the account's export and deletion on the web. */
    yourData: {
      heading: "Your data",
      local:
        "Rail keeps your hands, statistics, settings and HUD layouts in a database on this computer. They stay here whether you are signed in or not; the hands that synced are also on your account.",
      dataDir: "Local data",
      settingsFile: "Settings file",
      logs: "Log files",
      export: "Download my account's data",
      delete: "Delete my account…",
      privacy: "Privacy policy",
      openFailed: (reason: string) => `The browser did not open: ${reason}`,
    },
  },

  /** Sync with the web (R1.9): Settings, Account; Today; the tray. */
  sync: {
    heading: "Sync",
    loading: "Loading…",
    off: "Sync is not available in this build. Your hands stay on this computer.",
    starting: "Starting…",
    signedOut: (waiting: number) =>
      waiting === 0
        ? "Sign in to sync. Your hands stay on this computer until then."
        : `Sign in to sync. ${hands(waiting)} wait on this computer until then.`,
    paused: (waiting: number) =>
      waiting === 0 ? "Sync is paused." : `Sync is paused. ${hands(waiting)} wait to be sent.`,
    mismatch: (owner: string, email: string, count: number) =>
      `This computer's ${count === 1 ? "hand was" : `${n(count)} hands were`} synced to ${owner}. You are now signed in as ${email}.`,
    upload: (email: string) => `Upload to ${email}`,
    keepApart: "Keep them apart",
    declined: (email: string) =>
      `Not syncing: this computer's hands stay apart from ${email}. Sign in with the other account to sync again.`,
    anotherAccount: "another account",
    syncing: (sent: number, total: number) => `Syncing ${n(sent)} of ${hands(total)}.`,
    speed: (perSecond: number, kb: number) => `About ${hands(perSecond)} a second (${n(kb)} KB/s).`,
    capped: (limit: string) => `Upload limited to ${limit} while a large backlog syncs.`,
    upToDate: "Up to date.",
    offline: (waiting: number) =>
      waiting === 0
        ? "Offline. Rail syncs again by itself when the connection is back."
        : `Offline. ${hands(waiting)} ${waiting === 1 ? "waits" : "wait"}; Rail sends ${waiting === 1 ? "it" : "them"} by itself when the connection is back.`,
    rateLimited: (time: string) => `The account's sync limit is reached for now. Rail continues at ${time}.`,
    failed: (reason: string, time: string) => `Sync ran into a problem: ${reason}. Rail tries again at ${time}.`,
    retrying: (count: number) => `${hands(count)} will be tried again shortly.`,
    pulled: (count: number) =>
      `${hands(count)} from the web and your other computers ${count === 1 ? "was" : "were"} added here.`,
    pullSkipped: (count: number) => `${hands(count)} from the web ${count === 1 ? "needs" : "need"} a newer Rail to open.`,
    reasons: {
      shape: "Missing parts of the hand",
      schema: "Unknown hand format version",
      "hand-key": "Hand id does not match",
      "raw-text": "Contained the original text",
      "too-large": "Too large",
      invalid: "A value the server does not accept",
      unreadable: "Could not be read here",
    } as Record<string, string>,
    tryAgain: "Try again",
    syncNow: "Sync now",
    pause: "Pause sync",
    resume: "Resume sync",
    failedAction: (reason: string) => `That did not work: ${reason}`,
    /** (R6.4) The account's plan does not include desktop sync. */
    /** Settings' sync row: one short status and one action. */
    short: {
      off: "Not in this build",
      signedOut: "Signed out",
      paused: "Paused",
      mismatch: (owner: string) => `Hands synced to ${owner}`,
      declined: (email: string) => `Kept apart from ${email}`,
      syncing: (sent: number, total: number) => `Syncing ${n(sent)} of ${n(total)}`,
      /** A "delete all hands" reaching the account: hands still to go there. */
      deleting: (left: number) => `Deleting hands on your account · ${n(left)} left`,
      upToDate: "Up to date",
      offline: "Offline",
      rateLimited: (time: string) => `Limit reached; continues at ${time}`,
      failed: (time: string) => `Failed; tries again at ${time}`,
      planRequired: "Part of Rail Pro",
      dailyCap: (total: number | null, time: string) =>
        total
          ? `${hands(total)} synced today — the rest syncs after ${time}, or now with Pro`
          : `Today's hands are synced — the rest syncs after ${time}, or now with Pro`,
      libraryFull: (total: number | null) =>
        total ? `Your web library is full (${n(total)})` : "Your web library is full",
      refused: (count: number) => `${hands(count)} refused`,
      upload: "Upload",
      keepApart: "Keep apart",
      pause: "Pause",
      resume: "Resume",
    },
    planRequired: (waiting: number) =>
      waiting === 0
        ? "Syncing with the web is part of Rail Pro. Your hands stay on this computer."
        : `Syncing with the web is part of Rail Pro. ${hands(waiting)} ${waiting === 1 ? "waits" : "wait"} on this computer, unsent, until your plan includes it.`,
  },

  /**
   * (R6.4) The plan: the lock in place of a Pro feature (the HUD, the
   * analysis, full reports, sync) and its lines in Settings, Account.
   */
  plan: {
    /** The small badge on a lock. */
    pro: "Pro",
    /** A lock's one line: what the locked screen or control does. */
    features: {
      hud: "Stats on your tables while you play",
      analysis: "Find your leaks from your own hands",
      reportsFull: "Every situation and opponent in your hands",
      desktopSync: "Sync the desktop app with the web",
      learn: "Learn is part of Pro",
      solverUnlimited: "Every flop, every day",
      nodelock: "Lock a strategy and solve again",
    },
    /** Screens with a line of their own (their feature is shared). */
    screens: {
      trainer: "Train the spots from your own hands",
      players: "Every opponent you played, profiled",
    },
    /** Why, when it is not just the Free plan. */
    reasons: {
      signedOut: "Sign in to use it.",
      notChecked: "Rail checks your plan when it is online.",
      free: "Your account is on the Free plan.",
      graceExpired: (days: number) => `Reconnect to keep Pro: the plan was last checked over ${days} days ago.`,
    },
    /** A locked control's tooltip. */
    tip: (what: string) => `${what} is part of Pro.`,
    signIn: "Sign in",
    upgrade: "See Pro",
    manage: "Manage plan",
    checkAgain: "Check again",
    checking: "Checking…",
    /** Settings' plan badge: what can be used now. */
    badge: {
      open: "All access",
      pro: "Pro",
      proOffline: (date: string) => `Pro · offline until ${date}`,
      proUntil: (date: string) => `Pro · until ${date}`,
      free: "Free",
      reconnect: "Pro · reconnect",
      none: "No plan",
    },
    settings: {
      heading: "Plan",
      loading: "Reading your plan…",
      library: "Library",
      libraryCount: (stored: number, total: number) => `${n(stored)} / ${n(total)}`,
      today: "Today",
      handsToday: (saved: number, total: number) => `${n(saved)} / ${n(total)} hands`,
      flopsToday: (opened: number, total: number) => `${n(opened)} / ${n(total)} flops`,
      resets: (time: string) => `resets ${time}`,
    },
    /** The solver's flops a day (Free). */
    solver: {
      today: "Today's flops",
      count: (used: number, total: number) => `${n(used)} / ${n(total)}`,
      left: (count: number) => `${n(count)} left`,
      open: (flop: string) => `Open ${flop}`,
      otherLine: "Not solved on this line",
      refused: (total: number, time: string) =>
        `You've opened today's ${n(total)} flops. They stay open, with any turn and river, until ${time}. Every flop with Pro.`,
      signIn: (total: number) => `Sign in to open flops. A free account opens ${n(total)} a day.`,
      offline: "Connect to the internet to open a new flop. Today's flops stay open.",
      tryAgain: "Try again",
      nodelock: "Nodelock",
    },
  },

  settings: {
    loading: "Loading…",
    saveFailed: (reason: string) => `Could not save the change: ${reason}`,
    unavailable: "Settings are only available inside the Rail app.",
    /** The small labels above the groups. */
    sections: {
      account: "Account",
      folders: "Hand histories",
      statistics: "Your statistics",
      appearance: "Appearance",
      rng: "RNG",
      about: "About",
      danger: "Danger zone",
      aof: "All-in or Fold",
    },
    /** (AoF tracker, admins only) What the tracker counts beside the chips. */
    aof: {
      tier: "Ocean Rewards tier",
      tierHint: "Rakeback on the rake part of GG's fixed fee.",
      tierOption: (label: string, share: number) => `${label} · ${pct(share)} rakeback`,
      leaderboard: "Leaderboard, bb per point",
      leaderboardHint: (max: number) => `One point per all-in showdown. From 0 to ${n(max)}.`,
      invalid: (max: number) => `A number from 0 to ${n(max)}.`,
    },
    /** The app's version, under everything. */
    version: (version: string) => `Version ${version}`,
    danger: {
      deleteAccount: "Delete my account",
      delete: "Delete…",
      /** Every hand in the store, here and on the account. */
      deleteHands: "Delete all hands",
      deleteHandsTitle: "Delete all hands?",
      deleteHandsBody: (count: number) =>
        `${hands(count)} will be deleted here and from your Rail account. This cannot be undone.`,
      deleteHandsType: (count: number) => `Type ${n(count)} or DELETE`,
      deleteHandsConfirm: "Delete all",
      deleteHandsDone: (count: number) => `${hands(count)} deleted`,
      deleteHandsNone: "No hands to delete",
      openFailed: (reason: string) => `The browser did not open: ${reason}`,
    },

    /** Settings, Folders (R1.5; guideline §3 "Upravljanje mapama"). */
    folders: {
      heading: "Hand-history folders",
      body: "Rail reads new hands from these folders as your poker rooms write them.",
      loading: "Loading folders…",
      notRunning: (reason: string) => `Import is not running: ${reason}`,
      loadFailed: (reason: string) => `Could not load the folders: ${reason}`,
      empty: "No folders are watched yet. Add one, or let Rail look for your poker rooms' folders.",
      add: "Add a folder…",
      choosing: "Choosing…",
      findAgain: "Find folders again",
      setup: "Open the setup screen",
      list: "Watched folders",
      foldersRow: "Folders",
      find: "Find folders",
      more: (path: string) => `More for ${path}`,
      edit: "Edit folder…",
      editHeading: "Edit folder",
      change: "Change…",
      refusedPill: (count: number) => `${n(count)} refused`,
      notWatched: "Not watched",
      done: "Done",

      search: {
        heading: "Folders Rail found",
        searching: "Looking for your poker rooms' folders…",
        failed: (reason: string) => `Could not look for folders: ${reason}`,
        noneNew: "No new folders found: every folder Rail knows of is already watched.",
        found: (count: number) =>
          count === 1 ? "Rail found 1 folder that is not watched yet." : `Rail found ${count} folders that are not watched yet.`,
        existingHeading: "Hands already in these folders",
        confirm: (count: number) => (count === 1 ? "Watch 1 folder" : `Watch ${count} folders`),
        adding: "Adding…",
        added: (count: number) => (count === 1 ? "Rail is watching 1 more folder." : `Rail is watching ${count} more folders.`),
        close: "Close",
        watch: "Watch",
      },

      room: "Room",
      roomAuto: "Detect per file",
      never: "Never",
      handsToday: "Hands today",
      hands: "Hands",
      files: "Files",
      problems: "Problems",
      fileErrors: (count: number) => (count === 1 ? "1 file cannot be read" : `${count} files cannot be read`),
      pending: (count: number) =>
        count === 1 ? "1 file is waiting for its hand to finish" : `${count} files are waiting for their hand to finish`,
      quarantined: (count: number) => (count === 1 ? "1 hand refused" : `${count} hands refused`),

      refusedHeading: (path: string) => `Refused hands in ${path}`,

      settingsOf: (path: string) => `Settings for ${path}`,
      enabled: "Watch this folder",
      recursive: "Include subfolders",
      pollOnly: "Check for changes by polling",
      pollOnlyHint: "For network folders, whose change notifications may not arrive: Rail looks every few seconds.",
      changePath: "Change folder…",
      remove: "Remove…",
      saved: "Saved.",
      roomSaved: (count: number) =>
        count === 0
          ? "Saved."
          : count === 1
            ? "Saved. 1 file is read again as this room's."
            : `Saved. ${count} files are read again as this room's.`,
      actionFailed: (reason: string) => `Could not change the folder: ${reason}`,

      folder: "Folder",
      cancel: "Cancel",
      addHeading: "Add a folder",
      addHint: "Any folder works, on this computer, an external drive or a network share.",
      addConfirm: "Watch this folder",
      adding: "Adding…",
      addedOne: (path: string) => `Rail is watching ${path}.`,
      addFailed: (reason: string) => `Could not add the folder: ${reason}`,
      existingHeading: "Hands already in this folder",

      moveHeading: "Change this folder",
      moveFrom: "Now",
      moveTo: "New folder",
      moveBody:
        "If the new folder holds the same files (you moved or copied it), Rail continues where it stopped. Otherwise it reads the new folder, and the hands already imported from the old one stay in Rail.",
      moveConfirm: "Use the new folder",
      moving: "Changing…",
      moved: (moved: number, detached: number) =>
        moved === 0
          ? "Done. Rail reads the new folder; the old folder's hands stay in Rail."
          : detached === 0
            ? `Done. ${moved === 1 ? "1 file continues" : `${moved} files continue`} where it stopped.`
            : `Done. ${moved === 1 ? "1 file continues" : `${moved} files continue`} where it stopped; ${
                detached === 1 ? "1 file was" : `${detached} files were`
              } not found there, and its hands stay in Rail.`,

      removeHeading: "Remove this folder?",
      removeBody: (hands: number) =>
        hands === 0
          ? "Rail stops watching it. Nothing in the folder is deleted."
          : `Rail stops watching it. The ${hands === 1 ? "hand" : `${hands} hands`} already imported from it stay in Rail, and nothing in the folder is deleted.`,
      removeConfirm: "Remove folder",
      removing: "Removing…",
      removed: (path: string) => `Rail no longer watches ${path}. Its hands stay.`,
    },

    /** Settings, Your statistics (R2.10; guideline §5 "Custom statistike"). */
    custom: {
      heading: "Your statistics",
      body: "Count what the standard statistics do not. A counter is a rule over every decision in your hands - when a decision is a chance, and what counts as taking it - and the statistic shows it through a formula, with its own label, colours and minimum sample. Rail counts a new counter over all your hands in the background; Reports lists the result with the other statistics.",
      loading: "Loading your statistics…",
      loadFailed: (reason: string) => `Could not load your statistics: ${reason}`,
      empty: "No statistics of your own yet.",
      list: "Your statistics",
      columns: {
        name: "Statistic",
        value: "All your hands",
        status: "Counted",
        actions: "Actions",
      },
      add: "New statistic",
      edit: "Edit",
      editNamed: (name: string) => `Edit ${name}`,
      delete: "Delete",
      deleteNamed: (name: string) => `Delete ${name}`,
      deleteHeading: "Delete this statistic?",
      deleteBody: (name: string) => `${name} and everything counted for it go. Your hands stay as they are.`,
      deleteConfirm: "Delete statistic",
      deleting: "Deleting…",
      deleteRefused: (reader: string) => `${reader} reads this statistic's counters. Change or delete that one first.`,
      counting: (done: number, total: number) => `Counting: ${n(done)} of ${hands(total)}`,
      counted: (total: number) => `Over ${hands(total)}`,
      formulaOnly: "From the standard counters",
      broken: "This version of Rail cannot show it:",
      form: {
        newHeading: "New statistic",
        editHeading: (name: string) => `Edit ${name}`,
        name: "Name",
        nameHint: "As tables and reports list it.",
        label: "Short label",
        labelHint: "What a HUD panel prints: a few characters.",
        description: "Description",
        descriptionHint: "One sentence; shown when the pointer rests on the name.",
        id: "Id",
        idHint: "Formulas name the counter by it: the id for the chances taken, id_opp for the chances. Lower case letters, digits and _.",
        group: "Group",
        groups: {
          preflop: "Preflop",
          postflop: "Postflop",
          showdown: "Showdown",
          results: "Results",
        },
        predicate: "Counter",
        predicateHint:
          "Empty: a formula over the standard counters only. Otherwise start with first, any or each; then when a decision is a chance; after => what counts as taking it. Example: first street = flop and facing_cbet => action = fold",
        formula: "Formula",
        formulaHint: (id: string) =>
          `Empty: pct(${id}, ${id}_opp), how often the chance was taken. Numbers, + - * /, pct(made, chances), sum(...), and every counter's name.`,
        unit: "Shown as",
        units: {
          percent: "Percent",
          ratio: "Ratio",
          count: "Count",
          bb: "Big blinds",
          bb_per_100: "bb/100",
          money: "Money",
        },
        decimals: "Decimals",
        sampleMin: "Full weight from",
        sampleMinHint: "Below this sample the value fades in tables and on the HUD.",
        sampleOf: "Sample",
        sampleOfHint: "A formula for the sample, needed when the formula is not pct(made, chances).",
        bands: "Colours",
        bandsHint: "A value below a limit takes that band's colour; the last band takes the rest. None: no colour.",
        below: "Below",
        rest: "The rest",
        remove: "Remove",
        addBand: "Add a band",
        removeBand: (index: number) => `Remove band ${index}`,
        tones: {
          "very-low": "Very low",
          low: "Low",
          normal: "Normal",
          high: "High",
          "very-high": "Very high",
        },
        save: "Save",
        saving: "Saving…",
        cancel: "Cancel",
        nameMissing: "Give it a name and a short label.",
        checking: "Checking…",
        problems: "What to fix",
        preview: "Preview",
        previewSample: (count: number) => `On your last ${hands(count)}`,
        previewAll: (count: number) => `Over all your hands (${hands(count)})`,
        previewCounts: (made: number, opp: number) => `Taken ${n(made)} times of ${n(opp)} chances`,
        noValue: "No value: no chance in these hands.",
        afterSave: "Once saved, Rail counts it over all your hands in the background.",
        saveFailed: (reason: string) => `Could not save: ${reason}`,
        reference: "Fields and examples",
        fields: "Fields a counter can read",
        fieldKinds: {
          bool: "yes or no",
          number: "number",
          choice: "one of",
        },
        examples: "Examples (click one to use it)",
        exampleNames: {
          cbet3bet: "Flop cbet in 3-bet pots",
          foldCbetMultiway: "Fold to a flop cbet, multiway",
          smallCbet: "Small flop cbet (40% of the pot or less)",
          bigOpen: "Open raise above 3 big blinds",
          shortShove: "Open shove with 15 big blinds or less",
          riverCallBig: "River call against a bet of the pot or more",
        },
      },
    },

    appearance: {
      heading: "Appearance",
      theme: "Theme",
      system: "Match the system",
      dark: "Dark",
      light: "Light",
      density: "Density",
      comfortable: "Comfortable",
      compact: "Compact",
      language: "Language",
      languages: {
        en: "English",
        hr: "Hrvatski",
      },
    },

    /** The RNG box (`rng_box.rs`): its switch. */
    rng: {
      show: "Show the RNG while you play",
      hint: "One number from 1 to 100 on your screen while a poker table is open. Click it for a new one.",
      always: "Show without a table",
      alwaysHint: "Keeps the RNG on screen with no poker table open, as a standalone RNG. Off, it shows with the first table Rail detects and goes with the last.",
      lock: "Lock RNG",
      lockHint: "Locked, the box stays where it is: it can't be dragged or resized. Clicks still roll.",
      placedInCorner: "Top-right corner",
      placedByYou: "Where you put it",
      reposition: "Reposition",
      repositionHint: "Brings the box to the middle of the screen and unlocks it, so you can drag it where you want.",
      boxSize: "Box size",
      width: "Width",
      height: "Height",
      numberSize: "Number size",
      background: "Background",
      color: "Number colour",
      theme: "Theme",
      dragHint: "Unlocked, drag the box to move it and its corner to resize it. Right-click the box for these settings.",
      panelTitle: "RNG",
      close: "Close",
      resetLook: "Reset look",
      hide: "Hide RNG box",
      hideHint: "Switches the RNG off. Turn it back on in Settings > RNG, or with the RNG show / hide hotkey.",
    },
    startup: {
      heading: "Startup",
      startAtLogin: "Start Rail when you log in",
    },

    about: {
      heading: "About",
      version: "Version",
      core: "Core",
      handFormat: "Hand format",
      parsers: (count: number) => (count === 1 ? "1 parser" : `${n(count)} parsers`),
      sites: "Rooms in sites.json",
      configError: (reason: string) => `sites.json did not load: ${reason}`,
      logs: "Log files",
      settingsFile: "Settings file",
      unknown: "Unknown",
    },
  },

  /** Debug builds only (`import.meta.env.DEV`); never shipped. */
  dev: {
    heading: "Developer: convert one file",
    note: "Debug builds only. Runs the Rust core on a file and shows what came out.",
    pick: "Choose a file…",
    running: "Converting…",
    file: "File",
    encoding: "Encoding",
    detected: "Detected",
    detectedAs: (parser: string, permille: number) => `${parser} (${permille} ‰)`,
    nothing: "None",
    hands: "Hands",
    refused: "Refused",
    byParser: "By parser",
    firstRefusals: "First refusals",
    unrecognized: "No parser claims this file (it would go to the unsupported-format registry).",
    problem: (kind: string) => `Not readable as text: ${kind}`,
    error: (message: string) => `The core threw: ${message}`,
    millis: (ms: number) => `${ms} ms`,
    time: "Time",
  },

  /** Debug builds: the background statistics pass (R2.3). */
  devStats: {
    heading: "Developer: statistics",
    note: "Debug builds only. The background pass that rebuilds the statistics and computes the all-in EV of preflop all-ins.",
    activity: "Doing",
    activities: {
      idle: "Nothing",
      rebuilding: "Recomputing the statistics",
      indexing: "Sorting the opponents of new hands",
      counting: "Counting your own statistics",
      computing: "Computing all-in EV",
      "recomputing-ev": "Recomputing all-in EV",
      "paused-backfill": "Waiting for the import to finish",
      "paused-tables": "Recomputing and all-in EV wait while tables are open",
      stopped: "Stopped",
    },
    rebuild: "Recompute",
    rebuildProgress: (done: number, total: number) => `${done} of ${total} hands`,
    evRecompute: "All-in EV again",
    none: "None",
    evPending: "Hands waiting for all-in EV",
    evComputed: "All-in EV computed",
    evTime: (n: number, ms: number) => `${n} hands in ${(ms / 1000).toFixed(1)} s`,
    rebuildButton: "Rebuild statistics",
    evButton: "Compute all-in EV again",
    rebuildStarted: (n: number) => `Recomputing the statistics of ${n} hands.`,
    evQueued: (n: number) => `Computing the all-in EV of ${n} hands again.`,
  },

  /**
   * A recompute after an upgrade (R2.11): the new numbers are worked out
   * beside the ones shown and replace them, whole, when done. On Reports,
   * Hands, Players and Settings.
   */
  recompute: {
    rows: (done: number, total: number) =>
      `Updating your statistics to this version of Rail: ${n(done)} of ${hands(total)}. You see the previous numbers until it is done.`,
    segments: (done: number, total: number) =>
      `Regrouping your statistics by game: ${n(done)} of ${hands(total)}. You see the previous grouping until it is done.`,
    ev: (done: number, total: number) =>
      `Computing all-in EV again: ${n(done)} of ${hands(total)}. You see the previous all-in EV until it is done.`,
    filling: (done: number, total: number) =>
      `Working out your statistics: ${n(done)} of ${hands(total)}. The numbers grow as it goes.`,
    pausedTables: "It waits while poker tables are open.",
    pausedImport: "It waits for the import to finish.",
  },

  /** A folder's backfill in progress, on Today and the folder cards (R1.6). */
  backfill: {
    of: (path: string) => `Importing the hands in ${path}`,
    title: (percent: number) => `Importing old hands: ${percent}%`,
    estimating: "Estimating the time left…",
    left: (seconds: number) =>
      seconds < 60
        ? "Less than a minute left"
        : seconds < 5400
          ? `About ${Math.round(seconds / 60)} min left`
          : `About ${Math.round(seconds / 3600)} h left`,
    detail: (mbDone: string, mbTotal: string, filesDone: string, filesTotal: string, hands: string) =>
      `${mbDone} of ${mbTotal} MB · ${filesDone} of ${filesTotal} files · ${hands} hands so far`,
  },

  /** Refused hands: the app-wide view in Settings, the raw text, "try again" (R1.6). */
  refused: {
    heading: "Refused hands",
    lead: "Hands Rail could not read, from every folder. They are kept with their text, so a later version can read them.",
    loading: "Loading refused hands…",
    loadFailed: (reason: string) => `Could not load the refused hands: ${reason}`,
    none: "No refused hands.",
    total: (count: number) => (count === 1 ? "1 hand was refused." : `${n(count)} hands were refused.`),
    more: (shown: number, total: number) => `Showing the ${n(shown)} most recent of ${n(total)}.`,
    reason: "Reason",
    file: "File",
    room: "Room",
    played: "Played",
    unknown: "Unknown",
    text: "Text",
    showText: "Show text",
    showTextOf: (file: string) => `Show the text of the refused hand in ${file}`,
    textHeading: "Refused hand",
    textLabel: "The hand as the room wrote it",
    textLoading: "Loading the text…",
    textFailed: (reason: string) => `Could not load the text: ${reason}`,
    gone: "This hand is no longer refused: it was read again.",
    parser: "Parser",
    parserVersion: (parser: string, version: string) => `${parser}, version ${version}`,
    noParser: "No parser recognised it",
    copy: "Copy the text",
    copied: "Copied.",
    copyFailed: "Could not copy. Select the text and copy it yourself.",
    close: "Close",
    retry: "Try again after an update",
    retrying: "Reading again…",
    upToDate: "These hands were refused by this version's parsers.",
    retried: (files: number) =>
      files === 0 ? "Nothing to read again." : files === 1 ? "1 file is being read again." : `${files} files are being read again.`,
    retryFailed: (reason: string) => `Could not read them again: ${reason}`,
    /** The Refused hands screen (`#/refused`). */
    olderParser: (count: number) =>
      count === 1 ? "1 hand was refused by an older parser" : `${n(count)} hands were refused by an older parser`,
    tryAgain: "Try again",
    all: "All",
    reasons: "Reasons",
    allFolders: "All folders",
    folder: "Folder",
    details: "Details",
    handTime: "Hand time",
    lastSeen: "Last seen",
    range: (from: number, to: number, total: number) => `${n(from)}–${n(to)} of ${n(total)}`,
    pages: "Pages",
    previous: "Previous page",
    next: "Next page",
    page: (page: number) => `Page ${n(page)}`,
  },

  /** The Hands screen (R2.7a). */
  hands: {
    // The list, the filter row and the saved filters: the shared screen's words
    // (R4.5b, `@rail/ui/strings/hands.en.ts`).
    ...handsUiEn,
    unavailable: "Your hands are only available inside the Rail app.",
    empty: "No hands yet. They appear here as Rail imports them from your hand-history folders.",
    rebuilding: (done: number, total: number) =>
      `Updating the hand list after an upgrade: ${n(done)} of ${hands(total)}. The list fills as it goes.`,
    /** A hand list's right-click menu (Hands, Live): the chosen hands. */
    actions: {
      label: (count: number) => (count === 1 ? "Hand" : hands(count)),
      replay: (count: number) => (count === 1 ? "Replay hand" : `Replay ${hands(count)}`),
      export: (count: number) => (count === 1 ? "Export hand to .txt" : `Export ${hands(count)} to .txt`),
      delete: (count: number) => (count === 1 ? "Delete hand…" : `Delete ${hands(count)}…`),
      /** The "Tag" submenu: tags put on or taken off the chosen hands. */
      mark: "Tag",
      /** The bar at the window's foot while two or more hands are chosen. */
      bar: {
        replay: "Replay",
        tag: "Tag",
        export: "Export .txt",
        delete: "Delete",
        clear: "Clear the selection",
      },
      /** Deleting hands: the confirmation, with the count. */
      remove: {
        title: (count: number) => (count === 1 ? "Delete this hand?" : `Delete ${hands(count)}?`),
        body: "Deleted here and from your Rail account. This cannot be undone.",
        confirm: "Delete",
        cancel: "Cancel",
        deleting: "Deleting…",
        progress: (done: number, total: number) => `${n(done)} of ${hands(total)}`,
        done: (count: number) => (count === 1 ? "Hand deleted" : `${hands(count)} deleted`),
        failed: (reason: string) => `The hands were not deleted: ${reason}`,
      },
      /** The suggested file name, without ".txt". */
      fileName: (date: string) => `Rail hands ${date}`,
      exported: (count: number, path: string) => `Saved ${hands(count)} to ${path}`,
      missing: (count: number) => `${hands(count)} no longer in your hand store, left out`,
      exportFailed: (reason: string) => `The hands were not saved: ${reason}`,
      dismiss: "Dismiss",
    },
    /** The replayer window's list of hands (after "Replay" on several). */
    replayList: {
      label: "Hands to replay",
      position: (at: number, count: number) => `${n(at)} of ${n(count)}`,
      show: "Show the hands",
      hide: "Hide the hands",
      previous: "Previous hand (↑)",
      next: "Next hand (↓)",
      noCards: "No cards",
    },
    panel: {
      label: "Hand",
      choose: "Choose a hand from the list to replay it here.",
      loading: "Loading the hand…",
      missing: "This hand is not in your hand store any more.",
      failed: (reason: string) => `The hand did not load: ${reason}`,
      close: "Close",
      openInWeb: "Open on the web",
      openInWebTitle: "Open this hand in your web library, at this point of the hand",
      /** The header button that opens the Solver tab at the hand's spot (`solver/handSpot.ts`). */
      openInSolver: "Solver",
      openInSolverTitle: "Open the Solver at this spot of the hand",
      solverLooking: "Finding the spot…",
      solverNone: "The Solver has no spot here: three or more saw the flop, or no table or line of the hand is in the charts.",
      /** The Solver tab opened from a hand on a spot that stands in for it (`solver/handSpot.ts`). */
      spotNote: {
        board: "≈ similar flop",
        boardTitle:
          "The library has no solve of this flop: the spot is shown on the nearest flop it holds, with the turn, river and the hero's cards carried over (a card pairing the flop pairs it here too, a flush card stays one).",
        flop: "≈ last flop decision",
        flopTitle:
          "The library has no turn or river of this flop (it was read from a similar flop): this is the hero's last flop decision.",
        preflop: "≈ preflop ranges",
        preflopTitle:
          "The library has no solve of this heads-up spot after the flop (a line it does not solve): these are the ranges the hand went to the flop with.",
        depth: (set: number, hand: number) => `≈ ${set}bb (hand ${hand}bb)`,
        depthTitle: "No chart set at the hand's stack depth: the nearest one is shown.",
      },
      localOnly: "Tags and notes stay on this computer for now.",
      potOddsHidden: "Pot odds are hidden while a poker table is open: Rail gives no help during play.",
      /** The share button beside full screen: the web's share link. */
      share: {
        button: "Share hand",
        creating: "Creating link…",
        heading: "Share this hand",
        hint: "Anyone with this link can replay the hand, no account needed. The players' names are hidden.",
        linkLabel: "Shareable link",
        copy: "Copy",
        copiedShort: "Copied",
        copied: "Link copied.",
        copyFailed: "Copying did not work: select the link and copy it.",
        open: "Open in browser",
        close: "Close",
        signedOut: "Sign in to create a share link. Anyone you send it to can open it without an account.",
        signIn: "Sign in",
        rateLimited: "That is a lot of links for one hour: try again later.",
        unavailable: "Sharing needs an account, and this build has none.",
        failed: (reason: string) => `Could not create a share link: ${reason}`,
        /** The link's names switch; the explanation is a tooltip, as on the web. */
        names: {
          label: "Players' names",
          hidden: "Hidden",
          shown: "Shown",
          saving: "Saving…",
          off: "Off",
          offText: "Hero, Villain1, Villain2… No table, hand number or time.",
          on: "On",
          onText: "Screen names as the room printed them.",
          failed: (reason: string) => `Could not change it: ${reason}`,
        },
        /** Opens the web's post preview in the browser. */
        forum: "Post to the forum",
        forumTitle: "Opens a preview of the post in your browser",
        forumFailed: (reason: string) => `Could not open the preview: ${reason}`,
      },
    },
  },

  /**
   * Players: the shared screen's words (`@rail/ui/strings/players.en.ts`,
   * R4.5c) and the app's own - only in the app, the empty list, the
   * rebuild and indexing lines, where the words are kept.
   */
  players: {
    ...playersUiEn,
    unavailable: "Players are only available inside the Rail app.",
    empty: "No opponents yet. They appear here as Rail imports hands from rooms that show screen names.",
    rebuilding: (done: number, total: number) =>
      `Updating the players after an upgrade: ${n(done)} of ${hands(total)}. The list fills as it goes.`,
    indexing: (count: number) =>
      `Rail is still sorting the opponents of ${count === 1 ? "1 recent hand" : `${n(count)} recent hands`}; until it has, “hands with this player” and the breakdown by position leave ${count === 1 ? "it" : "those hands"} out.`,
    profile: {
      ...playersUiEn.profile,
      localOnly: "Colours, labels and notes stay on this computer for now; they will sync with your player notes on the web later.",
    },
  },

  /** The command palette (Cmd/Ctrl + K; R2.7a: hands by id and the screens). */
  reports: {
    // The summary, the graph's card, the statistics and the breakdowns: the
    // shared screen's words (R4.5c, `@rail/ui/strings/reports.en.ts`).
    ...reportsUiEn,
    unavailable: "Reports are only available inside the Rail app.",
    empty: "No hands yet. Reports fill in as Rail imports your hand histories.",
    rebuilding: (done: number, total: number) =>
      `Updating the statistics after an upgrade: ${n(done)} of ${hands(total)}. The numbers grow as it goes.`,
    graph: {
      ...reportsUiEn.graph,
      notEnough: "Not enough hands yet to draw a curve.",
    },
  },

  palette: {
    label: "Command palette",
    placeholder: "Hand number, player, screen or command",
    empty: "Nothing found. Type a hand's number as the room printed it, the start of a player's name, or a command.",
    results: (count: number) => (count === 0 ? "No results" : count === 1 ? "1 result" : `${n(count)} results`),
    recent: "Recent",
    screens: "Screens",
    hands: "Hands",
    reports: "Reports",
    report: (name: string) => `Report: ${name}`,
    searching: "Searching…",
    screen: (name: string) => name,
    goTo: "go to open screen",
    hand: (id: string) => `Hand #${id}`,
    handDetail: (room: string, stakes: string, date: string) => `${room} · ${stakes} · ${date}`,
    players: "Players",
    player: (name: string) => `Player: ${name}`,
    playerDetail: (room: string, count: number) => `${room} · ${hands(count)} together`,
    savedFilters: "Saved filters",
    savedFilter: (screen: string, name: string) => `${screen}: ${name}`,
    savedFilterDetail: "Apply the saved filter",
    settings: "Settings",
    section: (name: string) => `Settings: ${name}`,
    sections: {
      account: "Account and sync",
      folders: "Hand-history folders",
      refused: "Refused hands",
      statistics: "Your statistics",
      hud: "HUD",
      appearance: "Appearance and language",
      startup: "Startup",
      rng: "RNG",
      about: "About",
    },
    commands: "Commands",
    command: {
      pauseImport: "Pause import",
      resumeImport: "Resume import",
      syncNow: "Sync now",
      themeDark: "Use the dark theme",
      themeLight: "Use the light theme",
      themeSystem: "Match the system's theme",
      compact: "Compact lists and tables",
      comfortable: "Comfortable lists and tables",
      language: "Switch to Croatian (Hrvatski)",
      refused: "Show refused hands",
      feedback: "Send feedback: report a bug, request a feature or ask a question",
      current: "In use",
    },
    keywords: {
      import: "import watch folders pause resume start",
      sync: "sync upload web send",
      theme: "theme dark light mode appearance colours",
      density: "density compact comfortable rows spacing size",
      language: "language croatian hrvatski english jezik",
      refused: "refused quarantine errors unreadable",
      feedback: "feedback report bug issue problem feature request idea question help contact support",
      settings: "settings preferences options update upgrade version",
    },
    hints: {
      move: "move",
      open: "open",
      close: "close",
    },
  },

  /** A10 (R3.8): what the app hides while a poker table is open. */
  duringPlay: {
    hidden: "Hidden while a poker table is open: Rail gives no help during play. It is back when the tables close.",
  },

  /** The analysis (R5.4): its screen, the background run's status, a hand's grades. */
  analysis: {
    tabsLabel: "Analysis sections",
    tabs: { stats: "Analytics", leaks: "Top leaks", multiway: "Multiway ≈", bomb: "Bomb pots ≈" },
    /** The Analytics section (docs/ANALYTICS.md): your stats against their targets. */
    analytics: {
      empty: "No hands yet.",
      /** The empty state's one way on (docs/ANALYTICS.md Step 12). */
      emptyLink: "Import hand histories →",
    },
    unavailable: "The analysis is only available inside the Rail app.",
    loading: "Opening the analysis…",
    status: {
      label: "The analysis",
      starting: "The analysis starts shortly after Rail opens.",
      running: (done: number, total: number) => `Analysing your hands: ${n(done)} of ${hands(total)} done.`,
      idle: (total: number) => `All ${hands(total)} analysed.`,
      empty: "No hands to analyse yet.",
      waiting: {
        paused: "The analysis is paused.",
        tables: "The analysis waits while a poker table is open.",
        backfill: "The analysis waits while your folders are imported.",
        statistics: "The analysis waits for the statistics to be worked out.",
        store: "The hand store did not open.",
        plan: "The analysis is part of Rail Pro.",
      },
      offline: "The flop library cannot be reached: flops are graded without it for now, and those hands are analysed again once it answers.",
      /** The progress bar's count: what is left of the hands to analyse. */
      left: (left: number, total: number) => `${n(left)} of ${n(total)} hands left`,
      /** The time the rest should take at the current pace. */
      eta: (minutes: number) =>
        minutes < 1 ? "under a minute" : minutes < 60 ? `about ${minutes} min` : `about ${Math.floor(minutes / 60)} h ${minutes % 60} min`,
      progress: "Analysis progress",
      notAnalysable: (count: number) => `${hands(count)} cannot be analysed (another game, or no hero).`,
      error: (message: string) => `The last page did not finish: ${message}`,
      pause: "Pause",
      resume: "Resume",
      /** (2026-11-18) The hands under way: one month at a time, newest first. */
      analysing: (month: string) => (month ? `Analysing ${monthLong(month)}` : "Analysing hands without a date"),
      /** A month in the list under the bar. */
      month: (month: string) => (month ? monthShort(month) : "No date"),
      months: "Months",
      monthsLabel: "The analysis month by month",
      monthDone: "done",
      monthFirst: (month: string) => `Analyse ${month ? monthLong(month) : "these hands"} next`,
      /** Every hand: what is left of how many, about how long. */
      inAll: "In all",
      hide: "Hide the analysis progress",
      show: "Show the analysis progress",
    },
    /** The Top leaks tab's own labels (the leak words themselves are the web's). */
    leaks: {
      per100: "bb / 100",
      range: (low: string, high: string) => `95%: ${low}–${high}`,
      mistakes: "Mistakes",
      mistakesValue: (made: string, spot: string, rate: string) => `${made} of ${spot} (${rate})`,
      total: "Lost in all",
      confidence: "Confidence",
      confidenceLevels: { low: "Low", medium: "Medium", high: "High" } as Record<string, string>,
      trend: "Last 30 days",
      you: "You",
      target: "Target",
      sample: (graded: string, hands: string) => `${graded} graded decisions · ${hands} hands`,
      examples: "Example hands",
      columns: {
        date: "Date",
        stakes: "Stakes",
        position: "Pos",
        cards: "Cards",
        decision: "Decision",
        grade: "Grade",
        evLoss: "EV lost",
      },
      took: (taken: string, best: string) => `${taken} · best ${best}`,
      bb: (value: string) => `${value} bb`,
    },
    hand: {
      open: "Analysis",
      openTitle: "Open this hand's decision-by-decision grades",
      back: "Open in Hands",
      backToList: "Back",
      loading: "Analysing the hand…",
      notFound: "This hand is not in your store.",
      notStored: "Analysed now; the background run stores it when it gets there.",
      failed: (message: string) => `The hand could not be analysed: ${message}`,
      summary: (grade: string, evLoss: string) => `Worst grade ${grade}, ${evLoss} lost in all.`,
      street: "Street",
      action: "You",
      best: "Best",
      grade: "Grade",
      source: "Graded by",
      notes: (count: number) => (count === 1 ? "1 note" : `${count} notes`),
      bb: (value: string) => `${value} bb`,
      grades: { perfect: "Perfect", good: "Good", inaccurate: "Inaccurate", mistake: "Mistake", blunder: "Blunder" } as Record<
        string,
        string
      >,
      /** (R5.5) A tournament push/fold grade: what it was measured in, the stacks, the payouts, the matchups. */
      icm: {
        heading: "Tournament (push/fold)",
        modelIcm: "Prize equity (ICM)",
        modelChips: "Chip EV",
        chipsReasons: {
          "players-left-unknown": "the hand does not say how many players are left",
          "payouts-unknown": "neither the payouts nor the field size are known",
          "far-field": "more than 30 players are left",
        } as Record<string, string>,
        payouts: "Payouts",
        playersLeft: "Players left",
        stacks: "Stacks",
        you: "You",
        equity: "Prize equity",
        equityChips: "Share of the chips",
        option: "Option",
        evBb: "EV (bb)",
        fold: "Fold",
        push: "Push",
        call: "Call",
        player: "Player",
        calls: "Calls",
        bubbleFactor: "Bubble factor",
        riskPremium: "Risk premium",
        pushRange: (who: string, share: string) => `${who} pushes ${share} of hands`,
        sources: { standard: "standard", user: "yours", table: "everyone at this table" } as Record<string, string>,
        edit: "Payouts and players left",
        intro:
          "What the hand history does not say. Leave a field empty to keep the assumption. Saving sends this tournament's hands back to the analysis.",
        kind: "Kind",
        kindAuto: "As the hand reads",
        kinds: { sng: "Sit-and-go", spin: "Spin", mtt: "Multi-table" } as Record<string, string>,
        payoutsField: "Payouts, % per place",
        entrants: "Entrants",
        startingStack: "Starting stack (chips)",
        leftHere: "Players left at this hand",
        save: "Save",
        reset: "Back to the assumptions",
        saved: (count: number) => `Saved. ${count === 1 ? "1 hand goes" : `${count} hands go`} back to the analysis.`,
        cleared: "Your settings are gone; the hands are analysed again on the assumptions.",
        invalid: (code: string) => `Not saved: ${code}.`,
        unavailable: "Settings are kept by the Rail app.",
      },
    },
  },

  /** Compliance mode (R3.10): the HUD at the tables, and why it stays off where a room does not allow it. */
  hudStatus: {
    heading: "HUD",
    preferredSeat: "My client seats me at the bottom",
    preferredSeatAuto: "As the room's settings say",
    preferredSeatYes: "Yes, it turns the table",
    preferredSeatNo: "No, seats stay numbered",
    preferredSeatFailed: (reason: string) => `Not changed: ${reason}`,
    /** The answers to "my client seats me at the bottom", short, after "Seats:" in a room's menu. */
    seats: (answer: string) => `Seats: ${answer}`,
    seatsShort: { auto: "as the room says", yes: "me at the bottom", no: "as numbered" },
    /** The HUD screen's two views (`#/hud`, `#/hud/tables`): the header's pill. */
    views: { label: "HUD view", editor: "Editor", tables: "At the tables" },
    /** The header's status pill. */
    /** (#429) The header's lock: panels can't be dragged at the tables while on. */
    lock: {
      on: "Panels locked",
      off: "Lock panels",
      hintOn: "The HUD's panels stay where they are at the tables; a click still opens the popup. Click to unlock.",
      hintOff: "Keep the HUD's panels from moving when you click them at the tables.",
      failed: (reason: string) => `Not changed: ${reason}`,
    },
    pill: {
      running: "HUD running",
      tables: (count: number) => (count === 1 ? "1 table" : `${n(count)} tables`),
      ready: "HUD ready",
      noTables: "no tables open",
      starting: "HUD starting",
      off: "HUD off",
      permission: "Needs a permission",
      fix: "Fix ›",
      pro: "HUD is part of Pro",
      upgrade: "See Pro ›",
      signIn: "Sign in ›",
      checkAgain: "Check again ›",
    },
    /** At the tables: a card per game, its design and the rules that send a table elsewhere. */
    games: { cash: "Cash", mtt: "Tournaments", spin: "Spins" },
    panelOf: (design: string) => `The panel of ${design}`,
    rules: {
      summary: (count: number, first: string) => (count === 1 ? `1 rule: ${first} ›` : `${n(count)} rules: ${first}, … ›`),
      add: "+ Rule",
      label: (game: string) => `Rules: ${game}`,
      at: "At",
      use: "use",
      addRule: "+ Add rule",
      add1: "Add",
    },
    /** At the tables: the rooms, one row each. */
    rooms: {
      allowed: "Allowed",
      notAllowed: "Not allowed",
      noTable: "No table open",
      more: (count: number) => (count === 1 ? "1 more room not allowed" : `${n(count)} more rooms not allowed`),
      fewer: "Show fewer rooms",
      menu: (room: string) => `${room}: more`,
      listMenu: "The room list",
    },
    permissionInfo: "What the permission is for",
    loading: "Reading the HUD's status…",
    failed: (reason: string) => `The HUD's status could not be read: ${reason}`,
    unavailable: "The HUD's status is only available inside the Rail app.",
    off: "The HUD is not running.",
    offWhy: (reason: string) => `The HUD is not running: ${reason}`,
    starting: "The HUD is starting…",
    locked: "The HUD is part of Rail Pro: it does not start on this plan.",
    running: "The HUD is running.",
    noTables: "No table of a room Rail knows is open.",
    attached: (count: number) => (count === 1 ? "On 1 table:" : `On ${n(count)} tables:`),
    attachedLabel: "Tables with the HUD",
    tableAt: (room: string, table: string) => `${room} · ${table}`,
    untitled: "a table with no name in its title",
    waiting: "waiting for the table's first hand",
    refusedHeading: (count: number) => (count === 1 ? "1 table without the HUD" : `${n(count)} tables without the HUD`),
    refusedLabel: "Tables without the HUD",
    why: {
      prohibited: (room: string) => `${room}'s rules do not allow a HUD.`,
      withdrawn: (room: string) =>
        `${room}'s rules no longer allow a HUD: a re-check after this version of Rail was released switched it off.`,
      unknown: (room: string) => `${room}'s rules on HUDs are not established, and Rail treats unknown as no.`,
      notARoom: (room: string) =>
        `${room} is a network of rooms, not one room: each room's own rules decide, and none has been confirmed.`,
      unknownSite: "This window does not belong to a room Rail knows.",
    },
    policyLink: "Room's policy",
    policyPage: (room: string) => `The policy of ${room}, on its own site`,
    checked: (date: string) => `checked ${date}`,
    noOverride: "There is no switch to turn the HUD on here, by design: Rail only draws at tables whose room allows it.",
    explainSummary: "Why can't I enable the HUD here?",
    explain1:
      "Many poker rooms forbid HUDs or set rules for them, and breaking those rules can cost you your account. So Rail's HUD attaches to a table only when the room's own rules allow it: compliance mode, always on.",
    explain2:
      "For every room Rail keeps the rule it read on the room's own pages, the address of that page and the date it was read. A room whose rules forbid a HUD, or whose rules are not clear, gets no HUD: unknown counts as no.",
    explain3:
      "The list is checked again before every release, and between releases Rail picks up a corrected list from the web. An update can only switch a room off or add a restriction, never switch one on: that takes a new version of Rail.",
    explain4:
      "Statistics, reports and your hands work at every room either way. If a room's rules say otherwise than Rail does, tell us with a link to them.",
    roomsHeading: "Where the HUD may be used",
    notAllowedLead: (count: number) =>
      `Not allowed at ${count === 1 ? "1 room" : `${n(count)} rooms`}: forbidden, or the rules are not established`,
    noneAllowed: "No room: the list allows none.",
    listShipped: "Room list: the one this version of Rail came with.",
    listRemote: (date: string) => `Room list: updated from the web on ${date}. Updates can only make it stricter.`,
    lastUpdated: (time: string) => `Looked for an update ${time}: a newer list is in force.`,
    lastCurrent: (time: string) => `Looked for an update ${time}: none newer.`,
    lastRefused: (time: string) => `Looked for an update ${time}: the file was not valid and was not used; the list in force stays.`,
    lastFailed: (time: string) => `Looked for an update ${time}: not reached; the list in force stays.`,
    checkNow: "Look for an update now",
    checking: "Looking…",
    notes: "Not taken from the update, because it would have loosened the rules:",
    /** (R3.11) macOS: the Accessibility permission, which the HUD needs to see tables. */
    permission: {
      heading: "Rail needs the Accessibility permission to see your tables",
      why: "On a Mac, Rail's HUD finds a poker table by its window's title, and macOS lets an app read other apps' window titles only with the Accessibility permission. Rail reads the titles and where the windows are: nothing else.",
      not: "Rail does not record your screen, read what you type or click, or control other apps. It does not need Screen Recording or Input Monitoring.",
      steps:
        "Click the button: macOS asks about Rail and System Settings opens at Privacy & Security, Accessibility. Switch Rail on there. This screen notices by itself.",
      open: "Open System Settings",
      opening: "Opening…",
      waiting: "Waiting for the permission. Rail checks every few seconds.",
      failed: (reason: string) =>
        `System Settings did not open (${reason}). Open it yourself: Privacy & Security, Accessibility.`,
      stale:
        "Rail is already switched on in the list and this does not go away? Remove Rail from the list with the minus button and switch it on again: macOS can keep the permission for an older copy of Rail.",
      granted: "Accessibility permission granted: the HUD can see your tables.",
      noClient: "HUD on macOS: no supported poker client running.",
    },
  },

  /**
   * The nodelock (`src/solver/nodelock/`, `docs/NODELOCK.md` §5): lock a
   * player's strategy at a library decision and solve the rest against it,
   * on this computer. The app only; the web has none.
   */
  nodelock: {
    action: "Nodelock",
    actionTitle: (position: string) => `Lock ${position}'s strategy here and solve the rest against it, on this computer`,
    lockActor: (position: string) => `Lock ${position}`,
    editorLabel: (position: string) => `Nodelock: ${position}'s strategy`,
    close: "Close",
    modesLabel: "Set strategy by",
    modes: { hands: "Hands", range: "Range", classes: "Hand classes" },
    viewsLabel: "The grid shows",
    views: { range: "Range", classes: "Hand classes", combos: "Combos" },
    undo: "Undo",
    redo: "Redo",
    reset: "Reset",
    lockAll: "Lock all",
    unlockAll: "Unlock all",
    invert: "Invert locks",
    hold: (action: string) => `Keep ${action} as it is`,
    brush: "Paint with",
    brushHint: "Click or drag over hands. Painted hands are locked; the others adapt.",
    rangeHint: "Hands closest to indifference move first. The tick is GTO.",
    sizes: {
      bet: "Add a bet",
      raise: "Add a raise",
      pct: "Size, % of the pot",
      placeholder: "150",
      add: "Add",
      allIn: "All-in",
      reset: "Library sizes",
      remove: (action: string) => `Take ${action} away`,
      back: (action: string) => `Put ${action} back`,
      customHint: "This decision offers its own actions, so its tree is solved from scratch. A new size has no GTO.",
      errors: { tooSmall: "Type a size above 0.", there: "That size is already there.", noBet: "No chips are left for a bet here." },
    },
    classesHint: "Pick a class, then set how often it takes each action.",
    made: "Made hands",
    draws: "Draws",
    frequency: (action: string) => `${action}, % of the range`,
    current: "Current strategy",
    locked: (locked: number, reaching: number) => `${n(locked)} of ${n(reaching)} combos locked`,
    cellLabel: (hand: string, mix: string, locked: boolean) => `${hand}: ${mix}${locked ? ", locked" : ""}`,
    toggleLock: (hand: string) => `Lock or unlock ${hand}`,
    pickCell: "Pick a hand in the grid to see its combos.",
    suggestions: "Suggestions",
    earlierLabel: "Lock earlier nodes",
    earlier: { none: "None", player: "This player's", all: "All" },
    accuracyLabel: "Accuracy",
    accuracy: { standard: "Standard 1%", quick: "Quick 2.5%" },
    solve: "Solve on this computer",
    speedLabel: "Speed",
    speeds: { slow: "Slow", medium: "Medium", fast: "Fast" },
    /** What a speed uses: under the choice, and on each option. */
    speedLine: (threads: number, cores: number, memoryMb: number) =>
      `${n(threads)} of ${n(cores)} cores · about ${memoryMb >= 1000 ? `${n(Math.round(memoryMb / 100) / 10)} GB` : `${n(Math.round(memoryMb / 10) * 10)} MB`}`,
    noEngine: "This build of Rail cannot solve nodelocks yet.",
    queued: "Another nodelock is solving: this one starts right after it.",
    startError: "The solve could not start. Try again.",
    nothingLocked: "Lock at least one hand first.",
    progress: (share: number | null, etaS: number | null) =>
      share === null ? "Estimating the time…" : `${Math.floor(share * 100)}%${etaS === null ? "" : ` · about ${clock(etaS)} left`}`,
    iterations: (iteration: number, exploitabilityPct: number | null) =>
      `Iteration ${n(iteration)}${exploitabilityPct === null ? "" : ` · ${n(Math.round(exploitabilityPct * 100) / 100)}% of the pot`}`,
    estimate: (seconds: number) => `≈ ${seconds < 60 ? `${n(Math.max(1, Math.round(seconds)))} s` : `${n(Math.round(seconds / 60))} min`} on this computer`,
    batch: (done: number, total: number) => `${n(done)} of ${n(total)} done`,
    cancelAll: "Cancel all",
    starting: "Starting the solve…",
    cancel: "Cancel",
    editLock: "Edit lock",
    compare: "Compare with GTO",
    removeLock: "Remove this lock",
    markLabel: "Locked: how",
    markAfter: (step: string) => `after ${step}`,
    markFrom: "From",
    markFixed: (fixed: number, reaching: number) => `${n(fixed)} of ${n(reaching)} combos fixed · the rest adapt`,
    markAllFixed: "All combos fixed",
    markRange: "Range",
    markPainted: "Hands painted",
    planAdds: (parent: string, street: "flop" | "turn") => `Adds to ${parent}'s ${street} locks: the ${street} is solved again`,
    planBuilds: (parent: string) => `Builds on ${parent}: the turn is solved from its result`,
    planSibling: (of: string, street: "flop" | "turn") => `A new lock beside ${of}: the ${street} is solved again`,
    planLibrary: (street: "flop" | "turn") => `A new lock on the library's solve: the ${street} is solved from GTO`,
    markOnlyNode: "The only locked decision: lock another one first, or go back to GTO in the Library",
    gto: "GTO",
    shareDelta: (delta: number) => `${delta >= 0 ? "+" : "−"}${n(Math.round(Math.abs(delta) * 1000) / 10)} pp`,
    shift: (label: string, gto: number, locked: number) => `${label} ${pct(gto)} → ${pct(locked)}`,
    solvedTo: (accuracy: number, seconds: number, engine: string) => `${n(Math.round(accuracy * 100) / 100)}% of the pot · ${clock(seconds)} · ${engine}`,
    engines: { native: "native engine", workers: "worker engine" } as Record<string, string>,
    ready: (name: string) => `Nodelock ready: ${name}`,
    failed: (name: string) => `Nodelock failed: ${name}`,
    sidebarSolving: "Nodelock solving",
    open: "Open",
    dismiss: "Dismiss",
    name: (who: string, board: string, ip: string, oop: string) => `${who} · ${board} · ${ip} vs ${oop}`,
    copyName: (name: string) => `${name} (copy)`,
    /** The Ranges step (§9.4): the ranges that reach the flop, a range lock. */
    ranges: {
      step: "Ranges",
      scope: "Change the ranges that reach the flop: the flop is solved again from them. Preflop is not solved again.",
      playersLabel: "Whose range",
      tab: (position: string, share: number) => `${position} ${pct(share)}`,
      changed: "Changed",
      weight: "Weight",
      weightLabel: "Weight to paint, % of each hand's combos",
      paintHint: "Click or drag over hands to paint them at this weight. The tick is GTO.",
      sets: { pairs: "Pairs", suited: "Suited", offsuit: "Offsuit", broadways: "Broadways", axSuited: "Ax suited", suitedConnectors: "Suited connectors" } as Record<string, string>,
      setTitle: (name: string) => `Paint every ${name.toLowerCase()} hand at this weight`,
      scaleLabel: "Percentage points of all hands",
      widen: "Widen",
      tighten: "Tighten",
      scaleTitle: "Whole hands from the range's edge: the strongest below its best first (to tighten, the weakest in it), by preflop equity against the other range",
      scaleBusy: "Working out preflop equity…",
      textLabel: (position: string) => `${position}'s range as text`,
      gridLabel: (position: string) => `${position}'s range: click or drag to paint`,
      textPlaceholder: "AA,KK,AKs,AQo:0.5,…",
      apply: "Apply",
      copy: "Copy",
      copied: "Copied",
      textError: (message: string) => `Not a range: ${message.replace(/^.*: /, "")}`,
      reset: "Reset to GTO",
      summary: (position: string, act: string, share: number, gto: number) => `${position} ${act} ${pct(share)} (GTO ${pct(gto)})`,
      diff: (added: number, removed: number) => `+${n(Math.round(added))} −${n(Math.round(removed))} combos`,
      combos: (combos: number) => `${n(Math.round(combos * 10) / 10)} combos`,
      cell: (hand: string, weight: number, gto: number) => `${hand}: ${pct(weight)} (GTO ${pct(gto)})`,
      next: (position: string) => `Lock ${position}`,
      nextTitle: (position: string) => `On to ${position}'s strategy at this decision; the ranges go with it`,
      solveRanges: "Solve these ranges",
      solveRangesTitle: "Solve the flop from these ranges, no decision locked",
      shift: (position: string, pp: number) => `${position} ${pp >= 0 ? "+" : "−"}${n(Math.abs(pp))}%`,
      lineage: (shifts: string) => `Ranges: ${shifts}`,
      name: (shifts: string, board: string) => `Ranges ${shifts} · ${board}`,
      turnFirst: "New ranges solve the flop first, then this decision on it: two solves.",
    },
    tabsLabel: "Solver",
    library: "Library",
    mine: "My nodelocks",
    libraryHint: "The clean GTO solve, no nodelocks",
    mineHint: "The spots you nodelocked, solved on this computer",
    customSolver: {
      tab: "Custom",
      tabHint: "Your own spot: both ranges, the pot, the stacks and every size, solved on this computer",
      none: "No custom solves yet. Set up a spot and solve it.",
      newSpot: "New spot",
      editSpot: "Edit spot as new",
      opening: "Opening the solve…",
      formLabel: "Custom spot",
      spot: "Spot",
      name: "Name",
      namePlaceholder: "Named after the spot",
      autoName: (oop: string, ip: string, board: string) => `${ip} vs ${oop} · ${board}`,
      board: "Flop",
      boardHint: "Pick three cards",
      clearBoard: "Clear",
      randomBoard: "Random flop",
      players: "Players",
      oop: "Out of position",
      ip: "In position",
      pot: "Pot",
      stack: "Effective stack",
      bb: "bb",
      rake: "Rake",
      rakeCap: "cap",
      ranges: "Ranges",
      fromLibrary: "From library",
      fromLibraryTitle: "Both ranges, the pot and the stacks of a line in Rail's charts",
      libraryTable: "Table",
      libraryLine: "Line",
      libraryLoad: "Use this line",
      libraryOne: (position: string) => `Only ${position}'s range`,
      libraryError: "The charts give no ranges for this line",
      lineName: (ip: string, oop: string, pot: string) => `${ip} vs ${oop} · ${pot}`,
      pots: { srp: "single raised", "3bp": "3-bet pot", "4bp": "4-bet pot", limped: "limped" } as Record<string, string>,
      saved: "Saved ranges",
      savedNone: "No saved ranges yet",
      saveRange: "Save range",
      saveRangeName: "Name of the range",
      saveRangeDefault: (position: string) => `${position} range`,
      deleteRange: (name: string) => `Delete ${name}`,
      loadRange: (name: string) => `Use ${name}`,
      clearRange: "Clear",
      allHands: "All hands",
      sizes: "Sizes",
      sizesHint: "Bets and raises as % of the pot. More sizes make a bigger tree: it takes longer and more memory.",
      betLabel: "Bet",
      raiseLabel: "Raise",
      allIn: "All-in",
      raiseCap: "Raises",
      raiseCapTitle: "Raises allowed after the first bet on the street",
      addSize: (kind: string) => `Add a ${kind.toLowerCase()} size`,
      removeSize: (size: string) => `Remove ${size}`,
      librarySizes: "Library sizes",
      problems: {
        board: "Pick three cards for the flop",
        pot: "The pot must be more than 0",
        stack: "The stack must be more than 0",
        rake: "Rake must be under 100% with a cap of 0 or more",
        range: (position: string) => `${position}'s range is empty`,
        sizes: (street: string, position: string) => `${street}: ${position}'s sizes are not valid`,
        raises: (street: string) => `${street}: raises must be 0–3`,
      } as const,
      solve: "Solve",
      solveTitle: "Solve this spot on this computer",
      solving: "Solving on this computer. It shows in the tree; Rail tells you when it is ready.",
      head: (oop: string, ip: string, pot: string, stack: string) => `${oop} vs ${ip} · pot ${pot} · stack ${stack}`,
      headTitle: "This custom spot's set-up",
      large: "A large tree: this solve can take a long time and a lot of memory.",
      sidebarSolving: "Custom solve running",
      ready: (name: string) => `Solve ready: ${name}`,
      failed: (name: string) => `Solve failed: ${name}`,
    },
    /** The Multiway tab (docs/MULTIWAY.md §5 M5): three-way flops solved on this computer. */
    multiway: {
      tab: "Multiway",
      tabHint: "Three-way flops, solved on this computer",
      tabSolving: "Multiway solve running",
      treeLabel: "Multiway solves",
      none: "No multiway solves yet",
      empty: "Walk a preflop line to a 3-way flop in the Library, then solve it here.",
      door: (players: string) => `A 3-way flop: ${players}. The library solves heads-up flops only; this one you can solve on this computer.`,
      doorMany: (count: number, players: string) => `A ${n(count)}-way flop (${players}): the library solves heads-up flops, and Multiway solves three players.`,
      doorButton: "Solve this 3-way spot",
      doorHint: "Opens the Multiway tab. Nothing starts yet.",
      and: "and",
      actsTitle: (order: number) => (order === 0 ? "Acts first after the flop" : order === 1 ? "Acts second after the flop" : "Acts third after the flop"),
      combos: (share: number, combos: number) => `${pct(share)} · ${n(Math.round(combos))} combos`,
      formLabel: "3-way spot",
      spot: "Spot",
      ranges: "Ranges",
      flop: "Flop",
      sizes: "Sizes",
      accuracy: "Accuracy",
      name: "Name",
      pot: "Pot",
      stack: "Stack",
      bb: (x: number) => `${n(Math.round(x * 100) / 100)} bb`,
      rake: (percent: number, cap: number) => (percent > 0 ? `Rake ${n(Math.round(percent * 1000) / 10)}% · cap ${n(cap)} bb` : "No rake"),
      act: (type: string, to: number | null) =>
        type === "raise" ? `Raise ${n(to ?? 0)}` : type === "bet" ? `Bet ${n(to ?? 0)}` : type === "call" ? "Call" : type === "check" ? "Check" : type,
      folded: (positions: string) => `${positions} fold`,
      fromChart: "From chart",
      fromChartTitle: "Back to what the charts play on this line",
      chartRange: "From chart",
      editedRange: "Edited",
      rangeHint: "What the charts play on this line. An edit changes this solve only.",
      presets: { fast: "Fast", standard: "Standard", custom: "Custom sizes" } as Record<string, string>,
      presetNotes: {
        fast: "One size a street, no raises",
        standard: "Two flop sizes, no raises: about twice as long",
        custom: "Your own sizes, the same for every player",
      } as Record<string, string>,
      bets: "Bets",
      raises: "Raises",
      noSizes: "None",
      allIn: "All-in",
      targets: { "2.5": "Quick · 2.5%", "1": "Fine · 1%" } as Record<string, string>,
      accuracyHint: "How far from an equilibrium, in % of the pot. The solve stops there, or when it stops improving.",
      memory: (mb: number, totalMb: number | null, storage: string) =>
        `About ${gb(mb)}${totalMb ? ` of ${gb(totalMb)}` : ""} · ${storage === "f32" ? "float32" : "16-bit"}`,
      budgetTitle: "Two fifths of this computer's memory: a solve may take that much",
      counting: "Counting the tree…",
      noEstimate: "Pick the flop to see the memory and time",
      time: (low: number, high: number) => `About ${minutes(low)}–${minutes(high)} min here · an estimate`,
      tooBig: "Too big for this computer",
      solve: "Solve on this computer",
      pickFlop: "Pick three flop cards",
      problems: {
        seats: "Multiway solves three players",
        board: "Pick three flop cards",
        range: (position: string) => `${position}'s range is empty`,
        pot: "The pot must be more than 0",
        stack: "The stack must be more than 0",
        sizes: "Every size must be above 0, at most three of a kind a street",
      },
      nodelockRunning: (name: string) => `A nodelock is solving (${name}). Start this one when it is done.`,
      otherRunning: "Another multiway solve is running. Start this one when it is done.",
      startError: (why: string) => `The solve could not start: ${why}`,
      loadingLine: "Reading the line's ranges…",
      lineError: "The charts give no ranges for this line.",
      solving: (name: string) => `Solving ${name}`,
      starting: "Building the tree and reserving memory…",
      saving: "Saving the solve…",
      line: (share: number | null, etaS: number | null, accuracy: number | null, iteration: number) =>
        share !== null
          ? `${Math.floor(share * 100)}%${etaS === null ? "" : ` · about ${clock(etaS)} left`}${accuracy === null ? "" : ` · ${n(Math.round(accuracy * 100) / 100)}% of the pot`}`
          : `Iteration ${n(iteration)}${accuracy === null ? "" : ` · ${n(Math.round(accuracy * 100) / 100)}% of the pot`}`,
      stats: { iteration: "Iteration", accuracy: "Accuracy, % of the pot", elapsed: "Elapsed", left: "Left, about", memory: "Memory" },
      target: (target: number) => `Target ${n(target)}%`,
      cancel: "Cancel",
      leave: "You can leave this tab: the solve goes on.",
      sparkLabel: "Accuracy by iteration, % of the pot",
      badge: {
        target: (accuracy: number) => `Accuracy ${n(Math.round(accuracy * 100) / 100)}%`,
        stopped: (accuracy: number) => `Stopped at ${n(Math.round(accuracy * 100) / 100)}%`,
        cancelled: "Cancelled",
        failed: "Failed",
      },
      done: (iterations: number, seconds: number, peakMb: number) => `${n(iterations)} iterations · ${clock(seconds)} · ${gb(peakMb)} at most`,
      stoppedWhy: "It stopped improving: saved with the accuracy it reached.",
      cancelledWhy: "Cancelled: the row stays in the tree, rough.",
      failedWhy: (why: string) => `The solve failed: ${why}`,
      deletedWhy: "Deleted while it ran.",
      ev: "EV",
      evTitle: "Each player's share of the pot under this solve, bb",
      resultNext: "The three players' strategies open here.",
      solveAgain: "Solve again",
      newSpot: "New spot",
      editSpot: "Edit spot as new",
      notFound: "This solve is not here any more.",
      /** The three-way result view (§5 M6). */
      result: {
        label: "The line",
        signedBb: (x: number) => {
          const r = Math.round(x * 100) / 100;
          return `${r > 0 ? "+" : r < 0 ? "−" : ""}${n(Math.abs(r))} bb`;
        },
        evTitle: (seat: string) => `${seat}'s EV here: net from the flop, over its range here, bb`,
        evsLabel: "Each player's EV here",
        folded: "folded",
        foldedTitle: (seat: string) => `${seat} folded`,
        folds: (seat: string) => `${seat} folds`,
        headsUp: (a: string, b: string) => `Heads-up from here: ${a} vs ${b}`,
        blocks: (seat: string) => `${seat}'s hand still blocks cards`,
        over: "Hand over",
        wins: (seat: string) => `${seat} wins the pot`,
        showdown: "Showdown",
        back: "Back",
        backTitle: "One step back",
        flop: "Flop",
        flopTitle: "Back to the flop's first decision",
        lock: "Lock",
        lockOff: "Nodelock on a 3-way solve comes after this version",
        solvingRiver: "Solving the river…",
        riverError: (why: string) => `This river could not be solved: ${why}`,
        retry: "Try again",
        toAct: "To act",
        inHand: "In the hand",
        outOfHand: "Out of the hand; its hands still block cards",
        combos: (combos: number) => `${n(Math.round(combos))} combos`,
        rangesLabel: "The three ranges here",
        openError: "This solve could not be opened.",
        /** Live turns with finer sizes (§5 M7). */
        turn: {
          label: "Turn sizes",
          stored: "As solved",
          storedTitle: "The turns as the solve stored them, in its own sizes",
          live: "Finer",
          liveTitle: "Re-solve each turn here with your own turn and river sizes, from the flop's ranges",
          street: (street: string, sizes: string) => `${street} ${sizes}`,
          /** A street's sizes, each list already joined ("33 · 75 · 125"); "" for none. */
          sizes: (bets: string, raises: string) => `${bets ? `${bets}%` : "check"} · all-in${raises ? ` · raise ${raises}%` : ""}`,
          edit: "Edit sizes",
          close: "Close",
          apply: "Solve with these sizes",
          estimate: (mb: number, low: number, high: number) => `About ${gb(mb)} · ${span(low, high)} here · an estimate`,
          counting: "Counting the tree…",
          tooBig: "Too big for a live turn: choose fewer sizes",
          noBets: "Each street needs a bet size",
          note: "Solved on this computer from the flop's ranges with your sizes, kept for this session.",
          cancel: "Cancel",
          cancelTitle: "Stop and go back to the solve's own turn",
          error: (why: string) => `This turn could not be solved: ${why}`,
          useStored: "Use the solve's turn",
          liveTag: "live",
          liveCard: (sizes: string) => `Re-solved here: ${sizes}`,
        },
      },
    },
    opening: "Opening the nodelock…",
    searchLabel: "Search nodelocks",
    status: { draft: "Draft", solving: "Solving", solved: "Solved", failed: "Failed", cancelled: "Cancelled" } as Record<string, string>,
    nodeAt: (position: string, street: string, path: string) => `${position} · ${street}${path ? ` · ${path}` : ""}`,
    streets: { flop: "Flop", turn: "Turn", river: "River" } as Record<string, string>,
    custom: "Custom",
    rename: "Rename",
    renameLabel: (name: string) => `New name for ${name}`,
    duplicate: "Duplicate and edit",
    delete: "Delete",
    deleting: "Deleting…",
    keep: "Keep",
    loadError: "Nodelocks could not be read.",
    openError: "This nodelock could not be opened.",
    retry: "Try again",
    actions: (name: string) => `Actions for ${name}`,
    /** My nodelocks' tree (§7.1). */
    tree: {
      label: "My nodelocks",
      pick: "Pick a nodelock, or lock a decision in the Library",
      none: "No nodelocks yet",
      noMatch: "No nodelock matches",
      newFolder: "New folder",
      newFolderName: "New folder",
      exportFile: "Export to file…",
      exportName: "Rail solves",
      importFile: "Open a solve file",
      exported: (rows: number, path: string) => `${n(rows)} ${rows === 1 ? "solve" : "solves"} saved to ${path}`,
      imported: (rows: number) => `${n(rows)} ${rows === 1 ? "solve" : "solves"} added from the file`,
      fileError: (message: string) => `The file could not be used: ${message}`,
      newFolderHere: "New folder here",
      search: "Search by name, cards or line",
      collapseAll: "Collapse all",
      toLockedSpot: "Go to the locked spot",
      hide: "Hide the list",
      show: "Show the list",
      resize: "Drag to resize the list",
      moveTo: "Move to…",
      topLevel: "Top level",
      menuMany: (count: number) => `${n(count)} items`,
      childStays: "A lock built on another one stays under it",
      solving: (share: number | null) => (share === null ? "Solving" : `Solving · ${Math.floor(share * 100)}%`),
      queued: "Waiting: starts when the solve before it ends",
      lockedNodes: (count: number) => (count === 1 ? "1 locked node" : `${n(count)} locked nodes`),
      deleteQuestion: (folders: number, locks: number, built: number) => {
        const extra = [
          folders ? (folders === 1 ? "1 folder" : `${n(folders)} folders`) : "",
          built ? (built === 1 ? "1 lock built on them" : `${n(built)} locks built on them`) : "",
        ].filter(Boolean);
        const total = locks + built;
        if (!total) return folders === 1 ? "Delete 1 empty folder?" : `Delete ${n(folders)} empty folders?`;
        return `Delete ${total === 1 ? "1 nodelock" : `${n(total)} nodelocks`}${extra.length ? ` (${extra.join(", ")})` : ""}?`;
      },
      deleteBody: "Removed from this computer. This cannot be undone.",
      deleteSolving: "The solve running is cancelled first.",
      cancelSolve: "Cancel the solve",
      cancelQueue: "Cancel every solve",
    },
  },

  /** The HUD popup (R3.8): a click on a player's panel at the table. */
  /** The RNG box (`src/rngBox/RngBox.tsx`). */
  rngBox: {
    label: (n: number | null) => (n === null ? "Random number" : `Random number ${n}. Click for a new one.`),
    hint: "Click for a new number, right-click for settings",
    hintUnlocked: "Click for a new number, drag to move, drag the corner to resize, right-click for settings",
  },

  hudPopup: {
    label: (player: string) => `${player}: the HUD popup`,
    close: "Close (Esc)",
    loading: "Loading…",
    failed: (reason: string) => `Not loaded: ${reason}`,
    none: "Click a player's panel at a table to see their numbers here.",
    you: "You",
    opaque: "This room hides screen names: these numbers are from this session only, and the seat takes no notes.",
    sample: (count: number) => (count === 1 ? "Over 1 hand" : `Over ${hands(count)}`),
    ownHands: "Hands you played only, as this room's rules ask.",
    together: "Hands together",
    noTogether: "None yet",
    resultCash: (bb: string, count: number) => `Cash: ${bb} bb over ${hands(count)}`,
    resultChips: (bb: string, count: number) => `Tournaments: ${bb} bb over ${hands(count)}`,
    stats: "Statistics",
    note: "Note",
    handsShort: (hands: string) => `${hands}h`,
    streets: { preflop: "Preflop", flop: "Flop", turn: "Turn", river: "River" },
    openInApp: "Open in Rail",
  },

  /** The HUD editor (R3.9): designs, presets, where each is used, a preview. */
  hudEditor: {
    loading: "Loading the HUD's designs…",
    failed: (reason: string) => `The HUD's designs could not be read: ${reason}`,
    designs: "Design",
    designPicker: "Design",
    presetsGroup: "Presets",
    yoursGroup: "Your designs",
    newGroup: "Start a new design",
    newFromOption: (name: string) => `New, from ${name}…`,
    presetName: (name: string) => `${name} (preset)`,
    untitled: "New design",
    copyOf: (name: string) => `${name}, my copy`,
    name: "Name",
    format: "Made for",
    formats: { cash: "Cash", mtt: "Tournament", spin: "Spin" },
    editingCopy: (name: string) => `Now editing your own copy of ${name}.`,
    save: "Save",
    saving: "Saving…",
    saved: "Saved. The HUD draws it at once.",
    savedUsed: (tables: string) => `Saved. The HUD now uses it for ${tables.toLowerCase()}.`,
    notSaved: "Not saved:",
    unsaved: "Unsaved changes",
    discard: "Discard",
    resetToPreset: (name: string) => `Reset to ${name}`,
    delete: "Delete",
    deleteConfirm: (name: string) => `Delete ${name}? Tables it was used on go back to their preset.`,
    deleteYes: "Delete",
    cancel: "Cancel",
    deleted: "Deleted.",

    panel: "Panel",
    cellsLabel: (rows: number, columns: number) => `The panel: ${rows} × ${columns} slots`,
    cellLabel: (label: string, row: number, column: number) =>
      `${label}, row ${row}, column ${column}: open its settings; Alt+arrows move it, Delete removes it`,
    thresholds: "Colours",
    thresholdsAll: "Every band",
    thresholdsN: (n: number) =>
      n === 0 ? "No colour" : n === 1 ? "1 threshold (low, normal)" : `At most ${n} thresholds`,
    legend: "Colour legend",
    labels: "My tags and labels",
    labelsHint: "Where the room allows it: Winamax. Never on PokerStars or ACR, which forbid labelling players.",
    announceAdded: (label: string, row: number, column: number) => `${label} added at row ${row}, column ${column}.`,
    announceMoved: (label: string, row: number, column: number) => `${label} moved to row ${row}, column ${column}.`,
    announceRemoved: (label: string) => `${label} removed from the panel.`,
    full: (max: number) => `The panel holds at most ${max} statistics.`,

    palette: "Statistics",
    paletteSearch: "Find a statistic",
    paletteHint: "Drag onto the panel or the popup",
    addNamed: (label: string, name: string) => `Add ${label} (${name}) to the panel`,
    onPanel: "on the panel",
    cards: "reads the cards",
    noMatch: "No statistic matches.",

    remove: "Remove",
    decimals: "Decimals",
    decimalsDefault: "Auto",
    minSample: "Full colour from",
    minSampleUnit: "hands",
    bands: "Colour bands",
    bandsNone: "This statistic is not coloured.",
    tones: {
      "very-low": "Very low",
      low: "Low",
      normal: "Normal",
      high: "High",
      "very-high": "Very high",
    },
    stack: "Only at some depths",
    stackHint: "The panel then changes with the stack: PokerStars and Winamax do not allow that, ACR does.",
    stackBelow: "Below (bb)",
    stackAtLeast: "From (bb)",

    popup: "Popup",
    popupPlayer: "Seat 4",
    popupHands: "1,213 hands ·",
    section: (n: number) => `Section ${n}`,
    sectionTitle: "Title",
    sectionTitleDefault: "Section",
    addSection: "Add a section",
    removeSection: (n: number) => `Remove section ${n}`,
    addToSectionNamed: (title: string) => `Add a statistic to ${title}`,
    removeFromSection: (label: string) => `Remove ${label}`,
    announcePopupAdded: (label: string, section: string) => `${label} is in ${section}.`,
    popupFull: (max: number) => `The popup holds at most ${max} statistics.`,

    preview: "Preview",
    room: "Room",
    seats: "Seats",
    seatsN: (n: number) => (n === 2 ? "Heads-up" : `${n}-max`),
    previewFailed: (reason: string) => `No preview: ${reason}`,
    previewLabel: (room: string, seats: string) => `The design at a ${seats} ${room} table`,
    panelAt: (seat: number) => `Panel at seat ${seat}: drag, or use the arrow keys, to move it`,
    panelMoved: (seat: number) => `The panel at seat ${seat} is kept where you put it.`,
    you: "You",
    stackBb: (bb: number) => `${bb} bb`,
    dragged: (count: number) => (count === 1 ? "1 panel moved" : `${count} panels moved`),
    resetDragged: "Put panels back",
    resetDone: (count: number) => (count === 1 ? "1 panel is back in place." : `${count} panels are back in place.`),

    roomRefused: (room: string) => `${room}: may not be used -`,
    roomNotes: (room: string) => `${room}: may be used; there -`,

    gameRows: { cash: "Cash tables", mtt: "Tournaments and sit-and-gos", spin: "Spins" },
    addRule: "Add rule",
    removeRule: (where: string) => `Remove the rule for ${where}`,
    allRooms: "Every room",
    sizeFilter: "Table size",
    allSizes: "Every size",
    game: "Game",
    design: "Design",
    assignTo: (room: string, format: string, size: string) => `Design for ${format} at ${room}, ${size}`,
    allFormats: "Every game",
    assignRefused: (room: string) => `Not for ${room}:`,
    assignedProblems: (room: string) => `At ${room} the HUD leaves out:`,

    designMenu: "More for this design",
    rename: "Rename…",
    renameTitle: "Rename the design",
    renameYes: "Rename",
    renamed: (name: string) => `Renamed to ${name}.`,
    duplicate: "Duplicate",
    deleteMenu: "Delete…",
    discarded: "Changes discarded.",
    editingNew: (name: string) => `Now editing ${name}, not saved yet.`,

    noRoom: "The panel has no empty slot left and cannot grow.",
    announceSize: (rows: number, columns: number) => `The panel is ${rows} × ${columns}.`,
    cannotShrink: "Only an empty last row or column can go.",
    sizeText: (rows: number, columns: number) =>
      `${rows === 1 ? "1 row" : `${rows} rows`} by ${columns === 1 ? "1 column" : `${columns} columns`}`,
    sizeTip: (rows: number, columns: number) => `${rows} × ${columns}`,
    resizeColumns: "Columns: drag the edge, or use Left and Right",
    resizeRows: "Rows: drag the edge, or use Up and Down",
    resizeBoth: (size: string) => `Panel size, ${size}: drag the corner, or use the arrow keys`,

    cellSettings: (label: string) => `${label} settings`,
    fewerHands: "Ten hands fewer",
    moreHands: "Ten hands more",
    bandPresets: {
      suggested: "Suggested",
      tighter: "Tighter game",
      looser: "Looser game",
      custom: "Custom",
      customMore: "Custom…",
    },
    bandLimit: (n: number) => `Limit ${n}`,
    resetSuggested: "Reset to suggested",
    tryValue: "Try a value",
    stackTo: "to",
    stackUnit: "bb",

    escKey: "esc",
    yoursShelf: "Yours",

    popupWinrate: "+14.2 bb/100",
    announceSectionAdded: "A new section is at the end of the popup.",
    renameSection: (title: string) => `Rename ${title}`,
    sectionEarlier: (n: number) => `Move section ${n} earlier`,
    sectionLater: (n: number) => `Move section ${n} later`,

    sizeShort: (n: number) => (n === 2 ? "HU" : `${n}-max`),

    problems: {
      version: "This design was made by a newer Rail.",
      nameTooLong: "The name is too long.",
      noCells: "The panel needs at least one statistic.",
      tooManyCells: "The panel has too many statistics.",
      columns: "The panel is at most 6 columns by 12 rows.",
      tooManyPopup: "The popup has too many sections or statistics.",
      titleTooLong: "A section's title is too long.",
      labels: "your colour tags, labels and notes (the room forbids labelling players)",
      roomNotAllowed: "The room does not allow a HUD.",
      unknownStat: (stat: string) => `${stat} is not a statistic any more.`,
      duplicateStat: (stat: string) => `${stat} is on the panel twice.`,
      heroOnlyStat: (stat: string) => `${stat} is about your own hands only; a panel shows every player.`,
      moneyStat: (stat: string) => `${stat} is money: an opponent's money is never shown.`,
      badWhen: (stat: string) => `${stat}: the stack range is empty.`,
      badBands: (stat: string) => `${stat}: the band limits must go up, and the last band has none.`,
      badDecimals: (stat: string) => `${stat}: at most 2 decimals.`,
      badSample: (stat: string) => `${stat}: the sample is too large.`,
      cardSplit: (stat: string) => `${stat} reads the cards (the room forbids statistics split by the cards)`,
      gameStateSwitching: (stat: string) => `${stat} shows by stack depth (the room forbids a display that changes with the stack)`,
      colourThresholds: (stat: string, count: number, max: number) =>
        `${stat} is coloured by ${count} thresholds (the room allows ${max})`,
    },
  },

  /**
   * The Tables screen (T5): table tiling - the layout in force, re-tile, on
   * or off, the displays with the tables on them, the rooms, the hotkeys.
   */
  tables: {
    unavailable: "Table tiling works in the Rail app.",
    loading: "Loading…",
    loadFailed: (error: string) => `Could not read the tiling settings: ${error}`,
    saveFailed: (error: string) => `Not saved: ${error}`,
    pill: {
      on: "Tiling on",
      off: "Tiling off",
      tables: (count: number) => (count === 1 ? "1 table" : `${n(count)} tables`),
      displays: (count: number) => (count === 1 ? "1 display" : `${n(count)} displays`),
      hudOff: "the HUD is not running",
    },
    switchLabel: "Table tiling",
    layouts: "Layout",
    auto: "Auto grid",
    addLayout: "+ Layout",
    newLayout: "New layout",
    layoutName: "Name",
    defaultName: (count: number) => `Layout ${n(count)}`,
    saveArrangement: "Save current arrangement",
    saving: "Saving…",
    saveHint: "Arrange the tables by hand while tiling is on, then save where they are.",
    needsTiling: "Turn tiling on first.",
    nothingToSave: "No tiled table to save yet.",
    tooManyLayouts: (max: number) => `At most ${n(max)} layouts.`,
    layoutMenu: (name: string) => `Layout ${name}`,
    rename: "Rename",
    save: "Save",
    deleteLayout: "Delete layout",
    retile: "Re-tile",
    retileHint: "Lay every table out again, the ones moved by hand too",
    displays: "Displays",
    display: (index: number, width: number, height: number) => `Display ${n(index)} · ${width}×${height}`,
    displayTables: (shown: number, stacked: number) =>
      stacked === 0 ? n(shown) : `${n(shown)} + ${n(stacked)} stacked`,
    stacked: (count: number) => `${n(count)} tables stacked`,
    pinned: "Moved by hand: stays there until Re-tile",
    untitled: "Table",
    drawSlots: "Draw slots",
    editSlots: "Edit slots",
    duplicate: "Duplicate",
    copyName: (name: string) => `${name} copy`,
    editor: {
      label: "Slot editor",
      unknownDisplays: "Displays not reported yet: drawing on 1920×1080.",
      addSlot: "+ Slot",
      snap: "Snap",
      snapHint: "Snap edges to a 1/24 grid and to the other slots",
      hint: "Drag on the display to draw a slot. Arrows move the selected slot, Shift + arrows resize it, Delete removes it.",
      slot: (number: number) => `Slot ${n(number)}`,
      slotLabel: (number: number, x: number, y: number, width: number, height: number) =>
        `Slot ${n(number)}: ${width} × ${height} % at ${x} %, ${y} %`,
      earlier: "Earlier in the fill order",
      later: "Later in the fill order",
      stack: "Stack",
      stackHint: "Holds more tables once every slot is full",
      action: "Action Required",
      actionHint: "A table moves here while its room says it is your turn, and back after",
      actionNotAllowed: "No room allows this yet",
      rooms: "Rooms",
      anyRoom: "Any room",
      someRooms: (count: number) => (count === 1 ? "1 room" : `${n(count)} rooms`),
      removeSlot: "Delete slot",
      save: "Save",
      saveNew: "Save as new",
      cancel: "Cancel",
      problem: {
        id: "The layout's id is not valid.",
        name: "Give the layout a name.",
        empty: "Draw a slot first.",
        slotCount: "At most 64 slots.",
        slotId: "A slot's id is not valid.",
        slotTwice: "Two slots have the same id.",
        monitor: "A slot is on a display out of range.",
        rect: "A slot lies outside the display.",
        rooms: "A slot's room list is not valid.",
        ruleCount: "At most 16 rules.",
        minTables: "A rule starts at 1 table or more.",
        duplicate: "Two rules have the same table count.",
        target: "A rule switches to a layout that is gone.",
        layoutCount: "At most 32 layouts.",
        layoutTwice: "Two layouts have the same id.",
        active: "The layout in force is gone.",
        roomId: "A room's id is not valid.",
        size: "Too many layouts and slots to store.",
      },
    },
    autoSwitch: {
      label: "Switch by table count",
      orMore: "or more tables",
      count: "Tables",
      layout: "Layout",
      add: "+ Rule",
      remove: "Remove rule",
      inForce: "In force",
      inForceHint: (count: number) => (count === 1 ? "1 table open now" : `${n(count)} tables open now`),
      own: (name: string) => `${name} has its own rules, which apply while it is in force.`,
      useThese: "Use these rules",
    },
    hotkeys: {
      label: "Hotkeys",
      action: {
        retile: "Re-tile",
        nextLayout: "Next layout",
        previousLayout: "Previous layout",
        toggleTiling: "Tiling on / off",
        rollRng: "Roll the RNG",
        toggleRng: "RNG box show / hide",
      },
      none: "Set",
      listening: "Press keys…",
      record: (action: string) => `Keys for ${action}`,
      recordHint: "Click, then press the keys. Esc cancels.",
      clear: (action: string) => `Clear ${action}`,
      taken: "Taken",
      takenHint: "Another program uses these keys.",
      failed: "Not available",
      inUse: (keys: string, action: string) => `${keys} is already set for ${action}.`,
      newer: "a newer Rail",
      problem: {
        notAKey: (keys: string) => `${keys} cannot be a hotkey.`,
        needsModifier: (keys: string) => `${keys}: hold Ctrl, Alt or ⌘ / Win with it (a function key works alone).`,
        reserved: (keys: string) => `${keys} is used by every program.`,
      },
    },
    rooms: {
      label: "Rooms",
      allowed: "Allowed",
      notAllowed: "Not allowed",
      approval: "Needs room approval",
      tables: (count: number) => (count === 1 ? "1 table" : `${n(count)} tables`),
      noTable: "No table open",
      tile: (room: string) => `Tile ${room}`,
      whyNot: (room: string) => `${room} does not allow a table manager.`,
      whyApproval: (room: string) => `${room} allows other tools only with its approval, which Rail does not have.`,
      more: (count: number) => (count === 1 ? "1 more room not allowed" : `${n(count)} more rooms not allowed`),
      fewer: "Fewer rooms",
    },
  },

  /** The words the shared UI package (`packages/ui`) needs besides the replayer's. */
  ui: {
    closeNamed: (what: string) => `Close ${what.toLowerCase()}`,
    dismissNotice: "Close this message",
  },

  /** Mirrored in `src-tauri/src/strings.rs`; not used by the window. */
  tray: {
    tooltip: "Rail",
    statusIdle: "No folders watched yet",
    statusWatching: (folders: number, handsToday: number) =>
      `Watching ${folders === 1 ? "1 folder" : `${folders} folders`} · ${
        handsToday === 1 ? "1 hand today" : `${handsToday} hands today`
      }`,
    statusPaused: "Import paused",
    statusUnavailable: (folders: number) =>
      folders === 1 ? "1 folder cannot be read" : `${folders} folders cannot be read`,
    statusError: "Import is not running",
    statusImporting: (percent: number, hands: number) =>
      `Importing ${percent}% · ${hands === 1 ? "1 hand" : `${hands} hands`}`,
    open: "Open Rail",
    pauseImport: "Pause import",
    resumeImport: "Resume import",
    hudOff: "HUD off",
    hudStarting: "HUD starting…",
    hudTables: (attached: number, refused: number) =>
      `${attached === 0 ? "HUD: no table open" : attached === 1 ? "HUD: 1 table" : `HUD: ${attached} tables`}${
        refused === 0 ? "" : ` · ${refused} not allowed`
      }`,
    retileTables: "Re-tile tables",
    quit: "Quit Rail",
  },
} as const;
