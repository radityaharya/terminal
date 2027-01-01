//! Files of a server, over the connection its pane already has: a small SFTP client on the system's
//! ssh. Nothing is installed there, nothing from there is written to this disk, and all that the
//! server says is untrusted.

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
#[cfg(test)]
use std::process::Command;
#[cfg(test)]
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel, sync_channel};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::State;

use crate::files::{self, Encoding, FileRead, FileSave};
use crate::guard;
use crate::ssh::{Child, Exec};
use crate::share::{ANSWER, CLOSED, Connection, Shares, blocking};

/// What one read or write asks for, and how many are under way at once.
const CHUNK: usize = 32 * 1024;
const WINDOW: usize = 16;
/// No answer is longer than a chunk and its few fields.
const PACKET: usize = 256 * 1024;
/// A whole file, however slow the line.
const WHOLE_TIME: Duration = Duration::from_secs(180);
/// As many names as one row of a terminal can stand for.
const MOST_PATHS: usize = 400;
/// Links that lead to links.
const MOST_LINKS: usize = 40;
/// Names of a folder that are looked through for a file's other names.
const MOST_NAMES: usize = 20_000;

const NO_SFTP: &str = "This server doesn’t offer file access (SFTP), so its files can’t be opened here.";
const NONSENSE: &str = "This server’s file access answered with nonsense.";
const SILENT: &str = "The server took too long to answer.";
const STOPPED: &str = "It is no longer wanted.";
const UNSURE: &str = "The connection was lost at the last step, so it may or may not have been saved.";

const INIT: u8 = 1;
const VERSION: u8 = 2;
const OPEN: u8 = 3;
const CLOSE: u8 = 4;
const READ: u8 = 5;
const WRITE: u8 = 6;
const LSTAT: u8 = 7;
const FSTAT: u8 = 8;
const FSETSTAT: u8 = 10;
const OPENDIR: u8 = 11;
const READDIR: u8 = 12;
const REMOVE: u8 = 13;
const REALPATH: u8 = 16;
const STAT: u8 = 17;
const RENAME: u8 = 18;
const READLINK: u8 = 19;
const STATUS: u8 = 101;
const HANDLE: u8 = 102;
const DATA: u8 = 103;
const NAME: u8 = 104;
const ATTRS: u8 = 105;
const EXTENDED: u8 = 200;

const FOR_READING: u32 = 1;
const FOR_WRITING: u32 = 2;
const CREATE: u32 = 8;
const TRUNCATE: u32 = 16;
const NEW_ONLY: u32 = 32;

const OK: u32 = 0;
const END: u32 = 1;
const NOT_THERE: u32 = 2;
const DENIED: u32 = 3;

#[derive(Debug, PartialEq)]
enum Error {
    /// What the server refused, by its code. Its own words are never shown.
    Refused(u32),
    /// The session can't go on.
    Broken(&'static str),
}

type Result<T> = std::result::Result<T, Error>;

impl Error {
    fn words(&self) -> String {
        match self {
            Error::Refused(NOT_THERE) => "It isn’t there.".into(),
            Error::Refused(DENIED) => "You don’t have permission.".into(),
            Error::Refused(_) => "The server refused. Its disk may be full.".into(),
            Error::Broken(why) => (*why).into(),
        }
    }
}

/// What is known of a file there.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Attributes {
    size: Option<u64>,
    owner: Option<(u32, u32)>,
    mode: Option<u32>,
    /// To the second.
    changed: Option<u32>,
}

impl Attributes {
    fn is(&self, kind: u32) -> bool {
        self.mode.is_some_and(|mode| mode & 0o170_000 == kind)
    }

    fn is_file(&self) -> bool {
        self.is(0o100_000)
    }
}

/// The fields of a packet, one after another. Nothing is read past its end.
struct Fields<'a>(&'a [u8]);

impl<'a> Fields<'a> {
    fn take(&mut self, length: usize) -> Result<&'a [u8]> {
        if length > self.0.len() {
            return Err(Error::Broken(NONSENSE));
        }
        let (taken, left) = self.0.split_at(length);
        self.0 = left;
        Ok(taken)
    }

    fn number(&mut self) -> Result<u32> {
        Ok(u32::from_be_bytes(self.take(4)?.try_into().unwrap_or_default()))
    }

    fn long(&mut self) -> Result<u64> {
        Ok(u64::from_be_bytes(self.take(8)?.try_into().unwrap_or_default()))
    }

    fn string(&mut self) -> Result<&'a [u8]> {
        let length = self.number()?;
        self.take(length as usize)
    }

    fn attributes(&mut self) -> Result<Attributes> {
        let flags = self.number()?;
        let mut found = Attributes::default();
        if flags & 1 != 0 {
            found.size = Some(self.long()?);
        }
        if flags & 2 != 0 {
            found.owner = Some((self.number()?, self.number()?));
        }
        if flags & 4 != 0 {
            found.mode = Some(self.number()?);
        }
        if flags & 8 != 0 {
            self.number()?;
            found.changed = Some(self.number()?);
        }
        if flags & 0x8000_0000 != 0 {
            for _ in 0..self.number()? {
                self.string()?;
                self.string()?;
            }
        }
        Ok(found)
    }
}

/// The fields of a request.
#[derive(Default)]
struct Body(Vec<u8>);

impl Body {
    fn number(mut self, number: u32) -> Self {
        self.0.extend(number.to_be_bytes());
        self
    }

    fn long(mut self, number: u64) -> Self {
        self.0.extend(number.to_be_bytes());
        self
    }

    fn string(self, string: impl AsRef<[u8]>) -> Self {
        let string = string.as_ref();
        let mut body = self.number(string.len() as u32);
        body.0.extend(string);
        body
    }
}

/// The files this app made beside others and couldn't remove, each with the one it was made for.
/// No other is ever removed: a name like theirs may be a save under way, from another computer too.
static LEFT: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

struct Session {
    child: Child,
    send: Sender<Vec<u8>>,
    answers: Receiver<Result<(u8, Vec<u8>)>>,
    next: u32,
    /// The server's additions to the protocol.
    extensions: Vec<Vec<u8>>,
    /// How long one answer may take.
    patience: Duration,
    /// By when the whole of what is being done has to be done.
    deadline: Instant,
    broken: bool,
    /// The files read from this server, as they were then.
    seen: Arc<Mutex<HashMap<String, Seen>>>,
    /// Set when what is being read is no longer wanted.
    stop: Arc<AtomicBool>,
    /// The connection, for what SFTP has no word for.
    commands: Option<Arc<Connection>>,
}

enum Raw {
    Answer(FileRead),
    /// With what was known of the file when it was opened.
    Bytes(Vec<u8>, Attributes),
}

/// What a look at a file came to.
#[derive(Debug, PartialEq)]
enum Looked {
    /// As the interface has it.
    Same,
    Read(FileRead),
    /// A picture, whose bytes are still to be fetched.
    Picture,
}

/// A file as it was when it was last read. `version` is none where no text came of it.
struct Seen {
    of: Attributes,
    version: Option<String>,
}

impl Session {
    fn open(command: impl Into<Exec>, patience: Duration) -> Result<Self> {
        let mut child = command.into().spawn(true, false).map_err(|_| Error::Broken("Couldn’t open a session."))?;
        let (mut input, mut output) = (child.stdin.take().ok_or(Error::Broken(CLOSED))?, child.stdout.take().ok_or(Error::Broken(CLOSED))?);
        // Threads of their own, so that a server that neither reads nor answers can be given up on.
        let (send, sending) = channel::<Vec<u8>>();
        thread::spawn(move || {
            for packet in sending {
                if input.write_all(&packet).is_err() {
                    break;
                }
            }
        });
        let (answered, answers) = sync_channel(WINDOW);
        thread::spawn(move || {
            loop {
                let answer = packet(&mut output);
                let over = answer.is_err();
                if answered.send(answer).is_err() || over {
                    break;
                }
            }
        });
        let mut session = Self { child, send, answers, next: 0, extensions: Vec::new(), patience, deadline: Instant::now() + patience, broken: false, seen: Arc::default(), stop: Arc::default(), commands: None };
        session.put(INIT, &Body::default().number(3).0)?;
        let (kind, data) = session.answer()?;
        if kind != VERSION {
            return Err(Error::Broken(NONSENSE));
        }
        let mut fields = Fields(&data);
        fields.number()?;
        while !fields.0.is_empty() {
            session.extensions.push(fields.string()?.to_vec());
            fields.string()?;
        }
        Ok(session)
    }

