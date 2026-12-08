/**
 * The Trainer: a poker spot on a table, the moves as buttons, and after the
 * answer the grade, what the reference does with the hand and why.
 *
 * Modelled on GTO Wizard's trainer (the felt, the action strip, the coloured
 * action buttons, a quick verdict, a settings sheet), on Rail's own reference
 * - the charts, the flop library and the turn and river solved on the spot -
 * and graded by the analysis itself (`lib/training`): a trainer answer is the
 * analysis' grade of the same spot by construction. "For you" deals from the
 * player's own leaks.
 *
 * Training happens in **sessions** (`sessions.ts`, `docs/TRAINER.md` §7): a
 * name and settings fixed for the session's life. This is the session list
 * and the switch between it, a session's training (`SessionTrainer`) and its
 * history (`SessionReview`); a new session is the settings sheet with a name
 * (`SettingsSheet`). A change of settings starts a new session.
 *
 * Host-neutral (`host.tsx`): the web and the desktop app render it in place;
 * the host says where sessions are kept (the account, or this device).
 */

"use client";

import { RailLoader } from "@rail/ui/loader/RailLoader";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { GRADES } from "../../lib/analysis/types";
import { readDrills, saveDrills } from "./drills";
import { useTrainerHost } from "./host";
import { lockedSummary, scoreBand, SessionTrainer } from "./SessionTrainer";
import { SessionReview } from "./SessionReview";
import {
  defaultName,
  emptyCounts,
  newSessionId,
  pageList,
  sameTraining,
  searchSessions,
  SESSION_PAGE_SIZE,
  sessionSettings,
  whenText,
  type SessionAnswer,
  type TrainerSession,
} from "./sessions";
import { SettingsSheet } from "./SettingsSheet";
import {
  settingsFields,
  targetSettings,
  type TrainerSettings,
} from "./settings";
import type { AnalyticsLink, PlanSpot, PlayedRef } from "./analytics";
import { PlanDone, PlanSheet, PlanStrip, type PlanRun } from "./PlanRun";
import styles from "./trainer.module.css";
import { Dismissible } from "@rail/ui/notice/Dismissible";

type View =
  | { kind: "list" }
  | { kind: "train"; id: string }
  | { kind: "review"; id: string };
type Sort = "recent" | "hands" | "score";

/**
 * The settings an Analytics link trains (docs/ANALYTICS.md Step 9): its
 * target on the player's own behaviour settings, one spot at a time.
 */
export function analyticsSettings(
  link: AnalyticsLink,
  base: TrainerSettings,
): TrainerSettings {
  const shaped = targetSettings(link.target, base);
  return { ...shaped.settings, mode: shaped.mode, play: "spot" };
}

