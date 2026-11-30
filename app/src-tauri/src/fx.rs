//! The ECB's daily exchange rates for the store (`rail_store::fx`): a
//! report over hands in more than one currency shows its money converted
//! into one at each hand's day's rate.
//!
//! Shortly after start, then every few hours: the store says which
//! currencies its cash hands use and from which day it lacks their rates;
//! each one is one request to the ECB's data API (`rail_sync::fx`). New
//! rates tell the window to read its reports again. Offline or failing,
//! nothing changes: a report over several currencies keeps to big blinds.

use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::commands::StoreState;

/// After start has settled.
const FIRST: Duration = Duration::from_secs(30);
/// The ECB publishes once a business day, around 16:00 CET.
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// After a failure.
const RETRY: Duration = Duration::from_secs(30 * 60);

pub fn spawn<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST).await;
        loop {
            let wait = match refresh(&app).await {
                Ok(0) => EVERY,
                Ok(written) => {
                    log::info!("fx: {written} exchange rates kept");
                    if let Err(error) = app.emit(crate::stats::CHANGED_EVENT, ()) {
                        log::debug!("{}: {error}", crate::stats::CHANGED_EVENT);
                    }
                    EVERY
                }
                Err(error) => {
                    log::info!("fx: {error}");
                    RETRY
                }
            };
            tokio::time::sleep(wait).await;
        }
    });
}

/// One look: every currency's missing rates. How many rows were written.
async fn refresh<R: Runtime>(app: &AppHandle<R>) -> Result<usize, String> {
    let (needs, writer) = {
        let Some(state) = app.try_state::<StoreState>() else {
            return Ok(0);
        };
        let Some(store) = state.store.as_ref() else {
            return Ok(0);
        };
        (
            store.reader().fx_needs().map_err(|e| e.to_string())?,
            store.writer().map_err(|e| e.to_string())?,
        )
    };
    let mut written = 0;
    let mut failed = None;
    for need in needs {
        match rail_sync::fx::fetch(&need.currency, &need.start).await {
            Ok(rates) if rates.is_empty() => {}
            Ok(rates) => {
                // The last stored day comes back again: count only news.
                let fresh = rates.iter().filter(|rate| rate.day > need.start).count();
                writer.put_fx_rates(rates).map_err(|e| e.to_string())?;
                written += fresh;
            }
            Err(error) => failed = Some(error),
        }
    }
    match failed {
        Some(error) if written == 0 => Err(error),
        _ => Ok(written),
    }
}
