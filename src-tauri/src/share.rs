//! One ssh connection for all that a pane needs from its server, so its Docker is reached without a
//! second login. The pane's own ssh opens it and asks its questions; everything else goes through its
//! control socket. When the user's ssh config shares connections already, theirs is used and never ended.

use std::collections::HashMap;
use std::ffi::{OsStr, OsString};
use std::fs::{self, DirBuilder, File};
use std::io::{ErrorKind, Read, Write};
use std::os::fd::OwnedFd;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicI32, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

use nix::sys::signal::{Signal, killpg};
use nix::unistd::{Pid, Uid};
use tauri::State;
use tauri::async_runtime::{JoinHandle, spawn, spawn_blocking};
use tauri::ipc::Channel;
use tokio::net::UnixListener;

use crate::guard;
use crate::launch::quote;
use crate::ports::Ports;
use crate::session::Launch;

mod find;
pub use find::{Program, find_here, script};
use find::{Found, find, find_near};

pub const CLOSED: &str = "The connection to this server has closed. Reconnect its tab, then try again.";
/// Seconds the connection stays without anyone using it. The app ends it sooner; this is for when it can't.
const PERSIST: &str = "ControlPersist=10";
/// For what the connection's own process answers.
const SOON: Duration = Duration::from_secs(3);
pub const ANSWER: Duration = Duration::from_secs(20);
pub const SMALL: u64 = 64 * 1024;
pub const TOO_LONG: &str = "The server took too long to answer.";

pub const DOCKER: Program = Program { name: "docker", folders: &[], env: &[] };

/// Finds the server's Docker the way its own command does, which is given if there is one, and else
/// the user's own rootless one, whose address is often set only for shells that a person types in. One line
/// in double quotes only, for login shells such as csh: it is sent in single ones.
const LOOK: &str = r#"h=$DOCKER_HOST; d=$h; [ -n "$h" ] || [ -z "$1" ] || h=$("$1" context inspect --format "{{.Endpoints.docker.Host}}" 2>/dev/null); [ -n "$h" ] || h=unix://$2; case $h in unix://*) s=${h#unix://} ;; *) echo "elsewhere -"; exit ;; esac; if [ -z "$d" ] && [ ! -S "$s" ] && [ "$s" = "$2" ]; then r=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/docker.sock; [ -S "$r" ] && s=$r; fi; if [ ! -S "$s" ]; then echo "absent $s"; elif [ ! -w "$s" ]; then echo "denied $s"; else echo "there $s"; fi"#;

/// Where Docker listens unless it is told otherwise.
const SYSTEM: &str = "/var/run/docker.sock";

fn look(docker: Option<&String>, system: &str) -> Vec<String> {
    ["sh", "-c", LOOK, "sh", docker.map_or("", |path| path), system].map(String::from).to_vec()
}

pub struct Output {
    pub ok: bool,
    pub out: Vec<u8>,
    pub said: String,
}

/// Runs a program to its end, but no longer than `time`. One that says more than `most` bytes is
/// ended there. Whoever holds its pipes after that, such as a shared connection, isn't waited for.
pub fn finish(command: Command, most: u64, time: Duration) -> Result<Output, String> {
    fed(command, None, most, time)
}

/// `finish` for a program that also reads something.
fn fed(mut command: Command, input: Option<&[u8]>, most: u64, time: Duration) -> Result<Output, String> {
    let from = if input.is_some() { Stdio::piped() } else { Stdio::null() };
    let piped = command.stdin(from).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = piped.spawn().map_err(|error| format!("Couldn’t run ssh: {error}"))?;
    if let (Some(input), Some(mut to)) = (input, child.stdin.take()) {
        let input = input.to_vec();
        thread::spawn(move || to.write_all(&input));
    }
    fn reader(from: Option<impl Read + Send + 'static>, most: u64) -> thread::JoinHandle<Vec<u8>> {
        thread::spawn(move || {
            let mut read = Vec::new();
            if let Some(from) = from {
                let _ = from.take(most).read_to_end(&mut read);
            }
            read
        })
    }
    let mut out = Some(reader(child.stdout.take(), most));
    let said = reader(child.stderr.take(), SMALL);
    let mut read = Vec::new();
    let deadline = Instant::now() + time;
    let status = loop {
        if let Some(done) = out.take_if(|out| out.is_finished()) {
            read = done.join().unwrap_or_default();
            if read.len() as u64 == most {
                let _ = child.kill();
                let _ = child.wait();
                return Ok(Output { ok: false, out: read, said: String::new() });
            }
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(5)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(TOO_LONG.into());
            }
        }
    };
    if let Some(out) = out {
        read = out.join().unwrap_or_default();
    }
    // ssh's own failure. It never opens a connection of its own here, so the shared one is gone,
    // unless it failed because nobody read on.
    if status.code() == Some(255) && (read.len() as u64) < most {
        return Err(CLOSED.into());
    }
    let said = said.join().unwrap_or_default();
    Ok(Output { ok: status.success(), out: read, said: String::from_utf8_lossy(&said).into_owned() })
}

