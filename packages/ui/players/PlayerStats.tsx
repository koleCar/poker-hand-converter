/**
 * An opponent's statistics as matrices (the Players redesign, after Hand2Note's
 * statistics dashboard): cards with the numbers read first, then preflop, the
 * steal and the blinds, and showdown by position class (Total, EP, MP, CO,
 * BTN, SB, BB) and postflop by street (Flop, Turn, River).
 *
 * A cell is a definition's `Shown` as the store computed it - this lays them
 * out and divides nothing: the value at its reliability's opacity, a thin
 * sample's size beside it, the sample and interval in its tooltip, its tone's
 * colour. A cell with no definition yet ("planned") is drawn as a dash and its
 * row dimmed: the layout shows where the statistic goes before the engine
 * counts it. A cell that does not apply (a big blind's open raise) is empty.
 *
 * With `onPick` a value is a button (as Reports' cells are, `ReportStats.tsx`)
 * that opens the player's own hands behind it: those where they took it (a
 * VPIP's are the hands they played), at the column's seats. A ratio (AF) has
 * no taking and opens its sample; the win rate has no hands of its own.
 */
import { useUiStrings } from "../i18n";
import type { Shown, StatDefinition } from "../model/stats";
import { shownOf, statPickOf, textLocale } from "../reports/definitions";
import { countIn } from "../stats/format";
import { StatCards, type CardPick } from "../stats/StatCards";
import { useStatTip } from "../stats/StatTip";
import { decimalMark, shownText } from "../stats/StatValue";
import { CLASS_POSITIONS, POSITION_CLASSES, type PlayerProfile as Profile, type ProfilePick } from "./model";
import styles from "../stats/StatMatrix.module.css";

type RowKey = keyof ReturnType<typeof useUiStrings>["players"]["profile"]["rows"];
type Position = (typeof POSITION_CLASSES)[number];

/** A statistic's id, `PLANNED` (no definition yet) or `null` (does not apply). */
const PLANNED = "planned";
type Cell = string | null;

interface PositionRow {
  label: RowKey;
  /** The definition, or `PLANNED`. */
  id: string;
  /** The positions it applies to (all when absent); the total always. */
  only?: readonly Position[];
}

interface StreetRow {
  label: RowKey;
  /** All streets, flop, turn, river. */
  cells: readonly [Cell, Cell, Cell, Cell];
}

const OPENERS: readonly Position[] = ["EP", "MP", "CO", "BTN", "SB"];
const STEALERS: readonly Position[] = ["CO", "BTN", "SB"];
const BLINDS: readonly Position[] = ["SB", "BB"];

const PREFLOP: readonly PositionRow[] = [
  { label: "vpip", id: "vpip" },
  { label: "pfr", id: "pfr" },
  { label: "rfi", id: "rfi", only: OPENERS },
  { label: "limp", id: "limp", only: OPENERS },
  { label: "limpFold", id: PLANNED, only: OPENERS },
  { label: "iso", id: "iso" },
  { label: "coldCall", id: "cold_call" },
  { label: "threeBet", id: "three_bet" },
  { label: "foldTo3Bet", id: "fold_to_three_bet" },
  { label: "call3Bet", id: "call_three_bet" },
  { label: "fourBet", id: "four_bet" },
  { label: "foldTo4Bet", id: "fold_to_four_bet" },
  { label: "fiveBet", id: "five_bet" },
  { label: "squeeze", id: "squeeze" },
];

const STEAL: readonly PositionRow[] = [
  { label: "steal", id: "steal", only: STEALERS },
  { label: "stealFoldTo3Bet", id: PLANNED, only: STEALERS },
  { label: "foldToSteal", id: "fold_to_steal", only: BLINDS },
  { label: "callSteal", id: "call_steal", only: BLINDS },
  { label: "threeBetSteal", id: "three_bet_vs_steal", only: BLINDS },
];

