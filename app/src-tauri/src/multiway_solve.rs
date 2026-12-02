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
//! - `multiway_river_solve(req)`: one river below a stored turn, re-solved
//!   when the result view opens it (§5 M6): its own small chunk.
//! - `multiway_turn_solve(req)` / `multiway_turn_cancel(key)`: one turn
//!   re-solved live with the user's finer turn and river sizes (§5 M7), on
//!   the solve slot; progress as `multiway://turn-progress`.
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
use crate::nodelock_solve::{
    Running, SolveKind, release_warm, running_is, solve_share, total_memory_bytes,
};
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

/* ------------------------------------------------------ river re-solves - */

/// What `multiway_river_solve` takes: one river below a stored turn.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RiverRequest {
    /// The river: five cards, each seat's range where it is dealt (its reach,
    /// 1,326 weights), the pot then (no one's), the chips behind, the chunk's
    /// river menus, caps and rake, and `folded` for a seat already out.
    pub spot: MultiSpotInput,
    /// A name per seat, first to act first (the chunk's).
    pub seats: Vec<String>,
    /// Stop at this NashConv, % of the river's pot (default [`RIVER_TARGET_PCT`]).
    #[serde(default)]
    pub target_pct: Option<f64>,
    /// At most this many iterations (default [`RIVER_MAX_ITERATIONS`]).
    #[serde(default)]
    pub max_iterations: Option<u32>,
}

/// A river's accuracy: 0.3% of its pot (a river solves in well under a second).
pub const RIVER_TARGET_PCT: f64 = 0.3;
pub const RIVER_MAX_ITERATIONS: u32 = 600;
/// The most a river re-solve may take: it runs beside any solve (it does
/// not take the solve slot), so it is kept small.
pub const RIVER_MEMORY_CAP: u64 = 512_000_000;

/// Solves one river on this thread: its chunk (`streets: 1`, the river's
/// own root; EVs net from the river's start) and how the run went.
pub(crate) fn river_solve(req: &RiverRequest) -> Result<(Vec<u8>, MultiRunResult), String> {
    let board = parse_cards(&req.spot.board).map_err(|e| e.0)?;
    if board.len() != 5 {
        return Err("a river re-solve takes five board cards".to_owned());
    }
    if req.seats.len() != req.spot.ranges.len() {
        return Err("a name for every seat, first to act first".to_owned());
    }
    let bytes = req.spot.memory_estimate(Storage::F32, 1).map_err(|e| e.0)?;
    if bytes > RIVER_MEMORY_CAP {
        return Err(format!(
            "this river needs about {} MB; a river re-solve may take {} MB",
            mb(bytes),
            mb(RIVER_MEMORY_CAP)
        ));
    }
    let game = req.spot.build().map_err(|e| e.0)?;
    let mut solver = MultiSolver::new(
        game,
        MULTI_DCFR,
        MultiConfig {
            storage: Storage::F32,
            threads: 1,
            sampling: None,
        },
    );
    let options = MultiRunOptions {
        target_percent: req.target_pct.unwrap_or(RIVER_TARGET_PCT).max(0.0),
        max_iterations: req.max_iterations.unwrap_or(RIVER_MAX_ITERATIONS),
        check_every: 25,
        ..MultiRunOptions::default()
    };
    let run = solver.run(&options, |_| {}, &AtomicBool::new(false));
    let chunk = encode_multi_chunk(
        &mut solver,
        &MultiChunkInput {
            spot: &req.spot,
            seats: &req.seats,
            run: Some(&run),
            streets: 1,
            dcfr: MULTI_DCFR,
            source: None,
        },
    )
    .map_err(|e| e.0)?;
    Ok((chunk, run))
}

/// Re-solves a river below a stored turn (docs/MULTIWAY.md §5 M6): the
/// river's own `RMWY` chunk, which the Multiway view decodes as the stored
/// one. Off the main thread; it does not take the solve slot (a river is
/// small, single-threaded and capped at [`RIVER_MEMORY_CAP`]), so a river
/// opens while another solve runs.
#[tauri::command]
pub async fn multiway_river_solve(req: RiverRequest) -> Result<Response, String> {
    let started = Instant::now();
    let (chunk, run) = tauri::async_runtime::spawn_blocking(move || river_solve(&req))
        .await
        .map_err(|e| e.to_string())??;
    log::info!(
        "multiway river: {} iterations, {:.3}% of the pot, {} KB, {} ms",
        run.iterations,
        run.nash_conv.as_ref().map_or(f64::NAN, |n| n.percent_pot),
        chunk.len() / 1000,
        started.elapsed().as_millis()
    );
    Ok(Response::new(chunk))
}

/* ---------------------------------------------------------- live turns - */

/// Progress of a live turn: [`TurnProgress`].
pub const TURN_PROGRESS_EVENT: &str = "multiway://turn-progress";

/// What `multiway_turn_solve` takes: one turn below the stored flop,
/// re-solved with the user's own (finer) turn and river sizes (§5 M7).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnRequest {
    /// The caller's name for this solve (the solve, the deal, the card, the
    /// sizes): its progress events carry it and `multiway_turn_cancel`
    /// takes it.
    pub key: String,
    /// The turn: four cards, each seat's range where it is dealt (its reach,
    /// 1,326 weights), the pot then (no one's), the chips behind, the turn's
    /// and the river's menus and caps, the chunk's rake, and `folded` for a
    /// seat already out.
    pub spot: MultiSpotInput,
    /// A name per seat, first to act first (the chunk's).
    pub seats: Vec<String>,
    /// Stop at this NashConv, % of the turn's pot (default [`TURN_TARGET_PCT`]).
    #[serde(default)]
    pub target_pct: Option<f64>,
    /// At most this many iterations (default [`TURN_MAX_ITERATIONS`]).
    #[serde(default)]
    pub max_iterations: Option<u32>,
    /// Worker threads (default all cores but one).
    #[serde(default)]
    pub threads: Option<usize>,
}

/// A live turn's accuracy: NashConv 1% of its pot, about a third of a
/// percent a player - the Library's live turns stop at 0.5% (a heads-up
/// exploitability, half a NashConv). Measured (§5 M7 as built): a 3-bet
/// pot's turn in 3 s, a wide single-raised pot's in about 25 s.
pub const TURN_TARGET_PCT: f64 = 1.0;
pub const TURN_MAX_ITERATIONS: u32 = 400;
const TURN_CHECK_EVERY: u32 = 10;
/// The most a live turn may take (and never over two fifths of the memory):
/// the sizes the view offers stay under it by far (0.3 GB for the default
/// on a wide single-raised pot, 0.7 GB with a river raise too).
pub const TURN_MEMORY_CAP: u64 = 2_000_000_000;
/// How long a new live turn waits for the one it replaces to stop.
const TURN_HANDOVER: Duration = Duration::from_secs(10);

/// `multiway://turn-progress`: at most ten a second and at every measurement.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnProgress {
    pub key: String,
    pub iteration: u32,
    /// The last measurement, % of the pot; null before the first.
    pub percent_pot: Option<f64>,
    pub elapsed_ms: f64,
    pub target_pct: f64,
    pub max_iterations: u32,
}