/// An ssh that can only use the connection behind this socket, and never opens another.
pub fn through(control: &Path) -> Command {
    by(Path::new("ssh"), control)
}

fn by(ssh: &Path, control: &Path) -> Command {
    let mut command = Command::new(ssh);
    command.args(["-F", "none", "-S"]).arg(control);
    command.args(["-o", "ControlMaster=no", "-o", "BatchMode=yes", "-o", "ProxyCommand=false"]);
    command
}

/// Asks the connection's own process for something, such as “check” or “exit”.
fn ask(control: &Path, what: &str, forward: Option<&str>) -> bool {
    let mut command = through(control);
    command.args(["-O", what]);
    if let Some(forward) = forward {
        command.args(["-L", forward]);
    }
    command.args(["--", "server"]);
    finish(command, SMALL, SOON).is_ok_and(|done| done.ok)
}

/// All that ssh would use for this connection, the user's ssh config included.
fn configured(launch: &Launch) -> Option<String> {
    let mut command = Command::new(&launch.program);
    command.arg("-G").args(&launch.args);
    let done = finish(command, SMALL, SOON).ok()?;
    Some(String::from_utf8_lossy(&done.out).into_owned())
}

fn value<'a>(config: &'a str, name: &str) -> Option<&'a str> {
    let value = config.lines().find_map(|line| line.split_once(' ').filter(|(key, _)| *key == name).map(|(_, value)| value));
    value.filter(|value| *value != "none")
}

/// Runs a proxy in the user's shell, as ssh does.
const DEAF: &str = r#"sh -c 'trap "" HUP; exec "${SHELL:-/bin/sh}" -c "exec $1"' sh"#;

/// An ssh that shares its connection drops what its proxy says, such as why a jump host was refused.
/// This is the same proxy, saying it in the terminal. It also stays when its pane is hung up, as the
/// connection may be used by others, and ends with that connection.
fn heard(config: &str) -> Option<String> {
    let proxy = match (value(config, "proxycommand"), value(config, "proxyjump")) {
        (Some(command), _) => command.to_owned(),
        (None, Some(jumps)) => {
            let (before, last) = jumps.rsplit_once(',').map_or((None, jumps), |(before, last)| (Some(before), last));
            let before = before.map(|before| format!("-J {} ", quote(before))).unwrap_or_default();
            let last = if last.starts_with("ssh://") { last.into() } else { format!("ssh://{last}") };
            format!("ssh {before}-W '[%h]:%p' -- {}", quote(&last))
        }
        _ => return None,
    };
    // The redirection comes last, as fish refuses one before a command.
    Some(format!("ProxyCommand={DEAF} {} 2>/dev/tty", quote(&proxy)))
}

/// What the config says about sharing: the socket, and whether ssh may make it.
fn sharing(config: &str) -> Option<(PathBuf, bool)> {
    let path = value(config, "controlpath")?;
    let makes = value(config, "controlmaster").is_some_and(|master| !matches!(master, "false" | "no"));
    Some((path.into(), makes))
}

#[derive(Default)]
struct Docker {
    socket: Option<PathBuf>,
    bridge: Option<JoinHandle<()>>,
}

pub struct Connection {
    pub id: String,
    control: PathBuf,
    /// The user's, so only what was added to it is taken back.
    borrowed: bool,
    folder: PathBuf,
    docker: tokio::sync::Mutex<Docker>,
    found: Mutex<Found>,
    /// Where the server's Docker is, for its command, once it was found.
    host: Mutex<Option<String>>,
    /// The program that reaches the server, so that a test can stand in for it.
    ssh: PathBuf,
    /// Shared with every pane that uses the same connection of the user's.
    pub ports: Arc<Ports>,
    /// The pane's processes, until the server has let them in.
    waiting: AtomicI32,
}

