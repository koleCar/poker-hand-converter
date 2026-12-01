/**
 * One hand's analysis in the app (R5.4, redesigned 2026-11-14): the shared
 * view (`@rail/ui/analysis/HandAnalysisView`, shared with the web's
 * `/analysis/h/<id>` since 2026-11-30) with the app as its source - the hand
 * from the local store, the Solver tab's library beside the decision, the
 * tournament block with its local settings (`IcmBlock`), and the links back
 * to the analysis view it came from and into Hands.
 *
 * The stored row at the app's version when there is one (`hand_analysis`),
 * else the hand analysed now in a worker (and left for the background run to
 * store). Reached from Hands ("Analysis" in a hand's panel) and from the
 * analysis' lists, at the decision they name. An analysis screen: hidden
 * while a table is open (A10).
 */
import { useCallback, useMemo } from "react";
import {
  HandAnalysisView as SharedHandAnalysisView,
  useHandAnalysis,
  type HandAnalysisData,
  type HandAnalysisLoaded,
  type HandAnalysisSolver,
  type SolverLibraryProps,
} from "@rail/ui/analysis/HandAnalysisView";
import { useDataSource } from "@rail/ui/data";
import type { PhfHand } from "@rail/ui/model/phf";

import { StateMessage } from "../../components/StateMessage";
import { useT } from "../../i18n";
import { handAnalysisOf } from "../../analysis/service";
import { go, screenHref } from "../../lib/router";
import { SolverHostProvider, SolverLibrary, type SolverView } from "../../solver/door";
import { useSolverHost } from "../../solver/host";
import { solverParam } from "../../solver/param";
import { IcmBlock } from "./IcmBlock";

export type Loaded = HandAnalysisLoaded;

export function HandAnalysis({
  handKey,
  actionIndex,
  back,
}: {
  handKey: string;
  actionIndex: number | null;
  /** The analysis view it came from (`view.ts`), for the Back link. */
  back: string | null;
}) {
  const data = useDataSource();
  const load = useCallback(async (): Promise<HandAnalysisData | null> => {
    const phf = (await data.hand(handKey)) as PhfHand | null;
    if (!phf) return null;
    const result = await handAnalysisOf(handKey, phf as never);
    return result ? { ...result, playedAt: phf.playedAt ?? null, hand: phf } : null;
  }, [data, handKey]);
  const loaded = useHandAnalysis(handKey, load);
  return <HandAnalysisView handKey={handKey} actionIndex={actionIndex} back={back} loaded={loaded} />;
}

/** The Solver tab's browser at the spot: walked from there, the turn and river solved live. */
function AppSolverLibrary({ spot, hero, onView }: SolverLibraryProps<SolverView>) {
  const host = useSolverHost();
  return (
    <SolverHostProvider host={host}>
      <SolverLibrary
        initialSet={spot.set}
        initialLine={spot.line}
        initialFlop={spot.flop}
        initialNode={spot.node}
        initialTurn={spot.turn}
        initialPath={spot.path}
        initialWalk={spot.walk}
        onView={onView}
        hero={hero}
      />
    </SolverHostProvider>
  );
}

/** "Open in Solver" carries the view walked to into the Solver tab. */
const SOLVER: HandAnalysisSolver<SolverView> = {
  Library: AppSolverLibrary,
  open: (view) => {
    if (view) go("solver", solverParam(view));
  },
};

/** The hand's grades as loaded, in the app: the view the tests render. */
export function HandAnalysisView({
  handKey,
  actionIndex,
  back,
  loaded,
}: {
  handKey: string;
  actionIndex: number | null;
  back: string | null;
  loaded: Loaded;
}) {
  const h = useT().analysis.hand;
  const backLink = useMemo(() => (back ? { label: h.backToList, href: screenHref("analysis", back) } : null), [back, h]);
  const hands = useMemo(() => ({ label: h.back, onClick: () => go("hands", handKey) }), [h, handKey]);
  return (
    <SharedHandAnalysisView
      loaded={loaded}
      actionIndex={actionIndex}
      back={backLink}
      replayer={hands}
      notStored={h.notStored}
      state={(state) =>
        state.status === "loading" ? (
          <StateMessage kind="loading">{h.loading}</StateMessage>
        ) : state.status === "missing" ? (
          <StateMessage kind="empty">{h.notFound}</StateMessage>
        ) : (
          <StateMessage kind="error">{h.failed(state.message)}</StateMessage>
        )
      }
      solver={SOLVER}
      icm={(decision, playedAt) => <IcmBlock decision={decision} playedAt={playedAt} />}
    />
  );
}
