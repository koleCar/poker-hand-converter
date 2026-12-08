/**
 * The Trainer's sessions in the account (`20271116090000_trainer_sessions.sql`):
 * the web's `SessionDirectory` (`components/trainer/sessions.ts`). The account
 * keeps each session's name and settings - written by `save_trainer_session`,
 * read by `trainer_session_list` - so every device signed in lists the same
 * sessions. Their answers stay in this browser (`syncedSessionStore`):
 * `record_trainer_session_answers` is no longer called.
 */

import { accountSessionsOf, type SessionDirectory } from "../../components/trainer/sessions";
import { rpc } from "./client";

export function accountSessionDirectory(): SessionDirectory {
  return {
    async list() {
      return accountSessionsOf(await rpc<unknown>("trainer_session_list", { p_today_from: null }));
    },
    async save(session) {
      await rpc("save_trainer_session", {
        p_id: session.id,
        p_name: session.name.trim().slice(0, 60),
        p_settings: session.fields,
        p_archived: session.archived,
      });
    },
  };
}
