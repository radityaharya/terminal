//! Files of this computer that the app shows. Nothing in them is ever run.

use std::fs::{self, File, Metadata, Permissions};
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt, fchown};
use std::path::{Component, Path, PathBuf};

use aws_lc_rs::digest::{SHA256, digest};
use base64::prelude::{BASE64_STANDARD, Engine};
use nix::fcntl::OFlag;
use nix::libc;
use nix::unistd::{AccessFlags, access};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::config::expand_home;

/// Larger files are only shown in part.
pub(crate) const WHOLE: u64 = 10 * 1024 * 1024;
/// How much of such a file.
pub(crate) const HEAD: u64 = 1024 * 1024;
/// As many names as one row of a terminal can stand for.
const MOST_PATHS: usize = 400;

/// Programs whose output names files of another machine or a container.
const ELSEWHERE: [&str; 7] = ["ssh", "mosh-client", "docker", "podman", "kubectl", "machinectl", "lxc"];

#[derive(Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum FileRead {
    /// `version` is of the bytes on disk. `cut` is when this is only the start, and
    /// `locked` says why it can't be changed.
    Text { text: String, encoding: Encoding, version: String, cut: bool, locked: Option<String> },
    Large { size: f64 },
    Binary { size: f64 },
    Missing,
    /// A folder, a pipe or a device.
    Special,
    Refused { reason: String },
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Windows1252,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum FileSave {
    Saved { version: String },
    /// Another program changed it since it was read. Nothing was written.
    Changed,
    /// It is no longer there. Nothing was written.
    Gone,
    /// It can only be written over where it is, which has to be agreed to first.
    InPlace { reason: String },
    Failed { reason: String },
}

pub(crate) fn version_of(bytes: &[u8]) -> String {
    BASE64_STANDARD.encode(digest(&SHA256, bytes))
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
    let version = version_of(&bytes);
    Ok(match decode(bytes, cut) {
        Some((text, encoding, lossy)) => {
            let locked = if cut {
                Some("Only the first 1 MB is shown")
            } else if lossy {
                Some("Some of it isn’t text")
            } else if access(path, AccessFlags::W_OK).is_err() {
                Some("You don’t have permission to change it")
            } else {
                None
            };
            FileRead::Text { text, encoding, version, cut, locked: locked.map(str::to_string) }
        }
        None => FileRead::Binary { size: size as f64 },
    })
}

/// None for what isn't text. The last value is whether something was lost on the way.
pub(crate) fn decode(mut bytes: Vec<u8>, cut: bool) -> Option<(String, Encoding, bool)> {
    if let [0xff, 0xfe, rest @ ..] | [0xfe, 0xff, rest @ ..] = bytes.as_slice() {
        let little = bytes[0] == 0xff;
        let units = rest.chunks_exact(2).map(|pair| if little { u16::from_le_bytes([pair[0], pair[1]]) } else { u16::from_be_bytes([pair[0], pair[1]]) });
        let mut lossy = !rest.len().is_multiple_of(2);
        let text = char::decode_utf16(units)
            .map(|unit| {
                unit.unwrap_or_else(|_| {
                    lossy = true;
                    char::REPLACEMENT_CHARACTER
                })
            })
            .collect();
        return Some((text, if little { Encoding::Utf16Le } else { Encoding::Utf16Be }, lossy));
    }
    if bytes.contains(&0) {
        return None;
    }
    let mut encoding = Encoding::Utf8;
    if bytes.starts_with(&[0xef, 0xbb, 0xbf]) {
        bytes.drain(..3);
        encoding = Encoding::Utf8Bom;
    }
    match String::from_utf8(bytes) {
        Ok(text) => Some((text, encoding, false)),
        // The start of a file may end in the middle of a character.
        Err(error) if cut && error.utf8_error().error_len().is_none() => {
            let valid = error.utf8_error().valid_up_to();
            let mut bytes = error.into_bytes();
            bytes.truncate(valid);
            Some((String::from_utf8_lossy(&bytes).into_owned(), encoding, false))
        }
        // A byte order mark that lies can't be kept, so such a file is only shown.
        Err(error) => Some((error.as_bytes().iter().map(|&byte| windows_1252(byte)).collect(), Encoding::Windows1252, encoding == Encoding::Utf8Bom)),
    }
}