impl Connection {
    pub fn started(&self, group: i32) {
        // Unless it was let in before this was noted.
        let _ = self.waiting.compare_exchange(0, group, Ordering::Relaxed, Ordering::Relaxed);
    }

    pub fn let_in(&self) {
        self.waiting.store(-1, Ordering::Relaxed);
    }

    /// Jump hosts ignore the hang-up of their pane, so one that never answered has to be ended.
    fn give_up(&self) {
        let group = self.waiting.swap(-1, Ordering::Relaxed);
        if group > 0 {
            let _ = killpg(Pid::from_raw(group), Signal::SIGKILL);
        }
    }

    /// An ssh that speaks SFTP with this server over its input and output.
    pub fn sftp(&self) -> Command {
        let mut command = by(&self.ssh, &self.control);
        command.args(["-T", "-s", "--", "server", "sftp"]);
        command
    }

    /// Whether the connection's own process still runs.
    pub fn alive(&self) -> bool {
        ask(&self.control, "check", None)
    }

    /// The ssh that runs a command on the server, read by its login shell.
    pub fn command(&self, line: &str) -> Command {
        let mut command = by(&self.ssh, &self.control);
        command.args(["-T", "--", "server", line]);
        command
    }

    /// Runs a command on the server, read by its login shell.
    pub fn run(&self, line: &str, most: u64, time: Duration) -> Result<Output, String> {
        finish(self.command(line), most, time)
    }

    /// The same for a program with its arguments.
    pub fn run_words(&self, words: &[String], time: Duration) -> Result<Output, String> {
        self.run(&line(words), SMALL, time)
    }

    /// Where a program is on this server, or `None` if it isn't there.
    pub fn find(&self, program: &Program) -> Result<Option<String>, String> {
        find(&self.found, program, &|words| self.run_words(words, ANSWER))
    }

    /// `find`, but looking anew, as a program may have been moved or removed since.
    pub fn find_again(&self, program: &Program) -> Result<Option<String>, String> {
        guard(&self.found).forget(program);
        self.find(program)
    }

    /// The server's Docker command with these arguments, sent to the Docker that the app reads.
    pub fn docker_words(&self, args: &[String]) -> Result<Vec<String>, String> {
        let docker = self.find(&DOCKER)?.unwrap_or_else(|| DOCKER.name.into());
        Ok(aimed(docker, guard(&self.host).as_deref(), args))
    }

    /// A program for a pane of its own on this server, from where it was found.
    pub fn launch(&self, words: &[String]) -> Launch {
        let mut words = words.to_vec();
        // While something is being looked for, the name has to do: a new tab waits for nothing.
        if let Some(name) = words.first_mut()
            && let Ok(found) = self.found.try_lock()
            && let Some(path) = found.known(name)
        {
            name.clone_from(path);
        }
        if words.first().is_some_and(|name| name.rsplit('/').next() == Some(DOCKER.name))
            && let Some(host) = guard(&self.host).as_deref()
        {
            words.splice(1..1, ["-H".into(), host.into()]);
        }
        let mut args: Vec<_> = through(&self.control).get_args().map(OsStr::to_owned).collect();
        args.extend(["-tt", "--", "server", &line(&words)].map(Into::into));
        Launch { program: "ssh".into(), args, env: Vec::new(), cwd: None }
    }

    /// Uses the connection until its input is closed, which also happens when the app crashes.
    /// ssh ends a connection that nobody uses.
    fn hold(&self) -> std::io::Result<Child> {
        let mut command = through(&self.control);
        command.args(["-T", "--", "server", "cat"]);
        command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
    }

    fn file(&self, kind: &str) -> PathBuf {
        self.folder.join(format!("{}.{kind}", self.id))
    }