    fn has(&self, extension: &str) -> bool {
        self.extensions.iter().any(|name| name == extension.as_bytes())
    }

    fn put(&mut self, kind: u8, body: &[u8]) -> Result<()> {
        let length = (body.len() + 1) as u32;
        let packet = [&length.to_be_bytes()[..], &[kind], body].concat();
        self.send.send(packet).map_err(|_| self.broke(CLOSED))
    }

    fn broke(&mut self, why: &'static str) -> Error {
        self.broken = true;
        Error::Broken(why)
    }

    fn answer(&mut self) -> Result<(u8, Vec<u8>)> {
        let wait = self.patience.min(self.deadline.saturating_duration_since(Instant::now()));
        match self.answers.recv_timeout(wait) {
            Ok(Ok(answer)) => Ok(answer),
            Ok(Err(Error::Broken(why))) => Err(self.broke(why)),
            Ok(Err(error)) => Err(error),
            Err(RecvTimeoutError::Timeout) => Err(self.broke(SILENT)),
            Err(RecvTimeoutError::Disconnected) => Err(self.broke(CLOSED)),
        }
    }

    fn request(&mut self, kind: u8, body: Body) -> Result<u32> {
        self.next = self.next.wrapping_add(1);
        let id = self.next;
        let body = [&id.to_be_bytes()[..], &body.0].concat();
        self.put(kind, &body)?;
        Ok(id)
    }

    /// The answer to one of the requests under way: its id, kind and fields.
    fn reply(&mut self) -> Result<(u32, u8, Vec<u8>)> {
        let (kind, mut data) = self.answer()?;
        if data.len() < 4 {
            return Err(self.broke(NONSENSE));
        }
        let rest = data.split_off(4);
        Ok((u32::from_be_bytes(data.try_into().unwrap_or_default()), kind, rest))
    }

    /// Asks one thing and waits for its answer, which is of this kind or a status.
    fn ask(&mut self, kind: u8, body: Body, wanted: u8) -> Result<Vec<u8>> {
        let id = self.request(kind, body)?;
        let (answered, kind, data) = self.reply()?;
        if answered != id {
            return Err(self.broke(NONSENSE));
        }
        if kind == STATUS {
            let code = Fields(&data).number()?;
            return if wanted == STATUS && code == OK { Ok(data) } else { Err(Error::Refused(code)) };
        }
        if kind != wanted {
            return Err(self.broke(NONSENSE));
        }
        Ok(data)
    }

    fn done(&mut self, kind: u8, body: Body) -> Result<()> {
        self.ask(kind, body, STATUS).map(drop)
    }

    fn attributes(&mut self, kind: u8, of: &[u8]) -> Result<Attributes> {
        let data = self.ask(kind, Body::default().string(of), ATTRS)?;
        Fields(&data).attributes()
    }

    /// The one name that REALPATH and READLINK answer with.
    fn name(&mut self, kind: u8, path: &str) -> Result<String> {
        let data = self.ask(kind, Body::default().string(path), NAME)?;
        let mut fields = Fields(&data);
        if fields.number()? != 1 {
            return Err(Error::Broken(NONSENSE));
        }
        let name = fields.string()?;
        // Longer than any system allows, or not a name this app can hand on as it is.
        if name.is_empty() || name.len() > 4096 || name.contains(&0) {
            return Err(Error::Broken(NONSENSE));
        }
        String::from_utf8(name.to_vec()).map_err(|_| Error::Refused(NOT_THERE))
    }

    fn open_file(&mut self, path: &str, how: u32, mode: Option<u32>) -> Result<Vec<u8>> {
        let body = Body::default().string(path).number(how);
        let body = match mode {
            Some(mode) => body.number(4).number(mode),
            None => body.number(0),
        };
        let data = self.ask(OPEN, body, HANDLE)?;
        Ok(Fields(&data).string()?.to_vec())
    }

    fn close(&mut self, handle: &[u8]) -> Result<()> {
        self.done(CLOSE, Body::default().string(handle))
    }

    /// The first `most` bytes of an open file.
    fn contents(&mut self, handle: &[u8], most: usize) -> Result<Vec<u8>> {
        let mut bytes = Vec::new();
        let mut end = most;
        let mut next = 0;
        let mut again = VecDeque::new();
        let mut under_way = HashMap::new();
        loop {
            // What is on its way would be taken for the answers to the next request.
            if self.stop.load(Ordering::Relaxed) {
                return Err(self.broke(STOPPED));
            }
            while under_way.len() < WINDOW {
                let (from, length) = match again.pop_front() {
                    Some(gap) => gap,
                    None if next < end => {
                        let part = (next, CHUNK.min(most - next));
                        next += part.1;
                        part
                    }
                    None => break,
                };
                let id = self.request(READ, Body::default().string(handle).long(from as u64).number(length as u32))?;
                under_way.insert(id, (from, length));
            }
            if under_way.is_empty() {
                break;
            }
            let (id, kind, data) = self.reply()?;
            let Some((from, length)) = under_way.remove(&id) else { return Err(self.broke(NONSENSE)) };
            match kind {
                DATA => {
                    let got = Fields(&data).string()?;
                    // None at all would be asked for again and again.
                    if got.is_empty() || got.len() > length {
                        return Err(self.broke(NONSENSE));
                    }
                    if bytes.len() < from + got.len() {
                        bytes.resize(from + got.len(), 0);
                    }
                    bytes[from..from + got.len()].copy_from_slice(got);
                    if got.len() < length {
                        again.push_back((from + got.len(), length - got.len()));
                    }
                }
                STATUS => match Fields(&data).number()? {
                    END => end = end.min(from),
                    code => return Err(self.broke_or(code)),
                },
                _ => return Err(self.broke(NONSENSE)),
            }
            again.retain(|&(from, _)| from < end);
        }
        bytes.truncate(end);
        Ok(bytes)
    }

    /// A refusal in the middle of many requests leaves answers on the way, so the session ends.
    fn broke_or(&mut self, code: u32) -> Error {
        self.broken = true;
        Error::Refused(code)
    }

    fn put_contents(&mut self, handle: &[u8], bytes: &[u8]) -> Result<()> {
        let mut parts = bytes.chunks(CHUNK).enumerate();
        let mut under_way = 0;
        loop {
            while under_way < WINDOW {
                let Some((at, part)) = parts.next() else { break };
                self.request(WRITE, Body::default().string(handle).long((at * CHUNK) as u64).string(part))?;
                under_way += 1;
            }
            if under_way == 0 {
                return Ok(());
            }
            let (_, kind, data) = self.reply()?;
            under_way -= 1;
            if kind != STATUS {
                return Err(self.broke(NONSENSE));
            }
            let code = Fields(&data).number()?;
            if code != OK {
                return Err(self.broke_or(code));
            }
        }
    }

    /// Which of these names are files, each as a full path. Relative ones start at `folder`.
    fn find(&mut self, folder: Option<&str>, paths: &[String]) -> Result<Vec<Option<String>>> {
        let home = paths.iter().any(|path| path == "~" || path.starts_with("~/")).then(|| self.name(REALPATH, ".")).transpose()?;
        let full: Vec<_> = paths.iter().take(MOST_PATHS).map(|path| whole(home.as_deref(), folder, path)).collect();
        // All are asked at once, so that a slow line is waited for only once.
        let mut under_way = HashMap::new();
        for (at, path) in full.iter().enumerate() {
            if let Some(path) = path {
                under_way.insert(self.request(STAT, Body::default().string(path))?, at);
            }
        }
        let mut files = vec![false; full.len()];
        while !under_way.is_empty() {
            let (id, kind, data) = self.reply()?;
            let Some(at) = under_way.remove(&id) else { return Err(self.broke(NONSENSE)) };
            files[at] = kind == ATTRS && Fields(&data).attributes()?.is_file();
        }
        let mut found = vec![None; paths.len()];
        for (at, path) in full.into_iter().enumerate() {
            let Some(path) = path.filter(|_| files[at]) else { continue };
            // `..` after a link leads elsewhere than the text suggests, so the server has to say where.
            found[at] = if path.split('/').any(|part| part == "..") { self.name(REALPATH, &path).ok() } else { Some(path) };
        }
        Ok(found)
    }

