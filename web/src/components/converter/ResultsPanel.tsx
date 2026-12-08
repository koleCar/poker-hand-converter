/**
 * Everything that came out of a conversion.
 *
 * Three levels, in the order people actually look at them: the headline numbers
 * and the download buttons, then a row per uploaded file, then the individual
 * hands. The hand list is the part that did not exist before and is the whole
 * point of the page — every row can be opened in the replayer, which is the one
 * link between the two halves of this app.
 */

import Link from "next/link";
import { memo, useMemo, useState } from "react";
import { useDict, useLocale } from "../../lib/i18n/client";
import { INTL_LOCALE } from "../../lib/i18n/dictionaries";
import { toStandardTextFile } from "../../lib/phf";
import type { PhfHand } from "../../lib/phf/types";
import { downloadText, outputFileName } from "./handoff";
import { toHandRow } from "./handSummary";
import { describeProblem, formatBytes, formatCount } from "./inputs";
import type { SaveState, SourceResult } from "./types";
import { Dismissible } from "@rail/ui/notice/Dismissible";

/** Hands shown before the "show more" button; a page of 6 000 rows helps nobody. */
const HAND_PAGE = 30;

/**
 * File rows rendered. A desktop export is tens of thousands of files (R4.2);
 * the counts above the list cover all of them, the list shows the first.
 */
const SOURCE_ROWS = 200;

/**
 * One row of the converted-hand list.
 *
 * Memoized because the list is rendered live while hands are still streaming
 * in: a row that is already on screen never changes, so re-reconciling all
 * thirty of them eight times a second is work with no output. `toHandRow` runs
 * inside the memo for the same reason.
 */
const HandRowItem = memo(function HandRowItem({
  hand,
  onPreview,
  onOpenInReplayer,
}: {
  hand: PhfHand;
  onPreview(hand: PhfHand): void;
  onOpenInReplayer(hand: PhfHand): void;
}) {
  const t = useDict().converter.results;
  const row = toHandRow(hand);
  return (
    <li className="conv-hand">
      <div className="conv-hand__info">
        <div className="conv-hand__line">
          <span className="conv-hand__stakes">{row.stakes}</span>
          {row.heroCards.length ? (
            <span className="conv-hand__cards">{row.heroCards.join(" ")}</span>
          ) : null}
          {row.board.length ? <span className="conv-hand__board">{row.board.join(" ")}</span> : null}
        </div>
        <div className="conv-hand__meta">
          <span>#{row.handId}</span>
          {row.table ? <span>{row.table}</span> : null}
          <span>{t.players(row.seats)}</span>
          <span>{t.pot(row.pot)}</span>
          {row.heroNet ? (
            <span className={`conv-hand__net is-${row.netDirection}`}>{row.heroNet}</span>
          ) : null}
        </div>
      </div>
      <div className="conv-hand__actions">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => onPreview(hand)}>
          {t.preview}
        </button>
        <button type="button" className="btn btn--sm" onClick={() => onOpenInReplayer(hand)}>
          {t.replay}
        </button>
      </div>
    </li>
  );
});

/**
 * Chip-sized site name.
 *
 * A few parsers cover several skins and carry the whole list in their name —
 * "Chico Network (BetOnline / PayNoRake / ActionPoker / Gear Poker)" is 62
 * characters and blows out a 390px row. The parenthesis is where the brand
 * ends and the skin list begins, so the chip shows the brand and the full
 * name stays on the element's `title`.
 */
function shortSiteName(name: string): string {
  const cut = name.indexOf(" (");
  return cut > 0 ? name.slice(0, cut) : name;
}

