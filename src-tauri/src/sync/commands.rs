//! What the interface may ask of sync. No secret goes out, except a passphrase that was just
//! made and the setup code, both only when the user asks.

use std::sync::Arc;

use qrcode::{EcLevel, QrCode};
use serde::Serialize;
use tauri::async_runtime::spawn_blocking;
use tauri::{AppHandle, Emitter, State};
use ts_rs::TS;

use super::bucket::Bucket;
use super::format::made_passphrase;
use super::records::Preview;
use super::secrets::System;
use super::service::{BucketKey, LocalKey, News, Parts, Service, SetupStep, SyncStatus, Trouble};
use crate::config::{Saved, home};

type Sync<'a> = State<'a, Arc<Service>>;

/// Where everything is in the bucket. Only a test build can be told another place.
fn prefix() -> String {
    #[cfg(debug_assertions)]
    if let Ok(prefix) = std::env::var("TERMINAL_SYNC_TEST_PREFIX") {
        assert!(prefix.starts_with("test-") && prefix.ends_with('/'), "a test has its own folder");
        return prefix;
    }
    "v1/".into()
}

pub fn start(app: &AppHandle, saved: Arc<Saved>) -> Arc<Service> {
    let app = app.clone();
    let service = Arc::new(Service::new(Parts {
        saved,
        secrets: Box::new(System),
        connect: Box::new(|credentials| Ok(Arc::new(Bucket::new(credentials)?))),
        prefix: prefix(),
        home: home(),
        tell: Box::new(move |news| {
            let _ = match news {
                News::Status(status) => app.emit("sync-status", status),
                News::Settings(current) => app.emit("settings-changed", current),
            };
        }),
    }));
    let runner = service.clone();
    std::thread::spawn(move || runner.keep_going());
    service
}

/// The bucket and the keyring may both take their time.
async fn run<T: Send + 'static>(
    sync: Sync<'_>,
    run: impl FnOnce(&Service) -> Result<T, Trouble> + Send + 'static,
) -> Result<T, Trouble> {
    let sync = sync.inner().clone();
    spawn_blocking(move || run(&sync)).await.map_err(|_| Trouble::from("Sync stopped unexpectedly.".to_string()))?
}

#[tauri::command]
pub fn sync_status(sync: Sync) -> SyncStatus {
    sync.status()
}

#[tauri::command]
pub fn sync_now(sync: Sync) {
    sync.sync_soon();
}

#[tauri::command]
pub async fn sync_connect(sync: Sync<'_>, address: String, token: String) -> Result<SetupStep, Trouble> {
    run(sync, move |sync| sync.connect(&address, &token)).await
}

#[tauri::command]
pub async fn sync_connect_with_code(sync: Sync<'_>, code: String) -> Result<SetupStep, Trouble> {
    run(sync, move |sync| sync.connect_with_code(&code)).await
}

#[tauri::command]
pub async fn sync_connect_again(sync: Sync<'_>) -> Result<SetupStep, Trouble> {
    run(sync, Service::connect_again).await
}

#[tauri::command]
pub fn sync_made_passphrase() -> String {
    made_passphrase()
}

#[tauri::command]
pub async fn sync_unlock(sync: Sync<'_>, passphrase: String) -> Result<Preview, Trouble> {
    run(sync, move |sync| sync.unlock(&passphrase)).await
}

#[tauri::command]
pub async fn sync_confirm(sync: Sync<'_>) -> Result<SetupStep, Trouble> {
    run(sync, Service::confirm).await
}

#[tauri::command]
pub async fn sync_cancel(sync: Sync<'_>) -> Result<(), Trouble> {
    run(sync, |sync| {
        sync.cancel_setup();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn sync_replace_token(sync: Sync<'_>, token: String) -> Result<(), Trouble> {
    run(sync, move |sync| sync.replace_token(&token)).await
}

#[tauri::command]
pub async fn sync_change_passphrase(sync: Sync<'_>, passphrase: String) -> Result<(), Trouble> {
    run(sync, move |sync| sync.change_passphrase(&passphrase)).await
}

#[derive(Debug, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct SetupCode {
    text: String,
    /// The QR code's dark squares as an SVG path, and how many there are in a row.
    path: String,
    size: usize,
}

fn drawn(text: &str) -> Option<(String, usize)> {
    let code = QrCode::with_error_correction_level(text, EcLevel::M).ok()?;
    let size = code.width();
    let dark = code.to_colors().into_iter().enumerate().filter(|(_, color)| *color == qrcode::Color::Dark);
    let path = dark.map(|(at, _)| format!("M{} {}h1v1h-1z", at % size, at / size)).collect();
    Some((path, size))
}

#[tauri::command]
pub async fn sync_setup_code(sync: Sync<'_>) -> Result<SetupCode, Trouble> {
    run(sync, |sync| {
        let text = sync.setup_code()?;
        let (path, size) = drawn(&text).ok_or_else(|| "The setup code is too long for a QR code.".to_string())?;
        Ok(SetupCode { text: text.to_string(), path, size })
    })
    .await
}

#[tauri::command]
pub async fn sync_turn_off(sync: Sync<'_>) -> Result<(), Trouble> {
    run(sync, Service::turn_off).await
}

#[tauri::command]
pub async fn sync_start_over(sync: Sync<'_>, passphrase: String) -> Result<(), Trouble> {
    run(sync, move |sync| sync.start_over(&passphrase)).await
}

#[tauri::command]
pub async fn sync_choose_keys(sync: Sync<'_>, on: bool) -> Result<(), Trouble> {
    run(sync, move |sync| sync.choose_keys(on)).await
}

#[tauri::command]
pub async fn sync_choose_key(sync: Sync<'_>, fingerprint: String, on: bool) -> Result<(), Trouble> {
    run(sync, move |sync| sync.choose_key(&fingerprint, on)).await
}

#[tauri::command]
pub async fn sync_choose_ai_key(sync: Sync<'_>, on: bool) -> Result<(), Trouble> {
    run(sync, move |sync| sync.choose_ai_key(on)).await
}

#[tauri::command]
pub async fn sync_local_keys(sync: Sync<'_>) -> Result<Vec<LocalKey>, Trouble> {
    run(sync, |sync| Ok(sync.local_keys())).await
}

#[tauri::command]
pub async fn sync_bucket_keys(sync: Sync<'_>) -> Result<Vec<BucketKey>, Trouble> {
    run(sync, Service::bucket_keys).await
}

#[tauri::command]
pub async fn sync_save_key(sync: Sync<'_>, fingerprint: String) -> Result<String, Trouble> {
    run(sync, move |sync| sync.save_key(&fingerprint)).await
}