    /// Reads the file unless it looks as it did when `known` was read from it.
    /// Another version of the same size, written within the same second, looks the same: saving
    /// compares the contents and finds it.
    fn read_again(&mut self, path: &str, head: bool, known: Option<&str>) -> Result<Looked> {
        let seen = guard(&self.seen).get(path).map(|seen| (seen.of, seen.version.clone()));
        if let Some((of, version)) = seen {
            if (version.is_none() || version.as_deref() == known) && self.attributes(STAT, path.as_bytes())? == of {
                return Ok(match version {
                    Some(_) => Looked::Same,
                    None => Looked::Read(FileRead::Binary { size: of.size.unwrap_or(0) as f64 }),
                });
            }
        }
        self.look(path, head)
    }

    /// Opens a file to read it, and says what is known of it. None for what isn't a file.
    fn opened(&mut self, path: &str) -> Result<Option<(Vec<u8>, Attributes)>> {
        // Looked at before it is opened, as opening a pipe or a device can do something.
        if !path.starts_with('/') || !self.attributes(STAT, path.as_bytes())?.is_file() {
            return Ok(None);
        }
        let handle = self.open_file(path, FOR_READING, None)?;
        let of = self.attributes(FSTAT, &handle)?;
        Ok(Some((handle, of)))
    }

    /// The bytes of a file as they are, at most one more than `most`, which tells that there is more.
    /// `start` looks at the first of them and at the size that was said, and may answer without the rest.
    fn raw(&mut self, path: &str, most: usize, start: impl FnOnce(&[u8], u64) -> Option<FileRead>) -> Result<Raw> {
        let Some((handle, of)) = self.opened(path)? else { return Ok(Raw::Answer(FileRead::Special)) };
        let first = self.contents(&handle, CHUNK)?;
        if let Some(answer) = start(&first, of.size.unwrap_or(0)) {
            self.close(&handle)?;
            return Ok(Raw::Answer(answer));
        }
        let bytes = self.contents(&handle, most + 1)?;
        self.close(&handle)?;
        Ok(Raw::Bytes(bytes, of))
    }

    /// The picture that the file is by its first bytes, within the limits of one on this computer.
    fn picture(&mut self, path: &str) -> Result<FileRead> {
        guard(&self.seen).remove(path);
        let raw = self.raw(path, files::PICTURE as usize, |first, size| match files::picture_kind(first) {
            None => Some(FileRead::Binary { size: size as f64 }),
            // What the start already rules out isn't fetched.
            Some(mime) => Some(files::picture(mime, first, size)).filter(|read| matches!(read, FileRead::Refused { .. })),
        })?;
        let (bytes, of) = match raw {
            Raw::Answer(answer) => return Ok(answer),
            Raw::Bytes(bytes, of) => (bytes, of),
        };
        let size = of.size.unwrap_or(0).max(bytes.len() as u64);
        // It may be another by now.
        let Some(mime) = files::picture_kind(&bytes) else { return Ok(FileRead::Binary { size: size as f64 }) };
        let read = files::picture(mime, &bytes, size);
        if let FileRead::Picture { version, .. } = &read {
            if of.size.is_some() && of.changed.is_some() {
                guard(&self.seen).insert(path.into(), Seen { of, version: Some(version.clone()) });
            }
        }
        Ok(read)
    }

    /// The bytes of a file that was looked at and found to be a PDF.
    fn pdf(&mut self, path: &str) -> Result<std::result::Result<Vec<u8>, String>> {
        let raw = self.raw(path, files::PDF as usize, |_, size| (size > files::PDF).then(|| files::pdf_of(size, String::new())))?;
        Ok(match raw {
            Raw::Answer(FileRead::Refused { reason }) => Err(reason),
            Raw::Answer(_) => Err("This isn’t a file.".into()),
            Raw::Bytes(bytes, _) if bytes.len() as u64 > files::PDF => Err(files::TOO_LARGE_PDF.into()),
            Raw::Bytes(bytes, _) => Ok(bytes),
        })
    }

    /// A picture that a document names, which may be an SVG, and that is text.
    fn beside(&mut self, path: &str) -> Result<FileRead> {
        if path.to_ascii_lowercase().ends_with(".svg") {
            if let Looked::Read(read) = self.look(path, false)? {
                return Ok(read);
            }
        }
        self.picture(path)
    }

    fn look(&mut self, path: &str, head: bool) -> Result<Looked> {
        guard(&self.seen).remove(path);
        let Some((handle, of)) = self.opened(path)? else { return Ok(Looked::Read(FileRead::Special)) };
        let size = of.size.unwrap_or(0);
        let first = self.contents(&handle, 32)?;
        if files::picture_kind(&first).is_some() {
            self.close(&handle)?;
            return Ok(Looked::Picture);
        }
        if files::is_pdf(std::path::Path::new(path), &first) {
            self.close(&handle)?;
            let version = format!("{size}-{}", of.changed.unwrap_or(0));
            if of.size.is_some() && of.changed.is_some() {
                guard(&self.seen).insert(path.into(), Seen { of, version: Some(version.clone()) });
            }
            return Ok(Looked::Read(files::pdf_of(size, version)));
        }
        if size > files::WHOLE && !head {
            self.close(&handle)?;
            return Ok(Looked::Read(FileRead::Large { size: size as f64 }));
        }
        let most = if head { files::HEAD } else { files::WHOLE } as usize;
        // One more than wanted tells whether there is more, whatever size was said.
        let mut bytes = self.contents(&handle, most + 1)?;
        self.close(&handle)?;
        let cut = bytes.len() > most;
        if cut && !head {
            return Ok(Looked::Read(FileRead::Large { size: size.max(bytes.len() as u64) as f64 }));
        }
        bytes.truncate(most);
        let version = files::version_of(&bytes);
        // Without a size and a time, a change couldn't be told from none.
        let known = of.size.is_some() && of.changed.is_some();
        let Some((text, encoding, lossy)) = files::decode(bytes, cut) else {
            if known {
                guard(&self.seen).insert(path.into(), Seen { of, version: None });
            }
            return Ok(Looked::Read(FileRead::Binary { size: size as f64 }));
        };
        let locked = if cut {
            Some("Only the first 1 MB is shown")
        } else if lossy {
            Some("Some of it isn’t text")
        } else if !self.may_write(path)? {
            Some("You don’t have permission to change it")
        } else {
            None
        };
        if known {
            guard(&self.seen).insert(path.into(), Seen { of, version: Some(version.clone()) });
        }
        Ok(Looked::Read(FileRead::Text { text, encoding, version, cut, locked: locked.map(str::to_string) }))
    }

    /// Opening it for writing, without emptying it, is the only way to ask.
    fn may_write(&mut self, path: &str) -> Result<bool> {
        match self.open_file(path, FOR_WRITING, None) {
            Ok(handle) => self.close(&handle).map(|()| true),
            Err(Error::Refused(_)) => Ok(false),
            Err(error) => Err(error),
        }
    }

    /// Where writing to `path` ends up, also when a link leads to nothing.
    fn target(&mut self, path: &str) -> Result<String> {
        let mut path = path.to_owned();
        for _ in 0..MOST_LINKS {
            match self.attributes(LSTAT, path.as_bytes()) {
                Ok(found) if found.is(0o120_000) => {
                    let to = self.name(READLINK, &path)?;
                    path = if to.starts_with('/') { to } else { format!("{}/{to}", folder_of(&path)) };
                }
                Ok(_) | Err(Error::Refused(NOT_THERE)) => return Ok(path),
                Err(error) => return Err(error),
            }
        }
        Err(Error::Refused(NOT_THERE))
    }