pub(crate) fn encode(text: &str, encoding: Encoding) -> Result<Vec<u8>, String> {
    Ok(match encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf8Bom => [&[0xef, 0xbb, 0xbf], text.as_bytes()].concat(),
        Encoding::Utf16Le => [0xff, 0xfe].into_iter().chain(text.encode_utf16().flat_map(u16::to_le_bytes)).collect(),
        Encoding::Utf16Be => [0xfe, 0xff].into_iter().chain(text.encode_utf16().flat_map(u16::to_be_bytes)).collect(),
        Encoding::Windows1252 => text
            .chars()
            .map(|wanted| {
                let byte = u8::try_from(wanted).ok().filter(|byte| windows_1252(*byte) == wanted);
                byte.or_else(|| (0x80..=0x9f).find(|byte| windows_1252(*byte) == wanted))
                    .ok_or_else(|| format!("The file is in Windows-1252, which has no “{wanted}”."))
            })
            .collect::<Result<_, _>>()?,
    })
}

/// Writes `text` over the file, unless it is no longer the `expected` version. Without one it is written
/// whatever is there. A link stays a link, and a crash leaves the old file or the new one, never a part.
pub fn write(path: &Path, text: &str, encoding: Encoding, expected: Option<&str>, in_place: bool) -> FileSave {
    let bytes = match encode(text, encoding) {
        Ok(bytes) => bytes,
        Err(reason) => return FileSave::Failed { reason },
    };
    replace(path, &bytes, expected, in_place).unwrap_or_else(|error| {
        let reason = match error.kind() {
            io::ErrorKind::PermissionDenied => "You may not write in its folder.".into(),
            io::ErrorKind::ReadOnlyFilesystem => "The disk can only be read.".into(),
            io::ErrorKind::StorageFull => "The disk is full.".into(),
            io::ErrorKind::QuotaExceeded => "Your share of the disk is full.".into(),
            _ => error.to_string(),
        };
        FileSave::Failed { reason }
    })
}

/// Where writing to `path` ends up, also when a link leads to nothing.
fn target_of(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| match fs::read_link(path) {
        Ok(to) => path.parent().map_or(to.clone(), |folder| folder.join(&to)),
        Err(_) => path.to_path_buf(),
    })
}

/// Whether the file there is still the one that was read. None when it may be written.
fn moved_on(target: &Path, expected: Option<&str>) -> io::Result<Option<FileSave>> {
    let Some(expected) = expected else { return Ok(None) };
    let file = File::options().read(true).custom_flags(OFlag::O_NONBLOCK.bits()).open(target);
    let mut bytes = Vec::new();
    match file {
        Ok(file) => file.take(WHOLE + 1).read_to_end(&mut bytes)?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Some(FileSave::Gone)),
        Err(error) => return Err(error),
    };
    Ok((version_of(&bytes) != expected).then_some(FileSave::Changed))
}

fn replace(path: &Path, bytes: &[u8], expected: Option<&str>, in_place: bool) -> io::Result<FileSave> {
    let target = target_of(path);
    let meta = match fs::metadata(&target) {
        Ok(meta) if !meta.is_file() => return Ok(FileSave::Failed { reason: "It isn’t a file any more.".into() }),
        Ok(meta) => Some(meta),
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(error),
    };
    if let Some(changed) = moved_on(&target, expected)? {
        return Ok(changed);
    }
    // Putting another file in its place would get around this.
    if meta.is_some() && access(&target, AccessFlags::W_OK).is_err() {
        return Ok(FileSave::Failed { reason: "You don’t have permission to change it.".into() });
    }
    let saved = FileSave::Saved { version: version_of(bytes) };
    if in_place {
        let mut file = File::options().write(true).truncate(true).custom_flags(OFlag::O_NONBLOCK.bits()).open(&target)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        return Ok(saved);
    }
    if meta.as_ref().is_some_and(|meta| meta.nlink() > 1) {
        return Ok(FileSave::InPlace { reason: "it has another name elsewhere".into() });
    }
    let folder = target.parent().ok_or(io::ErrorKind::NotFound)?;
    // A new file gets what the user's new files get.
    let mode = if meta.is_some() { 0o600 } else { 0o666 };
    let mut beside = tempfile::Builder::new().prefix(".").suffix(".saving").permissions(Permissions::from_mode(mode)).tempfile_in(folder)?;
    beside.write_all(bytes)?;
    if let Some(meta) = &meta {
        if let Err(reason) = keep(&target, meta, beside.as_file()) {
            return Ok(FileSave::InPlace { reason });
        }
    }
    beside.as_file().sync_all()?;
    // Once more, as writing took a moment.
    if let Some(changed) = moved_on(&target, expected)? {
        return Ok(changed);
    }
    beside.persist(&target).map_err(|failed| failed.error)?;
    // So that the new name lasts through a power cut. The file is written by now either way.
    let _ = File::open(folder).and_then(|folder| folder.sync_all());
    Ok(saved)
}

