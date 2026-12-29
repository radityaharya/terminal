//! One SSH connection for all that a pane needs from its server, so its Docker is reached without a
//! second login. The pane logs in and asks its questions; everything else goes over its connection.

use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::{self, DirBuilder, File};
use std::io::{ErrorKind, Read, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::thread;
use std::time::{Duration, Instant};

use nix::unistd::Uid;
use tauri::State;
use tauri::async_runtime::{JoinHandle, spawn, spawn_blocking};
use tauri::ipc::Channel;
use tokio::io::copy_bidirectional;
use tokio::net::{UnixListener, UnixStream};
use tokio::sync::oneshot;
use tokio::task::JoinSet;

use crate::guard;
use crate::launch::quote;
use crate::ports::Ports;
use crate::ssh::{Client, Exec, LOST};

mod find;
pub use find::{Program, find_here, script};
use find::{Found, find, find_near};

pub const CLOSED: &str = "The connection to this server has closed. Reconnect its tab, then try again.";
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

impl From<Command> for Exec {
    fn from(command: Command) -> Self {
        Self::Local(command)
    }
}

/// Runs a program to its end, but no longer than `time`. One that says more than `most` bytes is
/// ended there. Whoever holds its pipes after that isn't waited for.
pub fn finish(command: impl Into<Exec>, most: u64, time: Duration) -> Result<Output, String> {
    fed(command.into(), None, most, time)
}

/// `finish` for a program that also reads something.
fn fed(command: Exec, input: Option<&[u8]>, most: u64, time: Duration) -> Result<Output, String> {
    let remote = !matches!(command, Exec::Local(_));
    let mut child = command.spawn(input.is_some(), true).map_err(|error| format!("Couldn’t run it: {error}"))?;
    if let (Some(input), Some(mut to)) = (input, child.stdin.take()) {
        let input = input.to_vec();
        thread::spawn(move || to.write_all(&input));
    }
    fn reader(from: Option<Box<dyn Read + Send>>, most: u64) -> thread::JoinHandle<Vec<u8>> {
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
    // The connection is gone, unless it ended because nobody read on.
    if remote && status.code() == Some(LOST) && (read.len() as u64) < most {
        return Err(CLOSED.into());
    }
    let said = said.join().unwrap_or_default();
    Ok(Output { ok: status.success(), out: read, said: String::from_utf8_lossy(&said).into_owned() })
}

#[derive(Default)]
struct Docker {
    socket: Option<PathBuf>,
    bridge: Option<JoinHandle<()>>,
}

pub struct Connection {
    pub id: String,
    /// None until the pane that opens it has logged in.
    client: Mutex<Option<Arc<Client>>>,
    folder: PathBuf,
    docker: tokio::sync::Mutex<Docker>,
    found: Mutex<Found>,
    /// Where the server's Docker is, for its command, once it was found.
    host: Mutex<Option<String>>,
    pub ports: Ports,
    /// A program that runs command lines in place of a server.
    #[cfg(test)]
    stand_in: Option<PathBuf>,
}

impl Connection {
    fn new(id: String, folder: PathBuf) -> Self {
        Self {
            id,
            client: Mutex::default(),
            folder,
            docker: Default::default(),
            found: Mutex::default(),
            host: Mutex::default(),
            ports: Ports::default(),
            #[cfg(test)]
            stand_in: None,
        }
    }

    pub fn logged_in(&self, client: Arc<Client>) {
        *guard(&self.client) = Some(client);
    }

    pub fn client(&self) -> Option<Arc<Client>> {
        guard(&self.client).clone()
    }

    /// What speaks SFTP with this server over its input and output.
    pub fn sftp(&self) -> Exec {
        self.client().map_or(Exec::Closed, |client| Exec::Subsystem(client, "sftp"))
    }

    pub fn alive(&self) -> bool {
        #[cfg(test)]
        if self.stand_in.is_some() {
            return true;
        }
        self.client().is_some_and(|client| !client.closed())
    }

    /// Runs a command on the server, read by its login shell.
    pub fn command(&self, line: &str) -> Exec {
        #[cfg(test)]
        if let Some(program) = &self.stand_in {
            let mut command = Command::new(program);
            command.arg(line);
            return Exec::Local(command);
        }
        self.client().map_or(Exec::Closed, |client| Exec::Remote(client, line.into()))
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

    /// The command line for a pane of its own on this server, with the program where it was found.
    pub fn pane_line(&self, words: &[String]) -> Option<String> {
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
        (!words.is_empty()).then(|| line(&words))
    }

    fn file(&self, kind: &str) -> PathBuf {
        self.folder.join(format!("{}.{kind}", self.id))
    }

    /// A socket of this computer that leads to the server's Docker, and whether it answers.
    async fn lead(self: &Arc<Self>, docker: &mut Docker, kind: &str, dial: Dial) -> Result<Option<PathBuf>, String> {
        let socket = self.file(kind);
        let _ = fs::remove_file(&socket);
        let listener = {
            let _runtime = tauri::async_runtime::handle();
            UnixListener::bind(&socket).map_err(|error| error.to_string())?
        };
        if let Some(old) = docker.bridge.replace(spawn(bridge(listener, Arc::downgrade(self), dial))) {
            old.abort();
        }
        if answers(&socket).await {
            docker.socket = Some(socket.clone());
            return Ok(Some(socket));
        }
        Ok(None)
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
        if state == "there"
            && let Some(socket) = self.lead(&mut docker, "socket", Dial::Socket(path)).await?
        {
            return Ok(socket);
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
        let words = aimed(command, guard(&self.host).as_deref(), &["system".into(), "dial-stdio".into()]);
        match self.lead(&mut docker, "dial", Dial::Command(line(&words))).await? {
            Some(socket) => Ok(socket),
            None => Err(NOT_RUNNING.into()),
        }
    }

    /// Looks for Docker again, and says why it can't be reached.
    pub async fn why(self: &Arc<Self>) -> String {
        {
            let mut docker = self.docker.lock().await;
            docker.socket = None;
            guard(&self.found).forget(&DOCKER);
        }
        self.docker().await.err().unwrap_or_else(|| "The connection to Docker broke off.".into())
    }
}

const NOT_RUNNING: &str = "Docker isn’t running on this server. Start it there, then try again.";
const DENIED: &str = "You may not use Docker on this server. Have your user added to its docker group, then reconnect.";

impl Drop for Connection {
    fn drop(&mut self) {
        if let Some(bridge) = self.docker.get_mut().bridge.take() {
            bridge.abort();
        }
        let _ = fs::remove_file(self.file("socket"));
        let _ = fs::remove_file(self.file("dial"));
    }
}

pub async fn blocking<T: Send + 'static>(run: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    spawn_blocking(run).await.map_err(|error| error.to_string())?
}

async fn answers(socket: &Path) -> bool {
    let Ok(client) = crate::web::client().unix_socket(socket).timeout(ANSWER).build() else { return false };
    client.get("http://docker/_ping").send().await.is_ok()
}

/// How a connection to Docker is made on the server.
#[derive(Clone)]
enum Dial {
    Socket(String),
    /// A `docker system dial-stdio`.
    Command(String),
}

/// Gives every connection to this socket to the server's Docker.
async fn bridge(listener: UnixListener, connection: Weak<Connection>, dial: Dial) {
    let mut streams = JoinSet::new();
    while let Ok((stream, _)) = listener.accept().await {
        while streams.try_join_next().is_some() {}
        let Some(connection) = connection.upgrade() else { return };
        #[cfg(test)]
        if let (Some(_), Dial::Command(line)) = (&connection.stand_in, &dial) {
            stand_in_dial(stream, connection.command(line));
            continue;
        }
        let Some(client) = connection.client() else { continue };
        streams.spawn(carry(stream, client, dial.clone()));
    }
}

async fn carry(mut here: UnixStream, client: Arc<Client>, dial: Dial) {
    let channel = match dial {
        Dial::Socket(path) => client.unix(&path).await.ok(),
        Dial::Command(line) => match client.session().await {
            Ok(channel) => channel.exec(true, line).await.ok().map(|()| channel),
            Err(_) => None,
        },
    };
    if let Some(channel) = channel {
        let _ = copy_bidirectional(&mut here, &mut channel.into_stream()).await;
    }
}

#[cfg(test)]
fn stand_in_dial(stream: UnixStream, command: Exec) {
    use std::os::fd::OwnedFd;
    let Exec::Local(mut command) = command else { return };
    let Ok(stream) = stream.into_std() else { return };
    let _ = stream.set_nonblocking(false);
    let Ok(other) = stream.try_clone() else { return };
    command.stdin(OwnedFd::from(stream)).stdout(OwnedFd::from(other)).stderr(std::process::Stdio::null());
    if let Ok(mut child) = command.spawn() {
        thread::spawn(move || child.wait());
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
            command.into()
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
    /// Dropped to stop keeping the connection.
    kept: Mutex<Option<oneshot::Sender<()>>>,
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
        Self::inside(std::env::var_os("XDG_RUNTIME_DIR"))
    }

    /// With its sockets in a folder of their own below `runtime`.
    pub fn inside(runtime: Option<OsString>) -> Self {
        let base = runtime_base(runtime);
        let made = own_folder(&base).inspect_err(|error| eprintln!("Sockets can’t be made: {error}"));
        let folder = made.ok().inspect(|made| {
            let own = made.0.clone();
            // What an app that crashed has left.
            thread::spawn(move || sweep_others(&base, &own));
        });
        Self { folder, known: Mutex::default(), next: AtomicU32::new(1), kept: Mutex::default() }
    }

    /// A connection that is about to be logged in to.
    pub fn open(&self) -> Arc<Connection> {
        let id = format!("server-{}", self.next.fetch_add(1, Ordering::Relaxed));
        // Without a folder no socket can be made in it, and the rest works.
        let folder = self.folder.as_ref().map_or_else(|| PathBuf::from("/dev/null"), |(folder, _)| folder.clone());
        let connection = Arc::new(Connection::new(id.clone(), folder));
        let mut known = guard(&self.known);
        known.retain(|_, connection| connection.strong_count() > 0);
        known.insert(id, Arc::downgrade(&connection));
        connection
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
        let (keep, mut dropped) = oneshot::channel();
        *kept = Some(keep);
        spawn(async move {
            while connection.alive() {
                tokio::select! {
                    _ = &mut dropped => break,
                    () = tokio::time::sleep(Duration::from_secs(1)) => {}
                }
            }
            drop(connection);
            ended();
        });
        Ok(())
    }

    /// Before the app ends, because its threads end with it.
    pub fn end(&self) {
        if let Some((folder, _)) = &self.folder {
            let _ = fs::remove_dir_all(folder);
        }
    }
}

/// Where the sockets go. Some systems set no XDG_RUNTIME_DIR, so then it is in /tmp,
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
            let _ = fs::remove_dir_all(&folder);
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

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
        let deadline = Instant::now() + Duration::from_secs(3);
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
        let mut connection = Connection::new("far".into(), folder.path().to_owned());
        connection.stand_in = Some(ssh);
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
        let pane = server.pane_line(&["docker".into(), "exec".into(), "web".into()]);
        assert_eq!(pane, Some(line(&[program, "-H".into(), "unix:///a b.sock".into(), "exec".into(), "web".into()])));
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
        let (_home, server) = far();
        let ends = |script: &str| server.run(script, 10, ANSWER).map(|done| (done.ok, done.out.len()));
        assert_eq!(ends("yes 2>/dev/null; exit 255"), Ok((false, 10)));
        assert_eq!(finish(Exec::Closed, 10, ANSWER).err().as_deref(), Some(CLOSED));
        // Only a server's 255 means that the connection is gone.
        let mut local = Command::new("sh");
        local.args(["-c", "echo short; exit 255"]);
        assert!(finish(local, 10, ANSWER).is_ok());
    }
}
