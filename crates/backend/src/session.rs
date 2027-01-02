//! One PTY and its child process, driven by one thread.
//!
//! The thread owns every descriptor. It stops reading once `high_water()` bytes are
//! waiting for the terminal engine, so a flood blocks the program, not the app.

use std::collections::VecDeque;
use std::ffi::OsString;
use std::fs::File;
use std::io::{self, Read, Write};
use std::os::fd::{AsFd, AsRawFd, FromRawFd, IntoRawFd, OwnedFd};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::PathBuf;
use std::future::Future;
use std::pin::Pin;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use nix::errno::Errno;
use nix::fcntl::{FcntlArg, OFlag, fcntl, open};
use nix::libc;
use nix::poll::{PollFd, PollFlags, PollTimeout, poll};
use nix::pty::{grantpt, posix_openpt, ptsname_r, unlockpt};
use nix::sys::eventfd::{EfdFlags, EventFd};
use nix::sys::signal::{Signal, killpg};
use nix::sys::stat::Mode;
use nix::unistd::{Pid, tcgetpgrp};
use crate::runtime::{JoinHandle, spawn};
use tokio::sync::watch;
use serde::{Deserialize, Serialize};
use ts_rs::TS;
use zeroize::Zeroizing;

use crate::ssh;
use crate::sudo::Asking;

const READ_SIZE: usize = 64 * 1024;
/// Enough to keep the engine busy, which is fastest for plain output.
const HIGH_WATER: usize = 1024 * 1024;
/// A key's echo waits behind the output of every other pane, so while someone types
/// those may queue less. More than the engine leaves unacknowledged, or output would stop.
const TYPING_HIGH_WATER: usize = 64 * 1024;
const TYPING: Duration = Duration::from_secs(1);
const HANGUP_GRACE: Duration = Duration::from_millis(1500);

/// The session that last got input, and when.
static LAST_INPUT: Mutex<Option<(Pid, Instant)>> = Mutex::new(None);

fn high_water(own: Pid) -> usize {
    let last = *LAST_INPUT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    let typing_elsewhere = last.is_some_and(|(pid, at)| pid != own && at.elapsed() < TYPING);
    if typing_elsewhere { TYPING_HIGH_WATER } else { HIGH_WATER }
}

nix::ioctl_write_ptr_bad!(set_window_size, libc::TIOCSWINSZ, libc::winsize);

#[derive(Clone, Copy, Debug)]
pub struct Size {
    pub cols: u16,
    pub rows: u16,
    pub width: u16,
    pub height: u16,
}

impl From<Size> for libc::winsize {
    fn from(size: Size) -> Self {
        Self {
            ws_col: size.cols.max(1),
            ws_row: size.rows.max(1),
            ws_xpixel: size.width,
            ws_ypixel: size.height,
        }
    }
}

/// What to run on a server, and the way there.
#[derive(Debug)]
pub struct Remote {
    pub jumps: Vec<ssh::Hop>,
    pub target: ssh::Hop,
    /// Without one it is the login shell.
    pub command: Option<String>,
}

#[derive(Debug, Default)]
pub struct Launch {
    /// Set for a server, and then there is no program here to start.
    pub remote: Option<Remote>,
    pub program: OsString,
    pub args: Vec<OsString>,
    pub env: Vec<(OsString, OsString)>,
    pub cwd: Option<PathBuf>,
}

/// What stands in for a program in a pane: it has the other end of the PTY, hears of new sizes,
/// and says at last how it ended.
pub type Carried = Box<dyn FnOnce(OwnedFd, watch::Receiver<Size>) -> Pin<Box<dyn Future<Output = Option<i32>> + Send>> + Send>;

#[derive(Debug, PartialEq)]
pub enum Output {
    Data(Vec<u8>),
    /// The last message. `code` is missing when a signal ended the program.
    Exit { code: Option<i32>, signal: Option<i32> },
}

