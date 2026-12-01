/**
 * Where a hand's decision sits in the Solver library: the shared view's
 * (`@rail/ui/analysis/solverSpot`, moved there 2026-11-30 so the web's
 * analysis page places the Solver the same way). The replayer's "Open in
 * Solver" (`handSpot.ts`) and the tab's parameter (`param.ts`) read it here.
 */
export { solverSpotOf, type SolverSpot } from "@rail/ui/analysis/solverSpot";