/// A live turn's key and cancel flag.
type TurnJob = Option<(String, Arc<AtomicBool>)>;

/// The live turn running now.
fn turn_job() -> &'static Mutex<TurnJob> {
    static JOB: OnceLock<Mutex<TurnJob>> = OnceLock::new();
    JOB.get_or_init(|| Mutex::new(None))
}

/// The memory a live turn takes and the threads it runs on, or why it is
/// refused: not four cards, seats that do not match, a tree over
/// [`TURN_MEMORY_CAP`] or two fifths of this computer's memory.
pub(crate) fn turn_check(req: &TurnRequest, total: Option<u64>) -> Result<(u64, usize), String> {
    let board = parse_cards(&req.spot.board).map_err(|e| e.0)?;
    if board.len() != 4 {
        return Err("a live turn takes four board cards".to_owned());
    }
    if req.seats.len() != req.spot.ranges.len() {
        return Err("a name for every seat, first to act first".to_owned());
    }
    let threads = req.threads.unwrap_or_else(default_threads).clamp(1, 256);
    let bytes = req
        .spot
        .memory_estimate(Storage::F32, threads)
        .map_err(|e| e.0)?;
    let cap = total.map_or(TURN_MEMORY_CAP, |t| solve_share(t).min(TURN_MEMORY_CAP));
    if bytes > cap {
        return Err(format!(
            "this turn needs about {}; a live turn may take {}. Choose fewer sizes.",
            gb(bytes),
            gb(cap)
        ));
    }
    Ok((bytes, threads))
}

/// Takes the solve slot for a live turn. A live turn already running is
/// asked to stop (the view asks for one turn at a time, the Library's rule)
/// and this one waits for its slot; any other solve refuses it.
fn take_turn_slot(key: &str, cancel: &Arc<AtomicBool>) -> Result<Running, String> {
    let started = Instant::now();
    loop {
        match Running::begin(SolveKind::LiveTurn) {
            Ok(running) => {
                *turn_job().lock().unwrap_or_else(PoisonError::into_inner) =
                    Some((key.to_owned(), Arc::clone(cancel)));
                return Ok(running);
            }
            Err(_) if running_is(SolveKind::LiveTurn) && started.elapsed() < TURN_HANDOVER => {
                if let Some((_, other)) = turn_job()
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .as_ref()
                {
                    other.store(true, Ordering::Relaxed);
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            Err(error) => return Err(error),
        }
    }
}

/// Solves one live turn on `threads` threads: its chunk (`streets: 1`, the
/// turn stored, the river deals cut - a river is re-solved from it as from
/// a stored turn; EVs net from the turn's start) and how the run went.
/// "cancelled" when `cancel` was set.
#[allow(clippy::float_arithmetic)]
pub(crate) fn turn_solve(
    req: &TurnRequest,
    threads: usize,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(TurnProgress),
) -> Result<(Vec<u8>, MultiRunResult), String> {
    let game = req.spot.build().map_err(|e| e.0)?;
    let mut solver = MultiSolver::new(
        game,
        MULTI_DCFR,
        MultiConfig {
            storage: Storage::F32,
            threads,
            sampling: None,
        },
    );
    let target = req.target_pct.unwrap_or(TURN_TARGET_PCT).max(0.0);
    let max_iterations = req.max_iterations.unwrap_or(TURN_MAX_ITERATIONS);
    let options = MultiRunOptions {
        target_percent: target,
        max_iterations,
        check_every: TURN_CHECK_EVERY,
        ..MultiRunOptions::default()
    };
    let mut last = Instant::now()
        .checked_sub(Duration::from_secs(1))
        .unwrap_or_else(Instant::now);
    let mut measured = None;
    let run = solver.run(
        &options,
        |p| {
            let new_figure = p.percent_pot.is_some() && p.percent_pot != measured;
            if new_figure || last.elapsed() >= Duration::from_millis(100) {
                last = Instant::now();
                measured = p.percent_pot;
                on_progress(TurnProgress {
                    key: req.key.clone(),
                    iteration: p.iteration,
                    percent_pot: p.percent_pot,
                    elapsed_ms: p.elapsed_s * 1000.0,
                    target_pct: target,
                    max_iterations,
                });
            }
        },
        cancel,
    );
    if run.stopped_by == MultiStoppedBy::Cancelled {
        return Err("cancelled".to_owned());
    }
    let chunk = encode_multi_chunk(
        &mut solver,
        &MultiChunkInput {
            spot: &req.spot,
            seats: &req.seats,
            run: Some(&run),
            streets: 1,
            dcfr: MULTI_DCFR,
            source: None,
        },
    )
    .map_err(|e| e.0)?;
    Ok((chunk, run))
}

/// Re-solves one turn below a stored flop with the user's own turn and
/// river sizes (docs/MULTIWAY.md §5 M7, the Library's live turns): the
/// turn's own `RMWY` chunk (the turn stored, rivers re-solved from it by
/// `multiway_river_solve`). Takes the solve slot - every core but one for
/// a few seconds (tens on a wide single-raised pot) - so it waits for no
/// other solve: one running refuses it; a live turn running is cancelled
/// for this one. Progress as `multiway://turn-progress`; "cancelled" when
/// `multiway_turn_cancel` (or the next live turn) stopped it.
#[tauri::command]
pub async fn multiway_turn_solve<R: Runtime>(
    app: AppHandle<R>,
    req: TurnRequest,
) -> Result<Response, String> {
    let started = Instant::now();
    let (bytes, threads) = turn_check(&req, total_memory_bytes())?;
    let (chunk, run) = tauri::async_runtime::spawn_blocking(move || {
        let cancel = Arc::new(AtomicBool::new(false));
        let running = take_turn_slot(&req.key, &cancel)?;
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            turn_solve(&req, threads, &cancel, |p| {
                let _ = app.emit(TURN_PROGRESS_EVENT, p);
            })
        }))
        .unwrap_or_else(|_| Err("the live turn stopped unexpectedly".to_owned()));
        {
            let mut job = turn_job().lock().unwrap_or_else(PoisonError::into_inner);
            if job.as_ref().is_some_and(|(_, c)| Arc::ptr_eq(c, &cancel)) {
                *job = None;
            }
        }
        drop(running);
        outcome
    })
    .await
    .map_err(|e| e.to_string())??;
    log::info!(
        "multiway turn: {} iterations, {:.3}% of the pot, {} MB estimated, {threads} threads, {} KB, {} ms",
        run.iterations,
        run.nash_conv.as_ref().map_or(f64::NAN, |n| n.percent_pot),
        mb(bytes),
        chunk.len() / 1000,
        started.elapsed().as_millis()
    );
    Ok(Response::new(chunk))
}