    /// A local socket that leads to the server's Docker.
    pub async fn docker(self: &Arc<Self>) -> Result<PathBuf, String> {
        let mut docker = self.docker.lock().await;
        if let Some(socket) = &docker.socket {
            return Ok(socket.clone());
        }
        let own = self.clone();
        let (state, command, path) = blocking(move || {
            let look = |command: Option<&String>| {
                let done = own.run_words(&look(command, SYSTEM), ANSWER)?;
                // A login shell may print something of its own first.
                let out = String::from_utf8_lossy(&done.out).into_owned();
                let (state, path) = out.lines().last().unwrap_or_default().split_once(' ').unwrap_or_default();
                Ok::<_, String>((state.to_owned(), path.to_owned()))
            };
            let mut command = find_near(&own.found, &DOCKER, &|words| own.run_words(words, ANSWER))?;
            let (mut state, mut path) = look(command.as_ref())?;
            if command.is_none() && state != "there" {
                command = own.find(&DOCKER)?;
                // Only the command knows of a Docker that is somewhere else.
                if command.is_some() {
                    (state, path) = look(command.as_ref())?;
                }
            }
            Ok((state, command, path))
        })
        .await?;
        match state.as_str() {
            "absent" if command.is_none() => return Err("Docker isn’t installed on this server.".into()),
            "absent" => return Err(NOT_RUNNING.into()),
            "denied" => return Err(DENIED.into()),
            "there" | "elsewhere" => {}
            _ => return Err("This server didn’t say where its Docker is.".into()),
        }
        *guard(&self.host) = (state == "there").then(|| format!("unix://{path}"));
        if state == "there" {
            let own = self.clone();
            let socket = blocking(move || Ok(add_forward(&own.folder, &own.id, &own.control, &path))).await?;
            if let Some(socket) = socket {
                if answers(&socket).await {
                    docker.socket = Some(socket.clone());
                    return Ok(socket);
                }
                let own = self.clone();
                blocking(move || Ok(take_back(&own.folder, &own.id))).await?;
            }
        }
        let own = self.clone();
        let command = match command {
            Some(command) => Some(command),
            None => blocking(move || own.find(&DOCKER)).await?,
        };
        let Some(command) = command else {
            return Err("This server doesn’t let its Docker be reached over ssh.".into());
        };
        // The server refuses to forward sockets, or its Docker has none. Its own command can still connect.
        let socket = self.file("dial");
        let _ = fs::remove_file(&socket);
        let listener = UnixListener::bind(&socket).map_err(|error| error.to_string())?;
        if let Some(old) = docker.bridge.replace(spawn(bridge(listener, self.ssh.clone(), self.control.clone(), aimed(command, guard(&self.host).as_deref(), &["system".into(), "dial-stdio".into()])))) {
            old.abort();
        }
        if answers(&socket).await {
            docker.socket = Some(socket.clone());
            return Ok(socket);
        }
        Err(NOT_RUNNING.into())
    }

    /// Looks for Docker again, and says why it can't be reached.
    pub async fn why(self: &Arc<Self>) -> String {
        let own = self.clone();
        {
            let mut docker = self.docker.lock().await;
            docker.socket = None;
            let forget = move || {
                guard(&own.found).forget(&DOCKER);
                take_back(&own.folder, &own.id);
                Ok(())
            };
            let _ = blocking(forget).await;
        }
        self.docker().await.err().unwrap_or_else(|| "The connection to Docker broke off.".into())
    }
}

const NOT_RUNNING: &str = "Docker isn’t running on this server. Start it there, then try again.";
const DENIED: &str = "You may not use Docker on this server. Have your user added to its docker group, then reconnect.";

impl Drop for Connection {
    fn drop(&mut self) {
        self.give_up();
        if let Some(bridge) = self.docker.get_mut().bridge.take() {
            bridge.abort();
        }
        take_back(&self.folder, &self.id);
        if !self.borrowed {
            ask(&self.control, "exit", None);
        }
        let _ = fs::remove_file(self.file("dial"));
    }
}

/// A local socket that leads through a connection to a socket or port of its server.
pub fn add_forward(folder: &Path, id: &str, control: &Path, to: &str) -> Option<PathBuf> {
    let socket = folder.join(format!("{id}.socket"));
    let forward = format!("{}:{to}", socket.display());
    // Written first, so that it can be taken back even after a crash.
    fs::write(folder.join(format!("{id}.forward")), format!("{}\n{forward}", control.display())).ok()?;
    ask(control, "forward", Some(&forward)).then_some(socket)
}

/// Removes the forward added to a connection, whoever the connection belongs to.
pub fn take_back(folder: &Path, id: &str) {
    let note = folder.join(format!("{id}.forward"));
    if let Ok(text) = fs::read_to_string(&note)
        && let Some((control, forward)) = text.split_once('\n')
    {
        ask(Path::new(control), "cancel", Some(forward));
    }
    let _ = fs::remove_file(folder.join(format!("{id}.socket")));
    let _ = fs::remove_file(note);
}

pub async fn blocking<T: Send + 'static>(run: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    spawn_blocking(run).await.map_err(|error| error.to_string())?
}

