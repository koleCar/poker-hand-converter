//! The account's public name, as the desktop app reads and sets it:
//!
//! - `my_profile()` (`20261007090000_forum_identity.sql`): the username and
//!   whether it is still the provisional `user_xxxxxxxx` from signup;
//! - `set_username(p_username)`: choose it, once
//!   (`20271116130500_username_set_once.sql`). A refusal (the shape, taken,
//!   reserved, already chosen) is SQLSTATE `22023` with the sentence to show,
//!   which comes back as [`SetUsernameError::Refused`].
//!
//! The name is what other people see instead of the email.
//!
//! (AoF tracker AT3) The profile also says whether the account is an admin
//! (`role = 'admin'`, not banned: what the server's `is_admin()` checks): the
//! app shows the admin-only All-in or Fold screen and runs its commands
//! only then ([`AccountProfile::is_admin`]).
//!
//! (2026-12-06, `20271206120000_aof_access.sql`) The section is no longer
//! the admins' alone: an admin, or a Pro account an admin approved, while it
//! has Pro. The server works that out (`aof_access_of`) and says
//! `aofAccess` and `aofAccessUntil` (when the Pro it rests on ends, UTC;
//! null: no end known); [`AccountProfile::aof`] reads them into an
//! [`AofAccess`], which [`AofAccess::holds_at`] asks at a given instant.

use serde::Deserialize;

use super::{IngestClient, IngestError, PostgrestError, TokenSource, error_of, with_token};
use crate::auth::{ApiError, Secret};

/// The part of `my_profile()` the app shows.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountProfile {
    pub username: String,
    /// Still the name handed out at signup: the account can choose its own.
    pub provisional: bool,
    /// `profiles.role`: `member`, `moderator` or `admin`. Absent from a
    /// server older than the field: not an admin.
    #[serde(default)]
    pub role: Option<String>,
    /// Set only while a ban lasts (ISO time).
    #[serde(default)]
    pub banned_until: Option<String>,
    /// The server's All-in or Fold rule, at the call: an admin, or Pro now
    /// and approved by an admin. Absent from an older server: no (an admin
    /// still has it, [`AccountProfile::aof`]).
    #[serde(default)]
    pub aof_access: bool,
    /// When the Pro that [`AccountProfile::aof_access`] rests on ends
    /// (`2027-01-31T23:59:59.000Z`); `None`: no end known, or an admin.
    #[serde(default)]
    pub aof_access_until: Option<String>,
}

/// All-in or Fold access as the server last said it: whether, and until
/// when (Unix ms; `None`: no end known).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AofAccess {
    pub allowed: bool,
    #[serde(default)]
    pub until_ms: Option<i64>,
}

impl AofAccess {
    /// The rule on the app's side: allowed, and its end (the Pro's) not
    /// reached at `now_ms`.
    pub fn holds_at(&self, now_ms: i64) -> bool {
        self.allowed && self.until_ms.is_none_or(|until| now_ms < until)
    }
}

impl AccountProfile {
    /// An admin, as the server's `is_admin()` has it: `role = 'admin'` and
    /// no ban in force.
    pub fn is_admin(&self) -> bool {
        self.role.as_deref() == Some("admin") && self.banned_until.is_none()
    }

    /// All-in or Fold access: never while a ban is in force; an admin
    /// always (no end); else the server's `aofAccess` until
    /// `aofAccessUntil`. An end that does not read is no access (the server
    /// always writes `...Z`).
    pub fn aof(&self) -> AofAccess {
        if self.banned_until.is_some() {
            return AofAccess::default();
        }
        if self.is_admin() {
            return AofAccess {
                allowed: true,
                until_ms: None,
            };
        }
        match self.aof_access_until.as_deref() {
            None => AofAccess {
                allowed: self.aof_access,
                until_ms: None,
            },
            Some(text) => match rail_store::time::ms_from_iso(text) {
                Some(until_ms) => AofAccess {
                    allowed: self.aof_access,
                    until_ms: Some(until_ms),
                },
                None => AofAccess::default(),
            },
        }
    }
}

