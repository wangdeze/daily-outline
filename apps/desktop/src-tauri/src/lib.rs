use std::process::Command;

mod local_api;
mod quick_capture;
mod tray;

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("mailto:"))
    {
        return Err("Unsupported URL scheme".to_string());
    }

    #[cfg(target_os = "linux")]
    let spawn_res = Command::new("xdg-open").arg(trimmed).spawn();

    #[cfg(target_os = "macos")]
    let spawn_res = Command::new("open").arg(trimmed).spawn();

    #[cfg(target_os = "windows")]
    let spawn_res = Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", trimmed])
        .spawn();

    spawn_res.map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
fn window_minimize(window: tauri::Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::Window) -> Result<bool, String> {
    let currently_max = window.is_maximized().map_err(|e| e.to_string())?;
    if currently_max {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn window_is_maximized(window: tauri::Window) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_close(window: tauri::Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
fn window_start_dragging(window: tauri::Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    quick_capture::install(tauri::Builder::default())
        .manage(local_api::LocalApi::default())
        .manage(tray::TrayState::default())
        .on_window_event(tray::on_window_event)
        .invoke_handler(tauri::generate_handler![
            tray::enable_close_handler,
            tray::hide_to_tray,
            tray::quit_app,
            quick_capture::take_quick_capture_request,
            quick_capture::quick_capture_shortcut_status,
            local_api::configure_local_api,
            local_api::local_api_reply,
            open_external_url,
            window_minimize,
            window_toggle_maximize,
            window_is_maximized,
            window_close,
            window_start_dragging
        ])
        .run(tauri::generate_context!())
        .expect("error while running Daily Outline");
}
