//! Pictures of a folder before and after an agent's turn, to show what changed and to undo it. They
//! are kept in a git store of our own, never the project's, which is gone with the conversation.

use std::collections::{HashMap, HashSet};
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::{self, Write};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::State;
use ts_rs::TS;

use crate::{config, guard};

/// Larger files aren't recorded.
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// What one conversation may record, in all and in files.
const MAX_STORE: u64 = 500 * 1024 * 1024;
const MAX_FILES: usize = 20_000;
/// No diff is shown of a longer file.
const MAX_SHOWN: u64 = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ChangeKind {
    Added,
    Changed,
    Removed,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct FileChange {
    /// From the folder.
    path: String,
    kind: ChangeKind,
    /// Both missing for a file that is binary or too long to show.
    before: Option<String>,
    after: Option<String>,
    undo: bool,
}

/// One file as a picture has it.
#[derive(Clone, PartialEq)]
struct Entry {
    mode: String,
    hash: String,
}

struct Store {
    git: PathBuf,
    folder: PathBuf,
    /// Too large or a repository of its own: never recorded again.
    excluded: HashSet<OsString>,
    /// What each picture doesn't have, though it was there. Folders end with a slash.
    left_out: HashMap<String, Vec<Vec<u8>>>,
    recorded: u64,
}

fn words(output: &[u8]) -> impl Iterator<Item = &[u8]> {
    output.split(|byte| *byte == 0).filter(|word| !word.is_empty())
}

/// A line for git's list of what to ignore, which means this path and nothing else.
fn pattern(path: &[u8]) -> Result<Vec<u8>, String> {
    if path.contains(&b'\n') {
        return Err("a file name here has a line break".into());
    }
    let mut line = vec![b'/'];
    for &byte in path {
        if b"*?[\\ ".contains(&byte) {
            line.push(b'\\');
        }
        line.push(byte);
    }
    line.push(b'\n');
    Ok(line)
}

impl Store {
    fn run(&self, args: &[&OsStr], input: Option<&[u8]>) -> Result<Vec<u8>, String> {
        let mut command = Command::new("git");
        command.env_clear().envs(std::env::vars_os().filter(|(name, _)| !name.as_bytes().starts_with(b"GIT_")));
        command.env("GIT_DIR", &self.git).env("GIT_WORK_TREE", &self.folder).env("GIT_CONFIG_NOSYSTEM", "1").env("GIT_CONFIG_GLOBAL", "/dev/null");
        for setting in ["core.autocrlf=false", "core.hooksPath=/dev/null", "core.fsmonitor=false", "core.excludesFile=/dev/null", "core.attributesFile=/dev/null", "gc.auto=0"] {
            command.args(["-c", setting]);
        }
        command.args(args).current_dir(&self.folder);
        command.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
        let failed = |error: io::Error| match error.kind() {
            io::ErrorKind::NotFound => "git isn’t installed on this computer".to_string(),
            _ => error.to_string(),
        };
        let mut child = command.spawn().map_err(failed)?;
        if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
            stdin.write_all(input).map_err(failed)?;
        }
        let done = child.wait_with_output().map_err(failed)?;
        if !done.status.success() {
            let said = String::from_utf8_lossy(&done.stderr);
            return Err(said.trim().lines().next_back().unwrap_or("git failed").to_string());
        }
        Ok(done.stdout)
    }

    fn git(&self, args: &[&str]) -> Result<Vec<u8>, String> {
        self.run(&args.iter().map(OsStr::new).collect::<Vec<_>>(), None)
    }

    fn open(git: PathBuf, folder: PathBuf) -> Result<Self, String> {
        if folder.parent().is_none() || folder == config::home() {
            return Err("it doesn’t cover a whole home folder or disk".into());
        }
        let store = Self { git, folder, excluded: HashSet::new(), left_out: HashMap::new(), recorded: 0 };
        fs::create_dir_all(&store.git).map_err(|error| error.to_string())?;
        fs::set_permissions(&store.git, fs::Permissions::from_mode(0o700)).map_err(|error| error.to_string())?;
        store.git(&["init", "--quiet"])?;
        let info = store.git.join("info");
        fs::create_dir_all(&info).map_err(|error| error.to_string())?;
        // Files are kept byte for byte, whatever the project asks for.
        fs::write(info.join("attributes"), "* -text -filter -ident -working-tree-encoding -diff\n").map_err(|error| error.to_string())?;
        Ok(store)
    }

    fn exclude(&mut self, path: &[u8]) -> Result<(), String> {
        let line = pattern(path)?;
        if self.excluded.insert(OsString::from_vec(path.to_vec())) {
            let list = self.git.join("info/exclude");
            let mut all = fs::read(&list).unwrap_or_default();
            all.extend(line);
            fs::write(list, all).map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    /// Records the folder as it is now.
    fn take(&mut self) -> Result<String, String> {
        let new = self.git(&["ls-files", "-z", "--others", "--modified", "--exclude-standard"])?;
        let tracked = self.git(&["ls-files", "-z"])?;
        let tracked: HashSet<&[u8]> = words(&tracked).collect();
        let (mut size, mut count) = (0, tracked.len());
        for path in words(&new) {
            // A folder here is a repository of its own.
            if path.ends_with(b"/") {
                self.exclude(path)?;
                continue;
            }
            let Ok(found) = fs::symlink_metadata(self.folder.join(OsStr::from_bytes(path))) else { continue };
            if found.len() > MAX_FILE {
                self.exclude(path)?;
                if tracked.contains(path) {
                    self.run(&["rm", "--cached", "--quiet", "--"].map(OsStr::new).into_iter().chain([OsStr::from_bytes(path)]).collect::<Vec<_>>(), None)?;
                }
                continue;
            }
            size += found.len();
            count += usize::from(!tracked.contains(path));
        }
        if self.recorded + size > MAX_STORE || count > MAX_FILES {
            return Err("this folder is too large".into());
        }
        let ignored = self.git(&["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"])?;
        self.git(&["add", "--all"])?;
        let tree = String::from_utf8_lossy(&self.git(&["write-tree"])?).trim().to_string();
        self.recorded += size;
        let mut left_out: Vec<Vec<u8>> = words(&ignored).map(<[u8]>::to_vec).collect();
        left_out.extend(self.excluded.iter().map(|path| path.as_bytes().to_vec()));
        // The same tree may come again with less left out than before, and then both count.
        self.left_out.entry(tree.clone()).or_default().extend(left_out);
        Ok(tree)
    }

    fn missing_from(&self, tree: &str, path: &[u8]) -> bool {
        let covers = |out: &Vec<u8>| out == path || (out.ends_with(b"/") && path.starts_with(out));
        self.left_out.get(tree).is_none_or(|out| out.iter().any(covers))
    }

    /// What differs between two pictures, with each side of it.
    fn compare(&self, before: &str, after: &str) -> Result<Vec<(Vec<u8>, Option<Entry>, Option<Entry>)>, String> {
        let output = self.git(&["diff-tree", "-r", "-z", "--no-renames", "--no-commit-id", before, after])?;
        let mut words = words(&output);
        let mut files = Vec::new();
        while let (Some(about), Some(path)) = (words.next(), words.next()) {
            let about = String::from_utf8_lossy(about);
            let [old_mode, new_mode, old, new, _] = about.trim_start_matches(':').split(' ').collect::<Vec<_>>()[..] else {
                return Err("git answered in an unknown way".into());
            };
            let side = |mode: &str, hash: &str| (mode != "000000").then(|| Entry { mode: mode.into(), hash: hash.into() });
            files.push((path.to_vec(), side(old_mode, old), side(new_mode, new)));
        }
        Ok(files)
    }

    fn text(&self, entry: Option<&Entry>) -> Result<Option<String>, String> {
        let Some(entry) = entry else { return Ok(Some(String::new())) };
        let size = String::from_utf8_lossy(&self.git(&["cat-file", "-s", &entry.hash])?).trim().parse::<u64>().unwrap_or(u64::MAX);
        if size > MAX_SHOWN {
            return Ok(None);
        }
        let content = self.git(&["cat-file", "blob", &entry.hash])?;
        Ok(if content.contains(&0) { None } else { String::from_utf8(content).ok() })
    }

    fn changes(&self, before: &str, after: &str) -> Result<Vec<FileChange>, String> {
        let mut changes = Vec::new();
        for (path, old, new) in self.compare(before, after)? {
            let kind = match (&old, &new) {
                (None, _) => ChangeKind::Added,
                (_, None) => ChangeKind::Removed,
                _ => ChangeKind::Changed,
            };
            // A side that was left out says nothing about whether the file was there.
            let unsure = (old.is_none() && self.missing_from(before, &path)) || (new.is_none() && self.missing_from(after, &path));
            let (mut old_text, mut new_text) = (self.text(old.as_ref())?, self.text(new.as_ref())?);
            if unsure || old_text.is_none() || new_text.is_none() {
                (old_text, new_text) = (None, None);
            }
            let name = String::from_utf8(path);
            let undo = !unsure && name.is_ok();
            let path = name.unwrap_or_else(|error| String::from_utf8_lossy(error.as_bytes()).into_owned());
            changes.push(FileChange { path, kind: if unsure { ChangeKind::Changed } else { kind }, before: old_text, after: new_text, undo });
        }
        Ok(changes)
    }

    /// Whether the file is now exactly as the picture has it.
    fn is(&self, file: &Path, expected: Option<&Entry>) -> Result<bool, String> {
        let found = match fs::symlink_metadata(file) {
            Ok(found) => Some(found),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.to_string()),
        };
        let (Some(found), Some(expected)) = (&found, expected) else { return Ok(found.is_none() && expected.is_none()) };
        let (mode, hash) = if found.is_symlink() {
            let target = fs::read_link(file).map_err(|error| error.to_string())?;
            ("120000", self.run(&["hash-object", "--stdin"].map(OsStr::new), Some(target.as_os_str().as_bytes()))?)
        } else if found.is_file() {
            let mode = if found.permissions().mode() & 0o100 == 0 { "100644" } else { "100755" };
            (mode, self.run(&["hash-object", "--no-filters", "--"].map(OsStr::new).into_iter().chain([file.as_os_str()]).collect::<Vec<_>>(), None)?)
        } else {
            return Ok(false);
        };
        Ok(mode == expected.mode && String::from_utf8_lossy(&hash).trim() == expected.hash)
    }

    /// Puts one file back as it was before, unless it has changed since the picture after.
    fn undo(&self, before: &str, after: &str, path: &str) -> Result<(), String> {
        let newer = || format!("{path} was changed after this turn, so it wasn’t undone.");
        let relative = Path::new(path);
        if relative.components().any(|part| !matches!(part, Component::Normal(_))) {
            return Err("That file isn’t in the folder.".into());
        }
        let (_, old, new) = self.compare(before, after)?.into_iter().find(|(name, ..)| name == path.as_bytes()).ok_or("That file didn’t change in this turn.")?;
        if (old.is_none() && self.missing_from(before, path.as_bytes())) || (new.is_none() && self.missing_from(after, path.as_bytes())) {
            return Err(format!("{path} wasn’t recorded, so it can’t be undone."));
        }
        // A folder turned into a link would lead the write elsewhere.
        let mut folder = self.folder.clone();
        for part in relative.parent().into_iter().flat_map(Path::components) {
            folder.push(part);
            if fs::symlink_metadata(&folder).is_ok_and(|found| !found.is_dir()) {
                return Err(newer());
            }
        }
        let file = self.folder.join(relative);
        if !self.is(&file, new.as_ref())? {
            return Err(newer());
        }
        let failed = |error: io::Error| format!("Couldn’t undo {path}: {error}");
        let Some(old) = old else { return fs::remove_file(&file).map_err(failed) };
        let content = self.git(&["cat-file", "blob", &old.hash])?;
        fs::create_dir_all(&folder).map_err(failed)?;
        // Written beside it and moved over it, so that it is never half there.
        let beside = tempfile::Builder::new().prefix(".undo-").tempdir_in(&folder).map_err(failed)?;
        let next = beside.path().join("file");
        if old.mode == "120000" {
            symlink(OsStr::from_bytes(&content), &next).map_err(failed)?;
        } else {
            fs::write(&next, content).map_err(failed)?;
            let now = fs::symlink_metadata(&file).ok().filter(|found| found.is_file()).map(|found| found.permissions().mode() & 0o777);
            let run = if old.mode == "100755" { 0o111 } else { 0 };
            let mode = now.unwrap_or(0o644) & !0o111 | run;
            fs::set_permissions(&next, fs::Permissions::from_mode(mode)).map_err(failed)?;
        }
        // Looked at once more, right before it is replaced.
        if !self.is(&file, new.as_ref())? {
            return Err(newer());
        }
        fs::rename(&next, &file).map_err(failed)
    }
}

pub struct Snapshots {
    root: PathBuf,
    open: Mutex<HashMap<String, Arc<Mutex<Store>>>>,
}

impl Snapshots {
    /// Removes what an app that didn't end properly left behind.
    pub fn new(root: PathBuf) -> Self {
        let _ = fs::remove_dir_all(&root);
        Self { root, open: Mutex::default() }
    }

    pub fn end(&self) {
        guard(&self.open).clear();
        let _ = fs::remove_dir_all(&self.root);
    }

    fn start(&self, id: &str, folder: &str) -> Result<(), String> {
        // The name of a folder that is later removed.
        if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-') {
            return Err("Malformed request.".into());
        }
        if !guard(&self.open).contains_key(id) {
            let store = Store::open(self.root.join(id), PathBuf::from(folder))?;
            guard(&self.open).insert(id.into(), Arc::new(Mutex::new(store)));
        }
        Ok(())
    }

    fn with<T>(&self, id: &str, run: impl FnOnce(&mut Store) -> Result<T, String>) -> Result<T, String> {
        let store = guard(&self.open).get(id).cloned().ok_or("There is nothing recorded for this conversation.")?;
        let mut store = guard(&store);
        run(&mut store)
    }
}

