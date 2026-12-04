//! Test helpers for driving the window's commands through Tauri's mock
//! runtime: a call as the window makes it, its JSON answer, and a solve
//! job's progress and done events. Shared by the `commands` tests of
//! `nodelock_solve` and `multiway_solve`.

use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;

use serde_json::Value;
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response};
use tauri::webview::InvokeRequest;
use tauri::{Listener, WebviewWindow};

/// How long a test waits for a job's next event.
pub const WAIT: Duration = Duration::from_secs(120);

/// `cmd` with `args`, invoked as the window invokes it.
pub fn invoke(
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

/// A command's JSON answer.
pub fn json_of(body: InvokeResponseBody) -> Value {
    body.deserialize::<Value>().expect("a JSON answer")
}

/// Every job's `progress` and `done` events, as `(done, payload)`.
pub fn job_events(
    app: &impl Listener<MockRuntime>,
    progress: &str,
    done: &str,
) -> Receiver<(bool, Value)> {
    let (tx, events) = channel::<(bool, Value)>();
    for (name, is_done) in [(progress, false), (done, true)] {
        let tx = tx.clone();
        app.listen_any(name, move |event| {
            let payload = serde_json::from_str(event.payload()).expect("an event's JSON");
            let _ = tx.send((is_done, payload));
        });
    }
    events
}

/// The job's events up to and including its end: (progress, done).
pub fn events_of(events: &Receiver<(bool, Value)>, id: &str) -> (Vec<Value>, Value) {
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
