//! The All-in or Fold tracker's commands (docs/AOF-TRACKER.md §3, §8, §9.4):
//! thin, over `rail_store::aof`, `rail_aof::stakes` and the download of the
//! equilibrium tables (`rail_sync::ingest::aof`).
//!
//! - **AoF access only.** Every `aof_*` command answers [`NOT_ALLOWED`]
//!   unless the kept profile says the account signed in now may see All-in
//!   or Fold: an admin, or Pro and approved by an admin, until that Pro ends
//!   (`crate::profile::aof_allowed`; signed out never may).
//! - **Async** (`Result<_, String>`): a sync command that reaches a window
//!   builder deadlocks on Windows (#387); none here does, but every read is
//!   async, as in `analytics.rs`.
//! - **The tables** come from `public.aof_tables` with the account's own
//!   token (RLS: `has_aof_access`): our equilibria (`source` `solve`) and
//!   every rewards summary, checked and kept in `aof_table_sets`
//!   (`WriterHandle::aof_store_downloaded`). On demand
//!   ([`aof_tables_download`]), and by itself once the profile says it has
//!   AoF access (at start, after a sign-in) when the kept copy is older than
//!   [`STALE_AFTER_MS`] ([`refresh_if_stale`]): in the background, never
//!   holding up the start. One download at a time.
//! - **The Tables tab** (the section's first tab, `@rail/ui/aof/AofScreen`,
//!   the web's `/admin/aof`): [`aof_view_rows`] lists what is kept (and
//!   waits for the first download on a computer that never had one),
//!   [`aof_view_document`] answers a document from the store, fetching a
//!   jackpot grid point the first time it is asked for (the download only
//!   lists the grid: a few dozen documents of ~200 KB) and keeping it, and
//!   [`aof_view_rewards`] the rewards summaries. Offline it shows what was
//!   kept.
//! - **Settings**: the Ocean Rewards tier and the leaderboard's value per
//!   point, in `settings.json` (`settings::AofSettings`).
//! - **The pool** ([`aof_pool`], AT4): `rail_aof::pool` over the hands of one
//!   stake and table size, against the table set kept for that stake whose
//!   tier is nearest Settings' ([`table_for`]). Quick: computed on each call.
//! - **The adjustments** ([`aof_adjust`], AT5): `rail_aof::adjust`, tens of
//!   millions of deals a run, so a background job on its own thread (one at
//!   a time, a rayon pool of [`adjust_threads`] workers), cached in
//!   `aof_results` under the hands' mark and the table's id and version and
//!   computed again only when either changes (and when
//!   [`tracker::ADJUST_VERSION`]
//!   does). Its progress goes to the window as [`ADJUST_EVENT`]. Only the
//!   job asked for last (one stake and table size) waits or runs: asking
//!   for another stops it, and so do [`aof_adjust_cancel`] (the screen
//!   closed, a poker table opened) and a poker table the HUD sees open,
//!   between runs and between the waves of deals inside one. A stopped job
//!   keeps nothing: the result before it stays, stale, until it is asked
//!   for again.
//! - **Our play and results** ([`aof_me`], AT6): `rail_aof::me` over our
//!   hands at a stake, one size or all: decisions against the table and
//!   against the pool (the kept adjustment's EVs, never computed here),
//!   result with fees and rewards at Settings' tier, sessions, graph. The
//!   all-in EVs are computed once per hand and kept (`aof_results`, kind
//!   `me-equity`). The Fortune wins are entered by hand
//!   ([`aof_fortune_add`], [`aof_fortune_list`], [`aof_fortune_delete`]).
//!
//! The window hears [`CHANGED_EVENT`] when a download starts and ends, and
//! when a Fortune win is entered or removed.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use rail_aof::adjust::CANCELLED;
use rail_aof::me::FortuneWin;
use rail_aof::pool::EqTable;
use rail_aof::stakes::{GgStakes, HandRewards};
use rail_aof::tracker::{
    self, AdjustResult, CachedAdjust, ConfigDto, EquityDto, MeDto, MeSizes, PoolDto, SizeInput,
    TableDoc,
};
use rail_store::{
    AofFortuneRow, AofListedRow, AofResultRow, AofStakeCount, AofTableDoc, AofTableSetRow,
    DownloadedDoc, TablesStored,
};
use rail_sync::ingest::{AofGridRow, AofTableRow, AofTables, IngestClient};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::account::AccountState;
use crate::commands::{SettingsState, StoreState};
use crate::profile::{self, SIGNED_OUT, UNAVAILABLE};
use crate::settings::AofSettings;

/// The answer of every `aof_*` command to an account without AoF access.
pub const NOT_ALLOWED: &str = "notAllowed";

/// The window event when [`aof_status`] would answer differently, or
/// [`aof_me`] (a Fortune win entered or removed).
pub const CHANGED_EVENT: &str = "aof-changed";

/// A kept copy of the tables older than this is fetched again by itself.
pub const STALE_AFTER_MS: i64 = 24 * 60 * 60 * 1000;

/// The highest leaderboard value Settings takes, bb per point.
pub const LEADERBOARD_MAX_BB_PER_POINT: f64 = tracker::LEADERBOARD_MAX_BB_PER_POINT;

/// The last download, for the window.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadInfo {
    pub running: bool,
    /// When the last one ended (Unix ms), and why it failed if it did.
    pub ended_at_ms: Option<i64>,
    pub error: Option<String>,
}

/// The adjustment job wanted now: its stake and table size, its number,
/// how far it is.
#[derive(Debug, Clone)]
struct Job {
    key: (String, u32),
    id: u64,
    progress: AdjustProgress,
}

/// The app's state: one download at a time, and how the last one went;
/// the one adjustment job wanted (waiting or running), the number of the
/// job wanted last, and the lock that runs one at a time.
#[derive(Debug, Default)]
pub struct AofState {
    download: tokio::sync::Mutex<()>,
    info: Mutex<DownloadInfo>,
    job: Mutex<Option<Job>>,
    /// Moved on by every job asked for and every cancel: a job whose
    /// number it no longer is stops (waiting, or at its next check).
    wanted: Arc<AtomicU64>,
    compute: Arc<Mutex<()>>,
}

impl AofState {
    fn job(&self) -> std::sync::MutexGuard<'_, Option<Job>> {
        self.job.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Stop the job wanted, waiting or running: it keeps nothing. Whether
    /// there was one.
    fn cancel(&self) -> bool {
        let mut job = self.job();
        self.wanted.fetch_add(1, Ordering::SeqCst);
        job.take().is_some()
    }