async fn answers(socket: &Path) -> bool {
    let Ok(client) = reqwest::Client::builder().unix_socket(socket).timeout(ANSWER).build() else { return false };
    client.get("http://docker/_ping").send().await.is_ok()
}

/// Gives every connection to this socket to a `docker system dial-stdio` on the server.
async fn bridge(listener: UnixListener, ssh: PathBuf, control: PathBuf, words: Vec<String>) {
    let dial = line(&words);
    while let Ok((stream, _)) = listener.accept().await {
        let Ok(stream) = stream.into_std() else { continue };
        let _ = stream.set_nonblocking(false);
        let Ok(other) = stream.try_clone() else { continue };
        let mut command = by(&ssh, &control);
        command.args(["-T", "--", "server", &dial]);
        command.stdin(OwnedFd::from(stream)).stdout(OwnedFd::from(other)).stderr(Stdio::null());
        if let Ok(mut child) = command.spawn() {
            thread::spawn(move || child.wait());
        }
    }
}

fn aimed(docker: String, host: Option<&str>, args: &[String]) -> Vec<String> {
    let host = host.map(|host| ["-H".to_owned(), host.to_owned()]);
    [docker].into_iter().chain(host.into_iter().flatten()).chain(args.iter().cloned()).collect()
}

/// Runs words on a server, or without one on this computer.
pub fn run_on(server: Option<&Connection>, words: &[String], input: Option<&[u8]>, most: u64, time: Duration) -> Result<Output, String> {
    let command = match server {
        Some(server) => server.command(&line(words)),
        None => {
            let mut command = Command::new(&words[0]);
            command.args(&words[1..]);
            command
        }
    };
    fed(command, input, most, time)
}

pub fn line(words: &[String]) -> String {
    words.iter().map(|word| quote(word)).collect::<Vec<_>>().join(" ")
}

/// A connection lives as long as a pane uses it, or while it is kept.
pub struct Shares {
    folder: Option<(PathBuf, File)>,
    known: Mutex<HashMap<String, Weak<Connection>>>,
    next: AtomicU32,
    kept: Mutex<Option<ChildStdin>>,
}

/// Keeps a server's connection open without a pane, in place of the one kept before, and tells when
/// it is kept no longer. Without a `machine` none is.
#[tauri::command]
pub fn keep_server(shares: State<Shares>, machine: Option<String>, ended: Channel<()>) -> Result<(), String> {
    shares.keep(machine.as_deref(), move || {
        let _ = ended.send(());
    })
}

impl Shares {
    pub fn new() -> Self {
        let base = runtime_base(std::env::var_os("XDG_RUNTIME_DIR"));
        let made = own_folder(&base).inspect_err(|error| eprintln!("Connections can’t be shared: {error}"));
        let folder = made.ok().inspect(|made| {
            let own = made.0.clone();
            // What an app that crashed has left.
            thread::spawn(move || sweep_others(&base, &own));
        });
        Self { folder, known: Mutex::default(), next: AtomicU32::new(1), kept: Mutex::default() }
    }

    /// Makes this ssh share its connection. Also says whether the server has let it in already.
    pub fn share(&self, launch: &mut Launch) -> Option<(Arc<Connection>, bool)> {
        let (folder, _) = self.folder.as_ref()?;
        let id = format!("server-{}", self.next.fetch_add(1, Ordering::Relaxed));
        let config = configured(launch).unwrap_or_default();
        if let Some(proxy) = heard(&config) {
            launch.args.splice(0..0, ["-o".into(), proxy.into()]);
        }
        let theirs = sharing(&config).map(|(path, makes)| (ask(&path, "check", None), path, makes));
        let (control, borrowed, open) = match theirs {
            Some((open, path, makes)) if open || makes => (path, true, open),
            _ => (folder.join(format!("{id}.ssh")), false, false),
        };
        // Theirs is named too: its name can depend on the jump host, which `heard` has replaced.
        let path = format!("ControlPath=\"{}\"", control.display().to_string().replace('%', "%%"));
        launch.args.splice(0..0, ["-o", &path].map(Into::into));
        if !borrowed {
            launch.args.splice(0..0, ["-o", "ControlMaster=auto", "-o", PERSIST].map(Into::into));
        }
        let docker = tokio::sync::Mutex::default();
        let mut known = guard(&self.known);
        known.retain(|_, connection| connection.strong_count() > 0);
        let same = known.values().filter_map(Weak::upgrade).find(|other| other.control == control);
        let ports = same.map_or_else(|| Arc::new(Ports::new(folder.clone(), id.clone(), control.clone())), |other| other.ports.clone());
        let connection = Arc::new(Connection { id: id.clone(), control, borrowed, folder: folder.clone(), docker, found: Mutex::default(), host: Mutex::default(), ssh: "ssh".into(), ports, waiting: AtomicI32::new(0) });
        known.insert(id, Arc::downgrade(&connection));
        Some((connection, open))
    }

