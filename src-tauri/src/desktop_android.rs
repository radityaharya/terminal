//! What Android provides, under the same names as `desktop.rs` provides what a desktop does.

use tauri::AppHandle;
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;

/// The web view follows the system's setting by itself.
pub fn prefers_dark() -> bool {
    true
}

/// Android has no list of fonts to ask for. The app brings its own.
#[tauri::command]
pub fn monospace_fonts() -> Vec<String> {
    vec!["monospace".into()]
}

#[tauri::command]
pub fn read_clipboard(app: AppHandle) -> Result<String, String> {
    // An empty clipboard is an error here, and nothing to say to the user.
    Ok(app.clipboard().read_text().unwrap_or_default())
}

#[tauri::command]
pub fn write_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|error| format!("Couldn’t copy: {error}"))
}

#[tauri::command]
pub fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    // Links come from program output, so only these kinds are passed on.
    if !["http://", "https://", "mailto:"].iter().any(|start| url.starts_with(start)) {
        return Err("Only web and mail links can be opened.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|error| format!("Couldn’t open the link: {error}"))
}

#[tauri::command]
pub fn choose_folder(start: String) -> Option<String> {
    let _ = start;
    None
}

#[tauri::command]
pub fn double_click_time() -> u32 {
    400
}
