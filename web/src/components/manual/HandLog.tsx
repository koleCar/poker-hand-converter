"use client";

import { useDict } from "../../lib/i18n/client";
import { BOARD_SIZE, type EngineState, type ManualStreet } from "../../lib/manual";
import { CardRow } from "@rail/ui/cards/PlayingCard";
import styles from "./manual.module.css";

interface HandLogProps {
  engine: EngineState;
  board: readonly string[];
  heroSeat: number;
  /** How many actions the table shows; null is the end. */
  cursor: number | null;
  /** Shows the table as it was just before action `index`. */
  onPick: (index: number) => void;
  fmt: (amount: number) => string;
}

const STREETS: ManualStreet[] = ["preflop", "flop", "turn", "river"];
const TONE: Record<string, string> = { fold: "fold", check: "check", call: "call", bet: "raise", raise: "raise" };

/**
 * The hand so far, street by street, beside the table. The blinds and antes are
 * on the felt, so only decisions are listed; a click looks back to just before
 * one (nothing is changed by looking, as with the transport).
 */
export function HandLog({ engine, board, heroSeat, cursor, onPick, fmt }: HandLogProps) {
  const dict = useDict().manual;
  const t = dict.side;
  const pills = dict.table.pills;
  const positions = new Map(engine.players.map((player) => [player.seat, player.position ?? player.name]));
  const decisions = engine.log.filter((entry) => entry.index !== null);

  return (
    <section className={styles.logPanel} aria-label={t.log}>
      <h3 className={styles.sideHead}>{t.log}</h3>
      {decisions.length === 0 ? <p className={styles.dim}>{t.logEmpty}</p> : null}
      {STREETS.map((street, s) => {
        const entries = decisions.filter((entry) => entry.street === street);
        if (entries.length === 0) return null;
        const cards = s === 0 ? [] : board.slice(s === 1 ? 0 : BOARD_SIZE[street] - 1, BOARD_SIZE[street]);
        return (
          <div key={street} className={styles.logStreet}>
            <div className={styles.logStreetHead}>
              <span>{dict.streets[street]}</span>
              {cards.length > 0 ? <CardRow cards={[...cards]} size="xs" /> : null}
              <span className={styles.dim}>{fmt(entries[0].potBefore)}</span>
            </div>
            {entries.map((entry) => {
              const index = entry.index!;
              const label = entry.kind === "fold" || entry.kind === "check" ? pills[entry.kind]() : pills[entry.kind as "call" | "bet" | "raise"](fmt(entry.kind === "call" ? entry.added : entry.to));
              const looking = cursor !== null && cursor === index;
              return (
                <button
                  key={index}
                  type="button"
                  className={`${styles.logRow} ${looking ? styles.logRowOn : ""}`}
                  aria-current={looking ? "step" : undefined}
                  onClick={() => onPick(index)}
                >
                  <span>
                    {positions.get(entry.seat)}
                    {entry.seat === heroSeat ? <span className={styles.youTag}>{dict.side.you}</span> : null}
                  </span>
                  <span className={styles.logAct}>
                    <i className={styles.logDot} data-tone={entry.allIn ? "allin" : TONE[entry.kind]} aria-hidden="true" />
                    {label}
                    {entry.allIn ? ` · ${dict.actions.allIn}` : ""}
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
      {decisions.length > 0 ? <p className={styles.dim}>{t.logHint}</p> : null}
    </section>
  );
}
