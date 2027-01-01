//! Folders, text and pictures on the server, and the changes made to them. Plain shell commands do
//! the work (find, stat, cat, mv, rm); every name goes through `quote`, so any file name is safe.
//! Reads and saves are capped at 2 MiB.

use crate::{Connection, CoreError, Output, failed, quote};

/// The most a file can be to be read or saved here.
const DOCUMENT: usize = 20 * 1024 * 1024;
const LIMIT: u64 = 2 * 1024 * 1024;
/// The most names a search gives back.
const MOST: usize = 500;

// Exit codes the shell commands below answer with.
const CHANGED: i32 = 3;
/// Less arrived than was sent.
const CUT: i32 = 7;
const GONE: i32 = 4;
const EXISTS: i32 = 5;

/// What `stat` says about a path: type, size, inode and times. Its whole line is the file's version,
/// so a save can tell whether the file changed since it was read.
const STAT: &str = "stat -L -c '%F|%s|%i|%y|%z'";

/// One thing in a folder, or a search hit.
#[derive(uniffi::Record, Debug, Clone, PartialEq)]
pub struct FileEntry {
    pub name: String,
    /// The whole path on the server.
    pub path: String,
    pub folder: bool,
    pub size: u64,
    /// Seconds since 1970.
    pub modified: i64,
}

/// What a file is, and what can be done with it here.
#[derive(uniffi::Enum, Debug, PartialEq)]
pub enum Opened {
    /// `version` changes when the file does. Give it back when saving.
    Text { text: String, version: String },
    /// `bytes` is the picture as it is on the server, in `mime` (png, jpeg, gif or webp).
    Picture { mime: String, bytes: Vec<u8>, version: String },
    /// Over 2 MiB, so not read.
    TooLarge { size: u64 },
    /// Not text, and not a picture this app knows.
    Binary { size: u64 },
    Folder,
    /// A pipe, a device or a socket.
    Special,
    Missing,
}

/// How a save ended. Nothing is written unless it is `Done`.
#[derive(uniffi::Enum, Debug, PartialEq)]
pub enum SaveOutcome {
    /// `version` is the file's new version.
    Done { version: String },
    /// Changed on the server since it was read.
    Changed,
    /// No longer there.
    Gone,
}

impl Connection {
    fn made(&self, command: String) -> Result<bool, CoreError> {
        let out = self.run(command, None)?;
        match out.code {
            Some(0) => Ok(true),
            Some(EXISTS) => Ok(false),
            _ => Err(failed(failure(&out))),
        }
    }
}

#[uniffi::export]
impl Connection {
    /// The login folder of the server's user.
    pub fn home_folder(&self) -> Result<String, CoreError> {
        let out = self.run("printf '%s' \"$HOME\"".to_owned(), None)?;
        ok(&out)?;
        let home = String::from_utf8_lossy(&out.stdout).into_owned();
        if home.is_empty() { Err(failed("The server didn’t say where the home folder is.")) } else { Ok(home) }
    }

    /// What is directly in `folder`: folders first, then by name.
    pub fn list_folder(&self, folder: String) -> Result<Vec<FileEntry>, CoreError> {
        let command = format!(r"find -L {} -mindepth 1 -maxdepth 1 -printf '%y\t%s\t%T@\t%p\0'", quote(&folder));
        let out = self.run(command, None)?;
        ok(&out)?;
        Ok(sorted(entries(&out.stdout)))
    }

    /// Files and folders under `folder` whose name contains `name`, ignoring case. At most 500.
    pub fn find_files(&self, folder: String, name: String) -> Result<Vec<FileEntry>, CoreError> {
        let pattern = format!("*{}*", glob_escape(&name));
        let command = format!(
            r"find -L {} -iname {} -printf '%y\t%s\t%T@\t%p\0' 2>/dev/null | head -z -n {MOST}",
            quote(&folder),
            quote(&pattern),
        );
        let out = self.run(command, None)?;
        Ok(sorted(entries(&out.stdout)))
    }

