/**
 * The app's one door to the web's Solver library: the browser the web's
 * `/solver` renders (`web/src/components/solver`), used **in place** through
 * the `@rail/web-solver` alias, as the analysis library is through
 * `@rail/web-lib` (`src/analysis/library.ts`). The components are
 * host-neutral (`host.tsx`): they take their strings, their flop library
 * reader and their view's keeper from the page, so nothing of Next, the
 * web's i18n or Supabase comes in. ESLint keeps every other app file away
 * from both aliases.
 */
export { SolverHostProvider, type SolverDict, type SolverHost } from "@rail/web-solver/host";
export { SolverLibrary, SOLVER_SETS, type SolverView } from "@rail/web-solver/SolverLibrary";
export type { StrategyHero } from "@rail/web-solver/StrategyView";
export { solverEn } from "@rail/web-lib/i18n/ns/solver.en";
export { solverHr } from "@rail/web-lib/i18n/ns/solver.hr";
export { FlopLibraryLoader, FLOP_PROFILE, flopLinesFor, flopPlayersOf, lineSeats, type FlopLine, type LibraryFetch } from "@rail/web-lib/analysis/flopLibrary";
export { CHART_SETS } from "@rail/web-lib/charts";
export { pickedFlop } from "@rail/web-lib/solver";
export { solverLinkOf } from "@rail/web-lib/analysis/solverWalk";

// The desktop app's nodelock (`docs/NODELOCK.md` §5, `./nodelock/`): the
// library's slot, the decision's data the editor reads, and the suggestions.
export type { NodelockAt, NodelockMark, NodelockNode, NodelockOverride, SolverNodelock } from "@rail/web-solver/host";
// Flops a day (the free tier): the library's gate slot, filled by `./gate.tsx`.
export type { FlopGateAnswer, SolverFlopGate } from "@rail/web-solver/host";
export { actionColours, ComboText } from "@rail/web-solver/StrategyView";
// The library's own controls and stylesheet ("Studio"), so the slot's tools read as part of the screen.
export { ChevronDown, Chip, IconButton, LockGlyph, MixBar, Popover, Segmented, SignedBb, Switch, ToolButton } from "@rail/web-solver/ui";
export { default as solverStyles } from "@rail/web-solver/solver.module.css";
export { liveTurnCached, liveTurnId } from "@rail/web-solver/liveTurn";
export {
  classOfCombo,
  comboText,
  decodeChunk,
  DRAWS,
  exploreHistory,
  exploreNode,
  HAND_CLASSES,
  handFeatures,
  MADE_HANDS,
  rangesAt,
  type ExploreAction,
  type FlopChunk,
} from "@rail/web-lib/solver";
export { cardIndex } from "@rail/web-lib/equity";
// The Multiway tab (`docs/MULTIWAY.md` §5 M3, M4): the three-way result chunk's reader.
export {
  decodeMultiwayChunk,
  isMultiwayChunk,
  multiwayChunkHeader,
  type MultiwayChunk,
  type MultiwayChunkHeader,
  type MultiwayNode,
} from "@rail/web-lib/solver/multiway";
// Range locks (`docs/NODELOCK.md` §9): the Ranges step of the nodelock editor.
export {
  canonicalRange,
  classScores,
  classSet,
  classWeights,
  CLASS_SETS,
  formatRange,
  handsRange,
  paintClasses,
  parseRangeText,
  rangeDiff,
  rangeLocksOf,
  rangesDiffer,
  rangesWith,
  scaleEquityTable,
  scaleRange,
  type ClassSet,
  type RangeLock,
} from "@rail/web-lib/solver";
export { loadChartSet } from "@rail/web-lib/charts";
export { lineActs } from "@rail/web-lib/training/preflop";
// The native nodelock engine (`./nodelock/engine/native.ts`): how a turn lock runs.
export { LIVE_TURN } from "@rail/web-lib/solver";
export {
  availableArchetypes,
  nodelockSuggestEn,
  nodelockSuggestHr,
  suggestLocks,
  type Archetype,
  type NodeKind,
  type NodelockSuggestDict,
  type NodelockSuggestion,
  type SuggestContext,
} from "@rail/web-lib/solver/nodelockSuggest";
// The Custom solver (`./custom/`, `docs/CUSTOM-SOLVER.md`): the user's own spot, solved as a nodelock with no locks.
export {
  CUSTOM_MAX_RAISES,
  CUSTOM_MAX_SIZES,
  CUSTOM_SET,
  CUSTOM_SPOT_VERSION,
  customBoard,
  customFlopKey,
  customLine,
  customSpotProblems,
  readCustomSpot,
  type CustomSpot,
  type CustomSpotProblem,
  type CustomStreet,
} from "@rail/web-lib/solver";
export { lineSpot, multiwayLineSpot, type MultiwayLineSpot } from "@rail/web-lib/analysis/flopJob";
export { chartSetKind } from "@rail/web-lib/charts";
export { TableSelect, type TableOption } from "@rail/web-solver/PreflopBar";
export type { SolverCustom, SolverMultiwayEnd } from "@rail/web-solver/host";
// The Multiway result view (`docs/MULTIWAY.md` §5 M6): the Library's grid and panel, strip, hand filters, and what they read.
export { StrategyView, type StrategyModel } from "@rail/web-solver/StrategyView";
export { Strip } from "@rail/web-solver/PreflopBar";
export { ActiveFilters, HandFilters } from "@rail/web-solver/HandFilters";
export type { RangeData } from "@rail/web-solver/rangeData";
export {
  comboCards,
  comboIds,
  EMPTY_FILTER,
  filterActive,
  passes,
  type ExploreCombo,
  type HandFeature,
  type HandFilter,
} from "@rail/web-lib/solver";
