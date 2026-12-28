//! Pictures of a folder before and after an agent's turn, to show what changed and to undo it. They
//! are kept in a git store of our own, never the project's, which is gone with the conversation. All of it is done by commands, so that it works the same on a server.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::State;
use ts_rs::TS;

use crate::guard;
use crate::share::{Connection, Shares, run_on, script};

/// Larger files aren't recorded.
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// What one conversation may record, in all and in files.
const MAX_STORE: u64 = 500 * 1024 * 1024;
const MAX_FILES: usize = 20_000;
/// No diff is shown of a longer file.
const MAX_SHOWN: u64 = 256 * 1024;
/// More than any answer from a store: names, or the files of one turn.
const MOST: u64 = 64 * 1024 * 1024;
/// Recording a large folder takes a while the first time.
const LONG: Duration = Duration::from_secs(180);

// The scripts are one line each and use no single quotes, for login shells such as csh.

/// Takes the folder for stores (empty on a server), the store's name and the folder to record.
const OPEN: &str = r#"b=$1; [ -n "$b" ] || b=${XDG_CACHE_HOME:-$HOME/.cache}/app.terminal-undo; command -v git >/dev/null 2>&1 || { echo nogit; exit; }; f=$(cd "$3" 2>/dev/null && pwd -P) || { echo nofolder; exit; }; h=$(cd 2>/dev/null && pwd -P); if [ "$f" = / ] || [ "$f" = "$h" ]; then echo home; exit; fi; umask 077; mkdir -p "$b" && chmod 700 "$b" || exit 1; [ -n "$1" ] || find "$b" -mindepth 1 -maxdepth 1 -type d -mtime +7 -exec rm -rf {} + 2>/dev/null; s=$b/$2; mkdir -p "$s" || exit 1; GIT_DIR=$s GIT_WORK_TREE=$f GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null HOME=$s XDG_CONFIG_HOME=$s git init --quiet >/dev/null || exit 1; mkdir -p "$s/info" && echo "* -text -filter -ident -working-tree-encoding -diff" > "$s/info/attributes" || exit 1; echo "store:$s""#;

