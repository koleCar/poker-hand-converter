/**
 * The database layer.
 *
 * One import site for everything that touches Supabase. Three rules hold
 * everywhere below:
 *
 * 1. **The app works without a database.** Check `isDatabaseConfigured` before
 *    offering a feature; every call throws `DatabaseNotConfiguredError` with a
 *    readable message if you forget, rather than hanging or returning empty.
 * 2. **Money is integer minor units**, exactly as in PHF. Render with
 *    `handUnit(row)` plus `formatAmount()` from `lib/phf/types`.
 * 3. **Nothing can be updated or deleted from the client.** The schema grants
 *    insert-and-read only. Rows that must change (failure counters, share
 *    views) change inside `security definer` functions that can touch nothing
 *    else. The reasoning is written out in `docs/DATABASE.md` and in the
 *    migration's SQL comments.
 * 4. **A hand belongs to exactly one account.** Every read and every write is
 *    scoped to `auth.uid()` by RLS, not by anything in this directory — there
 *    is no client-side filter to forget and no query that could ask for
 *    somebody else's hands. Writes throw `SignInRequiredError` without sending
 *    anything when there is no session; reads return empty. The one deliberate
 *    exception is `resolveShare()`, which works for anyone holding the slug.
 */

export {
  DATABASE_NOT_CONFIGURED_MESSAGE,
  DatabaseNotConfiguredError,
  DatabaseRpcError,
  SIGN_IN_REQUIRED_MESSAGE,
  SignInRequiredError,
  isDatabaseConfigured,
  isMissingSchemaError,
} from "./client";

export {
  fetchStatsOpponents,
  setPlayerNote,
  pruneVillainStats,
  setVillainRowsEnabled,
  handStatsRows,
  villainRowsEnabled,
  type HandStatsInsert,
  type OpponentFilters,
  type OpponentRow,
  type PlayerNote,
  type StatsFilters,
  type StatsOpponents,
  type StakeVolume,
} from "./stats";

export {
  ANALYSIS_SORTS,
  fetchAnalysisCoverage,
  fetchAnalysisHands,
  fetchAnalysisOverview,
  fetchHandAnalysis,
  analyseHandNow,
  preflopCharts,
  runAnalysis,
  studyRiver,
  studyTurn,
  studyFlop,
  type AnalysisCoverage,
  type AnalysisFilters,
  type AnalysisHandDecision,
  type AnalysisHandRow,
  type AnalysisHandsPage,
  type AnalysisOverview,
  type AnalysisProgress,
  type AnalysisRunOptions,
  type AnalysisSort,
  type FlagCount,
  type StreetSummary,
} from "./analysis";

export {
  countHands,
  findHandId,
  getHand,
  handFiltersFromForm,
  handKeyOf,
  handsText,
  latestDesktopSync,
  saveHand,
  saveHands,
  type DesktopSync,
  type FilterFormOptions,
  type HandPage,
  type SaveHandInput,
  type SaveHandsOptions,
} from "./hands";

export {
  recordConversionFailures,
} from "./failures";

export { createShare, resolveShare, setShareNames, shareNamesState, type ShareNamesState } from "./shares";

export {
  publishErrorMessage,
  publishHand,
  type PublishMode,
  type PublishResult,
} from "./publishing";

export {
  fetchMyProfile,
  setUsername,
  usernameErrorMessage,
  type MyProfile,
  type ProfileRole,
  type UsernameChange,
} from "./profiles";

export {
  detectAnonymization,
  hasUsablePlayerNames,
} from "./anonymization";

export { handInsertFromPhf, storedStandardText, type HandInsert } from "./mapping";

export {
  handUnit,
  type CreateShareInput,
  type FacetCount,
  type GameFormat,
  type HandFacets,
  type HandFilterForm,
  type HandFilters,
  type HandRecord,
  type HandSortKey,
  type HandSummary,
  type PositionLabel,
  type RecordFailuresResult,
  type SiteAnonymization,
  type ResolvedShare,
  type SaveHandsResult,
  type ShareRef,
  type StakeFacet,
  type StreetReached,
} from "./types";

export { DELETE_BATCH, countMyHands, deleteAllHands, deleteHands, type DeleteProgress } from "./handDeletion";