    /// Reads a file: its text, or a picture, or why it can't be shown here.
    pub fn open_file(&self, path: String) -> Result<Opened, CoreError> {
        let info = self.run(format!("{STAT} -- {} 2>/dev/null || exit {GONE}", quote(&path)), None)?;
        if info.code == Some(GONE) {
            return Ok(Opened::Missing);
        }
        ok(&info)?;
        let version = String::from_utf8_lossy(&info.stdout).trim_end().to_owned();
        let (kind, size) = stat_fields(&version);
        if kind == "directory" {
            return Ok(Opened::Folder);
        }
        if !kind.starts_with("regular") {
            return Ok(Opened::Special);
        }
        if size > LIMIT {
            return Ok(Opened::TooLarge { size });
        }
        let body = self.run(format!("cat -- {}", quote(&path)), None)?;
        ok(&body)?;
        let bytes = body.stdout;
        let size = bytes.len() as u64;
        if size > LIMIT {
            return Ok(Opened::TooLarge { size });
        }
        if let Some(mime) = picture_kind(&bytes) {
            return Ok(Opened::Picture { mime: mime.to_owned(), bytes, version });
        }
        if bytes.contains(&0) {
            return Ok(Opened::Binary { size });
        }
        match String::from_utf8(bytes) {
            Ok(text) => Ok(Opened::Text { text, version }),
            Err(_) => Ok(Opened::Binary { size }),
        }
    }

    /// Writes `text` over the file, but only if it still has `version`. Returns the new version.
    pub fn save_file(&self, path: String, text: String, version: String) -> Result<SaveOutcome, CoreError> {
        // Checked first, so nothing is sent when the file has changed.
        let check = format!(
            "f={}; now=$({STAT} -- \"$f\" 2>/dev/null) || exit {GONE}; [ \"$now\" = {} ] || exit {CHANGED}",
            quote(&path),
            quote(&version),
        );
        let checked = self.run(check, None)?;
        match checked.code {
            Some(0) => {}
            Some(CHANGED) => return Ok(SaveOutcome::Changed),
            Some(GONE) => return Ok(SaveOutcome::Gone),
            _ => return Err(failed(failure(&checked))),
        }
        let write = format!("f={}; cat > \"$f\" && {STAT} -- \"$f\"", quote(&path));
        let out = self.run(write, Some(text.into_bytes()))?;
        ok(&out)?;
        Ok(SaveOutcome::Done { version: String::from_utf8_lossy(&out.stdout).trim_end().to_owned() })
    }

    /// Makes an empty file. `false` when something already has that name.
    pub fn create_file(&self, path: String) -> Result<bool, CoreError> {
        let command = format!("f={}; if [ -e \"$f\" ] || [ -L \"$f\" ]; then exit {EXISTS}; fi; : > \"$f\"", quote(&path));
        self.made(command)
    }

    /// Makes a folder. `false` when something already has that name.
    pub fn create_folder(&self, path: String) -> Result<bool, CoreError> {
        let command = format!("f={}; if [ -e \"$f\" ] || [ -L \"$f\" ]; then exit {EXISTS}; fi; mkdir -- \"$f\"", quote(&path));
        self.made(command)
    }

    /// Copies a file or a whole folder. `false` when `to` already exists, and nothing is copied.
    pub fn copy_file(&self, from: String, to: String) -> Result<bool, CoreError> {
        let command = format!("f={}; t={}; if [ -e \"$t\" ] || [ -L \"$t\" ]; then exit {EXISTS}; fi; cp -R -- \"$f\" \"$t\"", quote(&from), quote(&to));
        self.made(command)
    }

    /// Writes a file from the phone. False when there is one already and it may not `replace` it.
    /// The old one stays whole until all of the new one is there, as phones lose their connection.
    pub fn upload_file(&self, path: String, data: Vec<u8>, replace: bool) -> Result<bool, CoreError> {
        let out = self.run(upload_command(&path, data.len(), replace), Some(data))?;
        match out.code {
            Some(0) => Ok(true),
            Some(EXISTS) => Ok(false),
            Some(CUT) => Err(failed("The connection broke before all of it arrived. Nothing was changed.")),
            _ => Err(failed(failure(&out))),
        }
    }

