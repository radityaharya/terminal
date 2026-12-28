//! The files below a folder, for "Open a file": walked on this computer, and listed by `find` on a
//! server. Links are never followed, nothing is run that the folder has a say in, and there is an end
//! to how many are listed and how long it takes.

use std::collections::{HashMap, VecDeque};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, sync_channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;
use ts_rs::TS;

use crate::guard;
use crate::share::{ANSWER, CLOSED, Shares, blocking, line};

const MOST: usize = 20_000;
const TIME: Duration = Duration::from_secs(5);
/// How often what was found so far is passed on.
const PACE: Duration = Duration::from_millis(60);
const SKIPPED: [&str; 3] = [".git", "node_modules", "target"];
/// No honest name is longer.
const LONGEST: usize = 8 * 1024;

/// The server's own `find`, of regular files only. `timeout` ends it there too, where there is one.
const FIND: &str = r#"t=; command -v timeout >/dev/null 2>&1 && t="timeout 7"; exec $t find "$1" -type d \( -name .git -o -name node_modules -o -name target \) -prune -o -type f -print0 2>/dev/null"#;

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Listed {
    /// Where the names start from.
    Folder { folder: String },
    /// Relative to the folder.
    Files { names: Vec<String> },
    /// `short` says which limit was reached, and `unread` that some folder couldn't be looked into.
    Done { short: Option<Limit>, unread: bool },
    /// The folder of the server's shell can't be told.
    NoFolder,
    Failed { reason: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Limit {
    Names,
    Time,
}

/// Collects names and passes them on in groups.
struct Sender<'a> {
    send: &'a dyn Fn(Listed),
    waiting: Vec<String>,
    count: usize,
    last: Instant,
}

impl<'a> Sender<'a> {
    fn new(send: &'a dyn Fn(Listed)) -> Self {
        // The first ones go out at once.
        Self { send, waiting: Vec::new(), count: 0, last: Instant::now().checked_sub(PACE).unwrap_or_else(Instant::now) }
    }

    /// False once there are as many as are listed.
    fn add(&mut self, name: String) -> bool {
        if self.count == MOST {
            return false;
        }
        self.count += 1;
        self.waiting.push(name);
        true
    }

    fn pass_on(&mut self, now: bool) {
        if !self.waiting.is_empty() && (now || self.last.elapsed() >= PACE) {
            (self.send)(Listed::Files { names: std::mem::take(&mut self.waiting) });
            self.last = Instant::now();
        }
    }
}

/// Folder by folder, so that what is near comes first.
fn walk(folder: &Path, stop: &AtomicBool, time: Duration, send: &dyn Fn(Listed)) {
    let deadline = Instant::now() + time;
    let mut found = Sender::new(send);
    let mut folders = VecDeque::from([PathBuf::new()]);
    let mut unread = false;
    let mut short = None;
    'walk: while let Some(inside) = folders.pop_front() {
        let Ok(entries) = std::fs::read_dir(folder.join(&inside)) else {
            if inside.as_os_str().is_empty() {
                return send(Listed::Failed { reason: "This folder can’t be read.".into() });
            }
            unread = true;
            continue;
        };
        let (mut files, mut below) = (Vec::new(), Vec::new());
        for entry in entries.flatten() {
            if stop.load(Ordering::Relaxed) {
                return;
            }
            if Instant::now() >= deadline {
                short = Some(Limit::Time);
                break 'walk;
            }
            // Of the entry itself, so a link is neither a file nor a folder here.
            let Ok(kind) = entry.file_type() else { continue };
            let name = inside.join(entry.file_name());
            if kind.is_dir() {
                if !SKIPPED.iter().any(|skipped| entry.file_name() == *skipped) {
                    below.push(name);
                }
            } else if kind.is_file()
                && let Ok(name) = name.into_os_string().into_string()
            {
                files.push(name);
            }
        }
        files.sort_unstable();
        below.sort_unstable();
        folders.extend(below);
        for name in files {
            if !found.add(name) {
                short = Some(Limit::Names);
                break 'walk;
            }
        }
        found.pass_on(false);
    }
    found.pass_on(true);
    send(Listed::Done { short, unread });
}