    fn info(&self) -> DownloadInfo {
        self.info
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    fn set_info(&self, change: impl FnOnce(&mut DownloadInfo)) {
        change(&mut self.info.lock().unwrap_or_else(PoisonError::into_inner));
    }
}

/// The gate: [`NOT_ALLOWED`] unless the account signed in now has AoF
/// access ([`profile::aof_allowed`]).
fn allowed<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if profile::aof_allowed(app) {
        Ok(())
    } else {
        Err(NOT_ALLOWED.to_owned())
    }
}

fn open(store: &StoreState) -> Result<&rail_store::Store, String> {
    store
        .store
        .as_ref()
        .ok_or_else(|| "the store is not open".to_owned())
}

fn text(error: rail_store::Error) -> String {
    error.to_string()
}

fn changed<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = app.emit(CHANGED_EVENT, ()) {
        log::debug!("{CHANGED_EVENT}: {error}");
    }
}

// ------------------------------------------------------------- the shell --

/// The hands of one stake and table size.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StakeHandsDto {
    /// The stake key (`0.5/1 USD`).
    pub stake: String,
    /// GG's stake (`nl100`, `$0.50/$1`) when the blinds are one of them.
    pub stake_id: Option<String>,
    pub stake_label: Option<String>,
    pub currency: String,
    /// Cents.
    pub small_blind: i64,
    pub big_blind: i64,
    /// Players dealt in (2-4).
    pub players: u32,
    pub hands: u64,
}

impl From<AofStakeCount> for StakeHandsDto {
    fn from(row: AofStakeCount) -> Self {
        let gg = GgStakes::bundled().stake_by_key(&row.stake);
        Self {
            stake_id: gg.map(|s| s.id.clone()),
            stake_label: gg.map(|s| s.label.clone()),
            stake: row.stake,
            currency: row.currency,
            small_blind: row.small_blind,
            big_blind: row.big_blind,
            players: row.players,
            hands: row.hands,
        }
    }
}

/// A kept table set or rewards summary, without its document.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableSetDto {
    pub id: String,
    /// `table` or `rewards`.
    pub kind: String,
    pub label: String,
    /// The stake key; `None` without a stake.
    pub stake: Option<String>,
    /// A table set's size; `None` for rewards.
    pub players: Option<u32>,
    pub bytes: u64,
    pub updated_at: i64,
    pub fetched_at: i64,
    /// The Ocean Rewards tier a table set was solved for (its label), read
    /// from its `game.rakebackPct`; `None` for rewards or when it says none.
    pub tier: Option<String>,
    /// The table set the screen uses for its stake and size
    /// ([`table_for`]: the tier nearest Settings', then the newest).
    pub used: bool,
}

impl From<AofTableSetRow> for TableSetDto {
    fn from(row: AofTableSetRow) -> Self {
        Self {
            id: row.id,
            kind: row.kind,
            label: row.label,
            stake: row.stake,
            players: row.players,
            bytes: row.bytes,
            updated_at: row.updated_at,
            fetched_at: row.fetched_at,
            tier: None,
            used: false,
        }
    }
}

/// The tier a table set's `game.rakebackPct` names (its label); `None` without one.
fn tier_label(stakes: &GgStakes, rakeback_pct: Option<f64>) -> Option<String> {
    stakes
        .tier_by_rakeback(rakeback_pct?)
        .map(|tier| tier.label.clone())
}

/// Each table set's tier, and which set per stake and size is used.
fn mark_table_sets(
    reader: &rail_store::Reader,
    settings: &AofSettings,
    sets: &mut [TableSetDto],
) -> Result<(), String> {
    let stakes = GgStakes::bundled();
    let mut groups: Vec<(String, u32)> = sets
        .iter()
        .filter(|set| set.kind == "table")
        .filter_map(|set| Some((set.stake.clone()?, set.players?)))
        .collect();
    groups.sort();
    groups.dedup();
    for (stake, players) in groups {
        let docs: Vec<TableDoc> = reader
            .aof_table_docs(&stake, players)
            .map_err(text)?
            .into_iter()
            .map(table_doc)
            .collect();
        let used = tracker::chosen(&docs, &tracker_settings(settings))
            .map(|index| docs[index].id.as_str());
        for doc in &docs {
            if let Some(set) = sets.iter_mut().find(|set| set.id == doc.id) {
                set.tier = tier_label(stakes, EqTable::rakeback_pct(&doc.data));
                set.used = used == Some(doc.id.as_str());
            }
        }
    }
    Ok(())
}

/// What the AoF screen's shell shows.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AofStatusDto {
    pub hands: u64,
    pub decisions: u64,
    pub on_tree: u64,
    /// When the AF hands an older build kept in Hands were moved out (ms);
    /// `None` while the move has not finished.
    pub moved_at: Option<i64>,
    /// Per stake and table size, the highest stake first.
    pub stakes: Vec<StakeHandsDto>,
    pub table_sets: Vec<TableSetDto>,
    /// When the tables were last stored (ms), if ever.
    pub tables_fetched_at: Option<i64>,
    pub download: DownloadInfo,
}

/// The shell's counts: hands per stake and table size, the tables kept,
/// whether the move of the old AF hands is done, the last download.
#[tauri::command]
pub async fn aof_status<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    settings: State<'_, SettingsState>,
    state: State<'_, AofState>,
) -> Result<AofStatusDto, String> {
    allowed(&app)?;
    let reader = open(&store)?.reader();
    let status = reader.aof_status().map_err(text)?;
    let mut table_sets: Vec<TableSetDto> = reader
        .aof_table_sets()
        .map_err(text)?
        .into_iter()
        .map(TableSetDto::from)
        .collect();
    mark_table_sets(reader, &settings.get().aof, &mut table_sets)?;
    Ok(AofStatusDto {
        hands: status.hands,
        decisions: status.decisions,
        on_tree: status.on_tree,
        moved_at: status.moved_at,
        stakes: reader
            .aof_stake_counts()
            .map_err(text)?
            .into_iter()
            .map(StakeHandsDto::from)
            .collect(),
        table_sets,
        tables_fetched_at: reader.aof_tables_fetched_at().map_err(text)?,
        download: state.info(),
    })
}

