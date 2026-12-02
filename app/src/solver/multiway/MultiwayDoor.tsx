/**
 * Where a Library line ends three-way (MW-A, "card"): the library's notice
 * becomes a door - the three seats with their chart ranges and one button,
 * Solve this 3-way spot, that opens the Multiway tab with the spot filled
 * in. Nothing starts here. A line with four or more players says why
 * Multiway cannot take it. The library's `multiway` slot (`host.tsx`).
 */
import { useEffect, useState } from "react";

import { useT } from "../../i18n";
import { ToolButton, type SolverMultiwayEnd } from "../door";
import { listText, SeatChip } from "./seats";
import { lineInput, noteThreeWayLine, openMultiwayLine } from "./session";
import type { LineSetupInput } from "./spot";
import { preflopOrder } from "./spot";
import styles from "./multiway.module.css";

/** The library's slot: a door for three players, a reason for more. */
export function multiwayDoor(end: SolverMultiwayEnd) {
  return <MultiwayDoor key={`${end.set}|${end.line}`} end={end} />;
}

export function MultiwayDoor({ end }: { end: SolverMultiwayEnd }) {
  const m = useT().nodelock.multiway;
  const three = end.players.length === 3;
  const key = `${end.set}|${end.line}`;
  const [input, setInput] = useState<{ key: string; value: LineSetupInput | null } | null>(null);

  // The Solver's switch shows the Multiway tab while this line is on screen.
  useEffect(() => {
    if (three) noteThreeWayLine(key);
  }, [three, key]);
  useEffect(() => {
    if (!three) return;
    let live = true;
    lineInput(end.set, end.line).then(
      (value) => live && setInput({ key, value }),
      () => live && setInput({ key, value: null }),
    );
    return () => {
      live = false;
    };
  }, [three, end.set, end.line, key]);

  const names = listText(preflopOrder(end.players), m.and);
  if (!three) return <p className={styles.notice}>{m.doorMany(end.players.length, names)}</p>;
  const shown = input?.key === key ? input.value : null;
  return (
    <section className={styles.door} aria-label={m.doorButton}>
      <div className={styles.doorText}>
        <p>{m.door(names)}</p>
        {shown ? (
          <div className={styles.seats}>
            {shown.players.map((position, order) => (
              <SeatChip key={position} order={order} position={position} weights={Array.from(shown.ranges[order])} board={[]} />
            ))}
          </div>
        ) : null}
      </div>
      <div className={styles.doorActs}>
        <ToolButton tone="primary" onClick={() => openMultiwayLine(end.set, end.line)}>
          {m.doorButton}
        </ToolButton>
        <span className={styles.quiet}>{m.doorHint}</span>
      </div>
    </section>
  );
}
