//! Coding agents on this computer. Only programs from the list here are started, and their lines go
//! to the interface and back unread.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::fd::{AsFd, FromRawFd, OwnedFd};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, Stdio};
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
use crate::share::{Program, find_here};

/// A longer line isn't a message any more.
const MAX_LINE: u64 = 32 * 1024 * 1024;
/// How much of what it says on the side is kept, to tell why it ended.
const SAID: usize = 4096;
/// Time to end on its own after its input has closed.
const GRACE: u16 = 3000;
/// Time for the rest of its output after it has ended. Something it started may hold the pipe.
const REST: Duration = Duration::from_millis(500);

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
    /// The last thing that comes. `said` is the end of what it wrote on the side.
    Exit { said: String },
}

struct Running {
    /// Dropped to close its input, which asks it to end.
    input: mpsc::Sender<String>,
    process: Arc<OwnedFd>,
    group: Pid,
}

impl Running {
    /// Returns once it has ended. What doesn't end by itself is killed.
    fn end(self) {
        drop(self.input);
        if !ended(&self.process, PollTimeout::from(GRACE)) {
            let _ = killpg(self.group, Signal::SIGKILL);
            ended(&self.process, PollTimeout::NONE);
        }
    }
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

fn start(mut command: Command, emit: impl Fn(AgentEvent) + Send + Sync + 'static) -> io::Result<Running> {
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).process_group(0);
    // SAFETY: only an async-signal-safe call runs between fork and exec.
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
        Ok(process) => Arc::new(process),
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error.into());
        }
    };
    let emit = Arc::new(emit);
    let (input, lines) = mpsc::channel::<String>();
    let mut stdin = child.stdin.take().expect("piped");
    thread::spawn(move || {
        for line in lines {
            if stdin.write_all(line.as_bytes()).and_then(|()| stdin.write_all(b"\n")).is_err() {
                break;
            }
        }
    });

    let (read, all_read) = mpsc::channel::<()>();
    let stdout = child.stdout.take().expect("piped");
    let (to, done) = (emit.clone(), read.clone());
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
            let _ = killpg(group, Signal::SIGKILL);
        }
    });

    let said = Arc::new(Mutex::new(Vec::new()));
    let mut stderr = child.stderr.take().expect("piped");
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

    let watched = process.clone();
    thread::spawn(move || {
        ended(&watched, PollTimeout::NONE);
        // Not collected yet, so the group's number is still its own.
        let _ = killpg(group, Signal::SIGKILL);
        let _ = child.wait();
        // Both readers have gone once nothing can send any more.
        let _ = all_read.recv_timeout(REST);
        let said = String::from_utf8_lossy(&guard(&said)).trim().to_string();
        emit(AgentEvent::Exit { said });
    });
    Ok(Running { input, process, group })
}

/// The whole path of the program it started. The error `missing` means there is none.
#[tauri::command(async)]
pub fn start_agent(agents: State<Agents>, id: String, agent: &str, folder: &str, channel: Channel<AgentEvent>) -> Result<String, String> {
    let known = known(agent).ok_or("There is no such agent.")?;
    if !Path::new(folder).is_absolute() || !Path::new(folder).is_dir() {
        return Err(format!("The folder {folder} isn’t there."));
    }
    let program = find_here(&known.program).ok_or("missing")?;
    let mut command = Command::new(&program);
    command.args(known.args).current_dir(folder);
    agents.close(&id);
    let running = start(command, move |event| {
        let _ = channel.send(event);
    })
    .map_err(|error| format!("Couldn’t start {program}: {error}"))?;
    guard(&agents.0).insert(id, running);
    Ok(program)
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
        let running = start(command, move |event| {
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
        assert_eq!(events.recv_timeout(PATIENCE), Ok(AgentEvent::Exit { said: "oh no".into() }));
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
    fn what_doesnt_end_by_itself_is_killed() {
        let (running, events) = shell("trap '' TERM HUP; echo $$; while :; do sleep 1; done");
        let own = line(&events);
        running.end();
        assert!(!alive(&own));
    }
}
