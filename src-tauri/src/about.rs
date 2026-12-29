//! What this copy is and what it runs on.

use gtk::gio::prelude::*;
use gtk::{gio, glib};
use serde::Serialize;
use tauri::{AppHandle, Manager};
use ts_rs::TS;

use crate::desktop::on_main;

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct About {
    version: String,
    /// Such as “Ubuntu 24.04 LTS”.
    system: String,
    /// The desktop and how windows are drawn on it, such as “GNOME, wayland”.
    desktop: String,
    web_kit: String,
    settings_folder: String,
}

#[tauri::command]
pub fn about(app: AppHandle) -> About {
    let desktop = ["XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE"].map(|name| std::env::var(name).unwrap_or_default());
    About {
        version: env!("CARGO_PKG_VERSION").into(),
        system: glib::os_info("PRETTY_NAME").map(Into::into).unwrap_or_else(|| "Linux".into()),
        desktop: desktop.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(", "),
        web_kit: tauri::webview_version().unwrap_or_default(),
        settings_folder: app.path().app_config_dir().map(|path| path.display().to_string()).unwrap_or_default(),
    }
}

#[tauri::command]
pub async fn open_settings_folder(app: AppHandle) -> Result<(), String> {
    let folder = app.path().app_config_dir().map_err(|error| error.to_string())?;
    on_main(&app, move |sender| {
        let opened = gio::AppInfo::launch_default_for_uri(&gio::File::for_path(folder).uri(), gio::AppLaunchContext::NONE);
        let _ = sender.send(opened.map_err(|error| format!("Couldn’t open the folder: {error}")));
    })
    .await?
}