/// Reads the NUL-ended paths that `find` prints.
fn found_by(mut command: Command, folder: &str, stop: &AtomicBool, time: Duration, send: &dyn Fn(Listed)) -> Result<(), String> {
    let prefix = format!("{}/", folder.trim_end_matches('/'));
    let mut child = command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|_| "Couldn’t run ssh.")?;
    let mut output = child.stdout.take().ok_or(CLOSED)?;
    let (read, parts) = sync_channel(4);
    thread::spawn(move || {
        let mut buffer = vec![0; 32 * 1024];
        while let Ok(length @ 1..) = output.read(&mut buffer) {
            if read.send(buffer[..length].to_vec()).is_err() {
                break;
            }
        }
    });
    let deadline = Instant::now() + time;
    let mut found = Sender::new(send);
    let mut name = Vec::new();
    let mut short = None;
    'reading: loop {
        if stop.load(Ordering::Relaxed) {
            let _ = child.kill();
            let _ = child.wait();
            return Ok(());
        }
        if Instant::now() >= deadline {
            short = Some(Limit::Time);
            break;
        }
        match parts.recv_timeout(PACE) {
            Ok(part) => {
                for byte in part {
                    if byte != 0 {
                        if name.len() <= LONGEST {
                            name.push(byte);
                        }
                        continue;
                    }
                    let whole = std::mem::take(&mut name);
                    let inside = String::from_utf8(whole).ok().filter(|path| path.len() <= LONGEST);
                    if let Some(inside) = inside.as_deref().and_then(|path| path.strip_prefix(&prefix))
                        && !found.add(inside.into())
                    {
                        short = Some(Limit::Names);
                        break 'reading;
                    }
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
        found.pass_on(false);
    }
    // One that is still running is ended, and then how it ended says nothing.
    let ended = if short.is_some() {
        let _ = child.kill();
        let _ = child.wait();
        None
    } else {
        child.wait().ok().and_then(|status| status.code())
    };
    found.pass_on(true);
    match ended {
        Some(255) => return Err(CLOSED.into()),
        Some(124) => short = Some(Limit::Time),
        _ => {}
    }
    send(Listed::Done { short, unread: ended == Some(1) });
    Ok(())
}

#[derive(Default)]
pub struct Listings(Mutex<HashMap<String, Arc<AtomicBool>>>);

/// Lists the files below `folder` of this computer, or of the server `machine`. Without a folder it is
/// that of the server's shell, where that is certain.
#[tauri::command]
pub async fn list_files(shares: State<'_, Shares>, listings: State<'_, Listings>, id: String, machine: Option<String>, folder: Option<String>, events: Channel<Listed>) -> Result<(), String> {
    let connection = machine.map(|machine| shares.find(&machine)).transpose()?;
    let stop = Arc::new(AtomicBool::new(false));
    guard(&listings.0).insert(id.clone(), stop.clone());
    let done = blocking(move || {
        let send = |listed| {
            let _ = events.send(listed);
        };
        let Some(connection) = connection else {
            let Some(folder) = folder else { return Ok(()) };
            send(Listed::Folder { folder: folder.clone() });
            walk(Path::new(&folder), &stop, TIME, &send);
            return Ok(());
        };
        let folder = match folder {
            Some(folder) => Some(folder),
            None => crate::sftp::folder_of_shell(&String::from_utf8_lossy(&connection.run(crate::sftp::WHERE, 16 * 1024, ANSWER)?.out)),
        };
        let Some(folder) = folder.filter(|folder| folder.starts_with('/')) else {
            send(Listed::NoFolder);
            return Ok(());
        };
        if stop.load(Ordering::Relaxed) {
            return Ok(());
        }
        send(Listed::Folder { folder: folder.clone() });
        let words = ["sh", "-c", FIND, "sh", &folder].map(String::from);
        found_by(connection.command(&line(&words)), &folder, &stop, TIME, &send)
    })
    .await;
    guard(&listings.0).remove(&id);
    done
}

#[tauri::command]
pub fn stop_listing(listings: State<'_, Listings>, id: String) {
    if let Some(stop) = guard(&listings.0).get(&id) {
        stop.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::fs;
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    /// Names that would trip up a shell or a parser.
    const ODD: [&str; 6] = ["a b.txt", "it's \"x\" $(touch nope).md", "two\nlines", "-rf", "שלום.txt", "sub dir/-n"];

    fn made() -> tempfile::TempDir {
        let outside = tempfile::tempdir().unwrap();
        let folder = tempfile::Builder::new().prefix("it's a \n'dir' ").tempdir().unwrap();
        let at = folder.path();
        for name in ["sub dir", ".git", "node_modules/x", "target", "locked"] {
            fs::create_dir_all(at.join(name)).unwrap();
        }
        for name in ODD.iter().chain(&[".git/config", "node_modules/x/y", "target/z", "locked/secret"]) {
            fs::write(at.join(name), "x").unwrap();
        }
        fs::write(outside.path().join("far"), "x").unwrap();
        symlink(outside.path(), at.join("way out")).unwrap();
        symlink(outside.path().join("far"), at.join("far")).unwrap();
        symlink(at, at.join("sub dir/loop")).unwrap();
        fs::set_permissions(at.join("locked"), fs::Permissions::from_mode(0)).unwrap();
        folder
    }

    fn told(run: impl FnOnce(&dyn Fn(Listed))) -> (Vec<String>, Option<Listed>) {
        let all = RefCell::new(Vec::new());
        run(&|listed| all.borrow_mut().push(listed));
        let mut all = all.into_inner();
        let last = all.pop();
        let mut names: Vec<String> = all.into_iter().flat_map(|listed| match listed {
            Listed::Files { names } => names,
            other => panic!("{other:?}"),
        }).collect();
        names.sort();
        (names, last)
    }

    #[test]
    fn odd_names_are_listed_whole_and_nothing_leads_out() {
        let folder = made();
        let mut wanted: Vec<String> = ODD.map(String::from).to_vec();
        wanted.sort();
        // The administrator may look into anything.
        let locked = fs::read_dir(folder.path().join("locked")).is_err();
        if !locked {
            wanted.push("locked/secret".into());
            wanted.sort();
        }
        let done = Some(Listed::Done { short: None, unread: locked });
        let stop = AtomicBool::new(false);
        assert_eq!(told(|send| walk(folder.path(), &stop, TIME, send)), (wanted.clone(), done.clone()));
        let path = folder.path().to_str().unwrap();
        let mut command = Command::new("sh");
        command.args(["-c", &line(&["sh", "-c", FIND, "sh", path].map(String::from))]);
        assert_eq!(told(|send| found_by(command, path, &stop, TIME, send).unwrap()), (wanted, done));
        fs::set_permissions(folder.path().join("locked"), fs::Permissions::from_mode(0o700)).unwrap();
    }

    #[test]
    fn there_is_an_end_to_how_many_and_how_long() {
        let folder = tempfile::tempdir().unwrap();
        let stop = AtomicBool::new(false);
        let mut command = Command::new("sh");
        command.args(["-c", r"i=0; while :; do printf '/x/%s\0' $i; i=$((i+1)); done"]);
        let (names, last) = told(|send| found_by(command, "/x", &stop, Duration::from_secs(30), send).unwrap());
        assert_eq!((names.len(), last), (MOST, Some(Listed::Done { short: Some(Limit::Names), unread: false })));
        let mut silent = Command::new("sleep");
        silent.arg("30");
        let started = Instant::now();
        let (_, last) = told(|send| found_by(silent, "/x", &stop, Duration::from_millis(200), send).unwrap());
        assert_eq!(last, Some(Listed::Done { short: Some(Limit::Time), unread: false }));
        assert!(started.elapsed() < Duration::from_secs(5));
        fs::write(folder.path().join("a"), "x").unwrap();
        assert_eq!(told(|send| walk(folder.path(), &stop, Duration::ZERO, send)).1, Some(Listed::Done { short: Some(Limit::Time), unread: false }));
        stop.store(true, Ordering::Relaxed);
        assert_eq!(told(|send| walk(folder.path(), &stop, TIME, send)), (Vec::new(), None));
    }
}
