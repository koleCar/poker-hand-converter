/**
 * (AoF tracker) Whether the account signed in now is an admin
 * (`account_admin`: the app's kept profile, no network), kept current: read
 * at once, and again whenever the profile or the account changed. `null`
 * until the first answer; `false` outside the app and when signed out.
 */
import { useEffect, useState } from "react";

import { inApp, ipc, onAccountChanged, onProfileChanged } from "./ipc";

export function useAdmin(): boolean | null {
  const [admin, setAdmin] = useState<boolean | null>(inApp ? null : false);
  useEffect(() => {
    if (!inApp) return;
    let live = true;
    const reload = () => {
      ipc
        .accountAdmin()
        .then((answer) => live && setAdmin(answer))
        .catch(() => live && setAdmin(false));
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
  return admin;
}
