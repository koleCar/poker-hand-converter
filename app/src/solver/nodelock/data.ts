/**
 * The nodelocks stored on this computer (`docs/NODELOCK.md` §3), never
 * synced: the store's `nodelock*` commands (`lib/ipc.ts`), plus a signal so
 * the history and the sidebar read again after a change made here.
 *
 * A save replaces the whole row, its chunk included: re-saving a solved row
 * sends its chunk again, and a rename goes through `rename`.
 */
import { ipc, MULTIWAY_SET_ID, type NodeLock, type NodeLockFolder, type NodeLockInput, type NodeLockRow, type NodeLockScope, type RangePreset } from "../../lib/ipc";

export type { NodeLock, NodeLockFolder, NodeLockInput, NodeLockRow, NodeLockScope, RangePreset };

/** The set id custom spots are filed under (`CUSTOM_SET` of `customSpot.ts`). */
export const CUSTOM_SET_ID = "custom";

/** A row of the Custom solver's tree: a custom solve, or a lock made on one. */
export function isCustomRow(row: Pick<NodeLockRow, "set_id">): boolean {
  return row.set_id === CUSTOM_SET_ID;
}

/**
 * A row of the Multiway tab (`docs/MULTIWAY.md` §5 M4): a three-way solve, never a nodelock.
 * `nodelockList` leaves them out; `multiwayList` lists them.
 */
export function isMultiwayRow(row: Pick<NodeLockRow, "set_id">): boolean {
  return row.set_id === MULTIWAY_SET_ID;
}

/** A row's tree: My nodelocks, the Custom solver's or the Multiway tab's. */
export function scopeOfRow(row: Pick<NodeLockRow, "set_id">): NodeLockScope {
  return isMultiwayRow(row) ? "multiway" : isCustomRow(row) ? "custom" : "locks";
}

/** A row or a folder of My nodelocks' tree (§7.1). */
export interface NodelockItem {
  kind: "lock" | "folder";
  id: string;
}

let changed = new Set<() => void>();

/** Hears every save, rename and delete made here. */
export function onNodelocksChanged(listener: () => void): () => void {
  changed.add(listener);
  return () => {
    changed.delete(listener);
  };
}

function announce() {
  const listeners = changed;
  changed = new Set(listeners);
  for (const listener of listeners) listener();
}

export const nodelockData = {
  /** Every nodelock and Custom solve (never a multiway solve), newest change first, without the chunk. */
  list: () => ipc.nodelockList(),
  /** (docs/MULTIWAY.md §5 M4) The Multiway tab's rows, newest change first, without the chunk. */
  multiway: () => ipc.multiwayList(),
  /** One nodelock with its chunk, or null. */
  get: (id: string) => ipc.nodelockGet(id),
  /** Insert (no id) or replace a row, with its chunk; the row's id back. */
  save: async (row: NodeLockInput, result: Uint8Array | null = null) => {
    const saved = await ipc.nodelockSave(row, result);
    announce();
    return saved.id;
  },
  rename: async (id: string, name: string) => {
    await ipc.nodelockRename(id, name);
    announce();
  },
  remove: async (ids: string[]) => {
    await ipc.nodelockDelete(ids);
    announce();
  },

  // The tree (§7.1, §7.5): folders, moves, and deletes with everything under them.
  /** Every folder. */
  folders: () => ipc.nodelockFolders(),
  /** A new folder (no id) or a rename / move of one. */
  saveFolder: async (folder: { id?: string; name: string; parent_id: string | null; sort?: number; scope?: NodeLockScope }) => {
    const saved = await ipc.nodelockFolderSave(folder);
    announce();
    return saved;
  },
  /**
   * Moves root locks and folders into `folder_id` (null: the top level),
   * before `before` (null: its top), or to its end (`atEnd`: after `last`,
   * the last item there that is not moved). False: the store refused (a
   * child lock, a folder into its own subtree).
   */
  move: async (
    items: NodelockItem[],
    to: { folder_id: string | null; before: NodelockItem | null; atEnd?: boolean; last?: NodelockItem | null },
  ) => {
    try {
      if (to.atEnd && to.last) return await ipc.nodelockMove(items, { folder_id: to.folder_id, after: to.last });
      return await ipc.nodelockMove(items, { folder_id: to.folder_id, before: to.before });
    } finally {
      announce();
    }
  },
  /** Saves solves (with their chains and the locks under them) to a file the user picks; null: cancelled. */
  exportFile: (ids: string[], fileName: string) => ipc.solveExport(ids, fileName),
  /** Opens a solve file the user picks and adds its solves; null: cancelled. */
  importFile: async () => {
    try {
      return await ipc.solveImport();
    } finally {
      announce();
    }
  },
  /** What a delete would take: the folders, the locks, and the locks built on them. */
  deletePreview: (locks: string[], folders: string[]) => ipc.nodelockDeletePreview(locks, folders),
  /** Deletes locks (with the locks built on them) and folders (with everything in them), then tells the tree. */
  removeItems: async (locks: string[], folders: string[]) => {
    try {
      if (folders.length) await ipc.nodelockFolderDelete(folders);
      if (locks.length) await ipc.nodelockDelete(locks);
    } finally {
      announce();
    }
  },
};

let presetsChanged = new Set<() => void>();

/** Hears every saved range added, renamed or deleted here. */
export function onPresetsChanged(listener: () => void): () => void {
  presetsChanged.add(listener);
  return () => {
    presetsChanged.delete(listener);
  };
}

function announcePresets() {
  const listeners = presetsChanged;
  presetsChanged = new Set(listeners);
  for (const listener of listeners) listener();
}

/** The Custom solver's saved ranges (`range_presets`), on this computer only. */
export const presetData = {
  list: () => ipc.rangePresets(),
  save: async (preset: { id?: string; name: string; weights: number[] }) => {
    const saved = await ipc.rangePresetSave(preset);
    announcePresets();
    return saved;
  },
  remove: async (ids: string[]) => {
    await ipc.rangePresetDelete(ids);
    announcePresets();
  },
};