const SHOWDOWN: readonly PositionRow[] = [
  { label: "sawFlop", id: "saw_flop" },
  { label: "wwsf", id: "wwsf" },
  { label: "wtsd", id: "wtsd" },
  { label: "wsd", id: "wsd" },
  { label: "winRate", id: "bb_per_100" },
];

const POSTFLOP: readonly StreetRow[] = [
  { label: "cbet", cells: [null, "cbet_flop", "cbet_turn", "cbet_river"] },
  { label: "cbet3Bet", cells: [null, PLANNED, PLANNED, PLANNED] },
  { label: "foldToCbet", cells: [null, "fold_to_cbet_flop", "fold_to_cbet_turn", "fold_to_cbet_river"] },
  { label: "raiseCbet", cells: [null, "raise_cbet_flop", "raise_cbet_turn", "raise_cbet_river"] },
  { label: "donk", cells: [null, "donk_flop", "donk_turn", "donk_river"] },
  { label: "checkRaise", cells: [null, "check_raise_flop", "check_raise_turn", "check_raise_river"] },
  { label: "betVsMissed", cells: [null, null, PLANNED, PLANNED] },
  { label: "af", cells: ["aggression_factor", "aggression_factor_flop", "aggression_factor_turn", "aggression_factor_river"] },
  { label: "afq", cells: ["aggression_frequency", "aggression_frequency_flop", "aggression_frequency_turn", "aggression_frequency_river"] },
];

/** The cards over the matrices (the Live tiles' look): the numbers a reader looks for first. */
const KEY_STATS = ["vpip", "pfr", "three_bet", "fold_to_three_bet", "cbet_flop", "aggression_factor", "wtsd", "wsd", "bb_per_100"];

type Lookup = (id: string, stats: readonly Shown[]) => { definition: StatDefinition; shown: Shown } | null;

/** What a click on a value opens; `null` when it has no hands to open. */
export function profilePick(
  definition: StatDefinition,
  shown: Shown,
  position: Position | null,
  text: ReturnType<typeof textLocale>,
): ProfilePick | null {
  if (shown.sample === null || shown.sample <= 0) return null;
  const positions = position === null ? [] : CLASS_POSITIONS[position];
  if (definition.id === "hands") return position === null ? null : { stat: null, positions };
  const stat = statPickOf(definition, text);
  return stat === null ? null : { stat: { ...stat, took: stat.taken !== null }, positions };
}

