"use client";

/**
 * (AoF tracker AT7) The Adjust lens (design AT-B, the computing state of
 * AT-States): the best response to the measured pool, or to one type of
 * player in one seat (the rest playing our table), against our table: what
 * it gains in bb/100, and the classes it plays all in more (green) or less
 * (red) often at each spot. The job that computes it runs in the background;
 * its progress shows here, over the result before it (dimmed) when there is
 * one; a job stopped (the screen left, a poker table opened) keeps nothing
 * and resumes when asked again.
 */
import { CLASS_NAMES } from "../../charts/model";
import { useLayoutEffect, useRef, useState } from "react";

import type { AofTrackerStrings } from "../../i18n";
import { useTrackerStrings } from "./strings";
import type { AofAdjust } from "./types";
import styles from "./tracker.module.css";
import type { AdjustState } from "./data";
import { count, fixed, NONE, pct, signed, tone } from "./format";
import { bar, Grid, PAINT, type LegendItem } from "./Grid";
import { TONE, type ChipView } from "./Matrix";
import { adjustRows, FISH_TYPES, GAIN_EPSILON, secondsLeft, tokensOf, type AdjustSource, type Against, type PoolSpotView, type Token } from "./model";
import { orderedSpots, seatsOf, spotParts, verbOf, type TableSize } from "./spots";

type Strings = AofTrackerStrings;

/** The figures' decimals: against the pool, two; against one type, one (design AT-B). */
const HEAD_DIGITS = { pool: 2, fish: 1 } as const;

/** The adjust chip: what the best response gains at the spot, how many classes change. */
export function adjustChip(t: Strings, state: AdjustState, source: AdjustSource | null, against: Against, id: string): ChipView {
  if (source === null) {
    // The All spots row says it once; the chips stay narrow.
    if (state.kind === "computing") return { v: "…", few: true, title: t.computing };
    return { v: NONE, few: true, title: t.notComputed };
  }
  if (against !== "pool" && source.fishSpots.has(id)) {
    return { v: t.adjust.types[against], vTone: "muted", a: t.chip.playsHere, off: true, title: t.chip.actsHere(t.adjust.typeNames[against]) };
  }
  const change = source.spots.get(id);
  const gain = change?.gainBb100 ?? 0;
  const changed = tokensOf(change).length;
  const what = changed > 0 ? t.chip.changed(changed) : gain >= GAIN_EPSILON ? t.chip.small : t.chip.none;
  return {
    v: signed(gain, 3),
    vTone: gain >= GAIN_EPSILON ? "up" : "flat",
    a: what,
    // The chip's small line may be cut at its width: the title has it whole.
    title: `${t.inBb100(signed(gain, 3))} · ${what}`,
  };
}

/** `clipped`: past the edge of a one-line row, hidden from screen readers too. */
function TokenChip({ token, clipped = false }: { token: Token; clipped?: boolean }) {
  const t = useTrackerStrings().adjust;
  const classes = [styles.tok, token.up ? styles.tokUp : styles.tokDown];
  if (Math.abs(token.best - token.table) < 0.95) classes.push(styles.tokPart);
  return (
    <span
      className={classes.join(" ")}
      title={t.token(token.cls, pct(token.table), pct(token.best), signed(token.gain, 3))}
      aria-hidden={clipped ? true : undefined}
    >
      {token.up ? "+" : "−"}
      {token.cls}
    </span>
  );
}

function Tokens({ tokens, max }: { tokens: readonly Token[]; max: number }) {
  const t = useTrackerStrings().adjust;
  return (
    <>
      {tokens.slice(0, max).map((token) => (
        <TokenChip key={`${token.up ? "+" : "-"}${token.cls}`} token={token} />
      ))}
      {tokens.length > max ? <span className={styles.more}>{t.more(tokens.length - max)}</span> : null}
    </>
  );
}

/** The most tokens a list row shows. */
const ROW_TOKENS = 3;

/**
 * A list row's tokens on one line: those that fit whole (at most `max`),
 * and the count of the rest beside them, never clipped.
 */