/// Takes the store and the folder, and sets git up to see nothing of the user's or the project's.
macro_rules! prelude {
    () => {
        r#"s=$1; w=$2; shift 2; for v in $(env | sed -n "s/^\(GIT_[A-Za-z0-9_]*\)=.*/\1/p"); do unset "$v"; done; export GIT_DIR="$s" GIT_WORK_TREE="$w" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null HOME="$s" XDG_CONFIG_HOME="$s"; cd "$w" || exit 1; g() { git -c core.autocrlf=false -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.excludesFile=/dev/null -c core.attributesFile=/dev/null -c gc.auto=0 "$@"; }; "#
    };
}
const GIT: &str = concat!(prelude!(), r#"g "$@""#);
const EXCLUDE: &str = concat!(prelude!(), r#"cat >> "$s/info/exclude""#);
/// Takes `SIZE` as its argument, and names on its input.
const SIZES: &str = concat!(prelude!(), r#"xargs -0 sh -c "$1" sh"#);
const SIZE: &str = r#"for f; do if [ -f "./$f" ] || [ -L "./$f" ]; then printf "%s %s\000" "$(stat -c %s "./$f")" "$f"; fi; done"#;
/// Takes a path, then mode and content as they were before and after, `-` for no file. The file is
/// looked at again right before it is replaced, and is written beside and moved over, so that it is
/// never half there.
const UNDO: &str = concat!(prelude!(), r#"p=$1; om=$2; oh=$3; nm=$4; nh=$5; newer() { echo newer; exit; }; d=.; r=$p; while :; do case $r in */*) d=$d/${r%%/*}; r=${r#*/}; if [ -L "$d" ] || { [ -e "$d" ] && [ ! -d "$d" ]; }; then newer; fi ;; *) break ;; esac; done; f=./$p; same() { if [ -L "$f" ]; then m=120000; h=$(printf %s "$(readlink "$f")" | g hash-object --stdin); elif [ -f "$f" ]; then case $(stat -c %A "$f") in ???[xs]*) m=100755 ;; *) m=100644 ;; esac; h=$(g hash-object --no-filters -- "$f"); elif [ -e "$f" ]; then m=other; h=-; else m=-; h=-; fi; [ "$m $h" = "$nm $nh" ]; }; same || newer; if [ "$om" = - ]; then rm -f -- "$f" && echo done; exit; fi; mkdir -p "${f%/*}" && t=$(mktemp -d "${f%/*}/.undo-XXXXXX") || exit 1; trap "rm -rf \"\$t\"" EXIT; if [ "$om" = 120000 ]; then ln -s -- "$(g cat-file blob "$oh")" "$t/file" || exit 1; else g cat-file blob "$oh" > "$t/file" || exit 1; k=644; if [ -f "$f" ] && [ ! -L "$f" ]; then k=$(stat -c %a "$f"); fi; chmod "$k" "$t/file" || exit 1; if [ "$om" = 100755 ]; then chmod a+x "$t/file"; else chmod a-x "$t/file"; fi; fi; same || newer; mv -fT -- "$t/file" "$f" && echo done"#);
const REMOVE: &str = r#"rm -rf -- "$1""#;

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
    /// The server it is on, held so that the store can be removed from there.
    server: Option<Arc<Connection>>,
    git: String,
    folder: String,
    /// Too large or a repository of its own: never recorded again.
    excluded: HashSet<Vec<u8>>,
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

fn answer(server: Option<&Connection>, words: Vec<String>, input: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let done = run_on(server, &words, input, MOST, LONG)?;
    if !done.ok {
        return Err(done.said.trim().lines().next_back().unwrap_or("git failed").to_string());
    }
    Ok(done.out)
}

impl Store {
    fn run(&self, text: &str, args: &[&str], input: Option<&[u8]>) -> Result<Vec<u8>, String> {
        let args = [&self.git, &self.folder].into_iter().cloned().chain(args.iter().map(|arg| arg.to_string()));
        answer(self.server.as_deref(), script(text, args), input)
    }

    fn git(&self, args: &[&str]) -> Result<Vec<u8>, String> {
        self.run(GIT, args, None)
    }

    /// `base` is where this computer's stores go, and empty for a server's.
    fn open(server: Option<Arc<Connection>>, base: &str, name: &str, folder: &str) -> Result<Self, String> {
        let args = [base, name, folder].map(String::from);
        let out = answer(server.as_deref(), script(OPEN, args), None)?;
        // A login shell may print something of its own first.
        let out = String::from_utf8_lossy(&out);
        let git = match out.lines().last().unwrap_or_default() {
            "nogit" => return Err("git isn’t installed".into()),
            "nofolder" => return Err("the folder isn’t there".into()),
            "home" => return Err("it doesn’t cover a whole home folder or disk".into()),
            line => line.strip_prefix("store:").ok_or("no place for it could be made")?.to_string(),
        };
        Ok(Self { server, git, folder: folder.into(), excluded: HashSet::new(), left_out: HashMap::new(), recorded: 0 })
    }

    fn exclude(&mut self, paths: &[&[u8]]) -> Result<(), String> {
        let mut lines = Vec::new();
        for path in paths {
            if !self.excluded.contains(*path) {
                lines.extend(pattern(path)?);
                self.excluded.insert(path.to_vec());
            }
        }
        if !lines.is_empty() {
            self.run(EXCLUDE, &[], Some(&lines))?;
        }
        Ok(())
    }

    /// Records the folder as it is now.
    fn take(&mut self) -> Result<String, String> {
        let new = self.git(&["ls-files", "-z", "--others", "--modified", "--exclude-standard"])?;
        let tracked = self.git(&["ls-files", "-z"])?;
        let tracked: HashSet<&[u8]> = words(&tracked).collect();
        // A folder here is a repository of its own.
        let (mut out, files): (Vec<&[u8]>, Vec<&[u8]>) = words(&new).partition(|path| path.ends_with(b"/"));
        let (mut size, mut count, mut gone) = (0, tracked.len(), Vec::new());
        let sizes = if files.is_empty() {
            Vec::new()
        } else {
            let input: Vec<u8> = files.iter().flat_map(|path| path.iter().copied().chain([0])).collect();
            self.run(SIZES, &[SIZE], Some(&input))?
        };
        for found in words(&sizes) {
            let Some(space) = found.iter().position(|byte| *byte == b' ') else { continue };
            let (length, path) = (&found[..space], &found[space + 1..]);
            let length: u64 = String::from_utf8_lossy(length).parse().map_err(|_| "a size couldn’t be read")?;
            if length > MAX_FILE {
                out.push(path);
                if tracked.contains(path) {
                    gone.extend(path.iter().copied().chain([0]));
                }
                continue;
            }
            size += length;
            count += usize::from(!tracked.contains(path));
        }
        if self.recorded + size > MAX_STORE || count > MAX_FILES {
            return Err("this folder is too large".into());
        }
        self.exclude(&out)?;
        if !gone.is_empty() {
            self.run(GIT, &["update-index", "--force-remove", "-z", "--stdin"], Some(&gone))?;
        }
        let ignored = self.git(&["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"])?;
        self.git(&["add", "--all"])?;
        let tree = String::from_utf8_lossy(&self.git(&["write-tree"])?).trim().to_string();
        self.recorded += size;
        let mut left_out: Vec<Vec<u8>> = words(&ignored).map(<[u8]>::to_vec).collect();
        left_out.extend(self.excluded.iter().cloned());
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

    /// The content of those that can be shown, all asked for at once.
    fn texts(&self, hashes: &[&str]) -> Result<HashMap<String, String>, String> {
        let ask = |how: &str, hashes: &[&str]| {
            let input: String = hashes.iter().map(|hash| format!("{hash}\n")).collect();
            self.run(GIT, &["cat-file", how], Some(input.as_bytes()))
        };
        let mut texts = HashMap::new();
        if hashes.is_empty() {
            return Ok(texts);
        }
        let sizes = ask("--batch-check", hashes)?;
        let sizes = String::from_utf8_lossy(&sizes);
        let short: Vec<&str> = sizes.lines().filter_map(|line| line.split_once(" blob ")).filter(|(_, size)| size.parse::<u64>().is_ok_and(|size| size <= MAX_SHOWN)).map(|(hash, _)| hash).collect();
        if short.is_empty() {
            return Ok(texts);
        }
        let all = ask("--batch", &short)?;
        let mut rest = &all[..];
        while let Some(end) = rest.iter().position(|byte| *byte == b'\n') {
            let head = String::from_utf8_lossy(&rest[..end]);
            let mut head = head.split(' ');
            let (Some(hash), Some(size)) = (head.next(), head.nth(1).and_then(|size| size.parse::<usize>().ok())) else { break };
            let Some(content) = rest.get(end + 1..end + 1 + size) else { break };
            if let Some(text) = std::str::from_utf8(content).ok().filter(|text| !text.contains('\0')) {
                texts.insert(hash.to_owned(), text.to_owned());
            }
            rest = rest.get(end + size + 2..).unwrap_or_default();
        }
        Ok(texts)
    }

    fn changes(&self, before: &str, after: &str) -> Result<Vec<FileChange>, String> {
        let files = self.compare(before, after)?;
        let hashes: Vec<&str> = files.iter().flat_map(|(_, old, new)| [old, new]).filter_map(|side| side.as_ref().map(|entry| entry.hash.as_str())).collect();
        let texts = self.texts(&hashes)?;
        let text = |side: &Option<Entry>| side.as_ref().map_or_else(|| Some(String::new()), |entry| texts.get(&entry.hash).cloned());
        let mut changes = Vec::new();
        for (path, old, new) in &files {
            let kind = match (old, new) {
                (None, _) => ChangeKind::Added,
                (_, None) => ChangeKind::Removed,
                _ => ChangeKind::Changed,
            };
            // A side that was left out says nothing about whether the file was there.
            let unsure = (old.is_none() && self.missing_from(before, path)) || (new.is_none() && self.missing_from(after, path));
            let (mut old_text, mut new_text) = (text(old), text(new));
            if unsure || old_text.is_none() || new_text.is_none() {
                (old_text, new_text) = (None, None);
            }
            let name = std::str::from_utf8(path);
            let undo = !unsure && name.is_ok();
            let path = String::from_utf8_lossy(path).into_owned();
            changes.push(FileChange { path, kind: if unsure { ChangeKind::Changed } else { kind }, before: old_text, after: new_text, undo });
        }
        Ok(changes)
    }

    /// Puts one file back as it was before, unless it has changed since the picture after.
    fn undo(&self, before: &str, after: &str, path: &str) -> Result<(), String> {
        if Path::new(path).components().any(|part| !matches!(part, Component::Normal(_))) {
            return Err("That file isn’t in the folder.".into());
        }
        let (_, old, new) = self.compare(before, after)?.into_iter().find(|(name, ..)| name == path.as_bytes()).ok_or("That file didn’t change in this turn.")?;
        if (old.is_none() && self.missing_from(before, path.as_bytes())) || (new.is_none() && self.missing_from(after, path.as_bytes())) {
            return Err(format!("{path} wasn’t recorded, so it can’t be undone."));
        }
        let side = |entry: &Option<Entry>| entry.as_ref().map_or(["-".to_string(), "-".to_string()], |entry| [entry.mode.clone(), entry.hash.clone()]);
        let ([old_mode, old], [new_mode, new]) = (side(&old), side(&new));
        let out = self.run(UNDO, &[path, &old_mode, &old, &new_mode, &new], None).map_err(|error| format!("Couldn’t undo {path}: {error}"))?;
        match String::from_utf8_lossy(&out).trim().lines().last() {
            Some("done") => Ok(()),
            Some("newer") => Err(format!("{path} was changed after this turn, so it wasn’t undone.")),
            _ => Err(format!("Couldn’t undo {path}.")),
        }
    }

    fn remove(&self) {
        let words = script(REMOVE, [self.git.clone()]);
        // Not for long: quitting waits for this, and the server may not be answering.
        let _ = run_on(self.server.as_deref(), &words, None, MAX_SHOWN, Duration::from_secs(3));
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

    /// Removes every store, those on servers too, so before their connections end.
    pub fn end(&self) {
        let all: Vec<_> = guard(&self.open).drain().map(|(_, store)| store).collect();
        for store in all {
            guard(&store).remove();
        }
        let _ = fs::remove_dir_all(&self.root);
    }

    fn start(&self, id: &str, server: Option<Arc<Connection>>, folder: &str) -> Result<(), String> {
        // The name of a folder that is later removed.
        if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-') {
            return Err("Malformed request.".into());
        }
        if !guard(&self.open).contains_key(id) {
            let base = if server.is_some() { String::new() } else { self.root.display().to_string() };
            let store = Store::open(server, &base, id, folder)?;
            guard(&self.open).insert(id.into(), Arc::new(Mutex::new(store)));
        }
        Ok(())
    }

    /// `server` is the connection to use now, which may be another one to the same server.
    fn with<T>(&self, id: &str, server: Option<Arc<Connection>>, run: impl FnOnce(&mut Store) -> Result<T, String>) -> Result<T, String> {
        let store = guard(&self.open).get(id).cloned().ok_or("There is nothing recorded for this conversation.")?;
        let mut store = guard(&store);
        if server.is_some() != store.server.is_some() {
            return Err("That was recorded on another machine.".into());
        }
        store.server = server;
        run(&mut store)
    }
}

fn server(shares: &Shares, machine: Option<String>) -> Result<Option<Arc<Connection>>, String> {
    machine.map(|id| shares.find(&id)).transpose()
}

#[tauri::command(async)]
pub fn start_undo(snapshots: State<Snapshots>, shares: State<Shares>, id: &str, machine: Option<String>, folder: &str) -> Result<(), String> {
    snapshots.start(id, server(&shares, machine)?, folder)
}

#[tauri::command(async)]
pub fn take_picture(snapshots: State<Snapshots>, shares: State<Shares>, id: &str, machine: Option<String>) -> Result<String, String> {
    snapshots.with(id, server(&shares, machine)?, Store::take)
}

#[tauri::command(async)]
pub fn picture_changes(snapshots: State<Snapshots>, shares: State<Shares>, id: &str, machine: Option<String>, before: &str, after: &str) -> Result<Vec<FileChange>, String> {
    snapshots.with(id, server(&shares, machine)?, |store| store.changes(before, after))
}

#[tauri::command(async)]
pub fn undo_file(snapshots: State<Snapshots>, shares: State<Shares>, id: &str, machine: Option<String>, before: &str, after: &str, path: &str) -> Result<(), String> {
    snapshots.with(id, server(&shares, machine)?, |store| store.undo(before, after, path))
}

#[tauri::command(async)]
pub fn end_undo(snapshots: State<Snapshots>, shares: State<Shares>, id: &str, machine: Option<String>) {
    let store = guard(&snapshots.open).remove(id);
    if let Some(store) = store {
        let mut store = guard(&store);
        // The connection it was made over may be gone.
        if let Ok(Some(server)) = server(&shares, machine) {
            store.server = Some(server);
        }
        store.remove();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::{PermissionsExt, symlink};
    use tempfile::TempDir;

    fn made(files: &[(&str, &str)]) -> (TempDir, Store) {
        let top = tempfile::tempdir().unwrap();
        fs::create_dir(top.path().join("work")).unwrap();
        for (path, content) in files {
            put(&top.path().join("work").join(path), content);
        }
        let store = opened(&top, None);
        (top, store)
    }

    fn opened(top: &TempDir, server: Option<Arc<Connection>>) -> Store {
        let base = if server.is_some() { String::new() } else { top.path().join("store").display().to_string() };
        Store::open(server, &base, "a", &top.path().join("work").display().to_string()).unwrap()
    }

    fn folder(store: &Store) -> PathBuf {
        PathBuf::from(&store.folder)
    }

    fn put(path: &Path, content: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, content).unwrap();
    }

    fn read(store: &Store, path: &str) -> Option<String> {
        fs::read_to_string(folder(store).join(path)).ok()
    }

    fn turn(store: &mut Store, work: impl FnOnce(&Path)) -> (String, String, Vec<FileChange>) {
        let before = store.take().unwrap();
        work(&folder(store));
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
        fs::set_permissions(folder(&store).join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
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
        assert_eq!(fs::metadata(folder(&store).join("run.sh")).unwrap().permissions().mode() & 0o777, 0o755);
    }

    #[test]
    fn what_is_newer_than_the_turn_stays() {
        let (_top, mut store) = made(&[("a.txt", "one"), ("b.txt", "two"), ("d/c.txt", "three")]);
        let (before, after, _) = turn(&mut store, |folder| {
            put(&folder.join("a.txt"), "agent");
            fs::remove_file(folder.join("b.txt")).unwrap();
            put(&folder.join("d/c.txt"), "agent");
        });
        put(&folder(&store).join("a.txt"), "mine");
        put(&folder(&store).join("b.txt"), "mine");
        let elsewhere = tempfile::tempdir().unwrap();
        put(&elsewhere.path().join("c.txt"), "agent");
        fs::remove_dir_all(folder(&store).join("d")).unwrap();
        symlink(elsewhere.path(), folder(&store).join("d")).unwrap();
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
        fs::create_dir_all(folder(&store).join("sub/.git/objects")).unwrap();
        fs::create_dir_all(folder(&store).join("sub/.git/refs")).unwrap();
        let (before, after, changes) = turn(&mut store, |folder| {
            put(&folder.join(".gitignore"), "");
            put(&folder.join("large"), "small now");
            fs::remove_dir_all(folder.join("sub/.git")).unwrap();
        });
        let undoable: Vec<_> = changes.iter().filter(|change| change.undo).map(|change| change.path.as_str()).collect();
        assert_eq!(undoable, [".gitignore"]);
        for path in [".env", "build/out", "sub/kept"] {
            assert!(store.undo(&before, &after, path).is_err(), "{path}");
            assert!(folder(&store).join(path).exists(), "{path}");
        }
    }

    #[test]
    fn the_projects_own_repository_and_its_rules_are_left_alone() {
        let (top, mut store) = made(&[(".gitattributes", "* text eol=lf filter=mark\n"), (".git/config", "[core]\n\tfsmonitor = touch ../ran\n[filter \"mark\"]\n\tclean = touch ../ran; cat\n"), ("a", "one\r\n")]);
        let (before, after, _) = turn(&mut store, |folder| put(&folder.join("a"), "two\r\n"));
        store.undo(&before, &after, "a").unwrap();
        assert_eq!(read(&store, "a").as_deref(), Some("one\r\n"));
        assert!(!top.path().join("ran").exists());
        assert_eq!(fs::read_dir(folder(&store).join(".git")).unwrap().count(), 1);
    }

    #[test]
    fn stores_go_with_their_conversation_and_with_the_app() {
        let top = tempfile::tempdir().unwrap();
        let root = top.path().join("undo");
        put(&root.join("left/over"), "x");
        let snapshots = Snapshots::new(root.clone());
        assert!(!root.exists());
        assert!(snapshots.start("../x", None, "/tmp").is_err());
        assert!(snapshots.start("a", None, &crate::config::home().display().to_string()).unwrap_err().contains("home folder"));
        fs::create_dir(top.path().join("work")).unwrap();
        snapshots.start("a", None, &top.path().join("work").display().to_string()).unwrap();
        assert!(root.join("a").exists());
        snapshots.end();
        assert!(!root.exists());
    }

    #[test]
    fn a_server_keeps_its_store_in_its_cache_and_undoes_there() {
        let (home, server) = crate::share::tests::far();
        put(&home.path().join("work/a b.txt"), "one");
        let cache = home.path().join(".cache/app.terminal-undo");
        let mut store = opened(&home, Some(server));
        assert_eq!(store.git, cache.join("a").display().to_string());
        assert_eq!(fs::metadata(&cache).unwrap().permissions().mode() & 0o777, 0o700);
        let (before, after, changes) = turn(&mut store, |folder| {
            put(&folder.join("a b.txt"), "two");
            put(&folder.join("it's new"), "new");
        });
        assert_eq!(seen(&changes), [("a b.txt", ChangeKind::Changed, true), ("it's new", ChangeKind::Added, true)]);
        assert_eq!((changes[0].before.as_deref(), changes[0].after.as_deref()), (Some("one"), Some("two")));
        put(&folder(&store).join("it's new"), "mine");
        store.undo(&before, &after, "a b.txt").unwrap();
        assert!(store.undo(&before, &after, "it's new").unwrap_err().contains("was changed after this turn"));
        assert_eq!((read(&store, "a b.txt").as_deref(), read(&store, "it's new").as_deref()), (Some("one"), Some("mine")));
        assert_eq!(fs::read_dir(folder(&store)).unwrap().count(), 2, "nothing is left beside them");
        store.remove();
        assert!(!cache.join("a").exists());
    }

    #[test]
    fn links_come_back_as_links() {
        let (_top, mut store) = made(&[("a", "one")]);
        symlink("a", folder(&store).join("link")).unwrap();
        let (before, after, changes) = turn(&mut store, |folder| {
            fs::remove_file(folder.join("link")).unwrap();
            put(&folder.join("link"), "a file now");
        });
        assert_eq!(seen(&changes), [("link", ChangeKind::Changed, true)]);
        store.undo(&before, &after, "link").unwrap();
        assert_eq!(fs::read_link(folder(&store).join("link")).unwrap(), Path::new("a"));
        assert_eq!(read(&store, "a").as_deref(), Some("one"));
    }
}
