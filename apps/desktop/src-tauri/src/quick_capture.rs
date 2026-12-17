use std::{
    env,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

use serde::Serialize;
use tauri::{AppHandle, Builder, Manager, State, Wry};
use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut, ShortcutState};

const CAPTURE_ARG: &str = "--quick-capture";
const CAPTURE_EVENT_JS: &str =
    "window.dispatchEvent(new CustomEvent('daily-outline:quick-capture'));";

#[cfg(target_os = "macos")]
const ACCELERATOR: &str = "Cmd+Option+N";
#[cfg(not(target_os = "macos"))]
const ACCELERATOR: &str = "Ctrl+Alt+N";

pub(super) struct QuickCaptureState {
    pending: AtomicBool,
    shortcut_status: Mutex<ShortcutStatus>,
}

#[derive(Clone, Copy, Serialize)]
pub(super) struct ShortcutStatus {
    accelerator: &'static str,
    registered: bool,
    reason: Option<&'static str>,
}

fn shortcut_status(reason: Option<&'static str>) -> ShortcutStatus {
    ShortcutStatus {
        accelerator: ACCELERATOR,
        registered: reason.is_none(),
        reason,
    }
}

#[tauri::command]
pub(super) fn take_quick_capture_request(state: State<'_, QuickCaptureState>) -> bool {
    state.pending.swap(false, Ordering::AcqRel)
}

#[tauri::command]
pub(super) fn quick_capture_shortcut_status(state: State<'_, QuickCaptureState>) -> ShortcutStatus {
    *state.shortcut_status.lock().expect("shortcut status lock")
}

pub(super) fn install(builder: Builder<Wry>) -> Builder<Wry> {
    let launch_capture = env::args_os().skip(1).any(|arg| arg == CAPTURE_ARG);

    builder
        .manage(QuickCaptureState {
            pending: AtomicBool::new(launch_capture),
            shortcut_status: Mutex::new(shortcut_status(Some("unavailable"))),
        })
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            let capture = args.iter().skip(1).any(|arg| arg == CAPTURE_ARG);
            show_main_window(app, capture);
        }))
        .setup(move |app| {
            crate::tray::setup(app.handle());
            let reason = if is_wayland_session() {
                Some("wayland")
            } else if let Err(error) = register_shortcut(app.handle()) {
                eprintln!("Daily Outline could not register {ACCELERATOR}: {error}");
                Some("unavailable")
            } else {
                None
            };

            let state = app.state::<QuickCaptureState>();
            *state.shortcut_status.lock().expect("shortcut status lock") = shortcut_status(reason);

            if launch_capture {
                show_main_window(app.handle(), false);
            }
            Ok(())
        })
}

fn is_wayland_session() -> bool {
    if !cfg!(target_os = "linux") {
        return false;
    }

    match env::var("XDG_SESSION_TYPE").as_deref() {
        Ok("wayland") => true,
        Ok("x11") => false,
        _ => env::var_os("WAYLAND_DISPLAY").is_some_and(|display| !display.is_empty()),
    }
}

fn register_shortcut(app: &AppHandle) -> Result<(), String> {
    let primary_modifier = if cfg!(target_os = "macos") {
        Modifiers::META
    } else {
        Modifiers::CONTROL
    };
    let shortcut = Shortcut::new(Some(primary_modifier | Modifiers::ALT), Code::KeyN);

    // Initialize with AppHandle::plugin so registration failures leave the app usable.
    let plugin = tauri_plugin_global_shortcut::Builder::new()
        .with_shortcut(shortcut)
        .map_err(|error| error.to_string())?
        .with_handler(|app, _, event| {
            if event.state == ShortcutState::Pressed {
                show_main_window(app, true);
            }
        })
        .build();

    app.plugin(plugin).map_err(|error| error.to_string())
}

pub(super) fn show_main_window(app: &AppHandle, capture: bool) {
    if capture {
        // The page may still be loading, so keep the request until it is consumed.
        app.state::<QuickCaptureState>()
            .pending
            .store(true, Ordering::Release);
    }

    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();

            if capture {
                if let Err(error) = window.eval(CAPTURE_EVENT_JS) {
                    eprintln!("Daily Outline could not notify the quick capture window: {error}");
                }
            }
        }
    }) {
        eprintln!("Daily Outline could not activate the quick capture window: {error}");
    }
}