    /// The bytes of a regular file of at most 20 MiB, for showing a PDF.
    pub fn read_document(&self, path: String) -> Result<Vec<u8>, CoreError> {
        let out = self.run(format!("f={}; [ -f \"$f\" ] || exit {GONE}; head -c {} -- \"$f\"", quote(&path), DOCUMENT + 1), None)?;
        if out.code == Some(GONE) {
            return Err(failed("That file is no longer there."));
        }
        ok(&out)?;
        if out.stdout.len() > DOCUMENT {
            return Err(failed("Files over 20 MiB can’t be opened here."));
        }
        Ok(out.stdout)
    }

    /// Moves `from` to `to`. `false` when `to` already exists, and nothing is moved.
    pub fn rename_file(&self, from: String, to: String) -> Result<bool, CoreError> {
        let command = format!(
            "f={}; t={}; if [ -e \"$t\" ] || [ -L \"$t\" ]; then exit {EXISTS}; fi; mv -- \"$f\" \"$t\"",
            quote(&from),
            quote(&to),
        );
        let out = self.run(command, None)?;
        match out.code {
            Some(0) => Ok(true),
            Some(EXISTS) => Ok(false),
            _ => Err(failed(failure(&out))),
        }
    }

    /// Deletes a file, or a folder if it is empty. Folders are never emptied first.
    pub fn delete_file(&self, path: String) -> Result<(), CoreError> {
        let command = format!("f={}; if [ -d \"$f\" ] && [ ! -L \"$f\" ]; then rmdir -- \"$f\"; else rm -- \"$f\"; fi", quote(&path));
        ok(&self.run(command, None)?)
    }
}

fn upload_command(path: &str, size: usize, replace: bool) -> String {
    let taken = if replace { String::new() } else { format!("if [ -e \"$f\" ] || [ -L \"$f\" ]; then exit {EXISTS}; fi; ") };
    format!(
        "f={}; {taken}if [ -L \"$f\" ]; then f=$(readlink -f -- \"$f\") || exit 1; fi; \
         if [ -d \"$f\" ]; then echo 'There is a folder by that name.' >&2; exit 1; fi; \
         t=\"$f.part$$\"; trap 'rm -f -- \"$t\"' EXIT; \
         if [ -e \"$f\" ]; then cp -p -- \"$f\" \"$t\" || exit 1; fi; \
         cat > \"$t\" || exit 1; [ \"$(wc -c < \"$t\")\" -eq {size} ] || exit {CUT}; mv -f -- \"$t\" \"$f\"",
        quote(path)
    )
}

/// Fails with what the server said when a command didn't end well.
fn ok(out: &Output) -> Result<(), CoreError> {
    match out.code {
        Some(0) => Ok(()),
        _ => Err(failed(failure(out))),
    }
}

fn failure(out: &Output) -> String {
    let said = out.stderr.trim();
    if said.is_empty() { "The server couldn’t do that.".to_owned() } else { said.to_owned() }
}

/// The type and size from a `STAT` line.
fn stat_fields(line: &str) -> (&str, u64) {
    let mut parts = line.split('|');
    let kind = parts.next().unwrap_or("");
    let size = parts.next().and_then(|size| size.parse().ok()).unwrap_or(0);
    (kind, size)
}

/// The entries of `find -printf '%y\t%s\t%T@\t%p\0'`. Names that aren't UTF-8 are left out, as
/// they could not be named back to the server.
fn entries(bytes: &[u8]) -> Vec<FileEntry> {
    bytes
        .split(|byte| *byte == 0)
        .filter(|record| !record.is_empty())
        .filter_map(|record| {
            let text = std::str::from_utf8(record).ok()?;
            let mut parts = text.splitn(4, '\t');
            let (kind, size, time, path) = (parts.next()?, parts.next()?, parts.next()?, parts.next()?);
            let name = path.rsplit('/').next()?;
            if name.is_empty() {
                return None;
            }
            Some(FileEntry {
                name: name.to_owned(),
                path: path.to_owned(),
                folder: kind == "d",
                size: size.parse().unwrap_or(0),
                modified: time.split('.').next().and_then(|seconds| seconds.parse().ok()).unwrap_or(0),
            })
        })
        .collect()
}

