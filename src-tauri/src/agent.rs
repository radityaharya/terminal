//! Coding agents, on this computer or on a server through its tab's connection. Only programs from the
//! list here are started, and their lines go to the interface and back unread. Each gets a mark in its
//! environment, which all it starts inherits, so that nothing of it has to stay behind.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::fd::{AsFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
use tokio::sync::oneshot;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::Duration;

use nix::errno::Errno;
use nix::libc;
use nix::poll::{PollFd, PollFlags, PollTimeout, poll};
use nix::sys::signal::{Signal, killpg};
use nix::unistd::Pid;
use serde::Serialize;
use tauri::State;
use tauri::ipc::Channel;
use ts_rs::TS;

use crate::guard;
use crate::ssh::{Exec, LOST};
use crate::share::{ANSWER, CLOSED, Connection, Program, SMALL, Shares, TOO_LONG, find_here, line, run_on, script};

/// A longer line isn't a message any more.
const MAX_LINE: u64 = 32 * 1024 * 1024;
/// How much of what it says on the side is kept, to tell why it ended.
const SAID: usize = 4096;
/// Time to end on its own after its input has closed.
const GRACE: u16 = 3000;
/// Time for the rest of its output after it has ended. Something it started may hold the pipe.
const REST: Duration = Duration::from_millis(500);

// The scripts are one line each and use no single quotes, for login shells such as csh.

