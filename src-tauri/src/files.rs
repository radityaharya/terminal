//! Files of this computer that the app shows. Nothing in them is ever run.

use std::fs::{self, File};
use std::io::{self, Read};
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Component, Path, PathBuf};

use nix::fcntl::OFlag;
use serde::Serialize;
use ts_rs::TS;

use crate::config::expand_home;

/// Larger files are only shown in part.
const WHOLE: u64 = 10 * 1024 * 1024;
/// How much of such a file.
const HEAD: u64 = 1024 * 1024;
/// As many names as one row of a terminal can stand for.
const MOST_PATHS: usize = 400;

/// Programs whose output names files of another machine or a container.
const ELSEWHERE: [&str; 7] = ["ssh", "mosh-client", "docker", "podman", "kubectl", "machinectl", "lxc"];

#[derive(Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum FileRead {
    /// `encoding` is only given when it isn't UTF-8, and `cut` when this is only the start.
    Text { text: String, encoding: Option<String>, cut: bool },
    Large { size: f64 },
    Binary { size: f64 },
    Missing,
    /// A folder, a pipe or a device.
    Special,
    Refused { reason: String },
}

/// Which of these names are files, each as a full path. Relative ones start at `folder`.
pub fn find(front: Option<&str>, folder: Option<&Path>, paths: &[String]) -> Vec<Option<String>> {
    let elsewhere = front.is_some_and(|name| ELSEWHERE.contains(&name));
    paths
        .iter()
        .enumerate()
        .map(|(at, path)| if elsewhere || at >= MOST_PATHS { None } else { file_at(folder, path) })
        .collect()
}

fn file_at(folder: Option<&Path>, path: &str) -> Option<String> {
    let path = expand_home(path);
    let full: PathBuf = if path.is_absolute() { path } else { folder?.join(path) };
    if !fs::metadata(&full).ok()?.is_file() {
        return None;
    }
    // `..` after a link leads elsewhere than the text suggests, so the system has to say where.
    let full = if full.components().any(|part| part == Component::ParentDir) { fs::canonicalize(full).ok()? } else { full.components().collect() };
    full.to_str().map(str::to_string)
}

/// The file's text. With `head`, only the start of one that is too large to show whole.
pub fn read(path: &Path, head: bool) -> FileRead {
    match contents(path, head) {
        Ok(read) => read,
        Err(error) => match error.kind() {
            io::ErrorKind::NotFound | io::ErrorKind::NotADirectory => FileRead::Missing,
            io::ErrorKind::PermissionDenied => FileRead::Refused { reason: "You don’t have permission to read it.".into() },
            _ => FileRead::Refused { reason: error.to_string() },
        },
    }
}

fn contents(path: &Path, head: bool) -> io::Result<FileRead> {
    // Looked at before it is opened, as opening a device can do something.
    if !path.is_absolute() || !fs::metadata(path)?.is_file() {
        return Ok(FileRead::Special);
    }
    // It may be a pipe by now, which would wait for a writer.
    let file = File::options().read(true).custom_flags(OFlag::O_NONBLOCK.bits()).open(path)?;
    let size = file.metadata()?.len();
    if size > WHOLE && !head {
        return Ok(FileRead::Large { size: size as f64 });
    }
    let most = if head { HEAD } else { WHOLE };
    let mut bytes = Vec::new();
    // One more than wanted tells whether there is more, also where the size isn't known.
    file.take(most + 1).read_to_end(&mut bytes)?;
    let cut = bytes.len() as u64 > most;
    if cut && !head {
        return Ok(FileRead::Large { size: size as f64 });
    }
    bytes.truncate(most as usize);
    Ok(match decode(bytes, cut) {
        Some((text, encoding)) => FileRead::Text { text, encoding: encoding.map(str::to_string), cut },
        None => FileRead::Binary { size: size as f64 },
    })
}

/// None for what isn't text.
fn decode(mut bytes: Vec<u8>, cut: bool) -> Option<(String, Option<&'static str>)> {
    if let [0xff, 0xfe, rest @ ..] | [0xfe, 0xff, rest @ ..] = bytes.as_slice() {
        let little = bytes[0] == 0xff;
        let units = rest.chunks_exact(2).map(|pair| if little { u16::from_le_bytes([pair[0], pair[1]]) } else { u16::from_be_bytes([pair[0], pair[1]]) });
        let text = char::decode_utf16(units).map(|unit| unit.unwrap_or(char::REPLACEMENT_CHARACTER)).collect();
        return Some((text, Some("UTF-16")));
    }
    if bytes.contains(&0) {
        return None;
    }
    if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        bytes.drain(..3);
    }
    match String::from_utf8(bytes) {
        Ok(text) => Some((text, None)),
        // The start of a file may end in the middle of a character.
        Err(error) if cut && error.utf8_error().error_len().is_none() => {
            let valid = error.utf8_error().valid_up_to();
            let mut bytes = error.into_bytes();
            bytes.truncate(valid);
            Some((String::from_utf8_lossy(&bytes).into_owned(), None))
        }
        Err(error) => Some((error.as_bytes().iter().map(|&byte| windows_1252(byte)).collect(), Some("Windows-1252"))),
    }
}

