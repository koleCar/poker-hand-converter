/**
 * Players (guideline §6 "Igrači": an opponent's profile, notes and colour
 * tags; R2.7c), on both surfaces (R4.5c). The opponents of rooms that print
 * real screen names, most hands together first, searched by the start of a
 * name; beside the list the chosen opponent's profile (`PlayerProfile.tsx`):
 * their statistics, their rows by position and stake, your result against
 * them, the user's words, and "hands with this player" into Hands.
 *
 * One game kind at a time, never both (the owner's rule, 2026-11-04): the
 * Cash / Tournaments toggle, opening on the kind with more hands - tournament
 * chips and cash do not add up to one result, as on Hands and Reports. A
 * surface that keeps the kind itself (the desktop's sidebar) passes it as
 * `kind`: the list and the profile hold to it and have no switch.
 *
 * Who is listed is the surface's store's rule (docs/DATABASE.md "Player
 * identity and anonymized rooms"): a positional room's seat labels never, an
 * opaque room's session tokens counted but not listed. The result is in big
 * blinds.
 *
 * The desktop app's screen (R2.7c, `app/src/screens/Players.tsx` before
 * R4.5c), lifted out of it: the open player and where it lives (the app's
 * route, the web's page state), the notices, the empty text, the states'
 * look and "hands with this player" are the surface's; what the surface does
 * not keep (`PlayersSource.features`: the web has no colours or labels) the
 * screen leaves out.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import filterStyles from "../hands/FilterBar.module.css";
import { countIn } from "../hands/format";
import toggleStyles from "../hands/KindToggle.module.css";
import type { FacetCount, PlayerRef } from "../hands/model";
import { Popover } from "../hands/Popover";
import { useUiStrings } from "../i18n";
import { RailLoader } from "../loader/RailLoader";
import type { Definition } from "../reports/model";
import {
  PLAYER_COLOURS,
  nextPlayerSort,
  playerKey,
  reasonText,
  SHOWN_KINDS,
  type GameKind,
  type PlayerList,
  type PlayerQuery,
  type PlayerSite,
  type PlayersSource,
  type ProfilePick,
  type ShownKind,
} from "./model";
import { PlayerProfile } from "./PlayerProfile";
import { PlayerTable } from "./PlayerTable";
import styles from "./Players.module.css";

/** Rows asked for at first, and added by "show more" (the stores' cap is 500). */
const PAGE = 200;
const MAX_ROWS = 500;
/** Typing pauses this long before the store is asked. */
const SEARCH_DEBOUNCE_MS = 120;
/** At most once per this many ms after an import. */
const ARRIVAL_THROTTLE_MS = 2000;
/**
 * The hidden-names notice is shown once (the owner's rule, 2026-11-18): the
 * first time it appears it is marked seen here, it stays until the user
 * closes it or leaves, and it does not come back on later visits.
 */
const HIDDEN_NOTICE_KEY = "rail.players.hiddenNoticeSeen";

function hiddenNoticeSeen(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(HIDDEN_NOTICE_KEY) === "1";
  } catch {
    return false;
  }
}

function markHiddenNoticeSeen(): void {
  try {
    window.localStorage.setItem(HIDDEN_NOTICE_KEY, "1");
  } catch {
    // Private mode / disabled storage: the notice simply shows again next time.
  }
}

type Query = Required<Omit<PlayerQuery, "limit" | "kind">> & { kind: ShownKind | null };

/** The query, kept while the surface runs (leaving Players and coming back keeps it). */
let lastQuery: Query = {
  search: "",
  site: null,
  kind: null,
  colours: [],
  labels: [],
  noted: null,
  sort: null,
};

