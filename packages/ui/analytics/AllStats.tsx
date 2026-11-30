/**
 * All stats (docs/ANALYTICS.md Step 5; board AN-Main, "All stats"): every
 * catalogue stat in a row - the player's number, the band track (the
 * target's band in green, a dot for the player), the band as the target, the
 * gap in words, the analysed decisions and the cost in bb/100. Grouped by
 * street or ordered by cost; all stats or only those off target (the
 * controls are `AllStatsControls`, in the screen's tab row). A row opens to
 * its spots: the player's fold / call / raise over the target's, the gap and
 * the cost. A hover on a row says what it counts and where its target comes
 * from.
 *
 * Pro (`lock`): the player's own numbers stay (the coded twins from the
 * rollups); targets, gaps, costs and the spots are held back behind the
 * surface's one-line lock.
 */
import { Fragment, useContext, useMemo, useState, type MouseEvent, type ReactNode } from "react";

import { countIn } from "../hands/format";
import { useUiStrings, type AnalyticsStrings } from "../i18n";
import { RailLoader } from "../loader/RailLoader";
import type { Catalogue, CatalogueStat, CheckerResult, CheckerRow, CodedIn } from "../model/checker";
import { fixedIn } from "../stats/format";
import { gapText, statName } from "./findings";
import { spotName } from "./spot";
import styles from "./Analytics.module.css";
import { DrillWayIn, HandList, SpotHandsContext } from "./Drill";
import { PendingLine, pendingOf } from "./States";
import {
  allStatsItems,
  isOff,
  isUncovered,
  spotLines,
  trackOf,
  drillQuery,
  drillSide,
  type AllStatsOrder,
  type AllStatsRow,
  type AllStatsShow,
  type BarAction,
  type BarPart,
} from "./view";

/** A rate in the reader's locale: one decimal under 10, whole above. */
export function rateIn(value: number, words: AnalyticsStrings, locale: string): string {
  return words.checker.percent(fixedIn(locale, value < 10 ? 1 : 0)(value));
}

/** A cost as a loss: "−1.3", or "—" under 0.05 bb/100. */
export function costIn(cost: number, locale: string): string | null {
  return cost >= 0.05 ? `−${fixedIn(locale, 1)(cost)}` : null;
}

/** The spots an open block or finding shows before "All N spots" (the costliest first). */
export const SPOTS_SHOWN = 6;

/** A tone's class: green in range, amber off, red far off, grey not sure. */
export const TONE: Record<string, string | undefined> = {
  ok: styles.ok,
  off: styles.off,
  far: styles.far,
  few: styles.few,
};

/** The two hover lines: what the stat counts, where its target comes from. */
export function hoverOf(stat: CatalogueStat, words: AnalyticsStrings): string {
  const s = words.screen.stats;
  const from =
    stat.kind === "share" ? "share" : stat.kind === "coded" || stat.street === "showdown" ? "none" : stat.street === "preflop" ? "charts" : "solver";
  return [s.counts[stat.id] ?? statName(stat, words), s.targetFrom[from]].filter(Boolean).join("\n");
}

export function AllStatsControls({
  order,
  onOrder,
  show,
  onShow,
}: {
  order: AllStatsOrder;
  onOrder: (order: AllStatsOrder) => void;
  show: AllStatsShow;
  onShow: (show: AllStatsShow) => void;
}) {
  const s = useUiStrings().analytics.screen.stats;
  const chip = (on: boolean) => `chip-btn${on ? " is-active" : ""}`;
  return (
    <div className={styles.controls}>
      <div className={styles.seg} role="group" aria-label={s.order}>
        <button type="button" className={chip(order === "street")} aria-pressed={order === "street"} onClick={() => onOrder("street")}>
          {s.byStreet}
        </button>
        <button type="button" className={chip(order === "cost")} aria-pressed={order === "cost"} onClick={() => onOrder("cost")}>
          {s.byCost}
        </button>
      </div>
      <div className={styles.seg} role="group" aria-label={s.show}>
        <button type="button" className={chip(show === "all")} aria-pressed={show === "all"} onClick={() => onShow("all")}>
          {s.all}
        </button>
        <button type="button" className={chip(show === "off")} aria-pressed={show === "off"} onClick={() => onShow("off")}>
          {s.off}
        </button>
      </div>
    </div>
  );
}

