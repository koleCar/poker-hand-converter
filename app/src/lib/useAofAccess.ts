/**
 * (AoF tracker) Whether the account signed in now may see All-in or Fold: an
 * admin, or a Pro account an admin approved, while it has Pro
 * (`account_aof_allowed`: the app's kept profile, no network). Kept current:
 * read at once, and again whenever the profile or the account changed (the
 * app also says so when the Pro it rests on ends). `null` until the first
 * answer; `false` outside the app and when signed out.
 */
import { useEffect, useState } from "react";

import { inApp, ipc, onAccountChanged, onProfileChanged } from "./ipc";

export function useAofAccess(): boolean | null {
  const [allowed, setAllowed] = useState<boolean | null>(inApp ? null : false);
  useEffect(() => {
    if (!inApp) return;
    let live = true;
    const reload = () => {
      ipc
        .accountAofAllowed()
        .then((answer) => live && setAllowed(answer))
        .catch(() => live && setAllowed(false));
    };
    reload();
    const stopProfile = onProfileChanged(reload);
    const stopAccount = onAccountChanged(reload);
    return () => {
      live = false;
      stopProfile();
      stopAccount();
    };
  }, []);
  return allowed;
}
