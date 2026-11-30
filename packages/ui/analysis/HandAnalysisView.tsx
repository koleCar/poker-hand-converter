/**
 * One hand's analysis (R5.4, redesigned 2026-11-14; shared 2026-11-30, the
 * owner's phase 2 of docs/WEB-PARITY.md): the hand at a glance, its
 * decisions street by street, and the decision picked in full - what every
 * option is worth against the best one, what the reference mixes, the spot
 * in words (the analysis sheet's `explain()`), its facts and notes - beside
 * the Solver at that decision (`solverSpot.ts` says where that is).
 *
 * The desktop app's `#/analysis/hand` and the web's `/analysis/h/<id>` render
 * this same view. What each surface does its own way comes in as props:
 *
 * - `loaded`: the hand, its graded decisions and whether the analysis was
 *   read back at the current analysis version (`stored`) or made just now;
 *   `useHandAnalysis` loads it through the surface's `load`.
 * - the links: `back` (where the hand was opened from) and `replayer` (the
 *   hand in the surface's replayer), each a link or a button;
 * - `state`: the loading, missing and error lines, in the surface's look and
 *   words; `notStored`: the note over an analysis made just now;
 * - `solver`: the surface's Solver library at the spot, and its "Open in
 *   Solver" (the app's Solver tab, the web's `/solver`);
 * - `icm`: a tournament decision's push/fold block (the app keeps its
 *   settings locally, the web in its database);
 * - `headExtra`: anything more beside the links (the web's share button).
 *
 * The words of the analysis itself (option labels, facts, flags, the *why*)
 * are the analysis sheet's (`HandAnalysisStrings.words`), so every surface
 * says the same.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type MouseEvent, type ReactNode } from "react";

import { CardRow } from "../cards/PlayingCard";
import { useUiStrings } from "../i18n";
import { bestOption, betterAlternative, type DecisionAnalysis, type HandAnalysis, type OptionAnalysis } from "../model/analysis";
import type { PhfHand } from "../model/phf";
import { PotKindNote } from "../potKinds/PotKinds";
import styles from "./HandAnalysis.module.css";
import { heroOf, solverSpotOf, type SolverHero, type SolverSpot } from "./solverSpot";

export type HandAnalysisLoaded =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      analysis: HandAnalysis;
      /** Read back at the current analysis version; false: analysed just now (`notStored` says so). */
      stored: boolean;
      /** (R5.5) When the hand was played: a players-left point is kept at it. */
      playedAt?: string | null;
      /** The hand itself: its cards and result above, and the Solver follows its line to a turn or river decision. */
      hand?: PhfHand;
    };

/** One hand's analysis as a surface loads it: null when the hand is not the reader's. */
export type HandAnalysisData = Omit<Extract<HandAnalysisLoaded, { status: "ready" }>, "status">;

/**
 * A link (`href`) or a button (`onClick`, told the decision shown in full), in
 * the surface's words. With both, a plain click goes through `onClick` (a
 * surface's own router) and a modified one (new tab) follows the link.
 */
export interface HandAnalysisLink {
  label: string;
  href?: string;
  onClick?: (actionIndex: number | null) => void;
}

export interface SolverLibraryProps<V> {
  spot: SolverSpot;
  hero: SolverHero | null;
  onView: (view: V) => void;
}

/** The surface's Solver library beside the decision; `V` is the view it reports as it is walked. */
export interface HandAnalysisSolver<V> {
  /**
   * The library at the spot, the hero marked; `onView` keeps the view for
   * "Open in Solver". Mounted afresh for each spot (keyed by `spot.id`); a
   * component defined once, not per render.
   */
  Library: ComponentType<SolverLibraryProps<V>>;
  /** "Open in Solver": the surface's Solver at the view walked to (null: not walked yet, the spot itself). */
  open(view: V | null, spot: SolverSpot, hero: SolverHero | null): void;
}

