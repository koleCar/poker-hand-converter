//! The account's public name (2026-11-16): what other people see instead of
//! the email. Settings → Account shows it, and while it is still the
//! provisional `user_xxxxxxxx` from signup the account chooses its own -
//! once; it cannot be changed afterwards (`rail_sync::ingest::profile`,
//! `20271116130500_username_set_once.sql`).
//!
//! Errors the window acts on come back as codes ([`SIGNED_OUT`],
//! [`UNAVAILABLE`], [`UNREACHABLE`]); a refusal of the name (taken, reserved,
//! its shape, already chosen) is the server's sentence, shown as it is.
//!
//! **Admin** (AoF tracker AT3, docs/AOF-TRACKER.md §8): the profile also
//! says whether the account is an admin ([`AccountProfile::is_admin`]). The
//! answer is kept ([`ProfileState`]), in memory and in the store's `kv`
//! (`account.profile`, with the user id it is for), so the owner's admin-only
//! All-in or Fold screen opens offline too. It is asked for at start, on every
//! account change (sign-in, sign-out, another account) and whenever Settings →
//! Account reads the profile; a failed check is retried after
//! [`RETRY_AFTER`]. **A signed-out user is never an admin**, nor one whose
//! kept answer is another account's. The window asks [`account_admin`] and
//! hears [`CHANGED_EVENT`]. Like the plan's kept answer, the copy in `kv` is
//! the user's own machine's: it opens the screen, and nothing on the server
//! trusts it (`aof_tables` is readable by admins only, under RLS).

use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use rail_sync::ingest::{AccountProfile, IngestClient, IngestError, SetUsernameError};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tokio::sync::Notify;

use crate::account::AccountState;
use crate::commands::StoreState;

/// Not signed in.
pub const SIGNED_OUT: &str = "signedOut";
/// This build has no account (no Supabase configured).
pub const UNAVAILABLE: &str = "unavailable";
/// No answer from the server (offline, a timeout, a `5xx`).
pub const UNREACHABLE: &str = "unreachable";

/// The window event when [`account_admin`] may answer differently.
pub const CHANGED_EVENT: &str = "profile-changed";

/// `kv`: the last profile answer, for the account it is for.
pub const KEPT_KEY: &str = "account.profile";

/// After a failed check (offline, the server down).
pub const RETRY_AFTER: Duration = Duration::from_secs(15 * 60);

pub(crate) fn code_of(error: IngestError) -> String {
    match error {
        IngestError::SignedOut | IngestError::Unauthorized => SIGNED_OUT.to_owned(),
        IngestError::Transient(_) => UNREACHABLE.to_owned(),
        other => other.to_string(),
    }
}

/// The kept answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeptProfile {
    user_id: String,
    admin: bool,
    /// When the server said so (Unix ms).
    fetched_at_ms: i64,
}

/// The app's state: the kept answer and the check loop's wake-up.
#[derive(Debug)]
pub struct ProfileState {
    kept: Mutex<Option<KeptProfile>>,
    wake: Notify,
}

impl ProfileState {
    /// Read the kept answer from the store.
    pub fn new(store: &StoreState) -> Self {
        let kept = store
            .store
            .as_ref()
            .and_then(|store| store.reader().kv(KEPT_KEY).ok().flatten())
            .and_then(|text| serde_json::from_str(&text).ok());
        Self {
            kept: Mutex::new(kept),
            wake: Notify::new(),
        }
    }

    /// Whether `user_id` (the account signed in now; `None`: nobody) is an
    /// admin, by the kept answer.
    pub fn is_admin(&self, user_id: Option<&str>) -> bool {
        let kept = self.kept.lock().unwrap_or_else(PoisonError::into_inner);
        match (kept.as_ref(), user_id) {
            (Some(kept), Some(user_id)) => kept.admin && kept.user_id == user_id,
            _ => false,
        }
    }

