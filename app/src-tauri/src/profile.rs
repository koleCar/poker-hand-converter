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
//! **All-in or Fold access** (AoF tracker AT3, docs/AOF-TRACKER.md §8;
//! 2026-12-06 `20271206120000_aof_access.sql`): the profile also says
//! whether the account may see the All-in or Fold section - an admin, or a
//! Pro account an admin approved, while it has Pro; never under a ban - and
//! until when ([`AccountProfile::aof`]). The answer is kept ([`ProfileState`]), in
//! memory and in the store's `kv` (`account.profile`, with the user id it is
//! for), so the section opens offline too, and closes by itself when the
//! Pro it rests on ends. It is asked for at start, on every account change
//! (sign-in, sign-out, another account) and whenever Settings → Account
//! reads the profile; a failed check is retried after [`RETRY_AFTER`].
//! **A signed-out user never has it**, nor one whose kept answer is another
//! account's. The rule on this side is [`aof_allowed`]; the window asks
//! [`account_aof_allowed`] and hears [`CHANGED_EVENT`]. Like the plan's kept
//! answer, the copy in `kv` is the user's own machine's: it opens the
//! section, and nothing on the server trusts it (`aof_tables` is read under
//! RLS, `has_aof_access`).

use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use rail_sync::ingest::{AccountProfile, AofAccess, IngestClient, IngestError, SetUsernameError};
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

