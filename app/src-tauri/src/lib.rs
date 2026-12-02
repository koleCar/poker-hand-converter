//! Rail desktop: the Tauri 2 shell (docs/RAIL-PLAN.md R1.1).
//!
//! What the shell does today:
//!
//! - one instance only: a second launch focuses the first one's window
//!   (`tauri-plugin-single-instance`, registered first, as it must be);
//! - a tray icon with a status menu ([`tray`]); closing the window hides it,
//!   Rail keeps running in the tray and "Quit Rail" ends it;
//! - optional start at login (`tauri-plugin-autostart`), off by default, a
//!   setting; a login start passes [`MINIMIZED_ARG`] and stays in the tray;
//! - log files in the OS log directory, rotated (`tauri-plugin-log`), and
//!   panics logged there too;
//! - crash-safe settings ([`settings`]);
//! - the local store (`rail-store`, R1.2), opened in `setup` under the app's
//!   local data directory and managed as [`commands::StoreState`]; the Today
//!   screen shows its counts (`store_status`);
//! - the watcher (`rail-watch`, R1.3), started right after the store and
//!   managed as [`watch::WatcherState`]: it reads the folders in the store's
//!   `sources` into the store, reports in the tray's status line, and is
//!   paused and resumed from the tray; the Today screen shows its folders
//!   (`watcher_status`). It is stopped on exit before anything else, since
//!   the store waits for the watcher's handles on its writer;
//! - the first-run screen's commands ([`folders`], R1.4): discovery of the
//!   rooms' default folders, adding the confirmed ones ("import everything"
//!   or "only new hands"), and the system folder picker
//!   (`tauri-plugin-dialog`, called from Rust; no plugin API is exposed to
//!   the window);
//! - Settings, Folders ([`folder_settings`], R1.5): add a folder by hand,
//!   change its path or room, switch it on or off, recursive, poll only,
//!   remove it, and its refused hands with their reasons;
//! - the import pipeline's face (R1.6): backfill progress in the tray and
//!   the window (`watch::CHANGED_EVENT`), refused hands app-wide with their
//!   raw text and "Try again after an update" ([`quarantine`]);
//! - the account ([`account`], R1.7): sign-in through the system browser and
//!   a `rail://` callback (`tauri-plugin-deep-link`; a second process started
//!   by a link forwards it here through the single-instance plugin), the
//!   session's refresh token in the OS keychain, refreshed in the
//!   background, and its line in the tray;
//! - sync ([`sync`], R1.9): the worker that sends the outbox to Supabase and
//!   pulls the account's other hands, woken by imports and account changes,
//!   with its line in the tray and its controls in Settings → Account. It is
//!   stopped on exit with the watcher, before the store closes;
//! - the statistics pass ([`stats`], R2.3): rebuilds the local statistics
//!   after a stats version bump (or when asked from Settings) and computes
//!   the all-in EV of preflop all-ins in the background; woken by imports,
//!   paused while a backfill runs, stopped on exit with the watcher;
//! - the Hands screen ([`hands`], R2.7a): the list with its filters and
//!   counts, a hand's PHF for the replayer, notes, tags and saved filters;
//! - the HUD process ([`hud`], R3.2): the `rail-hud` sidecar, started and
//!   supervised (restarted with a backoff, health-checked), told of every
//!   import, stopped first on exit; while it is attached to tables the
//!   statistics pass and sync slow down;
//! - the HUD popup ([`popup`], R3.8): a click on a panel opens a small
//!   window of the app's beside it, which never takes the keyboard from the
//!   table when it opens;
//! - the hand analysis ([`analysis`], R5.4): the web's analysis library
//!   runs in the window's worker over the store's hands, offline and with
//!   no account; this side hands out hands, stores the rows, answers the
//!   gate (never while a table is open, A10) and keeps the flop library's
//!   files on disk;
//! - the plan ([`entitlements`], R6.4): the account's entitlements, checked
//!   with the server and kept for the offline grace period; once paid plans
//!   are enforced, a Free (or signed-out) app does not start the HUD, does
//!   not run the analysis, locks the full reports and holds sync. While
//!   enforcement is off (today) everything is open;
//! - updates ([`updates`]): Settings, Updates checks the release's
//!   `latest.json` (by itself too, while the setting is on), downloads and
//!   verifies the package, and installs it and restarts on the user's click
//!   (`tauri-plugin-updater`, called from Rust only);
//! - (T7) table tiling's global hotkeys ([`hotkeys`],
//!   `tauri-plugin-global-shortcut`, added in `setup` and called from Rust
//!   only; no plugin permission for the window).
//! - the user's nodelocks ([`nodelock_store`], docs/NODELOCK.md §3, §7.5):
//!   the locked solves and the My nodelocks tree, kept in the store on this
//!   computer only.
//! - nodelock solves on this computer ([`nodelock_solve`], docs/NODELOCK.md
//!   §2.5): the native engine (`core/rail-solver`) on its own threads.
//! - three-way solves on this computer ([`multiway_solve`], docs/MULTIWAY.md
//!   §5 M4): the Multiway tab's solves, one at a time with the nodelock's,
//!   kept as `node_locks` rows of the set `multiway`; a river below a
//!   stored turn re-solved when opened (`multiway_river_solve`, §5 M6); a
//!   turn re-solved live with finer sizes on the solve slot
//!   (`multiway_turn_solve`, §5 M7).

