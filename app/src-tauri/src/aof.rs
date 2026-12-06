//! The All-in or Fold tracker's commands (docs/AOF-TRACKER.md §3, §8, §9.4):
//! thin, over `rail_store::aof`, `rail_aof::stakes` and the download of the
//! equilibrium tables (`rail_sync::ingest::aof`).
//!
//! - **Admin only.** Every `aof_*` command answers [`NOT_ADMIN`] unless the
//!   kept profile says the account signed in now is an admin
//!   (`crate::profile::is_admin`; signed out is never one).
//! - **Async** (`Result<_, String>`): a sync command that reaches a window
//!   builder deadlocks on Windows (#387); none here does, but every read is
//!   async, as in `analytics.rs`.
//! - **The tables** come from `public.aof_tables` with the account's own
//!   token (RLS: admins only): our equilibria (`source` `solve`) and every
//!   rewards summary, checked and kept in `aof_table_sets`
//!   (`WriterHandle::aof_store_downloaded`). On demand
//!   ([`aof_tables_download`]), and by itself once the profile says admin
//!   (at start, after a sign-in) when the kept copy is older than
//!   [`STALE_AFTER_MS`] ([`refresh_if_stale`]): in the background, never
//!   holding up the start. One download at a time.
//! - **Settings**: the Ocean Rewards tier and the leaderboard's value per
//!   point, in `settings.json` (`settings::AofSettings`).
//! - **The pool** ([`aof_pool`], AT4): `rail_aof::pool` over the hands of one
//!   stake and table size, against the table set kept for that stake whose
//!   tier is nearest Settings' ([`table_for`]). Quick: computed on each call.
//! - **The adjustments** ([`aof_adjust`], AT5): `rail_aof::adjust`, tens of
//!   millions of deals a run, so a background job on its own thread (one at
//!   a time, a rayon pool of [`adjust_threads`] workers), cached in
//!   `aof_results` under the hands' mark and the table's id and version and
//!   computed again only when either changes. Its progress goes to the
//!   window as [`ADJUST_EVENT`].
//!
//! The window hears [`CHANGED_EVENT`] when a download starts and ends.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Instant;

use rail_aof::adjust::{AdjustOptions, Adjustment, DEFAULT_DEALS};
use rail_aof::game::Game;
use rail_aof::pool::{EqTable, PoolReport, TableRef};
use rail_aof::stakes::{GgStakes, HandRewards, Spread};
use rail_store::{
    AofResultRow, AofStakeCount, AofTableDoc, AofTableSetRow, DownloadedDoc, TablesStored,
};
use rail_sync::ingest::IngestClient;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::account::AccountState;
use crate::commands::{SettingsState, StoreState};
use crate::profile::{self, SIGNED_OUT, UNAVAILABLE};
use crate::settings::AofSettings;

/// The answer of every `aof_*` command to anyone but an admin.
pub const NOT_ADMIN: &str = "notAdmin";

/// The window event when [`aof_status`] would answer differently.
pub const CHANGED_EVENT: &str = "aof-changed";

/// A kept copy of the tables older than this is fetched again by itself.
pub const STALE_AFTER_MS: i64 = 24 * 60 * 60 * 1000;

/// The highest leaderboard value Settings takes, bb per point.
pub const LEADERBOARD_MAX_BB_PER_POINT: f64 = 1.0;

/// The last download, for the window.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadInfo {
    pub running: bool,
    /// When the last one ended (Unix ms), and why it failed if it did.
    pub ended_at_ms: Option<i64>,
    pub error: Option<String>,
}

/// The app's state: one download at a time, and how the last one went;
/// the adjustment jobs queued or running, and the lock that runs one at a
/// time.
#[derive(Debug, Default)]
pub struct AofState {
    download: tokio::sync::Mutex<()>,
    info: Mutex<DownloadInfo>,
    jobs: Mutex<HashMap<(String, u32), AdjustProgress>>,
    compute: Arc<Mutex<()>>,
}