function FitTokens({ tokens, max }: { tokens: readonly Token[]; max: number }) {
  const t = useTrackerStrings().adjust;
  const line = useRef<HTMLSpanElement>(null);
  const shown = tokens.slice(0, max);
  const [fit, setFit] = useState(shown.length);
  const shownKey = shown.map((token) => `${token.up ? "+" : "-"}${token.cls}`).join(" ");
  useLayoutEffect(() => {
    const el = line.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      let whole = 0;
      for (const kid of Array.from(el.children)) {
        const r = kid.getBoundingClientRect();
        if (r.top > box.top + 1 || r.right > box.right + 0.5) break;
        whole += 1;
      }
      setFit(whole);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shownKey]);
  const visible = Math.min(fit, shown.length);
  const rest = tokens.length - visible;
  return (
    <span className={styles.toksFit}>
      <span ref={line} className={styles.toksLine}>
        {shown.map((token, i) => (
          <TokenChip key={`${token.up ? "+" : "-"}${token.cls}`} token={token} clipped={i >= visible} />
        ))}
      </span>
      {rest > 0 ? (
        <span className={styles.more} title={t.more(rest)}>
          +{count(rest)}
        </span>
      ) : null}
    </span>
  );
}

interface LeftProps {
  state: AdjustState;
  result: AofAdjust | null;
  source: AdjustSource | null;
  against: Against;
  fishSeat: string;
  size: TableSize;
  spot: string;
  all: boolean;
  /** Opponent decisions the job models (the pool's). */
  decisions: number;
  now: number;
  onAgainst: (against: Against) => void;
  onFishSeat: (seat: string) => void;
  onRetry: () => void;
}