/// Folders first, then by name, ignoring case.
fn sorted(mut list: Vec<FileEntry>) -> Vec<FileEntry> {
    list.sort_by(|a, b| {
        b.folder
            .cmp(&a.folder)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    list
}

/// Escapes what `find -iname` would read as a wildcard.
fn glob_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for character in text.chars() {
        if matches!(character, '*' | '?' | '[' | ']' | '\\') {
            out.push('\\');
        }
        out.push(character);
    }
    out
}

/// The picture type of these bytes, by their start.
fn picture_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
        Some("webp")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_listing_lines_are_read_with_any_name() {
        let raw = b"f\t120\t1767000000.5000000000\t/home/u/notes 1\tb.txt\0d\t4096\t1767000100.0\t/home/u/it's\tdir\0\0";
        let found = entries(raw);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].name, "notes 1\tb.txt");
        assert_eq!(found[0].path, "/home/u/notes 1\tb.txt");
        assert!(!found[0].folder);
        assert_eq!(found[0].size, 120);
        assert_eq!(found[0].modified, 1767000000);
        assert_eq!(found[1].name, "it's\tdir");
        assert!(found[1].folder);
    }

    #[test]
    fn names_that_are_not_utf8_are_left_out() {
        let raw = b"f\t1\t1.0\t/home/u/\xff\0f\t2\t2.0\t/home/u/ok\0";
        let found = entries(raw);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "ok");
    }

    #[test]
    fn folders_come_first_then_by_name_ignoring_case() {
        let entry = |name: &str, folder: bool| FileEntry { name: name.into(), path: name.into(), folder, size: 0, modified: 0 };
        let list = sorted(vec![entry("b", false), entry("Zed", true), entry("a", false), entry("alpha", true)]);
        let names: Vec<&str> = list.iter().map(|entry| entry.name.as_str()).collect();
        assert_eq!(names, ["alpha", "Zed", "a", "b"]);
    }

    #[test]
    fn wildcards_in_a_search_are_taken_literally() {
        assert_eq!(glob_escape("a*b?[c]\\d"), "a\\*b\\?\\[c\\]\\\\d");
        assert_eq!(glob_escape("plain.txt"), "plain.txt");
    }

    #[test]
    fn pictures_are_known_by_their_start() {
        assert_eq!(picture_kind(b"\x89PNG\r\n\x1a\nrest"), Some("png"));
        assert_eq!(picture_kind(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("jpeg"));
        assert_eq!(picture_kind(b"GIF89a...."), Some("gif"));
        assert_eq!(picture_kind(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(picture_kind(b"RIFF\0\0\0\0WAVEfmt "), None);
        assert_eq!(picture_kind(b"just text"), None);
    }

    #[test]
    fn stat_lines_give_the_type_and_size() {
        assert_eq!(stat_fields("regular file|12|99|2026-01-01 10:00:00.000000001 +0000|2026-01-01 10:00:00 +0000"), ("regular file", 12));
        assert_eq!(stat_fields("directory|4096|1|a|b"), ("directory", 4096));
        assert_eq!(stat_fields(""), ("", 0));
    }

    #[test]
    fn an_upload_replaces_a_file_only_when_all_of_it_arrived() {
        use std::io::Write as _;
        use std::os::unix::fs::PermissionsExt as _;
        use std::process::{Command, Stdio};

        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("it's a file");
        let path = file.display().to_string();
        let send = |said: usize, data: &[u8], replace: bool| {
            let mut shell = Command::new("sh").arg("-c").arg(upload_command(&path, said, replace)).stdin(Stdio::piped()).spawn().unwrap();
            // One that refuses at once may be gone before it is sent anything.
            let _ = shell.stdin.take().unwrap().write_all(data);
            shell.wait().unwrap().code()
        };
        assert_eq!(send(3, b"one", false), Some(0));
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o750)).unwrap();
        assert_eq!(send(3, b"two", false), Some(EXISTS));
        assert_eq!(send(100, b"half", true), Some(CUT));
        assert_eq!(std::fs::read(&file).unwrap(), b"one", "the old one is whole");
        assert_eq!(send(5, b"three", true), Some(0));
        assert_eq!(std::fs::read(&file).unwrap(), b"three");
        assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o750, "a script stays one");
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 1, "nothing is left behind");
    }
}
