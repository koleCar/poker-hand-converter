/**
 * The open hand: the shared replayer (`ReplayViewer`, the web's, drawn the
 * same way) fed by `useHand` over the app's `DataSource`, with the share link
 * beside full screen and the hand's tags and note behind a button in the
 * header (`HandNotes`), and Delete behind a confirmation (`DeleteHands`).
 * "Analysis" grades the hand as it opens (the stored analysis, else the
 * worker's) and stays locked behind a loader until it has: then it is filled
 * to Rail's score of the hand (the mean of its move scores, 0–100) in the
 * colour of its worst decision, so the reader sees how well it was played
 * before opening it. "Solver" opens the Solver tab at the hand's spot where
 * the replayer stands (`solver/handSpot.ts`), from the same analysis; the
 * globe opens the hand in the web's library at
 * the same point (`/analysis/hand?key=`, after it has synced). Tags and
 * notes stay on this computer.
 */
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { useHand } from "@rail/ui/data";
import { Icon } from "@rail/ui/icon/Icon";
import { encodePosition, type ReplayPosition } from "@rail/ui/replayer/position";
import { ReplayViewer } from "@rail/ui/replayer/ReplayViewer";
import { HandNotes } from "@rail/ui/hands/HandNotes";
import { useEffect, useState, type CSSProperties } from "react";

import { DeleteHands } from "../../components/DeleteHands";
import { useT } from "../../i18n";
import type { HandAnalysis } from "../../analysis/library";
import { handAnalysisOf } from "../../analysis/service";
import { inApp, ipc, type HandAnnotations, type HandRow } from "../../lib/ipc";
import { hiddenDuringPlay } from "../../lib/duringPlay";
import { storeAnnotations } from "../../lib/handsSource";
import { screenHref } from "../../lib/router";
import { handSpotOf } from "../../solver/handSpot";
import { useTablesOpen } from "../../lib/useTablesOpen";
import { viewParam } from "../analysis/view";
import styles from "./HandPanel.module.css";
import { ShareHand } from "./ShareHand";

interface HandPanelProps {
  handKey: string;
  /** The hand's list row, when it is loaded (for the room's name). */
  row: HandRow | null;
  /** Every tag in use, offered as the reader types one. */
  knownTags: string[];
  onClose: () => void;
  /** The note or tags changed: the list row shows it. */
  onAnnotated: (handKey: string, annotations: HandAnnotations) => void;
  /**
   * A link to another screen (the hand's analysis) goes here instead of
   * this page's address: the replayer window hands it to the main window.
   */
  onNavigate?: (href: string) => void;
  /** The hand was deleted (after its confirmation). */
  onDeleted?: (handKey: string) => void;
}

/** The Solver button: ready, finding the spot, or no spot for the hand where the replayer stands. */
type SolverButton = "idle" | "looking" | "none";

/** The hand's analysis behind the Analysis and Solver buttons, once read (until then the button waits): read, or none to be had. */
type Graded =
  | { handKey: string; status: "ready"; analysis: HandAnalysis }
  | { handKey: string; status: "none" };

/** The grades the button can wear (`--grade-*`); a hand graded by flags only has none. */
const BUTTON_GRADES = new Set(["perfect", "good", "inaccurate", "mistake", "blunder"]);

