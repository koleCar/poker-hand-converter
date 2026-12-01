//! (Web parity S1) Tags, notes and saved filters, end to end, against a
//! **local** Supabase stack with `20271130200000_hand_annotations.sql` and
//! `20271130210000_saved_filters.sql`. Not run in CI: it needs Docker and
//! takes a little over a minute (the server holds back rows younger than a
//! minute from the pull).
//!
//! ```text
//! RAIL_E2E_SUPABASE_URL=http://127.0.0.1:55321 RAIL_E2E_ANON_KEY=... \
//! RAIL_E2E_TOKEN=... RAIL_E2E_USER_ID=... \
//!   cargo run -p rail-sync --example marks_e2e
//! ```
//!
//! A fresh user with no marks (its access token and id). Two stores, the
//! "laptop" and the "desktop", each with the real worker:
//!
//! 1. The laptop tags, notes and saves a filter; the rows reach the server.
//! 2. "The web" (direct calls as the user, newer `updatedAt`) takes the
//!    laptop's tag off, tags another hand and renames the filter.
//! 3. Both stores end with the account's state: the desktop from nothing,
//!    the laptop with the tag gone (a pulled tombstone) and its note kept.
//!
//! Prints what it checks; no token or key.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::PathBuf;
use std::time::{Duration, Instant};

use rail_store::Store;
use rail_store::hand_list;
use rail_sync::auth::{ApiError, AuthConfig, Secret};
use rail_sync::ingest::IngestClient;
use rail_sync::worker::{StoreAccess, SyncAccount, SyncConfig, SyncUser, SyncWorker};
use serde_json::{Value, json};

fn env(name: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| panic!("{name} is not set; see the header"))
}

/// The user, with a token minted for the test.
struct TokenAccount {
    user: SyncUser,
    token: String,
}

impl SyncAccount for TokenAccount {
    fn user(&self) -> Option<SyncUser> {
        Some(self.user.clone())
    }

    async fn access_token_for(&self, user_id: &str) -> Option<Secret> {
        (user_id == self.user.user_id).then(|| Secret::new(self.token.clone()))
    }

