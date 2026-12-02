/**
 * The Custom solver's form (`docs/CUSTOM-SOLVER.md`): a heads-up flop the
 * user sets up in full and solves on this computer, beside the tree of their
 * custom solves (`NodelockSide` with `scope="custom"`).
 *
 * ```
 * ┌ Spot   [Name……]  Flop [Q♠][6♥][3♦] (card grid)  OOP [BB] IP [BTN]  Pot [5.5] Stack [97.5] Rake [0]% cap [0] ┐
 * │ Ranges [BB 38% | BTN 45%]   13×13 grid (paint)     │ From library · Saved ranges · Save range          │
 * │                                                    │ Weight, classes, text                             │
 * │ Sizes  Flop  BB  Bet [33%×][75%×][+]  Raise [50%×][+] All-in ■   Raises [1]                            │
 * │              BTN …        Turn …        River …                                    Library sizes       │
 * ├ Accuracy [Standard|Quick] · Speed [..] · what is missing, or the engine line ··············· [Solve]   ┤
 * ```
 *
 * The form outlives the screen (`kept`): switching tabs keeps what was typed.
 * A solve starts a root row in the Custom solver's tree, solved as a
 * nodelock with no locks (`startCustomSolve`).
 */
import { CardRow } from "@rail/ui/cards/PlayingCard";
import { Icon } from "@rail/ui/icon/Icon";
import { Dismissible } from "@rail/ui/notice/Dismissible";
import { useEffect, useMemo, useRef, useState } from "react";

import { useT } from "../../i18n";
import { go } from "../../lib/router";
import {
  cardIndex,
  CHART_SETS,
  chartSetKind,
  Chip,
  CUSTOM_MAX_RAISES,
  CUSTOM_MAX_SIZES,
  CUSTOM_SET,
  customSpotProblems,
  flopLinesFor,
  flopPlayersOf,
  lineSeats,
  lineSpot,
  loadChartSet,
  Popover,
  readCustomSpot,
  Segmented,
  solverStyles,
  Switch,
  TableSelect,
  ToolButton,
  type CustomSpotProblem,
  type FlopLine,
  type TableOption,
} from "../door";
import type { NodelockSummary } from "../nodelock/contract";
import { presetData, onPresetsChanged, type NodeLockRow, type RangePreset } from "../nodelock/data";
import { engineInfo, loadSpeed, saveSpeed, SOLVE_SPEEDS, type EngineInfo, type SolveSpeed } from "../nodelock/engine";
import editorStyles from "../nodelock/Editor.module.css";
import { boardText, CUSTOM_PARAM, parseRow, startCustomSolve, useNodelockSession } from "../nodelock/session";
import styles from "./custom.module.css";
import {
  customLockSet,
  emptyForm,
  formSpot,
  LARGE_TREE,
  librarySizes,
  readSize,
  sizeText,
  spotForm,
  STREETS,
  treeScale,
  type CustomForm,
  type MenuForm,
  type Street,
} from "./form";
import { RangeEditor } from "./RangeEditor";

type Pair<T> = [T, T];

/** What the user typed, kept while the app runs (another tab and back keeps it). */
let kept: CustomForm | null = null;

/** Opens the form on a saved custom solve's spot, as a new spot named `name` (Edit spot as new). */
export function editSpotAsNew(row: NodeLockRow, name: string): boolean {
  const parsed = parseRow(row);
  const spot = parsed?.lockSet.custom ? readCustomSpot(parsed.lockSet.custom) : null;
  if (!parsed || !spot) return false;
  kept = spotForm(spot, name, parsed.lockSet.targetPct);
  formGeneration += 1;
  go("solver", CUSTOM_PARAM);
  return true;
}
/** Bumped when `kept` is replaced from outside: a mounted form reads it again. */
let formGeneration = 0;

const RANKS = "AKQJT98765432";
const SUITS = "shdc";
const SUIT_SIGN: Record<string, string> = { s: "♠", h: "♥", d: "♦", c: "♣" };
/** The library's deck look (`FlopPicker`): a card face per card, its suit's ink. */
const SUIT_CLASS: Record<string, string> = { s: solverStyles.pcS, h: solverStyles.pcH, d: solverStyles.pcD, c: solverStyles.pcC };

