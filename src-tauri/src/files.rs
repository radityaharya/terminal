//! Files of this computer that the app shows. Nothing in them is ever run.

use std::collections::BTreeSet;
use std::fs::{self, File, Metadata, Permissions};
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt, fchown};
use std::path::{Component, Path, PathBuf};
use std::sync::{Condvar, Mutex, PoisonError};
use std::time::Duration;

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
/// Larger pictures aren't shown, by their bytes on disk or once unpacked.
pub(crate) const PICTURE: u64 = 32 * 1024 * 1024;
const PIXELS: u64 = 100_000_000;
/// A PDF is held whole in memory while it is shown.
pub(crate) const PDF: u64 = 200 * 1024 * 1024;
/// The same for one that comes from the network.
const FETCHED: usize = 10 * 1024 * 1024;
const PATIENCE: Duration = Duration::from_secs(20);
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
    /// `data` is Base64.
    Picture { mime: String, data: String, size: f64, version: String },
    /// Its bytes are asked for apart. `version` changes when the file does.
    Pdf { size: f64, version: String },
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
    let meta = file.metadata()?;
    let size = meta.len();
    let mut file = file;
    let mut first = Vec::new();
    (&mut file).take(32).read_to_end(&mut first)?;
    if let Some(mime) = picture_kind(&first) {
        file.take(PICTURE).read_to_end(&mut first)?;
        return Ok(picture(mime, &first, size.max(first.len() as u64)));
    }
    // By its name too, so that a damaged one is called that and not shown as text.
    if is_pdf(path, &first) {
        return Ok(pdf_of(size, format!("{size}-{}-{}", meta.mtime(), meta.mtime_nsec())));
    }
    let file = io::Cursor::new(first).chain(file);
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

pub(crate) const TOO_LARGE_PDF: &str = "It is a PDF of more than 200 MB.";

pub(crate) fn is_pdf(path: &Path, first: &[u8]) -> bool {
    first.starts_with(b"%PDF-") || path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("pdf"))
}

pub(crate) fn pdf_of(size: u64, version: String) -> FileRead {
    if size > PDF { FileRead::Refused { reason: TOO_LARGE_PDF.into() } } else { FileRead::Pdf { size: size as f64, version } }
}

/// The bytes of a file that `read` called a PDF.
pub fn pdf(path: &Path) -> Result<Vec<u8>, String> {
    let failed = |error: io::Error| error.to_string();
    if !path.is_absolute() || !fs::metadata(path).map_err(failed)?.is_file() {
        return Err("This isn’t a file.".into());
    }
    let file = File::options().read(true).custom_flags(OFlag::O_NONBLOCK.bits()).open(path).map_err(failed)?;
    let mut bytes = Vec::new();
    file.take(PDF + 1).read_to_end(&mut bytes).map_err(failed)?;
    if bytes.len() as u64 > PDF {
        return Err(TOO_LARGE_PDF.into());
    }
    Ok(bytes)
}

pub(crate) fn picture_kind(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', b'\r', b'\n', 0x1a, b'\n', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', b'7' | b'9', b'a', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        _ => None,
    }
}

/// Width and height as the file states them, where that can be told.
fn dimensions(mime: &str, bytes: &[u8]) -> Option<(u64, u64)> {
    let number = |at: usize, length: usize, little: bool| -> Option<u64> {
        let part = bytes.get(at..at + length)?;
        let add = |sum: u64, &byte: &u8| (sum << 8) | u64::from(byte);
        Some(if little { part.iter().rev().fold(0, add) } else { part.iter().fold(0, add) })
    };
    match mime {
        "image/png" => Some((number(16, 4, false)?, number(20, 4, false)?)),
        "image/gif" => Some((number(6, 2, true)?, number(8, 2, true)?)),
        "image/webp" => match bytes.get(12..16)? {
            b"VP8X" => Some((number(24, 3, true)? + 1, number(27, 3, true)? + 1)),
            b"VP8L" => number(21, 4, true).map(|both| ((both & 0x3fff) + 1, ((both >> 14) & 0x3fff) + 1)),
            _ => Some((number(26, 2, true)? & 0x3fff, number(28, 2, true)? & 0x3fff)),
        },
        "image/jpeg" => {
            let mut at = 2;
            while *bytes.get(at)? == 0xff {
                let marker = *bytes.get(at + 1)?;
                if marker == 0xff {
                    at += 1;
                } else if matches!(marker, 0xc0..=0xcf) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
                    return Some((number(at + 7, 2, false)?, number(at + 5, 2, false)?));
                } else {
                    at += 2 + usize::try_from(number(at + 2, 2, false)?).ok()?;
                }
            }
            None
        }
        _ => None,
    }
}

pub(crate) fn picture(mime: &str, bytes: &[u8], size: u64) -> FileRead {
    let refused = |reason: &str| FileRead::Refused { reason: reason.into() };
    if size > PICTURE {
        return refused("It is a picture of more than 32 MB.");
    }
    if dimensions(mime, bytes).is_some_and(|(width, height)| width.saturating_mul(height) > PIXELS) {
        return refused("It is a picture of more than 100 million pixels.");
    }
    FileRead::Picture { mime: mime.into(), data: BASE64_STANDARD.encode(bytes), size: size as f64, version: version_of(bytes) }
}