    /// Only ever this very connection: one that was opened again since has another id.
    pub fn find(&self, id: &str) -> Result<Arc<Connection>, String> {
        guard(&self.known).get(id).and_then(Weak::upgrade).ok_or_else(|| CLOSED.into())
    }

    fn keep(&self, machine: Option<&str>, ended: impl FnOnce() + Send + 'static) -> Result<(), String> {
        let mut kept = guard(&self.kept);
        *kept = None;
        let Some(machine) = machine else { return Ok(()) };
        let connection = self.find(machine)?;
        let mut held = connection.hold().map_err(|error| format!("Couldn’t run ssh: {error}"))?;
        *kept = held.stdin.take();
        thread::spawn(move || {
            let _ = held.wait();
            drop(connection);
            ended();
        });
        Ok(())
    }

    /// Before the app ends, because its threads end with it.
    pub fn end(&self) {
        for connection in guard(&self.known).values().filter_map(Weak::upgrade) {
            connection.give_up();
        }
        if let Some((folder, _)) = &self.folder {
            sweep(folder);
        }
    }
}

/// Where the control sockets go. Some systems set no XDG_RUNTIME_DIR, so then it is in /tmp,
/// whatever TMPDIR says: a socket's path may only be short.
fn runtime_base(runtime: Option<OsString>) -> PathBuf {
    match runtime.filter(|runtime| !runtime.is_empty()) {
        Some(runtime) => PathBuf::from(runtime).join("terminal-ssh"),
        None => Path::new("/tmp").join(format!("terminal-ssh-{}", Uid::current())),
    }
}

fn own_folder(base: &Path) -> std::io::Result<(PathBuf, File)> {
    match DirBuilder::new().mode(0o700).create(base) {
        Err(error) if error.kind() != ErrorKind::AlreadyExists => return Err(error),
        _ => {}
    }
    // In a shared temporary folder, someone else could have made it first.
    let found = fs::symlink_metadata(base)?;
    if !found.is_dir() || found.uid() != Uid::current().as_raw() || found.mode() & 0o077 != 0 {
        return Err(std::io::Error::other(format!("{} isn’t a private folder of yours", base.display())));
    }
    let folder = tempfile::Builder::new().prefix("").rand_bytes(6).permissions(PermissionsExt::from_mode(0o700)).tempdir_in(base)?.keep();
    // Held as long as the app runs, so another one knows this folder is in use.
    let lock = File::create(folder.join("lock"))?;
    lock.lock()?;
    Ok((folder, lock))
}

fn sweep_others(base: &Path, own: &Path) {
    for entry in fs::read_dir(base).into_iter().flatten().flatten() {
        let folder = entry.path();
        // Without a lock file it is being made right now.
        if folder != own && File::open(folder.join("lock")).is_ok_and(|lock| lock.try_lock().is_ok()) {
            sweep(&folder);
        }
    }
}