/// The window event when [`account_aof_allowed`] may answer differently.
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
    /// All-in or Fold access and its end. Absent from an answer kept before
    /// 2026-12-06: none (an admin's is read again at start).
    #[serde(default)]
    aof: AofAccess,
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

    /// Whether `user_id` (the account signed in now; `None`: nobody) may
    /// see All-in or Fold at `now_ms`, by the kept answer: the one rule on
    /// the app's side.
    pub fn aof_allowed(&self, user_id: Option<&str>, now_ms: i64) -> bool {
        let kept = self.kept.lock().unwrap_or_else(PoisonError::into_inner);
        match (kept.as_ref(), user_id) {
            (Some(kept), Some(user_id)) => kept.user_id == user_id && kept.aof.holds_at(now_ms),
            _ => false,
        }
    }

    /// When the kept access of `user_id` ends (Unix ms), if it holds now and
    /// has an end: the window is told then.
    fn aof_ends_at(&self, user_id: &str, now_ms: i64) -> Option<i64> {
        let kept = self.kept.lock().unwrap_or_else(PoisonError::into_inner);
        kept.as_ref()
            .filter(|kept| kept.user_id == user_id && kept.aof.holds_at(now_ms))
            .and_then(|kept| kept.aof.until_ms)
    }

    /// Keep an answer; whether what [`ProfileState::aof_allowed`] says for
    /// that account changed (or when it will: its end did).
    fn keep(&self, next: KeptProfile) -> bool {
        let mut kept = self.kept.lock().unwrap_or_else(PoisonError::into_inner);
        let before = kept
            .as_ref()
            .filter(|k| k.user_id == next.user_id)
            .map(|k| k.aof);
        let changed =
            before != Some(next.aof) && (before.is_some_and(|b| b.allowed) || next.aof.allowed);
        *kept = Some(next);
        changed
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

/// Whether the account signed in now may see All-in or Fold (the kept
/// answer, now): an admin, or Pro and approved by an admin, until that Pro
/// ends. The gate of every `aof_*` command and of the section in the window.
pub fn aof_allowed<R: Runtime>(app: &AppHandle<R>) -> bool {
    let user = user_of(app);
    app.try_state::<ProfileState>()
        .is_some_and(|state| state.aof_allowed(user.as_deref(), rail_store::time::now_ms()))
}

/// Ask the server again soon (the account changed).
pub fn check_soon<R: Runtime>(app: &AppHandle<R>) {
    if let Some(state) = app.try_state::<ProfileState>() {
        state.check_soon();
    }
}

/// An answer for `user_id` arrived: keep it (memory and `kv`), tell the
/// window when it changed, and (with AoF access) fetch the AoF tables when
/// the kept copy is old.
fn note<R: Runtime>(app: &AppHandle<R>, user_id: &str, profile: Option<&AccountProfile>) {
    let Some(state) = app.try_state::<ProfileState>() else {
        return;
    };
    let now_ms = rail_store::time::now_ms();
    let kept = KeptProfile {
        user_id: user_id.to_owned(),
        admin: profile.is_some_and(AccountProfile::is_admin),
        aof: profile.map(AccountProfile::aof).unwrap_or_default(),
        fetched_at_ms: now_ms,
    };
    let (admin, aof) = (kept.admin, kept.aof);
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
        log::info!(
            "profile: admin {admin}, aof {} (until {:?})",
            aof.allowed,
            aof.until_ms
        );
        if let Err(error) = app.emit(CHANGED_EVENT, ()) {
            log::debug!("{CHANGED_EVENT}: {error}");
        }
    }
    if aof.holds_at(now_ms) {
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

/// The loop: a check whenever woken (start, an account change), again after
/// [`RETRY_AFTER`] while the last one failed, and when the kept AoF access
/// ends (the Pro it rests on): the server is asked again then (a renewal
/// keeps it), and the window hears the change either way.
async fn run<R: Runtime>(app: AppHandle<R>, client: IngestClient) {
    let mut retry: Option<tokio::time::Instant> = None;
    loop {
        let Some(state) = app.try_state::<ProfileState>() else {
            return;
        };
        let ends = user_of(&app)
            .and_then(|user| state.aof_ends_at(&user, rail_store::time::now_ms()))
            .map(|until_ms| {
                let wait = until_ms.saturating_sub(rail_store::time::now_ms()).max(0);
                tokio::time::Instant::now()
                    + Duration::from_millis(u64::try_from(wait).unwrap_or(0))
            });
        let at = match (retry, ends) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        };
        match at {
            Some(at) => {
                tokio::select! {
                    () = tokio::time::sleep_until(at) => {
                        if ends.is_some_and(|ends| ends <= tokio::time::Instant::now()) {
                            log::info!("profile: the AoF access ended");
                            if let Err(error) = app.emit(CHANGED_EVENT, ()) {
                                log::debug!("{CHANGED_EVENT}: {error}");
                            }
                        }
                    }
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
            // Signed out: nobody has AoF access; the window hears the
            // account change itself.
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

/// Whether the account signed in now may see All-in or Fold ([`aof_allowed`]:
/// the kept answer, now, no network): the AoF screen and its Settings show
/// only then.
#[tauri::command]
pub async fn account_aof_allowed<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    Ok(aof_allowed(&app))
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

    fn kept(user_id: &str, allowed: bool, until_ms: Option<i64>) -> KeptProfile {
        KeptProfile {
            user_id: user_id.to_owned(),
            admin: false,
            aof: AofAccess { allowed, until_ms },
            fetched_at_ms: 1,
        }
    }

    /// Signed out never has access; the kept answer counts only for its own
    /// account, and only until its end.
    #[test]
    fn only_the_kept_accounts_own_access_counts_until_it_ends() {
        let s = state(Some(kept("u1", true, None)));
        assert!(s.aof_allowed(Some("u1"), 5));
        assert!(!s.aof_allowed(None, 5), "signed out");
        assert!(!s.aof_allowed(Some("u2"), 5), "another account");
        assert!(!state(Some(kept("u1", false, None))).aof_allowed(Some("u1"), 5));
        assert!(!state(None).aof_allowed(Some("u1"), 5));
        let until = state(Some(kept("u1", true, Some(10))));
        assert!(until.aof_allowed(Some("u1"), 9));
        assert!(!until.aof_allowed(Some("u1"), 10), "the Pro ended");
        assert_eq!(until.aof_ends_at("u1", 9), Some(10));
        assert_eq!(until.aof_ends_at("u1", 10), None, "already over");
        assert_eq!(until.aof_ends_at("u2", 9), None);
        assert_eq!(s.aof_ends_at("u1", 9), None, "no end");
    }

    #[test]
    fn keeping_says_when_the_answer_changed() {
        let s = state(None);
        assert!(s.keep(kept("u1", true, None)), "now allowed");
        assert!(!s.keep(kept("u1", true, None)), "the same");
        assert!(
            !s.keep(kept("u2", false, None)),
            "another account, not allowed"
        );
        assert!(!s.aof_allowed(Some("u1"), 0), "u1's answer is replaced");
        assert!(s.keep(kept("u2", true, Some(10))));
        assert!(
            s.keep(kept("u2", true, Some(20))),
            "a renewal moves the end"
        );
        assert!(s.keep(kept("u2", false, None)), "no longer");
        assert!(!s.keep(kept("u2", false, None)));
    }

    #[test]
    fn the_kept_answer_reads_back() {
        let one = kept("u1", true, Some(7));
        let text = serde_json::to_string(&one).expect("json");
        assert_eq!(
            text,
            r#"{"userId":"u1","admin":false,"aof":{"allowed":true,"untilMs":7},"fetchedAtMs":1}"#
        );
        let back: KeptProfile = serde_json::from_str(&text).expect("read");
        assert_eq!(back, one);
    }

    /// An answer kept before AoF access existed reads as no access.
    #[test]
    fn an_answer_kept_before_reads_as_no_access() {
        let back: KeptProfile =
            serde_json::from_str(r#"{"userId":"u1","admin":true,"fetchedAtMs":1}"#).expect("read");
        assert_eq!(back.aof, AofAccess::default());
        assert!(!state(Some(back)).aof_allowed(Some("u1"), 0));
    }
}