/// Takes the folder, the conversation's mark and the program with its arguments. The mark ends in the
/// number the program will have.
const LAUNCH: &str = r#"cd "$1" || exit 1; export RH_TERMINAL_AGENT="$2:$$"; shift 2; exec "$@""#;
/// Takes a mark, and 1 to list all that has it. Otherwise the running program and what still hangs
/// below it are left out, which leaves what has broken away.
const LEFT: &str = r#"k=$1; all=$2; for f in $(grep -s -l -z "^RH_TERMINAL_AGENT=$k:" /proc/[0-9]*/environ); do d=${f%/environ}; p=${d#/proc/}; a=$(tr "\000" "\n" < "$f" 2>/dev/null | sed -n "s/^RH_TERMINAL_AGENT=$k://p" | head -n 1); [ -n "$a" ] || continue; if [ "$all" != 1 ]; then q=$p; while [ -n "$q" ] && [ "$q" -gt 1 ]; do [ "$q" = "$a" ] && continue 2; q=$(sed -n "s/^PPid:[^0-9]*//p" "/proc/$q/status" 2>/dev/null); done; fi; c=$(tr "\000\n\r\t" "    " < "$d/cmdline" 2>/dev/null | cut -c1-200); [ -n "$c" ] && echo "left:$p $c"; done; echo"#;
/// Takes a mark and numbers. Only what still has the mark is ended, by force if asking didn't do.
const END: &str = r#"k=$1; shift; mine() { grep -s -q -z "^RH_TERMINAL_AGENT=$k:" "/proc/$1/environ"; }; for p; do mine "$p" && kill -s TERM "$p" 2>/dev/null; done; for t in 1 2 3 4 5 6 7 8 9 10; do n=; for p; do mine "$p" && n=1; done; [ -z "$n" ] && exit 0; sleep 0.1; done; for p; do mine "$p" && kill -s KILL "$p" 2>/dev/null; done; exit 0"#;
/// Takes a path. Says where it leads and where home is.
const FOLDER: &str = r#"p=$1; case $p in "~") p=$HOME ;; "~/"*) p=$HOME/${p#??} ;; /*) ;; *) echo relative; exit ;; esac; cd "$p" 2>/dev/null || { echo none; exit; }; printf "home:%s
folder:%s
" "$HOME" "$(pwd)""#;

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct LeftOver {
    pid: i32,
    command: String,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct FoundFolder {
    folder: String,
    home: String,
}

fn answer(server: Option<&Connection>, words: Vec<String>) -> Result<String, String> {
    let done = run_on(server, &words, None, SMALL, ANSWER)?;
    if !done.ok {
        return Err(done.said.trim().lines().next_back().unwrap_or("It didn’t work.").to_string());
    }
    Ok(String::from_utf8_lossy(&done.out).into_owned())
}

/// The mark is part of a search, so only letters, digits and dashes.
fn plain(key: &str) -> Result<&str, String> {
    let plain = !key.is_empty() && key.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-');
    plain.then_some(key).ok_or_else(|| "Malformed request.".into())
}

fn left(server: Option<&Connection>, key: &str, all: bool) -> Result<Vec<LeftOver>, String> {
    let out = answer(server, script(LEFT, [plain(key)?.to_string(), u8::from(all).to_string()]))?;
    let one = |line: &str| {
        let (pid, command) = line.strip_prefix("left:")?.split_once(' ')?;
        Some(LeftOver { pid: pid.parse().ok()?, command: command.trim().to_string() })
    };
    Ok(out.lines().filter_map(one).collect())
}

fn end(server: Option<&Connection>, key: &str, pids: &[i32]) -> Result<(), String> {
    if pids.is_empty() {
        return Ok(());
    }
    let args = [plain(key)?.to_string()].into_iter().chain(pids.iter().map(i32::to_string));
    answer(server, script(END, args)).map(drop)
}

fn folder(server: Option<&Connection>, path: &str) -> Result<FoundFolder, String> {
    let out = answer(server, script(FOLDER, [path.to_string()]))?;
    // A login shell may print something of its own first.
    let last = |start: &str| out.lines().rev().find_map(|line| line.strip_prefix(start)).map(str::to_string);
    match (last("home:"), last("folder:")) {
        (Some(home), Some(folder)) => Ok(FoundFolder { folder, home }),
        _ if out.lines().last() == Some("relative") => Err("Write the whole path, or one that starts with ~/.".into()),
        _ => Err(format!("There is no folder {path} there, or you may not enter it.")),
    }
}

/// A server that answers nothing, as when the network is gone without a word, is asked this often.
const ASKED: Duration = Duration::from_secs(10);
/// How long it has for an answer, twice in a row, before it counts as lost.
const SILENT: Duration = Duration::from_secs(15);

/// Asks until it has ended, and says whether that was because no answer came.
fn unanswered(process: &OwnedFd, pause: Duration, mut answers: impl FnMut() -> bool) -> bool {
    let mut missed = 0;
    while !ended(process, PollTimeout::try_from(pause).unwrap_or(PollTimeout::MAX)) {
        missed = if answers() { 0 } else { missed + 1 };
        if missed == 2 {
            return true;
        }
    }
    false
}

struct Known {
    program: Program,
    args: &'static [&'static str],
}

