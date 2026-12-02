/**
 * The Multiway tab's setup (MW-B): a three-way spot filled in from the
 * Library's line, ready to solve once it has a flop.
 *
 * ```
 * Spot      [UTG Raise 2.5] [BTN Call] [BB Call] [HJ, CO, SB fold] ··· [Pot 8 bb] [Stack 97.5 bb] [Rake 5% · cap 3 bb]  Name […]
 * Ranges    (1 BB ▦ 12.6%) (2 UTG ▦ 17.6%) (3 BTN ▦ 4.1%)     the picked seat's range editor · From chart · Saved ranges
 * Flop      4×13 deck, Random, Clear
 * Sizes     [Fast | Standard | Custom sizes]  one size a street…   Bets / Raises per street (Custom: editable chips)
 * Accuracy  [Quick · 2.5% | Fine · 1%]
 * ─ memory bar (the tick at two fifths) · about 5–8 min here · an estimate ······· [Solve on this computer] ─
 * ```
 *
 * One effective stack, no side pots (§6); the players, the pot and the stack
 * come from the line. The memory line counts the tree in Rust (debounced) and
 * refuses a tree over two fifths of memory before anything starts.
 */
import { useEffect, useMemo, useState } from "react";

import { useT } from "../../i18n";
import type { MultiwayMemoryEstimate, MultiwaySpot } from "../../lib/ipc";
import { BoardPicker, PresetMenu } from "../custom/CustomSetup";
import customStyles from "../custom/custom.module.css";
import { RangeEditor } from "../custom/RangeEditor";
import { cardIndex, Chip, Segmented, ToolButton } from "../door";
import editorStyles from "../nodelock/Editor.module.css";
import { useNodelockSession } from "../nodelock/session";
import { multiwayData } from "./native";
import { SeatChip } from "./seats";
import { setMultiwaySetup, startMultiway, useMultiway } from "./session";
import {
  autoName,
  MULTIWAY_MAX_SIZES,
  MULTIWAY_PRESETS,
  MULTIWAY_STREETS,
  multiwayRequestOf,
  preflopOrder,
  presetSizes,
  setupProblems,
  spotOf,
  TARGETS,
  timeEstimate,
  type MultiwayPreset,
  type MultiwaySetup as Setup,
  type MultiwayStreet,
  type SetupProblem,
  type StreetSizes,
} from "./spot";
import styles from "./multiway.module.css";

/** The memory line's state: nothing to count yet, counting, counted, or the count failed. */
export type EstimateState = { status: "none" } | { status: "counting" } | { status: "ready"; value: MultiwayMemoryEstimate } | { status: "error"; message: string };

const ESTIMATE_DEBOUNCE_MS = 350;

