/**
 * The Solver tab: the web's Solver library (`/solver`) in the app - the
 * preflop charts seat by seat, every library flop's strategy, and any turn
 * and river solved on the spot from the flop's ranges. The view lives in the
 * route (`#/solver/set=…&line=…&flop=…&node=…&turn=…`), so going back to the
 * tab lands where it was left. A screen that helps with play: hidden while a
 * poker table is open (A10, `duringPlay.ts`).
 *
 * The app adds the nodelock (`solver/nodelock/`, `docs/NODELOCK.md` §5),
 * solved on this computer, under two tabs:
 *
 * - Library: always the clean solve, with the Nodelock action on a decision.
 *   The switch sits at the start of the library's top row (`SolverHost.top`).
 * - My nodelocks: the open lock on its spot (`#/solver/lock=<id>&set=…`),
 *   the tree of the user's locks (§7.1) left of its grid and panel
 *   (`SolverHost.side`, SV-A); one quiet line beside the tree when none is
 *   open (`#/solver/locks`).
 *
 * - Custom (`docs/CUSTOM-SOLVER.md`): the user's own spot - both ranges,
 *   the pot, the stacks and every size - set up in a form beside the tree of
 *   their custom solves (`#/solver/custom`), solved on this computer as a
 *   nodelock with no locks. An open solve (`#/solver/custom=<id>&…`) shows in
 *   the library's view with its own flop and no preflop; a lock made on it is
 *   its child in that tree.
 *
 * - Multiway (`docs/MULTIWAY.md` §5 M5): three-way flops solved on this
 *   computer, beside the tree of the saved ones (`#/solver/multiway`, a solve
 *   `#/solver/multiway=<id>`). The Library's notice where a line ends
 *   three-way is its door (`MultiwayDoor`, the library's `multiway` slot); the
 *   tab shows while that line is on screen, a multiway solve runs, or saved
 *   ones exist (`multiwayTabShown`).
 *
 * The switch is the first thing of the top row in all of them.
 *
 * (Free tier) While plans are enforced and the plan lacks every flop, the
 * library asks before a flop's strategy shows (`solver/gate.tsx`, the host's
 * `flops`): today's flops in the top row, a small Pro card past the day's
 * cap. The Nodelock action is locked on such a plan (`useNodelockSlot`).
 */
import { RailLoader } from "@rail/ui/loader/RailLoader";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { useT } from "../i18n";
import { go, replaceParam, useRouteParam } from "../lib/router";
import { CustomSetup, editSpotAsNew } from "../solver/custom/CustomSetup";
import customStyles from "../solver/custom/custom.module.css";
import { SolverHostProvider, SolverLibrary, solverStyles, ToolButton, type SolverCustom, type SolverView } from "../solver/door";
import { useAppFlopGate } from "../solver/gate";
import { useSolverHost } from "../solver/host";
import { Editor } from "../solver/nodelock/Editor";
import styles from "../solver/nodelock/nodelock.module.css";
import {
  boardText,
  CUSTOM_PARAM,
  isCustomParam,
  LOCKS_PARAM,
  lockIdOf,
  lockParam,
  openLock,
  useNodelockSession,
  viewParam,
  type ActiveLock,
} from "../solver/nodelock/session";
import { useNodelockSlot } from "../solver/nodelock/slot";
import { multiwayDoor } from "../solver/multiway/MultiwayDoor";
import { MultiwayTab } from "../solver/multiway/MultiwayTab";
import { attachMultiway, editMultiwayAsNew, noteLibraryView, useMultiway } from "../solver/multiway/session";
import { isMultiwayParam, MULTIWAY_PARAM, multiwayIdOf, multiwayTabShown } from "../solver/multiway/spot";
import { SolverTabs, type SolverTab } from "../solver/nodelock/SolverTabs";
import { NodelockSide } from "../solver/nodelock/tree/NodelockSplit";
import treeStyles from "../solver/nodelock/tree/tree.module.css";
import { parseSolverParam, solverParam } from "../solver/param";

/** The library's last view, for the switch back from My nodelocks. */
let lastView: string | null = null;
/** My nodelocks' last place (nothing open, or a lock open on its spot), for the switch back from the library. */
let lastLocks: string = LOCKS_PARAM;
/** The Custom solver's last place (its form, or a solve open). */
let lastCustom: string = CUSTOM_PARAM;
/** The Multiway tab's last place (its setup, or a solve). */
let lastMultiway: string = MULTIWAY_PARAM;