export interface HandAnalysisViewProps<V> {
  loaded: HandAnalysisLoaded;
  /** The decision the hand was opened at (its action index): shown first, else the worst. */
  actionIndex: number | null;
  back: HandAnalysisLink | null;
  replayer: HandAnalysisLink | null;
  /** The loading, missing and error lines, the surface's. */
  state: (state: Exclude<HandAnalysisLoaded, { status: "ready" }>) => ReactNode;
  /** Over an analysis made just now rather than read back. */
  notStored: string;
  solver: HandAnalysisSolver<V>;
  /** A tournament decision's push/fold block, under its label; none: no block. */
  icm?: (decision: DecisionAnalysis, playedAt: string | null) => ReactNode;
  headExtra?: ReactNode;
}

type Words = ReturnType<typeof useUiStrings>["handAnalysis"];

const STREETS = ["preflop", "flop", "turn", "river"] as const;
const GLYPHS: Record<string, string> = { perfect: "★", good: "✓", inaccurate: "?!", mistake: "?", blunder: "??" };
/** Louder first: the decision the screen opens on when no list named one. */
const LOUDNESS: Record<string, number> = { blunder: 5, mistake: 4, inaccurate: 3, good: 2, perfect: 1 };
/** Under this, an EV difference reads as none: two decimals show it as 0.00. */
const EV_EPSILON = 0.005;

/** A decision's EV lost reads red only when its grade is worse than Good: a mixed Perfect gives up a little by design. */
function costly(d: Pick<DecisionAnalysis, "grade" | "evLoss">): boolean {
  return d.evLoss !== null && d.evLoss >= EV_EPSILON && (d.grade === "inaccurate" || d.grade === "mistake" || d.grade === "blunder");
}

interface Formats {
  /** "+1.25 bb", "−0.40 bb", "0.00 bb". */
  signedBb: (value: number) => string;
  percent: (value: number) => string;
}

function useFormats(): Formats {
  const locale = useUiStrings().intlLocale;
  return useMemo(() => {
    const two = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const one = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 });
    return {
      signedBb: (value) => {
        if (Math.abs(value) < EV_EPSILON) return `${two.format(0)} bb`;
        return `${value > 0 ? "+" : "−"}${two.format(Math.abs(value))} bb`;
      },
      percent: (value) => `${one.format(value * 100)} %`,
    };
  }, [locale]);
}

/**
 * One hand's analysis through the surface's `load` (null: not the reader's
 * hand). `load` is called again when `key` changes; null `load` stays loading
 * (the surface is not ready to ask yet, e.g. signed out).
 */
export function useHandAnalysis(key: string, load: (() => Promise<HandAnalysisData | null>) | null): HandAnalysisLoaded {
  const [loaded, setLoaded] = useState<{ key: string; value: HandAnalysisLoaded }>({ key, value: { status: "loading" } });
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const ready = load !== null;
  useEffect(() => {
    const run = loadRef.current;
    if (!ready || !run) return;
    let live = true;
    run().then(
      (data) => {
        if (live) setLoaded({ key, value: data ? { status: "ready", ...data } : { status: "missing" } });
      },
      (error: unknown) => {
        if (live) setLoaded({ key, value: { status: "error", message: error instanceof Error ? error.message : String(error) } });
      },
    );
    return () => {
      live = false;
    };
  }, [key, ready]);
  return loaded.key === key ? loaded.value : { status: "loading" };
}

function LinkOrButton({ link, at, arrow = false }: { link: HandAnalysisLink; at: number | null; arrow?: boolean }) {
  const text = arrow ? `← ${link.label}` : link.label;
  const onClick = link.onClick ? () => link.onClick?.(at) : undefined;
  return link.href !== undefined ? (
    <a
      className={styles.link}
      href={link.href}
      onClick={
        onClick &&
        ((event: MouseEvent<HTMLAnchorElement>) => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onClick();
        })
      }
    >
      {text}
    </a>
  ) : (
    <button type="button" className={styles.link} onClick={onClick}>
      {text}
    </button>
  );
}

