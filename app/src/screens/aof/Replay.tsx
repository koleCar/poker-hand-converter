/**
 * (AoF tracker AT7) An AoF hand in the shared replayer, over the screen: AF
 * hands live in `aof_hands`, never in Hands, so the hand comes from
 * `aof_hand` (admins only) and the replayer is drawn alone — no tags, notes,
 * share or delete, which belong to Hands' own hands. Up and Down step
 * through the list the hand was opened from; Escape closes.
 */
import type { PhfHand } from "@rail/ui/model/phf";
import { ReplayViewer } from "@rail/ui/replayer/ReplayViewer";
import { useEffect, useRef, useState } from "react";

import { StateMessage } from "../../components/StateMessage";
import { useT } from "../../i18n";
import { errorText, ipc } from "../../lib/ipc";
import { hiddenDuringPlay } from "../../lib/duringPlay";
import { useTablesOpen } from "../../lib/useTablesOpen";
import styles from "./Aof.module.css";

type HandLoad = { key: string; state: "ready"; hand: PhfHand } | { key: string; state: "missing" } | { key: string; state: "failed"; reason: string };

interface ReplayProps {
  hands: readonly string[];
  at: number;
  onAt: (at: number) => void;
  onClose: () => void;
}

export function Replay({ hands, at, onAt, onClose }: ReplayProps) {
  const all = useT().aof;
  const t = all.replay;
  const ref = useRef<HTMLDialogElement>(null);
  const key = hands[at] ?? "";
  const [load, setLoad] = useState<HandLoad | null>(null);
  const noPotOdds = hiddenDuringPlay("potOdds", useTablesOpen());

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    let live = true;
    ipc.aofHand(key).then(
      (json) => {
        if (!live) return;
        setLoad(json === null ? { key, state: "missing" } : { key, state: "ready", hand: JSON.parse(json) as PhfHand });
      },
      (error: unknown) => {
        if (live) setLoad({ key, state: "failed", reason: errorText(error) });
      },
    );
    return () => {
      live = false;
    };
  }, [key]);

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
            potOdds={!noPotOdds}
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
