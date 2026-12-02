/**
 * Live turns in the three-way result view (`docs/MULTIWAY.md` §5 M7): the
 * turn's sizes bar and the turn being solved.
 *
 * ```
 * Turn sizes  [As solved | Finer]  Turn 33 · 75 · 125% · all-in · raise 75%   River 33 · 75 · 125% · all-in   [Edit sizes]
 *   (editing)  Bets / Raises × Turn / River chips · About 0.3 GB · 15–40 s here · an estimate   [Solve with these sizes] [Close]
 * ```
 *
 * The bar shows once the walk reaches a turn of the stored solve. "Finer"
 * re-solves every turn walked with the sizes shown (the route's `live`),
 * from the flop's ranges at the deal; "As solved" goes back to the solve's
 * own turns. The sizes are the setup's chips (`SizesRow`); the last ones
 * used are kept for the window. While a turn is solved the body is the
 * Library's live turn block (`TurnSolving`): the card, the bar, the
 * iteration and accuracy, and Cancel (back to the solve's turn).
 */
import { CardRow } from "@rail/ui/cards/PlayingCard";
import { useEffect, useMemo, useState } from "react";

import { useT } from "../../i18n";
import type { MultiwayMemoryEstimate, MultiwaySpot, MultiwayTurnProgress } from "../../lib/ipc";
import { Segmented, solverStyles, ToolButton, type MultiwayChunk, type SolverDict } from "../door";
import { SizesRow } from "./MultiwaySetup";
import { multiwayData } from "./native";
import type { StreetSizes } from "./spot";
import { copyTurnSizes, LIVE_TURN_SIZES, LIVE_TURN_STREETS, sizesList, turnRequestOf, turnShare, turnSizesText, turnTimeEstimate, type TurnSizes } from "./turn";
import styles from "./multiway.module.css";

/** The most a live turn may take, MB (the backend's `TURN_MEMORY_CAP`; also never over two fifths of the memory). */
export const TURN_MEMORY_CAP_MB = 2000;

/** The sizes "Finer" starts with: the last ones solved with in this window. */
let remembered: TurnSizes = copyTurnSizes(LIVE_TURN_SIZES);

export function rememberedTurnSizes(): TurnSizes {
  return copyTurnSizes(remembered);
}

export function rememberTurnSizes(sizes: TurnSizes): void {
  remembered = copyTurnSizes(sizes);
}

/** Whether a live turn's estimate is over what it may take. */
export function turnTooBig(estimate: Pick<MultiwayMemoryEstimate, "memoryMb" | "budgetMb">): boolean {
  return estimate.memoryMb > Math.min(TURN_MEMORY_CAP_MB, estimate.budgetMb ?? TURN_MEMORY_CAP_MB);
}

export interface TurnSizesBarProps {
  chunk: MultiwayChunk;
  /** The stored turn deal the walk reaches, and its card when one is picked. */
  deal: number;
  card: string | null;
  /** The live sizes in force (the route's), or null: the solve's own turns. */
  live: TurnSizes | null;
  onLive: (sizes: TurnSizes | null) => void;
  /** Counts a tree (tests give their own). */
  estimate?: (spot: MultiwaySpot, storage: "f32") => Promise<MultiwayMemoryEstimate>;
  /** Opens with the editor shown (tests). */
  initiallyEditing?: boolean;
}

