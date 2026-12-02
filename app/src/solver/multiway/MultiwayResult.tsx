/**
 * A solved three-way spot (`docs/MULTIWAY.md` §5 M6; canvas MW-D, MW-E):
 *
 * - the **strip**: the flop, then a card per decision on the way - the seat
 *   (in its colour), the pot and every option with its share, the one taken
 *   lit; a click on an option walks it, a click on the seat goes back to
 *   that decision. A fold that leaves two is followed by a dashed
 *   "heads-up from here" card; a dealt card is a street's card (click: pick
 *   another); the end is the card to pick, the river being solved, or how
 *   the hand ends;
 * - under it, while a card is picked, the deck;
 * - the tools: Strategy + EV | Ranges, the hand filters' chips, each seat's
 *   EV here (signed, bb, net from the flop; a folded seat greyed), the
 *   accuracy, Lock (off: no nodelock on a multiway solve in v1);
 * - the body: the acting seat's grid and panel (the Library's
 *   `StrategyView`, with the hand filters), or the three ranges side by side
 *   across the width.
 *
 * Turns are in the solve; a river is re-solved the first time it is opened
 * (`river.ts`, well under a second) and kept for the session. With **finer
 * turn sizes** on (the turn's sizes bar, `LiveTurn.tsx`, §5 M7) each turn
 * walked is re-solved here with them (`turn.ts`: seconds, tens on a wide
 * single-raised pot; the strip's turn card shows its progress, Cancel goes
 * back to the solve's turn) and its rivers are re-solved from it. Where the
 * view stands is in the route (`multiwayViewOf`): the steps, the tab, the
 * filter, the live sizes - a reload solves the live turn again, as the
 * Library's live turns do.
 */
import { CardRow } from "@rail/ui/cards/PlayingCard";
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";

import { useT } from "../../i18n";
import { errorText, ipc, onMultiwayTurnProgress, type MultiwayMemoryEstimate, type MultiwaySpot, type MultiwayTurnProgress } from "../../lib/ipc";
import {
  ActiveFilters,
  actionColours,
  EMPTY_FILTER,
  HandFilters,
  LockGlyph,
  Segmented,
  SignedBb,
  SolverHostProvider,
  solverStyles,
  StrategyView,
  Strip,
  ToolButton,
  type HandFilter,
  type MultiwayChunk,
  type SolverDict,
} from "../door";
import { useSolverHost } from "../host";
import type { NodeLock } from "../nodelock/data";
import { TurnSizesBar, TurnSolving } from "./LiveTurn";
import { riverKey, solveRiver } from "./river";
import { seatClass } from "./seats";
import type { MultiwayView } from "./spot";
import { cancelTurn, parseTurnSizes, sizesList, solveTurn, turnCached, turnKey, turnShare, turnSizesText, type TurnRunner, type TurnSizes } from "./turn";
import { className, filterData, filterMask, seatsAt, strategyModel, type SeatAt } from "./view";
import { boardAt, isCard, liveSeats, parseSteps, stepBack, stepsText, stepsTo, turnPlays, walk, type Layer, type Place, type Walk } from "./walk";
import styles from "./multiway.module.css";

type RiverState = { key: string; status: "ready"; chunk: MultiwayChunk } | { key: string; status: "error"; error: string };
/** A live turn's state: solved, failed, or (no state of its key) being solved. */
type TurnState = RiverState;

/** The backend's live turns. */
const IPC_TURNS: TurnRunner = {
  solve: (req) => ipc.multiwayTurnSolve(req),
  cancel: (key) => ipc.multiwayTurnCancel(key),
  onProgress: onMultiwayTurnProgress,
};

