use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    menu::MenuBuilder,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, State, Window, WindowEvent,
};

use crate::quick_capture::show_main_window;

#[derive(Default)]
pub(super) struct TrayState {
    available: AtomicBool,
    listening: AtomicBool,
}

pub(super) fn setup(app: &AppHandle) {
    if let Err(error) = build_icon(app) {
        eprintln!("Daily Outline tray unavailable: {error}");
        return;
    }

    #[cfg(not(target_os = "linux"))]
    app.state::<TrayState>()
        .available
        .store(true, Ordering::Release);

    // AppIndicator can be constructed even if the desktop has no tray host.
    #[cfg(target_os = "linux")]
    {
        let connected = app.clone();
        let disconnected = app.clone();
        gio::bus_watch_name(
            gio::BusType::Session,
            "org.kde.StatusNotifierWatcher",
            gio::BusNameWatcherFlags::NONE,
            move |_, _, _| set_host_available(&connected, true),
            move |_, _| set_host_available(&disconnected, false),
        );
    }
}

#[cfg(target_os = "linux")]
fn set_host_available(app: &AppHandle, available: bool) {
    let was_available = app
        .state::<TrayState>()
        .available
        .swap(available, Ordering::AcqRel);
    if let Some(window) = app.get_webview_window("main") {
        if was_available && !available && matches!(window.is_visible(), Ok(false)) {
            show_main_window(app, false);
        }
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent('daily-outline:tray-status',{{detail:{available}}}))"
        ));
    }
}

fn build_icon(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let menu = MenuBuilder::new(app)
        .text("tray-open", "打开 Daily Outline")
        .text("tray-capture", "随手记")
        .separator()
        .text("tray-settings", "关闭设置")
        .text("tray-quit", "退出 Daily Outline")
        .build()?;
    let icon = app
        .default_window_icon()
        .ok_or("missing application icon")?;
    TrayIconBuilder::with_id("daily-outline")
        .icon(icon.clone())
        .tooltip("Daily Outline")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle(), false);
            }
        })
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray-open" => show_main_window(app, false),
            "tray-capture" => show_main_window(app, true),
            "tray-settings" => {
                show_main_window(app, false);
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window
                        .eval("window.dispatchEvent(new Event('daily-outline:close-settings'))");
                }
            }
            // An explicit quit must work even if the page is unresponsive.
            "tray-quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

// Both the custom X and OS actions such as Alt+F4 arrive here. Never intercept
// a close before the page has registered its handler.
pub(super) fn on_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if window.label() == "main"
            && window
                .state::<TrayState>()
                .listening
                .load(Ordering::Acquire)
        {
            if let Some(webview) = window.get_webview_window("main") {
                if webview
                    .eval("window.dispatchEvent(new Event('daily-outline:close-request'))")
                    .is_ok()
                {
                    api.prevent_close();
                }
            }
        }
    }
}

#[tauri::command]
pub(super) fn enable_close_handler(state: State<'_, TrayState>) -> bool {
    state.listening.store(true, Ordering::Release);
    state.available.load(Ordering::Acquire)
}

#[tauri::command]
pub(super) fn hide_to_tray(window: Window, state: State<'_, TrayState>) -> Result<(), String> {
    if state.available.load(Ordering::Acquire) && window.hide().is_ok() {
        return Ok(());
    }
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
pub(super) fn quit_app(app: AppHandle) {
    app.exit(0);
}
