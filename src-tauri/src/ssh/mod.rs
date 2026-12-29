//! SSH in this process, so that nothing has to be installed beside the app. `~/.ssh/config`, keys,
//! the agent and `known_hosts` are read as OpenSSH reads them.

use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;

mod auth;
mod client;
pub mod config;
mod exec;
pub mod known;
pub mod terminal;

pub use client::{Client, Error, Found, connect, look_up};
pub use exec::{Child, Exec, LOST};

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
    pub system_known_hosts: Option<PathBuf>,
    pub agent: Option<PathBuf>,
}

impl Env {
    pub fn of_this_user() -> Self {
        let folder = crate::config::home().join(".ssh");
        Self {
            config: folder.join("config"),
            folder,
            system_known_hosts: Some("/etc/ssh/ssh_known_hosts".into()),
            agent: std::env::var_os("SSH_AUTH_SOCK").filter(|path| !path.is_empty()).map(PathBuf::from),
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

#[cfg(test)]
pub(crate) mod tests;