export interface MultiwayResultProps {
  id: string;
  row: NodeLock;
  chunk: MultiwayChunk;
  view: MultiwayView;
  onView: (view: MultiwayView) => void;
  /** The accuracy badge (how the solve ended), on the tools' row. */
  badge?: ReactNode;
  /** Asks the backend for a river (tests give their own). */
  runRiver?: typeof ipc.multiwayRiverSolve;
  /** Asks the backend for a live turn (tests give their own). */
  runTurn?: TurnRunner;
  /** Counts a live turn's tree for the sizes editor (tests give their own). */
  estimateTurn?: (spot: MultiwaySpot, storage: "f32") => Promise<MultiwayMemoryEstimate>;
}

export function MultiwayResult(props: MultiwayResultProps) {
  const host = useSolverHost();
  return (
    <SolverHostProvider host={host}>
      <Result {...props} />
    </SolverHostProvider>
  );
}

function Result({ id, row, chunk, view, onView, badge = null, runRiver = ipc.multiwayRiverSolve, runTurn = IPC_TURNS, estimateTurn }: MultiwayResultProps) {
  const host = useSolverHost();
  const t = host.t;
  const m = useT().nodelock.multiway.result;
  const steps = useMemo(() => parseSteps(view.at), [view.at]);
  /** Turns re-solved live with these sizes (§5 M7), or null: the solve's own turns. */
  const sizes = useMemo(() => parseTurnSizes(view.live), [view.live]);

  // The live turn the steps open, when turns are live and they reach one.
  const first = useMemo(() => walk(chunk, steps, null, sizes ? { chunk: null } : null), [chunk, steps, sizes]);
  const turnPending = first.at.kind === "turn" ? first.at : null;
  const tKey = turnPending && sizes ? turnKey(id, turnPending.deal, turnPending.card, sizes) : null;
  const [turn, setTurn] = useState<TurnState | null>(null);
  const [turnProgress, setTurnProgress] = useState<{ key: string; progress: MultiwayTurnProgress } | null>(null);
  const [turnAttempt, setTurnAttempt] = useState(0);
  useEffect(() => {
    if (!turnPending || !tKey || !sizes) return;
    let live = true;
    solveTurn(tKey, chunk, turnPending.deal, turnPending.card, sizes, runTurn, (progress) => live && setTurnProgress({ key: tKey, progress })).then(
      (solved) => live && setTurn({ key: tKey, status: "ready", chunk: solved }),
      (error: unknown) => live && setTurn({ key: tKey, status: "error", error: errorText(error) }),
    );
    return () => {
      live = false;
    };
    // `turnPending` and `sizes` are in `tKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tKey, chunk, turnAttempt, runTurn]);
  const turnState = turn && turn.key === tKey ? turn : null;
  const turnChunk = tKey ? (turnState?.status === "ready" ? turnState.chunk : turnCached(tKey)) : null;
  const second = useMemo(() => (turnChunk ? walk(chunk, steps, null, { chunk: turnChunk }) : first), [chunk, steps, turnChunk, first]);

  // The river the steps open, when they reach one: below the stored turn or the live one.
  const pending = second.at.kind === "river" ? second.at : null;
  const riverBase = pending ? second.layers[pending.layer]?.chunk : null;
  const key = pending && riverBase ? riverKey(pending.layer === 0 ? id : (tKey ?? id), pending.deal, pending.card) : null;
  const [river, setRiver] = useState<RiverState | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!pending || !key || !riverBase) return;
    let live = true;
    // Until it answers, no state of this key: the view reads that as solving.
    solveRiver(key, riverBase, pending.deal, pending.card, runRiver).then(
      (solved) => live && setRiver({ key, status: "ready", chunk: solved }),
      (error: unknown) => live && setRiver({ key, status: "error", error: errorText(error) }),
    );
    return () => {
      live = false;
    };
    // `pending` and `riverBase` are `second`'s: its key says all of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, runRiver]);
  const riverChunk = river && river.key === key && river.status === "ready" ? river.chunk : null;
  const walked = useMemo(
    () => (riverChunk ? walk(chunk, steps, riverChunk, turnChunk ? { chunk: turnChunk } : null) : second),
    [chunk, steps, riverChunk, turnChunk, second],
  );
  const layers: Layer[] = walked.layers;

  // Steps that do not fit the solve (an old link) are dropped from the route.
  const fitted = walked.at.kind === "river" || walked.at.kind === "turn" ? view.at : stepsText(walked.steps);
  useEffect(() => {
    if (fitted !== view.at) onView({ ...view, at: fitted });
  }, [fitted, view, onView]);

  // The stored turn deal the walk reaches (passed, at, or being solved): the turn's sizes bar shows there.
  const turnAt = useMemo(() => storedTurnAt(chunk, walked), [chunk, walked]);
  const setLive = (next: TurnSizes | null) => {
    if (!next) cancelTurn(runTurn);
    onView({ ...view, live: next ? turnSizesText(next) : "" });
  };

  const go = (next: readonly string[]) => onView({ ...view, at: stepsText(next) });
  const filter: HandFilter = { include: view.include, exclude: view.exclude };
  const setFilter = (next: HandFilter) => onView({ ...view, include: [...next.include], exclude: [...next.exclude] });

  const at = walked.at;
  const decision = at.kind === "decision" ? at : null;
  const layer = decision ? layers[decision.layer] : null;
  const board = useMemo(() => (decision && layer ? boardOf(layers, decision.layer, decision.node) : []), [decision, layer, layers]);
  const seats = useMemo(() => (decision && layer ? seatsAt(layer, decision.node, board) : null), [decision, layer, board]);
  const data = useMemo(() => (decision && layer ? filterData(layer, decision.node, board) : null), [decision, layer, board]);
  const include = filterMask(data, filter);

  const strip = (
    <div className={solverStyles.stripBox}>
      <Strip label={m.label}>
        <FlopCard chunk={chunk} t={t} />
        <StripCards
          walked={walked}
          layers={layers}
          steps={steps}
          river={river && river.key === key ? river : null}
          turn={walked.at.kind === "turn" ? { state: turnState, progress: turnProgress?.key === tKey ? turnProgress.progress : null } : null}
          live={sizes}
          onGo={go}
          t={t}
        />
      </Strip>
    </div>
  );
  const deck = at.kind === "deal" ? <DealDeck chunk={layers[at.layer].chunk} deal={at.node} onPick={(card) => go([...walked.steps, card])} t={t} /> : null;
  const turnBar = turnAt ? (
    <TurnSizesBar chunk={chunk} deal={turnAt.deal} card={turnAt.card} live={sizes} onLive={setLive} {...(estimateTurn ? { estimate: estimateTurn } : {})} />
  ) : null;

  let body: ReactNode;
  if (decision && layer && seats && view.tab === "ranges") {
    body = <Ranges seats={seats} />;
  } else if (decision && layer && seats) {
    const viewKey = `${id}|${layers.length}|${decision.layer}|${decision.node}|${board.join("")}`;
    const model = strategyModel(layer, decision.node, board, t, viewKey, include);
    const node = layer.chunk.nodes[decision.node];
    body = (
      <StrategyView
        model={model}
        overview={
          <p className={solverStyles.over}>
            <strong>{t.panel.toAct(model.actor)}</strong>
            <span>{t.panel.pot(node.pot, node.toCall)}</span>
          </p>
        }
        empty={
          include && (model.reach ?? 1) <= 0 ? (
            <div className={solverStyles.empty}>
              <p>{t.filters.none(model.actor)}</p>
              <button type="button" className={solverStyles.link} onClick={() => setFilter(EMPTY_FILTER)}>
                {t.filters.clearFilter}
              </button>
            </div>
          ) : undefined
        }
        filters={<HandFilters data={data} filter={filter} onFilter={setFilter} colours={model.actions.map((a) => a.colour)} />}
      />
    );
  } else if (at.kind === "turn") {
    body = (
      <TurnSolving
        card={at.card}
        progress={turnProgress?.key === tKey ? turnProgress.progress : null}
        error={turnState?.status === "error" ? turnState.error : null}
        onCancel={() => setLive(null)}
        onRetry={() => {
          setTurn(null);
          setTurnAttempt((n) => n + 1);
        }}
        t={t}
      />
    );
  } else if (at.kind === "river") {
    const state = river && river.key === key ? river : null;
    body =
      state?.status === "error" ? (
        <div className={solverStyles.message}>
          <p>{m.riverError(state.error)}</p>
          <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            setRiver(null);
            setAttempt((n) => n + 1);
          }}
        >
            {m.retry}
          </button>
        </div>
      ) : (
        <RailLoader label={m.solvingRiver} showLabel centered />
      );
  } else {
    body = null;
  }

  return (
    <section className={styles.result} aria-label={row.name}>
      {strip}
      {turnBar}
      {deck}
      <div className={solverStyles.tools}>
        <Segmented
          tabs
          label={t.tabs.label}
          value={view.tab}
          options={(["strategy", "ranges"] as const).map((x) => ({ value: x, label: t.tabs[x] }))}
          onChange={(tab) => onView({ ...view, tab })}
        />
        <ActiveFilters filter={filter} onFilter={setFilter} />
        {seats ? <SeatEvs seats={seats} /> : null}
        <span className={solverStyles.spacer} />
        {badge}
        <ToolButton
          size="sm"
          disabled={!steps.length}
          title={m.backTitle}
          onClick={() => go(stepBack(walked.at.kind === "river" || walked.at.kind === "turn" ? steps : walked.steps))}
        >
          {m.back}
        </ToolButton>
        <ToolButton size="sm" disabled={!steps.length} title={m.flopTitle} onClick={() => go([])}>
          {m.flop}
        </ToolButton>
        {/* A disabled button shows no tooltip of its own: the span carries it. */}
        <span title={m.lockOff} className={styles.lockOff}>
          <ToolButton size="sm" tone="lock" disabled onClick={() => undefined}>
            <LockGlyph />
            {m.lock}
          </ToolButton>
        </span>
      </div>
      {body}
    </section>
  );
}

