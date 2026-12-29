//! Looks for a newer release on GitHub and installs it the way this copy was installed.

use std::fs;
use std::io;
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use reqwest::{Client, Response};
use serde::{Deserialize, Serialize};
use tauri::async_runtime::spawn_blocking;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use ts_rs::TS;

use crate::guard;
use crate::sync::format::sha256_hex;

const LATEST: &str = "https://api.github.com/repos/radityaharya/terminal/releases/latest";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const SILENCE_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_ANSWER: usize = 4 << 20;
const MAX_PACKAGE: usize = 200 << 20;
/// How pkexec says that nobody gave the password.
const DISMISSED: i32 = 126;

#[derive(Clone, Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    digest: Option<String>,
}

#[derive(Clone, Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    assets: Vec<Asset>,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Update {
    pub version: String,
    /// Where the release is described.
    pub page: String,
    /// Whether this copy can be replaced by the app itself.
    pub installable: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Way {
    Deb,
    Rpm,
    /// One program file in a folder of the user's.
    File,
}

impl Way {
    fn ending(self) -> &'static str {
        match self {
            Self::Deb => "_amd64.deb",
            Self::Rpm => ".x86_64.rpm",
            Self::File => "_amd64.tar.gz",
        }
    }
}

pub struct Updates {
    /// As it was at the start: once the file is replaced, the system calls this one deleted.
    program: Option<PathBuf>,
    found: Mutex<Option<Release>>,
    installing: tokio::sync::Mutex<()>,
}

impl Updates {
    pub fn new() -> Self {
        Self { program: std::env::current_exe().ok(), found: Mutex::default(), installing: Default::default() }
    }

    /// Starts the program again as soon as this one is gone, because two would become one.
    pub fn start_again(&self) -> io::Result<()> {
        let program = self.program.as_ref().ok_or(io::ErrorKind::NotFound)?;
        const WAIT: &str = "n=0; while kill -0 \"$1\" 2>/dev/null && [ $n -lt 100 ]; do sleep 0.1; n=$((n+1)); done; exec \"$0\"";
        Command::new("sh")
            .args(["-c", WAIT])
            .arg(program)
            .arg(std::process::id().to_string())
            .current_dir(crate::config::home())
            .stdin(Stdio::null())
            .process_group(0)
            .spawn()
            .map(drop)
    }
}

/// Only a test build can be told another place.
fn address() -> String {
    #[cfg(debug_assertions)]
    if let Ok(address) = std::env::var("TERMINAL_UPDATE_TEST_URL") {
        return address;
    }
    LATEST.into()
}