    /// Keep an answer; whether what [`ProfileState::is_admin`] says for
    /// that account changed.
    fn keep(&self, next: KeptProfile) -> bool {
        let mut kept = self.kept.lock().unwrap_or_else(PoisonError::into_inner);
        let before = kept
            .as_ref()
            .is_some_and(|k| k.admin && k.user_id == next.user_id);
        let after = next.admin;
        *kept = Some(next);
        before != after
    }

    /// Look again soon.
    pub fn check_soon(&self) {
        self.wake.notify_one();
    }
}

fn user_of<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.try_state::<AccountState>()
        .and_then(|state| state.0.as_ref().and_then(|account| account.user()))
        .map(|(id, _)| id)
}

/// Whether the account signed in now is an admin (the kept answer). The
/// gate of every `aof_*` command.
pub fn is_admin<R: Runtime>(app: &AppHandle<R>) -> bool {
    let user = user_of(app);
    app.try_state::<ProfileState>()
        .is_some_and(|state| state.is_admin(user.as_deref()))
}

/// Ask the server again soon (the account changed).
pub fn check_soon<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<ProfileState>() {
        state.check_soon();
    }
}

/// An answer for `user_id` arrived: keep it (memory and `kv`), tell the
/// window when it changed, and (an admin) fetch the AoF tables when the kept
/// copy is old.
fn note<R: Runtime>(app: &AppHandle<R>, user_id: &str, profile: Option<&AccountProfile>) {
    let Some(state) = app.try_state::<ProfileState>() else {
        return;
    };
    let kept = KeptProfile {
        user_id: user_id.to_owned(),
        admin: profile.is_some_and(AccountProfile::is_admin),
        fetched_at_ms: rail_store::time::now_ms(),
    };
    let admin = kept.admin;
    let writer = app
        .try_state::<StoreState>()
        .and_then(|store| store.store.as_ref().map(rail_store::Store::writer));
    if let Some(Ok(writer)) = writer
        && let Ok(text) = serde_json::to_string(&kept)
        && let Err(error) = writer.set_kv(KEPT_KEY, &text)
    {
        log::warn!("profile: the answer was not kept: {error}");
    }
    if state.keep(kept) {
        log::info!("profile: admin {admin}");
        if let Err(error) = app.emit(CHANGED_EVENT, ()) {
            log::debug!("{CHANGED_EVENT}: {error}");
        }
    }
    if admin {
        crate::aof::refresh_if_stale(app);
    }
}

/// Manage the state and start the check loop. Called once from `setup`,
/// after the store and the account; it never waits on the network there.
pub fn setup<R: Runtime>(app: &AppHandle<R>) {
    let Some(store) = app.try_state::<StoreState>() else {
        return;
    };
    app.manage(ProfileState::new(&store));
    let client = app
        .try_state::<AccountState>()
        .and_then(|state| state.0.clone())
        .and_then(|account| IngestClient::new(account.config()).ok());
    let Some(client) = client else {
        return;
    };
    check_soon(app);
    let handle = app.clone();
    tauri::async_runtime::spawn(async move { run(handle, client).await });
}

/// The loop: a check whenever woken (start, an account change), and again
/// after [`RETRY_AFTER`] while the last one failed.
async fn run<R: Runtime>(app: AppHandle<R>, client: IngestClient) {
    let mut retry: Option<tokio::time::Instant> = None;
    loop {
        let Some(state) = app.try_state::<ProfileState>() else {
            return;
        };
        match retry {
            Some(at) => {
                tokio::select! {
                    () = tokio::time::sleep_until(at) => {}
                    () = state.wake.notified() => {}
                }
            }
            None => state.wake.notified().await,
        }
        retry = None;
        let account = app
            .try_state::<AccountState>()
            .and_then(|state| state.0.clone());
        let Some(account) = account else {
            return;
        };
        let Some((user_id, _)) = account.user() else {
            // Signed out: nobody is an admin; the window hears the account
            // change itself.
            continue;
        };
        match client.my_profile_as(account.as_ref()).await {
            Ok(profile) => {
                // Signed out or switched while the call ran: not this
                // account's answer (the change woke the loop again).
                if account.user().map(|(id, _)| id).as_deref() == Some(user_id.as_str()) {
                    note(&app, &user_id, profile.as_ref());
                }
            }
            Err(IngestError::SignedOut | IngestError::Unauthorized) => {}
            Err(error) => {
                log::info!("profile: no answer ({error}); keeping what was kept");
                retry = Some(tokio::time::Instant::now() + RETRY_AFTER);
            }
        }
    }
}