    /// Whether the file there is still the one that was read. None when it may be written.
    fn moved_on(&mut self, target: &str, expected: Option<&str>) -> Result<Option<FileSave>> {
        let Some(expected) = expected else { return Ok(None) };
        let handle = match self.open_file(target, FOR_READING, None) {
            Ok(handle) => handle,
            Err(Error::Refused(NOT_THERE)) => return Ok(Some(FileSave::Gone)),
            Err(error) => return Err(error),
        };
        let bytes = self.contents(&handle, files::WHOLE as usize + 1)?;
        self.close(&handle)?;
        Ok((files::version_of(&bytes) != expected).then_some(FileSave::Changed))
    }

    /// Whether the file has other names too. SFTP only tells that in the line of its folder's list,
    /// as `ls -l` writes it; where that isn't so, one name is all there is to know of.
    fn has_other_names(&mut self, path: &str) -> Result<bool> {
        let name = path.rsplit('/').next().unwrap_or_default().as_bytes();
        let Ok(data) = self.ask(OPENDIR, Body::default().string(folder_of(path)), HANDLE) else { return Ok(false) };
        let handle = Fields(&data).string()?.to_vec();
        let mut seen = 0;
        let mut others = false;
        'folder: while seen < MOST_NAMES {
            let data = match self.ask(READDIR, Body::default().string(&handle), NAME) {
                Ok(data) => data,
                Err(Error::Refused(END)) => break,
                Err(error) => return Err(error),
            };
            let mut fields = Fields(&data);
            let count = fields.number()?;
            if count == 0 {
                break;
            }
            for _ in 0..count {
                let (found, line) = (fields.string()?, fields.string()?);
                fields.attributes()?;
                seen += 1;
                if found == name {
                    let links = String::from_utf8_lossy(line).split_whitespace().nth(1).and_then(|links| links.parse::<u32>().ok());
                    others = links.is_some_and(|links| links > 1);
                    break 'folder;
                }
            }
        }
        self.close(&handle)?;
        Ok(others)
    }

    /// Writes over the file as `files::write` does here: in one step, with its permissions and owner,
    /// and never over another version without being told to.
    fn write(&mut self, path: &str, bytes: &[u8], expected: Option<&str>, in_place: bool) -> Result<FileSave> {
        let saved = self.put_in_place(path, bytes, expected, in_place)?;
        if matches!(saved, FileSave::Saved { .. }) {
            self.clear_left(path, bytes);
        }
        Ok(saved)
    }

    /// Takes away what an earlier save of this file couldn't, once nothing is only in there.
    fn clear_left(&mut self, path: &str, saved: &[u8]) {
        let left: Vec<String> = guard(&LEFT).iter().filter(|(of, _)| of == path).map(|(_, left)| left.clone()).collect();
        for left in left {
            let Ok(handle) = self.open_file(&left, FOR_READING, None) else { continue };
            let held = self.contents(&handle, saved.len() + 1);
            let _ = self.close(&handle);
            if held.is_ok_and(|held| saved.starts_with(&held)) && self.done(REMOVE, Body::default().string(&left)).is_ok() {
                guard(&LEFT).retain(|(_, other)| *other != left);
            }
        }
    }

    fn put_in_place(&mut self, path: &str, bytes: &[u8], expected: Option<&str>, in_place: bool) -> Result<FileSave> {
        // Whatever comes of it, the next look reads the file.
        guard(&self.seen).remove(path);
        let target = self.target(path)?;
        // By the path alone: two logins don't say whether they reach the same server.
        let Some(_turn) = files::turn(&target) else { return Ok(FileSave::Failed { reason: files::BUSY.into() }) };
        let old = match self.attributes(STAT, target.as_bytes()) {
            Ok(found) if !found.is_file() => return Ok(FileSave::Failed { reason: "It isn’t a file any more.".into() }),
            Ok(found) => Some(found),
            Err(Error::Refused(NOT_THERE)) => None,
            Err(error) => return Err(error),
        };
        if let Some(changed) = self.moved_on(&target, expected)? {
            return Ok(changed);
        }
        // Putting another file in its place would get around this.
        if old.is_some() && !self.may_write(&target)? {
            return Ok(FileSave::Failed { reason: "You don’t have permission to change it.".into() });
        }
        let saved = FileSave::Saved { version: files::version_of(bytes) };
        if in_place {
            let handle = self.open_file(&target, FOR_WRITING | CREATE | TRUNCATE, None)?;
            self.put_contents(&handle, bytes)?;
            self.flush(&handle)?;
            let of = self.attributes(FSTAT, &handle)?;
            self.close(&handle)?;
            self.remember(path, of, bytes);
            return Ok(saved);
        }
        if old.is_some() {
            if !self.has("posix-rename@openssh.com") {
                return Ok(FileSave::InPlace { reason: "this server can’t replace a file in one step".into() });
            }
            if self.has_other_names(&target)? {
                return Ok(FileSave::InPlace { reason: "it has another name elsewhere".into() });
            }
        }
        static SAVES: AtomicU32 = AtomicU32::new(0);
        let time = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.subsec_nanos());
        let beside = format!("{}/.{time}-{}-{}.saving", folder_of(&target), std::process::id(), SAVES.fetch_add(1, Ordering::Relaxed));
        // A new file gets what the user's new files get.
        let mode = if old.is_some() { 0o600 } else { 0o666 };
        let handle = self.open_file(&beside, FOR_WRITING | CREATE | NEW_ONLY, Some(mode))?;
        let outcome = self.fill(path, &beside, &handle, &target, old, bytes, expected);
        // What is left beside it is of no use to anyone. Where it can't go now, its name is kept.
        if !matches!(outcome, Ok(FileSave::Saved { .. })) && (self.broken || self.done(REMOVE, Body::default().string(&beside)).is_err()) {
            guard(&LEFT).push((path.into(), beside));
        }
        outcome
    }

    fn flush(&mut self, handle: &[u8]) -> Result<()> {
        if !self.has("fsync@openssh.com") {
            return Ok(());
        }
        self.done(EXTENDED, Body::default().string("fsync@openssh.com").string(handle))
    }

    /// Writes the new file and puts it in the old one's place.
    #[allow(clippy::too_many_arguments)]
    fn fill(&mut self, path: &str, beside: &str, handle: &[u8], target: &str, old: Option<Attributes>, bytes: &[u8], expected: Option<&str>) -> Result<FileSave> {
        self.put_contents(handle, bytes)?;
        if let Some(old) = old {
            let new = self.attributes(FSTAT, handle)?;
            if old.owner.is_some() && new.owner != old.owner {
                let (user, group) = old.owner.unwrap_or_default();
                if self.done(FSETSTAT, Body::default().string(handle).number(2).number(user).number(group)).is_err() {
                    return Ok(FileSave::InPlace { reason: "it belongs to another user or group".into() });
                }
            }
            // Last, as a change of owner takes some of these bits away.
            if let Some(mode) = old.mode {
                self.done(FSETSTAT, Body::default().string(handle).number(4).number(mode & 0o7777))?;
            }
        }
        // After the permissions, which a list has its own say in.
        if old.is_some()
            && let Some(server) = &self.commands
            && let Some(reason) = keep_access_list(server, target, beside)
        {
            // A lost connection says nothing either, and there is nothing to agree to then.
            self.attributes(STAT, target.as_bytes())?;
            return Ok(FileSave::InPlace { reason: reason.into() });
        }
        self.flush(handle)?;
        // Of the new file itself, which renaming leaves as it is.
        let of = self.attributes(FSTAT, handle)?;
        self.close(handle)?;
        // Once more, as writing took a moment.
        if let Some(changed) = self.moved_on(target, expected)? {
            return Ok(changed);
        }
        let replaced = if old.is_some() {
            self.done(EXTENDED, Body::default().string("posix-rename@openssh.com").string(beside).string(target))
        } else {
            // Plain renaming refuses a name that is taken, which is right for a file that was gone.
            self.done(RENAME, Body::default().string(beside).string(target))
        };
        match replaced {
            Err(Error::Broken(_)) => Err(Error::Broken(UNSURE)),
            replaced => replaced.map(|()| {
                self.remember(path, of, bytes);
                FileSave::Saved { version: files::version_of(bytes) }
            }),
        }
    }

    /// What was just written is known, so the next look needn't fetch it.
    fn remember(&mut self, path: &str, of: Attributes, bytes: &[u8]) {
        // Only what a look would take for the same text again.
        let text = bytes.len() as u64 <= files::WHOLE && files::picture_kind(bytes).is_none() && !files::is_pdf(std::path::Path::new(path), bytes);
        if text && of.size == Some(bytes.len() as u64) && of.changed.is_some() {
            guard(&self.seen).insert(path.into(), Seen { of, version: Some(files::version_of(bytes)) });
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The next packet: its kind and what follows. A length that no honest answer has ends it.
fn packet(from: &mut impl Read) -> Result<(u8, Vec<u8>)> {
    let mut head = [0; 5];
    from.read_exact(&mut head).map_err(|_| Error::Broken(CLOSED))?;
    let length = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
    if length == 0 || length > PACKET {
        return Err(Error::Broken(NONSENSE));
    }
    let mut data = vec![0; length - 1];
    from.read_exact(&mut data).map_err(|_| Error::Broken(CLOSED))?;
    Ok((head[4], data))
}

/// Run with the old file and the new one. SFTP carries no access lists (ACLs), so the server's own
/// tools copy them, and where they can't, its `ls` says whether there is one to lose.
const ACCESS_LIST: &str = r#"exec 2>/dev/null
list=$(getfacl -cp -- "$1") && printf '%s\n' "$list" | setfacl --set-file=- -- "$2" && echo '@rh kept' && exit
case $(ls -ld -- "$1") in ??????????+*) echo '@rh list' ;; -*) echo '@rh none' ;; esac"#;

