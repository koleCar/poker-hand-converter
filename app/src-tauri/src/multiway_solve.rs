//! Three-way (multiway) solves on this computer (docs/MULTIWAY.md §5 M4):
//! the Multiway tab's backend over `rail_solver::multi`.
//!
//! - `multiway_memory_estimate(spot, storage, threads)`: the setup's memory
//!   line, before anything is allocated (the tree is counted, not built):
//!   both storages' estimates, the storage a start would take, this
//!   computer's memory and the refusal a start would give.
//! - `multiway_solve_start(req)`: checks the spot and the memory, takes the
//!   one-solve-at-a-time slot it shares with the nodelock and Custom solves
//!   ([`Running`]), frees the nodelock's warm solver, saves the row
//!   (`solving`) and answers its id at once; the solve runs on its own
//!   thread. The row's id is the job's.
//! - Progress arrives as `multiway://progress` events ([`ProgressEvent`]),
//!   the end as one `multiway://done` ([`DoneEvent`]); by then the row is
//!   saved: `solved` with its chunk, `cancelled` or `failed`.
//! - `multiway_solve_cancel(id)`, `multiway_solve_status()` (the running
//!   solve and its last progress, for a window that opens while it runs),
//!   `multiway_solve_result(id)` (the solved row and its chunk as one
//!   frame, `nodelock_store::frame`; no bytes while it is not solved).
//! - `multiway_list()`: the Multiway tab's rows (the nodelock history
//!   leaves them out). Open, rename, delete, move, folders (scope
//!   `multiway`) and `.railsolve` files are the nodelock store's commands.
//!
//! **Storage.** Rows of `node_locks` with `set_id = 'multiway'`
//! ([`rail_store::MULTIWAY_SET_ID`]): `line` `m-` and the first 12 hex of
//! `lock_hash` (SHA-256 of the spot and the seats), `flop` (and `turn`,
//! `river`) the board, `lock_json` what was solved and how ([`LockJson`]),
//! `summary_json` the result's headline ([`MultiwayStats`]), `result` the
//! `RMWY` chunk with the flop and turn stored (`streets: 2`), kept
//! zstd-compressed by the store and read back as written.
//!
//! **Memory.** As the nodelock chooses: float32 when its estimate fits two
//! fifths of this computer's memory, else 16-bit; a start whose storage's
//! estimate does not fit two fifths is refused. Where the OS does not say
//! how much memory there is (only macOS is asked today), "auto" takes
//! 16-bit and nothing is refused.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use rail_solver::cards::{card_code, parse_cards};
use rail_solver::multi::{
    MULTI_DCFR, MultiChunkInput, MultiConfig, MultiProgress, MultiRunOptions, MultiRunResult,
    MultiSolver, MultiSpotInput, MultiStoppedBy, Storage, TreeCounts, choose_storage,
    encode_multi_chunk, memory_estimate,
};
use rail_solver::nodelock::default_threads;
use rail_store::{MULTIWAY_SET_ID, NodeLockRow, NodeLockStatus, NodeLockStreet};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::commands::StoreState;
use crate::nodelock_solve::{Running, SolveKind, release_warm, solve_share, total_memory_bytes};
use crate::nodelock_store::{NodeLockDto, frame, new_id, open};

pub const PROGRESS_EVENT: &str = "multiway://progress";
pub const DONE_EVENT: &str = "multiway://done";

/// The streets a chunk stores from the board's (the flop and the turn;
/// rivers are re-solved when opened, docs/MULTIWAY.md §5 M3).
const STORED_STREETS: usize = 2;

/// The default accuracy: NashConv 2.5% of the pot (§4.1, Fast's).
const DEFAULT_TARGET_PCT: f64 = 2.5;

/// The storage the user chose.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StorageChoice {
    /// float32 when it fits two fifths of the memory, else 16-bit.
    #[default]
    Auto,
    F32,
    I16,
}

/// What `multiway_solve_start` takes.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiwayRequest {
    /// The spot: board, a range per seat (first to act first), pot, stack,
    /// menus per street and seat, raise caps, all-in threshold, minimum bet,
    /// rake (`rail_solver::multi::MultiSpotInput`).
    pub spot: MultiSpotInput,
    /// A name per seat, first to act first ("BB", "UTG", "BTN").
    pub seats: Vec<String>,
    /// The row's name ("BB vs UTG vs BTN · K♠5♥3♠").
    pub name: String,
    /// The Multiway folder it goes in; none or unknown: the top level.
    #[serde(default)]
    pub folder_id: Option<String>,
    /// The tree preset it was built from ("fast", "standard", "custom"):
    /// kept on the row, not read here.
    #[serde(default)]
    pub preset: Option<String>,
    /// Stop at this NashConv, % of the pot (default 2.5).
    #[serde(default)]
    pub target_pct: Option<f64>,
    /// At most this many iterations (default 1000).
    #[serde(default)]
    pub max_iterations: Option<u32>,
    /// Measure every this many iterations (default 20).
    #[serde(default)]
    pub check_every: Option<u32>,
    #[serde(default)]
    pub storage: StorageChoice,
    /// Worker threads (default all cores but one).
    #[serde(default)]
    pub threads: Option<usize>,
    /// What the app solved it from (set, line, names): into the chunk's
    /// header and the row's `lock_json`.
    #[serde(default)]
    pub source: Option<Value>,
}