// ---------------------------------------------------------- the download --

/// A dropped document.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DroppedDto {
    pub id: String,
    pub error: String,
}

/// What a download did.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadDto {
    pub stored: Vec<String>,
    pub dropped: Vec<DroppedDto>,
    pub removed: Vec<String>,
}

impl From<TablesStored> for DownloadDto {
    fn from(done: TablesStored) -> Self {
        Self {
            stored: done.stored,
            dropped: done
                .dropped
                .into_iter()
                .map(|(id, error)| DroppedDto { id, error })
                .collect(),
            removed: done.removed,
        }
    }
}

/// Fetch, check and keep the tables (one download at a time).
async fn download<R: Runtime>(app: &AppHandle<R>) -> Result<TablesStored, String> {
    allowed(app)?;
    let state = app
        .try_state::<AofState>()
        .ok_or_else(|| UNAVAILABLE.to_owned())?;
    let _one = state.download.lock().await;
    state.set_info(|info| info.running = true);
    changed(app);
    let result = fetch_and_keep(app).await;
    state.set_info(|info| {
        info.running = false;
        info.ended_at_ms = Some(rail_store::time::now_ms());
        info.error = result.as_ref().err().cloned();
    });
    changed(app);
    result
}

async fn fetch_and_keep<R: Runtime>(app: &AppHandle<R>) -> Result<TablesStored, String> {
    let account = app
        .try_state::<AccountState>()
        .and_then(|state| state.0.clone())
        .ok_or_else(|| UNAVAILABLE.to_owned())?;
    let (user_id, _) = account.user().ok_or_else(|| SIGNED_OUT.to_owned())?;
    let writer = app
        .try_state::<StoreState>()
        .ok_or_else(|| "the store is not open".to_owned())
        .and_then(|store| open(&store)?.writer().map_err(text))?;
    let client = IngestClient::new(account.config()).map_err(profile::code_of)?;
    let AofTables { rows, grid } = client
        .aof_tables_as(account.as_ref())
        .await
        .map_err(profile::code_of)?;
    // Signed out, switched, or no longer allowed while it ran: not kept.
    if account.user().map(|(id, _)| id).as_deref() != Some(user_id.as_str()) {
        return Err(SIGNED_OUT.to_owned());
    }
    allowed(app)?;
    let fetched_at = rail_store::time::now_ms();
    let docs: Vec<DownloadedDoc> = rows
        .into_iter()
        .map(|row| downloaded(row, fetched_at))
        .collect();
    let grid: Vec<AofListedRow> = grid
        .into_iter()
        .map(|point| listed(point, fetched_at))
        .collect();
    // Checking a few MB of tables: off the async threads.
    let done = tauri::async_runtime::spawn_blocking(move || {
        writer.aof_store_downloaded(docs, grid, fetched_at)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(text)?;
    log::info!(
        "AoF tables: {} kept, {} dropped, {} removed",
        done.stored.len(),
        done.dropped.len(),
        done.removed.len()
    );
    Ok(done)
}

/// A served row as the store keeps it (`updated_at` the fetch's time when
/// it does not read).
fn downloaded(row: AofTableRow, fetched_at: i64) -> DownloadedDoc {
    DownloadedDoc {
        updated_at: row.updated_at_ms().unwrap_or(fetched_at),
        data: row.data.to_string(),
        id: row.id,
        kind: row.kind,
        label: row.label,
    }
}

/// A listed jackpot grid point as the store keeps it.
fn listed(point: AofGridRow, fetched_at: i64) -> AofListedRow {
    let some = |value: serde_json::Value| (!value.is_null()).then_some(value);
    AofListedRow {
        updated_at: point.updated_at_ms().unwrap_or(fetched_at),
        players: point.players.as_u64().and_then(|n| u32::try_from(n).ok()),
        source: point.source.as_str().map(str::to_owned),
        stake: some(point.stake),
        grid: some(point.grid),
        id: point.id,
        kind: point.kind,
        label: point.label,
    }
}

/// Fetch the tables in the background when the account has AoF access and the
/// kept copy is older than [`STALE_AFTER_MS`] (or there is none). After the
/// profile check at start and after a sign-in.
pub fn refresh_if_stale<R: Runtime>(app: &AppHandle<R>) {
    if !profile::aof_allowed(app) {
        return;
    }
    let fetched_at = app
        .try_state::<StoreState>()
        .and_then(|store| {
            store
                .store
                .as_ref()
                .map(|store| store.reader().aof_tables_fetched_at())
        })
        .and_then(Result::ok)
        .flatten();
    let now = rail_store::time::now_ms();
    if fetched_at.is_some_and(|at| now.saturating_sub(at) < STALE_AFTER_MS) {
        return;
    }
    let busy = app
        .try_state::<AofState>()
        .is_none_or(|state| state.download.try_lock().is_err());
    if busy {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = download(&handle).await {
            log::info!("AoF tables: not fetched ({error}); the kept copy stays");
        }
    });
}

/// Fetch the tables now: our equilibria and the rewards summaries.
#[tauri::command]
pub async fn aof_tables_download<R: Runtime>(app: AppHandle<R>) -> Result<DownloadDto, String> {
    download(&app).await.map(DownloadDto::from)
}

// ------------------------------------------------------ the Tables tab --

/// A row of the All-in or Fold view (`@rail/ui/aof/AofScreen`), without
/// its document: the web's `aofRows` row (`AofRawRow`), camelCase.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AofViewRowDto {
    pub id: String,
    /// `table` or `rewards`.
    pub kind: String,
    pub label: String,
    /// UTC ISO.
    pub updated_at: String,
    pub players: Option<u32>,
    pub source: Option<String>,
    /// `game.stake` as served.
    pub stake: Option<serde_json::Value>,
    /// A jackpot grid point's `jackpotGrid` (`{base, poolUsd}`).
    pub grid: Option<serde_json::Value>,
}

impl From<AofListedRow> for AofViewRowDto {
    fn from(row: AofListedRow) -> Self {
        Self {
            updated_at: rail_store::time::iso_from_ms(row.updated_at),
            id: row.id,
            kind: row.kind,
            label: row.label,
            players: row.players,
            source: row.source,
            stake: row.stake,
            grid: row.grid,
        }
    }
}

/// A kept document as JSON for the window.
fn json_of(id: &str, data: &str) -> Result<serde_json::Value, String> {
    serde_json::from_str(data).map_err(|error| format!("{id}: {error}"))
}

