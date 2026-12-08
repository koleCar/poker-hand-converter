"use client";

/**
 * (AoF tracker AT7) An AoF hand in the shared replayer, over the screen: AF
 * hands live in `aof_hands`, never in Hands, so the hand comes from
 * the source (`aof_hand` in the app, `aof_hands` on the web) and the replayer is drawn alone — no tags, notes,
 * share or delete, which belong to Hands' own hands. Up and Down step
 * through the list the hand was opened from; Escape closes.
 */
import type { PhfHand } from "../../model/phf";
import { ReplayViewer } from "../../replayer/ReplayViewer";
import { useEffect, useRef, useState } from "react";

import { StateMessage } from "./State";
import { useTrackerStrings } from "./strings";
import { errorText, type AofTrackerSource } from "./source";
import styles from "./tracker.module.css";

type HandLoad = { key: string; state: "ready"; hand: PhfHand } | { key: string; state: "missing" } | { key: string; state: "failed"; reason: string };

interface ReplayProps {
  source: AofTrackerSource;
  /** Pot odds on the replayer (the app hides them while a poker table is open). */
  potOdds: boolean;
  hands: readonly string[];
  at: number;
  onAt: (at: number) => void;
  onClose: () => void;
}

export function Replay({ source, potOdds, hands, at, onAt, onClose }: ReplayProps) {
  const all = useTrackerStrings();
  const t = all.replay;
  const ref = useRef<HTMLDialogElement>(null);
  const key = hands[at] ?? "";
  const [load, setLoad] = useState<HandLoad | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    let live = true;
    source.hand(key).then(
      (hand) => {
        if (!live) return;
        if (hand === null) setLoad({ key, state: "missing" });
        else setLoad({ key, state: "ready", hand: typeof hand === "string" ? (JSON.parse(hand) as PhfHand) : hand });
      },
      (error: unknown) => {
        if (live) setLoad({ key, state: "failed", reason: errorText(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [source, key]);

  const step = (delta: number) => {
    const next = at + delta;
    if (next >= 0 && next < hands.length) onAt(next);
  };

  const current = load !== null && load.key === key ? load : null;
  return (
    <dialog
      ref={ref}
      className={styles.replay}
      aria-label={t.label}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (event.key === "ArrowUp" || event.key === "ArrowDown") {
          event.preventDefault();
          step(event.key === "ArrowDown" ? 1 : -1);
        }
      }}
    >
      <div className={styles.replayBody}>
        {current === null ? (
          <StateMessage kind="loading">{t.loading}</StateMessage>
        ) : current.state === "ready" ? (
          <ReplayViewer
            key={key}
            hand={current.hand}
            onClose={onClose}
            urlSync={false}
            potOdds={potOdds}
            headerExtra={
              hands.length > 1 ? (
                <span className={styles.replayNav}>
                  <button type="button" className="btn btn--sm btn--icon" title={t.previous} aria-label={t.previous} disabled={at === 0} onClick={() => step(-1)}>
                    ↑
                  </button>
                  <span className={styles.note}>{t.position(at + 1, hands.length)}</span>
                  <button
                    type="button"
                    className="btn btn--sm btn--icon"
                    title={t.next}
                    aria-label={t.next}
                    disabled={at >= hands.length - 1}
                    onClick={() => step(1)}
                  >
                    ↓
                  </button>
                </span>
              ) : null
            }
          />
        ) : (
          <div className={styles.replayState}>
            <StateMessage kind={current.state === "missing" ? "empty" : "error"}>
              {current.state === "missing" ? t.missing : t.failed(current.reason)}
            </StateMessage>
            <button type="button" className="btn btn--sm" onClick={onClose}>
              {all.close}
            </button>
          </div>
        )}
      </div>
    </dialog>
  );
}