/// The storage a solve takes, its estimate and the memory's.
#[derive(Debug, Clone)]
pub(crate) struct Plan {
    pub storage: Storage,
    pub f32_bytes: u64,
    pub i16_bytes: u64,
    pub threads: usize,
    pub total: Option<u64>,
    pub counts: TreeCounts,
    pub hands: Vec<usize>,
}

impl Plan {
    /// Bytes the chosen storage takes.
    pub(crate) fn bytes(&self) -> u64 {
        match self.storage {
            Storage::I16 => self.i16_bytes,
            _ => self.f32_bytes,
        }
    }

    /// Bytes a solve may take here; `None`: the OS does not say.
    pub(crate) fn budget(&self) -> Option<u64> {
        self.total.map(solve_share)
    }

    /// Why a start would be refused: the chosen storage's estimate over two
    /// fifths of the memory.
    pub(crate) fn refusal(&self) -> Option<String> {
        let budget = self.budget()?;
        let total = self.total?;
        if self.bytes() <= budget {
            return None;
        }
        let (storage, hint) = match self.storage {
            Storage::I16 => ("16-bit", "fewer sizes or narrower ranges"),
            _ if self.i16_bytes <= budget => ("float32", "16-bit storage"),
            _ => ("float32", "fewer sizes or narrower ranges"),
        };
        Some(format!(
            "This tree needs about {} in {storage} storage; a solve may take two fifths of this \
             computer's {}, {}. Choose {hint}.",
            gb(self.bytes()),
            gb(total),
            gb(budget)
        ))
    }
}

/// "7.8 GB" (decimal GB, rounded up to a tenth).
fn gb(bytes: u64) -> String {
    let tenths = bytes.div_ceil(100_000_000);
    format!("{}.{} GB", tenths / 10, tenths % 10)
}

/// MB, rounded up.
fn mb(bytes: u64) -> u64 {
    bytes.div_ceil(1_000_000)
}

/// The storage and memory of a solve of `spot`, counted, not built.
pub(crate) fn plan(
    spot: &MultiSpotInput,
    choice: StorageChoice,
    threads: Option<usize>,
    total: Option<u64>,
) -> Result<Plan, String> {
    let threads = threads.unwrap_or_else(default_threads).clamp(1, 256);
    let (counts, hands) = spot.counts().map_err(|e| e.0)?;
    let f32_bytes = memory_estimate(&counts, &hands, Storage::F32, threads);
    let i16_bytes = memory_estimate(&counts, &hands, Storage::I16, threads);
    let storage = match (choice, total) {
        (StorageChoice::F32, _) => Storage::F32,
        (StorageChoice::I16, _) | (StorageChoice::Auto, None) => Storage::I16,
        (StorageChoice::Auto, Some(total)) => choose_storage(f32_bytes, total),
    };
    Ok(Plan {
        storage,
        f32_bytes,
        i16_bytes,
        threads,
        total,
        counts,
        hands,
    })
}

/// `multiway_memory_estimate`'s answer: MB throughout.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryEstimate {
    /// The storage a start would take ("f32" or "i16").
    pub storage: Storage,
    /// That storage's estimate.
    pub memory_mb: u64,
    pub f32_mb: u64,
    pub i16_mb: u64,
    /// This computer's memory; null where the OS does not say.
    pub total_memory_mb: Option<u64>,
    /// What a solve may take: two fifths of it.
    pub budget_mb: Option<u64>,
    /// Whether a start would go ahead.
    pub fits: bool,
    /// The message a start would refuse with.
    pub refusal: Option<String>,
    pub threads: usize,
    /// The tree: nodes, decision nodes and strategy entries.
    pub nodes: usize,
    pub decisions: usize,
    pub entries: u64,
    /// Each seat's hands once the board is out, first to act first.
    pub hands: Vec<usize>,
}

impl MemoryEstimate {
    pub(crate) fn of(plan: &Plan) -> Self {
        let refusal = plan.refusal();
        Self {
            storage: plan.storage,
            memory_mb: mb(plan.bytes()),
            f32_mb: mb(plan.f32_bytes),
            i16_mb: mb(plan.i16_bytes),
            total_memory_mb: plan.total.map(mb),
            budget_mb: plan.budget().map(mb),
            fits: refusal.is_none(),
            refusal,
            threads: plan.threads,
            nodes: plan.counts.nodes,
            decisions: plan.counts.actions,
            entries: plan.counts.entries,
            hands: plan.hands.clone(),
        }
    }
}

/// What a solve of `spot` would take on this computer (the setup's memory
/// line). Async: counting a big tree takes up to a second.
#[tauri::command]
pub async fn multiway_memory_estimate(
    spot: MultiSpotInput,
    storage: Option<StorageChoice>,
    threads: Option<usize>,
) -> Result<MemoryEstimate, String> {
    let plan = plan(
        &spot,
        storage.unwrap_or_default(),
        threads,
        total_memory_bytes(),
    )?;
    Ok(MemoryEstimate::of(&plan))
}

/// A progress event (`multiway://progress`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressEvent {
    /// The row's id.
    pub id: String,
    /// `solving`, then `saving` (the chunk is encoded and stored: 1 - 8 s).
    pub phase: &'static str,
    pub iteration: u32,
    /// NashConv at the last measurement, % of the pot; null before the first.
    pub percent_pot: Option<f64>,
    pub elapsed_ms: f64,
    /// To the target, once two measurements show the figure falling.
    pub eta_ms: Option<f64>,
    pub memory_mb: u64,
    pub target_pct: f64,
}