/// Stops the live turn running now (`key`: only if it is that one); false
/// when none runs.
#[tauri::command]
pub fn multiway_turn_cancel(key: Option<String>) -> bool {
    turn_job()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_ref()
        .filter(|(k, _)| key.as_ref().is_none_or(|key| key == k))
        .is_some_and(|(_, cancel)| {
            cancel.store(true, Ordering::Relaxed);
            true
        })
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

    /// The river request the result view builds at a deal below the stored
    /// turn (`app/src/solver/multiway/river.ts`, `riverRequestOf`): the
    /// board and the path's cards and the river card, each seat's reach
    /// there, the pot then, the chips behind of a seat still in, the last
    /// street's menus, caps and rake, the seats already out.
    #[allow(clippy::float_arithmetic)]
    pub(crate) fn river_request_of(
        chunk: &rail_solver::multi::MultiChunk,
        deal: usize,
        card: &str,
    ) -> RiverRequest {
        let h = &chunk.header;
        let node = &h.nodes[deal];
        let mut board: Vec<String> = h.board.clone();
        let path = chunk.path(deal);
        board.extend(
            path.split('|')
                .filter(|s| s.len() == 2 && rail_solver::cards::card_index(s).is_some())
                .map(str::to_owned),
        );
        board.push(card.to_owned());
        let reach = chunk.ranges(deal);
        let ranges = (0..h.players)
            .map(|p| {
                let mut w = vec![0.0; rail_solver::cards::NUM_COMBOS];
                for (i, &combo) in chunk.hands[p].iter().enumerate() {
                    w[usize::from(combo)] = reach[p][i];
                }
                rail_solver::cards::RangeInput::Weights(w)
            })
            .collect();
        let live: Vec<usize> = (0..h.players)
            .filter(|p| node.live & (1 << p) != 0)
            .collect();
        let last = h.tree.menus.len() - 1;
        RiverRequest {
            spot: MultiSpotInput {
                board: board
                    .iter()
                    .map(|c| rail_solver::cards::CardInput::Code(c.clone()))
                    .collect(),
                ranges,
                pot: h.pot + node.contrib.iter().sum::<f64>(),
                stack: h.stack - node.contrib[live[0]],
                menus: vec![h.tree.menus[last].clone()],
                raise_caps: Some(vec![h.tree.raise_caps[last]]),
                all_in_threshold: Some(h.tree.all_in_threshold),
                min_bet: Some(h.tree.min_bet),
                rake: h.rake,
                folded: (0..h.players)
                    .filter(|p| node.live & (1 << p) == 0)
                    .collect(),
            },
            seats: h.seats.clone(),
            target_pct: None,
            max_iterations: None,
        }
    }

    /// A seat's EV over its own reach at a decision (net from the chunk's root, plus `offset`).
    #[allow(clippy::float_arithmetic)]
    fn mean_ev(
        chunk: &rail_solver::multi::MultiChunk,
        node: usize,
        seat: usize,
        offset: f64,
        skip: u8,
    ) -> f64 {
        let reach = chunk.ranges(node);
        let ev = chunk.data[node]
            .as_ref()
            .and_then(|d| d.ev[seat].clone())
            .expect("an EV");
        let (mut sum, mut weight) = (0.0, 0.0);
        for (i, &combo) in chunk.hands[seat].iter().enumerate() {
            let (x, y) = rail_solver::cards::combo_cards(usize::from(combo));
            if x == skip || y == skip {
                continue;
            }
            sum += reach[seat][i] * (f64::from(ev[i]) + offset);
            weight += reach[seat][i];
        }
        sum / weight
    }

    /// Rivers re-solved from a turn solve whose rivers are stored: below a
    /// fold the two seats left get the stored river's values (a two-seat
    /// river: one equilibrium value), the folder out at the root and only
    /// blocking; a three-way river solves to its target and keeps the pot.
    #[test]
    #[allow(clippy::float_arithmetic)]
    fn a_river_resolved_below_the_stored_turn() {
        let input = spot("Qs7h2d9c");
        let mut solver = MultiSolver::new(
            input.build().expect("a game"),
            MULTI_DCFR,
            MultiConfig {
                storage: Storage::F64,
                threads: 1,
                sampling: None,
            },
        );
        solver.iterate(1500);
        let seats = vec!["BB".to_owned(), "UTG".to_owned(), "BTN".to_owned()];
        let bytes = encode_multi_chunk(
            &mut solver,
            &MultiChunkInput {
                spot: &input,
                seats: &seats,
                run: None,
                streets: 2,
                dcfr: MULTI_DCFR,
                source: None,
            },
        )
        .expect("encoded");
        let chunk = rail_solver::multi::decode_multi_chunk(&bytes).expect("decoded");
        let deals: Vec<usize> = (0..chunk.header.nodes.len())
            .filter(|&k| chunk.header.nodes[k].kind == "chance")
            .collect();
        let below_fold = deals
            .iter()
            .copied()
            .find(|&k| chunk.header.nodes[k].live.count_ones() == 2)
            .expect("a river below a fold");
        let three_way = deals
            .iter()
            .copied()
            .find(|&k| chunk.header.nodes[k].live.count_ones() == 3)
            .expect("a three-way river");

        let mut checked = 0;
        for deal in [below_fold, three_way] {
            let node = chunk.header.nodes[deal].clone();
            // A river card that leads to a decision.
            let (edge, &child) = node
                .children
                .iter()
                .enumerate()
                .find(|&(_, &c)| {
                    usize::try_from(c).is_ok_and(|c| chunk.header.nodes[c].kind == "action")
                })
                .expect("a decision below");
            let card = &node.cards[2 * edge..2 * edge + 2];
            let req = river_request_of(&chunk, deal, card);
            assert_eq!(req.spot.board.len(), 5);
            let started = Instant::now();
            let (river_bytes, run) = river_solve(&req).expect("solved");
            let ms = started.elapsed().as_millis();
            assert!(ms < 5_000, "{ms} ms");
            let nash = run.nash_conv.as_ref().expect("measured");
            assert!(nash.percent_pot <= RIVER_TARGET_PCT, "{nash:?}");
            let river = rail_solver::multi::decode_multi_chunk(&river_bytes).expect("decodes");
            assert_eq!(river.header.streets, ["river"]);
            assert_eq!(river.header.nodes[0].live, node.live, "who is in");
            assert_eq!(river.header.nodes[0].contrib, vec![0.0; 3]);
            assert!((river.header.pot - req.spot.pot).abs() < 1e-9);
            let skip = rail_solver::cards::card_index(card).expect("a card");
            let live: Vec<usize> = (0..3).filter(|p| node.live & (1 << p) != 0).collect();
            for p in 0..3 {
                let has = river.data[0].as_ref().expect("a decision").ev[p].is_some();
                assert_eq!(has, live.contains(&p), "seat {p}: an EV only while in");
            }
            if live.len() == 2 {
                for &p in &live {
                    let stored = mean_ev(
                        &chunk,
                        usize::try_from(child).expect("a node"),
                        p,
                        0.0,
                        skip,
                    );
                    let resolved = mean_ev(&river, 0, p, -node.contrib[p], skip);
                    assert!(
                        (stored - resolved).abs() < 0.02 * req.spot.pot,
                        "seat {p}: stored {stored:.3} vs re-solved {resolved:.3}, pot {}",
                        req.spot.pot
                    );
                }
            }
            // What the seats in get is the pot less rake: at least the rake
            // of the pot checked down, at most the cap.
            let rake = req.spot.rake.expect("rake");
            let least = rail_solver::tree::rake_of(req.spot.pot, Some(&rake));
            let total: f64 = live.iter().map(|&p| river.header.values[p]).sum();
            assert!(
                total <= req.spot.pot - least + 1e-3 && total >= req.spot.pot - rake.cap - 1e-3,
                "{total} of {}",
                req.spot.pot
            );
            checked += 1;
        }
        assert_eq!(checked, 2);

        // Refused: not a river, seats that do not match, a tree past the cap.
        let mut bad = river_request_of(&chunk, below_fold, "2c");
        bad.spot.board.pop();
        assert!(river_solve(&bad).is_err());
        let mut bad = river_request_of(&chunk, below_fold, "2c");
        bad.seats.pop();
        assert!(river_solve(&bad).is_err());
    }

    /// The live turn request the result view builds at a stored turn deal
    /// (`app/src/solver/multiway/turn.ts`, `turnRequestOf`): the flop and
    /// the turn card, each seat's reach at the deal, the pot then, the chips
    /// behind of a seat still in, the user's turn and river menus and caps,
    /// the chunk's threshold, minimum bet and rake, the seats already out.
    #[allow(clippy::float_arithmetic)]
    pub(crate) fn turn_request_of(
        chunk: &rail_solver::multi::MultiChunk,
        deal: usize,
        card: &str,
        menus: Vec<Vec<rail_solver::betting::BetMenu>>,
        raise_caps: Vec<u32>,
    ) -> TurnRequest {
        let river = river_request_of(chunk, deal, card);
        TurnRequest {
            key: format!("test|{deal}|{card}"),
            spot: MultiSpotInput {
                menus,
                raise_caps: Some(raise_caps),
                ..river.spot
            },
            seats: river.seats,
            target_pct: None,
            max_iterations: None,
            threads: Some(2),
        }
    }

    /// A flop solve with every street stored, solved far: the turns to
    /// re-solve and the values to meet.
    fn stored_flop() -> rail_solver::multi::MultiChunk {
        // The tiny spot's flop kept small: no raises, one bet on the flop
        // (a seat can fold there) and the turn, no all-in after the flop,
        // the river checked down.
        let mut input = spot("Qs7h2d");
        input.raise_caps = Some(vec![0, 0, 0]);
        for (street, menus) in input.menus.iter_mut().enumerate().skip(1) {
            for menu in menus {
                menu.all_in = false;
                if street == 2 {
                    menu.bet.clear();
                }
            }
        }
        let started = Instant::now();
        let (counts, _) = input.counts().expect("counted");
        let mut solver = MultiSolver::new(
            input.build().expect("a game"),
            MULTI_DCFR,
            MultiConfig {
                storage: Storage::F64,
                threads: 4,
                sampling: None,
            },
        );
        solver.iterate(400);
        eprintln!(
            "stored flop: {} nodes, {} entries, {:.1} s",
            counts.nodes,
            counts.entries,
            started.elapsed().as_secs_f64()
        );
        let seats = vec!["BB".to_owned(), "UTG".to_owned(), "BTN".to_owned()];
        let bytes = encode_multi_chunk(
            &mut solver,
            &MultiChunkInput {
                spot: &input,
                seats: &seats,
                run: None,
                streets: 2,
                dcfr: MULTI_DCFR,
                source: None,
            },
        )
        .expect("encoded");
        rail_solver::multi::decode_multi_chunk(&bytes).expect("decoded")
    }

    /// A turn deal of the stored chunk with `live` seats in and chips behind,
    /// and a card that leads to a decision there.
    fn turn_deal(chunk: &rail_solver::multi::MultiChunk, live: u32) -> (usize, String, usize) {
        let nodes = &chunk.header.nodes;
        let reach = |k: usize| -> f64 { chunk.ranges(k).iter().flatten().sum() };
        let mut deals: Vec<usize> = (0..nodes.len())
            .filter(|&k| {
                nodes[k].kind == "chance"
                    && nodes[k].street == "turn"
                    && nodes[k].live.count_ones() == live
            })
            .collect();
        // The most reached first: a line the flop's solve plays often is solved as far.
        deals.sort_by(|&a, &b| reach(b).total_cmp(&reach(a)));
        deals
            .into_iter()
            .find_map(|deal| {
                let node = &nodes[deal];
                node.children.iter().enumerate().find_map(|(edge, &c)| {
                    let c = usize::try_from(c).ok()?;
                    (nodes[c].kind == "action")
                        .then(|| (deal, node.cards[2 * edge..2 * edge + 2].to_owned(), c))
                })
            })
            .expect("a turn deal")
    }

    /// A turn re-solved live from the stored flop with the stored turn's own
    /// menus meets the stored turn: each seat's value where the turn starts
    /// within 1% of the pot heads-up below a flop fold, 1.5% three-way (an
    /// equilibrium of the subgame, not necessarily the one the flop played
    /// into; measured 0.04% and 0.5%), the chunk the turn only
    /// (its river deals cut), EVs net from the turn, the folded seat out at
    /// the root and without an EV, and the rivers below it re-solve as a
    /// stored turn's do.
    #[test]
    #[allow(clippy::float_arithmetic)]
    fn a_live_turn_meets_the_stored_turn() {
        let chunk = stored_flop();
        let h = &chunk.header;
        for (live, tolerance) in [(2_u32, 0.01), (3, 0.015)] {
            let (deal, card, child) = turn_deal(&chunk, live);
            let node = h.nodes[deal].clone();
            let req = turn_request_of(
                &chunk,
                deal,
                &card,
                h.tree.menus[1..].to_vec(),
                h.tree.raise_caps[1..].to_vec(),
            );
            assert_eq!(req.spot.board.len(), 4);
            turn_check(&req, Some(64_000_000_000)).expect("fits");
            let mut events = 0;
            let (bytes, run) = turn_solve(
                &TurnRequest {
                    target_pct: Some(0.2),
                    max_iterations: Some(1500),
                    ..req.clone()
                },
                2,
                &AtomicBool::new(false),
                |p| {
                    assert_eq!(p.key, req.key);
                    events += 1;
                },
            )
            .expect("solved");
            assert!(events > 0);
            assert!(run.nash_conv.as_ref().expect("measured").percent_pot <= 0.2);
            let turn = rail_solver::multi::decode_multi_chunk(&bytes).expect("decodes");
            assert_eq!(turn.header.streets, ["turn"], "the turn only");
            assert_eq!(turn.header.board.len(), 4);
            assert_eq!(turn.header.nodes[0].live, node.live, "who is in");
            assert_eq!(turn.header.nodes[0].contrib, vec![0.0; 3]);
            assert!((turn.header.pot - req.spot.pot).abs() < 1e-9);
            assert!(
                turn.header
                    .nodes
                    .iter()
                    .filter(|n| n.kind == "chance")
                    .all(|n| n.street == "river" && n.children.is_empty()),
                "river deals cut"
            );
            let skip = rail_solver::cards::card_index(&card).expect("a card");
            for p in 0..3 {
                let has = turn.data[0].as_ref().expect("a decision").ev[p].is_some();
                assert_eq!(
                    has,
                    node.live & (1 << p) != 0,
                    "seat {p}: an EV only while in"
                );
                if !has {
                    continue;
                }
                let stored = mean_ev(&chunk, child, p, 0.0, skip);
                let live_ev = mean_ev(&turn, 0, p, -node.contrib[p], skip);
                eprintln!(
                    "{live}-way turn {card}, seat {p}: stored {stored:.3}, live {live_ev:.3}, pot {}",
                    req.spot.pot
                );
                assert!(
                    (stored - live_ev).abs() < tolerance * req.spot.pot,
                    "{live}-way, seat {p}: stored {stored:.3} vs live {live_ev:.3}, pot {}",
                    req.spot.pot
                );
            }
            // A river below the live turn: re-solved from it as from a stored turn.
            let river_deal = (0..turn.header.nodes.len())
                .find(|&k| turn.header.nodes[k].kind == "chance")
                .expect("a river deal");
            let river_card = turn.header.nodes[river_deal].cards[0..2].to_owned();
            let river = river_request_of(&turn, river_deal, &river_card);
            assert_eq!(river.spot.board.len(), 5);
            assert_eq!(
                river.spot.folded,
                (0..3)
                    .filter(|p| node.live & (1 << p) == 0)
                    .collect::<Vec<_>>()
            );
            river_solve(&river).expect("a river below the live turn");
        }
    }

    /// Refused: not four cards, seats that do not match, a tree over the
    /// memory; a live turn waits for no other solve, replaces a live turn
    /// running, and stops when cancelled.
    #[test]
    fn live_turn_refusals_and_the_slot() {
        let _turns = crate::nodelock_solve::SOLVE_TESTS
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let input = spot("Qs7h2d9c");
        let req = TurnRequest {
            key: "a".to_owned(),
            spot: input.clone(),
            seats: vec!["BB".to_owned(), "UTG".to_owned(), "BTN".to_owned()],
            target_pct: None,
            max_iterations: None,
            threads: Some(1),
        };
        let (bytes, _) = turn_check(&req, Some(64_000_000_000)).expect("fits");
        assert!(bytes > 0);
        let mut five = req.clone();
        five.spot = spot("Qs7h2d9c3c");
        assert!(
            turn_check(&five, None)
                .expect_err("five cards")
                .contains("four")
        );
        let mut seats = req.clone();
        seats.seats.pop();
        assert!(turn_check(&seats, None).is_err());
        // Two fifths of a memory a little over the estimate's: refused, by name.
        let refusal = turn_check(&req, Some(bytes * 2)).expect_err("over the memory");
        assert!(refusal.contains("Choose fewer sizes"), "{refusal}");

        // Another kind of solve running: refused at once.
        let other = Running::begin(SolveKind::Multiway).expect("the slot");
        let cancel = Arc::new(AtomicBool::new(false));
        let refusal = take_turn_slot("a", &cancel).expect_err("another solve runs");
        assert!(refusal.contains("multiway solve is running"), "{refusal}");
        drop(other);

        // A live turn running: the next one stops it and takes its place.
        let first = take_turn_slot("a", &cancel).expect("the slot");
        assert!(
            Running::begin(SolveKind::Nodelock)
                .expect_err("a live turn runs")
                .contains("turn is being re-solved")
        );
        assert!(!multiway_turn_cancel(Some("b".to_owned())), "not that one");
        let next = std::thread::spawn(|| {
            let cancel = Arc::new(AtomicBool::new(false));
            take_turn_slot("b", &cancel).map(|running| (running, cancel))
        });
        let started = Instant::now();
        while !cancel.load(Ordering::Relaxed) {
            assert!(started.elapsed() < Duration::from_secs(5), "asked to stop");
            std::thread::sleep(Duration::from_millis(5));
        }
        drop(first);
        let (second, second_cancel) = next.join().expect("joined").expect("the slot");
        assert!(multiway_turn_cancel(Some("b".to_owned())));
        assert!(second_cancel.load(Ordering::Relaxed));
        // A cancelled run answers "cancelled", no chunk.
        let stopped = turn_solve(&req, 1, &AtomicBool::new(true), |_| {});
        assert_eq!(stopped.expect_err("cancelled"), "cancelled");
        *turn_job().lock().unwrap_or_else(PoisonError::into_inner) = None;
        drop(second);
        assert!(!multiway_turn_cancel(None));
    }

    /// The M3 fixture chunk (`core/rail-solver/tests/fixtures/multiway-chunk.bin`,
    /// a three-way flop stored as the app stores it) and the river the view
    /// asks for below its first turn fold: the request (`river_request_of`,
    /// which `river.ts` builds the same way - `appMultiwayResult.test.ts`
    /// checks it against this file) and the river's chunk.
    fn river_fixture() -> (Value, Vec<u8>) {
        let bytes = include_bytes!("../../../core/rail-solver/tests/fixtures/multiway-chunk.bin");
        let chunk = rail_solver::multi::decode_multi_chunk(bytes).expect("the fixture decodes");
        let deal = (0..chunk.header.nodes.len())
            .find(|&k| {
                let n = &chunk.header.nodes[k];
                n.kind == "chance" && n.street == "river" && n.live.count_ones() == 2
            })
            .expect("a river below a fold");
        let node = &chunk.header.nodes[deal];
        let card = node.cards[node.cards.len() - 2..].to_owned();
        let req = river_request_of(&chunk, deal, &card);
        let (river, _) = river_solve(&req).expect("solved");
        (
            json!({"deal": deal, "card": card, "path": chunk.path(deal), "request": req}),
            river,
        )
    }

    /// The river fixture is what this build asks and answers (rewrite it with
    /// `RAIL_MULTIWAY_FIXTURE=1 cargo test -p rail-app --lib river_fixture`).
    #[test]
    fn the_river_fixture_is_current() {
        let (json, river) = river_fixture();
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../core/rail-solver/tests/fixtures");
        if std::env::var("RAIL_MULTIWAY_FIXTURE").is_ok() {
            std::fs::write(
                dir.join("multiway-river.json"),
                serde_json::to_string(&json).expect("json") + "\n",
            )
            .expect("written");
            std::fs::write(dir.join("multiway-river.bin"), &river).expect("written");
        }
        let stored: Value = serde_json::from_slice(
            &std::fs::read(dir.join("multiway-river.json")).expect("the fixture"),
        )
        .expect("json");
        assert_eq!(stored["deal"], json["deal"]);
        assert_eq!(stored["card"], json["card"]);
        assert_eq!(
            stored["request"]["spot"]["board"],
            json["request"]["spot"]["board"]
        );
        assert_eq!(
            stored["request"]["spot"]["folded"],
            json["request"]["spot"]["folded"]
        );
        let decoded = rail_solver::multi::decode_multi_chunk(
            &std::fs::read(dir.join("multiway-river.bin")).expect("the fixture"),
        )
        .expect("decodes");
        assert_eq!(decoded.header.streets, ["river"]);
        assert_eq!(
            rail_solver::multi::decode_multi_chunk(&river)
                .expect("decodes")
                .header
                .n,
            decoded.header.n
        );
    }

    /// The view's default finer sizes (`LIVE_TURN_SIZES` in `turn.ts`) as
    /// menus for every seat of `chunk`: turn 33/75/125% and a 75% raise,
    /// river 33/75/125%, all-in on both up to the stored turn menu's limit
    /// (3 pots when it has none); caps 1 and 0.
    pub(crate) fn live_sizes(
        chunk: &rail_solver::multi::MultiChunk,
    ) -> (Vec<Vec<rail_solver::betting::BetMenu>>, Vec<u32>) {
        let h = &chunk.header;
        let turn_at = h.streets.iter().position(|s| s == "turn");
        let max_pot = turn_at
            .and_then(|k| h.tree.menus.get(k))
            .and_then(|m| m.first())
            .and_then(|m| m.all_in_max_pot)
            .or(Some(3.0));
        let menu = |raise: Vec<f64>| rail_solver::betting::BetMenu {
            bet: vec![0.33, 0.75, 1.25],
            raise,
            all_in: true,
            all_in_max_pot: max_pot,
        };
        (
            vec![
                vec![menu(vec![0.75]); h.players],
                vec![menu(Vec::new()); h.players],
            ],
            vec![1, 0],
        )
    }

    /// The M3 fixture chunk's first three-way turn deal with chips behind and
    /// its last card, re-solved live with the default finer sizes: the
    /// request (`turn_request_of`, which `turn.ts` builds the same way -
    /// `appMultiwayTurn.test.ts` checks it against this file) and the turn's
    /// chunk.
    fn turn_fixture() -> (Value, Vec<u8>) {
        let bytes = include_bytes!("../../../core/rail-solver/tests/fixtures/multiway-chunk.bin");
        let chunk = rail_solver::multi::decode_multi_chunk(bytes).expect("the fixture decodes");
        let deal = (0..chunk.header.nodes.len())
            .find(|&k| {
                let n = &chunk.header.nodes[k];
                n.kind == "chance" && n.street == "turn" && n.live.count_ones() == 3
            })
            .expect("a three-way turn deal");
        let node = &chunk.header.nodes[deal];
        let card = node.cards[node.cards.len() - 2..].to_owned();
        let (menus, caps) = live_sizes(&chunk);
        let mut req = turn_request_of(&chunk, deal, &card, menus, caps);
        req.key = format!("fixture|{deal}|{card}|33-75-125r75_33-75-125");
        req.threads = None;
        let (turn, _) = turn_solve(&req, 2, &AtomicBool::new(false), |_| {}).expect("solved");
        (
            json!({
                "deal": deal,
                "card": card,
                "path": chunk.path(deal),
                "sizes": "33-75-125r75_33-75-125",
                "request": req,
            }),
            turn,
        )
    }

    /// The turn fixture is what this build asks and answers (rewrite it with
    /// `RAIL_MULTIWAY_FIXTURE=1 cargo test -p rail-app --lib turn_fixture`).
    #[test]
    fn the_turn_fixture_is_current() {
        let (json, turn) = turn_fixture();
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../core/rail-solver/tests/fixtures");
        if std::env::var("RAIL_MULTIWAY_FIXTURE").is_ok() {
            std::fs::write(
                dir.join("multiway-turn.json"),
                serde_json::to_string(&json).expect("json") + "\n",
            )
            .expect("written");
            std::fs::write(dir.join("multiway-turn.bin"), &turn).expect("written");
        }
        let stored: Value = serde_json::from_slice(
            &std::fs::read(dir.join("multiway-turn.json")).expect("the fixture"),
        )
        .expect("json");
        for key in ["deal", "card", "path", "sizes"] {
            assert_eq!(stored[key], json[key], "{key}");
        }
        for key in ["board", "menus", "raiseCaps", "pot", "stack"] {
            assert_eq!(
                stored["request"]["spot"][key], json["request"]["spot"][key],
                "{key}"
            );
        }
        let decoded = rail_solver::multi::decode_multi_chunk(
            &std::fs::read(dir.join("multiway-turn.bin")).expect("the fixture"),
        )
        .expect("decodes");
        assert_eq!(decoded.header.streets, ["turn"]);
        let fresh = rail_solver::multi::decode_multi_chunk(&turn).expect("decodes");
        assert_eq!(fresh.header.n, decoded.header.n);
        assert_eq!(fresh.header.nodes.len(), decoded.header.nodes.len());
    }

    /// One river request from a file (`RAIL_RIVER_REQ`, a `RiverRequest` as
    /// the view sends it) solved as the command solves it, the chunk written
    /// to `RAIL_RIVER_OUT`: the browser check of the result view (§5 M6)
    /// answers `multiway_river_solve` with it.
    #[test]
    #[ignore = "reads RAIL_RIVER_REQ, writes RAIL_RIVER_OUT"]
    fn river_from_file() {
        let (Ok(input), Ok(output)) = (
            std::env::var("RAIL_RIVER_REQ"),
            std::env::var("RAIL_RIVER_OUT"),
        ) else {
            return;
        };
        let req: RiverRequest =
            serde_json::from_slice(&std::fs::read(input).expect("the request")).expect("a request");
        let (chunk, _) = river_solve(&req).expect("solved");
        std::fs::write(output, chunk).expect("written");
    }

    /// One live turn request from a file (`RAIL_TURN_REQ`, a `TurnRequest`
    /// as the view sends it) checked and solved as the command does it, the
    /// chunk written to `RAIL_TURN_OUT` (or the refusal to `RAIL_TURN_OUT`
    /// with `.err`): the browser check of live turns (§5 M7) answers
    /// `multiway_turn_solve` with it.
    #[test]
    #[ignore = "reads RAIL_TURN_REQ, writes RAIL_TURN_OUT"]
    fn turn_from_file() {
        let (Ok(input), Ok(output)) = (
            std::env::var("RAIL_TURN_REQ"),
            std::env::var("RAIL_TURN_OUT"),
        ) else {
            return;
        };
        let req: TurnRequest =
            serde_json::from_slice(&std::fs::read(input).expect("the request")).expect("a request");
        let solved = turn_check(&req, total_memory_bytes())
            .and_then(|(_, threads)| turn_solve(&req, threads, &AtomicBool::new(false), |_| {}));
        match solved {
            Ok((chunk, _)) => std::fs::write(output, chunk).expect("written"),
            Err(error) => std::fs::write(format!("{output}.err"), error).expect("written"),
        }
    }

    /// Timing on a real solve's chunk (`RAIL_MULTIWAY_CHUNK=<file>`, as
    /// `bench_multi --chunk` writes it, a flop and its turns): a few rivers
    /// re-solved, three-way and below a fold, each timed.
    #[test]
    #[ignore = "reads a real chunk named by RAIL_MULTIWAY_CHUNK"]
    #[allow(clippy::print_stdout)]
    fn rivers_of_a_real_chunk() {
        let Ok(path) = std::env::var("RAIL_MULTIWAY_CHUNK") else {
            return;
        };
        let bytes = std::fs::read(path).expect("the chunk");
        let chunk = rail_solver::multi::decode_multi_chunk(&bytes).expect("decodes");
        let mut done = (0, 0);
        for k in 0..chunk.header.nodes.len() {
            let node = &chunk.header.nodes[k];
            if node.kind != "chance" || node.street != "river" {
                continue;
            }
            let ways = node.live.count_ones();
            let slot = if ways == 2 { &mut done.1 } else { &mut done.0 };
            if *slot >= 3 {
                continue;
            }
            *slot += 1;
            let card = &node.cards[..2];
            let req = river_request_of(&chunk, k, card);
            let started = Instant::now();
            let (river, run) = river_solve(&req).expect("solved");
            println!(
                "{ways}-way river {} {card}: pot {:.1}, hands {:?}, {} iterations to {:.3}%, {} KB, {} ms",
                chunk.path(k),
                req.spot.pot,
                rail_solver::multi::decode_multi_chunk(&river)
                    .expect("decodes")
                    .header
                    .n,
                run.iterations,
                run.nash_conv.as_ref().map_or(f64::NAN, |n| n.percent_pot),
                river.len() / 1000,
                started.elapsed().as_millis()
            );
        }
        assert!(done.0 + done.1 > 0, "no river deal in the chunk");
    }

    /// Timing on a real solve's chunk (`RAIL_MULTIWAY_CHUNK=<file>`, a flop
    /// and its turns): live turns with the default finer sizes - three-way
    /// checked to the turn, three-way after a flop bet called, heads-up
    /// below a flop fold; two cards each - on every core but one, as the
    /// command solves them, and a river below each re-solved from it.
    /// Heavy on a wide single-raised pot (tens of seconds a turn, ~0.3 GB):
    /// outside working hours.
    #[test]
    #[ignore = "reads a real chunk named by RAIL_MULTIWAY_CHUNK"]
    #[allow(clippy::print_stdout)]
    fn live_turns_of_a_real_chunk() {
        let Ok(path) = std::env::var("RAIL_MULTIWAY_CHUNK") else {
            return;
        };
        let bytes = std::fs::read(path).expect("the chunk");
        let chunk = rail_solver::multi::decode_multi_chunk(&bytes).expect("decodes");
        let nodes = &chunk.header.nodes;
        let deals: Vec<usize> = (0..nodes.len())
            .filter(|&k| nodes[k].kind == "chance" && nodes[k].street == "turn")
            .collect();
        let behind = |k: usize| {
            (0..chunk.header.players)
                .filter(|&p| nodes[k].live & (1 << p) != 0)
                .all(|p| chunk.header.stack - nodes[k].contrib[p] > 1e-9)
        };
        let checked = deals.first().copied();
        let called = deals
            .iter()
            .copied()
            .find(|&k| nodes[k].live.count_ones() == 3 && nodes[k].contrib[0] > 0.0 && behind(k));
        let heads_up = deals
            .iter()
            .copied()
            .find(|&k| nodes[k].live.count_ones() == 2 && behind(k));
        let (menus, caps) = live_sizes(&chunk);
        let threads = default_threads();
        for deal in [checked, called, heads_up].into_iter().flatten() {
            let node = &nodes[deal];
            for edge in [0, node.cards.len() / 2 - 1] {
                let card = &node.cards[2 * edge..2 * edge + 2];
                let req = turn_request_of(&chunk, deal, card, menus.clone(), caps.clone());
                let req = TurnRequest {
                    threads: None,
                    ..req
                };
                let (estimate, _) = turn_check(&req, total_memory_bytes()).expect("fits");
                let started = Instant::now();
                let (turn, run) =
                    turn_solve(&req, threads, &AtomicBool::new(false), |_| {}).expect("solved");
                let ms = started.elapsed().as_millis();
                let decoded = rail_solver::multi::decode_multi_chunk(&turn).expect("decodes");
                let river_deal = (0..decoded.header.nodes.len())
                    .find(|&k| decoded.header.nodes[k].kind == "chance")
                    .expect("a river deal");
                let river_card = decoded.header.nodes[river_deal].cards[..2].to_owned();
                let river = river_request_of(&decoded, river_deal, &river_card);
                let river_started = Instant::now();
                let (_, river_run) = river_solve(&river).expect("a river below it");
                println!(
                    "{}-way turn {} {card}: pot {:.1}, hands {:?}, {} MB estimated, {} iterations to {:.3}%, {} KB, {ms} ms on {threads} threads; a river below it ({}): {} iterations, {} ms",
                    node.live.count_ones(),
                    chunk.path(deal),
                    req.spot.pot,
                    decoded.header.n,
                    mb(estimate),
                    run.iterations,
                    run.nash_conv.as_ref().map_or(f64::NAN, |n| n.percent_pot),
                    turn.len() / 1000,
                    decoded.path(river_deal),
                    river_run.iterations,
                    river_started.elapsed().as_millis()
                );
            }
        }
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
                    super::super::multiway_river_solve,
                    super::super::multiway_turn_solve,
                    super::super::multiway_turn_cancel,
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

            // A river below the stored turn, re-solved through its command.
            let deal = (0..decoded.header.nodes.len())
                .find(|&k| {
                    let n = &decoded.header.nodes[k];
                    n.kind == "chance" && n.street == "river" && n.live.count_ones() == 2
                })
                .expect("a river below a fold");
            let card = decoded.header.nodes[deal].cards[..2].to_owned();
            let req = super::river_request_of(&decoded, deal, &card);
            let river = raw(
                invoke(&webview, "multiway_river_solve", json!({ "req": req })).expect("a river"),
            );
            let river = rail_solver::multi::decode_multi_chunk(&river).expect("decodes");
            assert_eq!(river.header.streets, ["river"]);
            assert_eq!(river.header.board.len(), 5);
            assert_eq!(river.header.nodes[0].live, decoded.header.nodes[deal].live);
            let mut bad = serde_json::to_value(&req).expect("json");
            bad["spot"]["board"] = json!(["Qs", "7h", "2d", "9c"]);
            assert!(
                invoke(&webview, "multiway_river_solve", json!({ "req": bad })).is_err(),
                "four cards are not a river"
            );

            // A live turn below a stored flop (the M3 fixture) with the finer
            // sizes, through its command: progress under its key, the turn's chunk.
            let (turn_tx, turn_events) = channel::<Value>();
            app.listen_any(super::super::TURN_PROGRESS_EVENT, move |event| {
                let payload = serde_json::from_str(event.payload()).expect("an event's JSON");
                let _ = turn_tx.send(payload);
            });
            let flop = rail_solver::multi::decode_multi_chunk(include_bytes!(
                "../../../core/rail-solver/tests/fixtures/multiway-chunk.bin"
            ))
            .expect("the M3 fixture");
            let (turn_deal, turn_card, _) = super::turn_deal(&flop, 3);
            let (menus, caps) = super::live_sizes(&flop);
            let turn_req = super::turn_request_of(&flop, turn_deal, &turn_card, menus, caps);
            let turn = raw(
                invoke(&webview, "multiway_turn_solve", json!({ "req": turn_req }))
                    .expect("a live turn"),
            );
            let turn = rail_solver::multi::decode_multi_chunk(&turn).expect("decodes");
            assert_eq!(turn.header.streets, ["turn"]);
            assert_eq!(turn.header.board.len(), 4);
            let progress = turn_events.recv_timeout(WAIT).expect("its progress");
            assert_eq!(progress["key"], json!(turn_req.key));
            assert!(progress["iteration"].as_u64().is_some(), "{progress}");
            let mut bad = serde_json::to_value(&turn_req).expect("json");
            bad["spot"]["board"] = json!(["Ks", "5h", "3s"]);
            assert!(
                invoke(&webview, "multiway_turn_solve", json!({ "req": bad })).is_err(),
                "three cards are not a turn"
            );
            assert_eq!(
                json_of(
                    invoke(&webview, "multiway_turn_cancel", json!({"key": null})).expect("cancel")
                ),
                false,
                "none runs"
            );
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
            let turn = invoke(&webview, "multiway_turn_solve", json!({ "req": turn_req }))
                .expect_err("no live turn while a multiway solve runs");
            assert!(
                turn.to_string().contains("multiway solve is running"),
                "{turn}"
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

        /// A real solve through the commands (docs/MULTIWAY.md §5 M6's end-to-end
        /// check; heavy: about a minute and a GB, so outside working hours):
        /// the CO-BTN-BB 3-bet pot of the M2 fixtures with the Fast preset to
        /// 2.5%, saved, read back, its chunk written to `RAIL_MULTIWAY_OUT`
        /// (for the result view), and rivers below its turns re-solved
        /// through `multiway_river_solve`, three-way and below a fold, timed.
        #[test]
        #[ignore = "a real solve: about a minute and a GB of memory"]
        #[allow(clippy::print_stdout, clippy::float_arithmetic)]
        fn a_real_solve_through_the_commands() {
            let _serial = crate::nodelock_solve::SOLVE_TESTS
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            let dir =
                std::env::temp_dir().join(format!("rail-app-multiway-real-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).expect("scratch");
            let app = tauri::test::mock_builder()
                .manage(StoreState::open(dir.join(rail_store::FILE_NAME)))
                .invoke_handler(tauri::generate_handler![
                    super::super::multiway_solve_start,
                    super::super::multiway_solve_result,
                    super::super::multiway_river_solve,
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
            let fx: Value = serde_json::from_str(include_str!(
                "../../../core/rail-solver/tests/fixtures/multiway-co-btn-bb-3bp.json"
            ))
            .expect("the fixture");
            // The setup's Fast preset (`spot.ts`): flop 33%, turn and river 75%, all-in up to 3 pots, no raises.
            let menu =
                |bet: f64| json!({"bet": [bet], "raise": [], "allIn": true, "allInMaxPot": 3});
            let req = json!({
                "spot": {
                    "board": ["Ks", "5h", "3s"],
                    "ranges": fx["ranges"],
                    "pot": fx["pot"], "stack": fx["stack"],
                    "menus": [vec![menu(0.33); 3], vec![menu(0.75); 3], vec![menu(0.75); 3]],
                    "raiseCaps": [0, 0, 0],
                    "allInThreshold": 0.1, "minBet": 1,
                    "rake": fx["rake"]
                },
                "seats": fx["players"],
                "name": "BB · CO · BTN · K♠5♥3♠",
                "preset": "fast",
                "targetPct": 2.5,
                "source": {"set": fx["set"], "line": fx["line"]}
            });
            let started = std::time::Instant::now();
            let id = json_of(
                invoke(&webview, "multiway_solve_start", json!({ "req": req })).expect("started"),
            );
            let id = id.as_str().expect("an id").to_owned();
            let wait = Duration::from_secs(900);
            let done = loop {
                let (done, event) = events.recv_timeout(wait).expect("an event");
                if done && event["id"] == id {
                    break event;
                }
            };
            assert_eq!(done["ok"], true, "{done}");
            println!(
                "solved in {:.1}s: {}",
                started.elapsed().as_secs_f64(),
                done["stats"]
            );
            let framed = raw(
                invoke(&webview, "multiway_solve_result", json!({ "id": id })).expect("result"),
            );
            let (json, chunk) = unframe(&framed).expect("a frame");
            if let Ok(out) = std::env::var("RAIL_MULTIWAY_OUT") {
                std::fs::write(&out, chunk).expect("written");
                std::fs::write(format!("{out}.row.json"), json).expect("written");
            }
            let decoded = rail_solver::multi::decode_multi_chunk(chunk).expect("decodes");
            assert_eq!(decoded.header.streets, ["flop", "turn"]);
            let mut seen = (0, 0);
            for k in 0..decoded.header.nodes.len() {
                let node = &decoded.header.nodes[k];
                if node.kind != "chance" || node.street != "river" {
                    continue;
                }
                // After an all-in called there is no river decision: the view shows the showdown.
                let behind = (0..3)
                    .filter(|&p| {
                        node.live & (1 << p) != 0 && decoded.header.stack - node.contrib[p] > 1e-9
                    })
                    .count();
                if behind < 2 {
                    continue;
                }
                let two = node.live.count_ones() == 2;
                let slot = if two { &mut seen.1 } else { &mut seen.0 };
                if *slot >= 4 {
                    continue;
                }
                *slot += 1;
                let card = node.cards[..2].to_owned();
                let req = super::river_request_of(&decoded, k, &card);
                let started = std::time::Instant::now();
                let river = raw(
                    invoke(&webview, "multiway_river_solve", json!({ "req": req }))
                        .expect("a river"),
                );
                let ms = started.elapsed().as_millis();
                let river = rail_solver::multi::decode_multi_chunk(&river).expect("decodes");
                assert_eq!(river.header.nodes[0].live, node.live);
                println!(
                    "{}-way river {} {card}: {} iterations, {:.3}% of the pot, {} nodes, {ms} ms",
                    node.live.count_ones(),
                    decoded.path(k),
                    river.header.iterations,
                    river.header.nash_conv_pct.unwrap_or(f64::NAN),
                    river.header.nodes.len()
                );
                assert!(ms < 3_000, "{ms} ms");
            }
            assert!(seen.0 > 0 && seen.1 > 0, "{seen:?}");
            drop(webview);
            drop(app);
            let _ = std::fs::remove_dir_all(&dir);
        }
    }
}