#[tauri::command(async)]
pub fn start_undo(snapshots: State<Snapshots>, id: &str, folder: &str) -> Result<(), String> {
    snapshots.start(id, folder)
}

#[tauri::command(async)]
pub fn take_picture(snapshots: State<Snapshots>, id: &str) -> Result<String, String> {
    snapshots.with(id, Store::take)
}

#[tauri::command(async)]
pub fn picture_changes(snapshots: State<Snapshots>, id: &str, before: &str, after: &str) -> Result<Vec<FileChange>, String> {
    snapshots.with(id, |store| store.changes(before, after))
}

#[tauri::command(async)]
pub fn undo_file(snapshots: State<Snapshots>, id: &str, before: &str, after: &str, path: &str) -> Result<(), String> {
    snapshots.with(id, |store| store.undo(before, after, path))
}

#[tauri::command(async)]
pub fn end_undo(snapshots: State<Snapshots>, id: &str) {
    if let Some(store) = guard(&snapshots.open).remove(id) {
        let _ = fs::remove_dir_all(&guard(&store).git);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn made(files: &[(&str, &str)]) -> (TempDir, Store) {
        let top = tempfile::tempdir().unwrap();
        fs::create_dir(top.path().join("work")).unwrap();
        for (path, content) in files {
            put(&top.path().join("work").join(path), content);
        }
        let store = Store::open(top.path().join("store"), top.path().join("work")).unwrap();
        (top, store)
    }

    fn put(path: &Path, content: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn read(store: &Store, path: &str) -> Option<String> {
        fs::read_to_string(store.folder.join(path)).ok()
    }

    fn turn(store: &mut Store, work: impl FnOnce(&Path)) -> (String, String, Vec<FileChange>) {
        let before = store.take().unwrap();
        work(&store.folder.clone());
        let after = store.take().unwrap();
        let changes = store.changes(&before, &after).unwrap();
        (before, after, changes)
    }

    fn seen(changes: &[FileChange]) -> Vec<(&str, ChangeKind, bool)> {
        changes.iter().map(|change| (change.path.as_str(), change.kind, change.undo)).collect()
    }

    #[test]
    fn a_turn_is_shown_and_undone_file_by_file() {
        let (_top, mut store) = made(&[("a.txt", "one\r\n"), ("gone/b.txt", "two"), ("run.sh", "x")]);
        fs::set_permissions(store.folder.join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
        let (before, after, changes) = turn(&mut store, |folder| {
            put(&folder.join("a.txt"), "ONE\r\n");
            put(&folder.join("new [1].txt"), "new");
            fs::remove_dir_all(folder.join("gone")).unwrap();
            fs::set_permissions(folder.join("run.sh"), fs::Permissions::from_mode(0o644)).unwrap();
        });
        assert_eq!(seen(&changes), [("a.txt", ChangeKind::Changed, true), ("gone/b.txt", ChangeKind::Removed, true), ("new [1].txt", ChangeKind::Added, true), ("run.sh", ChangeKind::Changed, true)]);
        assert_eq!((changes[0].before.as_deref(), changes[0].after.as_deref()), (Some("one\r\n"), Some("ONE\r\n")));
        for change in &changes {
            store.undo(&before, &after, &change.path).unwrap();
        }
        assert_eq!(read(&store, "a.txt").as_deref(), Some("one\r\n"));
        assert_eq!(read(&store, "gone/b.txt").as_deref(), Some("two"));
        assert_eq!(read(&store, "new [1].txt"), None);
        assert_eq!(fs::metadata(store.folder.join("run.sh")).unwrap().permissions().mode() & 0o777, 0o755);
    }

    #[test]
    fn what_is_newer_than_the_turn_stays() {
        let (_top, mut store) = made(&[("a.txt", "one"), ("b.txt", "two"), ("d/c.txt", "three")]);
        let (before, after, _) = turn(&mut store, |folder| {
            put(&folder.join("a.txt"), "agent");
            fs::remove_file(folder.join("b.txt")).unwrap();
            put(&folder.join("d/c.txt"), "agent");
        });
        put(&store.folder.join("a.txt"), "mine");
        put(&store.folder.join("b.txt"), "mine");
        let elsewhere = tempfile::tempdir().unwrap();
        put(&elsewhere.path().join("c.txt"), "agent");
        fs::remove_dir_all(store.folder.join("d")).unwrap();
        symlink(elsewhere.path(), store.folder.join("d")).unwrap();
        for path in ["a.txt", "b.txt", "d/c.txt"] {
            assert!(store.undo(&before, &after, path).unwrap_err().contains("was changed after this turn"), "{path}");
        }
        assert_eq!((read(&store, "a.txt").as_deref(), read(&store, "b.txt").as_deref()), (Some("mine"), Some("mine")));
        assert_eq!(fs::read_to_string(elsewhere.path().join("c.txt")).unwrap(), "agent");
        assert!(store.undo(&before, &after, "../x").is_err());
    }

    #[test]
    fn a_file_that_wasnt_recorded_is_never_removed_as_new() {
        let large = "x".repeat(MAX_FILE as usize + 1);
        let (_top, mut store) = made(&[(".gitignore", ".env\nbuild/\n"), (".env", "secret"), ("build/out", "made"), ("large", &large), ("sub/.git/HEAD", "ref: refs/heads/main\n"), ("sub/kept", "kept")]);
        fs::create_dir_all(store.folder.join("sub/.git/objects")).unwrap();
        fs::create_dir_all(store.folder.join("sub/.git/refs")).unwrap();
        let (before, after, changes) = turn(&mut store, |folder| {
            put(&folder.join(".gitignore"), "");
            put(&folder.join("large"), "small now");
            fs::remove_dir_all(folder.join("sub/.git")).unwrap();
        });
        let undoable: Vec<_> = changes.iter().filter(|change| change.undo).map(|change| change.path.as_str()).collect();
        assert_eq!(undoable, [".gitignore"]);
        for path in [".env", "build/out", "sub/kept"] {
            assert!(store.undo(&before, &after, path).is_err(), "{path}");
            assert!(store.folder.join(path).exists(), "{path}");
        }
    }

    #[test]
    fn the_projects_own_repository_and_its_rules_are_left_alone() {
        let (top, mut store) = made(&[(".gitattributes", "* text eol=lf filter=mark\n"), (".git/config", "[core]\n\tfsmonitor = touch ../ran\n[filter \"mark\"]\n\tclean = touch ../ran; cat\n"), ("a", "one\r\n")]);
        let (before, after, _) = turn(&mut store, |folder| put(&folder.join("a"), "two\r\n"));
        store.undo(&before, &after, "a").unwrap();
        assert_eq!(read(&store, "a").as_deref(), Some("one\r\n"));
        assert!(!top.path().join("ran").exists());
        assert_eq!(fs::read_dir(store.folder.join(".git")).unwrap().count(), 1);
    }

    #[test]
    fn stores_go_with_their_conversation_and_with_the_app() {
        let top = tempfile::tempdir().unwrap();
        let root = top.path().join("undo");
        put(&root.join("left/over"), "x");
        let snapshots = Snapshots::new(root.clone());
        assert!(!root.exists());
        assert!(snapshots.start("../x", "/tmp").is_err());
        assert!(snapshots.start("a", &config::home().display().to_string()).unwrap_err().contains("home folder"));
        fs::create_dir(top.path().join("work")).unwrap();
        snapshots.start("a", &top.path().join("work").display().to_string()).unwrap();
        assert!(root.join("a").exists());
        snapshots.end();
        assert!(!root.exists());
    }
}
