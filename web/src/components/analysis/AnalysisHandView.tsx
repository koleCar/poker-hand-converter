/**
 * One hand's analysis on the web: the app's view (`@rail/ui/analysis/
 * HandAnalysisView`, shared since 2026-11-30, docs/WEB-PARITY.md step A2) -
 * the decisions with their grades, the one picked in full beside the Solver
 * library at it - with the web as its source.
 *
 * The stored analysis is read back (`analysis_hand`) when the hand has one at
 * the current version. When it does not — analysed under an older version, or
 * uploaded since the last run — the same pure function runs here instead and
 * the view says so.
 *
 * What the web does its own way: the sign-in and no-database states, the
 * Solver library of `/solver` beside the decision (the flop library, the turn
 * and river solved live in a browser worker, Free's flops a day) with "Open
 * in Solver" going there, the tournament block with its settings in the
 * database (`IcmPanel`), the share button (link, forum post, analysis switch)
 * by the links, and the replayer: "Replay the hand" opens it over the page at
 * the decision shown (a phone: it takes the screen). Back goes where the hand
 * was opened from (`?from=`: an Analytics stat, Top leaks, Multiway, Bomb
 * pots, Hands), else Analytics.
 *
 * Private to the owner: the hand comes from `get_hand` and the analysis from
 * `analysis_hand`, both under RLS, so a guessed id is "not in your library"
 * whoever's it is. The Pro gate is the shell's (`AppFrame`, tab Analysis).
 */

"use client";

import { RailLoader } from "@rail/ui/loader/RailLoader";
import { Dismissible } from "@rail/ui/notice/Dismissible";
import {
  HandAnalysisView,
  useHandAnalysis,
  type HandAnalysisData,
  type HandAnalysisLink,
  type HandAnalysisSolver,
  type SolverLibraryProps,
} from "@rail/ui/analysis/HandAnalysisView";
import { decodePosition, type ReplayPosition } from "@rail/ui/replayer/position";
import { ReplayViewer, type ReplayMark } from "@rail/ui/replayer/ReplayViewer";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { useAuth } from "../../lib/auth";
import { analyseHandNow, fetchHandAnalysis, getHand, isDatabaseConfigured, DATABASE_NOT_CONFIGURED_MESSAGE } from "../../lib/db";
import { useDict } from "../../lib/i18n/client";
import { getParser } from "../../lib/phf";
import type { PhfHand } from "../../lib/phf/types";
import { paths } from "../../lib/routes";
import { ShareHandButton } from "../share/ShareHandButton";
import { SolverHostProvider } from "../solver/host";
import { SolverLibrary, type SolverView } from "../solver/SolverLibrary";
import { useWebSolverHost } from "../solver/WebSolverLibrary";
import styles from "./analysis.module.css";
import { IcmPanel } from "./IcmPanel";
import { gradeMarks } from "./SharedAnalysis";
import { backOf } from "./handBack";

type Query = Record<string, string | string[] | undefined>;

interface AnalysisHandViewProps {
  handId: string;
  /** The page's `searchParams`: the tab the reader came from (`from=`), and `?t=`. */
  query: Query;
}

/** `?t=`: the decision the hand was opened at, when it names one. */
function openedAt(query: Query): number | null {
  const raw = query.t;
  const position = decodePosition(Array.isArray(raw) ? raw[0] : raw);
  return position?.kind === "action" ? position.actionIndex : null;
}