export function Trainer({
  initial,
  suggest = false,
  analytics = null,
  plan = null,
}: {
  initial: TrainerSettings;
  suggest?: boolean;
  analytics?: AnalyticsLink | null;
  /** Analytics' plan (`planLink`): the sheet to pick its spots, then one spot after another. */
  plan?: PlanSpot[] | null;
}) {
  const host = useTrainerHost();
  const { t } = host;
  const store = host.sessions;
  const [sessions, setSessions] = useState<TrainerSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<View>({ kind: "list" });
  const [sheet, setSheet] = useState<{
    initial: TrainerSettings;
    from: TrainerSession | null;
  } | null>(null);
  const [answers, setAnswers] = useState<Record<string, SessionAnswer[]>>({});
  const [again, setAgain] = useState<{
    answer: SessionAnswer;
    stamp: number;
  } | null>(null);
  // "Play it ▸" from Analytics: the played decision the session deals first, once.
  const [played, setPlayed] = useState<{
    session: string;
    ref: PlayedRef;
  } | null>(null);
  const opened = useRef(false);
  // The plan from Analytics: picking its spots, then running them.
  const [picking, setPicking] = useState(plan !== null);
  const [run, setRun] = useState<PlanRun | null>(null);
  const asked = useRef(new Set<string>());

  const failed = useCallback(
    (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    [],
  );

  // Sessions started in this visit: a list read before their save landed must not drop them.
  const made = useRef(new Set<string>());
  const reload = useCallback(
    () =>
      store
        .list()
        .then((list) =>
          setSessions((current) => {
            const listed = new Set(list.map((s) => s.id));
            const kept = (current ?? []).filter(
              (s) => made.current.has(s.id) && !listed.has(s.id),
            );
            return [...kept, ...list];
          }),
        )
        .catch((e: unknown) => {
          failed(e);
          setSessions((current) => current ?? []);
        }),
    [store, failed],
  );
  useEffect(() => {
    void reload();
  }, [reload]);

  /** A session's answers, read once; answers given meanwhile stay after them. */
  const loadAnswers = useCallback(
    (id: string) => {
      if (asked.current.has(id)) return;
      asked.current.add(id);
      store
        .answers(id)
        .then((list) =>
          setAnswers((current) => ({
            ...current,
            [id]: [...list, ...(current[id] ?? [])],
          })),
        )
        .catch(failed);
    },
    [store, failed],
  );

  const show = useCallback(
    (next: View) => {
      setView(next);
      if (next.kind !== "list") loadAnswers(next.id);
      host.onSession?.(next.kind === "list" ? null : next.id);
      if (next.kind === "list") void reload();
    },
    [host, loadAnswers, reload],
  );

  const save = useCallback(
    (session: TrainerSession) => {
      setSessions((list) =>
        list
          ? list.some((s) => s.id === session.id)
            ? list.map((s) => (s.id === session.id ? session : s))
            : [session, ...list]
          : [session],
      );
      store
        .save({
          id: session.id,
          name: session.name,
          fields: session.fields,
          archived: session.archived,
        })
        .catch(failed);
    },
    [store, failed],
  );

  const start = useCallback(
    (name: string, settings: TrainerSettings) => {
      const now = new Date().toISOString();
      const session: TrainerSession = {
        id: newSessionId(),
        name,
        fields: settingsFields(settings),
        archived: false,
        createdAt: now,
        playedAt: now,
        hands: 0,
        today: 0,
        scoreSum: 0,
        evLoss: 0,
        counts: emptyCounts(),
      };
      made.current.add(session.id);
      save(session);
      asked.current.add(session.id);
      setAnswers((current) => ({ ...current, [session.id]: [] }));
      setSheet(null);
      setAgain(null);
      setView({ kind: "train", id: session.id });
      host.onSession?.(session.id);
      return session.id;
    },
    [save, host],
  );

  /** An Analytics link's session: one not archived that trains the same spot (its figures brought up to date), else a new one; opened to train. */
  const openLink = useCallback(
    (link: AnalyticsLink, list: readonly TrainerSession[]): string => {
      const settings = analyticsSettings(link, initial);
      const twin = list.find(
        (s) => !s.archived && sameTraining(sessionSettings(s), settings),
      );
      if (!twin) return start(defaultName(settings, t), settings);
      // Analytics' figures move with new hands: the session keeps the latest.
      save({ ...twin, fields: settingsFields(settings) });
      setAgain(null);
      setView({ kind: "train", id: twin.id });
      loadAnswers(twin.id);
      host.onSession?.(twin.id);
      return twin.id;
    },
    [initial, start, t, save, loadAnswers, host],
  );

  const startPlan = useCallback(
    (spots: PlanSpot[], per: number) => {
      const first = spots[0];
      if (!first) return;
      const id = openLink(first.link, sessions ?? []);
      setPicking(false);
      setRun({
        spots,
        per,
        index: 0,
        sessions: [id],
        answers: [[]],
        done: false,
      });
    },
    [openLink, sessions],
  );

  const nextSpot = useCallback(() => {
    if (!run) return;
    const index = run.index + 1;
    const spot = run.spots[index];
    if (!spot) {
      setRun({ ...run, done: true });
      return;
    }
    const id = openLink(spot.link, sessions ?? []);
    setRun({
      ...run,
      index,
      sessions: [...run.sessions, id],
      answers: [...run.answers, []],
    });
  }, [run, openLink, sessions]);

  // Once the list is in: the saved drills of before become sessions, then the session the address names opens,
  // or the sheet for a new one (a link's settings, or nothing to continue yet).
  useEffect(() => {
    if (!sessions || opened.current) return;
    opened.current = true;
    const drills = typeof window === "undefined" ? [] : readDrills();
    if (drills.length > 0) {
      const now = new Date().toISOString();
      for (const drill of drills) {
        if (sessions.some((s) => s.name === drill.name)) continue;
        save({
          id: newSessionId(),
          name: drill.name,
          fields: drill.fields,
          archived: false,
          createdAt: now,
          playedAt: now,
          hands: 0,
          today: 0,
          scoreSum: 0,
          evLoss: 0,
          counts: emptyCounts(),
        });
      }
      saveDrills([]);
    }
    // The plan: its sheet is up (`picking`); nothing else opens.
    if (plan) return;
    // An Analytics link: its session (one that trains the same spot, or a new one), straight to training.
    if (analytics) {
      const id = openLink(analytics, sessions);
      if (analytics.play) setPlayed({ session: id, ref: analytics.play });
      return;
    }
    const wanted = host.initialSession
      ? sessions.find((s) => s.id === host.initialSession)
      : undefined;
    if (wanted) {
      setView({ kind: "train", id: wanted.id });
      loadAnswers(wanted.id);
    } else if (suggest || (sessions.length === 0 && drills.length === 0))
      setSheet({ initial, from: null });
  }, [
    sessions,
    host,
    suggest,
    initial,
    save,
    loadAnswers,
    analytics,
    plan,
    openLink,
  ]);

  const openId = view.kind !== "list" ? view.id : null;
  const onAnswer = useCallback(
    (answer: SessionAnswer) => {
      if (!openId) return;
      const id = openId;
      setAnswers((current) => ({
        ...current,
        [id]: [...(current[id] ?? []), answer],
      }));
      setSessions((list) =>
        list
          ? list.map((s) =>
              s.id === id
                ? {
                    ...s,
                    playedAt: answer.at,
                    hands: s.hands + 1,
                    today: s.today + 1,
                    scoreSum: s.scoreSum + answer.score,
                    evLoss: s.evLoss + Math.max(0, answer.evLoss),
                    counts: {
                      ...s.counts,
                      [answer.grade]: s.counts[answer.grade] + 1,
                    },
                  }
                : s,
            )
          : list,
      );
      store.record(id, answer);
      // The plan counts the answers of its current spot's session.
      setRun((current) =>
        current && !current.done && current.sessions[current.index] === id
          ? {
              ...current,
              answers: current.answers.map((list, index) =>
                index === current.index ? [...list, answer] : list,
              ),
            }
          : current,
      );
    },
    [openId, store],
  );

  const current =
    view.kind !== "list"
      ? (sessions?.find((s) => s.id === view.id) ?? null)
      : null;
  const canPlayHands = Boolean(
    host.playStart && host.playGrade && host.playAnswer,
  );

  let body;
  const running =
    run !== null &&
    !run.done &&
    current !== null &&
    view.kind === "train" &&
    run.sessions[run.index] === current.id;
  if (sessions === null) {
    body = (
      <div className={styles.loading}>
        <RailLoader label={t.sessions.loading} showLabel centered />
      </div>
    );
  } else if (run?.done) {
    body = (
      <PlanDone
        run={run}
        onAgain={() => {
          setRun(null);
          setPicking(true);
        }}
        onSessions={() => {
          setRun(null);
          show({ kind: "list" });
        }}
      />
    );
  } else if (current && view.kind === "train") {
    body = (
      <SessionTrainer
        key={`${current.id}|${again?.stamp ?? 0}`}
        session={current}
        answers={answers[current.id] ?? []}
        onAnswer={onAnswer}
        again={again?.answer ?? null}
        onSessions={() => show({ kind: "list" })}
        onReview={() => show({ kind: "review", id: current.id })}
        onChangeSettings={() =>
          setSheet({ initial: sessionSettings(current), from: current })
        }
        onRename={(name) => save({ ...current, name })}
        play={played?.session === current.id ? played.ref : null}
        onPlayed={() => setPlayed(null)}
        approximate={
          analytics !== null &&
          analytics.approximate &&
          sessionSettings(current).from?.stat === analytics.target.from?.stat
        }
        banner={
          running && run ? (
            <PlanStrip
              run={run}
              onNext={nextSpot}
              onEnd={() => setRun({ ...run, done: true })}
            />
          ) : null
        }
      />
    );
  } else if (current && view.kind === "review") {
    body = (
      <SessionReview
        session={current}
        answers={answers[current.id] ?? []}
        onSessions={() => show({ kind: "list" })}
        onContinue={() => {
          setAgain(null);
          show({ kind: "train", id: current.id });
        }}
        onPlayAgain={(answer) => {
          setAgain({ answer, stamp: Date.now() });
          show({ kind: "train", id: current.id });
        }}
      />
    );
  } else {
    body = (
      <SessionList
        sessions={sessions}
        onNew={() => setSheet({ initial, from: null })}
        onOpen={(session) => {
          setAgain(null);
          show({ kind: "train", id: session.id });
        }}
        onReview={(session) => show({ kind: "review", id: session.id })}
        onFrom={(session) =>
          setSheet({ initial: sessionSettings(session), from: null })
        }
        onSave={save}
      />
    );
  }

  return (
    <>
      {error ? (
        <Dismissible className={styles.notice} role="alert">
          {t.sessions.failed(error)}{" "}
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => setError(null)}
          >
            {t.close}
          </button>
        </Dismissible>
      ) : null}
      {body}
      {picking && plan && sessions !== null ? (
        <PlanSheet
          spots={plan}
          onStart={startPlan}
          onClose={() => setPicking(false)}
        />
      ) : null}
      {sheet ? (
        <SettingsSheet
          initial={sheet.initial}
          from={sheet.from}
          sessions={sessions ?? []}
          canPlayHands={canPlayHands}
          onStart={start}
          onContinue={(session) => {
            setSheet(null);
            setAgain(null);
            show({ kind: "train", id: session.id });
          }}
          onClose={() => setSheet(null)}
        />
      ) : null}
    </>
  );
}