/** The turn's sizes: the solve's own or finer ones re-solved here, and their editor. */
export function TurnSizesBar({ chunk, deal, card, live, onLive, estimate = multiwayData.estimate, initiallyEditing = false }: TurnSizesBarProps) {
  const m = useT().nodelock.multiway;
  const tm = m.result.turn;
  const streetName = useT().nodelock.streets;
  const [editing, setEditing] = useState(initiallyEditing);
  const [draft, setDraft] = useState<TurnSizes>(() => (live ? copyTurnSizes(live) : rememberedTurnSizes()));

  // The stored turn's own sizes, for "As solved": the tree's turn and river menus.
  const stored = useMemo(() => {
    const { tree, streets } = chunk.header;
    const at = streets.indexOf("turn");
    const menu = (k: number) => tree.menus[k]?.[0];
    const pct = (xs: readonly number[] | undefined) => (xs ?? []).map((x) => Math.round(x * 1000) / 10);
    const turn = menu(at);
    const river = menu(at + 1);
    return {
      turn: { bet: pct(turn?.bet), raise: (tree.raiseCaps[at] ?? 0) > 0 ? pct(turn?.raise) : [] },
      river: { bet: pct(river?.bet), raise: (tree.raiseCaps[at + 1] ?? 0) > 0 ? pct(river?.raise) : [] },
    } satisfies TurnSizes;
  }, [chunk]);
  const shown = live ?? stored;

  // The editor's memory line: the draft's tree at this deal, counted (debounced).
  const probeCard = card ?? chunk.nodes[deal]?.labels[0] ?? null;
  const missingBets = LIVE_TURN_STREETS.some((street) => !draft[street].bet.length);
  const probe = editing && probeCard && !missingBets ? `${deal}|${probeCard}|${turnSizesText(draft)}` : null;
  const [count, setCount] = useState<{ key: string; value: MultiwayMemoryEstimate | null } | null>(null);
  useEffect(() => {
    if (!probe || !probeCard) return;
    let alive = true;
    const timer = setTimeout(() => {
      const { spot } = turnRequestOf(chunk, deal, probeCard, draft, "estimate");
      estimate(spot, "f32").then(
        (value) => alive && setCount({ key: probe, value }),
        () => alive && setCount({ key: probe, value: null }),
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // `draft` and the card are in `probe`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probe, chunk, estimate]);
  const counted = probe !== null && count?.key === probe;
  const ready = counted ? count.value : null;
  const tooBig = ready ? turnTooBig(ready) : false;
  const time = ready ? turnTimeEstimate(ready.entries, ready.threads) : null;

  const setStreet = (street: (typeof LIVE_TURN_STREETS)[number], next: StreetSizes) => setDraft({ ...draft, [street]: next });
  const apply = () => {
    rememberTurnSizes(draft);
    onLive(copyTurnSizes(draft));
    setEditing(false);
  };

  return (
    <div className={styles.turnBar} role="group" aria-label={tm.label}>
      <div className={styles.turnRow}>
        <span className={styles.turnLabel}>{tm.label}</span>
        <Segmented
          size="sm"
          label={tm.label}
          value={live ? "live" : "stored"}
          options={[
            { value: "stored", label: tm.stored, title: tm.storedTitle },
            { value: "live", label: tm.live, title: tm.liveTitle },
          ]}
          onChange={(value) => {
            if (value === "stored") onLive(null);
            else onLive(rememberedTurnSizes());
          }}
        />
        {LIVE_TURN_STREETS.map((street) => (
          <span key={street} className={styles.turnSummary}>
            {tm.street(streetName[street] ?? street, tm.sizes(sizesList(shown[street].bet), sizesList(shown[street].raise)))}
          </span>
        ))}
        <span className={solverStyles.spacer} />
        {live ? (
          <ToolButton
            size="sm"
            onClick={() => {
              if (!editing) setDraft(copyTurnSizes(live));
              setEditing(!editing);
            }}
          >
            {editing ? tm.close : tm.edit}
          </ToolButton>
        ) : null}
      </div>
      {live && editing ? (
        <div className={styles.turnEditor}>
          <div className={`${styles.streets} ${styles.turnStreets}`}>
            <span />
            {LIVE_TURN_STREETS.map((street) => (
              <span key={street} className={styles.streetHead}>
                {streetName[street] ?? street}
              </span>
            ))}
            {(["bet", "raise"] as const).map((kind) => (
              <SizesRow
                key={kind}
                label={kind === "bet" ? m.bets : m.raises}
                kind={kind}
                sizes={draft}
                streets={LIVE_TURN_STREETS}
                editable
                onSizes={(street, next) => setStreet(street, { ...draft[street], [kind]: next })}
              />
            ))}
          </div>
          <div className={styles.turnFoot}>
            <span className={`${styles.meterText} ${tooBig || missingBets ? styles.turnBad : ""}`}>
              {missingBets
                ? tm.noBets
                : probe !== null && !counted
                  ? tm.counting
                  : ready
                    ? tooBig
                      ? tm.tooBig
                      : time
                        ? tm.estimate(ready.memoryMb, time.low, time.high)
                        : ""
                    : ""}
            </span>
            <span className={solverStyles.spacer} />
            <ToolButton size="sm" tone="primary" disabled={tooBig || missingBets} onClick={apply}>
              {tm.apply}
            </ToolButton>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface TurnSolvingProps {
  card: string;
  progress: MultiwayTurnProgress | null;
  /** Why it failed; null while it runs. */
  error: string | null;
  onCancel: () => void;
  onRetry: () => void;
  t: SolverDict;
}

/** The turn being solved (the Library's live turn block), or why it failed. */
export function TurnSolving({ card, progress, error, onCancel, onRetry, t }: TurnSolvingProps) {
  const result = useT().nodelock.multiway.result;
  const tm = result.turn;
  if (error !== null) {
    return (
      <div className={solverStyles.message}>
        <p>{tm.error(error)}</p>
        <div className={styles.turnActions}>
          <button type="button" className="btn btn--sm" onClick={onRetry}>
            {result.retry}
          </button>
          <button type="button" className="btn btn--sm" onClick={onCancel}>
            {tm.useStored}
          </button>
        </div>
      </div>
    );
  }
  const share = turnShare(progress);
  return (
    <div className={solverStyles.solve} role="status">
      <span className={solverStyles.spinner} aria-hidden="true" />
      <strong className={solverStyles.solveTitle}>
        {t.solving.title("turn")} · <CardRow cards={[card]} size="xs" />
      </strong>
      <span className={solverStyles.solveBar} aria-hidden="true">
        <span style={{ inlineSize: `${Math.round(share * 100)}%` }} />
      </span>
      <span className={solverStyles.solveLine}>{t.solving.progress(progress?.iteration ?? 0, progress?.percentPot ?? null)}</span>
      <span className={solverStyles.solveNote}>{tm.note}</span>
      <ToolButton size="sm" title={tm.cancelTitle} onClick={onCancel}>
        {tm.cancel}
      </ToolButton>
    </div>
  );
}