use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

pub mod account;
pub mod analysis;
pub mod analytics;
pub mod commands;
pub mod custom_stats;
pub mod delete;
#[cfg(debug_assertions)]
pub mod dev;
pub mod entitlements;
pub mod export;
pub mod feedback;
pub mod folder_settings;
pub mod folders;
pub mod fx;
pub mod hand_time;
pub mod hands;
pub mod hotkeys;
pub mod hud;
pub mod hud_editor;
pub mod manual_import;
pub mod multiway_solve;
pub mod nodelock_solve;
pub mod nodelock_store;
pub mod players;
pub mod policy;
pub mod popup;
pub mod profile;
pub mod quarantine;
pub mod replayer;
pub mod reports;
pub mod review;
pub mod rng;
pub mod rng_box;
pub mod settings;
pub mod share;
pub mod solve_file;
pub mod stats;
pub mod strings;
pub mod sync;
pub mod tiling;
pub mod trainer;
pub mod tray;
pub mod updates;
pub mod watch;

/// The main window's label (`tauri.conf.json`).
pub const MAIN_WINDOW: &str = "main";

/// Passed by the login item: start in the tray, window hidden.
pub const MINIMIZED_ARG: &str = "--minimized";

/// Show, unminimise and focus the main window.
pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        log::warn!("no main window to show");
        return;
    };
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// How long the exit waits for the sync worker, the watcher and the
/// statistics pass after the HUD is down.
const STOP_DEADLINE: std::time::Duration = std::time::Duration::from_secs(3);