/// Why `set_username` did not set the name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SetUsernameError {
    /// The server's sentence (`22023`): taken, reserved, the shape, or the
    /// name is already chosen.
    Refused(String),
    /// Anything else: signed out, offline, ...
    Ingest(IngestError),
}

impl From<IngestError> for SetUsernameError {
    fn from(error: IngestError) -> Self {
        Self::Ingest(error)
    }
}

/// The username a `set_username` answer names.
#[derive(Deserialize)]
struct UsernameChange {
    username: String,
}

impl IngestClient {
    /// The signed-in account's profile; `None` when the database has none for
    /// it (an account created while the signup trigger was missing).
    pub async fn my_profile(&self, token: &Secret) -> Result<Option<AccountProfile>, IngestError> {
        let bytes = self.call(token, "my_profile", "{}".to_owned()).await?;
        serde_json::from_slice::<Option<AccountProfile>>(&bytes)
            .map_err(|_| IngestError::Transient("unreadable profile".into()))
    }

    /// [`IngestClient::my_profile`] with the account's token (one refresh and
    /// retry after a `401`).
    pub async fn my_profile_as(
        &self,
        account: &impl TokenSource,
    ) -> Result<Option<AccountProfile>, IngestError> {
        with_token(
            account,
            |token| async move { self.my_profile(&token).await },
        )
        .await
    }

    /// Choose the account's username, once. The name as the server kept it.
    pub async fn set_username(
        &self,
        token: &Secret,
        username: &str,
    ) -> Result<String, SetUsernameError> {
        let body = serde_json::json!({ "p_username": username.trim() }).to_string();
        let response = self
            .http
            .post(self.endpoint("set_username"))
            .body(body)
            .header("apikey", self.anon_key.expose())
            .bearer_auth(token.expose())
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|error| IngestError::Transient(error.without_url().to_string()))?;
        let status = response.status().as_u16();
        let bytes = response
            .bytes()
            .await
            .map_err(|error| IngestError::Transient(error.without_url().to_string()))?;
        if (200..300).contains(&status) {
            return serde_json::from_slice::<UsernameChange>(&bytes)
                .map(|change| change.username)
                .map_err(|_| IngestError::Transient("unreadable answer".into()).into());
        }
        if let Some(message) = refusal_of(&bytes) {
            return Err(SetUsernameError::Refused(message));
        }
        Err(error_of(status, &bytes).into())
    }

    /// [`IngestClient::set_username`] with the account's token (one refresh
    /// and retry after a `401`).
    pub async fn set_username_as(
        &self,
        account: &impl TokenSource,
        username: &str,
    ) -> Result<String, SetUsernameError> {
        let token = account.access_token().await.ok_or(IngestError::SignedOut)?;
        match self.set_username(&token, username).await {
            Err(SetUsernameError::Ingest(IngestError::Unauthorized)) => {}
            other => return other,
        }
        // The session may have been revoked or rotated elsewhere: refresh once.
        match account.refresh().await {
            Ok(()) => {}
            Err(ApiError::Rejected { .. }) => return Err(IngestError::SignedOut.into()),
            Err(ApiError::Transient(why)) => return Err(IngestError::Transient(why).into()),
        }
        let token = account.access_token().await.ok_or(IngestError::SignedOut)?;
        self.set_username(&token, username).await
    }
}

/// A `22023` refusal's sentence, kept short and printable.
fn refusal_of(body: &[u8]) -> Option<String> {
    let error = serde_json::from_slice::<PostgrestError>(body).ok()?;
    if error.code.as_deref() != Some("22023") {
        return None;
    }
    let message = error.message?;
    let message = message.trim();
    (!message.is_empty() && message.len() <= 300 && !message.chars().any(char::is_control))
        .then(|| message.to_owned())
}

