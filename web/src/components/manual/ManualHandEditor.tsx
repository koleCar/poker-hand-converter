/**
 * `/convert/manual`: build a hand on the table.
 *
 * Design B (owner, 2026-11-30; canvas page `ideas-manual`). The settings bar
 * holds what is set once per hand: the game, the stakes (a list with a
 * search box), how many players, bb or money, Undo and Restart. The felt is
 * the replayer's own table: clicking a player opens their action in a popup
 * beside them (a later player skips the ones in between), a name renames it,
 * cards and the board open the picker, which also opens by itself when a
 * street needs cards, so nothing is dealt at random. The replayer's transport
 * steps back through what was entered. Everything else is in the panel beside
 * the table: your position and cards, where the hand stands, the seat, the
 * hand so far (a click looks back to that point) and the way out. A hand is
 * not built until your own cards are in.
 *
 * The editor owns one serializable `EditorState`; the engine, the settlement,
 * the table frame and the built PHF hand are all derived from it on every
 * render (a hand is a few dozen actions), so there is no second copy of
 * anything to drift.
 *
 * Like the rest of `/convert`, nothing here talks to a server until the user
 * explicitly saves to their library. The unfinished hand is kept in this
 * browser's `localStorage` so a reload does not lose it.
 */

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useDict } from "../../lib/i18n/client";
import {
  BOARD_SIZE,
  buildManualDraft,
  buildManualHand,
  newManualHandId,
  passUntil,
  replayManual,
  settleManual,
  setupProblems,
  type ManualAction,
  type ManualMeta,
} from "../../lib/manual";
import type { Dict } from "../../lib/i18n/types";
import { Overlay } from "@rail/ui/overlay/Overlay";
import { createAmountFormatter } from "@rail/ui/replayer/tableMath";
import { ReplayControls } from "@rail/ui/replayer/ReplayControls";
import { CardRow } from "@rail/ui/cards/PlayingCard";
import { ActionBar } from "./ActionBar";
import { ActionBubble } from "./ActionBubble";
import { ManualTable } from "./ManualTable";
import { SeatPanel } from "./SeatPanel";
import { tableFrame, tableHand } from "./tableFrame";
import { CardDialog, type CardTarget } from "./CardDialog";
import {
  cardsBySeat,
  cleanName,
  defaultNameFor,
  defaultState,
  formatFor,
  heroPositions,
  loadStored,
  neighbourSeat,
  setupOf,
  store,
  TABLE_SIZES,
  unitOf,
  withTableSize,
  type EditorState,
} from "./editorState";
import { GamePanel } from "./SetupPanels";
import { HandLog } from "./HandLog";
import { StakesPicker } from "./StakesPicker";
import { SeatName } from "./SeatName";
import { OutputPanel } from "./OutputPanel";
import { ResultPanel } from "./ResultPanel";
import styles from "./manual.module.css";
import { Dismissible } from "@rail/ui/notice/Dismissible";

interface ManualHandEditorProps {
  onSaved?: () => void;
}