/// Stop the background work the store waits for: the HUD first (its
/// overlays go at once, and on Windows its `.exe` must be free for an
/// update's installer), then the sync worker, the watcher and the statistics
/// pass. On exit, and before an update's installer takes over.
///
/// Runs on the main thread, so it never waits long: the HUD's stop is
/// bounded by its shutdown grace, and the rest gets [`STOP_DEADLINE`] on a
/// thread of its own. A thread can be stuck where no flag reaches it - the
/// watcher in an `open` of a folder that macOS holds behind a privacy prompt,
/// or on a network share that stopped answering - and the exit goes on
/// without it. Nothing is lost by that: every commit is a SQLite
/// transaction, whole or not at all.
pub fn stop_background<R: Runtime>(app: &AppHandle<R>) {
    let started = std::time::Instant::now();
    if let Some(hud) = app.try_state::<hud::HudState>() {
        hud.stop();
    }
    let rest = |app: &AppHandle<R>| {
        if let Some(sync) = app.try_state::<sync::SyncState>() {
            sync.stop();
        }
        if let Some(watcher) = app.try_state::<watch::WatcherState>() {
            watcher.stop();
        }
        if let Some(import) = app.try_state::<manual_import::ManualImportState>() {
            import.stop();
        }
        if let Some(stats) = app.try_state::<stats::StatsState>() {
            stats.stop();
        }
    };
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    let handle = app.clone();
    let spawned = std::thread::Builder::new()
        .name("rail-stop".to_owned())
        .spawn(move || {
            rest(&handle);
            let _ = done_tx.send(());
        });
    match spawned {
        Ok(_) => {
            if done_rx.recv_timeout(STOP_DEADLINE).is_err() {
                log::warn!(
                    "exit: background work still busy after {} s; exiting without it",
                    STOP_DEADLINE.as_secs()
                );
            }
        }
        Err(error) => {
            log::warn!("exit: no stop thread ({error}); stopping here");
            rest(app);
        }
    }
    log::info!("background stopped in {} ms", started.elapsed().as_millis());
}

fn log_plugin<R: Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_log::Builder::new()
        .targets([
            // `rail.log` in the OS log directory: ~/Library/Logs/<identifier>
            // on macOS, %LOCALAPPDATA%\<identifier>\logs on Windows.
            Target::new(TargetKind::LogDir {
                file_name: Some("rail".into()),
            }),
            Target::new(TargetKind::Stdout),
        ])
        // At 5 MB the file is renamed with its date and a new one started;
        // the five newest are kept.
        .max_file_size(5 * 1024 * 1024)
        .rotation_strategy(RotationStrategy::KeepSome(5))
        .level(log::LevelFilter::Info)
        .level_for(
            "rail_app",
            if cfg!(debug_assertions) {
                log::LevelFilter::Debug
            } else {
                log::LevelFilter::Info
            },
        )
        .build()
}

/// Panics go to the log file as well as stderr: a user's report then has
/// them.
fn log_panics() {
    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        log::error!("panic: {info}");
        default_hook(info);
    }));
}

fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    log_panics();
    log::info!(
        "Rail {} starting ({}, {})",
        app.package_info().version,
        std::env::consts::OS,
        std::env::consts::ARCH
    );

    let settings_path = app.path().app_config_dir()?.join(settings::FILE_NAME);
    let (store, loaded) = settings::Store::load(settings_path);
    match &loaded {
        settings::Loaded::Ok | settings::Loaded::Missing => {}
        other => log::warn!("settings at {}: {other:?}", store.path().display()),
    }
    let start_at_login = store.get().start_at_login;
    // The tray's words in the chosen language (R2.8), before it is built.
    strings::set_locale(store.get().locale);
    app.manage(commands::SettingsState(Mutex::new(store)));

    // The local store (R1.2): hands, quarantine, registry, outbox. In the
    // data directory, not the config one (which holds settings.json only),
    // and the *local* one: on Windows `app_data_dir` is the roaming profile
    // (%APPDATA%), which a domain may copy at every logon - no place for a
    // database of gigabytes; `app_local_data_dir` is %LOCALAPPDATA%. On
    // macOS the two are the same folder.
    // A store that does not open is logged and reported by `store_status`;
    // the shell still starts, so the user sees why.
    let store_path = app.path().app_local_data_dir()?.join(rail_store::FILE_NAME);
    let store = commands::StoreState::open(store_path);

    // The watcher (R1.3), after the store: it commits through the store's
    // writer. Without a store it does not start; the tray and the Today
    // screen say so.
    let sync_slot = sync::SyncSlot::default();
    // The statistics pass (R2.3), before the watcher: imports wake it and a
    // backfill pauses it.
    let stats = stats::StatsState::start(&store);
    // The HUD popup (R3.8), before the HUD: a click on a panel opens it.
    app.manage(popup::PopupState::default());
    // The RNG box (2026-11-16): its number.
    app.manage(rng_box::RngBoxState::default());
    app.manage(replayer::ReplayerState::default());
    // (R3.10) The HUD policy: the shipped sites.json and the cached remote
    // copy over it, before the HUD (which reads the same cache at start).
    let policy = policy::init(&app.path().app_local_data_dir()?.join("policy"));
    // The HUD (R3.2), before the watcher: imports feed it. (R6.4) Prepared
    // here, started by the plan's first answer (`entitlements::setup`).
    let hud = hud::HudState::start(
        app,
        &store,
        stats.clone(),
        std::sync::Arc::clone(&sync_slot),
        policy.map(|keeper| keeper.cache_file()),
    );
    let watcher = watch::WatcherState::start(
        &store,
        std::sync::Arc::clone(&sync_slot),
        stats.clone(),
        hud.feed(),
    );
    // (R5.4) The analysis: the user's pause and the flop library's files,
    // kept beside the store.
    app.manage(analysis::AnalysisState::new(
        &store,
        app.path().app_local_data_dir()?.join("flop-library"),
        &account::supabase_url(),
    ));
    app.manage(hud);
    app.manage(stats);
    app.manage(store);
    // The custom statistics editor's preview hands (R2.10).
    app.manage(custom_stats::CustomState::default());
    app.manage(watcher);
    // Import by hand (the Import screen): files or a folder read once.
    app.manage(manual_import::ManualImportState::new(
        std::sync::Arc::clone(&sync_slot),
    ));

    commands::reconcile_login_item(app, start_at_login);
    tray::build(app)?;
    if let Some(watcher) = app.try_state::<watch::WatcherState>() {
        watch::refresh_tray(app, &watcher);
    }
    watch::spawn_tray_refresher(app);
    // (R3.10) The tray's HUD line.
    hud::spawn_tray_refresher(app);
    // (T7) Table tiling's global hotkeys, bound from the stored settings.
    let bindings = app
        .try_state::<hud::HudState>()
        .map(|hud| hud.table_settings().tiling.hotkeys)
        .unwrap_or_default();
    hotkeys::setup(app, &bindings);

    // The account (R1.7): after the tray (it sets the account line), and
    // before the window shows, so a link that started the app is handled.
    account::setup(app);
    // Sync (R1.9): after the store and the account it uses.
    sync::setup(app, &sync_slot);
    if let Some(hud) = app.try_state::<hud::HudState>() {
        hud.sync_started();
    }
    // (R6.4) The plan: after the account and sync. Its first answer (from
    // what the store kept, no network) starts the HUD when the plan allows
    // it - at once while enforcement is off, as before - and holds sync
    // when it does not; then it checks with the server.
    entitlements::setup(app);
    // A recompute's swap tells the window (R2.11).
    stats::spawn_refresher(app);
    // (R3.10) The remote sites.json: a look shortly after start, then every
    // few hours; a new copy reaches the HUD, the popup and the window.
    policy::spawn(app);
    // The RNG box in the monitor's corner while a table is in play.
    rng_box::spawn(app);
    // The ECB's exchange rates, for reports over more than one currency.
    fx::spawn(app);
    // Updates: the automatic check, shortly after start and every few hours.
    app.manage(updates::UpdatesState::default());
    updates::spawn(app);

    // The window is created hidden (`visible: false`) so a login start can
    // stay in the tray.
    if std::env::args().any(|arg| arg == MINIMIZED_ARG) {
        log::info!("started at login: window stays hidden");
    } else {
        show_main_window(app);
    }
    Ok(())
}