export interface PlayersScreenProps {
  source: PlayersSource;
  /** The definitions the profile's statistics are matched to; `null` while they load. */
  definitions: readonly Definition[] | null;
  /** The open player (the app's route, the web's page state). */
  selected: PlayerRef | null;
  onSelect: (player: PlayerRef | null) => void;
  /** The kind of game the surface shows, chosen elsewhere (the desktop's sidebar); none: the screen's own switch. */
  kind?: ShownKind;
  /** "Hands with this player": the surface opens its Hands on them, in the profile's kind. */
  onHandsWith: (player: PlayerRef, kind: ShownKind, pick?: ProfilePick) => void;
  /**
   * "Hands" opens the player's own hands, every filter on them (the desktop),
   * not the hero's hands with them; a statistic clicked opens the ones behind
   * it (`onHandsWith`'s `pick`).
   */
  ownHands?: boolean;
  /** The heading's words, and its level on the surface's page. */
  title: string;
  titleTag?: "h1" | "h2";
  /**
   * The title for assistive technology only (the desktop, where the sidebar
   * names the screen): the header row is then the count on the left and the
   * Cash | Tournaments switch, moved up from the toolbar, on the right.
   */
  hideTitle?: boolean;
  /** Under the filters: the surface's lines (a rebuild, the opponents still being indexed). */
  notice?: ReactNode;
  /** No opponents at all: the surface says where they come from. */
  emptyText: string;
  /** Under the user's words on a player: where they are kept (none to say nothing). */
  notesFootnote: string | null;
  /** The states (loading, empty, error) in the surface's look. */
  renderState: (kind: "loading" | "empty" | "error", text: string, compact?: boolean) => ReactNode;
  /** Changes when the surface knows the opponents changed (the web's arrivals). */
  reloadToken?: unknown;
  /** Fill the surface's main area (the desktop) or size to the page (the web). */
  fill?: boolean;
  /** Changes when the surface changes the row height without resizing the list (the desktop's density). */
  densityKey?: unknown;
}

