/**
 * One hand's analysis (`analysis/HandAnalysisView.tsx`): the shapes the
 * analysis library records (`web/src/lib/analysis/types.ts`), the reference
 * helpers that pick the best option, the analysis sheet's words (the web's
 * `analysis.*` dictionary: option labels, facts, flags, the *why*), and what
 * places a decision in the Solver library (the chart sets, the flop
 * library's lines, a hand's line as a Solver walk). Pure TypeScript, the
 * same files both surfaces grade with. See `phf.ts` for why `model/` exists.
 */
export type { DecisionAnalysis, HandAnalysis, OptionAnalysis, SpotFacts } from "../../../web/src/lib/analysis/types";
export { bestOption, betterAlternative } from "../../../web/src/lib/analysis/reference";
export { CHART_SETS } from "../../../web/src/lib/charts";
export { flopLinesFor } from "../../../web/src/lib/analysis/flopLibrary";
export { solverLinkOf } from "../../../web/src/lib/analysis/solverWalk";

import type { analysisEn } from "../../../web/src/lib/i18n/ns/analysis.en";
/** As the web's dictionaries widen English (`web/src/lib/i18n/types.ts`): literal strings to `string`, functions keep their signatures. */
type Widen<T> = T extends string
  ? string
  : T extends (...args: infer A) => infer R
    ? (...args: A) => Widen<R>
    : T extends readonly (infer U)[]
      ? readonly Widen<U>[]
      : T extends object
        ? { [K in keyof T]: Widen<T[K]> }
        : T;

/** The analysis sheet's words in one language (`web/src/lib/i18n/ns/analysis.{en,hr}.ts`, the web's `Dict["analysis"]`). */
export type AnalysisWords = Widen<typeof analysisEn>;