/// Build and run the app. Returns when the app exits.
pub fn run() {
    let builder = tauri::Builder::default()
        // Must be the first plugin: a second instance exits inside it,
        // before anything else starts. With its `deep-link` feature, a
        // `rail://` link in the second instance's arguments (Windows, Linux)
        // arrives here as a deep-link event (`account::setup`).
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            log::info!("second instance started: focusing this one");
            show_main_window(app);
        }))
        // `rail://` links (R1.7), handled in Rust; no permission for the window.
        .plugin(tauri_plugin_deep_link::init())
        .plugin(log_plugin())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![MINIMIZED_ARG]),
        ))
        // The folder picker of the first-run screen (and the dev panel's
        // file picker), called from Rust only.
        .plugin(tauri_plugin_dialog::init())
        // Updates (`updates.rs`): the release's `latest.json`, the package
        // verified with the public key in tauri.conf.json. Called from Rust
        // only; the window has no updater permission.
        .plugin(tauri_plugin_updater::Builder::new().build());

    #[cfg(debug_assertions)]
    let builder = builder.invoke_handler(tauri::generate_handler![
        commands::core_info,
        commands::app_info,
        commands::get_settings,
        commands::set_theme,
        commands::set_density,
        commands::set_locale,
        commands::set_start_at_login,
        commands::set_first_run_done,
        updates::update_status,
        updates::update_check,
        updates::update_download,
        updates::update_install,
        updates::set_check_for_updates,
        updates::update_open_download_page,
        commands::store_status,
        watch::watcher_status,
        watch::set_import_paused,
        folders::discover_folders,
        folders::add_folders,
        folders::pick_folder,
        manual_import::manual_import_start,
        manual_import::manual_import_status,
        manual_import::manual_import_cancel,
        manual_import::pick_import_files,
        folder_settings::add_folder,
        folder_settings::set_folder_path,
        folder_settings::set_folder_room,
        folder_settings::set_folder_enabled,
        folder_settings::set_folder_recursive,
        folder_settings::set_folder_poll_only,
        folder_settings::remove_folder,
        folder_settings::folder_rooms,
        folder_settings::folder_quarantine,
        quarantine::quarantine_summary,
        quarantine::quarantine_entries,
        quarantine::quarantine_raw_text,
        quarantine::retry_refused,
        account::account_status,
        account::account_sign_in,
        account::account_open_sign_in_page,
        account::account_cancel_sign_in,
        account::account_sign_out,
        account::account_open_web_page,
        profile::account_profile,
        profile::account_set_username,
        sync::sync_status,
        sync::sync_now,
        sync::sync_set_paused,
        sync::sync_answer_account,
        sync::sync_retry_rejected,
        entitlements::entitlements_status,
        entitlements::entitlements_check_now,
        entitlements::entitlements_open_upgrade,
        entitlements::entitlements_open_manage,
        entitlements::solver_open_flop,
        stats::stats_status,
        stats::stats_rebuild,
        stats::stats_recompute_ev,
        hands::hands_page,
        hands::hands_facets,
        hands::hands_by_key,
        hands::hands_find,
        hands::hand_phf,
        replayer::replayer_open,
        replayer::replayer_open_list,
        export::hands_export,
        replayer::replayer_hand,
        replayer::replayer_close,
        replayer::replayer_open_in_main,
        share::hand_share,
        share::share_open,
        share::share_set_names,
        share::forum_preview_open,
        share::hand_web_open,
        feedback::feedback_send,
        trainer::trainer_results_record,
        hands::hand_annotations,
        hands::hand_set_note,
        hands::hand_add_tag,
        hands::hand_remove_tag,
        hands::hands_marks,
        hands::hands_mark,
        delete::hands_delete,
        delete::hands_delete_all,
        delete::hands_count,
        hands::saved_filters,
        hands::save_filter,
        hands::delete_saved_filter,
        reports::stat_definitions,
        custom_stats::custom_stats_list,
        custom_stats::custom_stat_check,
        custom_stats::custom_stat_save,
        custom_stats::custom_stat_delete,
        reports::report,
        reports::report_breakdowns,
        reports::today,
        players::players_list,
        players::player_profile,
        players::player_sites,
        players::player_labels,
        players::player_set_note,
        players::player_set_colour,
        players::player_add_label,
        players::player_remove_label,
        hud::hud_status,
        hud::hud_request_permission,
        hud::hud_set_preferred_seat,
        hud::hud_set_seat_position,
        hud::hud_reset_seat_positions,
        hud::hud_locked,
        hud::hud_set_locked,
        tiling::get_tiling_settings,
        tiling::set_tiling_settings,
        tiling::get_rng_settings,
        tiling::set_rng_settings,
        rng_box::rng_box_number,
        rng_box::rng_box_roll,
        rng_box::rng_box_frame,
        rng_box::rng_box_place,
        rng_box::rng_box_save_frame,
        rng_box::rng_box_reposition,
        rng_box::rng_box_preview,
        rng_box::rng_panel_toggle,
        rng_box::rng_panel_close,
        rng_box::rng_box_hide,
        tiling::retile_tables,
        tiling::capture_tiling_layout,
        hotkeys::hotkey_status,
        hotkeys::hotkeys_pause,
        policy::hud_policy,
        policy::hud_policy_check,
        policy::hud_open_policy_source,
        hud_editor::hud_editor_state,
        hud_editor::hud_design_check,
        hud_editor::hud_design_save,
        hud_editor::hud_design_delete,
        hud_editor::hud_assign,
        hud_editor::hud_preview,
        popup::hud_popup,
        popup::hud_popup_close,
        popup::hud_popup_open_in_app,
        analysis::analysis_gate,
        analysis::analysis_set_paused,
        analysis::analysis_pending,
        analysis::analysis_offline,
        analysis::analysis_save,
        analysis::analysis_counts,
        analysis::analysis_months,
        analysis::hand_analysis,
        analysis::analysis_villains,
        analysis::analysis_clear,
        analysis::flop_library_file,
        analysis::flop_library_reachable,
        analysis::flop_library_usage,
        analysis::chart_sets_list,
        analysis::chart_set_load,
        analysis::chart_set_save,
        analysis::chart_set_delete,
        analysis::tournament_settings_list,
        analysis::tournament_settings_save,
        analysis::tournament_settings_delete,
        review::session_review,
        review::hands_review,
        review::review_sessions,
        review::session_preflop,
        review::review_hands,
        review::chart_played,
        review::chart_examples,
        review::top_leaks,
        review::leak_examples,
        analytics::analytics_checker,
        analytics::analytics_checker_examples,
        analytics::analytics_pool,
        review::multiway_summary,
        review::pot_kind_decisions,
        review::bomb_pot_phfs,
        nodelock_store::nodelock_list,
        nodelock_store::nodelock_get,
        nodelock_store::nodelock_save,
        nodelock_store::nodelock_rename,
        nodelock_store::nodelock_delete,
        nodelock_store::nodelock_delete_preview,
        nodelock_store::nodelock_folders,
        nodelock_store::nodelock_folder_save,
        nodelock_store::nodelock_folder_delete,
        nodelock_store::nodelock_move,
        nodelock_store::range_presets,
        nodelock_store::range_preset_save,
        nodelock_store::range_preset_delete,
        solve_file::solve_export,
        solve_file::solve_import,
        nodelock_solve::nodelock_engine_info,
        nodelock_solve::nodelock_solve_start,
        nodelock_solve::nodelock_solve_cancel,
        nodelock_solve::nodelock_solve_result,
        nodelock_solve::nodelock_release,
        multiway_solve::multiway_memory_estimate,
        multiway_solve::multiway_solve_start,
        multiway_solve::multiway_solve_cancel,
        multiway_solve::multiway_solve_status,
        multiway_solve::multiway_solve_result,
        multiway_solve::multiway_list,
        multiway_solve::multiway_river_solve,
        multiway_solve::multiway_turn_solve,
        multiway_solve::multiway_turn_cancel,
        dev::dev_pick_file,
        dev::convert_file,
    ]);
    #[cfg(not(debug_assertions))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        commands::core_info,
        commands::app_info,
        commands::get_settings,
        commands::set_theme,
        commands::set_density,
        commands::set_locale,
        commands::set_start_at_login,
        commands::set_first_run_done,
        updates::update_status,
        updates::update_check,
        updates::update_download,
        updates::update_install,
        updates::set_check_for_updates,
        updates::update_open_download_page,
        commands::store_status,
        watch::watcher_status,
        watch::set_import_paused,
        folders::discover_folders,
        folders::add_folders,
        folders::pick_folder,
        manual_import::manual_import_start,
        manual_import::manual_import_status,
        manual_import::manual_import_cancel,
        manual_import::pick_import_files,
        folder_settings::add_folder,
        folder_settings::set_folder_path,
        folder_settings::set_folder_room,
        folder_settings::set_folder_enabled,
        folder_settings::set_folder_recursive,
        folder_settings::set_folder_poll_only,
        folder_settings::remove_folder,
        folder_settings::folder_rooms,
        folder_settings::folder_quarantine,
        quarantine::quarantine_summary,
        quarantine::quarantine_entries,
        quarantine::quarantine_raw_text,
        quarantine::retry_refused,
        account::account_status,
        account::account_sign_in,
        account::account_open_sign_in_page,
        account::account_cancel_sign_in,
        account::account_sign_out,
        account::account_open_web_page,
        profile::account_profile,
        profile::account_set_username,
        sync::sync_status,
        sync::sync_now,
        sync::sync_set_paused,
        sync::sync_answer_account,
        sync::sync_retry_rejected,
        entitlements::entitlements_status,
        entitlements::entitlements_check_now,
        entitlements::entitlements_open_upgrade,
        entitlements::entitlements_open_manage,
        entitlements::solver_open_flop,
        stats::stats_status,
        stats::stats_rebuild,
        stats::stats_recompute_ev,
        hands::hands_page,
        hands::hands_facets,
        hands::hands_by_key,
        hands::hands_find,
        hands::hand_phf,
        replayer::replayer_open,
        replayer::replayer_open_list,
        export::hands_export,
        replayer::replayer_hand,
        replayer::replayer_close,
        replayer::replayer_open_in_main,
        share::hand_share,
        share::share_open,
        share::share_set_names,
        share::forum_preview_open,
        share::hand_web_open,
        trainer::trainer_results_record,
        hands::hand_annotations,
        hands::hand_set_note,
        hands::hand_add_tag,
        hands::hand_remove_tag,
        hands::hands_marks,
        hands::hands_mark,
        delete::hands_delete,
        delete::hands_delete_all,
        delete::hands_count,
        hands::saved_filters,
        hands::save_filter,
        hands::delete_saved_filter,
        reports::stat_definitions,
        custom_stats::custom_stats_list,
        custom_stats::custom_stat_check,
        custom_stats::custom_stat_save,
        custom_stats::custom_stat_delete,
        reports::report,
        reports::report_breakdowns,
        reports::today,
        players::players_list,
        players::player_profile,
        players::player_sites,
        players::player_labels,
        players::player_set_note,
        players::player_set_colour,
        players::player_add_label,
        players::player_remove_label,
        hud::hud_status,
        hud::hud_request_permission,
        hud::hud_set_preferred_seat,
        hud::hud_set_seat_position,
        hud::hud_reset_seat_positions,
        hud::hud_locked,
        hud::hud_set_locked,
        tiling::get_tiling_settings,
        tiling::set_tiling_settings,
        tiling::get_rng_settings,
        tiling::set_rng_settings,
        rng_box::rng_box_number,
        rng_box::rng_box_roll,
        rng_box::rng_box_frame,
        rng_box::rng_box_place,
        rng_box::rng_box_save_frame,
        rng_box::rng_box_reposition,
        rng_box::rng_box_preview,
        rng_box::rng_panel_toggle,
        rng_box::rng_panel_close,
        rng_box::rng_box_hide,
        tiling::retile_tables,
        tiling::capture_tiling_layout,
        hotkeys::hotkey_status,
        hotkeys::hotkeys_pause,
        policy::hud_policy,
        policy::hud_policy_check,
        policy::hud_open_policy_source,
        hud_editor::hud_editor_state,
        hud_editor::hud_design_check,
        hud_editor::hud_design_save,
        hud_editor::hud_design_delete,
        hud_editor::hud_assign,
        hud_editor::hud_preview,
        popup::hud_popup,
        popup::hud_popup_close,
        popup::hud_popup_open_in_app,
        analysis::analysis_gate,
        analysis::analysis_set_paused,
        analysis::analysis_pending,
        analysis::analysis_offline,
        analysis::analysis_save,
        analysis::analysis_counts,
        analysis::analysis_months,
        analysis::hand_analysis,
        analysis::analysis_villains,
        analysis::analysis_clear,
        analysis::flop_library_file,
        analysis::flop_library_reachable,
        analysis::flop_library_usage,
        analysis::chart_sets_list,
        analysis::chart_set_load,
        analysis::chart_set_save,
        analysis::chart_set_delete,
        analysis::tournament_settings_list,
        analysis::tournament_settings_save,
        analysis::tournament_settings_delete,
        review::session_review,
        review::hands_review,
        review::review_sessions,
        review::session_preflop,
        review::review_hands,
        review::chart_played,
        review::chart_examples,
        review::top_leaks,
        review::leak_examples,
        analytics::analytics_checker,
        analytics::analytics_checker_examples,
        analytics::analytics_pool,
        review::multiway_summary,
        review::pot_kind_decisions,
        review::bomb_pot_phfs,
        nodelock_store::nodelock_list,
        nodelock_store::nodelock_get,
        nodelock_store::nodelock_save,
        nodelock_store::nodelock_rename,
        nodelock_store::nodelock_delete,
        nodelock_store::nodelock_delete_preview,
        nodelock_store::nodelock_folders,
        nodelock_store::nodelock_folder_save,
        nodelock_store::nodelock_folder_delete,
        nodelock_store::nodelock_move,
        nodelock_store::range_presets,
        nodelock_store::range_preset_save,
        nodelock_store::range_preset_delete,
        solve_file::solve_export,
        solve_file::solve_import,
        nodelock_solve::nodelock_engine_info,
        nodelock_solve::nodelock_solve_start,
        nodelock_solve::nodelock_solve_cancel,
        nodelock_solve::nodelock_solve_result,
        nodelock_solve::nodelock_release,
        multiway_solve::multiway_memory_estimate,
        multiway_solve::multiway_solve_start,
        multiway_solve::multiway_solve_cancel,
        multiway_solve::multiway_solve_status,
        multiway_solve::multiway_solve_result,
        multiway_solve::multiway_list,
        multiway_solve::multiway_river_solve,
        multiway_solve::multiway_turn_solve,
        multiway_solve::multiway_turn_cancel,
    ]);

    let app = builder
        .setup(|app| setup(app.handle()))
        .on_window_event(|window, event| {
            // Closing the window hides it; Rail keeps watching from the
            // tray. "Quit Rail" in the tray menu (or Cmd+Q) ends it.
            if let WindowEvent::CloseRequested { api, .. } = event
                && window.label() == MAIN_WINDOW
            {
                api.prevent_close();
                let _ = window.hide();
            }
            // (R3.8) The HUD popup closes when it loses the keyboard the
            // user gave it (a click elsewhere).
            if let WindowEvent::Focused(false) = event
                && window.label().starts_with(popup::POPUP_LABEL_PREFIX)
            {
                popup::blurred(window.app_handle(), window.label());
            }
            if let WindowEvent::Destroyed = event
                && window.label() == replayer::REPLAYER_WINDOW
            {
                replayer::closed(window.app_handle());
            }
        })
        .build(tauri::generate_context!())
        .expect("the Tauri app could not be built");

    app.run(|app, event| match event {
        // The store waits for the background work's writer handles.
        tauri::RunEvent::Exit => stop_background(app),
        // macOS: a click on the Dock icon while the window is hidden.
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => show_main_window(app),
        _ => {}
    });
}