export interface AllStatsProps {
  catalogue: Catalogue;
  /** The checker's result; null while it loads, on the Free plan, or with no checker. */
  result: CheckerResult | null;
  /** The player's coded statistics from the rollups, by catalogue id. */
  coded: Readonly<Record<string, CodedIn>>;
  order: AllStatsOrder;
  show: AllStatsShow;
  /** The surface's one-line Pro lock: targets, gaps, costs and spots held back. */
  lock?: ReactNode;
  loading?: boolean;
  error?: string | null;
  /** The filter sets groups the checker does not follow. */
  partial?: boolean;
  /** The surface filling the checker's rows: hands left (Step 12). */
  filling?: number | null;
  /** The Trainer's link for a query: a spot's "Practise ▸". */
  practiseHref?: ((query: string) => string) | undefined;
}

export function AllStats({
  catalogue,
  result,
  coded,
  order,
  show,
  lock,
  loading = false,
  error = null,
  partial = false,
  filling = null,
  practiseHref,
}: AllStatsProps) {
  const ui = useUiStrings();
  const words = ui.analytics;
  const s = words.screen.stats;
  const locked = lock !== undefined && lock !== null;
  const [open, setOpen] = useState<string | null>(null);
  const items = useMemo(() => allStatsItems(catalogue, locked ? null : result, coded, order, show), [catalogue, result, coded, order, show, locked]);

  if (!locked && result === null) {
    if (error !== null) return <p className={styles.quiet} role="alert">{s.error(error)}</p>;
    if (loading) return <RailLoader size="small" label={s.loading} showLabel centered />;
  }
  const rows = items.filter((item): item is AllStatsRow => item.kind === "stat");
  const nothing = rows.every((row) => row.player === null);
  const left = locked ? 0 : pendingOf(result, filling);

  return (
    <section className={styles.list} aria-label={words.screen.tabs.stats}>
      {locked ? lock : null}
      <PendingLine left={left} />
      {!locked && partial ? <p className={styles.quiet}>{s.partial}</p> : null}
      {show === "off" && rows.length === 0 ? (
        left > 0 ? null : <p className={styles.quiet}>{s.noneOff}</p>
      ) : nothing && show === "all" ? (
        left > 0 ? null : <p className={styles.quiet}>{s.empty}</p>
      ) : (
        <>
          <div className={styles.head} aria-hidden="true">
            <span>{s.heads.stat}</span>
            <span className={styles.end}>{s.heads.you}</span>
            <span>{s.heads.track}</span>
            <span className={styles.end}>{s.heads.target}</span>
            <span>{s.heads.gap}</span>
            <span className={styles.end}>{s.heads.times}</span>
            <span className={styles.end}>{words.screen.figures.per100(words.screen.figures.bb)}</span>
          </div>
          {items.map((item) =>
            item.kind === "street" ? (
              <div key={`street-${item.street}`} className={styles.street} role="presentation">
                {words.checker.streets[item.street] ?? item.street}
              </div>
            ) : (
              <Fragment key={item.stat.id}>
                <StatRow
                  row={item}
                  order={order}
                  open={!locked && open === item.stat.id}
                  locked={locked}
                  onToggle={() => setOpen(open === item.stat.id ? null : item.stat.id)}
                />
                {!locked && open === item.stat.id ? <StatSpots catalogue={catalogue} result={result} stat={item.stat} practiseHref={practiseHref} /> : null}
              </Fragment>
            ),
          )}
        </>
      )}
    </section>
  );
}