const TABLES: readonly TableOption[] = CHART_SETS.map((spec) => ({ id: spec.id, players: spec.players, stackBb: spec.stackBb, format: chartSetKind(spec) }));

export function CustomSetup() {
  const t = useT().nodelock;
  const c = t.customSolver;
  const session = useNodelockSession();
  const [generation, setGeneration] = useState(formGeneration);
  const [form, setFormState] = useState<CustomForm>(() => kept ?? emptyForm());
  if (generation !== formGeneration) {
    setGeneration(formGeneration);
    setFormState(kept ?? emptyForm());
  }
  const setForm = (next: CustomForm | ((was: CustomForm) => CustomForm)) =>
    setFormState((was) => {
      const value = typeof next === "function" ? next(was) : next;
      kept = value;
      return value;
    });
  const [player, setPlayer] = useState<0 | 1>(0);
  const [speed, setSpeed] = useState<SolveSpeed>(loadSpeed);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showProblems, setShowProblems] = useState(false);

  useEffect(() => {
    let live = true;
    void engineInfo("flop").then((value) => {
      if (live) setInfo(value);
    });
    return () => {
      live = false;
    };
  }, []);

  const spot = useMemo(() => formSpot(form), [form]);
  const problems = useMemo(() => customSpotProblems(spot), [spot]);
  const boardCards = useMemo(() => form.board.map(cardIndex), [form.board]);
  const scale = useMemo(() => treeScale(form.streets), [form.streets]);
  const players = spot.players;
  const autoName = c.autoName(players[0], players[1], form.board.length ? boardText(form.board) : "…");
  const streetName = (s: Street) => t.streets[s] ?? s;
  const problemText = (p: CustomSpotProblem): string => {
    switch (p.kind) {
      case "range":
        return c.problems.range(players[p.player]);
      case "sizes":
        return c.problems.sizes(streetName(p.street), players[p.player]);
      case "raises":
        return c.problems.raises(streetName(p.street));
      default:
        return c.problems[p.kind];
    }
  };

  const setRange = (p: 0 | 1, weights: number[]) =>
    setForm((was) => {
      const ranges: Pair<number[]> = [was.ranges[0], was.ranges[1]];
      ranges[p] = weights;
      return { ...was, ranges };
    });
  const setMenu = (street: Street, p: 0 | 1, menu: MenuForm) =>
    setForm((was) => {
      const menus: Pair<MenuForm> = [was.streets[street].menus[0], was.streets[street].menus[1]];
      menus[p] = menu;
      return { ...was, streets: { ...was.streets, [street]: { ...was.streets[street], menus } } };
    });
  const setRaiseCap = (street: Street, raiseCap: number) =>
    setForm((was) => ({ ...was, streets: { ...was.streets, [street]: { ...was.streets[street], raiseCap } } }));

  const solve = async () => {
    setMessage(null);
    if (problems.length) {
      setShowProblems(true);
      return;
    }
    setSubmitting(true);
    const lockSet = customLockSet(spot, form.targetPct);
    const name = form.name.trim() || autoName;
    const summary: NodelockSummary = {
      view: { set: CUSTOM_SET, line: "", flop: form.board.join(""), node: 0 },
      position: players[0],
      players: [players[0], players[1]],
      steps: [],
      shifts: [],
    };
    const result = await startCustomSolve({ lockSet, name, board: form.board, summary, folderId: null }).finally(() => setSubmitting(false));
    if (result === "noEngine") setMessage(t.noEngine);
    else if (result === "failed") setMessage(t.startError);
    else setStarted(true);
  };

  const speedLine = (x: SolveSpeed) => (info ? t.speedLine(info.speeds[x].threads, info.cores, info.speeds[x].memoryMb) : "");
  const footLine = message ?? (started ? c.solving : session.running ? t.queued : info === null ? "" : info.kind === null ? t.noEngine : speedLine(speed));

  return (
    <section className={styles.setup} aria-label={c.formLabel}>
      <div className={styles.scroll}>
        {/* ---- the spot ---- */}
        <div className={styles.section}>
          <h3 className={editorStyles.label}>{c.spot}</h3>
          <div className={styles.spotRow}>
            <label className={styles.field}>
              <span className={styles.fieldName}>{c.name}</span>
              <input
                className={`${styles.input} ${styles.nameInput}`}
                value={form.name}
                placeholder={autoName}
                aria-label={c.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldName}>{c.oop}</span>
              <input
                className={`${styles.input} ${styles.shortInput}`}
                value={form.players[0]}
                aria-label={c.oop}
                maxLength={12}
                onChange={(event) => setForm({ ...form, players: [event.target.value, form.players[1]] })}
              />
            </label>
            <label className={styles.field}>
              <span className={styles.fieldName}>{c.ip}</span>
              <input
                className={`${styles.input} ${styles.shortInput}`}
                value={form.players[1]}
                aria-label={c.ip}
                maxLength={12}
                onChange={(event) => setForm({ ...form, players: [form.players[0], event.target.value] })}
              />
            </label>
            <NumberField label={c.pot} unit={c.bb} value={form.pot} onChange={(pot) => setForm({ ...form, pot })} />
            <NumberField label={c.stack} unit={c.bb} value={form.stack} onChange={(stack) => setForm({ ...form, stack })} />
            <NumberField label={c.rake} unit="%" value={form.rakePct} onChange={(rakePct) => setForm({ ...form, rakePct })} />
            <NumberField label={`${c.rake} ${c.rakeCap}`} unit={c.bb} value={form.rakeCap} onChange={(rakeCap) => setForm({ ...form, rakeCap })} />
          </div>
          <BoardPicker board={form.board} onBoard={(board) => setForm({ ...form, board })} />
        </div>

        {/* ---- the ranges ---- */}
        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={editorStyles.label}>{c.ranges}</h3>
            <Segmented
              size="sm"
              label={c.players}
              value={String(player)}
              options={([0, 1] as const).map((p) => ({ value: String(p), label: players[p] }))}
              onChange={(value) => setPlayer(Number(value) as 0 | 1)}
            />
          </div>
          <RangeEditor
            weights={form.ranges[player]}
            board={boardCards}
            position={players[player]}
            onChange={(weights) => setRange(player, weights)}
            tools={
              <>
                <LibraryPicker
                  player={player}
                  onLine={(line) =>
                    setForm((was) => ({
                      ...was,
                      players: line.players,
                      pot: String(Math.round(line.pot * 100) / 100),
                      stack: String(Math.round(line.stack * 100) / 100),
                      ranges: line.ranges,
                    }))
                  }
                  onRange={(weights) => setRange(player, weights)}
                />
                <PresetMenu weights={form.ranges[player]} position={players[player]} onRange={(weights) => setRange(player, weights)} />
              </>
            }
          />
        </div>

        {/* ---- the sizes ---- */}
        <div className={styles.section}>
          <div className={styles.sectionHead}>
            <h3 className={editorStyles.label}>{c.sizes}</h3>
            <span className={editorStyles.hint}>{c.sizesHint}</span>
            <span className={solverStyles.spacer} />
            <ToolButton size="sm" onClick={() => setForm({ ...form, streets: librarySizes() })}>
              {c.librarySizes}
            </ToolButton>
          </div>
          <div className={styles.sizesGrid}>
            {STREETS.map((street) => (
              <div key={street} className={styles.street}>
                <div className={styles.streetHead}>
                  <strong>{streetName(street)}</strong>
                  <label className={styles.capField} title={c.raiseCapTitle}>
                    <span>{c.raiseCap}</span>
                    <input
                      className={`${editorStyles.number} ${styles.capInput}`}
                      type="number"
                      min={0}
                      max={CUSTOM_MAX_RAISES}
                      step={1}
                      value={form.streets[street].raiseCap}
                      aria-label={`${streetName(street)}: ${c.raiseCapTitle}`}
                      onChange={(event) => setRaiseCap(street, Math.min(CUSTOM_MAX_RAISES, Math.max(0, Math.round(Number(event.target.value) || 0))))}
                    />
                  </label>
                </div>
                {([0, 1] as const).map((p) => (
                  <MenuRow key={p} position={players[p]} menu={form.streets[street].menus[p]} onMenu={(menu) => setMenu(street, p, menu)} />
                ))}
              </div>
            ))}
          </div>
          {scale > LARGE_TREE ? <p className={styles.warn}>{c.large}</p> : null}
        </div>
      </div>

      <footer className={`${editorStyles.foot} ${styles.foot}`}>
        <div className={editorStyles.footGroup}>
          <span className={editorStyles.label}>{t.accuracyLabel}</span>
          <Segmented
            size="sm"
            label={t.accuracyLabel}
            value={String(form.targetPct)}
            options={[
              { value: "1", label: t.accuracy.standard },
              { value: "2.5", label: t.accuracy.quick },
            ]}
            onChange={(x) => setForm({ ...form, targetPct: Number(x) })}
          />
        </div>
        <div className={editorStyles.footGroup}>
          <span className={editorStyles.label}>{t.speedLabel}</span>
          <Segmented
            size="sm"
            label={t.speedLabel}
            value={speed}
            options={SOLVE_SPEEDS.map((x) => ({ value: x, label: t.speeds[x], title: speedLine(x) || undefined }))}
            onChange={(x) => {
              setSpeed(x);
              saveSpeed(x);
            }}
          />
        </div>
        <div className={editorStyles.footText}>
          {showProblems && problems.length ? (
            <ul className={styles.problems} role="alert">
              {problems.map((p, k) => (
                <li key={k}>{problemText(p)}</li>
              ))}
            </ul>
          ) : (
            <p className={message ? editorStyles.message : editorStyles.engineLine} role={message ? "alert" : undefined}>
              {footLine}
            </p>
          )}
        </div>
        <ToolButton tone="primary" title={c.solveTitle} disabled={submitting || info?.kind === null} onClick={() => void solve()}>
          {c.solve}
        </ToolButton>
      </footer>
    </section>
  );
}

