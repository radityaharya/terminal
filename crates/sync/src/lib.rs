//! The desktop app's sync, settings and profiles, compiled for whoever isn't the desktop app. The
//! files are the desktop's own, so the two can't disagree about the vault or the settings.

#![allow(dead_code)]

use std::sync::{Mutex, MutexGuard};

#[path = "../../../src-tauri/src/config.rs"]
pub mod config;
#[path = "../../../src-tauri/src/theme.rs"]
pub mod theme;
#[path = "../../../src-tauri/src/web.rs"]
mod web;

#[path = "../../../src-tauri/src/sync"]
pub mod sync {
    #[path = "bucket.rs"]
    pub mod bucket;
    #[path = "code.rs"]
    mod code;
    #[path = "engine.rs"]
    mod engine;
    #[path = "engine_keys.rs"]
    mod engine_keys;
    #[path = "format.rs"]
    pub mod format;
    #[path = "keys.rs"]
    pub mod keys;
    #[path = "records.rs"]
    pub mod records;
    #[path = "secrets.rs"]
    pub mod secrets;
    #[path = "service.rs"]
    pub mod service;
    #[path = "state.rs"]
    pub mod state;
    #[path = "way.rs"]
    mod way;

    pub use code::Code;
    pub use records::rebase;
}

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

// The names those files know their neighbours by.
use terminal_ssh as ssh;

mod ai {
    pub use crate::config::base;
    pub const SERVICE: &str = "app.terminal";
}

mod launch {
    pub use crate::config::{Hop, MOST_HOPS, route};
}

/// Secrets go to whoever uses this crate, so the desktop's own store is never asked.
mod keyring {
    pub use keyring_core::mock::Store as Keyring;
}

mod runtime {
    use std::future::Future;
    use std::sync::LazyLock;

    static RUNTIME: LazyLock<tokio::runtime::Runtime> = LazyLock::new(|| tokio::runtime::Builder::new_multi_thread().worker_threads(1).enable_all().build().expect("a runtime"));

    pub fn block_on<F: Future>(future: F) -> F::Output {
        RUNTIME.block_on(future)
    }
}