    async fn refresh(&self) -> Result<(), ApiError> {
        Ok(())
    }
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("rail-marks-e2e-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn start(name: &str, url: &str, anon: &str, account: TokenAccount) -> (Store, SyncWorker) {
    let store = Store::open(scratch(name).join("rail.db")).unwrap();
    let auth = AuthConfig::new(url, anon, "http://localhost:3000").unwrap();
    let client = IngestClient::new(&auth).unwrap();
    let access = StoreAccess::open(store.path(), store.writer().unwrap()).unwrap();
    let (worker, task) = SyncWorker::new(
        SyncConfig {
            idle_poll: Duration::from_millis(500),
            marks_pull_every: Duration::from_secs(2),
            ..SyncConfig::default()
        },
        account,
        client,
        access,
        Box::new(|| {}),
    );
    tokio::spawn(task.run());
    (store, worker)
}

async fn until(what: &str, limit: Duration, mut done: impl FnMut() -> bool) {
    let started = Instant::now();
    while !done() {
        assert!(started.elapsed() < limit, "timed out waiting for {what}");
        tokio::time::sleep(Duration::from_millis(250)).await;
    }
    println!("ok: {what} ({:.1} s)", started.elapsed().as_secs_f64());
}

async fn rpc(url: &str, anon: &str, token: &str, function: &str, body: Value) -> Value {
    let response = reqwest::Client::new()
        .post(format!("{url}/rest/v1/rpc/{function}"))
        .header("apikey", anon)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap();
    let status = response.status();
    let body: Value = response.json().await.unwrap();
    assert!(status.is_success(), "{function}: {status} {body}");
    body
}

async fn select(url: &str, anon: &str, token: &str, path: &str) -> Value {
    reqwest::Client::new()
        .get(format!("{url}/rest/v1/{path}"))
        .header("apikey", anon)
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap()
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let (url, anon) = (env("RAIL_E2E_SUPABASE_URL"), env("RAIL_E2E_ANON_KEY"));
    let (token, user_id) = (env("RAIL_E2E_TOKEN"), env("RAIL_E2E_USER_ID"));
    let account = || TokenAccount {
        user: SyncUser {
            user_id: user_id.clone(),
            email: "e2e@example.test".into(),
        },
        token: token.clone(),
    };
    let started = Instant::now();

    // 1. The laptop's marks reach the server.
    let (laptop, laptop_worker) = start("laptop", &url, &anon, account());
    let now = rail_store::time::now_ms();
    laptop
        .writer()
        .unwrap()
        .write(move |tx| {
            hand_list::add_tag(tx, "e2e-k1", "Review", now)?;
            hand_list::add_tag(tx, "e2e-k2", "bluff", now)?;
            hand_list::set_note(tx, "e2e-k2", "fold the river", now)?;
            hand_list::save_filter(tx, "hands", "BTN", r#"{"tags":["Review"]}"#, now)?;
            Ok(())
        })
        .unwrap();
    laptop_worker.wake();
    let reader = laptop.reader();
    until("the laptop's rows sent", Duration::from_secs(30), || {
        reader.marks_sync_dirty(10).unwrap().is_empty()
            && reader.filters_sync_dirty(10).unwrap().is_empty()
    })
    .await;
    let tags = select(&url, &anon, &token, "hand_tags?select=hand_key,tag,deleted").await;
    assert_eq!(tags.as_array().unwrap().len(), 2, "{tags}");
    let notes = select(&url, &anon, &token, "hand_notes?select=note").await;
    assert_eq!(notes[0]["note"], "fold the river");
    let filters = select(&url, &anon, &token, "saved_filters?select=id,name,filter").await;
    assert_eq!(filters[0]["filter"], json!({"tags": ["Review"]}));
    let filter_id = filters[0]["id"].as_str().unwrap().to_owned();
    println!("ok: the server holds the laptop's 2 tags, its note and its filter");

    // 2. "The web": newer rows as the same user.
    let later = rail_store::time::now_ms() + 5_000;
    let answer = rpc(
        &url,
        &anon,
        &token,
        "put_hand_annotations",
        json!({"p_rows": [
            {"kind": "tag", "handKey": "e2e-k1", "tag": "Review", "deleted": true, "updatedAt": later},
            {"kind": "tag", "handKey": "e2e-k3", "tag": "Review", "deleted": false, "updatedAt": later},
            {"kind": "note", "handKey": "e2e-k2", "note": "older", "deleted": false, "updatedAt": 1_600_000_000_000_i64},
        ]}),
    )
    .await;
    assert_eq!(answer[2]["applied"], false, "the laptop's note is newer");
    rpc(
        &url,
        &anon,
        &token,
        "put_saved_filters",
        json!({"p_rows": [{"id": filter_id, "screen": "hands", "name": "BTN open",
                           "filter": {"tags": ["Review"], "positions": ["BTN"]},
                           "deleted": false, "updatedAt": later}]}),
    )
    .await;
    println!("ok: the web's tag removal, new tag and rename stored");

    // 3. Both stores end with the account's state.
    let (desktop, desktop_worker) = start("desktop", &url, &anon, account());
    let desktop_reader = desktop.reader();
    let both = |reader: &rail_store::Reader| {
        let k1 = reader.hand_annotations("e2e-k1").unwrap();
        let k2 = reader.hand_annotations("e2e-k2").unwrap();
        let k3 = reader.hand_annotations("e2e-k3").unwrap();
        let filters = reader.saved_filters("hands").unwrap();
        k1.tags.is_empty()
            && k2.tags == ["bluff"]
            && k2.note.as_deref() == Some("fold the river")
            && k3.tags == ["Review"]
            && filters.len() == 1
            && filters[0].name == "BTN open"
    };
    until(
        "the desktop and the laptop hold the account's marks",
        Duration::from_secs(150),
        || both(desktop_reader) && both(reader),
    )
    .await;
    assert!(desktop_reader.marks_sync_dirty(10).unwrap().is_empty());
    println!(
        "all checks passed in {:.0} s",
        started.elapsed().as_secs_f64()
    );
    laptop_worker.stop();
    desktop_worker.stop();
}
