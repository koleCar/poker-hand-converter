/* tslint:disable */
/* eslint-disable */

/**
 * The tracker's hands in the web's worker, and its answers over them.
 */
export class AofHands {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Add facts (`aofFacts`' JSON); returns how many hands are held.
     */
    add(facts: string): number;
    /**
     * The adjustment, on this thread (a worker's): `progress(done, total)`
     * after each run, `stop()` asked between waves of deals.
     */
    adjust(ask: string, progress: Function, stop: Function): string;
    clear(): void;
    me(ask: string): string;
    constructor();
    pool(ask: string): string;
    spot(ask: string): string;
    /**
     * The hands per stake and table size, as JSON text.
     */
    stakeCounts(): string;
    readonly size: number;
}

/**
 * `anonymise(bytes)`: the shareable sample of a file, as JSON text.
 */
export function anonymise(bytes: Uint8Array): string;

/**
 * `aofAdjustSteps(players)`: the runs an adjustment takes at a table size.
 */
export function aofAdjustSteps(players: number): number;

/**
 * `aofConfig()`: GG's stakes and tiers, as JSON text.
 */
export function aofConfig(): string;

/**
 * `aofFacts(phfsJson)`: each PHF hand's tracker facts (`null` for one that
 * is no AoF hand), as JSON text. Slow for an all-in showdown of ours (every
 * board is enumerated for its EV): the web caches the answer per hand.
 */
export function aofFacts(phfs: string): string;

/**
 * `aofTableSets(askJson)`: the served `aof_tables` rows (`{ rows: [{ id,
 * label, updatedAt, data }], settings? }`) checked as the app checks a
 * download, each with its stake, size, tier and whether the tracker uses
 * it, as JSON text.
 */
export function aofTableSets(ask: string): string;

/**
 * `convert(bytes, filename, optionsJson)`: one dropped file through the
 * whole pipeline; returns the `rail-convert/1` document as JSON text.
 * Throws on bad options. `optionsJson` must carry `parsedAt`.
 */
export function convert(bytes: Uint8Array, filename: string, options: string): string;

/**
 * `detect(bytes)`: decoding and the detection ranking, as JSON text.
 */
export function detect(bytes: Uint8Array): string;

/**
 * The facade's document format and the PHF schema it writes, as JSON text:
 * `{ "convert": "rail-convert/1", "phf": "phf/1" }`.
 */
export function formats(): string;

/**
 * `serialize(phfJson)`: the standard text of one PHF hand, or of an array
 * of hands (a file). Throws when the JSON is not PHF.
 */
export function serialize(phf: string): string;

/**
 * `split(bytes)`: decoding, the detection ranking, the top parser's name
 * and its split of the file into hand chunks, as JSON text (the web's
 * batched conversion, R4.1).
 */
export function split(bytes: Uint8Array): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_aofhands_free: (a: number, b: number) => void;
    readonly anonymise: (a: number, b: number) => [number, number];
    readonly aofAdjustSteps: (a: number) => number;
    readonly aofConfig: () => [number, number, number, number];
    readonly aofFacts: (a: number, b: number) => [number, number, number, number];
    readonly aofTableSets: (a: number, b: number) => [number, number, number, number];
    readonly aofhands_add: (a: number, b: number, c: number) => [number, number, number];
    readonly aofhands_adjust: (a: number, b: number, c: number, d: any, e: any) => [number, number, number, number];
    readonly aofhands_clear: (a: number) => void;
    readonly aofhands_me: (a: number, b: number, c: number) => [number, number, number, number];
    readonly aofhands_new: () => number;
    readonly aofhands_pool: (a: number, b: number, c: number) => [number, number, number, number];
    readonly aofhands_size: (a: number) => number;
    readonly aofhands_spot: (a: number, b: number, c: number) => [number, number, number, number];
    readonly aofhands_stakeCounts: (a: number) => [number, number, number, number];
    readonly convert: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly detect: (a: number, b: number) => [number, number];
    readonly formats: () => [number, number];
    readonly serialize: (a: number, b: number) => [number, number, number, number];
    readonly split: (a: number, b: number) => [number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