/** Left, under the matrix: whom to adjust to, what it gains, the spot's changes. */
export function AdjustLeft({ state, result, source, against, fishSeat, size, spot, all, decisions, now, onAgainst, onFishSeat, onRetry }: LeftProps) {
  const t = useTrackerStrings();
  const a = t.adjust;
  const fish = against !== "pool";
  const digits = HEAD_DIGITS[fish ? "fish" : "pool"];
  const head = source?.head ?? null;
  const parts = spotParts(spot, size);
  const fishHere = fish && source !== null && source.fishSpots.has(spot);
  const change = source?.spots.get(spot);
  const tokens = tokensOf(change);
  const gain = change?.gainBb100 ?? 0;
  // The result shown is the one before a job that runs, stopped or failed: of older hands.
  const stale = state.kind !== "ready";
  const value = (v: number | null) => (
    <dd className={TONE[tone(v, digits)]}>
      {signed(v, digits)}
      <small>{t.bb100}</small>
    </dd>
  );
  return (
    <>
      <section className={styles.panel}>
        <div className={styles.row}>
          <div className={styles.seg} role="group" aria-label={a.label}>
            <button type="button" aria-pressed={against === "pool"} title={a.poolTitle} onClick={() => onAgainst("pool")}>
              {a.pool}
            </button>
            {FISH_TYPES.map((id) => {
              const type = result?.types.find((x) => x.id === id);
              const off = result !== null && !type;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={against === id}
                  aria-disabled={off ? true : undefined}
                  title={type ? a.typeTitle(a.typeNames[id], fixed(type.fJam, 1), fixed(type.fCall, 1)) : undefined}
                  onClick={() => (off ? undefined : onAgainst(id))}
                >
                  {a.types[id]}
                </button>
              );
            })}
          </div>
          {fish ? (
            <>
              <span className={styles.note}>{a.in}</span>
              <div className={styles.seg} role="group" aria-label={a.seat}>
                {seatsOf(size).map((seat) => (
                  <button key={seat} type="button" aria-pressed={fishSeat === seat} onClick={() => onFishSeat(seat)}>
                    {seat}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <span className={styles.hint}>
            <kbd className={styles.key}>T</kbd>
            {fish ? <kbd className={styles.key}>S</kbd> : null}
          </span>
        </div>
        {state.kind === "computing" ? <Progress state={state} decisions={decisions} size={size} now={now} /> : null}
        {state.kind === "failed" ? (
          <div className={styles.row}>
            <span className={styles.errorText}>{a.failed(state.reason)}</span>
            <button type="button" className="btn btn--sm" onClick={onRetry}>
              {a.retry}
            </button>
          </div>
        ) : null}
        {state.kind === "stopped" ? (
          <div className={styles.row}>
            <span className={styles.note}>{a.stopped}</span>
            <button type="button" className="btn btn--sm" onClick={onRetry}>
              {a.resume}
            </button>
          </div>
        ) : null}
        {head ? (
          <>
            <dl
              className={stale ? `${styles.kv} ${styles.stale}` : styles.kv}
              title={head.kind === "pool" ? a.poolHead : a.fishHead(a.typeNames[against as keyof typeof a.typeNames])}
            >
              {head.kind === "fish" ? (
                <div>
                  <dt>{a.noFish}</dt>
                  {value(head.noFish)}
                </div>
              ) : null}
              <div>
                <dt>{a.ours}</dt>
                {value(head.table)}
              </div>
              <div>
                <dt>{a.best}</dt>
                {value(head.best)}
              </div>
              <div>
                <dt>{a.gained}</dt>
                {value(head.gain)}
              </div>
            </dl>
            {source?.seat ? (
              <div className={stale ? `${styles.seatLine} ${styles.stale}` : styles.seatLine}>
                <span className={styles.note}>{a.withHim(source.seat.seat)}</span>
                <b className={TONE[tone(source.seat.gain, 2)]}>{signed(source.seat.gain, 2)}</b>
                <span className={styles.note}>{a.split(source.seat.heroes.map((h) => `${h.seat} ${signed(h.gain, 2)}`).join(" · "))}</span>
              </div>
            ) : null}
          </>
        ) : state.kind === "computing" ? (
          <dl className={styles.kv}>
            <div>
              <dt>{a.best}</dt>
              <dd className={styles.zero}>…</dd>
            </div>
            <div>
              <dt>{a.gained}</dt>
              <dd className={styles.zero}>…</dd>
            </div>
          </dl>
        ) : state.kind !== "failed" ? (
          <span className={styles.note}>{a.missing}</span>
        ) : null}
      </section>
      {all ? null : (
        <section className={styles.panel}>
          <div className={styles.ph}>
            <h3>{t.spot(parts.actor, parts.vs)}</h3>
            <span className={styles.note}>{t.verbs[verbOf(spot)]}</span>
            <span className={styles.spacer} />
            {source && !fishHere ? (
              <>
                <b className={gain >= GAIN_EPSILON ? styles.pos : styles.zero}>{signed(gain, 3)}</b>
                <span className={styles.note}>{t.bb100}</span>
              </>
            ) : null}
          </div>
          {source && !fishHere && tokens.length > 0 ? (
            <div className={styles.toks}>
              <Tokens tokens={tokens} max={24} />
            </div>
          ) : (
            <span className={styles.note}>
              {fishHere
                ? a.fishPlays(a.typeNames[against as keyof typeof a.typeNames])
                : !source
                  ? a.notComputed
                  : gain >= GAIN_EPSILON
                    ? a.small
                    : a.none}
            </span>
          )}
        </section>
      )}
    </>
  );
}

/** The job: what it computes, how far, the time left. */
function Progress({ state, decisions, size, now }: { state: Extract<AdjustState, { kind: "computing" }>; decisions: number; size: TableSize; now: number }) {
  const t = useTrackerStrings();
  const share = state.progress.total > 0 ? state.progress.done / state.progress.total : 0;
  const left = secondsLeft(state.progress, state.since, now);
  return (
    <>
      <div className={styles.progressHead}>
        <b>{t.adjust.computingHead}</b>
        <span className={styles.note}>{t.adjust.computingWhat(size === 4 ? t.sizes.four : t.sizes.three, decisions)}</span>
        <span className={styles.spacer} />
        {state.progress.queued ? (
          <span className={styles.note}>{t.adjust.queued}</span>
        ) : (
          <>
            <b className={styles.tnum}>{pct(share)}</b>
            {left !== null ? <span className={styles.note}>{t.adjust.left(left)}</span> : null}
          </>
        )}
      </div>
      <div
        className={styles.progress}
        role="progressbar"
        aria-label={t.adjust.computingHead}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(share * 100)}
      >
        <i style={{ width: `${share * 100}%` }} />
      </div>
    </>
  );
}

interface RightProps {
  state: AdjustState;
  source: AdjustSource | null;
  views: Map<string, PoolSpotView>;
  against: Against;
  size: TableSize;
  spot: string;
  all: boolean;
  onSpot: (id: string) => void;
}

/** Right: the spot's 13x13 with the changes, or every spot's changes. */
export function AdjustRight({ state, source, views, against, size, spot, all, onSpot }: RightProps) {
  const t = useTrackerStrings();
  const a = t.adjust;
  if (all) {
    const rows = source ? adjustRows(source, size) : [];
    return (
      <section className={`${styles.panel} ${styles.listPanel}`}>
        <div className={`${styles.lh} ${styles.adjustCols}`}>
          <span>{a.columns.spot}</span>
          <span>{a.columns.changes}</span>
          <span className={styles.r}>{a.columns.gain}</span>
        </div>
        <div className={styles.list}>
          {source === null && state.kind === "computing"
            ? orderedSpots(size)
                .slice(0, 9)
                .map((id, i) => {
                  const parts = spotParts(id, size);
                  return (
                    <div key={id} className={`${styles.lr} ${styles.adjustCols} ${styles.skel}`}>
                      <span>
                        <span className={styles.nm}>{t.shortSpot(parts.actor, parts.vs)}</span> <span className={styles.sub}>{t.verbs[verbOf(id)]}</span>
                      </span>
                      <span className={styles.bone} style={{ width: `${[62, 48, 70, 40, 55, 66, 36, 58, 44][i] ?? 50}%` }} />
                      <span className={`${styles.r} ${styles.zero}`}>…</span>
                    </div>
                  );
                })
            : null}
          {rows.map((row) => {
            const parts = spotParts(row.id, size);
            const tokens = tokensOf(row);
            return (
              <button
                key={row.id}
                type="button"
                className={`${styles.lr} ${styles.adjustCols} ${row.id === spot ? styles.isOn : ""}`}
                onClick={() => onSpot(row.id)}
              >
                <span className={styles.nm}>{t.shortSpot(parts.actor, parts.vs)}</span>
                {tokens.length > 0 ? <FitTokens tokens={tokens} max={ROW_TOKENS} /> : <span className={styles.note}>{a.noChange}</span>}
                <span className={`${styles.r} ${row.gainBb100 >= GAIN_EPSILON ? styles.pos : styles.zero}`}>{signed(row.gainBb100, 3)}</span>
              </button>
            );
          })}
          {source === null && state.kind !== "computing" ? <span className={`${styles.note} ${styles.listNote}`}>{a.missing}</span> : null}
        </div>
      </section>
    );
  }

  const view = views.get(spot);
  const parts = spotParts(spot, size);
  const name = t.spot(parts.actor, parts.vs);
  const fishHere = against !== "pool" && source !== null && source.fishSpots.has(spot);
  const change = fishHere ? undefined : source?.spots.get(spot);
  const byClass = new Map(tokensOf(change).map((token) => [token.cls, token]));
  const gain = change?.gainBb100 ?? 0;
  const legend: LegendItem[] = [
    { label: a.legendOurs, swatch: PAINT.dim },
    { label: a.legendMore, swatch: PAINT.more },
    { label: a.legendFewer, swatch: PAINT.fewerSwatch },
  ];
  return (
    <section className={styles.panel}>
      <div className={styles.ph}>
        <h3>{name}</h3>
        <span className={styles.note}>{t.verbs[verbOf(spot)]}</span>
        <span className={styles.spacer} />
        {source && !fishHere ? (
          <>
            <b className={gain >= GAIN_EPSILON ? styles.pos : styles.zero}>{signed(gain, 3)}</b>
            <span className={styles.note}>{t.bb100}</span>
          </>
        ) : null}
      </div>
      <Grid
        spot={name}
        paint={(i) => {
          const token = byClass.get(CLASS_NAMES[i] ?? "");
          const ours = view?.table?.[i] ?? 0;
          if (token?.up) return { background: bar(PAINT.more, token.best, PAINT.moreRest), marks: ["up"] };
          if (token) return { background: PAINT.fewer, marks: ["down"] };
          return { background: bar(PAINT.dim, ours, PAINT.rest) };
        }}
        readout={(i) => {
          const cls = CLASS_NAMES[i] ?? "";
          const token = byClass.get(cls);
          return (
            <>
              <span className={styles.roName}>{cls}</span>
              <span>{t.grid.table(pct(view?.table?.[i] ?? null))}</span>
              {token ? <span className={token.up ? styles.pos : styles.neg}>{t.grid.best(pct(token.best))}</span> : null}
              {token ? <span className={styles.pos}>{t.inBb100(signed(token.gain, 3))}</span> : null}
            </>
          );
        }}
        legend={legend}
      />
      {fishHere || !source ? (
        <span className={styles.note}>{fishHere ? a.fishPlays(a.typeNames[against as keyof typeof a.typeNames]) : a.notComputed}</span>
      ) : null}
    </section>
  );
}