/** The board at a node of a layer: its chunk's board with the cards dealt on the way. */
function boardOf(layers: readonly Layer[], layer: number, node: number): string[] {
  return boardAt(layers[layer].chunk, node);
}

/** The stored turn deal the walk reaches - passed, at, or its live turn being solved - and the card picked there. */
export function storedTurnAt(chunk: MultiwayChunk, walked: Walk): { deal: number; card: string | null } | null {
  if (walked.at.kind === "turn") return { deal: walked.at.deal, card: walked.at.card };
  const passed = walked.visits.find((v) => v.layer === 0 && turnPlays(chunk, v.node));
  if (passed) return { deal: passed.node, card: chunk.nodes[passed.node].labels[passed.edge] };
  if (walked.at.kind === "deal" && walked.at.layer === 0 && turnPlays(chunk, walked.at.node)) return { deal: walked.at.node, card: null };
  return null;
}

/** The flop's card: the board and the pot at the start. */
function FlopCard({ chunk, t }: { chunk: MultiwayChunk; t: SolverDict }) {
  return (
    <div className={`${solverStyles.pcard} ${solverStyles.pcardStreet}`}>
      <span className={solverStyles.pcardHead}>
        {t.panel.streetName("flop")}
        <span className={solverStyles.pcardPot}>{t.preflop.stack(chunk.header.pot)}</span>
      </span>
      <span className={solverStyles.pcardBoard}>
        <CardRow cards={chunk.header.board.slice(0, 3)} size="sm" />
      </span>
    </div>
  );
}