pub fn sweep(folder: &Path) {
    let files: Vec<_> = fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path()).collect();
    let of_kind = |kind: &'static str| files.iter().filter(move |file| file.extension() == Some(OsStr::new(kind)));
    for note in of_kind("forward") {
        take_back(folder, &note.file_stem().unwrap_or_default().to_string_lossy());
    }
    for control in of_kind("ssh") {
        ask(control, "exit", None);
    }
    let _ = fs::remove_dir_all(folder);
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn respects_what_the_ssh_config_shares() {
        assert_eq!(sharing("user me\ncontrolmaster false\ncontrolpersist no\n"), None);
        assert_eq!(sharing("controlmaster auto\ncontrolpath none\n"), None);
        assert_eq!(sharing("controlmaster auto\ncontrolpath /a b/c\n"), Some(("/a b/c".into(), true)));
        assert_eq!(sharing("controlmaster false\ncontrolpath /a\n"), Some(("/a".into(), false)));
    }

    #[test]
    fn sockets_go_only_in_a_private_folder() {
        assert_eq!(runtime_base(Some("/run/user/7".into())), Path::new("/run/user/7/terminal-ssh"));
        for unset in [None, Some("".into())] {
            assert!(runtime_base(unset).starts_with("/tmp"));
        }
        let folder = tempfile::tempdir().unwrap();
        let base = folder.path().join("base");
        assert!(own_folder(&base).is_ok());
        fs::set_permissions(&base, PermissionsExt::from_mode(0o755)).unwrap();
        assert!(own_folder(&base).is_err());
        let link = folder.path().join("link");
        std::os::unix::fs::symlink(folder.path(), &link).unwrap();
        assert!(own_folder(&link).is_err());
    }

    #[test]
    fn a_proxy_is_heard_in_the_terminal() {
        assert_eq!(heard("user me\nproxycommand none\n"), None);
        assert_eq!(heard("proxycommand nc -x p %h %p\n").unwrap(), format!("ProxyCommand={DEAF} 'nc -x p %h %p' 2>/dev/tty"));
        assert_eq!(heard("proxyjump gate\n").unwrap(), format!("ProxyCommand={DEAF} {} 2>/dev/tty", quote("ssh -W '[%h]:%p' -- 'ssh://gate'")));
        let two = heard("proxyjump me@gate:2201,mid\n").unwrap();
        assert_eq!(two, format!("ProxyCommand={DEAF} {} 2>/dev/tty", quote("ssh -J 'me@gate:2201' -W '[%h]:%p' -- 'ssh://mid'")));
    }

    #[test]
    fn a_closed_connection_is_never_another_machine() {
        let shares = Shares { folder: None, known: Mutex::default(), next: AtomicU32::new(1), kept: Mutex::default() };
        assert_eq!(shares.find("server-1").err().as_deref(), Some(CLOSED));
        assert_eq!(shares.keep(Some("server-1"), || {}).err().as_deref(), Some(CLOSED));
        assert_eq!(shares.keep(None, || {}), Ok(()));
    }

    #[test]
    fn only_folders_nobody_holds_are_swept() {
        let folder = tempfile::tempdir().unwrap();
        let base = folder.path().join("base");
        let (live, lock) = own_folder(&base).unwrap();
        let (own, _own) = own_folder(&base).unwrap();
        sweep_others(&base, &own);
        assert!(live.exists() && own.exists());
        drop(lock);
        // Another test may be starting a program, which holds a copy of the lock for a moment.
        let deadline = Instant::now() + SOON;
        while live.exists() && Instant::now() < deadline {
            sweep_others(&base, &own);
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!live.exists() && own.exists());
    }

    #[test]
    fn looking_for_docker_works_in_a_plain_shell() {
        let look = |host: &str| {
            let mut command = Command::new("sh");
            command.args(["-c", &line(&look(None, SYSTEM))]).env("DOCKER_HOST", host).env("PATH", "/nowhere:/bin");
            String::from_utf8(finish(command, SMALL, ANSWER).unwrap().out).unwrap()
        };
        assert!(look("unix:///no/such.sock").starts_with("absent "));
        assert!(look("unix:///no/such.sock").trim_end().ends_with(" /no/such.sock"));
        assert!(look("tcp://127.0.0.1:1").starts_with("elsewhere "));
    }

    /// A “server” that is this computer with a home of its own, without socket forwarding. Its Docker is a
    /// script that notes what it was asked, known as already found, and nothing reaches the real one.
    pub(crate) fn far() -> (tempfile::TempDir, Arc<Connection>) {
        let folder = tempfile::tempdir().unwrap();
        let home = folder.path().display().to_string();
        let script = |name: &str, text: String| {
            let file = folder.path().join(name);
            fs::write(&file, format!("#!/bin/sh\n{text}\n")).unwrap();
            fs::set_permissions(&file, PermissionsExt::from_mode(0o755)).unwrap();
            file
        };
        fs::create_dir(folder.path().join("bin")).unwrap();
        script("bin/docker", format!(r#"echo "$*" >> '{home}/asked'
case "$*" in
"context "*) echo unix:///var/run/docker.sock ;;
*dial-stdio) cr=$(printf '\r'); while read -r line && [ "$line" != "$cr" ]; do :; done; printf 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nOK' ;;
esac"#));
        let ssh = script("ssh", format!(r#"for last; do :; done; exec env -i HOME='{home}' XDG_RUNTIME_DIR='{home}' PATH=/usr/bin:/bin SHELL=/bin/sh DOCKER_HOST="$(cat '{home}/host' 2>/dev/null)" sh -c "$last""#));
        let connection = Connection {
            id: "far".into(),
            control: folder.path().join("far.ssh"),
            borrowed: true,
            folder: folder.path().to_owned(),
            docker: Default::default(),
            found: Mutex::default(),
            host: Mutex::default(),
            ssh,
            ports: Arc::new(Ports::new(folder.path().to_owned(), "far".into(), folder.path().join("far.ssh"))),
            waiting: AtomicI32::new(0),
        };
        guard(&connection.found).put(&DOCKER, folder.path().join("bin/docker").display().to_string());
        (folder, Arc::new(connection))
    }

    #[test]
    fn without_forwarding_the_servers_own_docker_is_found_and_connects() {
        let (home, server) = far();
        let _socket = std::os::unix::net::UnixListener::bind(home.path().join("docker.sock")).unwrap();
        // This computer may have a socket in the usual place, so the test names its own.
        fs::write(home.path().join("host"), format!("unix://{}/docker.sock", home.path().display())).unwrap();
        let socket = tauri::async_runtime::block_on(server.docker()).unwrap();
        assert_eq!(socket, server.file("dial"));
        let asked = fs::read_to_string(home.path().join("asked")).unwrap();
        assert!(asked.lines().any(|line| line == format!("-H unix://{}/docker.sock system dial-stdio", home.path().display())), "{asked}");
    }

    #[test]
    fn compose_and_shells_go_to_the_found_docker() {
        let (home, server) = far();
        let program = home.path().join("bin/docker").display().to_string();
        *guard(&server.host) = Some("unix:///a b.sock".into());
        let words = server.docker_words(&["compose".into(), "-p".into(), "forest".into(), "stop".into()]).unwrap();
        assert_eq!(words, [&program, "-H", "unix:///a b.sock", "compose", "-p", "forest", "stop"]);
        assert!(server.run_words(&words, ANSWER).unwrap().ok);
        assert_eq!(fs::read_to_string(home.path().join("asked")).unwrap(), "-H unix:///a b.sock compose -p forest stop\n");
        let launch = server.launch(&["docker".into(), "exec".into(), "web".into()]);
        assert_eq!(launch.args.last().unwrap(), line(&[program, "-H".into(), "unix:///a b.sock".into(), "exec".into(), "web".into()]).as_str());
    }

    #[test]
    fn a_rootless_docker_is_found_without_being_told_where() {
        let folder = tempfile::tempdir().unwrap();
        let system = folder.path().join("system.sock").display().to_string();
        let own = folder.path().join("docker.sock");
        let found = || {
            let mut command = Command::new("sh");
            command.args(["-c", &line(&look(None, &system))]).env_remove("DOCKER_HOST").env("XDG_RUNTIME_DIR", folder.path());
            String::from_utf8(finish(command, SMALL, ANSWER).unwrap().out).unwrap()
        };
        assert_eq!(found(), format!("absent {system}\n"));
        let _own = std::os::unix::net::UnixListener::bind(&own).unwrap();
        assert_eq!(found(), format!("there {}\n", own.display()));
        // The system's, where there is one.
        let _system = std::os::unix::net::UnixListener::bind(&system).unwrap();
        assert_eq!(found(), format!("there {system}\n"));
    }

    #[test]
    fn gives_up_on_what_never_ends() {
        let started = Instant::now();
        let run = |script: &str, most, time| {
            let mut command = Command::new("sh");
            command.args(["-c", script]);
            finish(command, most, time)
        };
        // Another process holds the pipes in both, as a shared connection does.
        assert!(run("sleep 9 & sleep 9", SMALL, Duration::from_millis(50)).is_err());
        let much = run("sleep 9 & yes | head -c 5000; sleep 9", 1000, ANSWER).unwrap();
        assert!(!much.ok && much.out.len() == 1000);
        assert!(started.elapsed() < Duration::from_secs(5));
        assert_eq!(run("printf abc", SMALL, ANSWER).unwrap().out, b"abc");
    }

    #[test]
    fn an_answer_that_is_too_long_is_not_a_closed_connection() {
        let ends = |script: &str| {
            let mut command = Command::new("sh");
            command.args(["-c", script]);
            finish(command, 10, ANSWER).map(|done| (done.ok, done.out.len()))
        };
        assert_eq!(ends("yes 2>/dev/null; exit 255"), Ok((false, 10)));
        assert_eq!(ends("echo short; exit 255"), Err(CLOSED.into()));
    }
}