/// What a pane was when someone looked at it. Input meant for that moment is only
/// written while this still holds.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Stamp {
    pub session: u32,
    /// How often something was typed.
    pub inputs: u32,
    /// How often the shell reported a command's start or end.
    pub marks: u32,
    /// The process group in front, unless the shell says it is at its prompt: what a
    /// prompt runs for itself comes and goes.
    pub front: Option<i32>,
}

static SESSIONS: AtomicU32 = AtomicU32::new(0);

/// What the shell has reported so far.
#[derive(Default)]
struct Reported {
    marks: u32,
    at_prompt: bool,
}

#[derive(Clone, Default)]
pub struct Activity(Arc<Mutex<Reported>>);

impl Activity {
    pub fn command(&self, started: bool) {
        let mut reported = self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        reported.marks += 1;
        reported.at_prompt = !started;
    }
}

#[derive(Default)]
struct Shared {
    input: VecDeque<u8>,
    inputs: u32,
    unacknowledged: usize,
    /// The thread waits for the engine to catch up.
    paused: bool,
    closed: bool,
}

pub struct Session {
    shared: Arc<Mutex<Shared>>,
    wake: Arc<EventFd>,
    master: Arc<File>,
    /// The program's process, or for a carried pane a number below zero that no process has.
    pid: Pid,
    /// Set for a carried pane.
    resized: Option<watch::Sender<Size>>,
    id: u32,
    pub activity: Activity,
    /// None where a password is never offered.
    pub asking: Option<Asking>,
}

impl Session {
    /// `emit` runs on the session thread and returns false when nobody listens any more.
    pub fn spawn(
        launch: &Launch,
        size: Size,
        emit: impl FnMut(Pid, Output) -> bool + Send + 'static,
    ) -> io::Result<Self> {
        Self::open(size, emit, |slave| {
            let mut child = start(launch, slave)?;
            let pid = Pid::from_raw(child.id() as i32);
            let process = process_descriptor(pid).inspect_err(|_| {
                let _ = child.kill();
                let _ = child.wait();
            })?;
            Ok((pid, process, Program::Child(child), None))
        })
    }