#[allow(clippy::float_arithmetic)] // seconds into milliseconds
fn progress_event(id: &str, phase: &'static str, p: &MultiProgress, target: f64) -> ProgressEvent {
    ProgressEvent {
        id: id.to_owned(),
        phase,
        iteration: p.iteration,
        percent_pot: p.percent_pot,
        elapsed_ms: p.elapsed_s * 1000.0,
        eta_ms: p.eta_s.map(|s| s * 1000.0),
        memory_mb: mb(p.memory_bytes),
        target_pct: target,
    }
}

/// How a finished solve ran: `multiway://done`'s `stats`, and the row's
/// `summary_json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiwayStats {
    pub iterations: u32,
    /// The last measurement, % of the pot (the sum of the seats' gains).
    pub nash_conv_pct: Option<f64>,
    pub stopped_by: MultiStoppedBy,
    pub seconds: f64,
    pub peak_mb: u64,
    pub threads: usize,
    pub storage: Storage,
    /// Each seat's value of the game and what a best response would gain,
    /// chips, first to act first.
    pub values: Vec<f64>,
    pub gains: Vec<f64>,
    /// The chunk's size before the store compresses it; 0 without one.
    pub chunk_bytes: usize,
    pub seats: Vec<String>,
}

/// A solve's end (`multiway://done`). `ok` false: `error` is `cancelled`,
/// `deleted` (the row went while it ran) or why it failed; `stats` is there
/// whenever iterations ran.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DoneEvent {
    pub id: String,
    pub ok: bool,
    pub error: Option<String>,
    pub stats: Option<MultiwayStats>,
}

/// What `lock_json` holds for a multiway row: what was solved and how, so
/// the setup can open it again ("Edit spot as new").
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LockJson {
    pub version: u32,
    /// Always `multiway`.
    pub kind: String,
    pub spot: MultiSpotInput,
    pub seats: Vec<String>,
    pub preset: Option<String>,
    pub target_pct: f64,
    pub max_iterations: u32,
    pub check_every: u32,
    pub storage: StorageChoice,
    pub threads: Option<usize>,
    pub source: Option<Value>,
}

#[derive(Debug, Default)]
struct Job {
    cancel: Arc<AtomicBool>,
    progress: Option<ProgressEvent>,
}

fn jobs() -> &'static Mutex<HashMap<String, Job>> {
    static JOBS: OnceLock<Mutex<HashMap<String, Job>>> = OnceLock::new();
    JOBS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// SHA-256 of the spot and the seats, as JSON: the same spot, the same hash.
fn spot_hash(spot: &MultiSpotInput, seats: &[String]) -> Result<String, String> {
    let bytes = serde_json::to_vec(&(spot, seats)).map_err(|e| e.to_string())?;
    Ok(hex(
        ring::digest::digest(&ring::digest::SHA256, &bytes).as_ref()
    ))
}

/// The run's stops: the request's, else the defaults of §4.1.
fn run_options(req: &MultiwayRequest) -> MultiRunOptions {
    let defaults = MultiRunOptions::default();
    MultiRunOptions {
        target_percent: req.target_pct.unwrap_or(DEFAULT_TARGET_PCT).max(0.0),
        max_iterations: req.max_iterations.unwrap_or(defaults.max_iterations),
        check_every: req.check_every.unwrap_or(defaults.check_every).max(1),
        ..defaults
    }
}

/// The row a start saves (`solving`, no chunk).
fn new_row(
    id: String,
    req: &MultiwayRequest,
    options: &MultiRunOptions,
) -> Result<NodeLockRow, String> {
    let board = parse_cards(&req.spot.board).map_err(|e| e.0)?;
    if !(3..=5).contains(&board.len()) {
        return Err("a multiway spot's board has 3 to 5 cards".to_owned());
    }
    let codes: Vec<String> = board.iter().map(|&c| card_code(c)).collect();
    let hash = spot_hash(&req.spot, &req.seats)?;
    let lock = LockJson {
        version: 1,
        kind: "multiway".to_owned(),
        spot: req.spot.clone(),
        seats: req.seats.clone(),
        preset: req.preset.clone(),
        target_pct: options.target_percent,
        max_iterations: options.max_iterations,
        check_every: options.check_every,
        storage: req.storage,
        threads: req.threads,
        source: req.source.clone(),
    };
    Ok(NodeLockRow {
        id,
        name: req.name.clone(),
        created_at: 0,
        updated_at: 0,
        set_id: MULTIWAY_SET_ID.to_owned(),
        line: format!("m-{}", &hash[..12]),
        flop: codes[..3].concat(),
        turn: codes.get(3).cloned(),
        river: codes.get(4).cloned(),
        street: match codes.len() {
            3 => NodeLockStreet::Flop,
            4 => NodeLockStreet::Turn,
            _ => NodeLockStreet::River,
        },
        node_path: String::new(),
        lock_json: serde_json::to_string(&lock).map_err(|e| e.to_string())?,
        lock_hash: hash,
        preset: req.preset.clone(),
        status: NodeLockStatus::Solving,
        engine: Some("native".to_owned()),
        threads: None,
        iterations: None,
        exploitability_pct: None,
        seconds: None,
        peak_mb: None,
        summary_json: None,
        result: None,
        result_size: None,
        folder_id: req.folder_id.clone(),
        parent_id: None,
        sort: 0.0,
    })
}