export function HandAnalysisView<V>({
  loaded,
  actionIndex,
  back,
  replayer,
  state,
  notStored,
  solver,
  icm,
  headExtra,
}: HandAnalysisViewProps<V>) {
  const h = useUiStrings().handAnalysis;
  const decisions = loaded.status === "ready" ? loaded.analysis.decisions : null;
  const hand = loaded.status === "ready" ? loaded.hand : undefined;
  /** The decision shown in full: picked in the strip; at first the one the hand was opened at, else the worst. */
  const [picked, setPicked] = useState<number | null>(null);
  const selected = useMemo(() => {
    if (!decisions) return null;
    const at = picked ?? actionIndex;
    return decisions.find((d) => d.actionIndex === at) ?? worstOf(decisions) ?? decisions[0] ?? null;
  }, [decisions, picked, actionIndex]);
  const spot = useMemo(() => (decisions && selected ? solverSpotOf(decisions, selected, hand) : null), [decisions, selected, hand]);
  /** The hero's cards, marked in the Solver's grid where they act. */
  const hero = useMemo(() => heroOf(selected), [selected]);

  const links = (
    <div className={styles.links}>
      {back && <LinkOrButton link={back} at={selected?.actionIndex ?? null} arrow />}
      {replayer && <LinkOrButton link={replayer} at={selected?.actionIndex ?? null} />}
      {headExtra}
    </div>
  );

  let body: ReactNode;
  if (loaded.status !== "ready") body = state(loaded);
  else {
    const a = loaded.analysis;
    body = (
      <>
        <HandHead analysis={a} hand={loaded.hand} links={links} />
        {a.potType === "bomb" ? (
          <PotKindNote kind="bomb" />
        ) : a.decisions.some((d) => d.facts.scenario.includes("-mw-")) ? (
          <PotKindNote kind="mw" />
        ) : null}
        {!loaded.stored && <p className={styles.note}>{notStored}</p>}
        {a.decisions.length > 0 && <Timeline decisions={a.decisions} selected={selected} actionIndex={actionIndex} onSelect={setPicked} />}
        {selected ? (
          <div className={spot ? styles.split : styles.single}>
            <DecisionDetail key={selected.order} decision={selected} playedAt={loaded.playedAt ?? null} icm={icm} />
            <SolverPane spot={spot} hero={hero} solver={solver} />
          </div>
        ) : (
          <p className={styles.muted}>{a.status === "not-analysed" ? h.notAnalysed(a.reason ?? "") : h.noGrade}</p>
        )}
      </>
    );
  }

  return (
    <section className={styles.page} aria-labelledby="hand-analysis-title">
      {/* No visible title (the navigation says where you are); named for assistive tech. */}
      <h1 id="hand-analysis-title" className={styles.visuallyHidden}>
        {h.title}
      </h1>
      {loaded.status === "ready" ? null : links}
      {body}
    </section>
  );
}

/** The Solver at the decision picked: the surface's library, a note when it holds nothing there. */
function SolverPane<V>({ spot, hero, solver }: { spot: SolverSpot | null; hero: SolverHero | null; solver: HandAnalysisSolver<V> }) {
  const s = useUiStrings().handAnalysis.solver;
  const view = useRef<V | null>(null);
  const onView = useCallback((next: V) => {
    view.current = next;
  }, []);
  // On a similar flop the hero's cards are the ones carried there.
  const shown = hero && spot?.carried?.cards ? { ...hero, cards: spot.carried.cards } : hero;
  return (
    <aside className={styles.solverPanel} aria-label={s.label}>
      {spot ? (
        <>
          <div className={styles.solverHead}>
            {spot.fromFlop && <span className={styles.muted}>{s.fromFlop}</span>}
            {spot.carried && (
              <span className={styles.muted} title={s.similarTitle}>
                {s.similar}
              </span>
            )}
            <button type="button" className={styles.solverOpen} onClick={() => solver.open(view.current, spot, shown)}>
              {s.open}
            </button>
          </div>
          <solver.Library key={spot.id} spot={spot} hero={shown} onView={onView} />
        </>
      ) : (
        <p className={styles.muted}>{s.none}</p>
      )}
    </aside>
  );
}