fn known(agent: &str) -> Option<Known> {
    match agent {
        "opencode" => Some(Known { program: Program { name: "opencode", folders: &["~/.opencode/bin"], env: &[] }, args: &["acp"] }),
        _ => None,
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum AgentEvent {
    Line { line: String },
    /// The last thing that comes. `said` is the end of what it wrote on the side, and `lost` means
    /// that it was the server's connection that ended.
    Exit { said: String, lost: bool },
}

struct Running {
    /// Dropped to close its input, which asks it to end.
    input: mpsc::Sender<String>,
    /// Readable or hung up once it has ended.
    process: Arc<OwnedFd>,
    stop: Arc<Stop>,
    /// Where it runs and its mark, to end what it leaves.
    marked: Option<(Option<Arc<Connection>>, String)>,
    /// Its server stopped answering, so there is nobody to ask anything.
    silent: Arc<AtomicBool>,
}

impl Running {
    /// Returns once it has ended. What doesn't end by itself is killed.
    fn end(self) {
        drop(self.input);
        if !ended(&self.process, PollTimeout::from(GRACE)) {
            self.stop.kill();
            ended(&self.process, PollTimeout::NONE);
        }
        // Over a connection that has closed nothing can be asked; resuming does it then.
        if let Some((server, key)) = self.marked.filter(|_| !self.silent.load(Ordering::Relaxed))
            && let Ok(all) = left(server.as_deref(), &key, true)
        {
            let pids: Vec<_> = all.iter().map(|process| process.pid).collect();
            let _ = end(server.as_deref(), &key, &pids);
        }
    }
}

/// How what doesn't end by itself is ended.
enum Stop {
    /// A program of this computer, with all that it started.
    Group(Pid),
    /// One on a server, whose channel is closed.
    Channel(Mutex<Option<oneshot::Sender<()>>>),
}

impl Stop {
    fn kill(&self) {
        match self {
            Self::Group(group) => {
                let _ = killpg(*group, Signal::SIGKILL);
            }
            Self::Channel(kill) => {
                if let Some(kill) = guard(kill).take() {
                    let _ = kill.send(());
                }
            }
        }
    }
}

/// A program that was started, however it is reached.
struct Started {
    stdin: Box<dyn Write + Send>,
    stdout: Box<dyn Read + Send>,
    stderr: Box<dyn Read + Send>,
    process: OwnedFd,
    stop: Stop,
    /// Waits for it, and says what it ended with.
    wait: Box<dyn FnOnce() -> Option<i32> + Send>,
}

fn spawn_local(mut command: Command) -> io::Result<Started> {
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0);
    // SAFETY: only an async-signal-safe call runs between fork and exec.
    // Not on Android, whose system call filter ends a program for one it does not list.
    #[cfg(not(target_os = "android"))]
    unsafe {
        command.pre_exec(|| {
            // Libraries in this process may have opened descriptors without CLOEXEC.
            libc::syscall(libc::SYS_close_range, 3, libc::c_uint::MAX, libc::CLOSE_RANGE_CLOEXEC);
            Ok(())
        });
    }
    let mut child = command.spawn()?;
    let group = Pid::from_raw(child.id() as i32);
    // SAFETY: pidfd_open returns a new descriptor that nothing else owns.
    let process = unsafe { Errno::result(libc::syscall(libc::SYS_pidfd_open, group.as_raw(), 0)).map(|fd| OwnedFd::from_raw_fd(fd as i32)) };
    let process = match process {
        Ok(process) => process,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error.into());
        }
    };
    Ok(Started {
        stdin: Box::new(child.stdin.take().expect("piped")),
        stdout: Box::new(child.stdout.take().expect("piped")),
        stderr: Box::new(child.stderr.take().expect("piped")),
        process,
        stop: Stop::Group(group),
        wait: Box::new(move || {
            // Not collected yet, so the group's number is still its own.
            let _ = killpg(group, Signal::SIGKILL);
            child.wait().ok().and_then(|status| status.code())
        }),
    })
}

fn spawn_on_server(command: Exec) -> io::Result<Started> {
    let mut child = command.spawn(true, true)?;
    let kill = child.killer();
    // Hangs up when the writing end is closed, as a process's descriptor does when it ends.
    let (process, running) = nix::unistd::pipe2(nix::fcntl::OFlag::O_CLOEXEC)?;
    let (ended, status) = mpsc::channel();
    let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        return Err(io::Error::other("The channel has no pipes."));
    };
    thread::spawn(move || {
        let _ = ended.send(child.wait().ok().and_then(|status| status.code()));
        drop(running);
    });
    Ok(Started { stdin, stdout, stderr, process, stop: Stop::Channel(Mutex::new(kill)), wait: Box::new(move || status.recv().ok().flatten()) })
}

/// Whether the process has ended, waiting for that as long as given.
fn ended(process: &OwnedFd, time: PollTimeout) -> bool {
    loop {
        match poll(&mut [PollFd::new(process.as_fd(), PollFlags::POLLIN)], time) {
            Err(Errno::EINTR) => continue,
            found => return found.is_ok_and(|count| count > 0),
        }
    }
}

#[derive(Default)]
pub struct Agents(Mutex<HashMap<String, Running>>);