#[cfg(test)]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_profile_the_app_shows() {
        let bytes = br#"{"id":"x","username":"river_rat","provisional":false,"role":"member","karma":3,"bannedUntil":null}"#;
        let profile: Option<AccountProfile> = serde_json::from_slice(bytes).unwrap();
        assert_eq!(
            profile,
            Some(AccountProfile {
                username: "river_rat".into(),
                provisional: false,
                role: Some("member".into()),
                banned_until: None,
                aof_access: false,
                aof_access_until: None,
            })
        );
        assert!(!profile.unwrap().is_admin());
        let none: Option<AccountProfile> = serde_json::from_slice(b"null").unwrap();
        assert_eq!(none, None);
    }

    /// (AT3) Only `role = 'admin'` without a ban in force is an admin; a
    /// server that sends no role (older) makes nobody one.
    #[test]
    fn an_admin_is_role_admin_and_not_banned() {
        let read = |json: &str| serde_json::from_str::<AccountProfile>(json).unwrap();
        assert!(read(r#"{"username":"a","provisional":false,"role":"admin"}"#).is_admin());
        assert!(
            read(r#"{"username":"a","provisional":false,"role":"admin","bannedUntil":null}"#)
                .is_admin()
        );
        assert!(
            !read(
                r#"{"username":"a","provisional":false,"role":"admin","bannedUntil":"2099-01-01T00:00:00+00:00"}"#
            )
            .is_admin()
        );
        assert!(!read(r#"{"username":"a","provisional":false,"role":"moderator"}"#).is_admin());
        assert!(!read(r#"{"username":"a","provisional":false,"role":"Admin"}"#).is_admin());
        assert!(!read(r#"{"username":"a","provisional":false}"#).is_admin());
    }

    /// (2026-12-06) AoF access: an admin always; otherwise the server's
    /// `aofAccess` until `aofAccessUntil`; an older server says nothing (no
    /// access but an admin's).
    #[test]
    fn aof_access_is_the_servers_rule_until_the_pro_ends() {
        let read = |json: &str| serde_json::from_str::<AccountProfile>(json).unwrap().aof();
        let admin = read(r#"{"username":"a","provisional":false,"role":"admin"}"#);
        assert_eq!(
            admin,
            AofAccess {
                allowed: true,
                until_ms: None
            }
        );
        let older = read(r#"{"username":"a","provisional":false,"role":"member"}"#);
        assert_eq!(older, AofAccess::default());
        let no_end = read(
            r#"{"username":"a","provisional":false,"role":"member","aofAccess":true,"aofAccessUntil":null}"#,
        );
        assert!(no_end.holds_at(i64::MAX));
        let until = read(
            r#"{"username":"a","provisional":false,"role":"member","aofAccess":true,"aofAccessUntil":"2027-01-31T23:59:59.000Z"}"#,
        );
        let end = rail_store::time::ms_from_iso("2027-01-31T23:59:59Z").unwrap();
        assert_eq!(
            until,
            AofAccess {
                allowed: true,
                until_ms: Some(end)
            }
        );
        assert!(until.holds_at(end - 1));
        assert!(!until.holds_at(end), "the Pro ended");
        let refused =
            read(r#"{"username":"a","provisional":false,"role":"member","aofAccess":false}"#);
        assert!(!refused.holds_at(0));
        let unreadable = read(
            r#"{"username":"a","provisional":false,"role":"member","aofAccess":true,"aofAccessUntil":"31.1.2027."}"#,
        );
        assert!(
            !unreadable.holds_at(0),
            "an end that does not read is no access"
        );
        // A ban in force blocks it, an admin's and an approved account's
        // (the server says no too; `bannedUntil` is set only while it lasts).
        let banned = read(
            r#"{"username":"a","provisional":false,"role":"admin","bannedUntil":"2099-01-01T00:00:00+00:00","aofAccess":false}"#,
        );
        assert!(!banned.holds_at(0));
        let banned_pro = read(
            r#"{"username":"a","provisional":false,"role":"member","bannedUntil":"2099-01-01T00:00:00+00:00","aofAccess":true}"#,
        );
        assert!(!banned_pro.holds_at(0));
    }

    #[test]
    fn a_refusal_is_the_servers_sentence() {
        let body =
            br#"{"code":"22023","message":"That username is taken.","details":null,"hint":null}"#;
        assert_eq!(refusal_of(body).as_deref(), Some("That username is taken."));
        let other = br#"{"code":"42501","message":"You must be signed in to choose a username."}"#;
        assert_eq!(refusal_of(other), None);
        assert_eq!(refusal_of(b"not json"), None);
    }
}