/** The player's sessions: each one's name and settings, hands, score, grades, EV lost and when it was last played. */
function SessionList({
  sessions,
  onNew,
  onOpen,
  onReview,
  onFrom,
  onSave,
}: {
  sessions: readonly TrainerSession[];
  onNew: () => void;
  onOpen: (session: TrainerSession) => void;
  onReview: (session: TrainerSession) => void;
  onFrom: (session: TrainerSession) => void;
  onSave: (session: TrainerSession) => void;
}) {
  const host = useTrainerHost();
  const { t, locale } = host;
  const s = t.sessions;
  const [sort, setSort] = useState<Sort>("recent");
  const [archived, setArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(
    null,
  );
  const archivedCount = sessions.filter((x) => x.archived).length;
  const list = useMemo(() => {
    const shown = searchSessions(
      sessions.filter((x) => x.archived === archived),
      query,
    );
    const score = (x: TrainerSession) => (x.hands ? x.scoreSum / x.hands : -1);
    if (sort === "hands") return [...shown].sort((a, b) => b.hands - a.hands);
    if (sort === "score") return [...shown].sort((a, b) => score(b) - score(a));
    return [...shown].sort((a, b) => b.playedAt.localeCompare(a.playedAt));
  }, [sessions, archived, sort, query]);
  const pages = Math.max(1, Math.ceil(list.length / SESSION_PAGE_SIZE));
  const current = Math.min(page, pages);
  const first = (current - 1) * SESSION_PAGE_SIZE;
  const pageRows = list.slice(first, first + SESSION_PAGE_SIZE);

  return (
    <div className={styles.trainer}>
      <div className={styles.top}>
        <button type="button" className={styles.next} onClick={onNew}>
          + {s.newSession}
        </button>
        <span className={styles.listTools}>
          {sessions.length > 0 ? (
            <input
              type="search"
              className={`${styles.input} ${styles.sessionSearch}`}
              value={query}
              placeholder={s.search}
              aria-label={s.search}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setQuery("");
                  setPage(1);
                }
              }}
            />
          ) : null}
          <span className={styles.modes} role="group" aria-label={s.sortLabel}>
            {(["recent", "hands", "score"] as const).map((id) => (
              <button
                key={id}
                type="button"
                className={styles.mode}
                aria-pressed={sort === id}
                onClick={() => {
                  setSort(id);
                  setPage(1);
                }}
              >
                {s.sorts[id]}
              </button>
            ))}
          </span>
          {archivedCount > 0 || archived ? (
            <button
              type="button"
              className={styles.chip}
              role="switch"
              aria-checked={archived}
              onClick={() => {
                setArchived((v) => !v);
                setPage(1);
              }}
            >
              {s.archived} <span className={styles.muted}>{archivedCount}</span>
            </button>
          ) : null}
          {host.extraModes}
        </span>
      </div>

      {list.length === 0 ? (
        <p className={styles.sessionsEmpty}>
          {query.trim()
            ? s.noMatch(query.trim())
            : archived
              ? s.noneArchived
              : s.none}{" "}
          {archived || query.trim() ? null : (
            <button type="button" className={styles.linkButton} onClick={onNew}>
              {s.newSession}
            </button>
          )}
        </p>
      ) : (
        <div className={styles.sessionTable}>
          <div className={styles.sessionHead} aria-hidden="true">
            <span>{s.columns.session}</span>
            <span>{s.columns.hands}</span>
            <span>{s.columns.score}</span>
            <span>{s.columns.grades}</span>
            <span>{s.columns.evLost}</span>
            <span>{s.columns.played}</span>
            <span />
          </div>
          <ul className={styles.sessionRows}>
            {pageRows.map((session) => {
              const score = session.hands
                ? session.scoreSum / session.hands
                : null;
              const editing = renaming?.id === session.id;
              return (
                <li key={session.id} className={styles.sessionRow}>
                  {editing ? (
                    <form
                      className={styles.renameForm}
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (renaming.name.trim())
                          onSave({ ...session, name: renaming.name.trim() });
                        setRenaming(null);
                      }}
                    >
                      <input
                        className={styles.input}
                        value={renaming.name}
                        maxLength={60}
                        autoFocus
                        aria-label={s.name}
                        onChange={(event) =>
                          setRenaming({
                            id: session.id,
                            name: event.target.value,
                          })
                        }
                        onKeyDown={(event) =>
                          event.key === "Escape" && setRenaming(null)
                        }
                      />
                      <button type="submit" className={styles.chip}>
                        {s.renameSave}
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className={styles.sessionOpen}
                      onClick={() => onOpen(session)}
                    >
                      <strong>{session.name}</strong>
                      <span className={styles.muted}>
                        {lockedSummary(sessionSettings(session), t)}
                      </span>
                    </button>
                  )}
                  <span className={styles.sessionHands}>
                    <strong>{session.hands.toLocaleString(locale)}</strong>
                    {session.today > 0 ? (
                      <span className={styles.muted}>
                        {s.todayCount(session.today)}
                      </span>
                    ) : null}
                  </span>
                  <strong data-score={scoreBand(score)}>
                    {score === null
                      ? "—"
                      : Math.round(score).toLocaleString(locale)}
                  </strong>
                  <span
                    className={styles.gradeBar}
                    title={GRADES.map(
                      (g) => `${t.words.grades[g]} ${session.counts[g]}`,
                    ).join(", ")}
                  >
                    {GRADES.map((grade) => (
                      <i
                        key={grade}
                        data-grade={grade}
                        style={{ flexGrow: session.counts[grade] }}
                      />
                    ))}
                  </span>
                  <span data-loss={session.evLoss > 0 || undefined}>
                    {t.lostBb(session.evLoss)}
                  </span>
                  <span className={styles.muted}>
                    {whenText(session.playedAt, t, locale)}
                  </span>
                  <span className={styles.sessionActions}>
                    <button
                      type="button"
                      className={styles.chip}
                      onClick={() => onOpen(session)}
                    >
                      {s.continue}
                    </button>
                    <span className={styles.menuBox}>
                      <button
                        type="button"
                        className={styles.iconButton}
                        aria-label={s.menu(session.name)}
                        aria-expanded={menu === session.id}
                        aria-haspopup="menu"
                        onClick={() =>
                          setMenu(menu === session.id ? null : session.id)
                        }
                      >
                        ⋯
                      </button>
                      {menu === session.id ? (
                        <span className={styles.menu} role="menu" data-end>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => onReview(session)}
                          >
                            {s.review}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(null);
                              setRenaming({
                                id: session.id,
                                name: session.name,
                              });
                            }}
                          >
                            {s.rename}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(null);
                              onFrom(session);
                            }}
                          >
                            {s.fromThese}
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenu(null);
                              onSave({
                                ...session,
                                archived: !session.archived,
                              });
                            }}
                          >
                            {session.archived ? s.restore : s.archive}
                          </button>
                        </span>
                      ) : null}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
          {list.length > SESSION_PAGE_SIZE ? (
            <nav className={styles.sessionPager} aria-label={s.pages}>
              <span className={styles.muted}>
                {s.range(
                  first + 1,
                  Math.min(first + SESSION_PAGE_SIZE, list.length),
                  list.length,
                )}
              </span>
              <span className={styles.pageButtons}>
                <button
                  type="button"
                  className={styles.pageButton}
                  aria-label={s.previous}
                  disabled={current === 1}
                  onClick={() => setPage(current - 1)}
                >
                  ‹
                </button>
                {pageList(current, pages).map((item, index) =>
                  item === null ? (
                    <span
                      key={`gap-${index}`}
                      className={styles.muted}
                      aria-hidden="true"
                    >
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      type="button"
                      className={styles.pageButton}
                      aria-current={item === current ? "page" : undefined}
                      aria-label={s.page(item)}
                      onClick={() => setPage(item)}
                    >
                      {item}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  className={styles.pageButton}
                  aria-label={s.next}
                  disabled={current === pages}
                  onClick={() => setPage(current + 1)}
                >
                  ›
                </button>
              </span>
            </nav>
          ) : null}
        </div>
      )}
    </div>
  );
}