impl Agents {
    fn close(&self, id: &str) {
        let running = guard(&self.0).remove(id);
        if let Some(running) = running {
            running.end();
        }
    }

    /// Ends them all, before the app goes.
    pub fn end(&self) {
        let all: Vec<_> = guard(&self.0).drain().map(|(_, running)| running).collect();
        let ends: Vec<_> = all.into_iter().map(|running| thread::spawn(|| running.end())).collect();
        for end in ends {
            let _ = end.join();
        }
    }
}

/// With `remote` the command runs on a server, where an end without a word means a lost connection.
fn start(command: impl Into<Exec>, remote: bool, emit: impl Fn(AgentEvent) + Send + Sync + 'static) -> io::Result<Running> {
    let started = match command.into() {
        Exec::Local(command) => spawn_local(command)?,
        command => spawn_on_server(command)?,
    };
    let Started { mut stdin, stdout, mut stderr, process, stop, wait } = started;
    let (process, stop) = (Arc::new(process), Arc::new(stop));
    let emit = Arc::new(emit);
    let (input, lines) = mpsc::channel::<String>();
    thread::spawn(move || {
        for line in lines {
            if stdin.write_all(line.as_bytes()).and_then(|()| stdin.write_all(b"\n")).is_err() {
                break;
            }
        }
    });

    let (read, all_read) = mpsc::channel::<()>();
    let (to, done) = (emit.clone(), read.clone());
    let stopped = stop.clone();
    thread::spawn(move || {
        let _done = done;
        let mut from = BufReader::new(stdout);
        let mut line = Vec::new();
        while (&mut from).take(MAX_LINE).read_until(b'\n', &mut line).is_ok_and(|count| count > 0) {
            if line.pop() != Some(b'\n') {
                break;
            }
            to(AgentEvent::Line { line: String::from_utf8_lossy(&line).into_owned() });
            line.clear();
        }
        // Whatever is wrong with its output, it can't be talked to any more.
        if line.len() as u64 >= MAX_LINE - 1 {
            stopped.kill();
        }
    });

    let said = Arc::new(Mutex::new(Vec::new()));
    let heard = said.clone();
    thread::spawn(move || {
        let _done = read;
        let mut buffer = [0; SAID];
        while let Ok(count @ 1..) = stderr.read(&mut buffer) {
            let mut said = guard(&heard);
            said.extend_from_slice(&buffer[..count]);
            let extra = said.len().saturating_sub(SAID);
            said.drain(..extra);
        }
    });

    let silent = Arc::new(AtomicBool::new(false));
    let gone = silent.clone();
    let watched = process.clone();
    thread::spawn(move || {
        ended(&watched, PollTimeout::NONE);
        let code = wait();
        let lost = remote && (gone.load(Ordering::Relaxed) || code == Some(LOST));
        // Both readers have gone once nothing can send any more.
        let _ = all_read.recv_timeout(REST);
        let said = String::from_utf8_lossy(&guard(&said)).trim().to_string();
        emit(AgentEvent::Exit { said, lost });
    });
    Ok(Running { input, process, stop, marked: None, silent })
}

fn server(shares: &Shares, machine: Option<String>) -> Result<Option<Arc<Connection>>, String> {
    machine.map(|id| shares.find(&id).map_err(|_| "disconnected".into())).transpose()
}