/** The setup with its state: the form from the store, the memory line, the start. */
export function MultiwaySetup({ setup }: { setup: Setup }) {
  const m = useT().nodelock.multiway;
  const session = useNodelockSession();
  const mw = useMultiway();
  const [seat, setSeat] = useState(0);
  const [counted, setCounted] = useState<{ spot: MultiwaySpot; state: EstimateState } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showProblems, setShowProblems] = useState(false);

  // The tree changes with the flop, the ranges, the pot, the stack and the sizes: counted again, a moment after.
  const spot = useMemo(
    () => spotOf(setup),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setup.board, setup.ranges, setup.pot, setup.stack, setup.preset, setup.custom, setup.rake, setup.seats],
  );
  useEffect(() => {
    if (!spot) return;
    let live = true;
    const timer = setTimeout(() => {
      multiwayData.estimate(spot, "auto").then(
        (value) => live && setCounted({ spot, state: { status: "ready", value } }),
        (failure: unknown) => live && setCounted({ spot, state: { status: "error", message: failure instanceof Error ? failure.message : String(failure) } }),
      );
    }, ESTIMATE_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [spot]);
  const estimate: EstimateState = !spot ? { status: "none" } : counted?.spot === spot ? counted.state : { status: "counting" };

  const blocked = mw.running ? m.otherRunning : session.running ? m.nodelockRunning(session.running.name) : null;
  const solve = async () => {
    setMessage(null);
    const req = multiwayRequestOf(setup);
    if (!req) {
      setShowProblems(true);
      return;
    }
    const answer = await startMultiway(req);
    if (!answer.ok) setMessage(answer.message === "running" ? m.otherRunning : m.startError(answer.message));
  };

  return (
    <SetupForm
      setup={setup}
      seat={Math.min(seat, setup.seats.length - 1)}
      onSeat={setSeat}
      estimate={estimate}
      blocked={blocked}
      message={message}
      showProblems={showProblems}
      submitting={mw.starting}
      onChange={setMultiwaySetup}
      onSolve={() => void solve()}
    />
  );
}

export interface SetupFormProps {
  setup: Setup;
  /** Whose range the editor shows. */
  seat: number;
  onSeat: (seat: number) => void;
  estimate: EstimateState;
  /** Another solve runs: why Solve waits. */
  blocked: string | null;
  /** The last start's refusal or failure. */
  message: string | null;
  showProblems: boolean;
  submitting: boolean;
  onChange: (setup: Setup) => void;
  onSolve: () => void;
}

/** The form itself, from props (rendered as is by the tests). */
export function SetupForm({ setup, seat, onSeat, estimate, blocked, message, showProblems, submitting, onChange, onSolve }: SetupFormProps) {
  const t = useT().nodelock;
  const m = t.multiway;
  const boardCards = useMemo(() => setup.board.map(cardIndex), [setup.board]);
  const problems = setupProblems(setup);
  const sizes = presetSizes(setup.preset, setup.custom);
  const ready = estimate.status === "ready" ? estimate.value : null;
  const refused = ready !== null && !ready.fits;
  const time = ready ? timeEstimate(ready, setup.targetPct) : null;
  const order = preflopOrder(setup.seats);

  const problemText = (p: SetupProblem): string => (p.kind === "range" ? m.problems.range(setup.seats[p.seat] ?? "") : m.problems[p.kind]);
  const setRange = (k: number, weights: number[]) => onChange({ ...setup, ranges: setup.ranges.map((range, j) => (j === k ? weights : range)) });
  const setCustom = (street: MultiwayStreet, next: StreetSizes) => onChange({ ...setup, preset: "custom", custom: { ...setup.custom, [street]: next } });
  const chartRange = setup.chartRanges?.[seat] ?? null;
  const edited = (k: number) => {
    const chart = setup.chartRanges?.[k];
    return chart ? chart.some((w, c) => Math.abs(w - (setup.ranges[k]?.[c] ?? 0)) > 1e-6) : false;
  };

  return (
    <section className={customStyles.setup} aria-label={m.formLabel}>
      <div className={customStyles.scroll}>
        {/* ---- the spot: from the line ---- */}
        <div className={customStyles.section}>
          <h3 className={editorStyles.label}>{m.spot}</h3>
          <div className={styles.pills}>
            {order.map((position) => {
              const k = setup.seats.indexOf(position);
              const acts = setup.acts[k] ?? [];
              return (
                <span key={position} className={styles.pill}>
                  <b>{position}</b>
                  {acts.map((act) => m.act(act.type, act.to ?? null)).join(" · ")}
                </span>
              );
            })}
            {setup.folded.length ? <span className={`${styles.pill} ${styles.pillQuiet}`}>{m.folded(setup.folded.join(", "))}</span> : null}
            <span className={styles.gap} />
            <span className={styles.pill}>
              <b>{m.pot}</b>
              {m.bb(setup.pot)}
            </span>
            <span className={styles.pill}>
              <b>{m.stack}</b>
              {m.bb(setup.stack)}
            </span>
            <span className={styles.pill}>{m.rake(setup.rake.percent, setup.rake.cap)}</span>
            <label className={customStyles.field}>
              <input
                className={`${customStyles.input} ${customStyles.nameInput}`}
                value={setup.name}
                placeholder={autoName(setup)}
                aria-label={m.name}
                onChange={(event) => onChange({ ...setup, name: event.target.value })}
              />
            </label>
          </div>
        </div>

        {/* ---- the ranges ---- */}
        <div className={customStyles.section}>
          <h3 className={editorStyles.label}>{m.ranges}</h3>
          <div className={styles.seats} role="group" aria-label={m.ranges}>
            {setup.seats.map((position, k) => (
              <SeatChip
                key={position}
                order={k}
                position={position}
                weights={setup.ranges[k] ?? []}
                board={boardCards}
                note={setup.chartRanges ? (edited(k) ? m.editedRange : m.chartRange) : undefined}
                pressed={k === seat}
                onPick={() => onSeat(k)}
              />
            ))}
          </div>
          {setup.ranges[seat] ? (
            <RangeEditor
              weights={setup.ranges[seat]}
              board={boardCards}
              position={setup.seats[seat] ?? ""}
              onChange={(weights) => setRange(seat, weights)}
              tools={
                <>
                  {chartRange ? (
                    <ToolButton size="sm" title={m.fromChartTitle} disabled={!edited(seat)} onClick={() => setRange(seat, [...chartRange])}>
                      {m.fromChart}
                    </ToolButton>
                  ) : null}
                  <PresetMenu weights={setup.ranges[seat]} position={setup.seats[seat] ?? ""} onRange={(weights) => setRange(seat, weights)} />
                </>
              }
            />
          ) : null}
        </div>

        {/* ---- the flop ---- */}
        <div className={customStyles.section}>
          <h3 className={editorStyles.label}>{m.flop}</h3>
          <BoardPicker board={setup.board} onBoard={(board) => onChange({ ...setup, board })} />
        </div>

        {/* ---- the sizes ---- */}
        <div className={customStyles.section}>
          <div className={customStyles.sectionHead}>
            <h3 className={editorStyles.label}>{m.sizes}</h3>
            <Segmented
              size="sm"
              label={m.sizes}
              value={setup.preset}
              options={MULTIWAY_PRESETS.map((preset) => ({ value: preset, label: m.presets[preset] }))}
              onChange={(preset) => onChange({ ...setup, preset: preset as MultiwayPreset })}
            />
            <span className={editorStyles.hint}>{m.presetNotes[setup.preset]}</span>
          </div>
          <div className={styles.streets}>
            <span />
            {MULTIWAY_STREETS.map((street) => (
              <span key={street} className={styles.streetHead}>
                {t.streets[street]}
              </span>
            ))}
            {(["bet", "raise"] as const).map((kind) => (
              <SizesRow
                key={kind}
                label={kind === "bet" ? m.bets : m.raises}
                kind={kind}
                sizes={sizes}
                editable={setup.preset === "custom"}
                onSizes={(street, next) => setCustom(street, { ...sizes[street], [kind]: next })}
              />
            ))}
          </div>
        </div>

        {/* ---- the accuracy ---- */}
        <div className={customStyles.section}>
          <div className={customStyles.sectionHead}>
            <h3 className={editorStyles.label}>{m.accuracy}</h3>
            <Segmented
              size="sm"
              label={m.accuracy}
              value={String(setup.targetPct)}
              options={TARGETS.map((target) => ({ value: String(target), label: m.targets[String(target)] ?? `${target}%` }))}
              onChange={(value) => onChange({ ...setup, targetPct: Number(value) })}
            />
            <span className={editorStyles.hint}>{m.accuracyHint}</span>
          </div>
        </div>
      </div>

      <footer className={`${editorStyles.foot} ${customStyles.foot}`}>
        <MemoryMeter estimate={estimate} time={time} />
        <div className={editorStyles.footText}>
          {showProblems && problems.length ? (
            <ul className={customStyles.problems} role="alert">
              {problems.map((p, k) => (
                <li key={k}>{problemText(p)}</li>
              ))}
            </ul>
          ) : message ? (
            <p className={`${styles.notice} ${styles.noticeBad}`} role="alert">
              {message}
            </p>
          ) : refused && ready?.refusal ? (
            <p className={`${styles.notice} ${styles.noticeBad}`} role="alert">
              {ready.refusal}
            </p>
          ) : blocked ? (
            <p className={`${styles.notice} ${styles.noticeWarn}`} role="status">
              {blocked}
            </p>
          ) : estimate.status === "error" ? (
            <p className={editorStyles.message}>{estimate.message}</p>
          ) : null}
        </div>
        <ToolButton tone="primary" disabled={submitting || refused || blocked !== null || setup.board.length !== 3} onClick={onSolve}>
          {setup.board.length === 3 ? m.solve : m.pickFlop}
        </ToolButton>
      </footer>
    </section>
  );
}

/** The memory line: the estimate against the computer's memory, the tick at two fifths, and the rough time. */
export function MemoryMeter({ estimate, time }: { estimate: EstimateState; time: { low: number; high: number } | null }) {
  const m = useT().nodelock.multiway;
  if (estimate.status !== "ready") {
    return (
      <div className={styles.meter}>
        <span className={styles.meterText}>{estimate.status === "counting" ? m.counting : m.noEstimate}</span>
      </div>
    );
  }
  const e = estimate.value;
  const total = e.totalMemoryMb;
  const share = total ? Math.min(1, e.memoryMb / total) : null;
  const tick = total && e.budgetMb ? e.budgetMb / total : null;
  return (
    <div className={`${styles.meter} ${e.fits ? "" : styles.meterBad}`}>
      <span className={styles.meterText}>{m.memory(e.memoryMb, total, e.storage)}</span>
      {share !== null ? (
        <span className={styles.meterBar} aria-hidden="true">
          <i className={styles.meterFill} style={{ inlineSize: `${share * 100}%` }} />
          {tick !== null ? <b className={styles.meterTick} style={{ insetInlineStart: `${tick * 100}%` }} title={m.budgetTitle} /> : null}
        </span>
      ) : null}
      <span className={styles.meterText}>{!e.fits ? m.tooBig : time ? m.time(time.low, time.high) : ""}</span>
    </div>
  );
}

/** One row of the sizes grid (bets or raises): a street's chips, editable on Custom (and in a live turn's sizes, §5 M7). */
export function SizesRow<S extends MultiwayStreet>({
  label,
  kind,
  sizes,
  editable,
  onSizes,
  streets = MULTIWAY_STREETS as readonly S[],
}: {
  label: string;
  kind: "bet" | "raise";
  sizes: Record<S, StreetSizes>;
  editable: boolean;
  onSizes: (street: S, next: number[]) => void;
  /** The streets shown, a column each (default all three). */
  streets?: readonly S[];
}) {
  const m = useT().nodelock.multiway;
  const c = useT().nodelock.customSolver;
  return (
    <>
      <span className={styles.streetKind}>{label}</span>
      {streets.map((street) => {
        const list = sizes[street][kind];
        return (
          <span key={street} className={styles.chips}>
            {list.map((size) =>
              editable ? (
                <Chip key={size} label={c.removeSize(`${size}%`)} onRemove={() => onSizes(street, list.filter((x) => x !== size))}>
                  {`${size}%`}
                </Chip>
              ) : (
                <span key={size} className={styles.chip}>{`${size}%`}</span>
              ),
            )}
            {kind === "bet" ? <span className={`${styles.chip} ${styles.chipAllIn}`}>{m.allIn}</span> : null}
            {kind === "raise" && !list.length && !editable ? <span className={`${styles.chip} ${styles.chipNone}`}>{m.noSizes}</span> : null}
            {editable && list.length < MULTIWAY_MAX_SIZES ? <AddSize kind={label} onAdd={(size) => !list.includes(size) && onSizes(street, [...list, size].sort((a, b) => a - b))} /> : null}
          </span>
        );
      })}
    </>
  );
}

function AddSize({ kind, onAdd }: { kind: string; onAdd: (size: number) => void }) {
  const c = useT().nodelock.customSolver;
  const [text, setText] = useState("");
  const add = () => {
    const value = Number(text.replace("%", "").trim());
    if (Number.isFinite(value) && value > 0 && value <= 1000) onAdd(Math.round(value * 10) / 10);
    setText("");
  };
  return (
    <input
      className={`${editorStyles.number} ${styles.sizeInput}`}
      inputMode="decimal"
      value={text}
      placeholder="%"
      aria-label={c.addSize(kind)}
      title={c.addSize(kind)}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => text && add()}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          add();
        }
      }}
    />
  );
}