function StatRow({
  row,
  order,
  open,
  locked,
  onToggle,
}: {
  row: AllStatsRow;
  order: AllStatsOrder;
  open: boolean;
  locked: boolean;
  onToggle: () => void;
}) {
  const ui = useUiStrings();
  const words = ui.analytics;
  const s = words.screen.stats;
  const locale = ui.intlLocale;
  const { stat, checked } = row;
  const tone = TONE[row.tone] ?? "";
  const judged = !locked && checked !== null && !row.fromRollups;
  const name = order === "cost" ? statName(stat, words) : stat.label[words.lang];
  const cost = judged ? costIn(row.cost, locale) : null;
  // Not for "No target yet" (nothing analysed: the row says so already).
  const coverage = judged && checked.n > 0 && checked.coverage !== null && checked.coverage < 0.9 ? checked.coverage : null;
  const className = [styles.row, open ? styles.open : "", locked ? styles.still : ""].filter(Boolean).join(" ");
  const cells = (
    <>
      <span className={styles.name}>
        <b>{name}</b>
        {stat.sub ? <span>{stat.sub[words.lang]}</span> : null}
      </span>
      <span className={`${styles.you} ${tone}`}>{row.player === null ? "—" : rateIn(row.player, words, locale)}</span>
      <span className={styles.track}>
        {judged && row.track ? (
          <>
            <i className={styles.band} style={{ insetInlineStart: `${row.track.bandLeft}%`, inlineSize: `${row.track.bandWidth}%` }} />
            {row.track.dot !== null ? (
              <i className={`${styles.dot} ${tone || styles.none}`} style={{ insetInlineStart: `${row.track.dot}%` }} />
            ) : null}
          </>
        ) : null}
      </span>
      <span className={styles.target}>
        {judged && checked.bandLow !== null && checked.bandHigh !== null
          ? s.range(fixedIn(locale, 0)(checked.bandLow), fixedIn(locale, 0)(checked.bandHigh))
          : locked
            ? ""
            : "—"}
      </span>
      <span className={`${styles.gap} ${tone || styles.none}`}>
        {locked ? "" : judged ? gapText(stat, checked, words, locale) : words.checker.noTarget}
      </span>
      <span className={styles.times}>
        {row.n > 0 ? countIn(locale, row.n) : "—"}
        {coverage !== null ? <span>{s.analysed(words.checker.percent(fixedIn(locale, 0)(coverage * 100)))}</span> : null}
      </span>
      <span className={`${styles.cost} ${cost ? styles.loss : styles.nil}`}>{locked ? "" : (cost ?? "—")}</span>
    </>
  );
  if (locked) {
    return (
      <div className={className} title={hoverOf(stat, words)}>
        {cells}
      </div>
    );
  }
  return (
    <button type="button" className={className} aria-expanded={open} title={hoverOf(stat, words)} onClick={onToggle}>
      {cells}
    </button>
  );
}

/**
 * A stat's spots, open (All stats' row, a Streets block, an Overview plan
 * row): one line per spot - the spot, its decisions, you (in your tone) on
 * the band track, the target band, the cost and "Practise ▸", which opens
 * the Trainer on that spot alone (`drillQuery`). The fold / call / raise
 * split of each spot is the drill-down's ("All spots, sizes and hands").
 * Where the surface has the hands (`SpotHandsContext`), a click on a spot
 * opens its costliest decisions under it, one spot at a time, each hand
 * opening in the surface's replayer. A spot with too few decisions to say
 * anything on its own (the checker's `enough`) waits behind "N more spots
 * with too few hands", grey and without "Practise ▸". A share or a coded
 * stat says what it counts instead.
 */
