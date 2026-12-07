/**
 * The All-in or Fold tracker's browser cache (docs/AOF-SYNC.md S4): one
 * IndexedDB database, `rail-aof`, with two stores keyed by text:
 *
 *   - `facts`: each hand's facts (`aofFacts`' JSON, our all-in EV in it: the
 *     slow part), under `<owner>|<FACTS_VERSION>|<hand key>`. A hand's facts
 *     never change, so the store only grows (and is dropped with the
 *     version);
 *   - `adjust`: the adjustment of a stake and size (`CachedAdjust`), under
 *     `<owner>|<stake>|<size>`, stale when its data mark or table version
 *     changes (the Rust decides, as the app's does).
 *
 * Without IndexedDB (a private window that refuses it) every read misses and
 * every write is dropped: the tracker computes again, nothing breaks.
 */

/** Bumped when `rail_aof::tracker::facts` reads a hand differently: every hand's facts are made again. */
export const FACTS_VERSION = "aof-facts/1";

const DB = "rail-aof";
const STORES = ["facts", "adjust"] as const;
export type CacheStore = (typeof STORES)[number];

let opened: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  opened ??= new Promise((resolve) => {
    const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    if (!factory) return resolve(null);
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB, 1);
    } catch {
      return resolve(null);
    }
    request.onupgradeneeded = () => {
      for (const store of STORES) {
        if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return opened;
}

/** The values kept under `keys` (`undefined` where none), in their order. */
export async function cacheGetMany<T>(store: CacheStore, keys: readonly string[]): Promise<(T | undefined)[]> {
  const db = await open();
  if (!db || keys.length === 0) return keys.map(() => undefined);
  return new Promise((resolve) => {
    const out: (T | undefined)[] = new Array(keys.length);
    let tx: IDBTransaction;
    try {
      tx = db.transaction(store, "readonly");
    } catch {
      return resolve(keys.map(() => undefined));
    }
    const objects = tx.objectStore(store);
    keys.forEach((key, i) => {
      const request = objects.get(key);
      request.onsuccess = () => {
        out[i] = request.result as T | undefined;
      };
    });
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => resolve(keys.map(() => undefined));
    tx.onabort = () => resolve(keys.map(() => undefined));
  });
}

export async function cacheGet<T>(store: CacheStore, key: string): Promise<T | undefined> {
  return (await cacheGetMany<T>(store, [key]))[0];
}

/** Keep `entries` (dropped quietly when the browser refuses). */
export async function cachePutMany(store: CacheStore, entries: readonly (readonly [string, unknown])[]): Promise<void> {
  const db = await open();
  if (!db || entries.length === 0) return;
  await new Promise<void>((resolve) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(store, "readwrite");
    } catch {
      return resolve();
    }
    const objects = tx.objectStore(store);
    for (const [key, value] of entries) objects.put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

export async function cachePut(store: CacheStore, key: string, value: unknown): Promise<void> {
  await cachePutMany(store, [[key, value]]);
}
