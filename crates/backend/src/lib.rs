//! All that the desktop apps do besides drawing: shells, servers, files, Docker, sync and settings.
//! Nothing here knows of a window.

pub mod about;
pub mod agent;
pub mod ai;
pub mod config;
pub mod docker;
pub mod files;
pub mod keyring;
pub mod launch;
pub mod listing;
pub mod marks;
pub mod monitor;
pub mod pane;
pub mod ports;
pub mod runtime;
pub mod session;
pub mod sftp;
pub mod share;
pub mod snapshot;
pub mod ssh;
pub mod start;
pub mod sudo;
pub mod sync;
pub mod tabby;
pub mod theme;
pub mod updates;
pub mod web;
pub mod zellij;

use std::collections::HashMap;
use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};

use zeroize::Zeroizing;

use config::{Current, Saved, SavedTabs, Settings, Store, Window};
use session::{Session, Size, Stamp};
use share::Shares;
use start::{CommandLine, Imported, Startup};
use sudo::Asking;
use sync::service::{News, Service};
use theme::Theme;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// Where an app keeps its things. Two apps must never share the data folder: each clears what the last one left there.
pub struct Folders {
    pub config: PathBuf,
    pub data: PathBuf,
    /// For sockets; the system's own folder for them when missing.
    pub sockets: Option<PathBuf>,
    /// Where the user's other apps keep their settings.
    pub others: Option<PathBuf>,
}

pub struct Backend {
    pub saved: Arc<Saved>,
    pub sessions: Mutex<HashMap<String, Session>>,
    pub shells: PathBuf,
    pub opened_with: Mutex<Option<CommandLine>>,
    pub agents: agent::Agents,
    pub snapshots: snapshot::Snapshots,
    pub replies: ai::Replies,
    pub updates: updates::Updates,
    pub follows: docker::Follows,
    pub shares: Arc<Shares>,
    pub monitor: monitor::Monitor,
    pub server_files: sftp::ServerFiles,
    pub listings: listing::Listings,
    pub sync: Arc<Service>,
    pub folders: Folders,
}

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Why the settings couldn't be changed, for the user.
struct Unsaved(String);

impl From<io::Error> for Unsaved {
    fn from(error: io::Error) -> Self {
        Self(format!("Couldn’t save settings: {error}"))
    }
}

impl Backend {
    /// `tell` hears what sync has changed.
    pub fn new(folders: Folders, opened_with: Option<CommandLine>, tell: impl Fn(News) + Send + Sync + 'static) -> io::Result<Self> {
        let saved = Arc::new(Saved::new(Store::new(folders.config.clone())?));
        let shares = folders.sockets.clone().map_or_else(Shares::new, |folder| Shares::inside(Some(folder.into())));
        Ok(Self {
            shells: launch::install_shell_integration(&folders.data)?,
            sessions: Mutex::default(),
            opened_with: Mutex::new(opened_with),
            agents: agent::Agents::default(),
            snapshots: snapshot::Snapshots::new(folders.data.join("undo")),
            replies: ai::Replies::default(),
            updates: updates::Updates::new(),
            follows: docker::Follows::default(),
            shares: Arc::new(shares),
            monitor: monitor::Monitor::default(),
            server_files: sftp::ServerFiles::default(),
            listings: listing::Listings::default(),
            sync: sync::setup::start(saved.clone(), tell),
            saved,
            folders,
        })
    }