    /// A pane whose program is a task of the app, such as a login to a server.
    pub fn carry(size: Size, carried: Carried, emit: impl FnMut(Pid, Output) -> bool + Send + 'static) -> io::Result<Self> {
        Self::open(size, emit, |slave| {
            static CARRIED: AtomicU32 = AtomicU32::new(1);
            let pid = Pid::from_raw(-(CARRIED.fetch_add(1, Ordering::Relaxed) as i32));
            let (resized, sizes) = watch::channel(size);
            // The writing end stays with the task, so this one hangs up when the task is done.
            let (ended, running) = nix::unistd::pipe2(OFlag::O_CLOEXEC)?;
            let code = Arc::new(Mutex::new(None));
            let told = code.clone();
            let task = spawn(async move {
                let ended_with = carried(slave, sizes).await;
                *told.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) = ended_with;
                drop(running);
            });
            Ok((pid, ended, Program::Task(task, code), Some(resized)))
        })
    }

    fn open(
        size: Size,
        emit: impl FnMut(Pid, Output) -> bool + Send + 'static,
        start: impl FnOnce(OwnedFd) -> io::Result<(Pid, OwnedFd, Program, Option<watch::Sender<Size>>)>,
    ) -> io::Result<Self> {
        let master = posix_openpt(OFlag::O_RDWR | OFlag::O_NOCTTY | OFlag::O_CLOEXEC)?;
        grantpt(&master)?;
        unlockpt(&master)?;
        let slave = open(
            ptsname_r(&master)?.as_str(),
            OFlag::O_RDWR | OFlag::O_NOCTTY | OFlag::O_CLOEXEC,
            Mode::empty(),
        )?;
        // SAFETY: the descriptor is an open PTY and winsize outlives the call.
        unsafe { set_window_size(slave.as_raw_fd(), &size.into()) }?;
        fcntl(&master, FcntlArg::F_SETFL(OFlag::O_RDWR | OFlag::O_NONBLOCK))?;

        let wake = Arc::new(EventFd::from_flags(
            EfdFlags::EFD_CLOEXEC | EfdFlags::EFD_NONBLOCK,
        )?);
        let (pid, process, program, resized) = start(slave)?;
        // SAFETY: PtyMaster gives up its descriptor here, so File is the only owner.
        let master = Arc::new(unsafe { File::from_raw_fd(master.into_raw_fd()) });
        let shared = Arc::new(Mutex::new(Shared::default()));

        let driver = Driver {
            shared: shared.clone(),
            wake: wake.clone(),
            // A second descriptor would keep the PTY open after close, so it is shared.
            master: Some(master.clone()),
            process,
            program,
            pid,
        };
        thread::Builder::new()
            .name("pty".into())
            .spawn(move || driver.run(emit))?;
        let id = SESSIONS.fetch_add(1, Ordering::Relaxed);
        Ok(Self { shared, wake, master, pid, resized, id, activity: Activity::default(), asking: None })
    }

    pub fn write(&self, data: &[u8]) {
        self.queue(&mut lock(&self.shared), data);
    }

    /// What the terminal itself answers. It isn't typing, so stamps stay valid.
    pub fn reply(&self, data: &[u8]) {
        lock(&self.shared).input.extend(data);
        self.notify();
    }

    /// Writes only if nothing was typed, started or ended since the stamp was taken.
    /// Without a stamp there was no session yet, so nothing may have been typed in this one.
    pub fn write_if_same(&self, data: &[u8], stamp: Option<&Stamp>) -> bool {
        let mut shared = lock(&self.shared);
        let same = match stamp {
            Some(stamp) => *stamp == self.stamp_of(&shared),
            None => shared.inputs == 0,
        };
        if same {
            self.queue(&mut shared, data);
        }
        same
    }

    pub fn stamp(&self) -> Stamp {
        self.stamp_of(&lock(&self.shared))
    }

    fn stamp_of(&self, shared: &Shared) -> Stamp {
        let reported = self.activity.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let front = tcgetpgrp(&*self.master).ok().map(Pid::as_raw);
        Stamp {
            session: self.id,
            inputs: shared.inputs,
            marks: reported.marks,
            front: front.filter(|_| !reported.at_prompt),
        }
    }

    fn queue(&self, shared: &mut Shared, data: &[u8]) {
        *LAST_INPUT.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) =
            Some((self.pid, Instant::now()));
        shared.input.extend(data);
        shared.inputs = shared.inputs.wrapping_add(1);
        self.notify();
        if let Some(asking) = &self.asking {
            asking.typed();
        }
    }

    /// Answers sudo's prompt with the saved password. False when it doesn't wait for one any more.
    pub fn fill(&self, number: u32, password: &str) -> bool {
        let waits = self.asking.as_ref().is_some_and(|asking| asking.take(number, self.pid));
        if waits {
            let line = Zeroizing::new(format!("{password}\r"));
            let mut shared = lock(&self.shared);
            shared.input.extend(line.as_bytes());
            shared.inputs = shared.inputs.wrapping_add(1);
            self.notify();
        }
        waits
    }

    /// The terminal engine has parsed this many bytes.
    pub fn acknowledge(&self, bytes: usize) {
        let mut shared = lock(&self.shared);
        shared.unacknowledged = shared.unacknowledged.saturating_sub(bytes);
        let resume = shared.paused && shared.unacknowledged < high_water(self.pid);
        drop(shared);
        if resume {
            self.notify();
        }
    }

    pub fn resize(&self, size: Size) -> io::Result<()> {
        // SAFETY: the session holds the descriptor open and winsize outlives the call.
        unsafe { set_window_size(self.master.as_raw_fd(), &size.into()) }?;
        if let Some(resized) = &self.resized {
            let _ = resized.send(size);
        }
        Ok(())
    }

    pub fn working_directory(&self) -> Option<PathBuf> {
        working_directory(self.pid)
    }

    /// Whether something other than the shell itself is in the foreground.
    /// The name of the program in front of the shell. Empty when it can't be read.
    pub fn program_in_front(&self) -> Option<String> {
        let name = std::fs::read_to_string(format!("/proc/{}/comm", self.in_front()?));
        Some(name.unwrap_or_default().trim().to_string())
    }

    /// The name of whatever reads the keys, which may be the program the pane was opened with.
    pub fn name_in_front(&self) -> Option<String> {
        // What is on a server is elsewhere, as it was when ssh was in front.
        if self.resized.is_some() {
            return Some("ssh".into());
        }
        let group = tcgetpgrp(&*self.master).ok()?;
        Some(std::fs::read_to_string(format!("/proc/{group}/comm")).ok()?.trim().to_string())
    }

    fn in_front(&self) -> Option<Pid> {
        if self.resized.is_some() {
            return None;
        }
        tcgetpgrp(&*self.master).ok().filter(|group| *group != self.pid)
    }

    fn notify(&self) {
        // A full counter already means a wake-up is pending.
        let _ = self.wake.write(1);
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        lock(&self.shared).closed = true;
        self.notify();
    }
}