/// The view's rows: our equilibria and the rewards summaries kept, and the
/// jackpot grid's points listed, newest first (`Reader::aof_view_rows`).
/// The first time (never downloaded) it waits for a download, so a new
/// computer opens on the tables rather than on nothing; offline, that
/// download's error. After that it reads only what is kept: the background
/// refresh keeps it fresh.
#[tauri::command]
pub async fn aof_view_rows<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    state: State<'_, AofState>,
) -> Result<Vec<AofViewRowDto>, String> {
    allowed(&app)?;
    let reader = open(&store)?.reader();
    if reader.aof_tables_fetched_at().map_err(text)?.is_none() {
        // One running already (the start's refresh): wait for it first.
        drop(state.download.lock().await);
        if reader.aof_tables_fetched_at().map_err(text)?.is_none() {
            download(&app).await?;
        }
    }
    Ok(reader
        .aof_view_rows()
        .map_err(text)?
        .into_iter()
        .map(AofViewRowDto::from)
        .collect())
}

/// One document of the view, by id; `None` when there is none to show.
///
/// A kept one is answered from the store. A jackpot grid's point is
/// fetched the first time it is asked for (and again when the server lists
/// a newer one) and kept, so the view works offline with what it saw
/// last; offline, a point kept from before is answered as it is. The
/// fetch does not tell the window [`CHANGED_EVENT`]: nothing the tracker
/// shows changes, and the view would read its rows again.
#[tauri::command]
pub async fn aof_view_document<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    id: String,
) -> Result<Option<serde_json::Value>, String> {
    allowed(&app)?;
    let reader = open(&store)?.reader();
    let kept = reader.aof_table_kept(&id).map_err(text)?;
    let point = reader
        .aof_grid_index()
        .map_err(text)?
        .into_iter()
        .find(|point| point.id == id);
    let Some(point) = point else {
        return kept.map(|(data, _)| json_of(&id, &data)).transpose();
    };
    if let Some((data, updated_at)) = &kept
        && *updated_at >= point.updated_at
    {
        return json_of(&id, data).map(Some);
    }
    match fetch_document(&app, &id).await {
        Ok(Some(value)) => Ok(Some(value)),
        // No longer served: what is kept, if anything.
        Ok(None) => kept.map(|(data, _)| json_of(&id, &data)).transpose(),
        Err(error) => match kept {
            Some((data, _)) => {
                log::info!("AoF tables: {id} not fetched ({error}); the kept copy is shown");
                json_of(&id, &data).map(Some)
            }
            None => Err(error),
        },
    }
}

/// Fetch one document and keep it (one that does not check is still
/// shown, as the web would, and not kept).
async fn fetch_document<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
) -> Result<Option<serde_json::Value>, String> {
    let account = app
        .try_state::<AccountState>()
        .and_then(|state| state.0.clone())
        .ok_or_else(|| UNAVAILABLE.to_owned())?;
    let (user_id, _) = account.user().ok_or_else(|| SIGNED_OUT.to_owned())?;
    let writer = app
        .try_state::<StoreState>()
        .ok_or_else(|| "the store is not open".to_owned())
        .and_then(|store| open(&store)?.writer().map_err(text))?;
    let client = IngestClient::new(account.config()).map_err(profile::code_of)?;
    let Some(row) = client
        .aof_table_as(account.as_ref(), id)
        .await
        .map_err(profile::code_of)?
    else {
        return Ok(None);
    };
    if account.user().map(|(id, _)| id).as_deref() != Some(user_id.as_str()) {
        return Err(SIGNED_OUT.to_owned());
    }
    allowed(app)?;
    let value = row.data.clone();
    let fetched_at = rail_store::time::now_ms();
    let doc = downloaded(row, fetched_at);
    tauri::async_runtime::spawn_blocking(move || writer.aof_store_document(doc, fetched_at))
        .await
        .map_err(|error| error.to_string())?
        .map_err(text)?;
    Ok(Some(value))
}

/// Every rewards summary kept, newest first.
#[tauri::command]
pub async fn aof_view_rewards<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
) -> Result<Vec<serde_json::Value>, String> {
    allowed(&app)?;
    let reader = open(&store)?.reader();
    reader
        .aof_rewards_docs()
        .map_err(text)?
        .iter()
        .map(|data| json_of("rewards", data))
        .collect()
}

// ------------------------------------------------- stakes, tiers, settings --

/// GG's stakes (fees, Fortune, Jackpot, leaderboard default) and the Ocean
/// Rewards tiers (rakeback share): `rail_aof::tracker::config`, as the web's.
#[tauri::command]
pub async fn aof_config<R: Runtime>(app: AppHandle<R>) -> Result<ConfigDto, String> {
    allowed(&app)?;
    Ok(tracker::config())
}

/// Settings' tier and leaderboard value, as the tracker counts them.
fn tracker_settings(settings: &AofSettings) -> tracker::Settings {
    tracker::Settings {
        tier: settings.tier.clone(),
        leaderboard_bb_per_point: settings.leaderboard_bb_per_point,
    }
}

/// One hand's rewards and fee at a stake (its key or id), at the tier and
/// leaderboard value in Settings; `None` for a stake GG's table does not
/// list. For the later steps (AT6) and the shell.
pub fn hand_rewards(settings: &AofSettings, stake: &str) -> Option<HandRewards> {
    tracker::hand_rewards(&tracker_settings(settings), stake)
}

/// Settings' tier and leaderboard value, checked: a known tier, a finite
/// value from 0 to [`LEADERBOARD_MAX_BB_PER_POINT`].
fn checked(tier: &str, leaderboard_bb_per_point: f64) -> Result<AofSettings, String> {
    if GgStakes::bundled().tier(tier).is_none() {
        return Err(format!("{tier}: not an Ocean Rewards tier"));
    }
    if !leaderboard_bb_per_point.is_finite()
        || !(0.0..=LEADERBOARD_MAX_BB_PER_POINT).contains(&leaderboard_bb_per_point)
    {
        return Err(format!(
            "{leaderboard_bb_per_point}: the leaderboard's value is from 0 to {LEADERBOARD_MAX_BB_PER_POINT} bb a point"
        ));
    }
    Ok(AofSettings {
        tier: tier.to_owned(),
        leaderboard_bb_per_point,
    })
}