    pub fn sessions(&self) -> MutexGuard<'_, HashMap<String, Session>> {
        guard(&self.sessions)
    }

    pub fn window(&self) -> Window {
        self.saved.store.window()
    }

    pub fn settings_file(&self) -> PathBuf {
        self.folders.config.join("settings.json")
    }

    fn tabby(&self) -> Option<PathBuf> {
        Some(self.folders.others.as_ref()?.join("tabby/config.yaml"))
    }

    pub fn startup(&self, system_dark: bool) -> Startup {
        let (current, loaded) = self.saved.load();
        if self.sync.begin(loaded.found) {
            let sync = self.sync.clone();
            // The keyring may be slow, and the window doesn't wait for it.
            std::thread::spawn(move || sync.recover());
        }
        Startup {
            current,
            default_theme: Theme::default_theme(),
            more_themes: vec![Theme::slate()],
            tabs: self.saved.store.tabs(),
            first_run: loaded.first_run,
            set_aside: loaded.set_aside.map(|path| path.display().to_string()),
            tabby_found: self.tabby().is_some_and(|path| path.is_file()),
            home: config::home().display().to_string(),
            system_dark,
            local_shells: cfg!(not(target_os = "android")),
            opened_with: guard(&self.opened_with).take(),
        }
    }

    /// Input for a pane. A `reply` is what the terminal answers by itself.
    pub fn write(&self, pane: &str, data: &[u8], reply: bool) -> Result<(), String> {
        let sessions = self.sessions();
        let session = sessions.get(pane).ok_or("This session has ended.")?;
        if reply {
            session.reply(data);
        } else {
            session.write(data);
        }
        Ok(())
    }

    pub fn stamp(&self, pane: &str) -> Option<Stamp> {
        self.sessions().get(pane).map(Session::stamp)
    }

    /// Writes only while the pane is what it was at the stamp; false means it isn't.
    pub fn write_if_same(&self, pane: &str, text: &str, stamp: Option<&Stamp>) -> bool {
        self.sessions().get(pane).is_some_and(|session| session.write_if_same(text.as_bytes(), stamp))
    }

    fn asking(&self, pane: &str) -> Option<Asking> {
        self.sessions().get(pane)?.asking.clone()
    }

    /// Answers sudo's prompt with the saved password; false means it isn't waiting for that any more.
    pub fn fill_sudo_password(&self, pane: &str, number: u32) -> Result<bool, String> {
        let Some(asking) = self.asking(pane) else { return Ok(false) };
        let Some(password) = asking.password(number)? else { return Ok(false) };
        Ok(self.sessions().get(pane).is_some_and(|session| session.fill(number, &password)))
    }

    /// Saves the password sudo is asking for. An empty one removes it.
    pub fn save_sudo_password(&self, pane: &str, number: u32, password: String) -> Result<bool, String> {
        let password = Zeroizing::new(password);
        self.asking(pane).map_or(Ok(false), |asking| asking.save(number, &password))
    }

    pub fn acknowledge(&self, pane: &str, bytes: usize) {
        if let Some(session) = self.sessions().get(pane) {
            session.acknowledge(bytes);
        }
    }

    pub fn resize(&self, pane: &str, size: Size) -> Result<(), String> {
        match self.sessions().get(pane) {
            Some(session) => session.resize(size).map_err(|error| error.to_string()),
            None => Ok(()),
        }
    }

    pub fn close(&self, pane: &str) {
        self.sessions().remove(pane);
    }

    /// Of these panes, the ones running something in front of their shell, each with the program's name.
    pub fn busy(&self, panes: Vec<String>) -> Vec<(String, String)> {
        let sessions = self.sessions();
        let busy = |pane: String| sessions.get(&pane)?.program_in_front().map(|program| (pane, program));
        panes.into_iter().filter_map(busy).collect()
    }

    /// The directory the shell is in now, even without shell integration.
    pub fn directory(&self, pane: &str) -> Option<String> {
        Some(self.sessions().get(pane)?.working_directory()?.display().to_string())
    }

    /// Which of the names in a pane's output are files here, from the folder its shell is in.
    pub fn find_files(&self, pane: &str, folder: Option<PathBuf>, paths: &[String]) -> Vec<Option<String>> {
        let front = self.sessions().get(pane).and_then(Session::name_in_front);
        files::find(front.as_deref(), folder.as_deref(), paths)
    }

    /// Only what differs between `before` and `after` is changed. A sync may have brought in
    /// other things that the interface didn't have yet.
    pub fn save_settings(&self, before: &Settings, after: &Settings) -> Result<Current, String> {
        self.change(|now| Ok(sync::rebase(now, before, after)))
    }

    fn change(&self, change: impl FnOnce(&Settings) -> Result<Settings, Unsaved>) -> Result<Current, String> {
        let mut old = Settings::default();
        let saved = self.saved.update(|now| {
            old.clone_from(now);
            change(now)
        });
        let current = saved.map_err(|error| error.0)?;
        self.sync.changed(&old, &current.settings);
        Ok(current)
    }

    pub fn save_tabs(&self, tabs: &SavedTabs) -> Result<(), String> {
        self.saved.store.save_tabs(tabs).map_err(|error| format!("Couldn’t save tabs: {error}"))
    }

    pub fn import_tabby(&self) -> Result<Imported, String> {
        let path = self.tabby().ok_or("There is no config folder.")?;
        let yaml = std::fs::read_to_string(&path).map_err(|error| format!("Couldn’t read {}: {error}", path.display()))?;
        let mut summary = None;
        let current = self.change(|now| {
            let mut settings = now.clone();
            summary = Some(tabby::import(&yaml, &mut settings).map_err(Unsaved)?);
            Ok(settings)
        })?;
        Ok(Imported { current, summary: summary.ok_or("Nothing was imported.")? })
    }

    /// Ends all that runs, before the app goes. With `again` the program then starts anew.
    pub fn quit(&self, window: &Window, again: bool) {
        if let Err(error) = self.saved.store.save_window(window) {
            eprintln!("Couldn’t save the window size: {error}");
        }
        self.sessions().clear();
        self.agents.end();
        self.snapshots.end();
        self.shares.end();
        if again && let Err(error) = self.updates.start_again() {
            eprintln!("Couldn’t start again: {error}");
        }
    }
}