/** Every card after the flop's: the decisions and deals passed, then where the walk stands. */
function StripCards({
  walked,
  layers,
  steps,
  river,
  turn,
  live,
  onGo,
  t,
}: {
  walked: Walk;
  layers: readonly Layer[];
  steps: readonly string[];
  river: RiverState | null;
  /** A live turn being solved: its state (none while it runs) and progress. */
  turn: { state: TurnState | null; progress: MultiwayTurnProgress | null } | null;
  /** The live turns' sizes, or null. */
  live: TurnSizes | null;
  onGo: (steps: string[]) => void;
  t: SolverDict;
}) {
  const m = useT().nodelock.multiway.result;
  const streetName = useT().nodelock.streets;
  const cards: ReactNode[] = [];
  const seats = layers[0].chunk.header.seats;
  const liveTurn = layers.some((layer) => layer.kind === "turn");
  const liveText = live
    ? (["turn", "river"] as const).map((street) => m.turn.street(streetName[street] ?? street, m.turn.sizes(sizesList(live[street].bet), sizesList(live[street].raise)))).join("; ")
    : "";
  walked.visits.forEach((visit, i) => {
    const chunk = layers[visit.layer]?.chunk;
    if (!chunk) return;
    const node = chunk.nodes[visit.node];
    const before = stepsTo(walked, visit);
    if (node.kind === "chance") {
      const card = node.labels[visit.edge];
      cards.push(
        <button
          key={`d${i}`}
          type="button"
          className={`${solverStyles.pcard} ${solverStyles.pcardStreet}`}
          title={t.panel.repick(node.street === "turn" ? "turn" : "river")}
          onClick={() => onGo(before)}
        >
          <span className={solverStyles.pcardHead}>
            {t.panel.streetName(node.street === "turn" ? "turn" : "river")}
            <span className={solverStyles.pcardPot}>{t.preflop.stack(node.pot)}</span>
          </span>
          <span className={solverStyles.pcardBoard}>
            <CardRow cards={[card]} size="sm" />
            {liveTurn && visit.layer === 0 && node.street === "turn" ? (
              <span className={styles.liveTag} title={m.turn.liveCard(liveText)}>
                {m.turn.liveTag}
              </span>
            ) : null}
          </span>
        </button>,
      );
      return;
    }
    cards.push(<DecisionCard key={`a${i}`} chunk={chunk} node={visit.node} taken={visit.edge} onGo={(label) => onGo(label === null ? before : [...before, label])} t={t} />);
    if (node.labels[visit.edge] === "F" && liveSeats(node).length === 3) {
      const left = liveSeats(node).filter((seat) => seat !== node.player);
      cards.push(
        <div key={`h${i}`} className={`${solverStyles.pcard} ${styles.headsUp}`}>
          <b>{m.folds(seats[node.player])}</b>
          <span>{m.headsUp(seats[left[0]], seats[left[1]])}</span>
          <span className={solverStyles.pcardQuiet}>{m.blocks(seats[node.player])}</span>
        </div>,
      );
    }
  });
  const at: Place = walked.at;
  if (at.kind === "decision") {
    const chunk = layers[at.layer].chunk;
    cards.push(<DecisionCard key="now" chunk={chunk} node={at.node} taken={null} onGo={(label) => label !== null && onGo([...walked.steps, label])} t={t} />);
  } else if (at.kind === "deal") {
    const node = layers[at.layer].chunk.nodes[at.node];
    const street = node.street === "turn" ? "turn" : "river";
    cards.push(
      <div key="deal" className={`${solverStyles.pcard} ${solverStyles.pcardEnd}`} data-current>
        <span className={solverStyles.pcardHead}>
          {t.panel.streetName(street)}
          <span className={solverStyles.pcardPot}>{t.preflop.stack(node.pot)}</span>
        </span>
        <span className={`${solverStyles.pcardLine} ${solverStyles.pcardQuiet}`}>{t.panel.dealPick(street)}</span>
      </div>,
    );
  } else if (at.kind === "turn") {
    // A live turn being solved: the card, the share done (the Library's strip card).
    const node = layers[0].chunk.nodes[at.deal];
    const share = turnShare(turn?.progress ?? null);
    const failed = turn?.state?.status === "error";
    cards.push(
      <button
        key="turn"
        type="button"
        className={`${solverStyles.pcard} ${solverStyles.pcardEnd}`}
        data-current
        title={t.panel.repick("turn")}
        onClick={() => onGo(steps.slice(0, steps.indexOf(at.card)))}
      >
        <span className={solverStyles.pcardHead}>
          {t.panel.streetName("turn")}
          <span className={solverStyles.pcardPot}>{t.preflop.stack(node.pot)}</span>
        </span>
        <span className={solverStyles.pcardBoard}>
          <CardRow cards={[at.card]} size="xs" />
          <span className={solverStyles.pcardQuiet}>{failed ? m.retry : t.solving.short(share)}</span>
        </span>
        {failed ? null : (
          <span className={solverStyles.miniBar} aria-hidden="true">
            <span style={{ inlineSize: `${Math.round(share * 100)}%` }} />
          </span>
        )}
      </button>,
    );
  } else if (at.kind === "river") {
    const node = layers[at.layer].chunk.nodes[at.deal];
    cards.push(
      <button
        key="river"
        type="button"
        className={`${solverStyles.pcard} ${solverStyles.pcardEnd}`}
        data-current
        title={t.panel.repick("river")}
        onClick={() => onGo(steps.slice(0, steps.indexOf(at.card)))}
      >
        <span className={solverStyles.pcardHead}>
          {t.panel.streetName("river")}
          <span className={solverStyles.pcardPot}>{t.preflop.stack(node.pot)}</span>
        </span>
        <span className={solverStyles.pcardBoard}>
          <CardRow cards={[at.card]} size="xs" />
          <span className={solverStyles.pcardQuiet}>{river?.status === "error" ? m.retry : m.solvingRiver}</span>
        </span>
      </button>,
    );
  } else {
    cards.push(
      <div key="over" className={`${solverStyles.pcard} ${solverStyles.pcardEnd}`} data-current>
        <span className={solverStyles.pcardHead}>{m.over}</span>
        <span className={`${solverStyles.pcardLine} ${solverStyles.pcardQuiet}`}>{at.winner !== null ? m.wins(seats[at.winner]) : m.showdown}</span>
      </div>,
    );
  }
  return <>{cards}</>;
}