/// The whole path of the program it started. The error `missing` means there is none, and
/// `disconnected` that the server isn't connected.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn start_agent(agents: State<Agents>, shares: State<Shares>, id: String, agent: &str, machine: Option<String>, folder: &str, key: &str, channel: Channel<AgentEvent>) -> Result<String, String> {
    let known = known(agent).ok_or("There is no such agent.")?;
    let server = server(&shares, machine)?;
    if !Path::new(folder).is_absolute() || (server.is_none() && !Path::new(folder).is_dir()) {
        return Err(format!("The folder {folder} isn’t there."));
    }
    let program = match &server {
        Some(server) => server.find_again(&known.program).map_err(|error| if error == CLOSED { "disconnected".into() } else { error })?,
        None => find_here(&known.program),
    };
    let program = program.ok_or("missing")?;
    if server.is_some() {
        self::folder(server.as_deref(), folder)?;
    }
    let args = [folder, plain(key)?, &program].into_iter().chain(known.args.iter().copied()).map(String::from);
    let words = script(LAUNCH, args);
    let command = match &server {
        Some(server) => server.command(&line(&words)),
        None => {
            let mut command = Command::new(&words[0]);
            command.args(&words[1..]);
            command.into()
        }
    };
    agents.close(&id);
    let mut running = start(command, server.is_some(), move |event| {
        let _ = channel.send(event);
    })
    .map_err(|error| format!("Couldn’t start {program}: {error}"))?;
    if let Some(server) = server.clone() {
        let (process, stop, silent) = (running.process.clone(), running.stop.clone(), running.silent.clone());
        thread::spawn(move || {
            // Only no answer counts: a closed connection ends the program by itself.
            if unanswered(&process, ASKED, || server.run("true", SMALL, SILENT).map_or_else(|error| error != TOO_LONG, |_| true)) {
                silent.store(true, Ordering::Relaxed);
                stop.kill();
            }
        });
    }
    running.marked = Some((server, key.into()));
    guard(&agents.0).insert(id, running);
    Ok(program)
}

/// Where a folder leads on a server, or on this computer.
#[tauri::command(async)]
pub fn find_folder(shares: State<Shares>, machine: Option<String>, path: &str) -> Result<FoundFolder, String> {
    folder(server(&shares, machine)?.as_deref(), path)
}

#[tauri::command(async)]
pub fn left_over(shares: State<Shares>, machine: Option<String>, key: &str, all: bool) -> Result<Vec<LeftOver>, String> {
    left(server(&shares, machine)?.as_deref(), key, all)
}

#[tauri::command(async)]
pub fn end_left(shares: State<Shares>, machine: Option<String>, key: &str, pids: Vec<i32>) -> Result<(), String> {
    end(server(&shares, machine)?.as_deref(), key, &pids)
}

#[tauri::command]
pub fn write_agent(agents: State<Agents>, id: &str, line: String) -> Result<(), String> {
    let agents = guard(&agents.0);
    agents.get(id).and_then(|running| running.input.send(line).ok()).ok_or_else(|| "The agent has ended.".into())
}