export function PlayersScreen({
  source,
  definitions,
  selected,
  onSelect,
  kind: fixedKind,
  onHandsWith,
  ownHands = false,
  title,
  titleTag: Title = "h1",
  hideTitle = false,
  notice,
  emptyText,
  notesFootnote,
  renderState,
  reloadToken,
  fill = false,
  densityKey,
}: PlayersScreenProps) {
  const strings = useUiStrings();
  const p = strings.players;
  const f = strings.hands.filters;
  const [query, setQuery] = useState(lastQuery);
  const [limit, setLimit] = useState(PAGE);
  const [defaultKind, setDefaultKind] = useState<ShownKind | null>(null);
  const [list, setList] = useState<PlayerList | null>(null);
  // The query (without its length) the list shown answers: a new one dims it
  // while it loads and lets its rows arrive again; "show more" and arrivals do neither.
  const [listKey, setListKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sites, setSites] = useState<PlayerSite[]>([]);
  const [labels, setLabels] = useState<FacetCount[]>([]);
  const [arrivals, setArrivals] = useState(0);
  const [debounced, setDebounced] = useState(query.search);
  const panelRef = useRef<HTMLDivElement>(null);
  const { colours: hasColours, labels: hasLabels } = source.features;
  // Read once per visit: a notice already seen on an earlier visit stays away.
  const [hiddenNoticeOpen, setHiddenNoticeOpen] = useState(() => !hiddenNoticeSeen());
  const showHiddenNotice = hiddenNoticeOpen && list !== null && list.hiddenHands > 0;

  useEffect(() => {
    if (showHiddenNotice) {
      markHiddenNoticeSeen();
    }
  }, [showHiddenNotice]);

  const update = (change: Partial<Query>) => {
    const next = { ...query, ...change };
    lastQuery = next;
    setQuery(next);
    setLimit(PAGE);
  };

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.search), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query.search]);

  useEffect(() => {
    source
      .sites()
      // Hands typed in by hand ("manual") are not a room to pick opponents from.
      .then((value) => setSites(value.filter((site) => site.value !== "manual" && site.name.toLowerCase() !== "manual")))
      .catch(() => undefined);
  }, [source, reloadToken]);

  useEffect(() => {
    if (!source.onChanged) return;
    let last = 0;
    let timer: number | undefined;
    const stop = source.onChanged(() => {
      const wait = Math.max(0, last + ARRIVAL_THROTTLE_MS - Date.now());
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        last = Date.now();
        setArrivals((n) => n + 1);
      }, wait);
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, [source]);

  // The kind shown: the reader's, else the one with more hands. Until that
  // is known the screen asks for both once, only for the counts.
  const shownKind: ShownKind | null = fixedKind ?? query.kind ?? defaultKind;
  const kind: GameKind = shownKind ?? "all";
  const ask = useMemo<PlayerQuery>(
    () => ({
      search: debounced,
      site: query.site,
      kind,
      colours: hasColours ? query.colours : [],
      labels: hasLabels ? query.labels : [],
      noted: query.noted,
      sort: query.sort,
      limit,
    }),
    [debounced, query.site, kind, query.colours, query.labels, query.noted, query.sort, limit, hasColours, hasLabels],
  );
  const askKey = JSON.stringify(ask);
  const shapeKey = JSON.stringify({ ...ask, limit: 0 });

  useEffect(() => {
    let current = true;
    const asked = JSON.parse(askKey) as PlayerQuery;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a new query starts loading
    setLoading(true);
    source
      .list(asked)
      .then((value) => {
        if (!current) return;
        // Chips and cash do not add up: open on the kind with more hands.
        if (asked.kind === "all") {
          setDefaultKind(value.cashHands >= value.chipsHands ? "cash" : "chips");
          return;
        }
        setList(value);
        setListKey(JSON.stringify({ ...asked, limit: 0 }));
        setError(null);
      })
      .catch((reason: unknown) => {
        if (current) setError(reasonText(reason));
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    if (hasLabels) {
      source
        .labels()
        .then((value) => current && setLabels(value))
        .catch(() => undefined);
    }
    return () => {
      current = false;
    };
  }, [source, askKey, arrivals, reloadToken, hasLabels]);

  const filtered =
    debounced.trim() !== "" ||
    query.site !== null ||
    (hasColours && query.colours.length > 0) ||
    (hasLabels && query.labels.length > 0) ||
    query.noted !== null;
  let countLine: string | null = null;
  if (list) {
    countLine = filtered ? p.countOf(list.matching, list.players) : p.count(list.players);
  }

  const refetching = loading && list !== null && list.rows.length > 0 && listKey !== shapeKey;

  let body;
  if (error !== null && list === null) {
    body = renderState("error", p.storeError(error));
  } else if (list === null || list.rows.length === 0) {
    body =
      list === null || loading ? renderState("loading", p.loading) : renderState("empty", filtered ? p.noMatch : emptyText);
  } else {
    body = (
      <PlayerTable
        rows={list.rows}
        selected={selected}
        showColours={hasColours}
        densityKey={densityKey}
        enterKey={listKey}
        onSelect={(row) => onSelect({ site: row.site, player: row.player })}
        onOpen={() =>
          // Enter on a row: into the profile (rendered by then, or on the next frame).
          window.requestAnimationFrame(() => panelRef.current?.querySelector<HTMLElement>("section")?.focus())
        }
        sort={query.sort}
        onSort={(column) => update({ sort: nextPlayerSort(query.sort, column) })}
        more={list.matching > list.rows.length && limit < MAX_ROWS}
        onMore={() => setLimit((n) => Math.min(MAX_ROWS, n + PAGE))}
      />
    );
  }

  const kindHands = (value: ShownKind) => (list === null ? null : value === "cash" ? list.cashHands : list.chipsHands);
  const kinds = fixedKind !== undefined ? null : (
    <KindsSwitch
      label={p.kinds.label}
      names={p.kinds}
      shown={shownKind}
      hands={kindHands}
      joined={hideTitle}
      onChange={(value) => update({ kind: value })}
    />
  );
  return (
    <div className={`${styles.screen} ${fill ? styles.fill : styles.page}`}>
      <header className={hideTitle ? `${styles.top} ${styles.row}` : styles.top}>
        <Title className={hideTitle ? styles.visuallyHidden : styles.title}>{title}</Title>
        {countLine !== null ? (
          <span className={styles.count} aria-live="polite">
            {countLine}
          </span>
        ) : null}
        {refetching ? <RailLoader size="inline" label={p.loading} /> : null}
        {hideTitle ? (
          <>
            <span className={styles.spacer} />
            {kinds}
          </>
        ) : null}
      </header>

      <div className={styles.toolbar} role="toolbar" aria-label={f.label}>
        <input
          type="search"
          className={styles.search}
          value={query.search}
          placeholder={p.searchPlaceholder}
          aria-label={p.search}
          onChange={(event) => update({ search: event.target.value })}
        />
        {/* The filters after the search: part of the toolbar's row on the
            desktop (`display: contents`), one row that scrolls on a phone. */}
        <div className={styles.filters}>
          {hideTitle ? null : kinds}
          <RoomMenu
            sites={sites}
            site={query.site ?? null}
            label={p.room}
            anyRoom={p.anyRoom}
            onPick={(site) => update({ site })}
          />
          {hasColours ? (
            <div className={styles.swatches} role="group" aria-label={p.colourFilter}>
              {PLAYER_COLOURS.map((colour) => {
                const on = query.colours.includes(colour);
                return (
                  <button
                    key={colour}
                    type="button"
                    className={`${styles.swatchButton}${on ? ` ${styles.swatchOn}` : ""}`}
                    aria-pressed={on}
                    aria-label={p.colours[colour]}
                    title={p.colours[colour]}
                    onClick={() =>
                      update({
                        colours: on ? query.colours.filter((c) => c !== colour) : [...query.colours, colour],
                      })
                    }
                  >
                    <span className={styles.swatch} data-colour={colour} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ) : null}
          {hasLabels && labels.length > 0 ? (
            <label className={styles.select}>
              <span>{p.labelFilter}</span>
              <select
                value={query.labels[0] ?? ""}
                aria-label={p.labelFilter}
                onChange={(event) => update({ labels: event.target.value ? [event.target.value] : [] })}
              >
                <option value="">{f.clear}</option>
                {labels.map((label) => (
                  <option key={label.value} value={label.value}>
                    {`${label.value} (${countIn(strings.intlLocale, label.count)})`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <button
            type="button"
            className={`chip-btn${query.noted ? " is-active" : ""}`}
            aria-pressed={query.noted === true}
            onClick={() => update({ noted: query.noted ? null : true })}
          >
            {p.noted}
          </button>
          {filtered ? (
            <button
              type="button"
              className={styles.clear}
              onClick={() => update({ search: "", site: null, colours: [], labels: [], noted: null })}
            >
              {p.clearFilters}
            </button>
          ) : null}
        </div>
      </div>

      {showHiddenNotice && list ? (
        <div className={`${styles.notice} ${styles.dismissible}`}>
          <p>{p.hidden(list.hiddenHands)}</p>
          <button
            type="button"
            className={styles.dismiss}
            aria-label={p.hiddenDismiss}
            title={p.hiddenDismiss}
            onClick={() => setHiddenNoticeOpen(false)}
          >
            ×
          </button>
        </div>
      ) : null}
      {notice}

      <div className={selected === null ? styles.body : `${styles.body} ${styles.split}`}>
        <div className={`${styles.list} rail-dims`} aria-busy={refetching}>
          {body}
        </div>
        {selected !== null ? (
          <div className={styles.panel} ref={panelRef}>
            <PlayerProfile
              key={playerKey(selected)}
              source={source}
              site={selected.site}
              player={selected.player}
              kind={shownKind}
              kindFixed={fixedKind !== undefined}
              definitions={definitions}
              notesFootnote={notesFootnote}
              renderState={renderState}
              onClose={() => onSelect(null)}
              onHandsWith={onHandsWith}
              ownHands={ownHands}
              onNotes={(notes) =>
                setList((was) =>
                  was === null
                    ? was
                    : {
                        ...was,
                        rows: was.rows.map((row) =>
                          row.site === selected.site && row.player === selected.player
                            ? { ...row, colour: notes.colour, labels: notes.labels, hasNote: notes.note !== "" }
                            : row,
                        ),
                      },
                )
              }
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Cash | Tournaments: chips in the toolbar (the web), or one joined pill in the header row (the desktop). */
function KindsSwitch({
  label,
  names,
  shown,
  hands,
  joined,
  onChange,
}: {
  label: string;
  names: Record<ShownKind, string>;
  shown: ShownKind | null;
  hands: (kind: ShownKind) => number | null;
  joined: boolean;
  onChange: (kind: ShownKind) => void;
}) {
  return (
    <div className={joined ? toggleStyles.toggle : styles.segmented} role="group" aria-label={label}>
      {SHOWN_KINDS.map((value) => (
        <button
          key={value}
          type="button"
          className={`chip-btn${shown === value ? " is-active" : ""}`}
          aria-pressed={shown === value}
          disabled={shown !== value && hands(value) === 0}
          onClick={() => onChange(value)}
        >
          {names[value]}
        </button>
      ))}
    </div>
  );
}

/**
 * The room filter: the Hands toolbar's "Saved" button and panel (a button
 * naming the room in force, a list under it, the chosen one in the accent),
 * in place of the system select.
 */
function RoomMenu({
  sites,
  site,
  label,
  anyRoom,
  onPick,
}: {
  sites: readonly PlayerSite[];
  site: string | null;
  label: string;
  anyRoom: string;
  onPick: (site: string | null) => void;
}) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const options = [{ value: null as string | null, name: anyRoom }, ...sites];
  const current = options.find((option) => option.value === site) ?? options[0];

  return (
    <span ref={anchor} className={filterStyles.anchor}>
      <button
        type="button"
        className={filterStyles.tool}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`${label}: ${current?.name ?? anyRoom}`}
        onClick={() => setOpen((was) => !was)}
      >
        <span className={filterStyles.toolText}>{current?.name ?? anyRoom}</span>
        <span className={filterStyles.caret} aria-hidden="true">
          ▾
        </span>
      </button>
      {open ? (
        <Popover anchor={anchor} label={label} onClose={close}>
          <ul className={filterStyles.savedList}>
            {options.map((option) => (
              <li key={option.value ?? ""}>
                <button
                  type="button"
                  className={filterStyles.savedApply}
                  aria-current={option.value === site ? "true" : undefined}
                  onClick={() => {
                    onPick(option.value);
                    close();
                  }}
                >
                  {option.name}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      ) : null}
    </span>
  );
}