export function StatSpots({
  catalogue,
  result,
  stat,
  className,
  limit,
  practiseHref,
}: {
  catalogue: Catalogue;
  result: CheckerResult | null;
  stat: CatalogueStat;
  /** The surroundings' look (the default: under an All stats row). */
  className?: string;
  /** Show the first (costliest) spots only, with a toggle for the rest. */
  limit?: number;
  /** The Trainer's link for a query; absent: no "Practise ▸". */
  practiseHref?: ((query: string) => string) | undefined;
}) {
  const ui = useUiStrings();
  const words = ui.analytics;
  const s = words.screen.stats;
  const lines = useMemo(() => spotLines(catalogue, result, stat.id), [catalogue, result, stat.id]);
  const [all, setAll] = useState(false);
  const [fewOpen, setFewOpen] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const box = className ?? styles.detail;
  if (stat.kind !== "rate") {
    return (
      <div className={box}>
        <p className={styles.how}>{hoverOf(stat, words).split("\n").join(" ")}</p>
      </div>
    );
  }
  const checked = result?.stats.find((entry) => entry.id === stat.id);
  const source = checked?.source ? (words.checker.source[checked.source] ?? s.target) : s.target;
  const enough = lines.filter((line) => line.row.enough);
  const few = lines.filter((line) => !line.row.enough);
  const row = (line: (typeof lines)[number], thin: boolean) => (
    <SpotRow
      key={line.row.key}
      catalogue={catalogue}
      stat={stat}
      row={line.row}
      thin={thin}
      side={line.row.direction ?? drillSide(checked ?? null)}
      open={open === line.row.key}
      onToggle={() => setOpen(open === line.row.key ? null : line.row.key)}
      practiseHref={thin ? undefined : practiseHref}
    />
  );
  return (
    <div className={box}>
      {lines.length === 0 ? (
        <p className={styles.how}>{s.noSpots}</p>
      ) : (
        <>
          <div className={styles.spotHead} aria-hidden="true">
            <span>{s.spots.spot}</span>
            <span className={styles.end}>{s.heads.times}</span>
            <span className={styles.end}>{s.spots.you}</span>
            <span />
            <span>{source}</span>
            <span className={styles.end}>{words.screen.figures.per100(words.screen.figures.bb)}</span>
            <span />
          </div>
          {enough.length === 0 ? <p className={`${styles.how} ${styles.noneEnough}`}>{s.noneEnough}</p> : null}
          {(limit === undefined || all ? enough : enough.slice(0, limit)).map((line) => row(line, false))}
          {fewOpen ? few.map((line) => row(line, true)) : null}
        </>
      )}
      <div className={styles.links}>
        {lines.length > 0 ? <DrillWayIn stat={stat} /> : null}
        {limit !== undefined && enough.length > limit ? (
          <button type="button" className={styles.link} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? s.fewerSpots : s.allSpots(countIn(ui.intlLocale, enough.length))}
          </button>
        ) : null}
        {few.length > 0 ? (
          <button type="button" className={`${styles.link} ${styles.fewLink}`} aria-expanded={fewOpen} onClick={() => setFewOpen(!fewOpen)}>
            {fewOpen ? s.hideFewSpots : s.fewSpots(countIn(ui.intlLocale, few.length), few.length)}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function SpotRow({
  catalogue,
  stat,
  row,
  thin,
  side,
  open,
  onToggle,
  practiseHref,
}: {
  catalogue: Catalogue;
  stat: CatalogueStat;
  row: CheckerRow;
  /** Too few decisions to say anything on its own: grey, listed apart. */
  thin: boolean;
  /** Which decisions are the leak's: too many of the stat's action (`high`) or too few. */
  side: "high" | "low";
  open: boolean;
  onToggle: () => void;
  practiseHref?: ((query: string) => string) | undefined;
}) {
  const ui = useUiStrings();
  const words = ui.analytics;
  const s = words.screen.stats;
  const locale = ui.intlLocale;
  const hands = useContext(SpotHandsContext);
  const name = spotName(row.key, words.spot);
  const uncovered = isUncovered(row);
  const tone = thin ? styles.few : (TONE[row.tone] ?? styles.none);
  const track = trackOf(row.bandLow, row.bandHigh, row.player);
  const cost = !thin && (isOff(row.tone) || row.tone === "few") ? costIn(row.cost, locale) : null;
  const figures = { player: row.player, target: row.target, cost: row.cost, tone: row.tone };
  const query = drillQuery(stat.id, row.key, null, [], figures);
  // The row opens to its hands where the surface has them (only a rate's decisions have a reference).
  const opens = hands !== null && stat.kind === "rate" && row.n > 0;
  // A click anywhere on the row but its links opens it; the name is the row's button for the keyboard.
  const onRow = (event: MouseEvent<HTMLDivElement>) => {
    if (!opens || (event.target as Element).closest("a")) return;
    if ((event.target as Element).closest("button") === null) onToggle();
  };
  const spotRow = (
    <div
      className={`${styles.spot}${thin ? ` ${styles.thin}` : ""}${opens ? ` ${styles.opens}` : ""}${open ? ` ${styles.isOpen}` : ""}`}
      onClick={onRow}
    >
      {opens ? (
        <button type="button" className={`${styles.spotName} ${styles.spotToggle}`} title={name} aria-expanded={open} onClick={onToggle}>
          {name}
        </button>
      ) : (
        <span className={styles.spotName} title={name}>
          {name}
        </span>
      )}
      <span className={styles.n}>{countIn(locale, uncovered ? row.opps : row.n)}</span>
      <span className={`${styles.you} ${tone}`}>{row.player === null ? "—" : rateIn(row.player, words, locale)}</span>
      <span className={styles.track}>
        {track ? (
          <>
            <i className={styles.band} style={{ insetInlineStart: `${track.bandLeft}%`, inlineSize: `${track.bandWidth}%` }} />
            {track.dot !== null ? <i className={`${styles.dot} ${tone}`} style={{ insetInlineStart: `${track.dot}%` }} /> : null}
          </>
        ) : null}
      </span>
      <span className={styles.target}>
        {row.bandLow !== null && row.bandHigh !== null
          ? s.range(fixedIn(locale, 0)(row.bandLow), fixedIn(locale, 0)(row.bandHigh))
          : uncovered
            ? words.checker.noTargetYet
            : "—"}
      </span>
      <span className={`${styles.cost} ${cost ? styles.loss : styles.nil}`}>{cost ?? "—"}</span>
      <span className={styles.spotGo}>
        {practiseHref ? (
          <a className={styles.link} href={practiseHref(query)}>
            {words.screen.overview.plan.practise}
          </a>
        ) : null}
      </span>
    </div>
  );
  if (!open || !hands) return spotRow;
  return (
    <>
      {spotRow}
      <div className={styles.spotHands}>
        <HandList
          stat={stat}
          spot={row.key}
          size={null}
          side={side}
          catalogue={catalogue}
          examples={hands.examples}
          examplesKey={hands.examplesKey}
          renderHandLink={hands.renderHandLink}
          wrapHands={hands.wrapHands}
          practiseHref={practiseHref}
          figures={figures}
        />
      </div>
    </>
  );
}

/**
 * A fold / call / raise bar (or one action and the rest): each part as wide
 * as its share, its number inside from 9% up; the target's is fainter
 * (`reference`). Empty without parts.
 */
export function ActionBar({
  parts,
  who,
  bet = false,
  reference = false,
}: {
  parts: BarPart[] | null;
  /** Whose bar, for assistive technology: "You", "Solver". */
  who: string;
  /** The rest of a bet's bar is a check. */
  bet?: boolean;
  reference?: boolean;
}) {
  const ui = useUiStrings();
  const words = ui.analytics;
  const s = words.screen.stats;
  const locale = ui.intlLocale;
  if (!parts) return <span className={styles.fcr} />;
  const label = (part: BarPart) =>
    part.action === "rest" ? (bet ? s.bars.check : s.bars.other) : s.bars[part.action as Exclude<BarAction, "rest">];
  return (
    <span
      className={`${styles.fcr}${reference ? ` ${styles.ref}` : ""}`}
      role="img"
      aria-label={s.barLabel(who, parts.map((part) => `${label(part)} ${rateIn(part.value, words, locale)}`).join(", "))}
    >
      {parts.map((part, index) => (
        <i key={index} className={styles[part.action]} style={{ inlineSize: `${part.value}%` }}>
          {part.value >= 9 && part.action !== "rest" ? fixedIn(locale, 0)(part.value) : ""}
        </i>
      ))}
    </span>
  );
}