/** `/solver`'s library at the spot: walked from there, the turn and river solved live in the browser. */
function WebSolverAtSpot({ spot, hero, onView }: SolverLibraryProps<SolverView>) {
  const host = useWebSolverHost();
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

export function AnalysisHandView({ handId, query }: AnalysisHandViewProps) {
  const t = useDict().analysis;
  const auth = useAuth();
  const router = useRouter();
  const [site, setSite] = useState<string | null>(null);
  /** The replayer over the page, at this decision (null: closed). */
  const [replayAt, setReplayAt] = useState<{ actionIndex: number | null } | null>(null);
  const back = useMemo(() => backOf(query), [query]);
  const actionIndex = useMemo(() => openedAt(query), [query]);

  const signedIn = isDatabaseConfigured && auth.isSignedIn;
  const load = useCallback(async (): Promise<HandAnalysisData | null> => {
    const [record, stored] = await Promise.all([getHand(handId), fetchHandAnalysis(handId)]);
    if (!record) return null;
    setSite(record.site && record.site !== "standard" ? (getParser(record.site)?.name ?? record.site) : null);
    // A structured clone: `analyzeHand` may label positions on the document
    // it is given, and the replayer must see the hand exactly as stored.
    // The fresh path loads the preflop charts first (once per page load).
    const analysis = stored ?? (await analyseHandNow(structuredClone(record.phf)));
    return { analysis, stored: stored !== null, playedAt: record.phf.playedAt ?? null, hand: record.phf };
  }, [handId]);
  const loaded = useHandAnalysis(handId, signedIn ? load : null);

  const solver = useMemo<HandAnalysisSolver<SolverView>>(
    () => ({
      Library: WebSolverAtSpot,
      open: (view, spot) =>
        router.push(
          paths.solver(
            view ?? {
              set: spot.set ?? undefined,
              line: spot.line ?? undefined,
              flop: spot.flop ?? undefined,
              node: spot.node ?? undefined,
              turn: spot.turn ?? undefined,
              walk: spot.walk ?? undefined,
            },
          ),
        ),
    }),
    [router],
  );
  const backLink = useMemo<HandAnalysisLink>(
    () => ({
      label: back.to === "stat" ? t.hand.backToStat : back.to === "hands" ? t.hand.backToHands : t.hand.back,
      href: back.href,
      onClick: () => router.push(back.href),
    }),
    [back, router, t],
  );
  const replayLink = useMemo<HandAnalysisLink>(() => ({ label: t.hand.replay, onClick: (at) => setReplayAt({ actionIndex: at }) }), [t]);
  const marks = useMemo<ReplayMark[]>(() => (loaded.status === "ready" ? gradeMarks(loaded.analysis, t) : []), [loaded, t]);
  const hand: PhfHand | undefined = loaded.status === "ready" ? loaded.hand : undefined;

  if (!isDatabaseConfigured) {
    return <Dismissible className="notice notice--warn">{DATABASE_NOT_CONFIGURED_MESSAGE}</Dismissible>;
  }

  if (!auth.isSignedIn) {
    return (
      <div className={styles.handPage}>
        <Link href={back.href} className={`btn btn--ghost btn--sm ${styles.back}`}>
          ← {backLink.label}
        </Link>
        <div className="card stats-empty">
          <h3>{t.tab.signInHeading}</h3>
          <p className="muted">{t.tab.signInBody}</p>
          <button type="button" className="btn btn--primary" onClick={() => auth.requestSignIn()}>
            {t.tab.signIn}
          </button>
        </div>
      </div>
    );
  }

  const opening: ReplayPosition | null = replayAt?.actionIndex != null ? { kind: "action", actionIndex: replayAt.actionIndex } : null;

  return (
    <div className={`${styles.handPage} rail-fade`}>
      {hand && replayAt ? (
        <section className="card card--flush">
          <ReplayViewer
            fitToScreen
            phoneTakeover
            urlSync={false}
            key={`${hand.meta.handKey}:${replayAt.actionIndex ?? ""}`}
            hand={hand}
            site={site}
            initialPosition={opening}
            marks={marks}
            onClose={() => setReplayAt(null)}
          />
        </section>
      ) : null}
      <HandAnalysisView
        loaded={loaded}
        actionIndex={actionIndex}
        back={backLink}
        replayer={hand ? replayLink : null}
        notStored={t.hand.fresh}
        state={(state) =>
          state.status === "loading" ? (
            <RailLoader size="page" label={t.hand.loading} showLabel centered />
          ) : state.status === "missing" ? (
            <Dismissible className="notice notice--warn">{t.hand.notFound}</Dismissible>
          ) : (
            <Dismissible className="notice notice--error">{t.hand.failed(state.message)}</Dismissible>
          )
        }
        solver={solver}
        icm={(decision) => <IcmPanel decision={decision} hand={hand} bare />}
        headExtra={hand ? <ShareHandButton hand={hand} storedHandId={handId} iconOnly /> : null}
      />
    </div>
  );
}