fn client() -> Result<Client, String> {
    crate::web::client()
        .https_only(address() == LATEST)
        .user_agent(concat!("terminal/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(SILENCE_TIMEOUT)
        .build()
        .map_err(|error| error.to_string())
}

async fn get(url: &str) -> Result<Response, String> {
    let answer = client()?.get(url).send().await.map_err(|_| "Couldn’t reach GitHub to look for updates.")?;
    if !answer.status().is_success() {
        return Err(format!("GitHub answered with {}. Try again later.", answer.status()));
    }
    Ok(answer)
}

async fn body(mut answer: Response, most: usize, mut told: impl FnMut(usize)) -> Result<Vec<u8>, String> {
    let mut all = Vec::new();
    while let Some(chunk) = answer.chunk().await.map_err(|_| "The connection to GitHub broke off.")? {
        if all.len() + chunk.len() > most {
            return Err("The answer from GitHub was too large.".into());
        }
        all.extend_from_slice(&chunk);
        told(all.len());
    }
    Ok(all)
}

/// Three numbers. Anything else is not a version to update to.
fn version(text: &str) -> Option<[u32; 3]> {
    let parts: Vec<u32> = text.strip_prefix('v').unwrap_or(text).split('.').map(|part| part.parse().ok()).collect::<Option<_>>()?;
    parts.try_into().ok()
}

fn is_newer(tag: &str) -> bool {
    version(tag) > version(env!("CARGO_PKG_VERSION"))
}

fn succeeds(program: &str, args: &[&str], path: &Path) -> bool {
    let mut command = Command::new(program);
    command.args(args).arg(path).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    command.status().is_ok_and(|status| status.success())
}

fn is_there(program: &str) -> bool {
    ["/usr/bin", "/bin", "/usr/local/bin"].iter().any(|folder| Path::new(folder).join(program).is_file())
}

/// None when the user has to do it, such as for a build in its source folder.
fn way(program: &Path) -> Option<Way> {
    if !cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        return None;
    }
    if program.starts_with("/usr") {
        if succeeds("dpkg-query", &["-S"], program) {
            return (is_there("pkexec") && is_there("apt-get")).then_some(Way::Deb);
        }
        return (succeeds("rpm", &["-qf"], program) && is_there("pkexec") && is_there("dnf")).then_some(Way::Rpm);
    }
    let folder = program.parent()?;
    let built = folder.parent().is_some_and(|parent| parent.join("CACHEDIR.TAG").exists());
    (!built && nix::unistd::access(folder, nix::unistd::AccessFlags::W_OK).is_ok()).then_some(Way::File)
}

/// The newer release, or null when this is the newest.
#[tauri::command]
pub async fn check_update(updates: State<'_, Updates>) -> Result<Option<Update>, String> {
    // A store updates an app on Android.
    if cfg!(target_os = "android") {
        return Ok(None);
    }
    let answer = body(get(&address()).await?, MAX_ANSWER, |_| {}).await?;
    let release: Release = serde_json::from_slice(&answer).map_err(|_| "GitHub’s answer couldn’t be read.")?;
    if !is_newer(&release.tag_name) {
        *guard(&updates.found) = None;
        return Ok(None);
    }
    let program = updates.program.clone();
    let way = spawn_blocking(move || way(&program?)).await.map_err(|error| error.to_string())?;
    let installable = way.is_some_and(|way| release.assets.iter().any(|asset| asset.name.ends_with(way.ending())));
    let update = Update { version: release.tag_name.trim_start_matches('v').into(), page: release.html_url.clone(), installable };
    *guard(&updates.found) = Some(release);
    Ok(Some(update))
}

/// Installs the release that was found last, and tells how much of it has arrived, from 0 to 1.
/// False when the user gave no password for it.
#[tauri::command]
pub async fn install_update(app: AppHandle, updates: State<'_, Updates>, progress: Channel<f64>) -> Result<bool, String> {
    let Ok(_only) = updates.installing.try_lock() else { return Err("The update is being installed already.".into()) };
    let release = guard(&updates.found).clone().ok_or("There is no update to install.")?;
    let program = updates.program.clone().ok_or("Terminal couldn’t find its own program file.")?;
    let at = program.clone();
    let way = spawn_blocking(move || way(&at)).await.map_err(|error| error.to_string())?.ok_or("This copy has to be updated by hand.")?;
    let asset = release.assets.iter().find(|asset| asset.name.ends_with(way.ending())).ok_or("This release has no package for this computer.")?;
    let expected = asset.digest.as_deref().and_then(|digest| digest.strip_prefix("sha256:")).ok_or("GitHub gave no checksum for this update, so it wasn’t installed.")?;
    let answer = get(&asset.browser_download_url).await?;
    let size = answer.content_length().unwrap_or(0).max(1) as f64;
    let mut last = 0.0;
    let package = body(answer, MAX_PACKAGE, |now| {
        let share = (now as f64 / size).min(1.0);
        if share - last >= 0.01 {
            last = share;
            let _ = progress.send(share);
        }
    })
    .await?;
    if sha256_hex(&package) != expected {
        return Err("The download doesn’t match its checksum, so it wasn’t installed.".into());
    }
    let version = release.tag_name.trim_start_matches('v').to_owned();
    let settings = app.path().app_config_dir().map_err(|error| error.to_string())?.join("settings.json");
    spawn_blocking(move || match way {
        Way::File => replace(&program, &package, &version, &settings).map(|()| true),
        Way::Deb | Way::Rpm => install_package(way, &package),
    })
    .await
    .map_err(|error| error.to_string())?
}

fn failed(error: impl std::fmt::Display) -> String {
    format!("Couldn’t install the update: {error}")
}

/// The system asks for the password itself.
fn install_package(way: Way, package: &[u8]) -> Result<bool, String> {
    let folder = tempfile::tempdir().map_err(failed)?;
    let (name, manager) = if way == Way::Deb { ("terminal.deb", "apt-get") } else { ("terminal.rpm", "dnf") };
    let file = folder.path().join(name);
    fs::write(&file, package).map_err(failed)?;
    let output = Command::new("pkexec").args([manager, "install", "-y"]).arg(&file).stdin(Stdio::null()).output().map_err(failed)?;
    if output.status.success() {
        return Ok(true);
    }
    if output.status.code() == Some(DISMISSED) {
        return Ok(false);
    }
    let said = String::from_utf8_lossy(&output.stderr);
    Err(failed(said.lines().rev().find(|line| !line.trim().is_empty()).unwrap_or("the package manager stopped.")))
}

/// Puts the new program in place of `program`. The old one stays beside it, with its settings, as `scripts/install` does it.
fn replace(program: &Path, package: &[u8], version: &str, settings: &Path) -> Result<(), String> {
    // In the same folder, so that the last step is a single rename.
    let folder = tempfile::Builder::new().prefix(".terminal-update-").tempdir_in(program.parent().ok_or_else(|| failed("it has no folder."))?).map_err(failed)?;
    let archive = folder.path().join("package.tar.gz");
    fs::write(&archive, package).map_err(failed)?;
    let unpacked = Command::new("tar").arg("-xzf").arg(&archive).arg("-C").arg(folder.path()).arg("usr/bin/terminal").stdin(Stdio::null()).output().map_err(failed)?;
    let new = folder.path().join("usr/bin/terminal");
    if !unpacked.status.success() || !fs::symlink_metadata(&new).is_ok_and(|new| new.is_file()) {
        return Err(failed("the package couldn’t be unpacked."));
    }
    // It must start on this computer before it takes the place of one that does.
    let output = Command::new(&new).arg("--version").stdin(Stdio::null()).output().map_err(failed)?;
    if String::from_utf8_lossy(&output.stdout).trim() != format!("terminal {version}") {
        return Err(failed("the new version doesn’t start on this computer. The one you have stays."));
    }
    let beside = |path: &Path, ending: &str| path.with_file_name(format!("{}{ending}", path.file_name().unwrap_or_default().to_string_lossy()));
    fs::copy(program, beside(program, ".previous")).map_err(failed)?;
    if settings.is_file() {
        fs::copy(settings, settings.with_file_name("settings.previous.json")).map_err(failed)?;
    }
    fs::rename(&new, program).map_err(failed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn only_a_higher_version_is_an_update() {
        assert!(is_newer("v999.0.0"));
        for tag in [concat!("v", env!("CARGO_PKG_VERSION")), "v0.0.9", "nightly", "v999", "v999.0.0-beta"] {
            assert!(!is_newer(tag), "{tag}");
        }
        assert!(version("v0.10.0") > version("0.9.9"));
    }

    #[test]
    fn a_build_in_its_source_folder_is_left_alone() {
        let folder = tempfile::tempdir().unwrap();
        let program = folder.path().join("release/terminal");
        fs::create_dir(folder.path().join("release")).unwrap();
        fs::write(&program, "").unwrap();
        assert_eq!(way(&program), Some(Way::File));
        fs::write(folder.path().join("CACHEDIR.TAG"), "").unwrap();
        assert_eq!(way(&program), None);
    }

    fn package(folder: &Path, says: &str) -> Vec<u8> {
        let bin = folder.join("usr/bin");
        fs::create_dir_all(&bin).unwrap();
        fs::write(bin.join("terminal"), format!("#!/bin/sh\necho '{says}'\n")).unwrap();
        fs::set_permissions(bin.join("terminal"), fs::Permissions::from_mode(0o755)).unwrap();
        let packed = Command::new("tar").arg("-czf").arg("-").arg("-C").arg(folder).arg("usr").output().unwrap();
        packed.stdout
    }

    #[test]
    fn a_program_is_replaced_only_by_one_that_starts() {
        let folder = tempfile::tempdir().unwrap();
        let (program, settings) = (folder.path().join("terminal-app"), folder.path().join("settings.json"));
        fs::write(&program, "old").unwrap();
        fs::write(&settings, "{}").unwrap();
        let made = tempfile::tempdir().unwrap();
        for wrong in [package(made.path(), "terminal 9.9.8"), b"no archive".to_vec()] {
            assert!(replace(&program, &wrong, "9.9.9", &settings).is_err());
            assert_eq!(fs::read_to_string(&program).unwrap(), "old");
        }
        replace(&program, &package(made.path(), "terminal 9.9.9"), "9.9.9", &settings).unwrap();
        assert!(fs::read_to_string(&program).unwrap().contains("9.9.9"));
        assert_eq!(fs::read_to_string(folder.path().join("terminal-app.previous")).unwrap(), "old");
        assert!(folder.path().join("settings.previous.json").exists());
        // Nothing else is left behind.
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 4);
    }
}