#[tauri::command(async)]
pub fn close_agent(agents: State<Agents>, id: &str) {
    agents.close(id);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::Receiver;

    const PATIENCE: Duration = Duration::from_secs(10);

    fn shell(script: &str) -> (Running, Receiver<AgentEvent>) {
        let (sender, events) = mpsc::channel();
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]);
        let running = start(command, false, move |event| {
            let _ = sender.send(event);
        });
        (running.expect("spawn"), events)
    }

    fn line(events: &Receiver<AgentEvent>) -> String {
        match events.recv_timeout(PATIENCE) {
            Ok(AgentEvent::Line { line }) => line,
            other => panic!("expected a line, got {other:?}"),
        }
    }

    fn alive(pid: &str) -> bool {
        std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| !stat.contains(") Z "))
    }

    fn gone(pid: &str) -> bool {
        (0..500).any(|_| {
            thread::sleep(Duration::from_millis(10));
            !alive(pid)
        })
    }

    #[test]
    fn lines_go_both_ways_and_the_exit_comes_last() {
        let (running, events) = shell(r#"echo ready; read line; echo "got $line"; echo oh no >&2; printf unfinished"#);
        assert_eq!(line(&events), "ready");
        running.input.send("maple".into()).unwrap();
        assert_eq!(line(&events), "got maple");
        assert_eq!(events.recv_timeout(PATIENCE), Ok(AgentEvent::Exit { said: "oh no".into(), lost: false }));
    }

    #[test]
    fn ending_closes_its_input_and_takes_what_it_started_with_it() {
        let (running, events) = shell("sleep 60 & echo $!; cat >/dev/null");
        let child = line(&events);
        running.end();
        assert!(gone(&child), "what it started is still there");
        assert!(matches!(events.recv_timeout(PATIENCE), Ok(AgentEvent::Exit { .. })));
    }

    #[test]
    fn a_server_is_lost_after_two_answers_that_dont_come() {
        let (running, _events) = shell("cat >/dev/null");
        let mut answers = [false, true, false, false].into_iter();
        assert!(unanswered(&running.process, Duration::from_millis(1), || answers.next().unwrap()));
        assert_eq!(answers.next(), None);
        let process = running.process.clone();
        running.end();
        assert!(!unanswered(&process, Duration::from_millis(1), || false));
    }

    #[test]
    fn what_doesnt_end_by_itself_is_killed() {
        let (running, events) = shell("trap '' TERM HUP; echo $$; while :; do sleep 1; done");
        let own = line(&events);
        running.end();
        assert!(!alive(&own));
        let deadline = std::time::Instant::now() + PATIENCE;
        while std::path::Path::new(&format!("/proc/{own}")).exists() {
            assert!(std::time::Instant::now() < deadline, "its number was never given back");
            thread::sleep(Duration::from_millis(10));
        }
    }

    /// What an agent would start, and what breaks away from it.
    fn marks_and_ends(server: Option<&Connection>, key: &str) {
        let folder = tempfile::tempdir().unwrap();
        // The program stays, with one child below it and one that has broken away.
        let program = "(setsid sleep 61 >/dev/null 2>&1 &); sleep 62 >/dev/null 2>&1 & echo ready; exec sleep 63";
        let words = script(LAUNCH, [&folder.path().display().to_string(), key, "sh", "-c", program].map(String::from));
        let command = match server {
            Some(server) => server.command(&crate::share::line(&words)),
            None => {
                let mut command = Command::new(&words[0]);
                command.args(&words[1..]);
                command.into()
            }
        };
        let (sender, events) = mpsc::channel();
        let running = start(command, false, move |event| {
            let _ = sender.send(event);
        })
        .unwrap();
        assert_eq!(line(&events), "ready");
        let names = |all| {
            let mut names: Vec<_> = left(server, key, all).unwrap().into_iter().map(|process| process.command).collect();
            names.sort();
            names
        };
        // Until it has become the sleep it is setsid.
        let deadline = std::time::Instant::now() + PATIENCE;
        while !names(true).contains(&"sleep 61".into()) && std::time::Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        let broken = names(false);
        assert_eq!(broken, ["sleep 61"]);
        assert!(["sleep 61", "sleep 62", "sleep 63"].iter().all(|name| names(true).iter().any(|found| found == name)));
        let all: Vec<_> = left(server, key, true).unwrap().into_iter().map(|process| process.pid).collect();
        end(server, "another-mark", &all).unwrap();
        assert!(!names(true).is_empty(), "another conversation ended these");
        end(server, key, &all).unwrap();
        assert_eq!(names(true), Vec::<String>::new());
        drop(running);
    }

    #[test]
    fn what_an_agent_leaves_is_found_and_ended() {
        marks_and_ends(None, &format!("here-{}", std::process::id()));
        let (_home, server) = crate::share::tests::far();
        marks_and_ends(Some(&server), &format!("far-{}", std::process::id()));
        assert!(left(None, "a*", true).is_err());
    }

    #[test]
    fn a_folder_is_named_whole_or_from_home() {
        let (home, server) = crate::share::tests::far();
        std::fs::create_dir(home.path().join("a b")).unwrap();
        let top = home.path().display().to_string();
        let found = folder(Some(&server), "~/a b").unwrap();
        assert_eq!((found.folder, found.home), (format!("{top}/a b"), top.clone()));
        assert!(folder(Some(&server), "a b").unwrap_err().contains("whole path"));
        assert!(folder(Some(&server), "~/gone").unwrap_err().contains("no folder"));
    }
}