/// Starts a multiway solve; answers the row's id (the job's). Refused: a
/// bad spot, seats that do not match its ranges, a tree that does not fit
/// the memory, another solve running, the store closed.
#[tauri::command]
pub async fn multiway_solve_start<R: Runtime>(
    app: AppHandle<R>,
    store: State<'_, StoreState>,
    req: MultiwayRequest,
) -> Result<String, String> {
    if req.seats.len() != req.spot.ranges.len() || req.seats.iter().any(|s| s.trim().is_empty()) {
        return Err("a name for every seat, first to act first".to_owned());
    }
    let plan = plan(&req.spot, req.storage, req.threads, total_memory_bytes())?;
    if let Some(refusal) = plan.refusal() {
        return Err(refusal);
    }
    let options = run_options(&req);
    let row = new_row(new_id()?, &req, &options)?;
    let writer = open(&store)?.writer().map_err(|e| e.to_string())?;
    let running = Running::begin(SolveKind::Multiway)?;
    // The nodelock's warm solver (up to a few GB) goes before this one is built.
    release_warm();
    let id = row.id.clone();
    writer
        .save_node_lock(row.clone(), rail_store::time::now_ms())
        .map_err(|e| e.to_string())?;
    let cancel = Arc::new(AtomicBool::new(false));
    jobs()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .insert(
            id.clone(),
            Job {
                cancel: Arc::clone(&cancel),
                progress: None,
            },
        );
    let job = id.clone();
    let spawned = std::thread::Builder::new()
        .name("multiway-solve".into())
        .spawn(move || {
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                solve(&app, &job, &req, &plan, &options, &cancel)
            }))
            .unwrap_or_else(|_| Err(Failure::error("the multiway solve stopped unexpectedly")));
            let done = finish(&app, row, outcome);
            jobs()
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&job);
            // Before the end is sent, so the window may start the next solve at once.
            drop(running);
            if let Err(error) = app.emit(DONE_EVENT, done) {
                log::warn!("multiway: could not send the end of {job}: {error}");
            }
        });
    if let Err(error) = spawned {
        // The thread did not start: its `Running` went with it.
        jobs()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&id);
        let _ = writer.delete_node_locks(vec![id]);
        return Err(error.to_string());
    }
    Ok(id)
}

/// A solve that did not end solved: why, and how far it got.
#[derive(Debug)]
struct Failure {
    error: String,
    stats: Option<Box<MultiwayStats>>,
    status: NodeLockStatus,
}

impl Failure {
    fn error(error: impl Into<String>) -> Self {
        Self {
            error: error.into(),
            stats: None,
            status: NodeLockStatus::Failed,
        }
    }
}

/// The run's numbers.
fn stats_of(
    run: &MultiRunResult,
    solver: &MultiSolver,
    plan: &Plan,
    seats: &[String],
    chunk_bytes: usize,
) -> MultiwayStats {
    MultiwayStats {
        iterations: run.iterations,
        nash_conv_pct: run.nash_conv.as_ref().map(|n| n.percent_pot),
        stopped_by: run.stopped_by,
        seconds: run.elapsed_s,
        peak_mb: mb(solver.bytes()),
        threads: plan.threads,
        storage: plan.storage,
        values: run
            .nash_conv
            .as_ref()
            .map(|n| n.values.clone())
            .unwrap_or_default(),
        gains: run
            .nash_conv
            .as_ref()
            .map(|n| n.gains.clone())
            .unwrap_or_default(),
        chunk_bytes,
        seats: seats.to_vec(),
    }
}

/// Builds, runs and encodes the solve; the chunk and its numbers.
fn solve<R: Runtime>(
    app: &AppHandle<R>,
    id: &str,
    req: &MultiwayRequest,
    plan: &Plan,
    options: &MultiRunOptions,
    cancel: &AtomicBool,
) -> Result<(Vec<u8>, MultiwayStats), Failure> {
    let game = req.spot.build().map_err(|e| Failure::error(e.0))?;
    let mut solver = MultiSolver::new(
        game,
        MULTI_DCFR,
        MultiConfig {
            storage: plan.storage,
            threads: plan.threads,
            sampling: None,
        },
    );
    let target = options.target_percent;
    let send = |event: ProgressEvent| {
        if let Some(job) = jobs()
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get_mut(id)
        {
            job.progress = Some(event.clone());
        }
        let _ = app.emit(PROGRESS_EVENT, event);
    };
    let mut last = Instant::now()
        .checked_sub(Duration::from_secs(1))
        .unwrap_or_else(Instant::now);
    let mut measured = None;
    let run = solver.run(
        options,
        |progress| {
            // At most ten events a second, and every measurement.
            let new_figure = progress.percent_pot.is_some() && progress.percent_pot != measured;
            if new_figure || last.elapsed() >= Duration::from_millis(100) {
                last = Instant::now();
                measured = progress.percent_pot;
                send(progress_event(id, "solving", progress, target));
            }
        },
        cancel,
    );
    if run.stopped_by == MultiStoppedBy::Cancelled {
        return Err(Failure {
            error: "cancelled".to_owned(),
            stats: Some(Box::new(stats_of(&run, &solver, plan, &req.seats, 0))),
            status: NodeLockStatus::Cancelled,
        });
    }
    send(progress_event(
        id,
        "saving",
        &MultiProgress {
            iteration: run.iterations,
            percent_pot: run.nash_conv.as_ref().map(|n| n.percent_pot),
            elapsed_s: run.elapsed_s,
            eta_s: None,
            memory_bytes: solver.bytes(),
        },
        target,
    ));
    let chunk = encode_multi_chunk(
        &mut solver,
        &MultiChunkInput {
            spot: &req.spot,
            seats: &req.seats,
            run: Some(&run),
            streets: STORED_STREETS,
            dcfr: MULTI_DCFR,
            source: req.source.as_ref(),
        },
    )
    .map_err(|e| Failure::error(e.0))?;
    let stats = stats_of(&run, &solver, plan, &req.seats, chunk.len());
    Ok((chunk, stats))
}

