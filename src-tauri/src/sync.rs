//! What the interface may ask of sync. No secret goes out, except a passphrase that was just
//! made and the setup code, both only when the user asks.

use std::sync::Arc;

use tauri::async_runtime::spawn_blocking;
use tauri::{AppHandle, Emitter, State};
use terminal_backend::Backend;
use terminal_backend::sync::format::made_passphrase;
use terminal_backend::sync::records::Preview;
use terminal_backend::sync::service::{BucketKey, LocalKey, News, Service, SetupStep, SyncStatus, Trouble};
use terminal_backend::sync::setup::{self, SetupCode};

type Sync<'a> = State<'a, Arc<Backend>>;

pub fn tell(app: &AppHandle) -> impl Fn(News) + Send + std::marker::Sync + use<> {
    let app = app.clone();
    move |news| {
        let _ = match news {
            News::Status(status) => app.emit("sync-status", status),
            News::Settings(current) => app.emit("settings-changed", current),
        };
    }
}

/// The bucket and the keyring may both take their time.
async fn run<T: Send + 'static>(
    sync: Sync<'_>,
    run: impl FnOnce(&Service) -> Result<T, Trouble> + Send + 'static,
) -> Result<T, Trouble> {
    let sync = sync.sync.clone();
    spawn_blocking(move || run(&sync)).await.map_err(|_| Trouble::from("Sync stopped unexpectedly.".to_string()))?
}

#[tauri::command]
pub fn sync_status(sync: Sync) -> SyncStatus {
    sync.sync.status()
}

#[tauri::command]
pub fn sync_now(sync: Sync) {
    sync.sync.sync_soon();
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

#[tauri::command]
pub async fn sync_setup_code(sync: Sync<'_>) -> Result<SetupCode, Trouble> {
    run(sync, setup::setup_code).await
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
