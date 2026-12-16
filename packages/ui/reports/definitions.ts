/**
 * The statistics' rows and values as the Reports screen lists them: the
 * definitions (`config/stats/`, R2.4, and on the desktop the user's own,
 * R2.10) matched to a `Shown` list. Moved from the desktop app
 * (`app/src/lib/useStatDefinitions.ts`, which re-exports them, R4.5c).
 */
import type { Shown, StatDefinition, StatText } from "../model/stats";
import type { StatPick } from "../hands/filter";
import type { StatTableRow } from "../stats/StatTable";

/** A definition's words in the reader's language (`StatText` has `en` and `hr`). */
export type TextLocale = keyof StatText;

/** The `StatText` key for a BCP 47 tag (`hr-HR` -> `hr`; anything else English). */
export function textLocale(intlLocale: string): TextLocale {
  return intlLocale.toLowerCase().startsWith("hr") ? "hr" : "en";
}

/**
 * `StatTable` rows: every definition `keep` keeps that has a value, in the
 * definitions' order. `stats` is in the definitions' order, or - with `ids`,
 * the definition id of each of `stats` - matched by id.
 */
export function statRows(
  definitions: readonly StatDefinition[],
  stats: readonly Shown[],
  locale: TextLocale,
  keep: (definition: StatDefinition) => boolean = () => true,
  ids?: readonly string[],
): StatTableRow[] {
  const rows: StatTableRow[] = [];
  definitions.forEach((definition, index) => {
    const shown = ids ? stats[ids.indexOf(definition.id)] : stats[index];
    if (shown && keep(definition)) {
      rows.push({
        id: definition.id,
        label: definition.name[locale],
        description: definition.description[locale],
        definition,
        unit: definition.format.unit,
        shown,
      });
    }
  });
  return rows;
}

/** The value of definition `id` in a list in `definitions`' order, or - with `ids` - matched by id. */
export function shownOf(
  definitions: readonly StatDefinition[],
  stats: readonly Shown[],
  id: string,
  ids?: readonly string[],
): { definition: StatDefinition; shown: Shown } | null {
  const index = definitions.findIndex((definition) => definition.id === id);
  const shown = index < 0 ? undefined : ids ? stats[ids.indexOf(id)] : stats[index];
  const definition = definitions[index];
  return shown && definition ? { definition, shown } : null;
}

const NAME = "[a-z][a-z0-9_]*";
/** One input or a `sum(...)` of them, as a formula writes them. */
const TERMS = `(${NAME}|sum\\(\\s*${NAME}(?:\\s*,\\s*${NAME})*\\s*\\))`;
const PERCENT = new RegExp(`^pct\\(\\s*${TERMS}\\s*,\\s*${TERMS}\\s*\\)$`);
const SUM = new RegExp(`^sum\\(\\s*${NAME}(?:\\s*,\\s*${NAME})*\\s*\\)$`);

function termNames(terms: string): string[] {
  const inner = /^sum\((.*)\)$/s.exec(terms.trim());
  return (inner ? inner[1] ?? "" : terms).split(",").map((name) => name.trim()).filter((name) => name !== "");
}

/**
 * The hands behind a statistic's number, as a filter can ask for them
 * (2026-12-15, Reports' cells): a `pct(taken, chance)` has its chance's
 * counters (the sample a cell shows) and its taking's; a ratio whose sample
 * is a `sum(...)` of counters (AF) has that sample and no taking. Anything
 * else (the results in money, bb/100) has none: `null`.
 */
export function statPickOf(definition: StatDefinition, locale: TextLocale): StatPick | null {
  const label = definition.label[locale] || definition.id;
  const percent = PERCENT.exec(definition.formula.trim());
  if (percent) {
    return { id: definition.id, label, chance: termNames(percent[2] ?? ""), taken: termNames(percent[1] ?? ""), took: false };
  }
  const of = definition.sample.of?.trim();
  if (of !== undefined && SUM.test(of)) {
    return { id: definition.id, label, chance: termNames(of), taken: null, took: false };
  }
  return null;
}