/// Gives `new` the owner, the permissions and the other attributes of the old file.
fn keep(old: &Path, meta: &Metadata, new: &File) -> Result<(), String> {
    let now = new.metadata().map_err(|error| error.to_string())?;
    if (now.uid(), now.gid()) != (meta.uid(), meta.gid()) {
        fchown(new, Some(meta.uid()), Some(meta.gid())).map_err(|_| "it belongs to another user or group".to_string())?;
    }
    copy_attributes(old, new).map_err(|_| "it has attributes that can’t be copied".to_string())?;
    // Last, as a change of owner takes some of these bits away.
    new.set_permissions(Permissions::from_mode(meta.mode() & 0o7777)).map_err(|error| error.to_string())
}

/// Extended attributes, among them the access lists.
fn copy_attributes(old: &Path, new: &File) -> io::Result<()> {
    let path = std::ffi::CString::new(old.as_os_str().as_bytes())?;
    // SAFETY: the path and names end in a zero byte, and each length is that of its buffer.
    let names = sized(|buffer, length| unsafe { libc::listxattr(path.as_ptr(), buffer.cast(), length) });
    let names = match names {
        Ok(names) => names,
        Err(error) if error.raw_os_error() == Some(libc::ENOTSUP) => return Ok(()),
        Err(error) => return Err(error),
    };
    for name in names.split_inclusive(|&byte| byte == 0) {
        let name = std::ffi::CStr::from_bytes_with_nul(name).map_err(io::Error::other)?;
        // SAFETY: as above.
        let value = sized(|buffer, length| unsafe { libc::getxattr(path.as_ptr(), name.as_ptr(), buffer.cast(), length) })?;
        // SAFETY: as above, and the file is open.
        if unsafe { libc::fsetxattr(new.as_raw_fd(), name.as_ptr(), value.as_ptr().cast(), value.len(), 0) } != 0 {
            let error = io::Error::last_os_error();
            // The system labels new files by itself and may not let anyone else.
            if !name.to_bytes().starts_with(b"security.") {
                return Err(error);
            }
        }
    }
    Ok(())
}