/** The loudest graded decision, else null. */
function worstOf(decisions: readonly DecisionAnalysis[]): DecisionAnalysis | null {
  let worst: DecisionAnalysis | null = null;
  for (const d of decisions) {
    const loud = d.grade ? (LOUDNESS[d.grade] ?? 0) : 0;
    if (loud > 0 && (!worst || loud > (LOUDNESS[worst.grade ?? ""] ?? 0))) worst = d;
  }
  return worst;
}

/** The hand at a glance: the hero's cards and seat, the board, the result; the hand's grade, EV lost and score. */
function HandHead({ analysis: a, hand, links }: { analysis: HandAnalysis; hand?: PhfHand; links: ReactNode }) {
  const h = useUiStrings().handAnalysis;
  const f = useFormats();
  const first = a.decisions[0]?.facts;
  const holeCards = first?.holeCards ?? [];
  const position = first?.position ?? null;
  const board = boardOf(hand) ?? a.decisions[a.decisions.length - 1]?.facts.board ?? [];
  const result = resultBb(hand);
  return (
    <header className={styles.head}>
      <div className={styles.headHand}>
        {holeCards.length > 0 && <CardRow cards={holeCards} size="sm" />}
        {position && <span className={styles.seat}>{position}</span>}
        {board.length > 0 && <CardRow cards={board} size="sm" className={styles.board} />}
        {a.potType === "bomb" && <span className={styles.bombBadge}>{h.bombBadge(bombAnteBb(hand))}</span>}
      </div>
      <dl className={styles.headStats}>
        {a.grade ? (
          <div>
            <dt>{h.worst}</dt>
            <dd>
              <GradeTag grade={a.grade} approx={a.potType === "bomb"} />
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{h.evLoss}</dt>
          <dd className={costly(a) ? styles.loss : undefined}>{a.evLoss === null ? "–" : f.signedBb(-a.evLoss)}</dd>
        </div>
        {a.score !== null && (
          <div>
            <dt>{h.score}</dt>
            <dd>{Math.round(a.score)}</dd>
          </div>
        )}
        {result !== null && (
          <div>
            <dt>{h.result}</dt>
            <dd className={result >= EV_EPSILON ? styles.profit : result <= -EV_EPSILON ? styles.loss : undefined}>{f.signedBb(result)}</dd>
          </div>
        )}
      </dl>
      {links}
    </header>
  );
}

/** A bomb pot's ante in big blinds (rounded to a tenth), or null when the hand does not say. */
function bombAnteBb(hand?: PhfHand): number | null {
  const g = (hand as { game?: { bigBlind?: number; bombPot?: { ante?: number } | null } } | undefined)?.game;
  const ante = g?.bombPot?.ante;
  return typeof ante === "number" && typeof g?.bigBlind === "number" && g.bigBlind > 0 ? Math.round((ante / g.bigBlind) * 10) / 10 : null;
}

/** The hand's whole board (the first run's), from the hand itself. */
function boardOf(hand?: PhfHand): string[] | null {
  const runouts = (hand as { board?: { runouts?: Array<{ summaryCards?: string[] }> } } | undefined)?.board?.runouts;
  const cards = runouts?.[0]?.summaryCards;
  return Array.isArray(cards) && cards.length > 0 ? cards : null;
}

/** The hero's net result in big blinds, when the hand says. */
function resultBb(hand?: PhfHand): number | null {
  const h = hand as { results?: { heroNet?: number | null }; game?: { bigBlind?: number } } | undefined;
  const net = h?.results?.heroNet;
  const bb = h?.game?.bigBlind;
  return typeof net === "number" && typeof bb === "number" && bb > 0 ? net / bb : null;
}

function GradeTag({ grade, approx = false }: { grade: string; approx?: boolean }) {
  const h = useUiStrings().handAnalysis;
  return (
    <span className={`${styles.grade} ${styles[`grade-${grade}`] ?? ""}`}>
      <span aria-hidden="true">{GLYPHS[grade] ?? ""}</span> {h.grades[grade] ?? grade}
      {approx ? ` ${h.words.sheet.approxMark}` : null}
    </span>
  );
}

/** The decisions street by street: one chip each, its grade, what it cost and the better play under a bad one. */
function Timeline({
  decisions,
  selected,
  actionIndex,
  onSelect,
}: {
  decisions: readonly DecisionAnalysis[];
  selected: DecisionAnalysis | null;
  actionIndex: number | null;
  onSelect: (actionIndex: number) => void;
}) {
  const h = useUiStrings().handAnalysis;
  const w = h.words;
  const f = useFormats();
  return (
    <ol className={styles.timeline} aria-label={h.decisions}>
      {STREETS.filter((street) => decisions.some((d) => d.street === street)).map((street) => (
        <li key={street} className={styles.streetCol}>
          <span className={styles.streetName}>{h.streets[street]}</span>
          <ol className={styles.chips}>
            {decisions
              .filter((d) => d.street === street)
              .map((d) => {
                const better = betterAlternative(d);
                const chosen = d.chosen !== null ? d.options[d.chosen] : undefined;
                const tone = d.status === "not-analysed" ? "skipped" : (d.grade ?? "neutral");
                return (
                  <li key={d.order} data-action-index={d.actionIndex}>
                    <button
                      type="button"
                      className={[styles.chip, styles[`tone-${tone}`] ?? "", d.actionIndex === actionIndex ? styles.opened : ""]
                        .filter(Boolean)
                        .join(" ")}
                      aria-pressed={d === selected}
                      onClick={() => onSelect(d.actionIndex)}
                    >
                      <span className={styles.chipTop}>
                        <span className={styles.chipGlyph} aria-hidden="true">
                          {d.grade ? GLYPHS[d.grade] : "•"}
                        </span>
                        <span className={styles.chipAction}>
                          {chosen ? w.sheet.option(chosen.action, chosen.sizeBb, chosen.allIn, chosen.sizePot) : (h.actions[d.action] ?? d.action)}
                        </span>
                      </span>
                      <span className={styles.chipSub}>
                        {d.status === "not-analysed" ? (
                          w.sheet.skipped
                        ) : d.grade ? (
                          <>
                            <span className={styles.visuallyHidden}>{h.grades[d.grade]} </span>
                            <span className={costly(d) ? styles.loss : undefined}>{d.evLoss === null ? "–" : f.signedBb(-d.evLoss)}</span>
                          </>
                        ) : (
                          h.ungraded
                        )}
                      </span>
                      {better && (
                        <span className={styles.chipBetter}>→ {w.sheet.option(better.action, better.sizeBb, better.allIn, better.sizePot)}</span>
                      )}
                    </button>
                  </li>
                );
              })}
          </ol>
        </li>
      ))}
    </ol>
  );
}

/** One decision in full: its verdict, every option against the best, the spot in words, the facts and the notes. */
function DecisionDetail({
  decision: d,
  playedAt,
  icm,
}: {
  decision: DecisionAnalysis;
  playedAt: string | null;
  icm: HandAnalysisViewProps<unknown>["icm"];
}) {
  const h = useUiStrings().handAnalysis;
  const w = h.words;
  const f = useFormats();
  const chosen = d.chosen !== null ? d.options[d.chosen] : undefined;
  const why = w.explain(d);
  const short = w.brief(d);
  const facts = factRows(d, w);
  return (
    <article className={styles.detail} aria-labelledby="decision-title">
      <header className={styles.detailHead}>
        <h2 id="decision-title" className={styles.detailTitle}>
          <span className={styles.muted}>{h.streets[d.street]} · </span>
          {chosen ? w.sheet.option(chosen.action, chosen.sizeBb, chosen.allIn, chosen.sizePot) : (h.actions[d.action] ?? d.action)}
        </h2>
        <p className={styles.verdict}>
          {d.status === "not-analysed" ? (
            <span className={styles.muted}>{h.skipped(w.reasons[d.reason ?? ""] ?? d.reason ?? "")}</span>
          ) : d.grade ? (
            <GradeTag grade={d.grade} approx={d.source === "approx" || d.approximations.includes("bomb-pot")} />
          ) : (
            <span className={styles.muted}>{h.ungraded}</span>
          )}
          {d.grade && d.evLoss !== null && (
            <span>
              <span className={costly(d) ? styles.loss : undefined}>{f.signedBb(-d.evLoss)}</span>
              {d.evLossPot !== null && d.evLoss >= EV_EPSILON ? <span className={styles.muted}> · {h.evLossPot(f.percent(d.evLossPot))}</span> : null}
            </span>
          )}
          <span className={styles.muted}>{h.sources[d.source] ?? d.source}</span>
        </p>
      </header>

      {d.options.length > 0 && <OptionsTable decision={d} />}

      {short.lead && (
        <section className={styles.why} aria-label={h.why}>
          <span className={styles.label}>{h.why}</span>
          <p className={styles.whyLead}>{short.lead}</p>
          {short.points.length > 0 && (
            <ul className={styles.whyPoints}>
              {short.points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          )}
          {why.length > 0 && (
            <details className={styles.whyFull}>
              <summary>{w.sheet.whyFull}</summary>
              {why.map((sentence) => (
                <p key={sentence}>{sentence}</p>
              ))}
            </details>
          )}
        </section>
      )}

      {facts.length > 0 && (
        <section aria-label={h.spot}>
          <span className={styles.label}>{h.spot}</span>
          <dl className={styles.facts}>
            {facts.map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {d.flags.length > 0 && (
        <section aria-label={h.flags}>
          <span className={styles.label}>{h.flags}</span>
          <ul className={styles.flags}>
            {d.flags.map((flag) => (
              <li key={flag.code}>
                <span className={`${styles.severity} ${styles[`severity-${flag.severity}`] ?? ""}`}>{w.severity[flag.severity] ?? flag.severity}</span>
                <span>{w.flags[flag.code] ?? flag.code}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {d.facts.icm && icm && (
        <section aria-label={h.icm}>
          <span className={styles.label}>{h.icm}</span>
          {icm(d, playedAt)}
        </section>
      )}

      {d.approximations.length > 0 && (
        <details className={styles.approx}>
          <summary>{h.approximate}</summary>
          <ul>
            {d.approximations.map((code) => (
              <li key={code}>{w.approximations[code] ?? code}</li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

const ACTION_TONE: Record<string, string> = { fold: "fold", check: "check", call: "call", bet: "raise", raise: "raise" };

/** Every option: how often the reference plays it, its EV and what it gives up against the best; yours and the best marked. */
function OptionsTable({ decision: d }: { decision: DecisionAnalysis }) {
  const h = useUiStrings().handAnalysis;
  const w = h.words;
  const f = useFormats();
  const best = bestOption(d);
  const bestEv = best === null ? null : (d.options[best]?.ev ?? null);
  const worstGap = bestEv === null ? 0 : Math.max(...d.options.map((o) => bestEv - o.ev), 0);
  const label = (o: OptionAnalysis) => w.sheet.option(o.action, o.sizeBb, o.allIn, o.sizePot);
  return (
    <section aria-label={h.options}>
      <span className={styles.label}>{h.options}</span>
      <table className={styles.options}>
        <thead>
          <tr>
            <th scope="col">{h.option}</th>
            <th scope="col">{h.frequency}</th>
            <th scope="col" className={styles.num}>
              {h.ev}
            </th>
            <th scope="col" className={styles.num}>
              {h.delta}
            </th>
          </tr>
        </thead>
        <tbody>
          {d.options.map((o, i) => {
            const mine = i === d.chosen;
            const gap = bestEv === null ? 0 : bestEv - o.ev;
            const tone = o.allIn ? "allin" : (ACTION_TONE[o.action] ?? "fold");
            return (
              <tr key={i} className={mine ? styles.mine : undefined} aria-current={mine ? "true" : undefined}>
                <th scope="row">
                  <span className={styles.optionName}>
                    <span className={`${styles.swatch} ${styles[`act-${tone}`] ?? ""}`} aria-hidden="true" />
                    {label(o)}
                  </span>
                  {mine && <span className={`${styles.tag} ${styles.tagYou}`}>{h.you}</span>}
                  {i === best && <span className={`${styles.tag} ${styles.tagBest}`}>{h.bestTag}</span>}
                </th>
                <td>
                  <span className={styles.freq}>
                    <span className={styles.freqBar} aria-hidden="true">
                      <span className={styles[`act-${tone}`]} style={{ inlineSize: `${Math.max(0, Math.min(1, o.freq)) * 100}%` }} />
                    </span>
                    <span className={styles.num}>{f.percent(o.freq)}</span>
                  </span>
                </td>
                <td className={styles.num}>{f.signedBb(o.ev)}</td>
                <td className={styles.num}>
                  {i === best || gap < EV_EPSILON ? (
                    <span className={styles.muted}>–</span>
                  ) : (
                    <span className={styles.gap}>
                      <span className={styles.gapBar} aria-hidden="true">
                        <span style={{ inlineSize: `${worstGap > 0 ? (gap / worstGap) * 100 : 0}%` }} />
                      </span>
                      <span className={styles.loss}>{f.signedBb(-gap)}</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {d.source === "approx" && <p className={styles.hint}>{w.sheet.approxNote}</p>}
    </section>
  );
}

/** The spot's facts as the analysis sheet lists them, in its words. */
function factRows(d: DecisionAnalysis, w: Words["words"]): Array<[string, ReactNode]> {
  const s = w.sheet;
  const facts = d.facts;
  const rows: Array<[string, ReactNode]> = [];
  rows.push([s.facts.spot, s.spotValue(facts)]);
  if (facts.position) rows.push([s.facts.position, facts.position]);
  rows.push([s.facts.hand, facts.street === "preflop" ? (facts.handClass ?? facts.holeCards.join(" ")) : s.handValue(facts)]);
  if (facts.board.length > 0 && facts.texture) rows.push([s.facts.board, s.textureValue(facts)]);
  if (facts.draws.length > 0) rows.push([s.facts.draws, s.drawsValue(facts)]);
  rows.push([s.facts.pot, s.bb(facts.potBb)]);
  if (facts.toCallBb > 0) rows.push([s.facts.toCall, s.bb(facts.toCallBb)]);
  if (facts.potOdds !== null) rows.push([s.facts.potOdds, s.pct(facts.potOdds)]);
  if (facts.equity) rows.push([s.facts.equity, s.equityValue(facts.equity.value, facts.equity.range)]);
  // MDF is postflop only (§4), even when an older row carries one.
  if (facts.mdf !== null && facts.street !== "preflop") rows.push([s.facts.mdf, s.pct(facts.mdf)]);
  if (facts.betPot !== null) rows.push([s.facts.betPot, s.ofPot(facts.betPot)]);
  if (facts.spr !== null) rows.push([s.facts.spr, s.ratio(facts.spr)]);
  rows.push([s.facts.effStack, s.bb(facts.effStackBb)]);
  if (facts.blockers.length > 0) rows.push([s.facts.blockers, s.blockersValue(facts)]);
  if (facts.villain) rows.push([s.facts.villain, s.villainValue(facts.villain.range, facts.villain.passive, facts.villain.hands)]);
  const mw = facts.multiway;
  if (mw && mw.players >= 3) {
    rows.push([s.facts.players, s.playersValue(mw.players, mw.behind)]);
    const each = mw.opponents.filter((o) => o.equity !== null).map((o) => ({ equity: o.equity ?? 0, range: o.range }));
    if (each.length > 0) rows.push([s.facts.vsEach, s.vsEachValue(each)]);
    if (mw.mdfSplit) rows.push([s.facts.mdfSplit, s.mdfSplitValue(mw.mdfSplit.mdf, mw.mdfSplit.defenders, mw.mdfSplit.each)]);
    if (mw.foldEquity) rows.push([s.facts.foldEquity, s.foldEquityValue(mw.foldEquity.all, mw.foldEquity.needed)]);
    if (mw.outs) rows.push([s.facts.outs, s.outsValue(mw.outs.nut, mw.outs.nonNut, mw.outs.cards)]);
  }
  return rows;
}
