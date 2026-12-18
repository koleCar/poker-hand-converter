/**
 * A Trainer spot picked the way the Solver picks one (`SolverLibrary`): the
 * preflop line seat by seat, as the Solver's action strip lays it out (a card
 * per decision: past, the one to make, the ones folds reach), then - once the
 * line reaches a heads-up flop - the flop (picked or random), how the flop
 * went (the out-of-position player first: check, a bet of a size the
 * library solved for the line, call), the turn, how it went, the river.
 *
 * The path stops where the spot is trained: preflop at the line's decision,
 * else on the first street whose action is not picked. The cards a street
 * leaves random are dealt anew every hand; the actions on the trained street
 * are the solve's own, as before (the sheet's "Facing" row narrows them).
 *
 * Who the hero is comes below the strip (`PickedSeats`): either player of the
 * line, either at random, or both in turn.
 */

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flopLinesFor, flopPlayersOf } from "../../lib/analysis/flopLibrary";
import { SUIT_SYMBOL, type Suit } from "../../lib/cards";
import { loadChartSet, type ChartPosition, type ChartSet } from "../../lib/charts";
import { lineAggressor, streetPattern, type StreetLineId } from "../../lib/training";
import { actionTotals, playedOptions } from "../analysis/chartSpots";
import { preflopState, type PreflopState } from "../solver/preflop";
import { Chips } from "./Chips";
import { useTrainerHost } from "./host";
import { cardsIn, pickedLine, streetSizes, type StreetMode, type TrainerSettings } from "./settings";
import css from "./picker.module.css";

type Patch = Partial<TrainerSettings>;

/** What keeps a picked spot from being trained, if anything. */
export type PickProblem = "folded" | "multiway" | "allin" | "uncaptured" | "flop";

/** The picked spot's street and players, read from its line on the chart set. */
export interface PickedPath {
  state: PreflopState;
  /** Out of position first; null preflop. */
  players: [ChartPosition, ChartPosition] | null;
  problem: PickProblem | null;
}

/** Reads a picked line on the set: where it stops and what stops it. */
export function pickedPath(charts: ChartSet, s: TrainerSettings, mode: StreetMode): PickedPath {
  const state = preflopState(charts, s.pre ?? "", flopLinesFor(charts.game.players));
  if (state.node) return { state, players: null, problem: null };
  const end = state.end;
  if (!end || end.kind !== "flop") return { state, players: null, problem: end?.kind ?? "uncaptured" };
  const players = flopPlayersOf(state.line, charts.game.positions);
  // Every street after preflop starts on a flop of the library.
  if (mode !== "preflop" && !pickedLine(mode, { ...s, pre: state.line })) return { state, players, problem: "flop" };
  return { state, players, problem: null };
}

/** The chart set the sheet's table names, loaded once per set. */
export function useCharts(set: string): ChartSet | null {
  const [loaded, setLoaded] = useState<{ id: string; charts: ChartSet } | null>(null);
  useEffect(() => {
    let live = true;
    loadChartSet(set)
      .then((charts) => live && setLoaded({ id: set, charts }))
      .catch(() => live && setLoaded(null));
    return () => {
      live = false;
    };
  }, [set]);
  return loaded?.id === set ? loaded.charts : null;
}

/* ------------------------------------------------------------ preflop - */