/// Why the new file can't take the old one's place without losing its access list, if it can't.
fn keep_access_list(server: &Connection, old: &str, new: &str) -> Option<&'static str> {
    let words = ["sh", "-c", ACCESS_LIST, "sh", old, new].map(String::from);
    let said = server.run_words(&words, ANSWER).map(|output| String::from_utf8_lossy(&output.out).into_owned()).unwrap_or_default();
    match said.lines().rev().find_map(|line| line.strip_prefix("@rh ")) {
        Some("kept" | "none") => None,
        Some(_) => Some("it has an access list, which this server can’t copy"),
        None => Some("this server won’t say whether it has an access list, which could be lost"),
    }
}

fn folder_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(0) => "/",
        Some(at) => &path[..at],
        None => ".",
    }
}

/// The full path a name in the terminal stands for, if it can be told.
fn whole(home: Option<&str>, folder: Option<&str>, path: &str) -> Option<String> {
    let full = if path.starts_with('/') {
        path.to_owned()
    } else if let Some(rest) = path.strip_prefix("~/") {
        format!("{}/{rest}", home?)
    } else if path.starts_with('~') {
        return None;
    } else {
        format!("{}/{path}", folder?)
    };
    let parts: Vec<&str> = full.split('/').filter(|part| !part.is_empty() && *part != ".").collect();
    Some(format!("/{}", parts.join("/")))
}

/// What is in front of each shell on this connection and the folder it is in, read from /proc by a
/// channel beside them: which of them a name was printed by isn't known.
pub(crate) const WHERE: &str = r#"exec sh -c 'exec 2>/dev/null; set -- $(cat /proc/[0-9]*/stat | awk -v p="$PPID" "NF > 40 && sub(/.*[)] /, \"\") && \$2 == p && \$5 != 0 { print \$6 }"); echo "@rh $#"; for t; do printf "%s\0%s\0" "$(cat /proc/$t/comm)" "$(readlink /proc/$t/cwd)"; done'"#;

/// Programs whose output names files of another machine or a container.
const ELSEWHERE: [&str; 8] = ["ssh", "mosh-client", "docker", "podman", "kubectl", "machinectl", "lxc", "chroot"];
/// Programs behind which the folder can't be told.
const HIDING: [&str; 5] = ["sudo", "su", "tmux: client", "screen", "zellij"];

#[derive(Debug, PartialEq)]
enum Place {
    /// Not known, so only full paths and those from home are links.
    Unknown,
    Folder(String),
    /// What is on screen names files of somewhere else.
    Elsewhere,
}

/// Only what holds for every shell is certain.
fn place(output: &str) -> Place {
    let Some((count, shells)) = output.find("@rh ").and_then(|at| output[at + 4..].split_once('\n')) else { return Place::Unknown };
    let fields: Vec<&str> = shells.split_terminator('\0').collect();
    if count.parse::<usize>().ok().and_then(|count| count.checked_mul(2)) != Some(fields.len()) {
        return Place::Unknown;
    }
    let mut places = fields.chunks_exact(2).map(|shell| place_of(shell[0], shell[1]));
    let Some(first) = places.next() else { return Place::Unknown };
    if places.all(|other| other == first) { first } else { Place::Unknown }
}

fn place_of(front: &str, folder: &str) -> Place {
    if ELSEWHERE.contains(&front) {
        Place::Elsewhere
    } else if HIDING.contains(&front) || !folder.starts_with('/') || folder.ends_with(" (deleted)") {
        Place::Unknown
    } else {
        Place::Folder(folder.into())
    }
}

/// The same as a folder alone, where it is certain.
pub(crate) fn folder_of_shell(output: &str) -> Option<String> {
    match place(output) {
        Place::Folder(folder) => Some(folder),
        _ => None,
    }
}

/// One server's session, opened when first needed and kept while its connection is.
struct Kept {
    connection: Arc<Connection>,
    session: Mutex<Option<Session>>,
    /// A second one for pictures, so that a save never waits behind one.
    aside: Mutex<Option<Session>>,
    seen: Arc<Mutex<HashMap<String, Seen>>>,
}

impl Kept {
    /// Does something over the session, on a new one if the last one broke.
    fn with<T>(&self, run: impl FnOnce(&mut Session) -> Result<T>) -> std::result::Result<T, String> {
        let mut held = guard(&self.session);
        self.open(&mut held)?;
        Self::run(&mut held, run)
    }

    /// Reads something large, one at a time, until `stop` is set.
    fn fetch<T>(&self, stop: &Arc<AtomicBool>, run: impl FnOnce(&mut Session) -> Result<T>) -> std::result::Result<T, String> {
        let mut held = guard(&self.aside);
        if stop.load(Ordering::Relaxed) {
            return Err(STOPPED.into());
        }
        // A server may allow one session only, and then the picture goes over that one.
        if self.open(&mut held).is_err() {
            held = guard(&self.session);
            self.open(&mut held)?;
        }
        let read = Self::run(&mut held, |session| {
            session.stop = stop.clone();
            let read = run(session);
            session.stop = Arc::default();
            read
        });
        match read {
            Err(_) if !self.connection.alive() => Err(CLOSED.into()),
            read => read,
        }
    }

    fn open(&self, held: &mut Option<Session>) -> std::result::Result<(), String> {
        if held.as_mut().is_some_and(|session| session.broken || !matches!(session.child.try_wait(), Ok(None))) {
            *held = None;
        }
        if held.is_none() {
            *held = Some(Session::open(self.connection.sftp(), ANSWER).map_err(|error| match error {
                // ssh ends at once when the server refuses, as it does when the connection is gone.
                Error::Broken(why) if why != SILENT && self.connection.alive() => NO_SFTP.to_string(),
                error => error.words(),
            })?);
            if let Some(session) = held {
                session.seen = self.seen.clone();
                session.commands = Some(self.connection.clone());
            }
        }
        Ok(())
    }

    fn run<T>(held: &mut Option<Session>, run: impl FnOnce(&mut Session) -> Result<T>) -> std::result::Result<T, String> {
        let session = held.as_mut().ok_or(CLOSED)?;
        session.deadline = Instant::now() + WHOLE_TIME;
        let done = run(session);
        if session.broken {
            *held = None;
        }
        done.map_err(|error| error.words())
    }
}

