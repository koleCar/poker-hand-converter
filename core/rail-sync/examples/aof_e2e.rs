//! (AoF sync S2, docs/AOF-SYNC.md) GG All-in or Fold hands between two
//! computers of one account, end to end, against a **local** Supabase stack
//! with `20271207090000_aof_hands.sql`. Not run in CI: it needs Docker and
//! takes a little over a minute (the server holds back rows younger than a
//! minute from the pull).
//!
//! ```text
//! RAIL_E2E_SUPABASE_URL=http://127.0.0.1:55321 RAIL_E2E_ANON_KEY=... \
//! RAIL_E2E_TOKEN=... RAIL_E2E_USER_ID=... \
//!   cargo run -p rail-sync --example aof_e2e
//! ```
//!
//! A fresh user with no hands (its access token and id). Two stores, the
//! "laptop" and the "desktop", each with the real worker:
//!
//! 1. The laptop imports the committed AoF samples
//!    (`fixtures/samples/ggpoker/*pokercraft-cash-aof*`); its worker sends
//!    them with `aof_hands_put`: they are in the account's `aof_hands`, none
//!    in `hands`.
//! 2. The desktop, with nothing imported, pulls them (`aof_hands_since`,
//!    `aof_hands_get`) into its AoF tables: the same `aof_status` and the
//!    same decisions as the laptop's, none queued, none in `hands`.
//!
//! Prints what it checks; no token or key.

#![allow(clippy::unwrap_used, clippy::expect_used)]

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use rail_store::Store;
use rail_store::import::{ImportOptions, import_file};
use rail_sync::auth::{ApiError, AuthConfig, Secret};
use rail_sync::ingest::IngestClient;
use rail_sync::worker::{StoreAccess, SyncAccount, SyncConfig, SyncPhase, SyncUser, SyncWorker};
use serde_json::Value;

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
    let dir = std::env::temp_dir().join(format!("rail-aof-e2e-{name}-{}", std::process::id()));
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
            pull_every: Duration::from_secs(5),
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

fn aof_files() -> Vec<PathBuf> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/samples/ggpoker");
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.contains("pokercraft-cash-aof"))
        })
        .collect();
    files.sort();
    files
}

/// Every AoF hand of a store with its decisions, by key.
fn aof_rows(store: &Store) -> Vec<(String, Vec<rail_store::AofDecisionRow>)> {
    let reader = store.reader();
    let mut rows: Vec<_> = reader
        .aof_hands(100_000)
        .unwrap()
        .into_iter()
        .map(|row| {
            let decisions = reader.aof_decisions(&row.hand_key).unwrap();
            (row.hand_key, decisions)
        })
        .collect();
    rows.sort_by(|a, b| a.0.cmp(&b.0));
    rows
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let (url, anon) = (env("RAIL_E2E_SUPABASE_URL"), env("RAIL_E2E_ANON_KEY"));
    let host = url::Url::parse(&url).unwrap();
    assert!(
        matches!(host.host_str(), Some("127.0.0.1" | "localhost")),
        "a local stack only"
    );
    let (token, user_id) = (env("RAIL_E2E_TOKEN"), env("RAIL_E2E_USER_ID"));
    let account = || TokenAccount {
        user: SyncUser {
            user_id: user_id.clone(),
            email: "e2e@example.test".into(),
        },
        token: token.clone(),
    };

    // 1. The laptop's AoF hands reach the account.
    let (laptop, laptop_worker) = start("laptop", &url, &anon, account());
    let files = aof_files();
    assert!(!files.is_empty());
    for file in &files {
        import_file(
            &laptop,
            file,
            &ImportOptions {
                parsed_at: Some("2026-12-07T00:00:00.000Z".into()),
                source_id: None,
            },
        )
        .unwrap();
    }
    laptop_worker.wake();
    let local = laptop.reader().aof_status().unwrap();
    println!(
        "laptop: {} AoF hands, {} decisions ({} on the tree)",
        local.hands, local.decisions, local.on_tree
    );
    assert!(local.hands > 0);
    until(
        "the laptop's AoF hands sent",
        Duration::from_secs(60),
        || {
            let s = laptop_worker.status();
            s.phase == SyncPhase::UpToDate && s.aof_outbox == 0
        },
    )
    .await;
    let stored = select(&url, &anon, &token, "aof_hands?select=hand_key,origin").await;
    let stored = stored.as_array().expect("aof_hands rows");
    assert_eq!(u64::try_from(stored.len()).unwrap(), local.hands);
    assert!(stored.iter().all(|r| r["origin"] == "desktop"));
    let in_hands = select(
        &url,
        &anon,
        &token,
        "hands?select=hand_key&hand_key=like.*AF*",
    )
    .await;
    assert_eq!(in_hands.as_array().map(Vec::len), Some(0), "{in_hands}");
    println!("ok: {} rows in aof_hands, none in hands", stored.len());

    // 2. The desktop pulls them (the server holds back rows younger than a
    // minute).
    let (desktop, desktop_worker) = start("desktop", &url, &anon, account());
    until(
        "the desktop pulled the AoF hands",
        Duration::from_secs(150),
        || desktop_worker.status().aof_pulled >= local.hands,
    )
    .await;
    let pulled = desktop.reader().aof_status().unwrap();
    println!(
        "desktop: {} AoF hands, {} decisions ({} on the tree)",
        pulled.hands, pulled.decisions, pulled.on_tree
    );
    assert_eq!(
        (pulled.hands, pulled.decisions, pulled.on_tree),
        (local.hands, local.decisions, local.on_tree)
    );
    assert_eq!(aof_rows(&desktop), aof_rows(&laptop));
    assert_eq!(desktop.status().unwrap().hands, 0);
    assert_eq!(desktop_worker.status().aof_outbox, 0);
    println!("ok: the same aof_status and decisions on both computers");

    laptop_worker.stop();
    desktop_worker.stop();
    laptop.close();
    desktop.close();
    println!("aof_e2e: passed");
}