export function ManualHandEditor({ onSaved }: ManualHandEditorProps) {
  const t = useDict().manual;
  const [state, setState] = useState<EditorState>(() => defaultState(t.players.defaultName));
  const [restored, setRestored] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [cardTarget, setCardTarget] = useState<CardTarget | null>(null);
  /** Seat picked on the felt; null follows the player to act. */
  const [selected, setSelected] = useState<number | null>(null);
  const [settings, setSettings] = useState<"game" | null>(null);
  /** The seat whose name is being typed on the felt, and what is typed so far. */
  const [renaming, setRenamingState] = useState<{ seat: number; draft: string } | null>(null);
  const renamingRef = useRef(renaming);
  const setRenaming = (next: { seat: number; draft: string } | null) => {
    renamingRef.current = next;
    setRenamingState(next);
  };
  /** How many entered actions the table is showing; null is the end of the hand. */
  const [cursor, setCursor] = useState<number | null>(null);

  // Restore after mount, not in the initial state: the server render has no
  // storage, and the first client render has to match it.
  useEffect(() => {
    const stored = loadStored();
    if (stored) {
      setState(stored);
      setRestored(stored.actions.length > 0);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (loaded) store(state);
  }, [state, loaded]);

  /** The library row of the hand as last saved, keyed by its hand number. */
  const [stored, setStored] = useState<{ handId: string; id: string | null } | null>(null);
  const storedHandIdRef = useRef<string | null>(null);

  const update = (patch: Partial<EditorState> | ((current: EditorState) => EditorState)) =>
    setState((current) => {
      const next = typeof patch === "function" ? patch(current) : { ...current, ...patch };
      // Editing a hand that is already saved makes a different hand: give it a
      // new number, or saving it would be refused as a duplicate of the old one.
      if (next !== current && storedHandIdRef.current === current.handId) {
        return { ...next, handId: newManualHandId() };
      }
      return next;
    });

  const setup = useMemo(() => setupOf(state), [state]);
  const problems = useMemo(() => setupProblems(setup), [setup]);
  const unit = unitOf(state);
  const cards = useMemo(() => cardsBySeat(state), [state]);
  const engine = useMemo(() => replayManual(setup, state.actions, state.board), [setup, state.actions, state.board]);
  const settlement = useMemo(
    () => settleManual(engine, state.board, cards, state.format === "cash" ? state.rake : 0, state.picks),
    [engine, state.board, cards, state.rake, state.picks, state.format],
  );

  const meta: ManualMeta = {
    format: state.format,
    currency: state.currency,
    tableName: state.tableName,
    playedAt: state.playedAt,
    tournament: state.format === "tournament" ? state.tournament : null,
    handId: state.handId,
  };
  // Your own cards come first: a hand saved without them is how a hero ended up
  // on the wrong seat (cards typed on another player while the hero sat elsewhere).
  const heroMissing = (state.seats.find((seat) => seat.seat === state.heroSeat)?.cards.length ?? 0) === 0;
  const built = useMemo(() => {
    if (problems.length > 0 || !settlement.resolved || heroMissing) return null;
    const draft = buildManualDraft(engine, settlement, state.board, cards, meta);
    return buildManualHand(draft, meta);
    // `meta` is rebuilt every render from fields of `state` that are listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problems, settlement, heroMissing, engine, state.board, cards, state.format, state.currency, state.tableName, state.playedAt, state.tournament, state.handId]);


  /** The same hand again from the deal: the game, the players and your cards stay. */
  const restart = () => {
    if (state.actions.length > 0 && !window.confirm(t.restartConfirm)) return;
    setRestored(false);
    setCursor(null);
    setSelected(null);
    update((current) => ({
      ...current,
      actions: [],
      board: [],
      picks: {},
      rake: 0,
      seats: current.seats.map((seat) => (seat.seat === current.heroSeat ? seat : { ...seat, cards: [] })),
      handId: newManualHandId(),
    }));
  };
  const setTableSize = (size: number) => {
    if (size === state.maxSeats) return;
    setCursor(null);
    setSelected(null);
    update((current) => {
      // A smaller table that would cut off your seat moves you (name, stack, cards) onto its last seat.
      const heroEntry = current.seats.find((seat) => seat.seat === current.heroSeat);
      const kept =
        current.heroSeat > size && heroEntry
          ? {
              ...current,
              heroSeat: size,
              seats: current.seats.map((seat) => (seat.seat === size ? { ...heroEntry, seat: size, taken: true } : seat)),
            }
          : current;
      const resized = { ...withTableSize(kept, size, t.players.defaultName), actions: [], board: [], picks: {} };
      // You stay in your position (CO stays CO) where the new table has it; else you take the button.
      const was = heroPositions(current).find((option) => option.buttonSeat === current.buttonSeat)?.position;
      const options = heroPositions(resized);
      const keep = options.find((option) => option.position === was) ?? options.find((option) => option.position === "BTN");
      return keep ? { ...resized, buttonSeat: keep.buttonSeat } : resized;
    });
  };

  const nameOf = (seat: number) => state.seats.find((entry) => entry.seat === seat)?.name ?? "";
  const defaultNameOf = (seat: number) => defaultNameFor(state, seat, t.players.defaultName);
  const startRename = (seat: number) => setRenaming({ seat, draft: nameOf(seat) });
  /** Saves the typed name; an empty one goes back to the seat's default. */
  const commitRename = (seat: number, move: 0 | 1 | -1) => {
    const current = renamingRef.current;
    // A blur arriving after Tab already moved on belongs to a seat that is done.
    if (!current || current.seat !== seat) return;
    const name = cleanName(current.draft) || defaultNameOf(seat);
    if (name !== nameOf(seat)) {
      update((now) => ({
        ...now,
        seats: now.seats.map((entry) => (entry.seat === seat ? { ...entry, name } : entry)),
      }));
    }
    if (move === 0) {
      setRenaming(null);
    } else {
      const next = neighbourSeat(state, seat, move);
      setRenaming({ seat: next, draft: next === seat ? name : nameOf(next) });
    }
  };
  const heroOptions = heroPositions(state);

  const fmtProps = { mode: state.amountMode, unit, bigBlind: state.bigBlind };
  const fmt = (amount: number) => formatFor(amount, state.amountMode, unit, state.bigBlind);
  const status = engine.status;
  const actorSeat = status.kind === "betting" ? status.options.seat : null;
  // The panel follows whoever is to act unless a seat was picked on the felt.
  const focused = selected !== null && engine.players.some((p) => p.seat === selected) ? selected : actorSeat;

  // Picking a seat further round the table skips ahead to it: the seats in
  // between pass (fold preflop, check when there is nothing to call). The
  // table previews that, and the bubble offers the picked seat's options.
  const jump = useMemo(() => {
    if (actorSeat === null || problems.length > 0) return null;
    return passUntil(setup, state.actions, state.board)(focused ?? actorSeat);
  }, [setup, state.actions, state.board, focused, actorSeat, problems.length]);
  // Stepping back through the hand shows the table as it was after `cursor`
  // actions. Nothing is changed by looking; entering an action or undoing
  // returns to the end.
  const viewing = cursor !== null && cursor < engine.validCount;
  const past = useMemo(
    () => (viewing ? replayManual(setup, state.actions.slice(0, cursor!), state.board) : null),
    [viewing, setup, state.actions, cursor, state.board],
  );
  const step = (to: number | null) => setCursor(to === null || to >= engine.validCount ? null : Math.max(0, to));
  const position = viewing ? cursor! : engine.validCount;

  const shown = past ?? jump?.state ?? engine;
  const bubbleStatus = viewing ? undefined : jump?.state.status;
  const skipped = jump ? jump.actions.slice(engine.validCount) : [];

  /** Adds a decision (and any passes skipped over), dropping what no longer fits. */
  const act = (action: ManualAction) => {
    const actions = [...(jump?.actions ?? state.actions.slice(0, engine.validCount)), action];
    update({ actions });
    setSelected(null);
    setCursor(null);
    // The street closed and needs cards: open the picker straight away.
    if (replayManual(setup, actions, state.board).status.kind === "needs-board") {
      setCardTarget({ kind: "board" });
    }
  };
  /** Takes back the last thing entered: a street's cards before anyone acted on it, else the last action. */
  const undo = () => {
    setCursor(null);
    setSelected(null);
    const street = engine.street;
    const actedHere = engine.log.some((entry) => entry.index !== null && entry.street === street);
    if (street !== "preflop" && !actedHere && engine.status.kind === "betting" && state.board.length >= BOARD_SIZE[street]) {
      const keep = street === "flop" ? 0 : BOARD_SIZE[street] - 1;
      update((current) => ({ ...current, board: current.board.slice(0, keep), picks: {} }));
      return;
    }
    update((current) => ({ ...current, actions: current.actions.slice(0, Math.max(0, engine.validCount - 1)), picks: {} }));
  };
  const canUndo = engine.validCount > 0 || state.board.length > 0;

  // Play steps through the entered hand from where the table is, like the replayer.
  const [playing, setPlaying] = useState(false);
  const togglePlay = () => {
    if (playing) return setPlaying(false);
    if (cursor === null || cursor >= engine.validCount) setCursor(0);
    setPlaying(true);
  };
  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setCursor((now) => {
        const next = (now ?? engine.validCount) + 1;
        if (next >= engine.validCount) {
          setPlaying(false);
          return null;
        }
        return next;
      });
    }, 900);
    return () => window.clearInterval(timer);
  }, [playing, engine.validCount]);

  // The arrow keys step through the hand, unless a field or a dialog has them.
  const stepRef = useRef(step);
  stepRef.current = step;
  const positionRef = useRef(position);
  positionRef.current = position;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, select, dialog")) return;
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === "ArrowLeft") stepRef.current(positionRef.current - 1);
      else if (event.key === "ArrowRight") stepRef.current(positionRef.current + 1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const format = useMemo(
    () => createAmountFormatter(state.amountMode === "bb" ? "bb" : "chips", unit, state.bigBlind),
    [state.amountMode, unit, state.bigBlind],
  );
  const frame = useMemo(
    () =>
      tableFrame(
        state,
        shown,
        !viewing && status.kind === "complete" ? settlement : null,
        unit,
        (entry, amount) => t.table.pills[entry.kind](amount),
        (amount) => format(amount / unit.minorUnits, amount / state.bigBlind),
      ),
    [state, shown, viewing, status.kind, settlement, unit, t, format],
  );
  const actor = shown.players.find((p) => p.seat === (bubbleStatus?.kind === "betting" ? bubbleStatus.options.seat : actorSeat));
  const tableRef = useRef<HTMLDivElement>(null);
  const positionOf = (seat: number) => {
    const player = engine.players.find((p) => p.seat === seat);
    return player?.position ?? player?.name ?? "";
  };

  const heroSeatState = state.seats.find((seat) => seat.seat === state.heroSeat);
  const heroPosition = engine.players.find((p) => p.hero)?.position ?? "";
  const chipsGame = state.format === "tournament" || state.currency === "CHIPS";
  // The transport steps through the decisions entered so far, with a notch where each street starts.
  const transportFrame = { ...frame, index: position };
  const transportFrames = Array.from({ length: engine.validCount + 1 }, () => transportFrame);
  const anchors = (["flop", "turn", "river"] as const).flatMap((street) => {
    const first = engine.log.find((entry) => entry.street === street && entry.index !== null);
    return first ? [{ street, index: first.index! }] : [];
  });

  return (
    <div className="stack">
      {restored ? <Dismissible className="notice notice--info">{t.restored}</Dismissible> : null}

      <div className={styles.settingsBar}>
        <button type="button" className={`btn btn--sm ${styles.gameBtn}`} onClick={() => setSettings("game")}>
          <strong>{gameLabelFor(state, t)}</strong>
          <span>{t.bar.effective(formatFor(effectiveStack(state), state.amountMode, unit, state.bigBlind))}</span>
          <span aria-hidden="true">⚙</span>
        </button>
        <StakesPicker
          smallBlind={state.smallBlind}
          bigBlind={state.bigBlind}
          unit={unit}
          chips={chipsGame}
          onPick={(smallBlind, bigBlind) =>
            // New stakes keep everyone as deep in big blinds as they were.
            update((current) => ({
              ...current,
              smallBlind,
              bigBlind,
              ante: current.bigBlind > 0 ? Math.round((current.ante * bigBlind) / current.bigBlind) : current.ante,
              straddle: current.bigBlind > 0 ? Math.round((current.straddle * bigBlind) / current.bigBlind) : current.straddle,
              seats: current.seats.map((seat) => ({
                ...seat,
                stack: current.bigBlind > 0 ? Math.round((seat.stack * bigBlind) / current.bigBlind) : seat.stack,
              })),
            }))
          }
        />
        <div className={styles.barField}>
          <span className={styles.barLabel} id="manual-players">
            {t.bar.players}
          </span>
          <div className={styles.seg} role="radiogroup" aria-labelledby="manual-players">
            {TABLE_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                role="radio"
                aria-checked={state.maxSeats === size}
                className={state.maxSeats === size ? styles.segOn : undefined}
                onClick={() => setTableSize(size)}
              >
                {t.bar.tableSize(size)}
              </button>
            ))}
          </div>
        </div>
        <span className={styles.barGap} />
        <div className={styles.seg} role="group" aria-label={t.amounts.label}>
          {(["bb", "money"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={state.amountMode === mode}
              className={state.amountMode === mode ? styles.segOn : undefined}
              onClick={() => update({ amountMode: mode })}
            >
              {mode === "bb" ? "bb" : state.format === "cash" && state.currency !== "CHIPS" ? unit.code : t.amounts.money}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn--sm" disabled={!canUndo} onClick={undo}>
          ↶ {t.actions.undo}
        </button>
        <button type="button" className="btn btn--sm" disabled={!canUndo} onClick={restart}>
          ⟲ {t.restart}
        </button>
      </div>

      <div className={styles.workspace}>
        <div className={styles.tableCol}>
          <div ref={tableRef}>
            <ManualTable
              hand={tableHand(state, unit)}
              frame={frame}
              format={format}
              selectedSeat={selected}
              onSeatClick={(seat) => {
                setCursor(null);
                setSelected(seat === actorSeat ? null : seat);
              }}
              onSeatCardsClick={(seat) => setCardTarget({ kind: "seat", seat })}
              onBoardClick={() => setCardTarget({ kind: "board" })}
              renderSeatName={(seat, label) => {
                const editing = renaming !== null && renaming.seat === seat.seatNo;
                return (
                  <SeatName
                    label={editing ? renaming.draft : label}
                    isDefault={label === defaultNameOf(seat.seatNo)}
                    editing={editing}
                    draft={editing ? renaming.draft : ""}
                    placeholder={defaultNameOf(seat.seatNo)}
                    renameLabel={t.hero.rename(label)}
                    onStart={() => startRename(seat.seatNo)}
                    onDraft={(draft) => setRenaming({ seat: seat.seatNo, draft })}
                    onCommit={(move) => commitRename(seat.seatNo, move)}
                    onCancel={() => setRenaming(null)}
                  />
                );
              }}
            >
              {engine.validCount > 0 ? (
                <ReplayControls
                  frames={transportFrames}
                  frame={transportFrame}
                  anchors={anchors}
                  caption=""
                  layout="desk"
                  playing={playing}
                  onSeek={(index) => step(index)}
                  onStep={(delta) => step(position + delta)}
                  onTogglePlay={togglePlay}
                />
              ) : null}
            </ManualTable>
          </div>
          {/* After mount only: the bubble is a portal, which the server cannot render. */}
          {loaded && bubbleStatus?.kind === "betting" && actor && !cardTarget && !settings ? (
            <ActionBubble tableRef={tableRef} seat={actor.seat} layoutKey={`${state.actions.length}-${focused}-${state.amountMode}`}>
              <ActionBar
                key={`${engine.validCount}-${actor.seat}-${state.amountMode}`}
                options={bubbleStatus.options}
                player={actor}
                street={shown.street}
                onAct={act}
                note={
                  skipped.length > 0
                    ? t.table.skipped(
                        skipped.map((pass) => `${positionOf(pass.seat)} ${t.table.pills[pass.kind as "fold" | "check"]()}`).join(", "),
                      )
                    : null
                }
                {...fmtProps}
              />
            </ActionBubble>
          ) : null}
        </div>

        <aside className={styles.side}>
          {heroOptions.length > 0 ? (
            <section className={styles.heroBox}>
              <div className={styles.heroRow}>
                <span className={styles.heroLabel} id="manual-hero-position">
                  {t.hero.label}
                </span>
                <div className={styles.heroSeg} role="radiogroup" aria-labelledby="manual-hero-position">
                  {heroOptions.map((option) => {
                    const on = option.buttonSeat === state.buttonSeat;
                    return (
                      <button
                        key={option.buttonSeat}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        className={on ? styles.heroOn : undefined}
                        onClick={() => update({ buttonSeat: option.buttonSeat })}
                      >
                        {option.position}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className={styles.heroRow}>
                <span className={styles.heroLabel}>{t.side.yourCards}</span>
                <button type="button" className={styles.cardsBtn} onClick={() => setCardTarget({ kind: "seat", seat: state.heroSeat })}>
                  {heroSeatState && heroSeatState.cards.length > 0 ? (
                    <CardRow cards={heroSeatState.cards} size="sm" />
                  ) : (
                    <span className={styles.needCards}>{t.side.pickYourCards}</span>
                  )}
                </button>
              </div>
            </section>
          ) : null}

          <section className={`${styles.infoBox} ${status.kind === "complete" && !viewing ? styles.infoDone : ""}`} aria-live="polite">
            {viewing ? (
              <span>{t.nav.reviewing}</span>
            ) : problems.length > 0 ? (
              <>
                <span className="notice notice--warn">{t.setupProblems[problems[0]]}</span>
                <button type="button" className="btn btn--sm" onClick={() => setSettings("game")}>
                  {t.bar.game}
                </button>
              </>
            ) : bubbleStatus?.kind === "betting" && actor ? (
              <>
                <strong className={styles.next}>{t.table.next(actor.position ?? "", actor.name)}</strong>
                <span className={styles.dim}>
                  {t.actions.pot(fmt(bubbleStatus.options.pot))}
                  {bubbleStatus.options.toCall > 0 ? ` · ${t.actions.toCall(fmt(bubbleStatus.options.toCall))}` : ""}
                </span>
                <span className={styles.dim}>{t.table.hint}</span>
              </>
            ) : status.kind === "needs-board" ? (
              <>
                <strong className={styles.next}>{status.runout ? t.actions.runout : t.actions.dealStreet[status.street]}</strong>
                <button type="button" className="btn btn--primary btn--sm" onClick={() => setCardTarget({ kind: "board" })}>
                  {t.actions.dealStreet[status.street]}
                </button>
              </>
            ) : status.kind === "complete" ? (
              <strong className={styles.next}>
                {status.ending === "fold"
                  ? t.actions.wonUncontested(engine.players.find((p) => !p.folded)?.name ?? "")
                  : t.actions.showdown}
              </strong>
            ) : null}
          </section>

          {problems.length === 0 && status.kind === "complete" ? (
            <ResultPanel
              state={state}
              update={update}
              engine={engine}
              settlement={settlement}
              onPickCards={setCardTarget}
              {...fmtProps}
            />
          ) : problems.length === 0 && focused !== null ? (
            <SeatPanel seat={focused} state={state} update={update} engine={engine} onPickCards={setCardTarget} {...fmtProps} />
          ) : null}

          <HandLog
            engine={engine}
            board={state.board}
            heroSeat={state.heroSeat}
            cursor={viewing ? cursor : null}
            onPick={(index) => step(index)}
            fmt={fmt}
          />

          <OutputPanel
            built={built}
            notReady={heroMissing ? t.output.heroCards(heroPosition) : undefined}
            stored={stored?.handId === state.handId ? stored : null}
            onStored={(id) => {
              storedHandIdRef.current = state.handId;
              setStored({ handId: state.handId, id });
            }}
            onSaved={onSaved}
          />
        </aside>
      </div>

      <Overlay open={settings === "game"} onClose={() => setSettings(null)} title={t.game.heading} className={styles.settingsDialog}>
        <GamePanel state={state} update={update} />
      </Overlay>

      <CardDialog target={cardTarget} state={state} update={update} engine={engine} onClose={() => setCardTarget(null)} />
    </div>
  );
}

function gameLabelFor(state: EditorState, t: Dict["manual"]): string {
  const limit = state.limit === "pl" ? "PL" : "NL";
  return `${limit} ${t.game[state.variant]}`;
}

/** Hero against the deepest opponent, from the starting stacks. */
function effectiveStack(state: EditorState): number {
  const taken = state.seats.filter((seat) => seat.taken);
  const hero = taken.find((seat) => seat.seat === state.heroSeat);
  const deepest = Math.max(0, ...taken.filter((seat) => seat.seat !== state.heroSeat).map((seat) => seat.stack));
  return hero ? Math.min(hero.stack, deepest) : 0;
}