/// Errors that say something of the file are answers, and the rest are failures.
fn answered(read: Result<FileRead>) -> Result<FileRead> {
    match read {
        Err(Error::Refused(NOT_THERE)) => Ok(FileRead::Missing),
        Err(Error::Refused(code)) => Ok(FileRead::Refused { reason: if code == DENIED { "You don’t have permission to read it.".into() } else { Error::Refused(code).words() } }),
        read => read,
    }
}

#[derive(Default)]
pub struct ServerFiles {
    kept: Mutex<HashMap<String, Arc<Kept>>>,
    /// Set to give up on the pictures an open file waits for, by the file.
    wanted: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl ServerFiles {
    fn of(&self, shares: &Shares, machine: &str) -> std::result::Result<Arc<Kept>, String> {
        if let Some(kept) = guard(&self.kept).get(machine) {
            return Ok(kept.clone());
        }
        let connection = shares.find(machine)?;
        let kept = guard(&self.kept).entry(machine.into()).or_insert_with(|| Arc::new(Kept { connection, session: Mutex::default(), aside: Mutex::default(), seen: Arc::default() })).clone();
        Ok(kept)
    }
}

/// An open file holds its server's connection, so closing the terminal beside it doesn't cut it off.
/// `terminals` are those a terminal is on, where a session that looked for paths may stay. All else is let go.
#[tauri::command]
pub async fn keep_server_files(shares: State<'_, Shares>, files: State<'_, ServerFiles>, machines: Vec<String>, terminals: Vec<String>) -> std::result::Result<(), String> {
    let kept: Vec<_> = machines.iter().filter_map(|machine| files.of(&shares, machine).ok()).collect();
    let dropped: Vec<_> = {
        let mut held = guard(&files.kept);
        let gone: Vec<String> = held.keys().filter(|machine| !machines.contains(machine) && !terminals.contains(machine)).cloned().collect();
        gone.iter().filter_map(|machine| held.remove(machine)).collect()
    };
    blocking(move || {
        drop(dropped);
        // A session under way is what keeps ssh from ending the connection.
        for kept in kept {
            let _ = kept.with(|_| Ok(()));
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn find_server_files(shares: State<'_, Shares>, files: State<'_, ServerFiles>, machine: String, paths: Vec<String>) -> std::result::Result<Vec<Option<String>>, String> {
    let kept = files.of(&shares, &machine)?;
    blocking(move || {
        let relative = paths.iter().any(|path| !path.starts_with('/') && !path.starts_with('~'));
        let place = if relative { place(&String::from_utf8_lossy(&kept.connection.run(WHERE, 16 * 1024, ANSWER)?.out)) } else { Place::Unknown };
        let folder = match place {
            Place::Elsewhere => return Ok(vec![None; paths.len()]),
            Place::Folder(folder) => Some(folder),
            Place::Unknown => None,
        };
        match kept.with(|session| session.find(folder.as_deref(), &paths)) {
            // Full paths stay links, so that a click can say why nothing opens.
            Err(why) if why == NO_SFTP => Ok(paths.iter().map(|path| path.starts_with('/').then(|| path.clone())).collect()),
            found => found,
        }
    })
    .await
}

/// Nothing when the file looks as `known` was read from it. `owner` is the open file that asks.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn read_server_file(shares: State<'_, Shares>, files: State<'_, ServerFiles>, machine: String, path: String, head: bool, known: Option<String>, owner: String) -> std::result::Result<Option<FileRead>, String> {
    let kept = files.of(&shares, &machine)?;
    let stop = guard(&files.wanted).entry(owner).or_default().clone();
    blocking(move || {
        let looked = kept.with(|session| match session.read_again(&path, head, known.as_deref()) {
            Err(error) => answered(Err(error)).map(Looked::Read),
            looked => looked,
        })?;
        Ok(match looked {
            Looked::Same => None,
            Looked::Read(read) => Some(read),
            Looked::Picture => Some(kept.fetch(&stop, |session| answered(session.picture(&path)))?),
        })
    })
    .await
}

/// A picture that the open file `owner` names, from its own server.
#[tauri::command]
pub async fn read_server_picture(shares: State<'_, Shares>, files: State<'_, ServerFiles>, machine: String, path: String, owner: String) -> std::result::Result<FileRead, String> {
    let kept = files.of(&shares, &machine)?;
    let stop = guard(&files.wanted).entry(owner).or_default().clone();
    blocking(move || kept.fetch(&stop, |session| answered(session.beside(&path)))).await
}

/// The bytes of a PDF that the open file `owner` shows, from its own server.
#[tauri::command]
pub async fn read_server_pdf(shares: State<'_, Shares>, files: State<'_, ServerFiles>, machine: String, path: String, owner: String) -> std::result::Result<tauri::ipc::Response, String> {
    let kept = files.of(&shares, &machine)?;
    let stop = guard(&files.wanted).entry(owner).or_default().clone();
    let bytes = blocking(move || kept.fetch(&stop, |session| session.pdf(&path))).await??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// The file was closed, so what it still waits for is left.
#[tauri::command]
pub fn stop_server_reads(files: State<'_, ServerFiles>, owner: String) {
    if let Some(stop) = guard(&files.wanted).remove(&owner) {
        stop.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn write_server_file(shares: State<'_, Shares>, files: State<'_, ServerFiles>, machine: String, path: String, text: String, encoding: Encoding, expected: Option<String>, in_place: bool) -> std::result::Result<FileSave, String> {
    let kept = files.of(&shares, &machine)?;
    blocking(move || {
        let bytes = match files::encode(&text, encoding) {
            Ok(bytes) => bytes,
            Err(reason) => return Ok(FileSave::Failed { reason }),
        };
        let saved = kept.with(|session| match session.write(&path, &bytes, expected.as_deref(), in_place) {
            Err(Error::Refused(DENIED)) => Ok(FileSave::Failed { reason: "You may not write in its folder.".into() }),
            saved => saved,
        });
        match saved {
            // Every other failure leaves the file as it was, which the interface says.
            Err(reason) if reason != UNSURE => Ok(FileSave::Failed { reason }),
            saved => saved,
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::os::unix::fs::{MetadataExt, PermissionsExt, symlink};
    use std::path::Path;

    use super::*;

    #[test]
    fn of_two_saves_at_once_over_two_sessions_one_is_told() {
        let (Some(mut first), Some(mut second)) = (served(), served()) else { return };
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("both.txt").display().to_string();
        for _ in 0..50 {
            fs::write(&file, "one").unwrap();
            let read = files::version_of(b"one");
            let (a, b) = thread::scope(|scope| {
                let a = scope.spawn(|| first.write(&file, b"from a", Some(&read), false).unwrap());
                let b = scope.spawn(|| second.write(&file, b"from b", Some(&read), false).unwrap());
                (a.join().unwrap(), b.join().unwrap())
            });
            assert!(matches!((&a, &b), (FileSave::Saved { .. }, FileSave::Changed) | (FileSave::Changed, FileSave::Saved { .. })), "{a:?} {b:?}");
        }
    }

    #[test]
    fn a_leftover_of_its_own_goes_once_all_in_it_is_saved() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let at = |name: &str| folder.path().join(name).display().to_string();
        let file = at("kept.txt");
        for (name, text) in [(".half.saving", "new te"), (".other.saving", "typed and lost"), (".theirs.saving", "new te")] {
            fs::write(at(name), text).unwrap();
        }
        guard(&LEFT).extend([(file.clone(), at(".half.saving")), (file.clone(), at(".other.saving"))]);
        assert!(matches!(session.write(&file, b"new text", None, false), Ok(FileSave::Saved { .. })));
        assert_eq!([".half.saving", ".other.saving", ".theirs.saving"].map(|name| Path::new(&at(name)).exists()), [false, true, true]);
    }

    #[test]
    fn what_was_saved_isnt_fetched_again_until_it_changes() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("list.txt");
        let file = path.display().to_string();
        fs::write(&path, "one").unwrap();
        for (text, in_place) in [("two", false), ("three", true)] {
            let Ok(FileSave::Saved { version }) = session.write(&file, text.as_bytes(), None, in_place) else { panic!("not saved") };
            assert_eq!(session.read_again(&file, false, Some(&version)).unwrap(), Looked::Same);
            fs::write(&path, "another one").unwrap();
            assert!(matches!(session.read_again(&file, false, Some(&version)).unwrap(), Looked::Read(FileRead::Text { .. })));
        }
    }

    #[test]
    fn a_save_keeps_the_access_list_or_says_that_it_cannot() {
        let Some(mut session) = served() else { return };
        let (folder, server) = crate::share::tests::far();
        session.commands = Some(server);
        let path = folder.path().join("shared.txt");
        let file = path.display().to_string();
        fs::write(&path, "old").unwrap();
        let list = |path: &Path| String::from_utf8(Command::new("getfacl").args(["-cp", "--"]).arg(path).output().unwrap().stdout).unwrap();
        if !Command::new("setfacl").args(["-m", "u:nobody:r--", "--", &file]).status().is_ok_and(|status| status.success()) {
            return;
        }
        let before = list(&path);
        let inode = fs::metadata(&path).unwrap().ino();
        assert!(matches!(session.write(&file, b"new", None, false), Ok(FileSave::Saved { .. })));
        assert_eq!((list(&path), fs::read_to_string(&path).unwrap()), (before.clone(), "new".into()));
        assert_ne!(fs::metadata(&path).unwrap().ino(), inode);

        // A server with `ls` and no tools for the lists.
        let bin = folder.path().join("bare");
        fs::create_dir(&bin).unwrap();
        symlink("/usr/bin/ls", bin.join("ls")).unwrap();
        let said = |path: &str| {
            let output = Command::new("/bin/sh").args(["-c", ACCESS_LIST, "sh", path, path]).env("PATH", &bin).output().unwrap();
            String::from_utf8(output.stdout).unwrap()
        };
        assert_eq!(said(&file), "@rh list\n");
        assert_eq!(said(&folder.path().join("ssh").display().to_string()), "@rh none\n");
        assert_eq!(said("/no/such/file"), "");
    }

    /// The system's own SFTP server as a plain child, without any network or login.
    fn served() -> Option<Session> {
        let server = ["/usr/lib/ssh/sftp-server", "/usr/lib/openssh/sftp-server", "/usr/libexec/openssh/sftp-server"].into_iter().find(|path| Path::new(path).exists())?;
        Some(Session::open(Command::new(server), ANSWER).unwrap())
    }

    impl Session {
        fn read(&mut self, path: &str, head: bool) -> Result<FileRead> {
            match self.look(path, head)? {
                Looked::Read(read) => Ok(read),
                Looked::Picture => self.picture(path),
                Looked::Same => unreachable!(),
            }
        }
    }

    fn text(read: FileRead) -> (String, String) {
        match read {
            FileRead::Text { text, version, .. } => (text, version),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn a_file_is_found_read_and_replaced_keeping_what_it_was() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let home = folder.path().display().to_string();
        let file = folder.path().join("it's a \"file\" שלום.txt");
        // Larger than one chunk and than one window.
        let long: String = (0..90_000).map(|line| format!("line {line}\r\n")).collect();
        fs::write(&file, &long).unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o751)).unwrap();
        symlink(&file, folder.path().join("link")).unwrap();
        let link = format!("{home}/link");
        let found = session.find(Some(&home), &["link".into(), "no".into(), ".".into(), format!("./{}", "link")]).unwrap();
        assert_eq!(found, [Some(link.clone()), None, None, Some(link.clone())]);
        assert_eq!(session.find(None, &["link".into()]).unwrap(), [None]);
        let (read, version) = text(session.read(&link, false).unwrap());
        assert_eq!(read, long);
        let before = fs::metadata(&file).unwrap().ino();
        let saved = session.write(&link, "new\r\n".repeat(20_000).as_bytes(), Some(&version), false).unwrap();
        assert!(matches!(saved, FileSave::Saved { .. }), "{saved:?}");
        assert_eq!(fs::read_to_string(&file).unwrap(), "new\r\n".repeat(20_000));
        assert_eq!(fs::metadata(&file).unwrap().mode() & 0o7777, 0o751);
        assert_ne!(fs::metadata(&file).unwrap().ino(), before);
        assert!(folder.path().join("link").is_symlink());
        // Another version is there by now, then none at all.
        assert_eq!(session.write(&link, b"mine", Some(&version), false), Ok(FileSave::Changed));
        fs::remove_file(&file).unwrap();
        assert_eq!(session.write(&link, b"mine", Some(&version), false), Ok(FileSave::Gone));
        assert!(matches!(session.write(&link, b"mine", None, false), Ok(FileSave::Saved { .. })));
        assert_eq!(fs::read_to_string(&file).unwrap(), "mine");
        assert_eq!(fs::read_dir(folder.path()).unwrap().count(), 2);
    }

    #[test]
    fn an_unchanged_file_is_not_read_again_and_saving_still_looks_inside() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("a");
        let path = file.display().to_string();
        fs::write(&file, "one").unwrap();
        let (_, version) = text(read_of(session.read_again(&path, false, None)));
        assert_eq!(session.read_again(&path, false, Some(&version)), Ok(Looked::Same));
        // The interface holds something else, or nothing.
        assert!(matches!(session.read_again(&path, false, None), Ok(Looked::Read(_))));
        // Made read-only, which leaves size and time as they were.
        fs::set_permissions(&file, fs::Permissions::from_mode(0o400)).unwrap();
        assert!(matches!(session.read_again(&path, false, Some(&version)), Ok(Looked::Read(FileRead::Text { locked: Some(_), .. }))));
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
        session.read_again(&path, false, None).unwrap();
        // Another version of the same size and time.
        let time = fs::metadata(&file).unwrap().modified().unwrap();
        fs::write(&file, "two").unwrap();
        fs::File::options().write(true).open(&file).unwrap().set_modified(time).unwrap();
        assert_eq!(session.read_again(&path, false, Some(&version)), Ok(Looked::Same));
        assert_eq!(session.write(&path, b"mine", Some(&version), false), Ok(FileSave::Changed));
        assert_eq!(text(read_of(session.read_again(&path, false, Some(&version)))).0, "two");
        fs::write(&file, "three").unwrap();
        assert!(matches!(session.read_again(&path, false, Some(&version)), Ok(Looked::Read(_))));
        fs::remove_file(&file).unwrap();
        assert_eq!(session.read_again(&path, false, Some(&version)), Err(Error::Refused(NOT_THERE)));
    }

    #[test]
    fn another_name_or_no_right_to_write_is_not_got_around() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("a");
        fs::write(&file, "old").unwrap();
        fs::hard_link(&file, folder.path().join("b")).unwrap();
        let path = file.display().to_string();
        assert!(matches!(session.write(&path, b"new", None, false), Ok(FileSave::InPlace { .. })));
        assert!(matches!(session.write(&path, b"new", None, true), Ok(FileSave::Saved { .. })));
        assert_eq!(fs::read_to_string(folder.path().join("b")).unwrap(), "new");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o400)).unwrap();
        assert!(matches!(session.read(&path, false), Ok(FileRead::Text { locked: Some(_), .. })));
        assert!(matches!(session.write(&path, b"newer", None, false), Ok(FileSave::Failed { .. })));
        assert_eq!(fs::read_to_string(&file).unwrap(), "new");
        assert!(!session.broken);
    }

    fn read_of(looked: Result<Looked>) -> FileRead {
        match looked {
            Ok(Looked::Read(read)) => read,
            other => panic!("{other:?}"),
        }
    }

    fn png(width: u32, height: u32, length: usize) -> Vec<u8> {
        let mut bytes = [b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".as_slice(), &width.to_be_bytes(), &height.to_be_bytes()].concat();
        bytes.resize(length, 0);
        bytes
    }

    #[test]
    fn a_pdf_is_known_by_its_start_or_its_name_and_held_to_the_limit() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("a");
        let path = file.display().to_string();
        fs::write(&file, b"%PDF-1.7\n").unwrap();
        let Ok(Looked::Read(FileRead::Pdf { version, .. })) = session.look(&path, false) else { panic!() };
        assert_eq!(session.read_again(&path, false, Some(&version)), Ok(Looked::Same));
        assert_eq!(session.pdf(&path), Ok(Ok(b"%PDF-1.7\n".to_vec())));
        fs::File::options().write(true).open(&file).unwrap().set_len(files::PDF + 1).unwrap();
        assert!(matches!(session.look(&path, false), Ok(Looked::Read(FileRead::Refused { .. }))));
        assert_eq!(session.pdf(&path), Ok(Err(files::TOO_LARGE_PDF.into())));
    }

    #[test]
    fn a_picture_is_known_by_its_bytes_and_held_to_the_limits() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("a.png");
        let path = file.display().to_string();
        fs::write(&file, png(4, 3, 100_000)).unwrap();
        assert_eq!(session.look(&path, false), Ok(Looked::Picture));
        let FileRead::Picture { mime, size, version, .. } = session.picture(&path).unwrap() else { panic!() };
        assert_eq!((mime.as_str(), size), ("image/png", 100_000.0));
        assert_eq!(session.read_again(&path, false, Some(&version)), Ok(Looked::Same));
        assert_eq!(session.read_again(&path, false, None), Ok(Looked::Picture));
        // Too many pixels, and too many bytes, which is told from the start alone.
        fs::write(&file, png(100_000, 100_000, 64)).unwrap();
        assert!(matches!(session.picture(&path), Ok(FileRead::Refused { .. })));
        fs::write(&file, png(4, 3, 64)).unwrap();
        fs::File::options().write(true).open(&file).unwrap().set_len(files::PICTURE + 1).unwrap();
        assert!(matches!(session.picture(&path), Ok(FileRead::Refused { .. })));
        // An SVG is text.
        let drawing = folder.path().join("b.SVG");
        fs::write(&drawing, "<svg xmlns=\"http://www.w3.org/2000/svg\"/>").unwrap();
        assert!(matches!(session.beside(&drawing.display().to_string()), Ok(FileRead::Text { .. })));
        // A name that says picture, with something else inside.
        fs::write(&file, "not a picture").unwrap();
        assert!(matches!(session.read(&path, false), Ok(FileRead::Text { .. })));
        assert!(matches!(session.picture(&path), Ok(FileRead::Binary { .. })));
        fs::write(&file, png(4, 3, 200_000)).unwrap();
        session.stop.store(true, Ordering::Relaxed);
        assert_eq!(session.picture(&path), Err(Error::Broken(STOPPED)));
        assert!(session.broken);
    }

    #[test]
    fn a_server_that_lies_about_a_picture_s_size_is_believed_no_further() {
        // It says 8 bytes, and then sends a PNG for as long as it is asked.
        let script = r#"
import struct, sys
def get(n):
    data = sys.stdin.buffer.read(n)
    if len(data) < n: sys.exit()
    return data
def send(kind, body):
    sys.stdout.buffer.write(struct.pack(">IB", len(body) + 1, kind) + body); sys.stdout.buffer.flush()
while True:
    length, kind = struct.unpack(">IB", get(5)); body = get(length - 1); id = body[:4]
    if kind == 1: send(2, struct.pack(">I", 3))
    elif kind in (17, 8): send(105, id + struct.pack(">IQIII", 13, 8, 0o100644, 1, 1))
    elif kind == 3: send(102, id + struct.pack(">I", 1) + b"h")
    elif kind == 4: send(101, id + struct.pack(">III", 0, 0, 0))
    elif kind == 5:
        at, wanted = struct.unpack(">QI", body[-12:])
        head = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR" + struct.pack(">II", 4, 3)
        data = (head + bytes(wanted))[:wanted] if at == 0 else bytes(wanted)
        send(103, id + struct.pack(">I", len(data)) + data)
"#;
        if Command::new("python3").arg("-V").stdout(Stdio::null()).status().is_err() {
            return;
        }
        let mut command = Command::new("python3");
        command.args(["-c", script]);
        let mut session = Session::open(command, ANSWER).unwrap();
        assert!(matches!(session.picture("/a.png"), Ok(FileRead::Refused { .. })));
    }

    #[test]
    fn pipes_and_missing_files_are_not_opened() {
        let Some(mut session) = served() else { return };
        let folder = tempfile::tempdir().unwrap();
        let pipe = folder.path().join("pipe");
        nix::unistd::mkfifo(&pipe, nix::sys::stat::Mode::S_IRWXU).unwrap();
        assert_eq!(session.read(&pipe.display().to_string(), false), Ok(FileRead::Special));
        assert_eq!(session.read(&format!("{}/none", folder.path().display()), false), Err(Error::Refused(NOT_THERE)));
    }

    /// A server that only says what the script prints.
    fn liar(script: &str, patience: Duration) -> Result<Session> {
        let mut command = Command::new("sh");
        command.args(["-c", script]);
        Session::open(command, patience)
    }

    #[test]
    fn a_server_that_lies_or_says_nothing_is_given_up_on() {
        let hello = r"printf '\000\000\000\005\002\000\000\000\003'";
        let soon = Duration::from_millis(300);
        let started = Instant::now();
        assert_eq!(liar("exec sleep 9", soon).err(), Some(Error::Broken(SILENT)));
        assert_eq!(liar("echo welcome to the server", soon).err(), Some(Error::Broken(NONSENSE)));
        assert_eq!(liar("exit 1", soon).err(), Some(Error::Broken(CLOSED)));
        let answered = |answer: &str| {
            let mut session = liar(&format!("{hello}; printf '{answer}'; exec sleep 9"), soon).unwrap();
            session.read("/x", false).err()
        };
        // A length of four gigabytes, fields that the packet doesn't hold, and another's id.
        assert_eq!(answered(r"\377\377\377\377\151"), Some(Error::Broken(NONSENSE)));
        assert_eq!(answered(r"\000\000\000\011\151\000\000\000\001\000\000\000\004"), Some(Error::Broken(NONSENSE)));
        assert_eq!(answered(r"\000\000\000\015\151\000\000\000\007\000\000\000\004\000\000\201\244"), Some(Error::Broken(NONSENSE)));
        assert_eq!(answered(""), Some(Error::Broken(SILENT)));
        let mut endless = liar(&format!("{hello}; printf '\\000\\004\\000\\000\\150\\000\\000\\000\\001\\000\\000\\000\\001\\000\\003\\377\\000'; exec cat /dev/zero"), soon).unwrap();
        assert!(endless.name(REALPATH, ".").is_err());
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn a_folder_is_only_taken_when_it_is_certain() {
        assert_eq!(place("motd\n@rh 1\nzsh\0/srv/a b\0"), Place::Folder("/srv/a b".into()));
        assert_eq!(place("@rh 2\nzsh\0/srv\0vim\0/srv\0"), Place::Folder("/srv".into()));
        assert_eq!(place("@rh 2\nzsh\0/srv\0zsh\0/tmp\0"), Place::Unknown);
        assert_eq!(place("@rh 2\nzsh\0/srv\0sudo\0/srv\0"), Place::Unknown);
        assert_eq!(place("@rh 2\nzsh\0/srv\0ssh\0/srv\0"), Place::Unknown);
        assert_eq!(place("@rh 2\nssh\0/srv\0docker\0/tmp\0"), Place::Elsewhere);
        // One that can't be read, or whose answer was cut off.
        assert_eq!(place("@rh 2\nzsh\0/srv\0zsh\0\0"), Place::Unknown);
        assert_eq!(place("@rh 2\nzsh\0/srv\0"), Place::Unknown);
        assert_eq!(place("@rh 1\nzellij\0/srv\0"), Place::Unknown);
        assert_eq!(place("@rh 0\n"), Place::Unknown);
        assert_eq!(place(""), Place::Unknown);
        assert_eq!(whole(Some("/home/me"), None, "~/a/./b"), Some("/home/me/a/b".into()));
        assert_eq!(whole(Some("/home/me"), None, "~other/a"), None);
        assert_eq!(whole(None, None, "a"), None);
    }
}