function NumberField({ label, unit, value, onChange }: { label: string; unit: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className={styles.field}>
      <span className={styles.fieldName}>{label}</span>
      <span className={styles.withUnit}>
        <input className={`${editorStyles.number} ${styles.numberInput}`} inputMode="decimal" value={value} aria-label={label} onChange={(event) => onChange(event.target.value)} />
        <span className={editorStyles.sizesUnit}>{unit}</span>
      </span>
    </label>
  );
}

/** The flop: three cards picked on a 4×13 deck, in the order clicked; a click on a picked one takes it back. */
export function BoardPicker({ board, onBoard }: { board: string[]; onBoard: (board: string[]) => void }) {
  const c = useT().nodelock.customSolver;
  // High card first, as a flop is read.
  const byRank = (cards: string[]) => [...cards].sort((a, b) => RANKS.indexOf(a[0]) - RANKS.indexOf(b[0]) || SUITS.indexOf(a[1]) - SUITS.indexOf(b[1]));
  const toggle = (card: string) => {
    if (board.includes(card)) onBoard(board.filter((x) => x !== card));
    else if (board.length < 3) onBoard(byRank([...board, card]));
  };
  const random = () => {
    const deck = [...RANKS].flatMap((r) => [...SUITS].map((s) => `${r}${s}`));
    const out: string[] = [];
    while (out.length < 3) {
      const card = deck[Math.floor(Math.random() * deck.length)];
      if (!out.includes(card)) out.push(card);
    }
    onBoard(byRank(out));
  };
  return (
    <div className={styles.board}>
      <div className={styles.boardHead}>
        <span className={styles.fieldName}>{c.board}</span>
        {board.length ? <CardRow cards={board} size="sm" /> : <span className={editorStyles.hint}>{c.boardHint}</span>}
        <span className={solverStyles.spacer} />
        <ToolButton size="sm" onClick={random}>
          {c.randomBoard}
        </ToolButton>
        <ToolButton size="sm" disabled={!board.length} onClick={() => onBoard([])}>
          {c.clearBoard}
        </ToolButton>
      </div>
      <div className={styles.deck} role="group" aria-label={c.board}>
        {[...SUITS].map((suit) => (
          <div key={suit} className={styles.deckRow}>
            {[...RANKS].map((rank) => {
              const card = `${rank}${suit}`;
              const picked = board.includes(card);
              return (
                <button
                  key={card}
                  type="button"
                  className={[solverStyles.pc, SUIT_CLASS[suit], picked ? solverStyles.pcPicked : ""].filter(Boolean).join(" ")}
                  aria-pressed={picked}
                  disabled={!picked && board.length >= 3}
                  onClick={() => toggle(card)}
                >
                  {rank}
                  {SUIT_SIGN[suit]}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** One player's sizes on a street: bets and raises as removable chips with an add box, and the all-in. */
function MenuRow({ position, menu, onMenu }: { position: string; menu: MenuForm; onMenu: (menu: MenuForm) => void }) {
  const c = useT().nodelock.customSolver;
  return (
    <div className={styles.menuRow}>
      <span className={styles.menuWho}>{position}</span>
      <SizeList kind={c.betLabel} sizes={menu.bet} onSizes={(bet) => onMenu({ ...menu, bet })} />
      <SizeList kind={c.raiseLabel} sizes={menu.raise} onSizes={(raise) => onMenu({ ...menu, raise })} />
      <Switch on={menu.allIn} onChange={(allIn) => onMenu({ ...menu, allIn })}>
        {c.allIn}
      </Switch>
    </div>
  );
}

function SizeList({ kind, sizes, onSizes }: { kind: string; sizes: number[]; onSizes: (sizes: number[]) => void }) {
  const c = useT().nodelock.customSolver;
  const [text, setText] = useState("");
  const add = () => {
    const size = readSize(text);
    if (size === null || sizes.includes(size) || sizes.length >= CUSTOM_MAX_SIZES) return;
    onSizes([...sizes, size].sort((a, b) => a - b));
    setText("");
  };
  return (
    <span className={styles.sizeList}>
      <span className={styles.sizeKind}>{kind}</span>
      {sizes.map((size) => (
        <Chip key={size} label={c.removeSize(sizeText(size))} onRemove={() => onSizes(sizes.filter((x) => x !== size))}>
          {sizeText(size)}
        </Chip>
      ))}
      {sizes.length < CUSTOM_MAX_SIZES ? (
        <input
          className={`${editorStyles.number} ${styles.sizeInput}`}
          inputMode="decimal"
          value={text}
          placeholder="%"
          aria-label={c.addSize(kind)}
          title={c.addSize(kind)}
          onChange={(event) => setText(event.target.value)}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add();
            }
          }}
        />
      ) : null}
    </span>
  );
}

/** A line of Rail's charts as a custom spot's start: both ranges, the pot, the stacks and who is out of position. */
interface LibraryLine {
  players: Pair<string>;
  pot: number;
  stack: number;
  ranges: Pair<number[]>;
}

function LibraryPicker({ player, onLine, onRange }: { player: 0 | 1; onLine: (line: LibraryLine) => void; onRange: (weights: number[]) => void }) {
  const c = useT().nodelock.customSolver;
  const [open, setOpen] = useState(false);
  const [tableId, setTableId] = useState(TABLES[0]?.id ?? "");
  const [lineId, setLineId] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{ key: string; line: LibraryLine | null } | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const table = TABLES.find((x) => x.id === tableId) ?? TABLES[0];
  const lines: readonly FlopLine[] = useMemo(() => (table ? flopLinesFor(table.players) : []), [table]);
  const line = lines.find((x) => x.id === lineId) ?? lines[0] ?? null;
  const key = `${table?.id}|${line?.id}`;

  useEffect(() => {
    if (!open || !table || !line) return;
    let live = true;
    void loadChartSet(table.id)
      .then((charts) => {
        const at = lineSpot(charts, line);
        return { players: at.players, pot: at.pot, stack: at.stack, ranges: [Array.from(at.ranges[0]), Array.from(at.ranges[1])] } as LibraryLine;
      })
      .catch(() => null)
      .then((value) => {
        if (live) setLoaded({ key, line: value });
      });
    return () => {
      live = false;
    };
  }, [open, table, line, key]);
  const shown = loaded?.key === key ? loaded : null;
  const nameOf = (x: FlopLine) => {
    const [oop, ip] = flopPlayersOf(x.key, lineSeats(x));
    return c.lineName(ip, oop, c.pots[x.pot] ?? x.pot);
  };

  return (
    <span ref={box}>
      <ToolButton size="sm" title={c.fromLibraryTitle} onClick={() => setOpen((was) => !was)}>
        {c.fromLibrary}
      </ToolButton>
      {open ? (
        <Popover onClose={() => setOpen(false)} anchor={box} label={c.fromLibrary}>
          <div className={styles.picker}>
            <span className={styles.fieldName}>{c.libraryTable}</span>
            {table ? (
              <TableSelect
                tables={TABLES}
                table={table}
                onTable={(id) => {
                  setTableId(id);
                  setLineId(null);
                }}
              />
            ) : null}
            <span className={styles.fieldName}>{c.libraryLine}</span>
            <div className={editorStyles.chips}>
              {lines.map((x) => (
                <button key={x.id} type="button" className={editorStyles.chip} aria-pressed={x.id === line?.id} onClick={() => setLineId(x.id)}>
                  {nameOf(x)}
                </button>
              ))}
            </div>
            {shown && !shown.line ? <p className={editorStyles.message}>{c.libraryError}</p> : null}
            <div className={styles.pickerActions}>
              <ToolButton
                size="sm"
                disabled={!shown?.line}
                onClick={() => {
                  if (!shown?.line) return;
                  onRange(shown.line.ranges[player]);
                  setOpen(false);
                }}
              >
                {c.libraryOne(shown?.line?.players[player] ?? "")}
              </ToolButton>
              <ToolButton
                size="sm"
                tone="primary"
                disabled={!shown?.line}
                onClick={() => {
                  if (!shown?.line) return;
                  onLine(shown.line);
                  setOpen(false);
                }}
              >
                {c.libraryLoad}
              </ToolButton>
            </div>
          </div>
        </Popover>
      ) : null}
    </span>
  );
}

/** Saved ranges: use one for this player, delete one, or save this player's range under a name. */
export function PresetMenu({ weights, position, onRange }: { weights: readonly number[]; position: string; onRange: (weights: number[]) => void }) {
  const c = useT().nodelock.customSolver;
  const [open, setOpen] = useState(false);
  const [presets, setPresets] = useState<RangePreset[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const t = useT().nodelock;
  const box = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const read = () =>
      void presetData.list().then(
        (list) => setPresets(list),
        () => setPresets([]),
      );
    read();
    return onPresetsChanged(read);
  }, [open]);

  const save = async () => {
    const label = name.trim() || c.saveRangeDefault(position);
    setError(null);
    try {
      await presetData.save({ name: label, weights: Array.from(weights) });
      setName("");
    } catch {
      setError(t.loadError);
    }
  };

  return (
    <span ref={box}>
      <ToolButton size="sm" onClick={() => setOpen((was) => !was)}>
        {c.saved}
      </ToolButton>
      {open ? (
        <Popover onClose={() => setOpen(false)} anchor={box} label={c.saved}>
          <div className={styles.picker}>
            {presets === null ? null : presets.length ? (
              <ul className={styles.presets}>
                {presets.map((preset) => (
                  <li key={preset.id} className={styles.preset}>
                    <button
                      type="button"
                      className={styles.presetUse}
                      title={c.loadRange(preset.name)}
                      onClick={() => {
                        if (preset.weights.length === weights.length) onRange(preset.weights.slice());
                        setOpen(false);
                      }}
                    >
                      {preset.name}
                    </button>
                    <button type="button" className={styles.presetDelete} title={c.deleteRange(preset.name)} aria-label={c.deleteRange(preset.name)} onClick={() => void presetData.remove([preset.id])}>
                      <Icon name="close" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={editorStyles.hint}>{c.savedNone}</p>
            )}
            <div className={styles.pickerActions}>
              <input
                className={`${styles.input} ${styles.presetName}`}
                value={name}
                placeholder={c.saveRangeDefault(position)}
                aria-label={c.saveRangeName}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void save();
                  }
                }}
              />
              <ToolButton size="sm" tone="primary" onClick={() => void save()}>
                {c.saveRange}
              </ToolButton>
            </div>
            {error ? (
              <Dismissible className={editorStyles.message} role="alert">
                {error}
              </Dismissible>
            ) : null}
          </div>
        </Popover>
      ) : null}
    </span>
  );
}
