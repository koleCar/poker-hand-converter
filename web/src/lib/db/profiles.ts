/**
 * Profiles and usernames — the client half of
 * `supabase/migrations/20261007090000_forum_identity.sql`.
 *
 * `profiles` has no client grants at all, not even SELECT on your own row
 * (a self-select policy would hand an account its own shadowban flag). So the
 * owner reads through `my_profile()` and writes through `set_username()`, and
 * everybody else reads `profiles_public` — server-side, in
 * `lib/server/profiles.ts`.
 */

import { rpc } from "./client";

export type ProfileRole = "member" | "moderator" | "admin";

export interface MyProfile {
  id: string;
  username: string;
  /** Still on the `user_xxxxxxxx` name handed out at signup. */
  provisional: boolean;
  usernameChangedAt: string | null;
  /** Always null since the name is chosen once (`20271116130500_username_set_once.sql`). */
  nextUsernameChangeAt: string | null;
  role: ProfileRole;
  karma: number;
  /** `YYYY-MM-DD`, UTC. */
  joinedOn: string;
  bannedUntil: string | null;
  banReason: string | null;
  /**
   * Null when the account may post; otherwise the sentence the server will
   * raise if it tries. The UI shows it verbatim rather than re-deriving the
   * rules, so the form and the server cannot disagree.
   */
  postingBlockReason: string | null;
  /**
   * (AoF access, `20271206120000_aof_access.sql`) The server's rule now: an
   * admin, or Pro and approved by an admin. Absent from an older server.
   */
  aofAccess?: boolean;
  /** When the Pro that access rests on ends (UTC ISO); null: no end known, or an admin. */
  aofAccessUntil?: string | null;
}

export interface UsernameChange {
  username: string;
  changedAt: string | null;
  nextChangeAt: string | null;
}

/** The caller's profile, or null when signed out. */
export async function fetchMyProfile(): Promise<MyProfile | null> {
  return rpc<MyProfile | null>("my_profile");
}

/**
 * Chooses the caller's username, once: a chosen name cannot be changed.
 *
 * Every refusal — shape, reserved, taken, "already set" — comes back as
 * an error whose message is already the sentence to show. `rpc()` prefixes it
 * with the function name for logs; {@link usernameErrorMessage} strips that.
 */
export async function setUsername(username: string): Promise<UsernameChange> {
  return rpc<UsernameChange>("set_username", { p_username: username.trim() });
}

/** The user-facing part of a `set_username` failure. */
export function usernameErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^set_username:\s*/, "");
}