interface ResultsPanelProps {
  sources: SourceResult[];
  saveState: SaveState;
  dbConfigured: boolean;
  autoSave: boolean;
  /** Retry after a save error, so a failed write never costs the conversion. */
  onRetrySave(): void;
  onPreview(hand: PhfHand): void;
  onOpenInReplayer(hand: PhfHand): void;
  siteLabel(siteId: string | null): string;
  /** True while batches are still arriving; the panel renders live. */
  converting: boolean;
  /** (R6.4) A plan cap stopped the save: the link to Pro beside the message. */
  upgrade?: { href: string; label: string } | null;
}

export function ResultsPanel({
  sources,
  saveState,
  dbConfigured,
  autoSave,
  onRetrySave,
  onPreview,
  onOpenInReplayer,
  siteLabel,
  converting,
  upgrade = null,
}: ResultsPanelProps) {
  const en = useDict();
  const t = en.converter.results;
  const locale = INTL_LOCALE[useLocale()];
  const count = (value: number) => formatCount(value, locale);
  const [visible, setVisible] = useState(HAND_PAGE);
  const [openSource, setOpenSource] = useState<string | null>(null);

  // Counted, not measured from the kept hands: past a few tens of thousands of
  // hands the tab keeps only the first ones (R4.2), the counts stay exact.
  const totals = useMemo(() => {
    const bySite = new Map<string, number>();
    let hands = 0;
    let kept = 0;
    let failures = 0;
    let filesWithHands = 0;
    let truncated = false;
    for (const source of sources) {
      hands += source.handCount;
      kept += source.hands.length;
      failures += source.failureCount;
      truncated ||= source.truncated;
      if (source.handCount > 0) {
        filesWithHands += 1;
        if (source.siteId) {
          bySite.set(source.siteId, (bySite.get(source.siteId) ?? 0) + source.handCount);
        }
      }
    }
    return {
      hands,
      kept,
      failures,
      filesWithHands,
      truncated,
      sites: [...bySite.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [sources]);

  // Only the rows actually on screen are materialised.
  //
  // This memo re-runs on every streamed batch, and flattening 6 000 hands into
  // 6 000 wrapper objects twenty times over is pure garbage for a list that
  // never shows more than a few dozen rows. In upload order, so "the first hand
  // of the first file" is the first row — which is what someone checking the
  // output expects to see.
  //
  // The row key carries the source id and the position, not the hand key:
  // uploading the same session twice, or a zip holding a file you already
  // dropped, legitimately produces the same hand twice and React needs to tell
  // the two rows apart. Deduping happens at save time, where it belongs; the
  // results list shows the user exactly what they gave us.
  const visibleHands = useMemo(() => {
    const rows: Array<{ hand: PhfHand; key: string }> = [];
    for (const source of sources) {
      for (let index = 0; index < source.hands.length; index += 1) {
        if (rows.length >= visible) {
          return rows;
        }
        rows.push({ hand: source.hands[index], key: `${source.id}:${index}` });
      }
    }
    return rows;
  }, [sources, visible]);

  function downloadAll() {
    // Built here rather than held in a memo: the combined file is wanted once,
    // at the end, and keeping a second copy of every hand around for the whole
    // session to save 80 ms at click time is a bad trade.
    const allHands = sources.flatMap((source) => source.hands);
    if (allHands.length === 0) {
      return;
    }
    // Local date, not `toISOString()`: a user converting at 00:30 in Berlin
    // would otherwise get yesterday's date on the file.
    const now = new Date();
    const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
      now.getDate(),
    ).padStart(2, "0")}`;
    downloadText(t.downloadAllName(stamp, allHands.length), toStandardTextFile(allHands));
  }

  const savedLine = (() => {
    // Nothing is claimed about saving until the conversion is over; the save
    // has not started yet and a line that says so is just noise on top of the
    // progress bar sitting directly above.
    if (converting) {
      return null;
    }
    if (!dbConfigured) {
      return t.savingOffBuild;
    }
    if (!autoSave) {
      return t.savingSwitchedOff;
    }
    switch (saveState.status) {
      case "saving":
        return t.savingProgress(saveState.done, saveState.total);
      case "done":
        return t.savedLine(saveState.inserted, saveState.duplicates, saveState.aof);
      case "error":
        return t.saveError;
      default:
        return null;
    }
  })();

  // A run the user stopped still shows its partial output, so the heading has
  // to say that the number is partial — otherwise a cancelled 6 000-hand job
  // reads exactly like a finished 1 158-hand one.
  const stopped = sources.some((source) => source.status === "cancelled");

  return (
    <section className="card conv-results rail-enter">
      <header className="card__head conv-results__head">
        <div>
          <h3>{t.heading(totals.hands, stopped)}</h3>
          {savedLine ? <p className="muted">{savedLine}</p> : null}
        </div>
        <div className="conv-results__head-actions">
          {/* Disabled mid-run so nobody walks away with half a file by
              accident. Stopping the run re-enables it, which is the honest way
              to get partial output. */}
          <button
            type="button"
            className="btn btn--primary"
            onClick={downloadAll}
            disabled={!totals.hands || converting || totals.truncated}
          >
            {t.downloadAll}
          </button>
        </div>
      </header>

      {totals.truncated ? (
        <Dismissible className="notice notice--info conv-results__save-error">
          <span>{t.notAllKept(totals.kept)}</span>
        </Dismissible>
      ) : null}

      {saveState.status === "error" ? (
        <Dismissible className="notice notice--warn conv-results__save-error">
          <span>{saveState.errors[0] ?? t.writeRefused}</span>
          {upgrade ? (
            <Link href={upgrade.href} className="btn btn--sm">
              {upgrade.label}
            </Link>
          ) : null}
          <button type="button" className="btn btn--ghost btn--sm" onClick={onRetrySave}>
            {t.retrySave}
          </button>
        </Dismissible>
      ) : null}

      <div className="conv-stats">
        <div className="conv-stat">
          <span className="conv-stat__value">{count(totals.hands)}</span>
          <span className="conv-stat__label">{t.statHands(totals.hands)}</span>
        </div>
        <div className="conv-stat">
          <span className="conv-stat__value">{count(totals.filesWithHands)}</span>
          <span className="conv-stat__label">{t.statFiles(sources.length)}</span>
        </div>
        {/* An All-in or Fold file saves nothing to the library: no "0 saved". */}
        {dbConfigured && autoSave && !converting && (saveState.inserted > 0 || saveState.aof === 0) ? (
          <div className="conv-stat conv-stat--good">
            <span className="conv-stat__value">{count(saveState.inserted)}</span>
            <span className="conv-stat__label">{t.statSaved}</span>
          </div>
        ) : null}
        {dbConfigured && autoSave && !converting && saveState.aof > 0 ? (
          <div className="conv-stat conv-stat--good">
            <span className="conv-stat__value">{count(saveState.aof)}</span>
            <span className="conv-stat__label">{t.statAof}</span>
          </div>
        ) : null}
        {/* Re-uploading a session you already imported is normal, and a lone
            "0 saved" tile reads like something broke until you see why. */}
        {dbConfigured && autoSave && !converting && saveState.duplicates > 0 ? (
          <div className="conv-stat">
            <span className="conv-stat__value">{count(saveState.duplicates)}</span>
            <span className="conv-stat__label">{t.statDuplicates}</span>
          </div>
        ) : null}
        {totals.failures ? (
          <div className="conv-stat conv-stat--warn">
            <span className="conv-stat__value">{count(totals.failures)}</span>
            <span className="conv-stat__label">{t.statFailed}</span>
          </div>
        ) : null}
      </div>

      {totals.sites.length > 0 ? (
        <div className="conv-sites" aria-label={t.sitesDetected}>
          {totals.sites.map(([siteId, hands]) => {
            const full = siteLabel(siteId);
            return (
              <span key={siteId} className="conv-chip conv-chip--site" title={full}>
                <span className="conv-chip__text">{shortSiteName(full)}</span>
                <em>{count(hands)}</em>
              </span>
            );
          })}
        </div>
      ) : null}

      {/* Per file. A table would be unreadable at 390px, so each file is a row
          that wraps into a block instead of scrolling sideways. */}
      <ul className="conv-source-list rail-stagger">
        {sources.slice(0, SOURCE_ROWS).map((source) => {
          const isOpen = openSource === source.id;
          const tone = source.problem
            ? "bad"
            : source.handCount === 0
              ? "warn"
              : source.failureCount
                ? "mixed"
                : "ok";
          return (
            <li key={source.id} className={`conv-source is-${tone}`}>
              <div className="conv-source__main">
                <div className="conv-source__name" title={source.name}>
                  <span className={`conv-dot conv-dot--${tone}`} aria-hidden="true" />
                  <span className="conv-source__text">{source.name}</span>
                </div>
                <div className="conv-source__tags">
                  {source.problem ? (
                    <span className="conv-chip conv-chip--bad">
                      {describeProblem(source.problem, en.converter.problems, locale)}
                    </span>
                  ) : (
                    <>
                      <span className="conv-chip" title={siteLabel(source.siteId)}>
                        <span className="conv-chip__text">
                          {shortSiteName(siteLabel(source.siteId))}
                        </span>
                      </span>
                      <span
                        className={`conv-chip ${source.handCount ? "conv-chip--good" : ""}`}
                      >
                        {t.handsChip(source.handCount)}
                      </span>
                      {source.failureCount ? (
                        <span className="conv-chip conv-chip--warn">
                          {t.skippedChip(source.failureCount)}
                        </span>
                      ) : null}
                      {source.status === "cancelled" ? (
                        <span className="conv-chip conv-chip--warn">{t.stopped}</span>
                      ) : null}
                      <span className="conv-chip conv-chip--quiet">{formatBytes(source.bytes, locale)}</span>
                      {source.encoding !== "UTF-8" ? (
                        <span className="conv-chip conv-chip--quiet">{source.encoding}</span>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
              <div className="conv-source__actions">
                {source.hands.length && !source.truncated ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() =>
                      downloadText(
                        outputFileName(source.name, t.fileSuffix, t.fileStemFallback),
                        toStandardTextFile(source.hands),
                      )
                    }
                  >
                    {t.download}
                  </button>
                ) : null}
                {source.failures.length ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    aria-expanded={isOpen}
                    onClick={() => setOpenSource(isOpen ? null : source.id)}
                  >
                    {isOpen ? t.hideDetail : t.detail}
                  </button>
                ) : null}
              </div>
              {isOpen ? (
                <ul className="conv-source__detail">
                  {source.failures.slice(0, 20).map((failure, index) => (
                    <li key={`${failure.fingerprint}-${index}`}>
                      <code>{failure.reason}</code> {failure.message}
                    </li>
                  ))}
                  {source.failures.length > 20 ? (
                    <li className="muted">
                      {t.moreFailures(source.failures.length - 20)}
                    </li>
                  ) : null}
                </ul>
              ) : null}
            </li>
          );
        })}
        {sources.length > SOURCE_ROWS ? (
          <li className="conv-source muted">{t.moreFiles(sources.length - SOURCE_ROWS)}</li>
        ) : null}
      </ul>

      {totals.hands > 0 ? (
        <div className="conv-hands">
          <h4 className="conv-hands__title">{t.convertedHands}</h4>
          <ul className="conv-hand-list rail-stagger">
            {visibleHands.map(({ hand, key }) => (
              <HandRowItem
                key={key}
                hand={hand}
                onPreview={onPreview}
                onOpenInReplayer={onOpenInReplayer}
              />
            ))}
          </ul>
          {visible < totals.kept ? (
            <button
              type="button"
              className="btn btn--ghost conv-hands__more"
              onClick={() => setVisible((count) => count + HAND_PAGE * 3)}
            >
              {t.showMore(totals.kept - visible)}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
