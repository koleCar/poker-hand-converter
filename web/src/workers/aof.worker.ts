/**
 * All-in or Fold tracker worker (docs/AOF-SYNC.md S4).
 *
 * The web's Pool, Adjust and Me answers are the desktop app's, from the same
 * Rust (`rail_aof::tracker`) in the WebAssembly core: each hand's facts
 * (`aofFacts`, with our all-in EV - every board enumerated, so slow for an
 * all-in showdown), then the answers over the facts held here (`AofHands`).
 * Two of these run: one for the questions (quick), one per adjustment job
 * (tens of millions of deals, minutes): the job's worker is terminated to
 * stop it, so the questions never wait behind it.
 *
 * Requests carry an `id`; every answer and every progress message echoes
 * it. JSON text crosses as text: the core reads and writes JSON.
 */

import type { RailCoreAofWasm, RailCoreWasm } from "../../../core/rail-core-wasm/js/index";
import { wasmUrl, type RailCoreGlue } from "../lib/wasm/core";

export type AofWorkerRequest =
  | { id: number; op: "facts"; phfs: string }
  | { id: number; op: "setHands"; facts: string }
  | { id: number; op: "tableSets"; ask: string }
  | { id: number; op: "stakeCounts" }
  | { id: number; op: "pool"; ask: string }
  | { id: number; op: "me"; ask: string }
  | { id: number; op: "spot"; ask: string }
  | { id: number; op: "config" }
  | { id: number; op: "adjustSteps"; players: number }
  /** A job: the facts it reads, and the ask. Progress comes as `progress` messages. */
  | { id: number; op: "adjust"; facts: string; ask: string };

export type AofWorkerResponse =
  | { id: number; ok: true; value: string | number }
  | { id: number; ok: false; error: string }
  | { id: number; progress: { done: number; total: number } };

type Core = RailCoreWasm & RailCoreAofWasm;

let core: Promise<Core> | null = null;
let hands: InstanceType<Core["AofHands"]> | null = null;

function load(): Promise<Core> {
  core ??= (async () => {
    const glue = (await import("../lib/wasm/rail-core/rail_core_wasm.js")) as unknown as RailCoreGlue & RailCoreAofWasm;
    await glue.default({ module_or_path: wasmUrl() });
    return glue as Core;
  })().catch((error: unknown) => {
    core = null;
    throw error;
  });
  return core;
}

function answer(response: AofWorkerResponse): void {
  self.postMessage(response);
}

self.onmessage = async (event: MessageEvent<AofWorkerRequest>) => {
  const request = event.data;
  try {
    const wasm = await load();
    hands ??= new wasm.AofHands();
    let value: string | number;
    switch (request.op) {
      case "facts":
        value = wasm.aofFacts(request.phfs);
        break;
      case "setHands":
        hands.clear();
        value = hands.add(request.facts);
        break;
      case "tableSets":
        value = wasm.aofTableSets(request.ask);
        break;
      case "stakeCounts":
        value = hands.stakeCounts();
        break;
      case "pool":
        value = hands.pool(request.ask);
        break;
      case "me":
        value = hands.me(request.ask);
        break;
      case "spot":
        value = hands.spot(request.ask);
        break;
      case "config":
        value = wasm.aofConfig();
        break;
      case "adjustSteps":
        value = wasm.aofAdjustSteps(request.players);
        break;
      case "adjust": {
        hands.clear();
        hands.add(request.facts);
        value = hands.adjust(
          request.ask,
          (done, total) => answer({ id: request.id, progress: { done, total } }),
          () => false,
        );
        break;
      }
    }
    answer({ id: request.id, ok: true, value });
  } catch (error) {
    answer({ id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) });
  }
};