impl AofState {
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

/// The gate: [`NOT_ADMIN`] unless the account signed in now is an admin.
fn admin<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    if profile::is_admin(app) {
        Ok(())
    } else {
        Err(NOT_ADMIN.to_owned())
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
        }
    }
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
    state: State<'_, AofState>,
) -> Result<AofStatusDto, String> {
    admin(&app)?;
    let reader = open(&store)?.reader();
    let status = reader.aof_status().map_err(text)?;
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
        table_sets: reader
            .aof_table_sets()
            .map_err(text)?
            .into_iter()
            .map(TableSetDto::from)
            .collect(),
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
    admin(app)?;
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
    let rows = client
        .aof_tables_as(account.as_ref())
        .await
        .map_err(profile::code_of)?;
    // Signed out, switched, or no longer an admin while it ran: not kept.
    if account.user().map(|(id, _)| id).as_deref() != Some(user_id.as_str()) {
        return Err(SIGNED_OUT.to_owned());
    }
    admin(app)?;
    let fetched_at = rail_store::time::now_ms();
    let docs: Vec<DownloadedDoc> = rows
        .into_iter()
        .map(|row| DownloadedDoc {
            updated_at: row.updated_at_ms().unwrap_or(fetched_at),
            data: row.data.to_string(),
            id: row.id,
            kind: row.kind,
            label: row.label,
        })
        .collect();
    // Checking a few MB of tables: off the async threads.
    let done =
        tauri::async_runtime::spawn_blocking(move || writer.aof_store_downloaded(docs, fetched_at))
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

/// Fetch the tables in the background when the account is an admin and the
/// kept copy is older than [`STALE_AFTER_MS`] (or there is none). After the
/// profile check at start and after a sign-in.
pub fn refresh_if_stale<R: Runtime>(app: &AppHandle<R>) {
    if !profile::is_admin(app) {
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

// ------------------------------------------------- stakes, tiers, settings --

/// One of GG's stakes, as the tracker counts it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StakeDto {
    /// `nl100`.
    pub id: String,
    /// The stake key (`0.5/1 USD`).
    pub key: String,
    /// `$0.50/$1`.
    pub label: String,
    /// Blinds, USD.
    pub sb: f64,
    pub bb: f64,
    pub stack_bb: f64,
    /// The fixed fee per hand dealt and its parts, bb.
    pub fee_bb: f64,
    pub rake_bb: f64,
    pub jackpot_fee_bb: f64,
    pub fortune_fee_bb: f64,
    /// The All-In Fortune per all-in action, bb.
    pub fortune_per_all_in_bb: Spread,
    /// The AoF Jackpot's payout, bb.
    pub jackpot_payout_bb: f64,
    /// The leaderboard per point before the user sets one, bb.
    pub leaderboard_default_bb_per_point: f64,
}

/// One Ocean Rewards tier.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TierDto {
    pub id: String,
    pub label: String,
    /// Of the rake part of the fee.
    pub rakeback_share: f64,
}

/// GG's stakes and tiers (`rail_aof::stakes`), and the defaults.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AofConfigDto {
    /// When GG's figures were read.
    pub as_of: String,
    pub stakes: Vec<StakeDto>,
    pub tiers: Vec<TierDto>,
    pub default_tier: String,
    pub default_leaderboard_bb_per_point: f64,
    pub max_leaderboard_bb_per_point: f64,
}

/// GG's stakes (fees, Fortune, Jackpot, leaderboard default) and the Ocean
/// Rewards tiers (rakeback share).
#[tauri::command]
pub async fn aof_config<R: Runtime>(app: AppHandle<R>) -> Result<AofConfigDto, String> {
    admin(&app)?;
    let table = GgStakes::bundled();
    Ok(AofConfigDto {
        as_of: table.as_of.clone(),
        stakes: table
            .stakes
            .iter()
            .map(|stake| {
                let fortune = table.fortune_per_all_in(stake);
                StakeDto {
                    id: stake.id.clone(),
                    key: stake.key(),
                    label: stake.label.clone(),
                    sb: stake.sb,
                    bb: stake.bb,
                    stack_bb: stake.stack_bb,
                    fee_bb: stake.fee_bb(),
                    rake_bb: stake.fees.rake_bb,
                    jackpot_fee_bb: stake.fees.jackpot_bb,
                    fortune_fee_bb: stake.fees.fortune_bb,
                    fortune_per_all_in_bb: fortune,
                    jackpot_payout_bb: stake.jackpot_payout_bb(),
                    leaderboard_default_bb_per_point: stake.leaderboard_default_bb_per_point(),
                }
            })
            .collect(),
        tiers: table
            .tiers
            .iter()
            .map(|tier| TierDto {
                id: tier.id.clone(),
                label: tier.label.clone(),
                rakeback_share: table.rakeback_share(tier),
            })
            .collect(),
        default_tier: rail_aof::stakes::DEFAULT_TIER.to_owned(),
        default_leaderboard_bb_per_point: rail_aof::stakes::LEADERBOARD_DEFAULT_BB_PER_POINT,
        max_leaderboard_bb_per_point: LEADERBOARD_MAX_BB_PER_POINT,
    })
}

