//! Picking a theme file to import or export.

use std::path::PathBuf;
#[cfg(not(target_os = "android"))]
use std::cell::{Cell, RefCell};
#[cfg(not(target_os = "android"))]
use std::rc::Rc;

#[cfg(not(target_os = "android"))]
use gtk::prelude::*;
#[cfg(not(target_os = "android"))]
use gtk::{FileChooserAction, FileChooserNative, FileFilter, ResponseType};
use tauri::{AppHandle, WebviewWindow};

#[cfg(not(target_os = "android"))]
use crate::desktop::on_main;
use terminal_backend::theme::{Theme, file_name, read, write};

#[cfg(target_os = "android")]
async fn choose(_: &AppHandle, _: WebviewWindow, _: Option<String>) -> Result<Option<PathBuf>, String> {
    Err("Theme files can’t be picked on Android yet.".into())
}

/// Asks for a file. None means the user changed their mind.
#[cfg(not(target_os = "android"))]
async fn choose(
    app: &AppHandle,
    window: WebviewWindow,
    save_as: Option<String>,
) -> Result<Option<PathBuf>, String> {
    on_main(app, move |sender| {
        let (title, action, accept) = match save_as {
            Some(_) => ("Export theme", FileChooserAction::Save, "Export"),
            None => ("Import theme", FileChooserAction::Open, "Import"),
        };
        let parent = window.gtk_window().ok();
        let dialog =
            FileChooserNative::new(Some(title), parent.as_ref(), action, Some(accept), Some("Cancel"));
        dialog.set_modal(true);
        let filter = FileFilter::new();
        filter.set_name(Some("Themes"));
        filter.add_pattern("*.json");
        dialog.add_filter(filter);
        if let Some(name) = save_as {
            dialog.set_do_overwrite_confirmation(true);
            dialog.set_current_name(&name);
        }
        // Nothing else holds the dialog, so it holds itself until it is answered.
        let held = Rc::new(RefCell::new(Some(dialog.clone())));
        let sender = Cell::new(Some(sender));
        dialog.connect_response(move |dialog, response| {
            let path = (response == ResponseType::Accept).then(|| dialog.filename()).flatten();
            if let Some(sender) = sender.take() {
                let _ = sender.send(path);
            }
            held.take();
        });
        dialog.show();
    })
    .await
}

/// The theme in a file the user picks. It has no id yet, and nothing is saved here.
#[tauri::command]
pub async fn import_theme(app: AppHandle, window: WebviewWindow) -> Result<Option<Theme>, String> {
    choose(&app, window, None).await?.map(|path| read(&path)).transpose()
}

/// False when the user changed their mind.
#[tauri::command]
pub async fn export_theme(app: AppHandle, window: WebviewWindow, theme: Theme) -> Result<bool, String> {
    let Some(path) = choose(&app, window, Some(file_name(&theme.name))).await? else {
        return Ok(false);
    };
    write(&path, &theme)?;
    Ok(true)
}