/// Every byte is some character, so nothing is lost.
fn windows_1252(byte: u8) -> char {
    const HIGH: &str = "€\u{81}‚ƒ„…†‡ˆ‰Š‹Œ\u{8d}Ž\u{8f}\u{90}‘’“”•–—˜™š›œ\u{9d}žŸ";
    match byte {
        0x80..=0x9f => HIGH.chars().nth(usize::from(byte - 0x80)).unwrap_or(char::REPLACEMENT_CHARACTER),
        _ => char::from(byte),
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::{PermissionsExt, symlink};

    use super::*;

    #[test]
    fn only_files_that_exist_are_found_from_the_folder_given() {
        let folder = tempfile::tempdir().unwrap();
        let at = folder.path();
        fs::create_dir(at.join("src")).unwrap();
        fs::write(at.join("src/we ird (1) שלום.ts"), "x").unwrap();
        fs::write(at.join("top"), "x").unwrap();
        symlink(at.join("src"), at.join("link")).unwrap();
        let full = |name: &str| Some(at.join(name).to_str().unwrap().to_string());
        let names = ["src/we ird (1) שלום.ts", "./top", "src", "gone", "link/../top", "src/../top"].map(str::to_string);
        assert_eq!(find(None, Some(at), &names), [full("src/we ird (1) שלום.ts"), full("top"), None, None, full("top"), full("top")]);
        assert_eq!(find(Some("vim"), None, &["top".into()]), [None]);
        let whole = at.join("top").to_str().unwrap().to_string();
        assert_eq!(find(Some("zsh"), None, std::slice::from_ref(&whole)), [full("top")]);
        assert_eq!(find(Some("ssh"), Some(at), &[whole]), [None]);
        assert_eq!(find(None, Some(at), &vec!["top".into(); MOST_PATHS + 1]).last(), Some(&None));
    }

    fn read_bytes(bytes: &[u8]) -> FileRead {
        let file = tempfile::NamedTempFile::new().unwrap();
        fs::write(file.path(), bytes).unwrap();
        read(file.path(), false)
    }

    fn text(read: FileRead) -> (String, Option<String>) {
        match read {
            FileRead::Text { text, encoding, cut: false } => (text, encoding),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn text_is_read_in_its_encoding_and_other_files_are_not_shown() {
        assert_eq!(text(read_bytes("a\r\nשלום\n".as_bytes())), ("a\r\nשלום\n".into(), None));
        assert_eq!(text(read_bytes(b"\xef\xbb\xbfa")), ("a".into(), None));
        assert_eq!(text(read_bytes(b"\xff\xfea\0b\0")), ("ab".into(), Some("UTF-16".into())));
        assert_eq!(text(read_bytes(b"\xfe\xff\0a")), ("a".into(), Some("UTF-16".into())));
        assert_eq!(text(read_bytes(b"\x80 caf\xe9")), ("€ café".into(), Some("Windows-1252".into())));
        assert_eq!(read_bytes(b"\x7fELF\0\0"), FileRead::Binary { size: 6.0 });
    }

    #[test]
    fn what_cant_be_read_says_why_and_never_waits() {
        let folder = tempfile::tempdir().unwrap();
        let at = folder.path();
        assert_eq!(read(&at.join("gone"), false), FileRead::Missing);
        assert_eq!(read(at, false), FileRead::Special);
        assert_eq!(read(Path::new("/dev/zero"), false), FileRead::Special);
        assert_eq!(read(Path::new("relative"), false), FileRead::Special);
        nix::unistd::mkfifo(&at.join("pipe"), nix::sys::stat::Mode::S_IRWXU).unwrap();
        assert_eq!(read(&at.join("pipe"), false), FileRead::Special);
        fs::write(at.join("secret"), "x").unwrap();
        fs::set_permissions(at.join("secret"), PermissionsExt::from_mode(0)).unwrap();
        // The administrator may read it anyway.
        if File::open(at.join("secret")).is_err() {
            assert!(matches!(read(&at.join("secret"), false), FileRead::Refused { .. }));
        }
    }

    #[test]
    fn a_huge_file_is_only_shown_from_its_start_when_asked() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let line = "é".repeat(HEAD as usize);
        fs::write(file.path(), format!("a{line}")).unwrap();
        file.as_file().set_len(WHOLE + 5).unwrap();
        assert_eq!(read(file.path(), false), FileRead::Large { size: (WHOLE + 5) as f64 });
        let FileRead::Text { text, encoding: None, cut: true } = read(file.path(), true) else { panic!() };
        assert_eq!(text.len() as u64, HEAD - 1);
    }
}