/// The tier and the leaderboard's value (Settings).
#[tauri::command]
pub async fn aof_settings<R: Runtime>(
    app: AppHandle<R>,
    settings: State<'_, SettingsState>,
) -> Result<AofSettings, String> {
    allowed(&app)?;
    Ok(settings.get().aof)
}

/// Save the tier and the leaderboard's value; the saved settings.
#[tauri::command]
pub async fn aof_set_settings<R: Runtime>(
    app: AppHandle<R>,
    settings: State<'_, SettingsState>,
    tier: String,
    leaderboard_bb_per_point: f64,
) -> Result<AofSettings, String> {
    allowed(&app)?;
    let next = checked(&tier, leaderboard_bb_per_point)?;
    settings
        .update(move |s| s.aof = next)
        .map(|saved| saved.aof)
}

// ------------------------------------------------ the pool, adjustments --

/// The window event of an adjustment job: its progress, and its end.
pub const ADJUST_EVENT: &str = "aof-adjust";

/// `aof_results.kind` of the adjustments.
pub const ADJUST_KIND: &str = "adjust";

/// The table sizes with tables: heads-up has none.
fn table_size(players: u32) -> Result<u32, String> {
    tracker::table_size(players)
}

/// A kept table set as the tracker reads it.
fn table_doc(doc: AofTableDoc) -> TableDoc {
    TableDoc {
        id: doc.id,
        label: doc.label,
        updated_at: doc.updated_at,
        data: doc.data,
    }
}

/// The table set kept for a stake and size whose tier (rakeback) is nearest
/// Settings' tier, then the newest ([`tracker::load_table`]), read; `None`
/// without one.
fn table_for(
    reader: &rail_store::Reader,
    settings: &AofSettings,
    stake: &str,
    players: u32,
) -> Result<Option<(TableDoc, EqTable)>, String> {
    let docs = reader.aof_table_docs(stake, players).map_err(text)?;
    tracker::load_table(
        docs.into_iter().map(table_doc).collect(),
        &tracker_settings(settings),
    )
}

/// A kept adjustment as the tracker reads it.
fn cached(row: AofResultRow) -> CachedAdjust {
    CachedAdjust {
        data_mark: row.data_mark,
        table_version: row.table_version,
        result: row.result,
        computed_at: row.computed_at,
    }
}

/// The pool we play against at a stake (its key) and table size (4 or 3):
/// frequencies per spot against our table, the ranges, the shown hands,
/// the overall style and the type mix (counts only).
#[tauri::command]
pub async fn aof_pool<R: Runtime>(
    app: AppHandle<R>,
    settings: State<'_, SettingsState>,
    stake: String,
    players: u32,
) -> Result<PoolDto, String> {
    allowed(&app)?;
    let players = table_size(players)?;
    let settings = settings.get().aof;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = handle
            .try_state::<StoreState>()
            .ok_or_else(|| "the store is not open".to_owned())?;
        let reader = open(&store)?.reader();
        let decisions = reader.aof_pool_decisions(&stake, players).map_err(text)?;
        let table = table_for(reader, &settings, &stake, players)?;
        tracker::pool(&stake, players, &decisions, table.as_ref().map(|(_, t)| t))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// An adjustment job's progress: runs done of all, and whether it still
/// waits for another job to finish.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustProgress {
    pub done: usize,
    pub total: usize,
    pub queued: bool,
}

/// The answer of [`aof_adjust`].
#[derive(Debug, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum AdjustAnswer {
    /// The cached result is up to date ([`AdjustResult`] as JSON).
    #[serde(rename_all = "camelCase")]
    Ready {
        result: serde_json::Value,
        computed_at: i64,
    },
    /// A job runs or waits; the result computed before, if any, meanwhile.
    #[serde(rename_all = "camelCase")]
    Computing {
        progress: AdjustProgress,
        previous: Option<serde_json::Value>,
    },
    /// Out of date, and no job starts: a poker table is open. The result
    /// computed before, if any.
    #[serde(rename_all = "camelCase")]
    Stopped { previous: Option<serde_json::Value> },
    /// The stake has no table at that size.
    NoTable,
}

/// One message of [`ADJUST_EVENT`].
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AdjustEvent {
    stake: String,
    players: u32,
    #[serde(flatten)]
    progress: AdjustProgress,
    finished: bool,
    /// It ended because it was stopped ([`aof_adjust_cancel`], another job
    /// asked for, a poker table open): nothing kept, no error.
    cancelled: bool,
    error: Option<String>,
}

/// Whether the HUD has a poker table open now: no job runs then.
fn tables_open<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<crate::hud::HudState>()
        .is_some_and(|hud| hud.tables_open() > 0)
}

/// The rayon workers of a job: every core but one, at most eight.
pub fn adjust_threads() -> usize {
    std::thread::available_parallelism()
        .map_or(4, |n| n.get())
        .saturating_sub(1)
        .clamp(1, 8)
}