pub fn working_directory(pid: Pid) -> Option<PathBuf> {
    std::fs::read_link(format!("/proc/{pid}/cwd")).ok()
}

/// The directory, when it isn't the one last seen.
pub fn moved(pid: Pid, seen: &mut Option<PathBuf>) -> Option<PathBuf> {
    let now = working_directory(pid).filter(|now| seen.as_ref() != Some(now))?;
    *seen = Some(now.clone());
    Some(now)
}

fn lock(shared: &Mutex<Shared>) -> MutexGuard<'_, Shared> {
    shared.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn start(launch: &Launch, slave: OwnedFd) -> io::Result<Child> {
    let mut command = Command::new(&launch.program);
    command
        .args(&launch.args)
        .envs(launch.env.iter().map(|(key, value)| (key, value)))
        .stdin(Stdio::from(slave.try_clone()?))
        .stdout(Stdio::from(slave.try_clone()?))
        .stderr(Stdio::from(slave));
    if let Some(cwd) = launch.cwd.as_ref().filter(|path| path.is_dir()) {
        command.current_dir(cwd);
    }
    // SAFETY: only async-signal-safe calls run between fork and exec.
    unsafe {
        command.pre_exec(|| {
            Errno::result(libc::setsid())?;
            Errno::result(libc::ioctl(0, libc::TIOCSCTTY, 0))?;
            // Libraries in this process may have opened descriptors without CLOEXEC.
            // Not on Android, whose system call filter ends a program for one it does not list.
            #[cfg(not(target_os = "android"))]
            libc::syscall(
                libc::SYS_close_range,
                3,
                libc::c_uint::MAX,
                libc::CLOSE_RANGE_CLOEXEC,
            );
            Ok(())
        });
    }
    command.spawn()
}

fn process_descriptor(pid: Pid) -> io::Result<OwnedFd> {
    // SAFETY: pidfd_open returns a new descriptor that nothing else owns.
    unsafe {
        let fd = Errno::result(libc::syscall(libc::SYS_pidfd_open, pid.as_raw(), 0))?;
        Ok(OwnedFd::from_raw_fd(fd as i32))
    }
}

struct Driver {
    shared: Arc<Mutex<Shared>>,
    wake: Arc<EventFd>,
    /// Gone once the PTY reports end of file.
    master: Option<Arc<File>>,
    /// Readable or hung up once the program has ended.
    process: OwnedFd,
    program: Program,
    pid: Pid,
}

enum Program {
    Child(Child),
    Task(JoinHandle<()>, Arc<Mutex<Option<i32>>>),
}

