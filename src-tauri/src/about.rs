//! What this copy is and what it runs on.

#[cfg(not(target_os = "android"))]
use gtk::gio::{self, prelude::*};
#[cfg(not(target_os = "android"))]
use tauri::AppHandle;
use std::sync::Arc;
use tauri::State;
use terminal_backend::Backend;
use terminal_backend::about::{self, About};

#[cfg(not(target_os = "android"))]
use crate::desktop::on_main;

#[tauri::command]
pub fn about(backend: State<Arc<Backend>>) -> About {
    About { web_kit: tauri::webview_version().unwrap_or_default(), ..about::about(&backend.folders.config) }
}

#[cfg(target_os = "android")]
#[tauri::command]
pub fn open_settings_folder() -> Result<(), String> {
    Err("Android keeps the settings out of reach of other apps.".into())
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
pub async fn open_settings_folder(app: AppHandle, backend: State<'_, Arc<Backend>>) -> Result<(), String> {
    let folder = backend.folders.config.clone();
    on_main(&app, move |sender| {
        let opened = gio::AppInfo::launch_default_for_uri(&gio::File::for_path(folder).uri(), gio::AppLaunchContext::NONE);
        let _ = sender.send(opened.map_err(|error| format!("Couldn’t open the folder: {error}")));
    })
    .await?
}