export function PlayerStats({
  profile,
  definitions,
  onPick,
}: {
  profile: Profile;
  definitions: readonly StatDefinition[];
  /** Values open the player's hands behind them when clicked; absent, plain values. */
  onPick?: (pick: ProfilePick) => void;
}) {
  const all = useUiStrings();
  const t = all.players.profile;
  const locale = all.intlLocale;
  const count = countIn(locale);
  const mark = decimalMark(locale);
  const lookup: Lookup = (id, stats) => shownOf(definitions, stats, id);
  const text = textLocale(locale);
  const tip = useStatTip();
  /** A value's click: the player's hands behind it. */
  const pickOf = (definition: StatDefinition, shown: Shown, position: Position | null = null): CardPick | null => {
    const pick = onPick ? profilePick(definition, shown, position, text) : null;
    if (!onPick || !pick) return null;
    return { hint: pick.stat?.took ? t.openTaken : t.openHands, open: () => onPick(pick) };
  };

  const columns = profile.positionStats ?? [];
  const byPosition = new Map(columns.map((column) => [column.key, column.stats]));
  const positions = POSITION_CLASSES.filter((position) => byPosition.has(position));

  /** A cell; `context` is its position, after the name in the hover box. */
  const value = (id: string | null, stats: readonly Shown[] | undefined, key: string, context?: Position) => {
    if (id === null || stats === undefined) return <td key={key} className={styles.matrixEmpty} />;
    if (id === PLANNED) {
      return (
        <td key={key} className={styles.matrixPlanned} title={t.planned}>
          –
        </td>
      );
    }
    const found = lookup(id, stats);
    if (found === null) return <td key={key} className={styles.matrixEmpty} />;
    const { definition, shown } = found;
    const thin = shown.reliability.level !== "ok" && shown.sample !== null && shown.sample > 0;
    const pick = pickOf(definition, shown, context);
    const body = (
      <>
        <span style={{ opacity: shown.reliability.opacity }}>{shownText(shown, definition.format.unit, mark, count)}</span>
        {thin ? <sub className={styles.matrixSample}>{count(shown.sample ?? 0)}</sub> : null}
      </>
    );
    return (
      <td key={key} data-tone={shown.tone ?? undefined} {...tip.on({ definition, shown, context, filters: pick?.hint })}>
        {pick ? (
          <button type="button" className={styles.matrixPick} onClick={pick.open}>
            {body}
          </button>
        ) : (
          body
        )}
      </td>
    );
  };

  const positionTable = (caption: string, rows: readonly PositionRow[], withHands: boolean) => (
    <table className={styles.matrix}>
      <caption className={styles.matrixCaption}>{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className={styles.matrixLabel}>
            <span className={styles.visuallyHidden}>{t.stat}</span>
          </th>
          <th scope="col">{t.total}</th>
          {positions.map((position) => (
            <th scope="col" key={position}>
              {position}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {withHands ? (
          <tr className={styles.matrixHands}>
            <th scope="row" className={styles.matrixLabel}>
              {t.rows.hands}
            </th>
            {value("hands", profile.stats, "total")}
            {positions.map((position) => value("hands", byPosition.get(position), position, position))}
          </tr>
        ) : null}
        {rows.map((row) => (
          <tr key={row.label} className={row.id === PLANNED ? styles.matrixPlannedRow : undefined}>
            <th
              scope="row"
              className={styles.matrixLabel}
              {...(row.id === PLANNED ? { title: t.planned } : tip.on({ definition: definitionOf(row.id) }))}
            >
              {t.rows[row.label]}
            </th>
            {value(row.id, profile.stats, "total")}
            {positions.map((position) =>
              value(
                row.only && !row.only.includes(position) ? null : row.id,
                byPosition.get(position),
                position,
                position,
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );

  function definitionOf(id: string): StatDefinition | undefined {
    return definitions.find((entry) => entry.id === id);
  }

  const streets = [t.streets.all, t.streets.flop, t.streets.turn, t.streets.river];

  return (
    <div className={styles.statsBlock}>
      <StatCards ids={KEY_STATS} stats={profile.stats} definitions={definitions} pickOf={pickOf} />

      <div className={styles.matrices}>
        <div className={styles.matrixColumn}>
          {positionTable(t.sections.preflop, PREFLOP, true)}
          {positionTable(t.sections.steal, STEAL, false)}
        </div>
        <div className={styles.matrixColumn}>
          <table className={styles.matrix}>
            <caption className={styles.matrixCaption}>{t.sections.postflop}</caption>
            <thead>
              <tr>
                <th scope="col" className={styles.matrixLabel}>
                  <span className={styles.visuallyHidden}>{t.stat}</span>
                </th>
                {streets.map((street) => (
                  <th scope="col" key={street}>
                    {street}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {POSTFLOP.map((row) => (
                <tr
                  key={row.label}
                  className={row.cells.every((cell) => cell === null || cell === PLANNED) ? styles.matrixPlannedRow : undefined}
                >
                  <th scope="row" className={styles.matrixLabel}>
                    {t.rows[row.label]}
                  </th>
                  {row.cells.map((cell, index) => value(cell, profile.stats, String(index)))}
                </tr>
              ))}
            </tbody>
          </table>
          {positionTable(t.sections.showdown, SHOWDOWN, false)}
        </div>
      </div>
      {tip.layer}
    </div>
  );
}