export function HandPanel({ handKey, row, knownTags, onClose, onAnnotated, onNavigate, onDeleted }: HandPanelProps) {
  const dict = useT();
  const t = dict.hands.panel;
  const [deleting, setDeleting] = useState(false);
  const state = useHand(handKey);
  const tablesOpen = useTablesOpen();
  // A10: no pot odds while a poker table is open.
  const noPotOdds = hiddenDuringPlay("potOdds", tablesOpen);
  // (R5.4) Nor the way into the hand's analysis.
  const noAnalysis = hiddenDuringPlay("analysis", tablesOpen);
  const noSolver = hiddenDuringPlay("solver", tablesOpen);
  const analysisHref = screenHref("analysis", viewParam({ kind: "hand", key: handKey, actionIndex: null, back: null }));
  /** Where the replayer stands (the Solver and the web open there), and the Solver button's state: this hand's only. */
  const [at, setAt] = useState<{ handKey: string; position: ReplayPosition | null; solver: SolverButton }>({
    handKey,
    position: null,
    solver: "idle",
  });
  const position = at.handKey === handKey ? at.position : null;
  const solver = at.handKey === handKey ? at.solver : "idle";
  const setSolver = (next: SolverButton) => setAt({ handKey, position, solver: next });
  const navigate = (href: string) => (onNavigate ? onNavigate(href) : (window.location.hash = href));

  // The hand graded as it opens (not while a table is open: nothing heavy then, A10).
  const hand = state.status === "ready" ? state.hand : null;
  const [graded, setGraded] = useState<Graded | null>(null);
  useEffect(() => {
    if (!hand || noAnalysis) return;
    let live = true;
    handAnalysisOf(handKey, hand as never)
      .then((result) => {
        if (live) setGraded(result ? { handKey, status: "ready", analysis: result.analysis } : { handKey, status: "none" });
      })
      .catch(() => {
        if (live) setGraded({ handKey, status: "none" });
      });
    return () => {
      live = false;
    };
  }, [handKey, hand, noAnalysis]);
  const grading = graded?.handKey === handKey ? graded : null;
  const analysed = grading?.status === "ready" ? grading.analysis : null;
  const score = analysed?.score ?? null;
  const tone = analysed?.grade && BUTTON_GRADES.has(analysed.grade) ? analysed.grade : null;
  const locked = !noAnalysis && hand !== null && grading === null;

  const openSolver = async () => {
    if (state.status !== "ready" || solver === "looking") return;
    setSolver("looking");
    try {
      const result = analysed ? { analysis: analysed } : await handAnalysisOf(handKey, state.hand as never);
      const spot = result ? handSpotOf(result.analysis.decisions, state.hand, position) : null;
      if (!spot) {
        setSolver("none");
        return;
      }
      setSolver("idle");
      navigate(screenHref("solver", spot.param));
    } catch {
      setSolver("none");
    }
  };

  return (
    <section className={styles.panel} aria-label={t.label}>
      <div className={styles.replayer}>
        {state.status === "ready" ? (
          <ReplayViewer
            key={handKey}
            hand={state.hand}
            site={row?.siteName ?? null}
            onClose={onClose}
            urlSync={false}
            potOdds={!noPotOdds}
            onPositionChange={(next) =>
              setAt((was) => ({
                handKey,
                position: next,
                solver: was.handKey === handKey && was.solver === "looking" ? "looking" : "idle",
              }))
            }
            headerEnd={<ShareHand handKey={handKey} hand={state.hand} />}
            headerExtra={
              <>
                {noAnalysis ? null : locked ? (
                  <button type="button" className={`btn btn--sm ${styles.analysisButton}`} disabled aria-busy="true" title={dict.analysis.hand.grading}>
                    <RailLoader size="inline" label={dict.analysis.hand.grading} delay={0} />
                    {dict.analysis.hand.open}
                  </button>
                ) : (
                  <a
                    className={`btn btn--sm ${styles.analysisButton} ${score !== null ? styles.scored : ""}`}
                    href={analysisHref}
                    data-grade={score !== null ? (tone ?? "none") : undefined}
                    style={score !== null ? ({ "--score": `${Math.max(0, Math.min(100, score))}%` } as CSSProperties) : undefined}
                    title={
                      score !== null
                        ? dict.analysis.hand.scoreTitle(Math.round(score), tone ? (dict.analysis.hand.grades[tone] ?? tone) : "—")
                        : analysed
                          ? dict.analysis.hand.ungraded
                          : dict.analysis.hand.openTitle
                    }
                    onClick={
                      onNavigate
                        ? (event) => {
                            event.preventDefault();
                            onNavigate(analysisHref);
                          }
                        : undefined
                    }
                  >
                    {score !== null ? <span className={styles.scoreFill} aria-hidden="true" /> : null}
                    <Icon name="trend" />
                    <span className={styles.buttonText}>{dict.analysis.hand.open}</span>
                    {score !== null ? <span className={styles.scoreValue}>{Math.round(score)}</span> : null}
                  </a>
                )}
                {noSolver ? null : (
                  <button
                    type="button"
                    className="btn btn--sm"
                    title={solver === "none" ? t.solverNone : solver === "looking" ? t.solverLooking : t.openInSolverTitle}
                    aria-busy={solver === "looking"}
                    disabled={solver === "none"}
                    onClick={() => void openSolver()}
                  >
                    <Icon name="grid" />
                    {t.openInSolver}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn--icon"
                  disabled={!inApp}
                  aria-label={t.openInWeb}
                  title={t.openInWebTitle}
                  onClick={() => void ipc.handWebOpen(handKey, position ? encodePosition(position) : null).catch(() => undefined)}
                >
                  <Icon name="globe" />
                </button>
                <HandNotes
                  key={handKey}
                  source={storeAnnotations}
                  handKey={handKey}
                  knownTags={knownTags}
                  onAnnotated={onAnnotated}
                  footnote={t.localOnly}
                />
                {onDeleted ? (
                  <button
                    type="button"
                    className="btn btn--icon"
                    aria-label={dict.hands.actions.delete(1)}
                    title={dict.hands.actions.delete(1)}
                    onClick={() => setDeleting(true)}
                  >
                    <Icon name="trash" />
                  </button>
                ) : null}
              </>
            }
          />
        ) : state.status === "loading" ? (
          <RailLoader label={t.loading} showLabel centered />
        ) : (
          <p className={styles.status} role="status">
            {state.status === "missing" ? t.missing : t.failed(state.error.message)}
          </p>
        )}
      </div>
      {deleting && onDeleted ? (
        <DeleteHands
          handKeys={[handKey]}
          onClose={() => setDeleting(false)}
          onDone={() => {
            setDeleting(false);
            onDeleted(handKey);
          }}
        />
      ) : null}
      {noPotOdds ? (
        <p className={styles.hint} role="note">
          {t.potOddsHidden}
        </p>
      ) : null}
    </section>
  );
}