/// Our best response to the pool at a stake and table size, and to one
/// type in one seat: the cached result when the hands and the table are as
/// they were, else the job's progress. The job starts when it is not the
/// one wanted already, and stops the one that was (only the job asked for
/// last waits or runs); none starts while a poker table is open.
#[tauri::command]
pub async fn aof_adjust<R: Runtime>(
    app: AppHandle<R>,
    settings: State<'_, SettingsState>,
    stake: String,
    players: u32,
) -> Result<AdjustAnswer, String> {
    allowed(&app)?;
    let players = table_size(players)?;
    let settings = settings.get().aof;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = handle
            .try_state::<StoreState>()
            .ok_or_else(|| "the store is not open".to_owned())?;
        let reader = open(&store)?.reader();
        let Some((doc, _)) = table_for(reader, &settings, &stake, players)? else {
            return Ok(AdjustAnswer::NoTable);
        };
        let state = handle
            .try_state::<AofState>()
            .ok_or_else(|| UNAVAILABLE.to_owned())?;
        let key = (stake.clone(), players);
        // The cache is read under the job's lock: a job stores its result
        // before it leaves the lock's entry, so a result that is fresh now
        // is seen here and never starts a second job.
        let mut job = state.job();
        let mark = reader.aof_data_mark(&stake, players).map_err(text)?;
        let cached = reader
            .aof_result(ADJUST_KIND, &stake, players)
            .map_err(text)?;
        let parse = |row: &AofResultRow| serde_json::from_str::<serde_json::Value>(&row.result);
        if let Some(row) = &cached
            && row.data_mark == mark
            && row.table_version == tracker::adjust_key(&doc)
            && let Ok(result) = parse(row)
        {
            return Ok(AdjustAnswer::Ready {
                result,
                computed_at: row.computed_at,
            });
        }
        // A result of another version still shows while the job runs.
        let previous = cached.as_ref().and_then(|row| parse(row).ok());
        if let Some(wanted) = job.as_ref()
            && wanted.key == key
        {
            return Ok(AdjustAnswer::Computing {
                progress: wanted.progress,
                previous,
            });
        }
        if tables_open(&handle) {
            return Ok(AdjustAnswer::Stopped { previous });
        }
        let progress = AdjustProgress {
            done: 0,
            total: tracker::adjust_steps(players),
            queued: true,
        };
        // This job is the one wanted now: the one before stops.
        let id = state.wanted.fetch_add(1, Ordering::SeqCst) + 1;
        *job = Some(Job { key, id, progress });
        drop(job);
        start_adjust(&handle, stake, players, id, progress)?;
        Ok(AdjustAnswer::Computing { progress, previous })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Stop the adjustment job wanted, waiting or running (the AoF screen
/// closed, a poker table opened): it keeps nothing, and the result before
/// it stays. Whether there was one.
#[tauri::command]
pub async fn aof_adjust_cancel<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AofState>,
) -> Result<bool, String> {
    allowed(&app)?;
    let cancelled = state.cancel();
    if cancelled {
        log::info!("AoF adjust: cancelled");
    }
    Ok(cancelled)
}

/// Leaves the job's entry when its thread ends, however it ends (if the
/// entry is still this job's), and tells the window, unless it was stopped
/// for a newer job of the same stake and size: the window follows that one.
struct JobGuard<R: Runtime> {
    app: AppHandle<R>,
    stake: String,
    players: u32,
    id: u64,
    progress: AdjustProgress,
    cancelled: bool,
    error: Option<String>,
}

impl<R: Runtime> Drop for JobGuard<R> {
    fn drop(&mut self) {
        let key = (self.stake.clone(), self.players);
        let mut newer_same = false;
        if let Some(state) = self.app.try_state::<AofState>() {
            let mut job = state.job();
            if job.as_ref().is_some_and(|wanted| wanted.id == self.id) {
                *job = None;
            }
            newer_same = job.as_ref().is_some_and(|wanted| wanted.key == key);
        }
        if self.cancelled && newer_same {
            return;
        }
        let event = AdjustEvent {
            stake: self.stake.clone(),
            players: self.players,
            progress: self.progress,
            finished: true,
            cancelled: self.cancelled,
            error: self.error.take(),
        };
        if let Err(error) = self.app.emit(ADJUST_EVENT, event) {
            log::debug!("{ADJUST_EVENT}: {error}");
        }
    }
}

fn start_adjust<R: Runtime>(
    app: &AppHandle<R>,
    stake: String,
    players: u32,
    id: u64,
    progress: AdjustProgress,
) -> Result<(), String> {
    let mut guard = JobGuard {
        app: app.clone(),
        stake,
        players,
        id,
        progress,
        cancelled: false,
        // Until it ends well.
        error: Some("the adjustment stopped".to_owned()),
    };
    let spawned = std::thread::Builder::new()
        .name("aof-adjust".into())
        .spawn(move || {
            let (compute, wanted) = guard
                .app
                .try_state::<AofState>()
                .map(|state| (Arc::clone(&state.compute), Arc::clone(&state.wanted)))
                .unzip();
            let one = compute
                .as_ref()
                .map(|lock| lock.lock().unwrap_or_else(PoisonError::into_inner));
            let app = guard.app.clone();
            // No longer the job wanted, or a poker table open: stop.
            let stop = move || {
                wanted
                    .as_ref()
                    .is_none_or(|wanted| wanted.load(Ordering::SeqCst) != id)
                    || tables_open(&app)
            };
            let started = Instant::now();
            // A job no longer wanted when its turn comes ends here.
            let outcome = if stop() {
                Err(CANCELLED.to_owned())
            } else {
                run_adjust(&mut guard, &stop)
            };
            match &outcome {
                Ok(()) => log::info!(
                    "AoF adjust {} {}-max: {} ms",
                    guard.stake,
                    guard.players,
                    started.elapsed().as_millis()
                ),
                Err(error) if error == CANCELLED => log::info!(
                    "AoF adjust {} {}-max: stopped after {} ms, nothing kept",
                    guard.stake,
                    guard.players,
                    started.elapsed().as_millis()
                ),
                Err(error) => log::warn!(
                    "AoF adjust {} {}-max failed: {error}",
                    guard.stake,
                    guard.players
                ),
            }
            guard.cancelled = outcome.as_ref().is_err_and(|error| error == CANCELLED);
            guard.error = outcome.err().filter(|error| error != CANCELLED);
            // The next job may start before the window hears this one ended.
            drop(one);
            drop(guard);
        });
    spawned.map(drop).map_err(|error| error.to_string())
}

/// A job's progress into its entry (while it is the job wanted) and to the
/// window.
fn tell_progress<R: Runtime>(
    app: &AppHandle<R>,
    stake: &str,
    players: u32,
    id: u64,
    progress: AdjustProgress,
) {
    if let Some(state) = app.try_state::<AofState>() {
        let mut job = state.job();
        match job.as_mut() {
            Some(wanted) if wanted.id == id => wanted.progress = progress,
            // Stopped meanwhile: the window hears it end.
            _ => return,
        }
    }
    let event = AdjustEvent {
        stake: stake.to_owned(),
        players,
        progress,
        finished: false,
        cancelled: false,
        error: None,
    };
    if let Err(error) = app.emit(ADJUST_EVENT, event) {
        log::debug!("{ADJUST_EVENT}: {error}");
    }
}

/// One job: the pool fitted, the adjustments computed, the result kept;
/// [`CANCELLED`] when `stop` says so first (nothing kept).
fn run_adjust<R: Runtime>(guard: &mut JobGuard<R>, stop: &dyn Fn() -> bool) -> Result<(), String> {
    let app = guard.app.clone();
    let (stake, players) = (guard.stake.clone(), guard.players);
    let settings = app
        .try_state::<SettingsState>()
        .ok_or_else(|| UNAVAILABLE.to_owned())?
        .get()
        .aof;
    let store = app
        .try_state::<StoreState>()
        .ok_or_else(|| "the store is not open".to_owned())?;
    let store = open(&store)?;
    let reader = store.reader();
    // The mark before the hands are read: hands that arrive meanwhile make
    // the kept result out of date.
    let data_mark = reader.aof_data_mark(&stake, players).map_err(text)?;
    let decisions = reader.aof_pool_decisions(&stake, players).map_err(text)?;
    let (doc, table) = table_for(reader, &settings, &stake, players)?.ok_or("noTable")?;
    let threads = adjust_threads();
    let id = guard.id;
    guard.progress.queued = false;
    tell_progress(&app, &stake, players, id, guard.progress);
    let started = Instant::now();
    let mut result: AdjustResult = {
        let mut progress = |done: usize, total: usize| {
            guard.progress = AdjustProgress {
                done,
                total,
                queued: false,
            };
            tell_progress(&app, &stake, players, id, guard.progress);
        };
        tracker::adjust(
            &stake,
            players,
            &doc,
            &table,
            &decisions,
            &data_mark,
            tracker::ADJUST_DEALS,
            threads,
            &mut progress,
            stop,
        )?
    };
    // Stopped after the last run: nothing kept either.
    if stop() {
        return Err(CANCELLED.to_owned());
    }
    result.millis = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let json = serde_json::to_string(&result).map_err(|error| error.to_string())?;
    store
        .writer()
        .map_err(text)?
        .aof_store_result(
            ADJUST_KIND,
            &stake,
            players,
            AofResultRow {
                data_mark,
                table_version: tracker::adjust_key(&doc),
                result: json,
                computed_at: rail_store::time::now_ms(),
            },
        )
        .map_err(text)
}

// ------------------------------------------------- our play and results --

/// The sizes a report judges ([`tracker::sizes_asked`]): each one's table,
/// the kept adjustment and the hands' mark.
fn me_sizes(
    reader: &rail_store::Reader,
    settings: &AofSettings,
    stake: &str,
    players: Option<u32>,
) -> Result<MeSizes, String> {
    let mut inputs = Vec::new();
    for p in tracker::sizes_asked(players) {
        let table = table_for(reader, settings, stake, p)?;
        let (kept, mark) = match &table {
            Some(_) => (
                reader
                    .aof_result(ADJUST_KIND, stake, p)
                    .map_err(text)?
                    .map(cached),
                reader.aof_data_mark(stake, p).map_err(text)?,
            ),
            None => (None, String::new()),
        };
        inputs.push(SizeInput {
            players: p,
            table,
            cached: kept,
            mark,
        });
    }
    Ok(MeSizes::new(inputs))
}

/// Our play and what we made at a stake (its key), of one table size
/// (2-4) or every size (`None`): every decision judged against our table and
/// against the best response to the pool (where [`aof_adjust`] has kept
/// its EVs), the result with GG's fees and rewards at Settings' tier, the
/// sessions and the graph ([`tracker::me`]). Quick: the all-in EVs are
/// computed once per hand and kept.
#[tauri::command]
pub async fn aof_me<R: Runtime>(
    app: AppHandle<R>,
    settings: State<'_, SettingsState>,
    stake: String,
    players: Option<u32>,
) -> Result<MeDto, String> {
    allowed(&app)?;
    tracker::me_players(players)?;
    if rail_aof::stakes::parse_stake_key(&stake).is_none() {
        return Err(format!("{stake}: not a stake key"));
    }
    let settings = settings.get().aof;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = handle
            .try_state::<StoreState>()
            .ok_or_else(|| "the store is not open".to_owned())?;
        let store = open(&store)?;
        let reader = store.reader();
        let mut hands = reader.aof_me_hands(&stake, players).map_err(text)?;
        let writer = store.writer().map_err(text)?;
        let fill = rail_store::aof::aof_fill_all_in_evs(reader, Some(&writer), &stake, &mut hands)
            .map_err(text)?;
        let sizes = me_sizes(reader, &settings, &stake, players)?;
        // A Fortune win is the stake's: counted for every size together only.
        let wins: Option<Vec<FortuneWin>> = match players {
            Some(_) => None,
            None => Some(
                reader
                    .aof_fortune(Some(&stake))
                    .map_err(text)?
                    .iter()
                    .map(AofFortuneRow::win)
                    .collect(),
            ),
        };
        tracker::me(
            &stake,
            players,
            &hands,
            &sizes,
            &tracker_settings(&settings),
            wins.as_deref(),
            EquityDto {
                hands: fill.hands,
                cached: fill.cached,
                computed: fill.computed,
            },
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Every one of our decisions at one spot (a table size, 4 or 3, and a node
/// id) at a stake, judged as [`aof_me`] judges them, in the order played:
/// the AoF screen's list of a spot (`aof_me` lists only the worst). Off-tree
/// decisions are not in it.
#[tauri::command]
pub async fn aof_spot_decisions<R: Runtime>(
    app: AppHandle<R>,
    settings: State<'_, SettingsState>,
    stake: String,
    players: u32,
    spot: String,
) -> Result<Vec<rail_aof::me::Judged>, String> {
    allowed(&app)?;
    let players = table_size(players)?;
    let settings = settings.get().aof;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let store = handle
            .try_state::<StoreState>()
            .ok_or_else(|| "the store is not open".to_owned())?;
        let reader = open(&store)?.reader();
        let hands = reader.aof_me_hands(&stake, Some(players)).map_err(text)?;
        let sizes = me_sizes(reader, &settings, &stake, Some(players))?;
        Ok(tracker::spot_decisions(&hands, &sizes, &spot))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// One AoF hand's canonical PHF as JSON text, for the AoF screen's replayer
/// (the window parses it, as `hand_phf`); `None` when no AoF hand has that
/// key. AoF hands are only in `aof_hands`: never in `hands`, so the Hands
/// replayer (its notes, tags, sharing, deletion) never sees one.
#[tauri::command]
pub async fn aof_hand<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    hand_key: String,
) -> Result<Option<String>, String> {
    allowed(&app)?;
    open(&store)?.reader().aof_phf(&hand_key).map_err(text)
}

/// A Fortune win entered by hand.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FortuneDto {
    pub id: i64,
    /// When it was won: ms, the time as printed (as a hand's `playedAt`); a
    /// date alone is its midnight.
    pub won_at: i64,
    /// Cents of `currency`.
    pub amount: i64,
    pub currency: String,
    /// The stake key.
    pub stake: Option<String>,
    pub note: Option<String>,
    pub created_at: i64,
}

impl From<AofFortuneRow> for FortuneDto {
    fn from(row: AofFortuneRow) -> Self {
        Self {
            id: row.id,
            won_at: row.won_at,
            amount: row.amount,
            currency: row.currency,
            stake: row.stake,
            note: row.note,
            created_at: row.created_at,
        }
    }
}

/// The Fortune wins entered, of one stake (its key) or all, newest first.
#[tauri::command]
pub async fn aof_fortune_list<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    stake: Option<String>,
) -> Result<Vec<FortuneDto>, String> {
    allowed(&app)?;
    let rows = open(&store)?
        .reader()
        .aof_fortune(stake.as_deref())
        .map_err(text)?;
    Ok(rows.into_iter().map(FortuneDto::from).collect())
}

/// Enter a Fortune win: `amount` cents at a stake (its key; the win is in
/// its currency), won at `won_at` (ms, as printed; a date alone at its
/// midnight). Tells the window ([`CHANGED_EVENT`]).
#[tauri::command]
pub async fn aof_fortune_add<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    won_at: i64,
    amount: i64,
    stake: String,
    note: Option<String>,
) -> Result<FortuneDto, String> {
    allowed(&app)?;
    if rail_aof::stakes::parse_stake_key(&stake).is_none() {
        return Err(format!("{stake}: not a stake key"));
    }
    if amount <= 0 {
        return Err("a Fortune win is more than nothing".to_owned());
    }
    let writer = open(&store)?.writer().map_err(text)?;
    let row = tauri::async_runtime::spawn_blocking(move || {
        writer.aof_fortune_add(won_at, amount, &stake, note)
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(text)?;
    changed(&app);
    Ok(FortuneDto::from(row))
}

/// Remove a Fortune win; whether there was one by that id. Tells the window
/// ([`CHANGED_EVENT`]).
#[tauri::command]
pub async fn aof_fortune_delete<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    id: i64,
) -> Result<bool, String> {
    allowed(&app)?;
    let writer = open(&store)?.writer().map_err(text)?;
    let deleted = tauri::async_runtime::spawn_blocking(move || writer.aof_fortune_delete(id))
        .await
        .map_err(|error| error.to_string())?
        .map_err(text)?;
    if deleted {
        changed(&app);
    }
    Ok(deleted)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A listed jackpot grid point keeps what the view's row needs, and the
    /// window gets it as the web's row (UTC ISO time, camelCase).
    #[test]
    fn a_listed_grid_point_reads_as_the_views_row() {
        let point: AofGridRow = serde_json::from_value(serde_json::json!({
            "id": "rail-4max-8bb-nl100-crab-jp600k",
            "kind": "table",
            "label": "jackpot 600k",
            "updated_at": "2026-12-06T10:17:28.290657+00:00",
            "players": 4,
            "source": "solve",
            "stake": { "sb": 0.5, "bb": 1, "currency": "USD" },
            "grid": { "base": "rail-4max-8bb-nl100-crab", "poolUsd": 600_000 }
        }))
        .expect("row");
        let row = listed(point, 1);
        assert_eq!(
            (row.players, row.source.as_deref(), row.updated_at),
            (
                Some(4),
                Some("solve"),
                rail_store::time::ms_from_iso("2026-12-06T10:17:28.290Z").expect("ms")
            )
        );
        let dto = serde_json::to_value(AofViewRowDto::from(row)).expect("JSON");
        assert_eq!(dto["updatedAt"], "2026-12-06T10:17:28.290Z");
        assert_eq!(dto["grid"]["poolUsd"], 600_000);
        assert_eq!(dto["stake"]["currency"], "USD");

        // Nothing where the server said nothing; the fetch's time when the
        // row's own does not read.
        let bare: AofGridRow = serde_json::from_value(serde_json::json!({
            "id": "x", "kind": "table", "label": "x", "updated_at": "yesterday",
            "players": null, "stake": null
        }))
        .expect("row");
        let row = listed(bare, 7);
        assert_eq!(
            (row.players, row.source, row.stake, row.grid, row.updated_at),
            (None, None, None, None, 7)
        );
    }

    #[test]
    fn a_table_sets_tier_is_the_one_its_rakeback_names() {
        let stakes = GgStakes::bundled();
        for tier in &stakes.tiers {
            let share = stakes.rakeback_share(tier);
            assert_eq!(tier_label(stakes, Some(share)), Some(tier.label.clone()));
        }
        assert_eq!(tier_label(stakes, Some(0.95)), None);
        assert_eq!(tier_label(stakes, None), None);
    }

    #[test]
    fn settings_take_a_tier_and_a_sane_leaderboard_value() {
        let ok = checked("turtle", 0.03).expect("ok");
        assert_eq!(ok.tier, "turtle");
        assert!(checked("fish", 0.0).is_ok());
        assert!(checked("shark", LEADERBOARD_MAX_BB_PER_POINT).is_ok());
        assert!(checked("whalez", 0.02).is_err());
        assert!(checked("crab", -0.01).is_err());
        assert!(checked("crab", 1.5).is_err());
        assert!(checked("crab", f64::NAN).is_err());
        assert!(checked("crab", f64::INFINITY).is_err());
    }

    #[test]
    fn a_hands_rewards_follow_the_settings() {
        let table = GgStakes::bundled();
        let share = |id: &str| table.rakeback_share(table.tier(id).expect("tier"));
        let crab = AofSettings::default();
        let nl100 = hand_rewards(&crab, "0.5/1 USD").expect("nl100");
        assert_eq!(hand_rewards(&crab, "nl100"), Some(nl100));
        assert_eq!(nl100.rakeback_share, share("crab"));
        assert_eq!(nl100.leaderboard_bb_per_point, 0.02);
        let turtle = AofSettings {
            tier: "turtle".to_owned(),
            leaderboard_bb_per_point: 0.03,
        };
        let at_turtle = hand_rewards(&turtle, "nl100").expect("nl100");
        assert_eq!(at_turtle.rakeback_share, share("turtle"));
        assert_eq!(at_turtle.leaderboard_bb_per_point, 0.03);
        assert_eq!(hand_rewards(&crab, "0.02/0.05 USD"), None);
    }
}