export function Solver() {
  const t = useT().nodelock;
  const param = useRouteParam();
  const session = useNodelockSession();
  const base = useSolverHost();
  const mw = useMultiway();
  const multiway = isMultiwayParam(param);
  const multiwayId = multiway ? multiwayIdOf(param) : null;
  const lockId = multiway ? null : lockIdOf(param);
  const custom = !multiway && isCustomParam(param);
  const locks = !multiway && !custom && (param === LOCKS_PARAM || lockId !== null);
  const tab: SolverTab = multiway ? "multiway" : custom ? "custom" : locks ? "mine" : "library";
  useEffect(() => {
    if (locks && param) lastLocks = param;
    if (custom && param) lastCustom = param;
    if (multiway && param) lastMultiway = param;
  }, [locks, custom, multiway, param]);
  // The multiway solves: the one running (a window opened while it runs), the saved count.
  useEffect(() => attachMultiway(), []);
  // A custom spot's solves (and the locks on them) run on the `custom/…` spot.
  const running = session.running;
  const solving = mw.running ? "multiway" : running ? (running.key.startsWith("custom/") ? "custom" : "mine") : null;
  const multiwayShown = multiwayTabShown({ open: multiway, threeWayLine: mw.threeWayLine !== null, running: mw.running !== null, saved: mw.saved });
  // Kept while nothing it shows changes: the library's host is rebuilt when it does (a solve's progress must not).
  const libraryParam = lastView;
  const locksParam = lastLocks;
  const customParam = lastCustom;
  const multiwayParam = lastMultiway;
  // A link from a hand (`handSpot.ts`) opens the library afresh on its spot, even with the tab already open.
  const link = param && !locks && !multiway && /(?:^|&)(?:walk|path|hero)=/.test(param) ? param : null;
  const [opened, setOpened] = useState(link);
  if (link && link !== opened) setOpened(link);
  const note = useMemo(() => (opened ? parseSolverParam(opened) : null), [opened]);
  const tabs = useMemo(
    () => (
      <>
        <SolverTabs
          tab={tab}
          libraryParam={libraryParam}
          locksParam={locksParam}
          customParam={customParam}
          multiwayParam={multiwayParam}
          multiwayShown={multiwayShown}
          solving={solving}
        />
        {tab === "library" && note ? <LinkNote approx={note.approx} set={note.set} handDepth={note.handDepth} /> : null}
        {tab === "custom" && param !== CUSTOM_PARAM ? <NewSpot /> : null}
        {tab === "multiway" && param !== MULTIWAY_PARAM && !mw.running ? <NewSpot to={MULTIWAY_PARAM} label={t.multiway.newSpot} /> : null}
      </>
    ),
    [tab, libraryParam, locksParam, customParam, multiwayParam, multiwayShown, solving, note, param, t, mw.running],
  );
  return (
    <div className={styles.screen}>
      {multiway ? (
        <Shell top={tabs} side={<NodelockSide openId={multiwayId} scope="multiway" onEditSpot={editMultiwayAsNew} />}>
          <MultiwayTab id={multiwayId} />
        </Shell>
      ) : lockId ? (
        <OpenLock key={lockId} id={lockId} top={tabs} custom={custom} />
      ) : custom ? (
        <SolverHostProvider host={base}>
          <Shell top={tabs} side={<NodelockSide openId={null} scope="custom" onEditSpot={editSpotAsNew} />}>
            <CustomSetup />
          </Shell>
        </SolverHostProvider>
      ) : locks ? (
        <Shell top={tabs} side={<NodelockSide openId={null} />}>
          <p className={treeStyles.pick}>{t.tree.pick}</p>
        </Shell>
      ) : (
        <Library key={`${session.opened}|${opened ?? ""}`} lock={null} top={tabs} />
      )}
      {session.editor ? <Editor open={session.editor} solverT={base.t} /> : null}
    </div>
  );
}

/** What a hand's link shows in place of its spot (`handSpot.ts`): one quiet line, the reason in its title. */
function LinkNote({ approx, set, handDepth }: { approx: "board" | "flop" | "preflop" | null; set: string | null; handDepth: number | null }) {
  const t = useT().hands.panel.spotNote;
  const depth = set ? /-(\d{1,3})bb(?:-|$)/.exec(set) : null;
  const parts: Array<{ text: string; title: string }> = [];
  if (approx === "board") parts.push({ text: t.board, title: t.boardTitle });
  if (approx === "flop") parts.push({ text: t.flop, title: t.flopTitle });
  if (approx === "preflop") parts.push({ text: t.preflop, title: t.preflopTitle });
  if (depth && handDepth !== null) parts.push({ text: t.depth(Number(depth[1]), handDepth), title: t.depthTitle });
  if (!parts.length) return null;
  return (
    <span className={styles.linkNote} title={parts.map((p) => p.title).join("\n")}>
      {parts.map((p) => p.text).join(" · ")}
    </span>
  );
}

