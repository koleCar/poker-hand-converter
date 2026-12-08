/**
 * (All-in or Fold: Pool, Adjust, Me) The shared tracker's source in the
 * desktop app (`@rail/ui/aof/tracker/source`'s `AofTrackerSource`; the web's
 * is `web/src/lib/aof/trackerSource.ts`): the app's `aof_*` commands over
 * the store (`app/src-tauri/src/aof.rs`), unchanged:
 *
 *   - `pool`, `me`, `spotDecisions`, `config` (with `aof_settings`), `hand`;
 *   - `adjust` (`aof_adjust`: the job on the app's threads), its progress
 *     and end through the `aof-adjust` event, `adjustCancel`;
 *   - the Fortune wins entered (`aof_fortune_*`, synced with the account).
 *
 * One object for the app (module level): the tracker wants a stable source.
 */
import type { AofTrackerSource } from "@rail/ui/aof/tracker/source";

import { ipc, onAofAdjust } from "./ipc";

export const aofTrackerSource: AofTrackerSource = {
  pool: (stake, players) => ipc.aofPool(stake, players),
  adjust: (stake, players) => ipc.aofAdjust(stake, players),
  onAdjust: (listener) => onAofAdjust(listener),
  adjustCancel: () => ipc.aofAdjustCancel(),
  me: (stake, players) => ipc.aofMe(stake, players),
  spotDecisions: (stake, players, spot) => ipc.aofSpotDecisions(stake, players, spot),
  config: () => Promise.all([ipc.aofConfig(), ipc.aofSettings()]),
  hand: (handKey) => ipc.aofHand(handKey),
  fortuneList: (stake) => ipc.aofFortuneList(stake),
  fortuneAdd: (wonAt, amount, stake, note) => ipc.aofFortuneAdd(wonAt, amount, stake, note),
  fortuneDelete: (row) => ipc.aofFortuneDelete(Number(row.id)),
};