/// Asks how long an answer is, then for the answer.
fn sized(ask: impl Fn(*mut u8, usize) -> isize) -> io::Result<Vec<u8>> {
    let length = usize::try_from(ask(std::ptr::null_mut(), 0)).map_err(|_| io::Error::last_os_error())?;
    let mut buffer = vec![0; length];
    let length = usize::try_from(ask(buffer.as_mut_ptr(), length)).map_err(|_| io::Error::last_os_error())?;
    buffer.truncate(length);
    Ok(buffer)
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

    fn text(read: FileRead) -> (String, Encoding) {
        match read {
            FileRead::Text { text, encoding, cut: false, .. } => (text, encoding),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn text_is_read_in_its_encoding_and_other_files_are_not_shown() {
        assert_eq!(text(read_bytes("a\r\nשלום\n".as_bytes())), ("a\r\nשלום\n".into(), Encoding::Utf8));
        assert_eq!(text(read_bytes(b"\xef\xbb\xbfa")), ("a".into(), Encoding::Utf8Bom));
        assert_eq!(text(read_bytes(b"\xff\xfea\0b\0")), ("ab".into(), Encoding::Utf16Le));
        assert_eq!(text(read_bytes(b"\xfe\xff\0a")), ("a".into(), Encoding::Utf16Be));
        assert_eq!(text(read_bytes(b"\x80 caf\xe9")), ("€ café".into(), Encoding::Windows1252));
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
        let FileRead::Text { text, cut: true, encoding: Encoding::Utf8, .. } = read(file.path(), true) else { panic!() };
        assert_eq!(text.len() as u64, HEAD - 1);
    }

    fn version(path: &Path) -> String {
        match read(path, false) {
            FileRead::Text { version, .. } => version,
            other => panic!("{other:?}"),
        }
    }

    fn save(path: &Path, new: &str, expected: Option<&str>) -> FileSave {
        write(path, new, Encoding::Utf8, expected, false)
    }

    fn leftovers(folder: &Path) -> usize {
        fs::read_dir(folder).unwrap().filter(|entry| entry.as_ref().unwrap().file_name().to_string_lossy().ends_with(".saving")).count()
    }

    #[test]
    fn saving_keeps_every_encoding_byte_for_byte() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("a");
        for bytes in [&b"a\r\nb\rc\n"[..], b"\xef\xbb\xbfa", b"\xff\xfea\0b\0", b"\xfe\xff\0a", b"\x80\x81 caf\xe9\r\n", b""] {
            fs::write(&path, bytes).unwrap();
            let FileRead::Text { text, encoding, version, locked: None, .. } = read(&path, false) else { panic!("{bytes:?}") };
            assert!(matches!(write(&path, &text, encoding, Some(&version), false), FileSave::Saved { .. }));
            assert_eq!(fs::read(&path).unwrap(), bytes);
        }
        fs::write(&path, b"caf\xe9").unwrap();
        let FileSave::Failed { reason } = write(&path, "café ש", Encoding::Windows1252, None, false) else { panic!() };
        assert!(reason.contains('ש'));
        assert_eq!(fs::read(&path).unwrap(), b"caf\xe9");
    }

    #[test]
    fn a_save_keeps_permissions_and_links_and_never_overwrites_a_change() {
        let folder = tempfile::tempdir().unwrap();
        let at = folder.path();
        let file = at.join("real");
        fs::write(&file, "one").unwrap();
        fs::set_permissions(&file, Permissions::from_mode(0o751)).unwrap();
        let link = at.join("link");
        symlink("real", &link).unwrap();
        let first = version(&link);
        let FileSave::Saved { version: second } = save(&link, "two", Some(&first)) else { panic!() };
        assert_eq!(fs::read_to_string(&file).unwrap(), "two");
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(fs::metadata(&file).unwrap().mode() & 0o7777, 0o751);
        assert_eq!(second, version(&file));
        fs::write(&file, "theirs").unwrap();
        assert_eq!(save(&link, "mine", Some(&second)), FileSave::Changed);
        assert_eq!(fs::read_to_string(&file).unwrap(), "theirs");
        assert!(matches!(save(&link, "mine", None), FileSave::Saved { .. }));
        fs::remove_file(&file).unwrap();
        assert_eq!(save(&link, "mine", Some(&second)), FileSave::Gone);
        // Written again, it is still behind the link.
        assert!(matches!(save(&link, "back", None), FileSave::Saved { .. }));
        assert_eq!(fs::read_to_string(&file).unwrap(), "back");
        assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
        assert_eq!(leftovers(at), 0);
    }

    #[test]
    fn a_second_name_is_only_written_over_when_agreed_to() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("a");
        fs::write(&file, "one").unwrap();
        fs::hard_link(&file, folder.path().join("b")).unwrap();
        assert!(matches!(save(&file, "two", None), FileSave::InPlace { .. }));
        assert_eq!(fs::read_to_string(&file).unwrap(), "one");
        assert!(matches!(write(&file, "two", Encoding::Utf8, Some(&version(&file)), true), FileSave::Saved { .. }));
        assert_eq!(fs::read_to_string(folder.path().join("b")).unwrap(), "two");
        assert_eq!(leftovers(folder.path()), 0);
    }

    #[test]
    fn what_may_not_be_written_is_left_as_it_was() {
        let folder = tempfile::tempdir().unwrap();
        let at = folder.path();
        let file = at.join("a");
        fs::write(&file, "one").unwrap();
        fs::set_permissions(&file, Permissions::from_mode(0o444)).unwrap();
        // The administrator may write it anyway.
        if access(&file, AccessFlags::W_OK).is_ok() {
            return;
        }
        assert!(matches!(read(&file, false), FileRead::Text { locked: Some(_), .. }));
        assert!(matches!(save(&file, "two", None), FileSave::Failed { .. }));
        fs::set_permissions(&file, Permissions::from_mode(0o644)).unwrap();
        fs::set_permissions(at, Permissions::from_mode(0o555)).unwrap();
        assert_eq!(save(&file, "two", None), FileSave::Failed { reason: "You may not write in its folder.".into() });
        fs::set_permissions(at, Permissions::from_mode(0o755)).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "one");
    }

}