impl Driver {
    fn run(mut self, mut emit: impl FnMut(Pid, Output) -> bool) {
        let pid = self.pid;
        let mut buffer = vec![0; READ_SIZE];
        let mut exited = false;
        loop {
            let (reading, writing) = {
                let mut shared = lock(&self.shared);
                if shared.closed {
                    break;
                }
                shared.paused = shared.unacknowledged >= high_water(pid);
                (!shared.paused, !shared.input.is_empty())
            };
            if exited && self.master.is_none() {
                let (code, signal) = match &mut self.program {
                    Program::Child(child) => {
                        let status = child.wait().ok();
                        (status.and_then(|status| status.code()), status.and_then(|status| status.signal()))
                    }
                    Program::Task(_, code) => (*code.lock().unwrap_or_else(|poisoned| poisoned.into_inner()), None),
                };
                emit(pid, Output::Exit { code, signal });
                return;
            }

            let (process_ready, master_ready) = match self.wait(reading, writing, exited) {
                Ok(ready) => ready,
                Err(_) => break,
            };
            exited |= process_ready;
            if writing && master_ready {
                self.write_input();
            }
            if reading && (master_ready || exited) {
                let (count, more) = self.read_output(&mut buffer);
                if count > 0 {
                    lock(&self.shared).unacknowledged += count;
                    if !emit(pid, Output::Data(buffer[..count].to_vec())) {
                        break;
                    }
                }
                // A background job can hold the PTY open after the shell has gone.
                if !more || (exited && count == 0) {
                    self.master = None;
                }
            }
        }
        self.hang_up();
    }

    /// Sleeps until there is something to do. A paused PTY is left out, because
    /// poll would keep reporting its hang-up.
    fn wait(&self, reading: bool, writing: bool, exited: bool) -> io::Result<(bool, bool)> {
        let mut interest = PollFlags::empty();
        interest.set(PollFlags::POLLIN, reading);
        interest.set(PollFlags::POLLOUT, writing);
        let master = self.master.as_ref().filter(|_| !interest.is_empty());

        let mut fds = vec![PollFd::new(self.wake.as_fd(), PollFlags::POLLIN)];
        if !exited {
            fds.push(PollFd::new(self.process.as_fd(), PollFlags::POLLIN));
        }
        if let Some(master) = master {
            fds.push(PollFd::new(master.as_fd(), interest));
        }
        // After the program has gone, whatever it left behind is read without waiting.
        let timeout = if exited && reading { PollTimeout::ZERO } else { PollTimeout::NONE };
        match poll(&mut fds, timeout) {
            Ok(_) | Err(Errno::EINTR) => {}
            Err(error) => return Err(error.into()),
        }
        let ready = |fd: &PollFd| fd.any().unwrap_or(false);
        if ready(&fds[0]) {
            let _ = self.wake.read();
        }
        Ok((
            !exited && ready(&fds[1]),
            master.is_some() && fds.last().is_some_and(ready),
        ))
    }

    /// Gathers what is waiting, because one read returns at most a page. The second
    /// value is false at end of file; Linux reports that as EIO.
    fn read_output(&self, buffer: &mut [u8]) -> (usize, bool) {
        let Some(mut master) = self.master.as_deref() else { return (0, false) };
        let mut count = 0;
        while count < buffer.len() {
            match master.read(&mut buffer[count..]) {
                Ok(0) => return (count, false),
                Ok(read) => count += read,
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => break,
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => return (count, false),
            }
        }
        (count, true)
    }

