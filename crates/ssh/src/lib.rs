//! SSH in this process, so that nothing has to be installed beside the app. `~/.ssh/config`, keys,
//! the agent and `known_hosts` are read as OpenSSH reads them.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Mutex, MutexGuard, OnceLock};

mod auth;
mod client;
pub mod config;
mod exec;
mod forward;
mod kerberos;
pub mod known;
mod x11;

pub use client::{Client, Error, Found, connect, look_up};
pub use exec::{Child, Exec, LOST, Status};

static HOME: OnceLock<PathBuf> = OnceLock::new();

/// Android has no home folder for an app to find, so it is told one.
pub fn set_home(folder: PathBuf) {
    let _ = HOME.set(folder);
}

pub fn home() -> PathBuf {
    HOME.get().cloned().or_else(std::env::home_dir).unwrap_or_else(|| PathBuf::from("/"))
}

pub fn expand_home(path: &str) -> PathBuf {
    match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => home().join(rest.trim_start_matches('/')),
        _ => Path::new(path).to_path_buf(),
    }
}

pub(crate) fn local_user() -> Option<String> {
    // Android names each app's user itself, which no server knows.
    if cfg!(target_os = "android") {
        return None;
    }
    let user = nix::unistd::User::from_uid(nix::unistd::Uid::current()).ok().flatten();
    user.map(|user| user.name)
}

/// What runs the commands that the config names.
pub(crate) fn shell() -> std::ffi::OsString {
    let own = std::env::var_os("SHELL").filter(|shell| !shell.is_empty());
    own.unwrap_or_else(|| if cfg!(target_os = "android") { "/system/bin/sh".into() } else { "/bin/sh".into() })
}

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A server as a profile names it.
#[derive(Clone, Debug, Default)]
pub struct Hop {
    /// A host name or an alias from the ssh config.
    pub host: String,
    pub user: String,
    pub port: Option<u16>,
    pub identity_files: Vec<String>,
}

/// Where this computer keeps what ssh reads.
#[derive(Clone, Debug)]
pub struct Env {
    /// `~/.ssh`
    pub folder: PathBuf,
    pub config: PathBuf,
    pub system_config: Option<PathBuf>,
    pub system_known_hosts: Option<PathBuf>,
    pub agent: Option<PathBuf>,
    /// Where windows are shown, as `DISPLAY` names it.
    pub display: Option<String>,
    /// Seconds between signs of life, where the config sets none.
    pub alive_interval: Option<u64>,
}

impl Env {
    pub fn of_this_user() -> Self {
        let folder = home().join(".ssh");
        Self {
            config: folder.join("config"),
            folder,
            system_config: Some("/etc/ssh/ssh_config".into()),
            system_known_hosts: Some("/etc/ssh/ssh_known_hosts".into()),
            agent: std::env::var_os("SSH_AUTH_SOCK").filter(|path| !path.is_empty()).map(PathBuf::from),
            display: std::env::var("DISPLAY").ok().filter(|display| !display.is_empty()),
            alive_interval: None,
        }
    }
}

pub type Answer<'a> = Pin<Box<dyn Future<Output = Option<String>> + Send + 'a>>;

/// Whoever is logging in: where messages go and questions are asked.
pub trait Front: Send + Sync {
    fn say(&self, text: &str);
    /// `None` when the user gave up.
    fn ask<'a>(&'a self, question: &'a str, echo: bool) -> Answer<'a>;
    /// The jump host with this number let the login in.
    fn hop_connected(&self, _index: usize) {}
}