/** My nodelocks with no lock on screen yet: the library's top row and the tree's column, as the library lays them out. */
function Shell({ top, side, children }: { top: ReactNode; side: ReactNode; children: ReactNode }) {
  return (
    <div className={solverStyles.solver}>
      <div className={solverStyles.top}>{top}</div>
      <div className={solverStyles.withSide}>
        {side}
        <div className={solverStyles.withSideMain}>{children}</div>
      </div>
    </div>
  );
}

/** The Custom solver (or the Multiway tab) with a solve open: back to the form for a new spot. */
function NewSpot({ to = CUSTOM_PARAM, label }: { to?: string; label?: string }) {
  const c = useT().nodelock.customSolver;
  return (
    <ToolButton size="sm" onClick={() => go("solver", to)}>
      {label ?? c.newSpot}
    </ToolButton>
  );
}

/**
 * My nodelocks (or the Custom solver, `custom`) on one lock: read from the
 * store when the route names one not open yet (the app reopened on it).
 */
function OpenLock({ id, top, custom }: { id: string; top: ReactNode; custom: boolean }) {
  const t = useT().nodelock;
  const session = useNodelockSession();
  const active = session.active?.row.id === id ? session.active : null;
  const asked = useRef<string | null>(null);
  useEffect(() => {
    if (active || asked.current === id) return;
    asked.current = id;
    void openLock(id, { navigate: false }).then((ok) => {
      if (!ok) replaceParam("solver", custom ? CUSTOM_PARAM : LOCKS_PARAM);
    });
  }, [id, active, custom]);
  const side = useMemo(
    () => (custom ? <NodelockSide openId={id} scope="custom" onEditSpot={editSpotAsNew} /> : <NodelockSide openId={id} />),
    [id, custom],
  );
  if (!active) {
    return (
      <Shell top={top} side={side}>
        <RailLoader label={custom ? t.customSolver.opening : t.opening} centered />
      </Shell>
    );
  }
  return <Library key={session.opened} lock={active} top={top} side={side} />;
}

/** A custom solve's spot as the library shows it: its flop as entered, its chunk the spot's "library", a line for the strip's start. */
function useCustomView(lock: ActiveLock | null): SolverCustom | undefined {
  const c = useT().nodelock.customSolver;
  const root = lock?.custom ?? null;
  const spot = lock?.lockSet.custom ?? null;
  return useMemo(() => {
    if (!root || !spot || !lock) return undefined;
    const board = spot.board.match(/../g) ?? [];
    const bb = (x: number) => `${Math.round(x * 100) / 100} bb`;
    return {
      set: lock.lockSet.spot.set,
      line: lock.lockSet.spot.line,
      flop: lock.lockSet.spot.flop,
      board,
      chunk: root.chunk,
      head: (
        <span className={customStyles.head} title={`${c.headTitle}: ${root.row.name} · ${boardText(board)}`}>
          <strong>{c.head(spot.players[0], spot.players[1], bb(spot.pot), bb(spot.stack))}</strong>
        </span>
      ),
    };
  }, [root, spot, lock, c]);
}

/** `top`: the start of the library's top row (the Library | My nodelocks | Custom switch); `side`: the tree. */
function Library({ lock, top = null, side = null }: { lock: ActiveLock | null; top?: ReactNode; side?: ReactNode }) {
  const base = useSolverHost();
  const param = useRouteParam();
  // Read once: afterwards the library owns the view and only writes it back.
  const [initial] = useState(() => parseSolverParam(param));
  const shown = useRef(lock ? viewParam(lock.summary) : (lastView ?? ""));
  const view = useCallback(() => shown.current, []);
  const nodelock = useNodelockSlot(lock, view);
  const flops = useAppFlopGate();
  const custom = useCustomView(lock);
  const host = useMemo(() => ({ ...base, nodelock, top, side, flops, custom, multiway: multiwayDoor }), [base, nodelock, top, side, flops, custom]);
  const lockId = lock?.row.id ?? null;
  const isCustom = custom !== undefined;
  const onView = useCallback(
    (next: SolverView) => {
      shown.current = solverParam(next);
      if (lockId) {
        replaceParam("solver", lockParam(lockId, shown.current, isCustom));
      } else {
        lastView = shown.current;
        replaceParam("solver", lastView);
        noteLibraryView(next.set, next.line);
      }
    },
    [lockId, isCustom],
  );
  return (
    <SolverHostProvider host={host}>
      <SolverLibrary
        initialSet={initial.set}
        initialLine={initial.line}
        initialFlop={initial.flop}
        initialNode={initial.node}
        initialTurn={initial.turn}
        initialPath={initial.path}
        initialWalk={initial.walk}
        hero={initial.hero}
        onView={onView}
      />
    </SolverHostProvider>
  );
}