/// MB as the column's REAL (exact below 2^53).
#[allow(clippy::cast_precision_loss)]
fn as_real(n: u64) -> f64 {
    n as f64
}

/// Saves the row as the solve ended and gives the end's event. A row the
/// user deleted while it ran is not brought back.
fn finish<R: Runtime>(
    app: &AppHandle<R>,
    mut row: NodeLockRow,
    outcome: Result<(Vec<u8>, MultiwayStats), Failure>,
) -> DoneEvent {
    let id = row.id.clone();
    let (stats, error) = match outcome {
        Ok((chunk, stats)) => {
            row.status = NodeLockStatus::Solved;
            row.result = Some(chunk);
            (Some(stats), None)
        }
        Err(failure) => {
            row.status = failure.status;
            (failure.stats.map(|stats| *stats), Some(failure.error))
        }
    };
    if let Some(stats) = &stats {
        row.threads = i64::try_from(stats.threads).ok();
        row.iterations = Some(i64::from(stats.iterations));
        row.exploitability_pct = stats.nash_conv_pct;
        row.seconds = Some(stats.seconds);
        row.peak_mb = Some(as_real(stats.peak_mb));
        row.summary_json = serde_json::to_string(stats).ok();
    }
    let state = app.state::<StoreState>();
    let saved = open(&state).and_then(|store| {
        if store
            .reader()
            .node_lock(&id)
            .map_err(|e| e.to_string())?
            .is_none()
        {
            return Err("deleted".to_owned());
        }
        store
            .writer()
            .map_err(|e| e.to_string())?
            .save_node_lock(row, rail_store::time::now_ms())
            .map_err(|e| e.to_string())
    });
    match (saved, error) {
        (Ok(_), None) => DoneEvent {
            id,
            ok: true,
            error: None,
            stats,
        },
        (Ok(_), Some(error)) | (Err(error), None) => DoneEvent {
            id,
            ok: false,
            error: Some(error),
            stats,
        },
        (Err(save), Some(error)) => {
            log::warn!("multiway: could not save the end of {id}: {save}");
            DoneEvent {
                id,
                ok: false,
                error: Some(error),
                stats,
            }
        }
    }
}

/// Asks a running solve to stop; false when there is no such job.
#[tauri::command]
pub fn multiway_solve_cancel(id: String) -> bool {
    jobs()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(&id)
        .is_some_and(|job| {
            job.cancel.store(true, Ordering::Relaxed);
            true
        })
}

/// The running multiway solve: its row id and last progress (null before
/// the first event); null when none runs.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SolveStatus {
    pub id: String,
    pub progress: Option<ProgressEvent>,
}

#[tauri::command]
pub fn multiway_solve_status() -> Option<SolveStatus> {
    jobs()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .iter()
        .next()
        .map(|(id, job)| SolveStatus {
            id: id.clone(),
            progress: job.progress.clone(),
        })
}

/// A solved multiway row and its chunk as one frame (`nodelock_get`'s);
/// no bytes when there is no such row or it is not solved.
#[tauri::command]
pub async fn multiway_solve_result(
    store: State<'_, StoreState>,
    id: String,
) -> Result<Response, String> {
    let row = open(&store)?
        .reader()
        .node_lock(&id)
        .map_err(|e| e.to_string())?;
    let Some(row) = row.filter(|r| {
        r.set_id == MULTIWAY_SET_ID && r.status == NodeLockStatus::Solved && r.result.is_some()
    }) else {
        return Ok(Response::new(Vec::new()));
    };
    let (dto, chunk) = NodeLockDto::from_row(row);
    let json = serde_json::to_vec(&dto).map_err(|e| e.to_string())?;
    Ok(Response::new(frame(&json, chunk.as_deref())?))
}

/// The Multiway tab's rows, newest change first, without the chunks.
#[tauri::command]
pub async fn multiway_list(store: State<'_, StoreState>) -> Result<Vec<NodeLockDto>, String> {
    Ok(open(&store)?
        .reader()
        .multiway_solves()
        .map_err(|e| e.to_string())?
        .into_iter()
        .map(|row| NodeLockDto::from_row(row).0)
        .collect())
}