/// Whether the account signed in now is an admin (the kept answer, no
/// network): the AoF screen and its Settings show only then.
#[tauri::command]
pub async fn account_admin<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    Ok(is_admin(&app))
}

/// The signed-in account's name; `None` when the server has no profile for it.
#[tauri::command]
pub async fn account_profile<R: Runtime>(
    app: AppHandle<R>,
    account: State<'_, AccountState>,
) -> Result<Option<AccountProfile>, String> {
    let account = account.0.clone().ok_or_else(|| UNAVAILABLE.to_owned())?;
    let Some((user_id, _)) = account.user() else {
        return Err(SIGNED_OUT.to_owned());
    };
    let client = IngestClient::new(account.config()).map_err(code_of)?;
    let profile = client
        .my_profile_as(account.as_ref())
        .await
        .map_err(code_of)?;
    if account.user().map(|(id, _)| id).as_deref() == Some(user_id.as_str()) {
        note(&app, &user_id, profile.as_ref());
    }
    Ok(profile)
}

/// Choose the account's name, once. The name as the server kept it.
#[tauri::command]
pub async fn account_set_username(
    account: State<'_, AccountState>,
    username: String,
) -> Result<String, String> {
    let account = account.0.clone().ok_or_else(|| UNAVAILABLE.to_owned())?;
    if account.user().is_none() {
        return Err(SIGNED_OUT.to_owned());
    }
    let client = IngestClient::new(account.config()).map_err(code_of)?;
    client
        .set_username_as(account.as_ref(), &username)
        .await
        .map_err(|error| match error {
            SetUsernameError::Refused(sentence) => sentence,
            SetUsernameError::Ingest(error) => code_of(error),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(kept: Option<KeptProfile>) -> ProfileState {
        ProfileState {
            kept: Mutex::new(kept),
            wake: Notify::new(),
        }
    }

    fn kept(user_id: &str, admin: bool) -> KeptProfile {
        KeptProfile {
            user_id: user_id.to_owned(),
            admin,
            fetched_at_ms: 1,
        }
    }

    /// Signed out is never an admin; the kept answer counts only for its
    /// own account.
    #[test]
    fn only_the_kept_admins_own_account_is_an_admin() {
        let admin = state(Some(kept("u1", true)));
        assert!(admin.is_admin(Some("u1")));
        assert!(!admin.is_admin(None), "signed out");
        assert!(!admin.is_admin(Some("u2")), "another account");
        assert!(!state(Some(kept("u1", false))).is_admin(Some("u1")));
        assert!(!state(None).is_admin(Some("u1")));
    }

    #[test]
    fn keeping_says_when_the_answer_changed() {
        let s = state(None);
        assert!(s.keep(kept("u1", true)), "now an admin");
        assert!(!s.keep(kept("u1", true)), "the same");
        assert!(!s.keep(kept("u2", false)), "another account, not one");
        assert!(!s.is_admin(Some("u1")), "u1's answer is replaced");
        assert!(s.keep(kept("u2", true)));
        assert!(s.keep(kept("u2", false)), "no longer");
    }

    #[test]
    fn the_kept_answer_reads_back() {
        let text = serde_json::to_string(&kept("u1", true)).expect("json");
        assert_eq!(text, r#"{"userId":"u1","admin":true,"fetchedAtMs":1}"#);
        let back: KeptProfile = serde_json::from_str(&text).expect("read");
        assert_eq!(back, kept("u1", true));
    }
}