/// A picture from the web, which is only asked for after a click.
pub async fn fetch(url: &str) -> FileRead {
    match fetched(url).await {
        Ok(read) => read,
        Err(reason) => FileRead::Refused { reason },
    }
}

async fn fetched(url: &str) -> Result<FileRead, String> {
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Only pictures from the web can be loaded.".into());
    }
    let failed = |error: reqwest::Error| if error.is_timeout() { "It took too long.".into() } else { "It couldn’t be reached.".to_string() };
    let client = reqwest::Client::builder().timeout(PATIENCE).build().map_err(failed)?;
    let mut response = client.get(url).send().await.map_err(failed)?;
    if !response.status().is_success() {
        return Err(format!("The server answered {}.", response.status()));
    }
    let svg = response.headers().get("content-type").and_then(|value| value.to_str().ok()).is_some_and(|value| value.starts_with("image/svg+xml"));
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failed)? {
        if bytes.len() + chunk.len() > FETCHED {
            return Err("It is more than 10 MB.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let mime = picture_kind(&bytes).or(svg.then_some("image/svg+xml")).ok_or("What came back isn’t a picture.")?;
    Ok(picture(mime, &bytes, bytes.len() as u64))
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
    // By where a link leads, and as a server's files are named: a login may lead back here.
    let Some(_turn) = turn(&target_of(path).to_string_lossy()) else { return FileSave::Failed { reason: BUSY.into() } };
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

pub(crate) const BUSY: &str = "Another save to this file or path hasn’t finished yet.";
/// How long a save waits for another before it says so.
const TURN_WAIT: Duration = Duration::from_secs(3);

static TAKEN: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
static FREED: Condvar = Condvar::new();

pub(crate) struct Turn(String);

impl Drop for Turn {
    fn drop(&mut self) {
        TAKEN.lock().unwrap_or_else(PoisonError::into_inner).remove(&self.0);
        FREED.notify_all();
    }
}

/// Saves of one file take turns: two at once would both look at it before either had written, and
/// one text would be lost unasked. `None` if the other one takes too long.
pub(crate) fn turn(file: &str) -> Option<Turn> {
    let taken = TAKEN.lock().unwrap_or_else(PoisonError::into_inner);
    let (mut taken, waited) = FREED.wait_timeout_while(taken, TURN_WAIT, |taken| taken.contains(file)).unwrap_or_else(PoisonError::into_inner);
    (!waited.timed_out()).then(|| {
        taken.insert(file.into());
        Turn(file.into())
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
    fn a_save_that_waits_too_long_for_another_is_told() {
        let first = turn("/srv/turns.txt").unwrap();
        assert!(turn("/srv/turns.txt").is_none());
        assert!(turn("/srv/other.txt").is_some());
        drop(first);
        assert!(turn("/srv/turns.txt").is_some());
    }

    #[test]
    fn pictures_are_known_by_their_bytes_and_huge_ones_are_refused() {
        let png = |width: u32, height: u32| [b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".as_slice(), &width.to_be_bytes(), &height.to_be_bytes(), &[0; 8]].concat();
        assert!(matches!(read_bytes(&png(4, 3)), FileRead::Picture { mime, size: 32.0, .. } if mime == "image/png"));
        assert!(matches!(read_bytes(&png(100_000, 100_000)), FileRead::Refused { .. }));
        let gif = [b"GIF89a".as_slice(), &[0xff; 4], &[0; 4]].concat();
        assert!(matches!(read_bytes(&gif), FileRead::Refused { .. }));
        let jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0, 30, 0, 40, 3];
        assert_eq!(dimensions("image/jpeg", &jpeg), Some((40, 30)));
        assert!(matches!(read_bytes(&jpeg), FileRead::Picture { mime, .. } if mime == "image/jpeg"));
        assert_eq!(text(read_bytes(b"GIF is a format")).0, "GIF is a format");
    }

    #[test]
    fn a_pdf_is_known_by_its_start_or_its_name() {
        let dir = tempfile::tempdir().unwrap();
        for (name, bytes, is) in [("a", &b"%PDF-1.7\n"[..], true), ("b.PDF", b"broken", true), ("c.txt", b"about %PDF-", false)] {
            let path = dir.path().join(name);
            fs::write(&path, bytes).unwrap();
            assert_eq!(matches!(read(&path, false), FileRead::Pdf { .. }), is, "{name}");
            assert_eq!(pdf(&path).unwrap(), bytes);
        }
        assert!(pdf(dir.path()).is_err());
    }

    #[test]
    fn a_picture_from_the_web_is_taken_only_if_it_is_one() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/a.gif", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for body in [b"GIF89a\x02\0\x01\0".to_vec(), b"<html>".to_vec(), vec![0; FETCHED + 1]] {
                let (mut stream, _) = listener.accept().unwrap();
                let _ = stream.read(&mut [0; 2048]);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(&[head.as_bytes(), &body].concat());
            }
        });
        let get = |url: &str| tauri::async_runtime::block_on(fetch(url));
        assert!(matches!(get(&url), FileRead::Picture { mime, .. } if mime == "image/gif"));
        assert_eq!(get(&url), FileRead::Refused { reason: "What came back isn’t a picture.".into() });
        assert_eq!(get(&url), FileRead::Refused { reason: "It is more than 10 MB.".into() });
        assert!(matches!(get("file:///etc/passwd"), FileRead::Refused { .. }));
    }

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