/// A test's tiny three-way spot: a river, eight hands a seat.
#[cfg(test)]
pub(crate) fn tiny_spot_json(street_cards: &str) -> Value {
    let hands: [&[&str]; 3] = [
        &[
            "QhJh", "7c7d", "AhKh", "6h5h", "9h8h", "Ac3c", "JdTd", "4c4d",
        ],
        &[
            "AdQd", "KcKd", "JcTc", "AcKs", "8d8c", "5c5d", "Th9h", "QcTc",
        ],
        &[
            "QcJc", "TdTh", "AsJs", "9d9h", "KsQh", "6c6d", "8s8h", "Kh9s",
        ],
    ];
    let ranges: Vec<Vec<f64>> = hands
        .iter()
        .map(|codes| {
            let mut r = vec![0.0; rail_solver::cards::NUM_COMBOS];
            for code in *codes {
                let a = rail_solver::cards::card_index(&code[0..2]).unwrap_or(0);
                let b = rail_solver::cards::card_index(&code[2..4]).unwrap_or(1);
                r[rail_solver::cards::combo_index(a, b)] = 1.0;
            }
            r
        })
        .collect();
    let streets = 6 - street_cards.len() / 2;
    let menu = serde_json::json!({"bet": [0.5], "raise": [1.0], "allIn": true});
    serde_json::json!({
        "board": rail_solver::cards::split_cards(street_cards),
        "ranges": ranges,
        "pot": 12, "stack": 40,
        "menus": vec![vec![menu; 3]; streets],
        "raiseCaps": vec![1; streets],
        "rake": {"percent": 0.05, "cap": 3}
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn spot(board: &str) -> MultiSpotInput {
        serde_json::from_value(tiny_spot_json(board)).expect("a spot")
    }

    /// float32 when it fits two fifths of the memory, else 16-bit; refused
    /// when the storage's estimate does not fit; a forced storage is kept
    /// and refused by the same rule; nothing refused without a memory.
    #[test]
    fn storage_and_refusal() {
        let s = spot("Qs7h2d9c");
        let free = plan(&s, StorageChoice::Auto, Some(2), Some(64_000_000_000)).expect("plan");
        assert_eq!(free.storage, Storage::F32);
        assert!(free.i16_bytes < free.f32_bytes);
        assert_eq!(free.refusal(), None);

        // Two fifths between the two estimates: 16-bit.
        let between = (free.f32_bytes + free.i16_bytes) / 2;
        let total = between / 2 * 5;
        let tight = plan(&s, StorageChoice::Auto, Some(2), Some(total)).expect("plan");
        assert_eq!(tight.storage, Storage::I16);
        assert_eq!(tight.refusal(), None);
        let forced = plan(&s, StorageChoice::F32, Some(2), Some(total)).expect("plan");
        let refusal = forced.refusal().expect("refused");
        assert!(
            refusal.contains("float32") && refusal.contains("16-bit storage"),
            "{refusal}"
        );

        // Under the 16-bit estimate: refused.
        let small = plan(&s, StorageChoice::Auto, Some(2), Some(free.i16_bytes)).expect("plan");
        let refusal = small.refusal().expect("refused");
        assert!(
            refusal.contains("16-bit") && refusal.contains("GB"),
            "{refusal}"
        );
        let estimate = MemoryEstimate::of(&small);
        assert!(!estimate.fits);
        assert_eq!(estimate.refusal, Some(refusal));
        assert_eq!(estimate.hands.len(), 3);

        // No memory known: 16-bit, nothing refused.
        let unknown = plan(&s, StorageChoice::Auto, Some(2), None).expect("plan");
        assert_eq!(unknown.storage, Storage::I16);
        assert_eq!(unknown.refusal(), None);
        assert!(MemoryEstimate::of(&unknown).fits);

        assert!(plan(&spot("Qs7h"), StorageChoice::Auto, None, None).is_err());
        assert_eq!(gb(7_800_000_000), "7.8 GB");
        assert_eq!(gb(7_800_000_001), "7.9 GB");
        assert_eq!(mb(1), 1);
    }

    /// The row a start saves: the board split into flop, turn and river,
    /// `m-` and the spot's hash, `lock_json` what was solved.
    #[test]
    fn the_rows_shape() {
        let req: MultiwayRequest = serde_json::from_value(json!({
            "spot": tiny_spot_json("Qs7h2d9c"),
            "seats": ["BB", "UTG", "BTN"],
            "name": "BB vs UTG vs BTN",
            "preset": "fast",
            "storage": "i16",
            "source": {"set": "nlhe-cash-6max-100bb"}
        }))
        .expect("a request");
        let options = run_options(&req);
        assert_eq!((options.target_percent, options.check_every), (2.5, 20));
        let row = new_row("id-1".to_owned(), &req, &options).expect("row");
        assert_eq!(row.set_id, "multiway");
        assert_eq!(
            (row.flop.as_str(), row.turn.as_deref(), row.street),
            ("Qs7h2d", Some("9c"), NodeLockStreet::Turn)
        );
        assert_eq!(row.lock_hash.len(), 64);
        assert_eq!(row.line, format!("m-{}", &row.lock_hash[..12]));
        assert_eq!(row.status, NodeLockStatus::Solving);
        let lock: Value = serde_json::from_str(&row.lock_json).expect("lock");
        assert_eq!(lock["kind"], "multiway");
        assert_eq!(lock["seats"], json!(["BB", "UTG", "BTN"]));
        assert_eq!(lock["storage"], "i16");
        assert_eq!(lock["source"]["set"], "nlhe-cash-6max-100bb");
        let back: LockJson = serde_json::from_value(lock).expect("reads back");
        assert_eq!(
            spot_hash(&back.spot, &back.seats).expect("hash"),
            row.lock_hash,
            "the stored spot hashes the same"
        );
    }

    /// The command path end to end through Tauri's IPC on the mock runtime,
    /// with a store: the memory estimate, a solve's progress and end, the
    /// saved row and chunk, the lists, a second start refused while one
    /// runs (a nodelock's too), a cancel, `.railsolve` export and import.
    mod commands {
        use std::sync::mpsc::{Receiver, channel};
        use std::time::Duration;

        use serde_json::{Value, json};
        use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
        use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response};
        use tauri::webview::InvokeRequest;
        use tauri::{Listener, WebviewWindow, WebviewWindowBuilder};

        use super::super::{DONE_EVENT, PROGRESS_EVENT, tiny_spot_json};
        use crate::commands::StoreState;
        use crate::nodelock_store::unframe;

        const WAIT: Duration = Duration::from_secs(120);

        fn invoke(
            webview: &WebviewWindow<MockRuntime>,
            cmd: &str,
            args: Value,
        ) -> Result<InvokeResponseBody, Value> {
            let url = if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            };
            get_ipc_response(
                webview,
                InvokeRequest {
                    cmd: cmd.into(),
                    callback: CallbackFn(0),
                    error: CallbackFn(1),
                    url: url.parse().expect("a url"),
                    body: InvokeBody::Json(args),
                    headers: tauri::http::HeaderMap::default(),
                    invoke_key: INVOKE_KEY.into(),
                },
            )
        }

        fn json_of(body: InvokeResponseBody) -> Value {
            body.deserialize::<Value>().expect("a JSON answer")
        }

        fn raw(body: InvokeResponseBody) -> Vec<u8> {
            match body {
                InvokeResponseBody::Raw(bytes) => bytes,
                other => panic!("raw bytes: {other:?}"),
            }
        }

        /// The job's events up to and including its end: (progress, done).
        fn events_of(events: &Receiver<(bool, Value)>, id: &str) -> (Vec<Value>, Value) {
            let mut progress = Vec::new();
            loop {
                let (done, event) = events.recv_timeout(WAIT).expect("an event");
                if event["id"] != id {
                    continue;
                }
                if done {
                    return (progress, event);
                }
                progress.push(event);
            }
        }

        fn request(board: &str, max_iterations: u32, target: f64) -> Value {
            json!({
                "spot": tiny_spot_json(board),
                "seats": ["BB", "UTG", "BTN"],
                "name": "BB vs UTG vs BTN · Q♠7♥2♦",
                "preset": "fast",
                "targetPct": target,
                "maxIterations": max_iterations,
                "checkEvery": 10,
                "threads": 2,
                "source": {"set": "test"}
            })
        }

        #[test]
        fn a_solve_through_the_commands() {
            let _serial = crate::nodelock_solve::SOLVE_TESTS
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let dir = std::env::temp_dir()
                .join(format!("rail-app-multiway-commands-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).expect("scratch");
            let app = tauri::test::mock_builder()
                .manage(StoreState::open(dir.join(rail_store::FILE_NAME)))
                .invoke_handler(tauri::generate_handler![
                    super::super::multiway_memory_estimate,
                    super::super::multiway_solve_start,
                    super::super::multiway_solve_cancel,
                    super::super::multiway_solve_status,
                    super::super::multiway_solve_result,
                    super::super::multiway_list,
                    crate::nodelock_store::nodelock_list,
                    crate::nodelock_store::nodelock_get,
                    crate::nodelock_store::nodelock_folder_save,
                    crate::nodelock_store::nodelock_folders,
                    crate::nodelock_solve::nodelock_solve_start,
                ])
                .build(tauri::test::mock_context(tauri::test::noop_assets()))
                .expect("a mock app");
            let webview = WebviewWindowBuilder::new(&app, "main", tauri::WebviewUrl::default())
                .build()
                .expect("a window");
            let (tx, events) = channel::<(bool, Value)>();
            for (name, done) in [(PROGRESS_EVENT, false), (DONE_EVENT, true)] {
                let tx = tx.clone();
                app.listen_any(name, move |event| {
                    let payload = serde_json::from_str(event.payload()).expect("an event's JSON");
                    let _ = tx.send((done, payload));
                });
            }

            // The setup's memory line.
            let estimate = json_of(
                invoke(
                    &webview,
                    "multiway_memory_estimate",
                    json!({"spot": tiny_spot_json("Qs7h2d9c"), "storage": "auto", "threads": 2}),
                )
                .expect("estimate"),
            );
            assert!(
                estimate["memoryMb"].as_u64().is_some_and(|n| n >= 1),
                "{estimate}"
            );
            assert_eq!(estimate["hands"].as_array().map(Vec::len), Some(3));
            assert_eq!(estimate["threads"], 2);
            assert!(estimate["storage"] == "f32" || estimate["storage"] == "i16");
            assert!(
                invoke(
                    &webview,
                    "multiway_memory_estimate",
                    json!({"spot": {"board": ["Qs"], "ranges": [], "pot": 1, "stack": 1, "menus": []}})
                )
                .is_err()
            );

            // A folder of the Multiway tab, and a solve into it.
            let folder = json_of(
                invoke(
                    &webview,
                    "nodelock_folder_save",
                    json!({"folder": {"name": "3-way", "parent_id": null, "scope": "multiway"}}),
                )
                .expect("folder"),
            );
            assert_eq!(folder["scope"], "multiway");
            let mut req = request("Qs7h2d9c", 30, 0.0);
            req["folderId"] = folder["id"].clone();
            let id = json_of(
                invoke(&webview, "multiway_solve_start", json!({ "req": req })).expect("started"),
            );
            let id = id.as_str().expect("an id").to_owned();
            let (progress, done) = events_of(&events, &id);
            assert_eq!(done["ok"], true, "{done}");
            let stats = &done["stats"];
            assert_eq!(stats["iterations"], 30);
            assert_eq!(stats["stoppedBy"], "maxIterations");
            assert_eq!(stats["seats"], json!(["BB", "UTG", "BTN"]));
            assert!(
                stats["nashConvPct"].as_f64().is_some_and(|x| x >= 0.0),
                "{stats}"
            );
            assert!(stats["chunkBytes"].as_u64().is_some_and(|n| n > 0));
            assert!(!progress.is_empty());
            assert!(progress.iter().all(|p| p["iteration"].as_u64().is_some()
                && p["elapsedMs"].is_number()
                && p["memoryMb"].is_number()));
            assert!(progress.iter().any(|p| p["percentPot"].is_number()));
            assert_eq!(
                progress.last().map(|p| p["phase"].clone()),
                Some(json!("saving"))
            );
            assert!(
                json_of(invoke(&webview, "multiway_solve_status", json!({})).expect("status"))
                    .is_null(),
                "nothing runs after the end"
            );

            // The saved row and its chunk.
            let framed = raw(
                invoke(&webview, "multiway_solve_result", json!({ "id": id })).expect("result"),
            );
            let (json, chunk) = unframe(&framed).expect("a frame");
            let row: Value = serde_json::from_slice(json).expect("row");
            assert_eq!(row["set_id"], "multiway");
            assert_eq!(row["status"], "solved");
            assert_eq!(row["folder_id"], folder["id"]);
            assert_eq!(row["iterations"], 30);
            assert_eq!(row["summary_json"]["stoppedBy"], "maxIterations");
            assert_eq!(row["result_size"], json!(chunk.len()));
            assert_eq!(stats["chunkBytes"], json!(chunk.len()));
            let decoded = rail_solver::multi::decode_multi_chunk(chunk).expect("decodes");
            assert_eq!(decoded.header.players, 3);
            assert_eq!(decoded.header.seats, ["BB", "UTG", "BTN"]);
            assert_eq!(decoded.header.streets, ["turn", "river"]);
            assert_eq!(decoded.header.iterations, 30);
            assert_eq!(decoded.header.source, Some(json!({"set": "test"})));
            assert!(
                raw(
                    invoke(&webview, "multiway_solve_result", json!({"id": "nope"})).expect("none")
                )
                .is_empty()
            );

            // The lists: the Multiway tab's only.
            let listed = json_of(invoke(&webview, "multiway_list", json!({})).expect("list"));
            assert_eq!(listed.as_array().map(Vec::len), Some(1));
            assert_eq!(listed[0]["id"], json!(id));
            let history =
                json_of(invoke(&webview, "nodelock_list", json!({"spot": null})).expect("history"));
            assert_eq!(history, json!([]), "the nodelock history leaves it out");

            // A long solve: a second start is refused while it runs, and a
            // nodelock's too; a cancel ends it, its row kept as cancelled.
            let long = request("Qs7h2d9c", 1_000_000, 0.0);
            let id = json_of(
                invoke(&webview, "multiway_solve_start", json!({ "req": long })).expect("started"),
            );
            let id = id.as_str().expect("an id").to_owned();
            let refused = invoke(&webview, "multiway_solve_start", json!({ "req": long }))
                .expect_err("a second solve at once");
            assert!(
                refused.to_string().contains("multiway solve is running"),
                "{refused}"
            );
            let fixture: Value =
                serde_json::from_str(include_str!("../tests/fixtures/nodelock-request.json"))
                    .expect("the request fixture");
            let nodelock = invoke(
                &webview,
                "nodelock_solve_start",
                json!({ "req": fixture["request"] }),
            )
            .expect_err("no nodelock while a multiway solve runs");
            assert!(
                nodelock.to_string().contains("multiway solve is running"),
                "{nodelock}"
            );
            loop {
                let (done, event) = events.recv_timeout(WAIT).expect("an event");
                assert!(
                    !done || event["id"] != id,
                    "ended before the cancel: {event}"
                );
                if event["id"] == id {
                    break;
                }
            }
            let status =
                json_of(invoke(&webview, "multiway_solve_status", json!({})).expect("status"));
            assert_eq!(status["id"], json!(id));
            assert!(
                status["progress"]["iteration"].as_u64().is_some(),
                "{status}"
            );
            assert_eq!(
                json_of(
                    invoke(&webview, "multiway_solve_cancel", json!({ "id": id })).expect("cancel")
                ),
                true
            );
            let (_, done) = events_of(&events, &id);
            assert_eq!(
                (&done["ok"], &done["error"]),
                (&json!(false), &json!("cancelled"))
            );
            assert!(done["stats"]["iterations"].as_u64().is_some());
            let row = raw(invoke(&webview, "nodelock_get", json!({ "id": id })).expect("get"));
            let (json, chunk) = unframe(&row).expect("a frame");
            let row: Value = serde_json::from_slice(json).expect("row");
            assert_eq!(row["status"], "cancelled");
            assert!(chunk.is_empty() && row["result_size"].is_null());
            assert!(
                raw(invoke(&webview, "multiway_solve_result", json!({ "id": id })).expect("none"))
                    .is_empty(),
                "a cancelled solve has no result"
            );
            assert!(!super::super::multiway_solve_cancel(id));

            drop(webview);
            drop(app);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}