    fn write_input(&self) {
        let Some(mut master) = self.master.as_deref() else { return };
        let mut shared = lock(&self.shared);
        let written = match master.write(shared.input.as_slices().0) {
            Ok(count) => count,
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                0
            }
            Err(_) => shared.input.len(),
        };
        shared.input.drain(..written);
    }

    /// Closing the PTY hangs up its foreground job. Anything in the shell's own
    /// group that ignores that is killed after a short grace.
    fn hang_up(mut self) {
        let group = match &self.program {
            Program::Child(child) => Some(Pid::from_raw(child.id() as i32)),
            Program::Task(..) => None,
        };
        if let Some(group) = group {
            let _ = killpg(group, Signal::SIGHUP);
            let _ = killpg(group, Signal::SIGCONT);
        }
        // A task hears of this as the end of its input.
        self.master = None;
        let deadline = Instant::now() + HANGUP_GRACE;
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let mut fds = [PollFd::new(self.process.as_fd(), PollFlags::POLLIN)];
            let timeout = PollTimeout::try_from(left).unwrap_or(PollTimeout::ZERO);
            match poll(&mut fds, timeout) {
                Err(Errno::EINTR) => continue,
                Ok(count) if count > 0 => break,
                _ => {
                    match (group, &self.program) {
                        (Some(group), _) => {
                            let _ = killpg(group, Signal::SIGKILL);
                        }
                        (None, Program::Task(task, _)) => task.abort(),
                        (None, Program::Child(_)) => {}
                    }
                    break;
                }
            }
        }
        if let Program::Child(child) = &mut self.program {
            let _ = child.wait();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};

    const SIZE: Size = Size { cols: 80, rows: 24, width: 640, height: 384 };
    const PATIENCE: Duration = Duration::from_secs(10);

    fn shell(script: &str) -> (Session, Receiver<Output>) {
        let (sender, receiver) = channel();
        let launch = Launch {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            ..Launch::default()
        };
        let session = Session::spawn(&launch, SIZE, move |_, output| sender.send(output).is_ok());
        (session.expect("spawn"), receiver)
    }

    /// Reads to the exit message, acknowledging as the engine would.
    fn finish(session: &Session, receiver: &Receiver<Output>) -> (Vec<u8>, Output) {
        let mut data = Vec::new();
        loop {
            match receiver.recv_timeout(PATIENCE).expect("output") {
                Output::Data(bytes) => {
                    session.acknowledge(bytes.len());
                    data.extend(bytes);
                }
                exit => return (data, exit),
            }
        }
    }

    fn read_until(session: &Session, receiver: &Receiver<Output>, wanted: &str) -> String {
        let mut text = String::new();
        while !text.contains(wanted) {
            match receiver.recv_timeout(PATIENCE).expect("output") {
                Output::Data(bytes) => {
                    session.acknowledge(bytes.len());
                    text.push_str(&String::from_utf8_lossy(&bytes));
                }
                exit => panic!("ended early: {exit:?}"),
            }
        }
        text
    }

    fn alive(pid: i32) -> bool {
        std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .is_ok_and(|stat| !stat.contains(") Z "))
    }

    fn wait_until(what: &str, test: impl Fn() -> bool) {
        let deadline = Instant::now() + PATIENCE;
        while !test() {
            assert!(Instant::now() < deadline, "{what}");
            thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    fn reports_all_output_before_the_exit_code() {
        let (session, receiver) = shell("printf hello; exit 7");
        let (data, exit) = finish(&session, &receiver);
        assert_eq!(data, b"hello");
        assert_eq!(exit, Output::Exit { code: Some(7), signal: None });
    }

    #[test]
    fn a_stamped_write_is_refused_once_anything_happened() {
        let (session, receiver) = shell("stty -echo; echo ready; while read line; do echo got $line; done");
        read_until(&session, &receiver, "ready");
        let stamp = session.stamp();
        // What the terminal answers by itself changes nothing.
        session.reply(b"");
        assert!(session.write_if_same(b"first\n", Some(&stamp)));
        read_until(&session, &receiver, "got first");
        // The same stamp again: something was typed since.
        assert!(!session.write_if_same(b"second\n", Some(&stamp)));
        // The bad order: the change comes first, the yes after it, and no event was seen yet.
        let stamp = session.stamp();
        session.write(b"user\n");
        assert!(!session.write_if_same(b"second\n", Some(&stamp)));
        let stamp = session.stamp();
        session.activity.command(true);
        assert!(!session.write_if_same(b"second\n", Some(&stamp)));
        assert!(!session.write_if_same(b"second\n", None));
        session.write(b"last\n");
        let text = read_until(&session, &receiver, "got last");
        assert!(!text.contains("second"), "{text}");
        // Another session in the same pane is another place.
        let (other, _receiver) = shell("sleep 5");
        assert!(!other.write_if_same(b"x", Some(&session.stamp())));
    }

    #[test]
    fn a_stamped_write_is_refused_when_another_program_is_in_front() {
        // Job control without any marks, as in a shell without integration.
        let (session, receiver) = shell("set -m; echo ready; read line; sleep 20");
        read_until(&session, &receiver, "ready");
        let stamp = session.stamp();
        lock(&session.shared).input.extend(b"go\n");
        session.notify();
        wait_until("sleep is in front", || session.program_in_front().as_deref() == Some("sleep"));
        assert!(!session.write_if_same(b"second\n", Some(&stamp)));
    }

    #[test]
    fn reports_the_signal_that_ended_the_program() {
        let (session, receiver) = shell("kill -TERM $$");
        let (_, exit) = finish(&session, &receiver);
        assert_eq!(exit, Output::Exit { code: None, signal: Some(15) });
    }

    #[test]
    fn passes_input_and_resizes_through() {
        let (session, receiver) = shell("stty size; read line; stty size; echo \"got $line\"");
        read_until(&session, &receiver, "24 80");
        session.resize(Size { cols: 100, rows: 30, ..SIZE }).expect("resize");
        session.write(b"typed\n");
        let (data, _) = finish(&session, &receiver);
        let text = String::from_utf8_lossy(&data).into_owned();
        assert!(text.contains("30 100") && text.contains("got typed"), "{text}");
    }

    #[test]
    fn a_large_paste_arrives_whole() {
        let (session, receiver) = shell("stty raw -echo; echo ready; head -c 300000 | wc -c");
        read_until(&session, &receiver, "ready");
        session.write(&vec![b'x'; 300_000]);
        let (data, _) = finish(&session, &receiver);
        assert!(String::from_utf8_lossy(&data).contains("300000"));
    }

    #[test]
    fn stops_reading_until_output_is_acknowledged() {
        const TOTAL: usize = 8 * 1024 * 1024;
        let (session, receiver) = shell(&format!("stty raw; head -c {TOTAL} /dev/zero"));
        let mut held = 0;
        while let Ok(Output::Data(bytes)) = receiver.recv_timeout(Duration::from_millis(500)) {
            held += bytes.len();
        }
        // Another test may be typing, which allows less.
        assert!((TYPING_HIGH_WATER..HIGH_WATER + READ_SIZE).contains(&held), "held {held}");
        session.acknowledge(held);
        let (rest, exit) = finish(&session, &receiver);
        assert_eq!(held + rest.len(), TOTAL);
        assert_eq!(exit, Output::Exit { code: Some(0), signal: None });
    }

    #[test]
    fn a_background_job_does_not_hide_the_exit() {
        let (session, receiver) = shell("trap '' HUP; sleep 5 & printf done; exit 3");
        let started = Instant::now();
        let (data, exit) = finish(&session, &receiver);
        assert_eq!(data, b"done");
        assert_eq!(exit, Output::Exit { code: Some(3), signal: None });
        assert!(started.elapsed() < Duration::from_secs(3));
    }

    #[test]
    fn closing_ends_a_program_that_ignores_hangup() {
        let (session, _receiver) = shell("trap '' HUP TERM; while :; do sleep 1; done");
        let pid = session.pid.as_raw();
        thread::sleep(Duration::from_millis(100));
        assert!(alive(pid));
        drop(session);
        wait_until("the program outlived its session", || !alive(pid));
    }

    #[test]
    fn closing_works_while_output_is_paused() {
        let (session, _receiver) = shell("yes");
        let pid = session.pid.as_raw();
        thread::sleep(Duration::from_millis(300));
        drop(session);
        wait_until("the program outlived its session", || !alive(pid));
    }

    #[test]
    fn a_change_of_directory_is_seen_once_without_a_title() {
        let (session, receiver) = shell("cd /; echo one; read line; cd /usr; echo two; read line");
        let mut seen = None;
        read_until(&session, &receiver, "one");
        assert_eq!(moved(session.pid, &mut seen), Some("/".into()));
        assert_eq!(moved(session.pid, &mut seen), None);
        session.write(b"\n");
        read_until(&session, &receiver, "two");
        assert_eq!(moved(session.pid, &mut seen), Some("/usr".into()));
    }

    #[test]
    fn a_missing_program_is_an_error() {
        let launch = Launch { program: "/nonexistent".into(), ..Launch::default() };
        assert!(Session::spawn(&launch, SIZE, |_, _| true).is_err());
    }
}
