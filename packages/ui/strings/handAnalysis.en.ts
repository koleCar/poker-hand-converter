/**
 * One hand's analysis (`analysis/HandAnalysisView.tsx`, the app's
 * `#/analysis/hand` and the web's `/analysis/h/<id>`), English
 * (`HandAnalysisStrings`). `handAnalysis.hr.ts` is the same shape. The
 * analysis' own words (option labels, facts, flags, the *why*) are the
 * analysis sheet's, `words` in `HandAnalysisStrings`; the links, the states
 * and the stored-or-not note are the surface's.
 */

export const handAnalysisUiEn = {
  title: "Hand analysis",
  /** analysis/45: the badge on a bomb pot. */
  bombBadge: (ante: number | null) => (ante === null ? "Bomb pot" : `Bomb pot · ${ante} bb ante`),
  notAnalysed: (reason: string) => `Not analysed: ${reason}.`,
  noGrade: "No decision of this hand has a reference to grade it by.",
  decisions: "Your decisions",
  evLoss: "EV lost",
  ungraded: "Not graded",
  skipped: (reason: string) => `Not analysed (${reason})`,
  options: "What the reference plays here",
  option: "Action",
  frequency: "How often",
  ev: "EV",
  /** Each option's EV against the best one. */
  delta: "vs best",
  you: "You",
  bestTag: "Best",
  why: "Why",
  spot: "The spot",
  flags: "Notes",
  approximate: "Read with care",
  score: "Score",
  result: "Result",
  evLossPot: (pot: string) => `${pot} of the pot`,
  worst: "Worst",
  /** (R5.5) The tournament push/fold block's label; its contents are the surface's. */
  icm: "Tournament (push/fold)",
  streets: { preflop: "Preflop", flop: "Flop", turn: "Turn", river: "River" } as Record<string, string>,
  actions: { fold: "Fold", check: "Check", call: "Call", bet: "Bet", raise: "Raise" } as Record<string, string>,
  grades: { perfect: "Perfect", good: "Good", inaccurate: "Inaccurate", mistake: "Mistake", blunder: "Blunder" } as Record<string, string>,
  sources: {
    chart: "Rail's preflop charts",
    solver: "Rail's solver",
    heuristic: "Checks only",
    multiway: "Multiway checks",
    approx: "Approximate (multiway)",
    icm: "The push/fold game (tournament)",
  } as Record<string, string>,
  /** The Solver beside the decisions: the spot of the one picked. */
  solver: {
    label: "Solver",
    open: "Open in Solver",
    none: "No solve for this decision: the Solver holds heads-up flops of its tables' lines.",
    fromFlop: "Your last flop decision:",
    similar: "≈ similar flop",
    similarTitle:
      "The library has no solve of this flop: the hand is shown on the nearest flop it holds, with the turn, river and your cards carried over.",
  },
};