/// One hand's rewards and fee at a stake (its key or id), at the tier and
/// leaderboard value in Settings; `None` for a stake GG's table does not
/// list. For the later steps (AT6) and the shell.
pub fn hand_rewards(settings: &AofSettings, stake: &str) -> Option<HandRewards> {
    let table = GgStakes::bundled();
    let stake = table.stake_by_key(stake).or_else(|| table.stake(stake))?;
    let tier = table
        .tier(&settings.tier)
        .or_else(|| table.tier(rail_aof::stakes::DEFAULT_TIER))?;
    Some(table.hand_rewards(stake, tier, settings.leaderboard_bb_per_point))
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
    admin(&app)?;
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
    admin(&app)?;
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
    if matches!(players, 3 | 4) {
        Ok(players)
    } else {
        Err(format!("{players} players: the tables are 4-max and 3-max"))
    }
}

/// The table set kept for a stake and size whose tier (rakeback) is nearest
/// Settings' tier, then the newest ([`rail_aof::pool::choose_table`]),
/// read; `None` without one.
fn table_for(
    reader: &rail_store::Reader,
    settings: &AofSettings,
    stake: &str,
    players: u32,
) -> Result<Option<(AofTableDoc, EqTable)>, String> {
    let docs = reader.aof_table_docs(stake, players).map_err(text)?;
    let stakes = GgStakes::bundled();
    let tier = stakes
        .tier(&settings.tier)
        .or_else(|| stakes.tier(rail_aof::stakes::DEFAULT_TIER));
    let rakeback = tier.map_or(0.0, |tier| stakes.rakeback_share(tier));
    let candidates: Vec<(Option<f64>, i64, &str)> = docs
        .iter()
        .map(|doc| {
            (
                EqTable::rakeback_pct(&doc.data),
                doc.updated_at,
                doc.id.as_str(),
            )
        })
        .collect();
    let Some(index) = rail_aof::pool::choose_table(&candidates, rakeback) else {
        return Ok(None);
    };
    let doc = docs.into_iter().nth(index).ok_or("no table")?;
    let table = EqTable::from_json(&doc.data).map_err(|error| format!("{}: {error}", doc.id))?;
    Ok(Some((doc, table)))
}

/// What a cached answer was computed against: the table's id and version.
fn table_version(doc: &AofTableDoc) -> String {
    format!("{}@{}", doc.id, doc.updated_at)
}

/// The pool at one stake and table size.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PoolDto {
    /// The stake key (`0.5/1 USD`).
    pub stake: String,
    #[serde(flatten)]
    pub report: PoolReport,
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
    admin(&app)?;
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
        let report = rail_aof::pool::analyse(players, &decisions, table.as_ref().map(|(_, t)| t))?;
        Ok(PoolDto { stake, report })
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

/// What an adjustment is computed from and how, kept with it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AdjustResult {
    /// The stake key; the table size is the adjustment's own `players`.
    pub stake: String,
    pub table: TableRef,
    pub table_version: String,
    pub data_mark: String,
    /// The pool's model: the overall factors and each spot's share
    /// ([`rail_aof::pool::Spot::model`]).
    pub jam_factor: Option<f64>,
    pub call_factor: Option<f64>,
    pub model: Vec<ModelSpot>,
    pub threads: usize,
    pub millis: u64,
    #[serde(flatten)]
    pub adjustment: Adjustment,
}