function PreflopStrip({ state, onLine }: { state: PreflopState; onLine: (line: string) => void }) {
  const { t } = useTrainerHost();
  const strip = useRef<HTMLDivElement>(null);
  // The decision to make kept in view; once the line is over, its last card.
  useEffect(() => {
    const element = strip.current;
    if (!element) return;
    const current = element.querySelector<HTMLElement>("[data-kind='current']");
    if (!current) {
      element.scrollLeft = element.scrollWidth;
      return;
    }
    const outer = element.getBoundingClientRect();
    const inner = current.getBoundingClientRect();
    if (inner.right > outer.right) element.scrollLeft += inner.right - outer.right + 8;
    else if (inner.left < outer.left) element.scrollLeft -= outer.left - inner.left + 8;
  }, [state.line]);
  return (
    <div className={css.strip} ref={strip} role="group" aria-label={t.pick.preflop}>
      {state.cards.map((card) => {
        const played = playedOptions(card.node);
        const totals = actionTotals(card.node);
        return (
          <div
            key={`${card.kind}:${card.line}`}
            className={css.card}
            data-kind={card.kind}
            title={card.kind === "ahead" ? t.pick.foldTo(card.node.actor) : undefined}
          >
            <span className={css.cardHead}>
              <b>{card.node.actor}</b>
              <span className={css.pot}>{t.pick.pot(card.node.potBb)}</span>
            </span>
            {card.node.options.map((option, a) => {
              const taken = card.chosen === option.code;
              if (!taken && !played[a]) return null;
              return (
                <button
                  key={option.code}
                  type="button"
                  className={css.opt}
                  data-tone={option.action}
                  aria-pressed={card.kind === "past" ? taken : undefined}
                  onClick={() => onLine(card.line + option.code)}
                >
                  <span className={css.dot} aria-hidden="true" />
                  <span>{t.words.chartAction(option.action, option.toBb)}</span>
                  <span className={css.share}>{Math.round(totals[a].share * 100)}%</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

/* -------------------------------------------------------------- cards - */

const RANKS = "AKQJT98765432";
const SUITS: readonly Suit[] = ["s", "h", "d", "c"];

/** A street's cards: picked (one click per card from the deck) or random. */
function CardSlots({
  label,
  count,
  value,
  used,
  onChange,
}: {
  label: string;
  count: number;
  /** The picked cards spelled together, or null: random. */
  value: string | null;
  /** Cards picked on another street. */
  used: readonly string[];
  onChange: (value: string | null) => void;
}) {
  const { t } = useTrainerHost();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>([]);
  const cards = cardsIn(value);
  const shown = open ? draft : cards;
  const pick = (card: string) => {
    const next = draft.includes(card) ? draft.filter((c) => c !== card) : [...draft, card];
    if (next.length === count) {
      onChange(next.join(""));
      setOpen(false);
      return;
    }
    setDraft(next);
  };
  return (
    <div className={css.street}>
      <span className={css.streetHead}>
        <b>{label}</b>
        <span className={css.slots} aria-label={value ? cards.join(" ") : t.pick.random}>
          {Array.from({ length: count }, (_, i) => {
            const card = shown[i];
            return card ? (
              <span key={i} className={css.slot} data-suit={card[1]}>
                {card[0]}
                {SUIT_SYMBOL[card[1] as Suit]}
              </span>
            ) : (
              <span key={i} className={css.slot} data-empty>
                ?
              </span>
            );
          })}
        </span>
        <span className={css.slotActions}>
          <button
            type="button"
            className={css.mini}
            aria-pressed={value === null && !open}
            onClick={() => {
              onChange(null);
              setOpen(false);
            }}
          >
            {t.pick.random}
          </button>
          <button
            type="button"
            className={css.mini}
            aria-pressed={value !== null || open}
            aria-expanded={open}
            onClick={() => {
              setDraft([]);
              setOpen((x) => !x);
            }}
          >
            {t.pick.choose}
          </button>
        </span>
      </span>
      {open ? (
        <div className={css.deck} role="group" aria-label={t.pick.deck(label)}>
          {SUITS.map((suit) => (
            <div key={suit} className={css.deckRow} data-suit={suit}>
              {RANKS.split("").map((rank) => {
                const card = `${rank}${suit}`;
                return (
                  <button
                    key={card}
                    type="button"
                    className={css.deckCard}
                    aria-pressed={draft.includes(card)}
                    disabled={used.includes(card)}
                    onClick={() => pick(card)}
                    aria-label={card}
                  >
                    {rank}
                    <span aria-hidden="true">{SUIT_SYMBOL[suit]}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------ street action - */

/** One street's action as cards, out of position first; a full line picks the next street. `b33` is the smaller bet, `b75` the larger. */
type Step = "x" | "b33" | "b75" | "c";
const isBet = (step: Step) => step === "b33" || step === "b75";

function stepsOf(id: StreetLineId | null): Step[] {
  const pattern = streetPattern(id);
  if (!pattern) return [];
  return pattern.steps.map(([, type, size]) => (type === "check" ? "x" : type === "call" ? "c" : size === 0.75 ? "b75" : "b33"));
}

/** The line the steps make, once the street is over; null while it is not. */
function lineOf(steps: readonly Step[]): StreetLineId | null {
  const key = steps.join(",");
  const lines: Record<string, StreetLineId> = { "x,x": "xx", "x,b33,c": "xb33", "x,b75,c": "xb75", "b33,c": "b33", "b75,c": "b75" };
  return lines[key] ?? null;
}

/** Who acts at each step and what they may do: one bet where the solve has one size. */
function choicesAt(steps: readonly Step[], sizes: readonly [readonly number[], readonly number[]]): Step[] | null {
  const bets = (own: readonly number[]): Step[] => (own.length > 1 ? ["x", "b33", "b75"] : ["x", own[0] < 0.5 ? "b33" : "b75"]);
  if (steps.length === 0) return bets(sizes[0]);
  if (steps.length === 1) return steps[0] === "x" ? bets(sizes[1]) : ["c"];
  if (steps.length === 2 && steps[0] === "x" && steps[1] !== "x") return ["c"];
  return null;
}

function StreetActions({
  street,
  players,
  sizes,
  value,
  onChange,
}: {
  street: string;
  players: [ChartPosition, ChartPosition];
  /** The bets the street's solve offers, as fractions of the pot, out of position first. */
  sizes: readonly [readonly number[], readonly number[]];
  value: StreetLineId | null;
  onChange: (value: StreetLineId | null) => void;
}) {
  const { t } = useTrainerHost();
  const [steps, setSteps] = useState<Step[]>(() => stepsOf(value));
  // The line set (or cleared) from outside - a reset, another preflop line - restarts the cards from it.
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    if (lineOf(steps) !== value) setSteps(stepsOf(value));
  }
  const choose = (at: number, step: Step) => {
    const next = [...steps.slice(0, at), step];
    setSteps(next);
    onChange(lineOf(next));
  };
  const cards: Array<{ at: number; options: Step[] }> = [];
  for (let at = 0; at <= steps.length; at += 1) {
    const options = choicesAt(steps.slice(0, at), sizes);
    if (!options) break;
    cards.push({ at, options });
  }
  const label = (step: Step, own: readonly number[]) =>
    step === "x" ? t.pick.check : step === "c" ? t.pick.call : t.pick.bet(Math.round((step === "b33" ? Math.min(...own) : Math.max(...own)) * 100));
  // A saved line's other bet is this one where the solve has one size.
  const taken = (step: Step, at: number, own: readonly number[]) => steps[at] === step || (own.length === 1 && isBet(step) && isBet(steps[at]));
  return (
    <div className={css.actions}>
      <span className={css.streetHead}>
        <span className={css.muted}>{t.pick.action(street)}</span>
        {steps.length > 0 ? (
          <button
            type="button"
            className={css.mini}
            onClick={() => {
              setSteps([]);
              onChange(null);
            }}
          >
            {t.pick.trainHere(street)}
          </button>
        ) : null}
      </span>
      <div className={css.strip} role="group" aria-label={t.pick.action(street)}>
        {cards.map(({ at, options }) => {
          // Out of position acts first, then they take turns.
          const actor = players[at % 2];
          return (
            <div key={at} className={css.card} data-kind={at < steps.length ? "past" : "current"}>
              <span className={css.cardHead}>
                <b>{actor}</b>
              </span>
              {options.map((step) => (
                <button
                  key={step}
                  type="button"
                  className={css.opt}
                  data-tone={step === "x" ? "check" : step === "c" ? "call" : "raise"}
                  aria-pressed={at < steps.length ? taken(step, at, sizes[at % 2]) : undefined}
                  onClick={() => choose(at, step)}
                >
                  <span className={css.dot} aria-hidden="true" />
                  <span>{label(step, sizes[at % 2])}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------- the strip - */

/** The settings a picked preflop line leaves: preflop at a decision, else the flop, with what came after it cleared. */
export function lineSettings(charts: ChartSet, line: string): Patch {
  const state = preflopState(charts, line, flopLinesFor(charts.game.players));
  return { pre: state.line, mode: state.node ? "preflop" : "flop", flopLine: null, turnLine: null, turnCard: null, riverCard: null };
}

export function SpotPicker({
  settings,
  charts,
  hand,
  onChange,
}: {
  settings: TrainerSettings;
  charts: ChartSet | null;
  /** A whole hand: it starts preflop or on the flop, so no street after the flop is picked. */
  hand: boolean;
  onChange: (patch: Patch) => void;
}) {
  const { t } = useTrainerHost();
  const p = t.pick;
  const mode = settings.mode === "focus" ? "preflop" : settings.mode;
  const path = useMemo(() => (charts ? pickedPath(charts, settings, mode) : null), [charts, settings, mode]);
  if (!charts || !path) return <p className={css.muted}>{p.loading}</p>;
  const { state, players } = path;
  const setLine = (line: string) => onChange(lineSettings(charts, line));
  const flop = cardsIn(settings.flopCards);
  const turn = cardsIn(settings.turnCard);
  const river = cardsIn(settings.riverCard);
  const aggressor = state.node ? lineAggressor(state.line, charts.game.positions) : null;
  const streetName = (street: StreetMode) => t.modes[street] ?? street;
  const flopSizes = players ? streetSizes(settings.set, state.line, "flop") : null;
  const turnSizes = players ? streetSizes(settings.set, state.line, "turn", settings.flopLine) : null;

  return (
    <div className={css.picker}>
      <span className={css.streetHead}>
        <b>{p.preflop}</b>
        {state.line ? (
          <button type="button" className={css.mini} onClick={() => setLine("")}>
            {p.restart}
          </button>
        ) : null}
      </span>
      <PreflopStrip state={state} onLine={setLine} />

      {state.node ? <p className={css.where}>{p.preflopSpot(state.node.actor, aggressor)}</p> : null}
      {path.problem && path.problem !== "flop" ? <p className={css.note}>{p.problems[path.problem]}</p> : null}

      {players ? (
        <>
          <CardSlots
            label={streetName("flop")}
            count={3}
            value={settings.flopCards}
            used={[...turn, ...river]}
            onChange={(flopCards) => onChange({ flopCards })}
          />
          {settings.flopCards && path.problem === null ? <p className={css.muted}>{p.nearest}</p> : null}
          {!hand && flopSizes ? (
            <StreetActions
              street={streetName("flop")}
              players={players}
              sizes={flopSizes}
              value={settings.flopLine}
              onChange={(flopLine) => onChange({ flopLine, mode: flopLine ? "turn" : "flop", turnLine: null, ...(flopLine ? {} : { turnCard: null, riverCard: null }) })}
            />
          ) : null}
          {!hand && turnSizes && settings.flopLine ? (
            <>
              <CardSlots
                label={streetName("turn")}
                count={1}
                value={settings.turnCard}
                used={[...flop, ...river]}
                onChange={(turnCard) => onChange({ turnCard })}
              />
              <StreetActions
                street={streetName("turn")}
                players={players}
                sizes={turnSizes}
                value={settings.turnLine}
                onChange={(turnLine) => onChange({ turnLine, mode: turnLine ? "river" : "turn", ...(turnLine ? {} : { riverCard: null }) })}
              />
            </>
          ) : null}
          {!hand && settings.flopLine && settings.turnLine ? (
            <CardSlots
              label={streetName("river")}
              count={1}
              value={settings.riverCard}
              used={[...flop, ...turn]}
              onChange={(riverCard) => onChange({ riverCard })}
            />
          ) : null}
          {path.problem === "flop" ? (
            <p className={css.note}>{p.problems.flop(streetName(mode))}</p>
          ) : (
            <p className={css.where}>{p.postflopSpot(streetName(mode), players[0], players[1])}</p>
          )}
        </>
      ) : null}
    </div>
  );
}

/** Who the hero is in a picked postflop spot: either player, any, or both in turn; the villain row is its mirror. */
export function PickedSeats({
  settings,
  players,
  onChange,
}: {
  settings: TrainerSettings;
  players: [ChartPosition, ChartPosition];
  onChange: (patch: Patch) => void;
}) {
  const { t } = useTrainerHost();
  const [oop, ip] = players;
  const hero = settings.side === "oop" ? oop : settings.side === "ip" ? ip : "";
  const villain = settings.side === "oop" ? ip : settings.side === "ip" ? oop : "";
  const seatOf = (seat: string) => (seat === oop ? "oop" : seat === ip ? "ip" : "any");
  const options = [
    { value: oop as string, label: `${oop} · ${t.pick.oop}` },
    { value: ip as string, label: `${ip} · ${t.pick.ip}` },
    { value: "", label: t.any },
  ];
  return (
    <>
      <Chips label={t.hero} value={hero} options={options} onChange={(seat) => onChange({ side: seatOf(seat) })} />
      <Chips
        label={t.pick.villain}
        value={villain}
        options={[options[1], options[0], options[2]].map((o) => ({ ...o }))}
        onChange={(seat) => onChange({ side: seat === "" ? "any" : seatOf(seat) === "oop" ? "ip" : "oop" })}
      />
      <Chips
        label={t.pick.alternate}
        value={settings.alternate ? "on" : "off"}
        options={[
          { value: "off", label: t.off },
          { value: "on", label: t.on },
        ]}
        onChange={(value) => onChange({ alternate: value === "on" })}
        info={t.pick.alternateHint}
      />
    </>
  );
}