/** One decision: the seat (in its colour) and its options with their shares; the one taken lit, none on the decision to make. */
function DecisionCard({ chunk, node, taken, onGo, t }: { chunk: MultiwayChunk; node: number; taken: number | null; onGo: (label: string | null) => void; t: SolverDict }) {
  const m = useT().nodelock.multiway.result;
  const at = chunk.nodes[node];
  const shares = useMemo(() => chunk.frequency(node), [chunk, node]);
  const colours = actionColours(at.actions.map((x) => ({ kind: x.kind, amount: x.amount })));
  const seat = chunk.header.seats[at.player];
  const acting = taken === null;
  return (
    <div className={`${solverStyles.pcard} ${acting ? solverStyles.pcardActing : ""} ${styles.seatCard} ${seatClass(at.player)}`} data-current={acting || undefined}>
      <button type="button" className={solverStyles.pcardHead} aria-pressed={acting} title={acting ? seat : t.preflop.rewind(seat)} onClick={() => onGo(null)}>
        {seat}
        <span className={solverStyles.pcardPot}>{t.preflop.stack(at.pot)}</span>
      </button>
      {at.actions.map((action, a) => {
        const isTaken = a === taken;
        if (!isTaken && (shares[a] ?? 0) < 0.0005) return null;
        return (
          <button
            key={action.label}
            type="button"
            className={`${solverStyles.opt} ${isTaken ? solverStyles.optTaken : ""} ${taken !== null && !isTaken ? solverStyles.optOther : ""}`}
            aria-pressed={taken !== null ? isTaken : undefined}
            title={action.kind === "fold" && liveSeats(at).length === 3 ? m.blocks(seat) : undefined}
            onClick={() => onGo(action.label)}
          >
            <span className={`${solverStyles.optDot} ${colours[a]}`} aria-hidden="true" />
            <span className={solverStyles.optLabel}>{t.action(action.kind, action.sizePot, action.amount)}</span>
            <span className={solverStyles.optShare}>{t.shareOnly(shares[a] ?? 0)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The next street's card: the deck as four rows of thirteen; the board's cards are off. */
function DealDeck({ chunk, deal, onPick, t }: { chunk: MultiwayChunk; deal: number; onPick: (card: string) => void; t: SolverDict }) {
  const node = chunk.nodes[deal];
  const street = node.street === "turn" ? "turn" : "river";
  const dealt = new Set(node.labels);
  const board = boardAt(chunk, deal);
  const text = (card: string) => `${card[0]}${SUIT_SYMBOL[card[1]] ?? card[1]}`;
  return (
    <div className={solverStyles.deal} role="group" aria-label={t.panel.dealPick(street)}>
      <span className={solverStyles.dealHead}>{t.panel.dealPick(street)}</span>
      {["s", "h", "d", "c"].map((suit) => (
        <div key={suit} className={solverStyles.deckRow}>
          {[..."AKQJT98765432"].map((rank) => {
            const card = `${rank}${suit}`;
            const open = dealt.has(card) && isCard(card);
            const label = board.includes(card) ? t.panel.onBoard(text(card)) : text(card);
            return (
              <button
                key={card}
                type="button"
                className={`${solverStyles.pc} ${solverStyles[`pc${suit.toUpperCase()}`]}`}
                disabled={!open}
                aria-label={label}
                title={label}
                onClick={() => onPick(card)}
              >
                {text(card)}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

const SUIT_SYMBOL: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };

/** Each seat's EV here: signed and coloured, bb, the actor marked, a folded seat greyed. */
function SeatEvs({ seats }: { seats: readonly SeatAt[] }) {
  const m = useT().nodelock.multiway.result;
  return (
    <div className={styles.evs} role="group" aria-label={m.evsLabel}>
      {seats.map((s) => (
        <span
          key={s.seat}
          className={`${styles.ev} ${seatClass(s.seat)} ${s.acting ? styles.evActing : ""} ${s.live ? "" : styles.evOut}`}
          title={s.live ? m.evTitle(s.name) : m.foldedTitle(s.name)}
        >
          <b>{s.name}</b>
          {s.live && s.ev !== null ? <SignedBb value={s.ev} text={m.signedBb(s.ev)} /> : <span>{m.folded}</span>}
        </span>
      ))}
    </div>
  );
}

/** The three ranges here side by side, each a 13×13 grid in the seat's colour; a folded seat's greyed (it still blocks). */
function Ranges({ seats }: { seats: readonly SeatAt[] }) {
  const m = useT().nodelock.multiway.result;
  return (
    <div className={styles.tri} role="group" aria-label={m.rangesLabel}>
      {seats.map((s) => (
        <div key={s.seat} className={`${styles.triCol} ${seatClass(s.seat)} ${s.live ? "" : styles.triOut}`}>
          <div className={styles.triHead}>
            <span className={styles.order}>{s.seat + 1}</span>
            <b>{s.name}</b>
            <span>{m.combos(s.combos)}</span>
            <span className={solverStyles.spacer} />
            {s.live && s.ev !== null ? <SignedBb value={s.ev} text={m.signedBb(s.ev)} /> : <span>{m.folded}</span>}
          </div>
          <div className={styles.triGrid}>
            {s.classes.map((w, k) => (
              <span key={k} title={className(k)} data-on={w > 0 || undefined}>
                <i style={{ "--w": w } as CSSProperties} />
                <em>{className(k)}</em>
              </span>
            ))}
          </div>
          <span className={solverStyles.pcardQuiet}>{s.live ? (s.acting ? m.toAct : m.inHand) : m.outOfHand}</span>
        </div>
      ))}
    </div>
  );
}