/// One spot of the pool's model.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelSpot {
    pub id: String,
    pub n: u64,
    pub share: Option<f64>,
    pub from: Option<&'static str>,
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
    error: Option<String>,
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
/// they were, else the job's progress (the job started if none runs).
#[tauri::command]
pub async fn aof_adjust<R: Runtime>(
    app: AppHandle<R>,
    settings: State<'_, SettingsState>,
    stake: String,
    players: u32,
) -> Result<AdjustAnswer, String> {
    admin(&app)?;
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
        let mark = reader.aof_data_mark(&stake, players).map_err(text)?;
        let cached = reader
            .aof_result(ADJUST_KIND, &stake, players)
            .map_err(text)?;
        let parse = |row: &AofResultRow| serde_json::from_str::<serde_json::Value>(&row.result);
        if let Some(row) = &cached
            && row.data_mark == mark
            && row.table_version == table_version(&doc)
            && let Ok(result) = parse(row)
        {
            return Ok(AdjustAnswer::Ready {
                result,
                computed_at: row.computed_at,
            });
        }
        let previous = cached.as_ref().and_then(|row| parse(row).ok());
        let state = handle
            .try_state::<AofState>()
            .ok_or_else(|| UNAVAILABLE.to_owned())?;
        let key = (stake.clone(), players);
        let mut jobs = state.jobs.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(progress) = jobs.get(&key) {
            return Ok(AdjustAnswer::Computing {
                progress: *progress,
                previous,
            });
        }
        let progress = AdjustProgress {
            done: 0,
            total: rail_aof::adjust::steps(
                usize::try_from(players).unwrap_or(4),
                rail_aof::pool::fish_types().len(),
            ),
            queued: true,
        };
        jobs.insert(key, progress);
        drop(jobs);
        start_adjust(&handle, stake, players, progress)?;
        Ok(AdjustAnswer::Computing { progress, previous })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Clears a job's entry when its thread ends, however it ends, and tells
/// the window.
struct JobGuard<R: Runtime> {
    app: AppHandle<R>,
    stake: String,
    players: u32,
    progress: AdjustProgress,
    error: Option<String>,
}

impl<R: Runtime> Drop for JobGuard<R> {
    fn drop(&mut self) {
        if let Some(state) = self.app.try_state::<AofState>() {
            state
                .jobs
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&(self.stake.clone(), self.players));
        }
        let event = AdjustEvent {
            stake: self.stake.clone(),
            players: self.players,
            progress: self.progress,
            finished: true,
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
    progress: AdjustProgress,
) -> Result<(), String> {
    let mut guard = JobGuard {
        app: app.clone(),
        stake,
        players,
        progress,
        // Until it ends well.
        error: Some("the adjustment stopped".to_owned()),
    };
    let spawned = std::thread::Builder::new()
        .name("aof-adjust".into())
        .spawn(move || {
            let compute = guard
                .app
                .try_state::<AofState>()
                .map(|state| Arc::clone(&state.compute));
            let one = compute
                .as_ref()
                .map(|lock| lock.lock().unwrap_or_else(PoisonError::into_inner));
            let started = Instant::now();
            let outcome = run_adjust(&mut guard);
            match &outcome {
                Ok(()) => log::info!(
                    "AoF adjust {} {}-max: {} ms",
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
            guard.error = outcome.err();
            // The next job may start before the window hears this one ended.
            drop(one);
            drop(guard);
        });
    spawned.map(drop).map_err(|error| error.to_string())
}

/// A job's progress into its entry and to the window.
fn tell_progress<R: Runtime>(
    app: &AppHandle<R>,
    stake: &str,
    players: u32,
    progress: AdjustProgress,
) {
    if let Some(state) = app.try_state::<AofState>() {
        state
            .jobs
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert((stake.to_owned(), players), progress);
    }
    let event = AdjustEvent {
        stake: stake.to_owned(),
        players,
        progress,
        finished: false,
        error: None,
    };
    if let Err(error) = app.emit(ADJUST_EVENT, event) {
        log::debug!("{ADJUST_EVENT}: {error}");
    }
}

/// One job: the pool fitted, the adjustments computed, the result kept.
fn run_adjust<R: Runtime>(guard: &mut JobGuard<R>) -> Result<(), String> {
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
    let report = rail_aof::pool::analyse(players, &decisions, Some(&table))?;
    let pool = rail_aof::pool::pool_profile(&table, &report);
    let game = Game::new(table.game.clone())?;
    let threads = adjust_threads();
    let workers = rail_aof::solver::pool(threads)?;
    let opts = AdjustOptions::new(DEFAULT_DEALS, threads);
    guard.progress.queued = false;
    tell_progress(&app, &stake, players, guard.progress);
    let started = Instant::now();
    let adjustment = {
        let mut progress = |done: usize, total: usize| {
            guard.progress = AdjustProgress {
                done,
                total,
                queued: false,
            };
            tell_progress(&app, &stake, players, guard.progress);
        };
        rail_aof::adjust::adjust(
            &game,
            &table,
            &pool,
            &rail_aof::pool::fish_types(),
            &opts,
            &workers,
            &mut progress,
        )?
    };
    let millis = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    let result = AdjustResult {
        stake: stake.clone(),
        table: TableRef {
            id: table.id.clone(),
            label: table.label.clone(),
        },
        table_version: table_version(&doc),
        data_mark: data_mark.clone(),
        jam_factor: report.first_in.factor,
        call_factor: report.vs_jam.factor,
        model: report
            .spots
            .iter()
            .map(|spot| ModelSpot {
                id: spot.id.clone(),
                n: spot.n,
                share: spot.model,
                from: spot.model_from,
            })
            .collect(),
        threads,
        millis,
        adjustment,
    };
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
                table_version: table_version(&doc),
                result: json,
                computed_at: rail_store::time::now_ms(),
            },
        )
        .map_err(text)
}

#[cfg(test)]
mod tests {
    use super::*;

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
