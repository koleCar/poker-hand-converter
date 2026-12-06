"use client";

import { AofScreen } from "@rail/ui/aof/AofScreen";
import { aofSource } from "../../lib/db/aof";

/**
 * `/admin/aof`: the shared All-in or Fold view (`@rail/ui/aof/AofScreen`) on
 * `aof_tables` under RLS (`aofSource`); "Admins only" for anyone else. The
 * desktop app mounts the same view with its own source.
 */
export function AdminAof() {
  return <AofScreen source={aofSource} />;
}
