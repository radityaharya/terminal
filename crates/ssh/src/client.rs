//! Reaching a server, through jump hosts and proxy commands.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::keys::PublicKeyOrCertificate;
use russh::client::{self, Handle, Msg};
use russh::keys::ssh_key::Algorithm;
use russh::{Channel, Preferred};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, BufReader};
use tokio::process::{Child, Command};

use super::config::{self, Options, Proxy, Strict};
use super::{Env, Front, Hop, auth, known};
use crate::expand_home;
use crate::guard;

/// Jump hosts that name each other in the ssh config would never end.
const MOST_JUMPS: usize = 8;
const CONNECT: Duration = Duration::from_secs(30);

#[derive(Debug)]
pub struct Error(pub String);

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<String> for Error {
    fn from(text: String) -> Self {
        Self(text)
    }
}

/// A server with all that the profile and the ssh config say about it.
pub(super) struct Resolved {
    /// The name the config knows it by.
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub identity_files: Vec<String>,
    pub options: Options,
    /// Its number, when it is a jump host of the profile.
    report: Option<usize>,
}

impl Resolved {
    fn known_name(&self) -> String {
        match &self.options.host_key_alias {
            Some(alias) => alias.clone(),
            None => known::name(&self.host, self.port),
        }
    }

    fn known_files(&self, env: &Env) -> Vec<PathBuf> {
        let own = match &self.options.user_known_hosts {
            Some(files) => files.iter().map(|file| expand_home(file)).collect(),
            None => vec![env.folder.join("known_hosts"), env.folder.join("known_hosts2")],
        };
        let system = match &self.options.global_known_hosts {
            Some(files) => files.iter().map(|file| expand_home(file)).collect(),
            None => env.system_known_hosts.clone().into_iter().collect::<Vec<_>>(),
        };
        own.into_iter().chain(system).filter(|file| file != Path::new("/dev/null")).collect()
    }
}

/// `[user@]host[:port]`, or `ssh://` before it.
fn destination(text: &str) -> (Option<&str>, &str, Option<u16>) {
    let url = text.strip_prefix("ssh://");
    let rest = url.unwrap_or(text).trim_end_matches('/');
    let (user, rest) = match rest.rsplit_once('@') {
        Some((user, rest)) => (Some(user), rest),
        None => (None, rest),
    };
    if let Some((host, after)) = rest.strip_prefix('[').and_then(|rest| rest.split_once(']')) {
        return (user, host, after.strip_prefix(':').and_then(|port| port.parse().ok()));
    }
    match rest.split_once(':') {
        // More than one colon is an IPv6 address.
        Some((host, port)) if !port.contains(':') => (user, host, port.parse().ok()),
        _ => (user, rest, None),
    }
}

fn resolve(hop: &Hop, env: &Env, report: Option<usize>) -> Result<Resolved, Error> {
    let (user, alias, port) = destination(&hop.host);
    let options = config::read(alias, &env.config, &env.folder);
    let host = match &options.host_name {
        Some(name) => name.replace("%h", alias),
        None => alias.to_owned(),
    };
    let user = Some(hop.user.clone())
        .filter(|user| !user.is_empty())
        .or_else(|| user.map(str::to_owned))
        .or_else(|| options.user.clone())
        .or_else(local_user)
        .ok_or_else(|| Error(format!("Say which user to log in to {alias} as.")))?;
    let port = hop.port.or(port).or(options.port).unwrap_or(22);
    let identity_files = hop.identity_files.iter().chain(&options.identity_files).cloned().collect();
    Ok(Resolved { alias: alias.into(), host, port, user, identity_files, options, report })
}

fn local_user() -> Option<String> {
    // Android names each app's user itself, which no server knows.
    if cfg!(target_os = "android") {
        return None;
    }
    let user = nix::unistd::User::from_uid(nix::unistd::Uid::current()).ok().flatten();
    user.map(|user| user.name)
}

/// What a login would use for a server.
pub struct Found {
    pub host: String,
    pub user: String,
    pub port: u16,
    pub identity_files: Vec<String>,
    /// The jump hosts the config puts in front of it, as it writes them.
    pub jump: Option<String>,
    /// Whether the config reaches it through a program.
    pub command: bool,
}

pub fn look_up(hop: &Hop, env: &Env) -> Option<Found> {
    let server = resolve(hop, env, None).ok()?;
    let mut identity_files = server.identity_files;
    if identity_files.is_empty() {
        identity_files = auth::DEFAULT_KEYS.iter().map(|name| env.folder.join(name).display().to_string()).collect();
    }
    let (jump, command) = match server.options.proxy {
        Some(Proxy::Jump(jump)) => (Some(jump), false),
        Some(Proxy::Command(_)) => (None, true),
        _ => (None, false),
    };
    Some(Found { host: server.host, user: server.user, port: server.port, identity_files, jump, command })
}

/// Every server on the way, the first to be reached at the front. The profile's jump hosts count
/// in place of what the config says about the target.
fn route(jumps: &[Hop], target: &Hop, env: &Env) -> Result<Vec<Resolved>, Error> {
    let mut route = Vec::new();
    for (index, jump) in jumps.iter().enumerate() {
        add(resolve(jump, env, Some(index))?, index == 0, env, &mut route)?;
    }
    add(resolve(target, env, None)?, jumps.is_empty(), env, &mut route)?;
    Ok(route)
}

/// Adds a server, and before it, if it is the first, the jump hosts its config asks for.
fn add(server: Resolved, first: bool, env: &Env, route: &mut Vec<Resolved>) -> Result<(), Error> {
    if route.len() >= MOST_JUMPS {
        return Err(Error("The jump hosts in your ssh config never end.".into()));
    }
    if first && let Some(Proxy::Jump(jumps)) = &server.options.proxy {
        for (index, jump) in jumps.split(',').enumerate() {
            let hop = Hop { host: jump.trim().into(), ..Hop::default() };
            add(resolve(&hop, env, None)?, index == 0, env, route)?;
        }
    }
    route.push(server);
    Ok(())
}

pub struct Handler {
    name: String,
    files: Vec<PathBuf>,
    strict: Strict,
    front: Arc<dyn Front>,
    /// Why the server's key wasn't trusted.
    refused: Arc<Mutex<Option<String>>>,
}

impl client::Handler for Handler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, presented: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let PublicKeyOrCertificate::PublicKey { key, .. } = presented else { return Ok(false) };
        let refuse = |why: String| {
            *guard(&self.refused) = Some(why);
            Ok(false)
        };
        let shown = key.fingerprint(Default::default());
        match known::check(&self.name, key, &self.files) {
            known::Verdict::Known => return Ok(true),
            known::Verdict::Changed { file, line } => {
                return refuse(format!(
                    "The key of {} has changed. It could be someone pretending to be the server. Its key is now {shown}. If you trust it, remove line {line} of {}.",
                    self.name,
                    file.display()
                ));
            }
            known::Verdict::Unknown => {}
        }
        match self.strict {
            Strict::Yes => return refuse(format!("{} isn’t a known server, and your ssh config only allows known ones.", self.name)),
            Strict::AcceptNew => {}
            Strict::Ask => {
                let question = format!(
                    "{} isn’t a known server.\r\nIts {} key is {shown}.\r\nConnect and remember it (yes/no)? ",
                    self.name,
                    key.algorithm()
                );
                loop {
                    let Some(answer) = self.front.ask(&question, true).await else { return refuse("The server’s key wasn’t accepted.".into()) };
                    match answer.trim() {
                        "yes" => break,
                        "no" => return refuse("The server’s key wasn’t accepted.".into()),
                        _ => self.front.say("Please type yes or no.\r\n"),
                    }
                }
            }
        }
        if let Some(file) = self.files.first()
            && let Err(error) = known::learn(&self.name, key, file)
        {
            self.front.say(&format!("The server’s key couldn’t be saved: {error}\r\n"));
        }
        Ok(true)
    }

    async fn auth_banner(&mut self, banner: &str, _: &mut client::Session) -> Result<(), Self::Error> {
        self.front.say(&banner.replace('\r', "").replace('\n', "\r\n"));
        Ok(())
    }
}

/// The server's keys of a kind that is already recorded are asked for first.
fn preferred(known: &[Algorithm]) -> Preferred {
    let mut preferred = Preferred::default();
    let mut keys = preferred.key.to_vec();
    let recorded = |key: &Algorithm| known.iter().any(|other| other == key || matches!((other, key), (Algorithm::Rsa { .. }, Algorithm::Rsa { .. })));
    keys.sort_by_key(|key| !recorded(key));
    preferred.key = keys.into();
    preferred
}

trait Stream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Stream for T {}

/// A connection that has logged in. It ends when this is dropped.
pub struct Client {
    handle: Handle<Handler>,
    /// The jump hosts carry the connection, so they live as long.
    _jumps: Vec<Handle<Handler>>,
    _proxy: Option<Child>,
    /// Where it logged in, which is where its streams are carried.
    pub(super) runtime: tokio::runtime::Handle,
}

impl Client {
    pub async fn session(&self) -> Result<Channel<Msg>, Error> {
        self.handle.channel_open_session().await.map_err(|error| Error(format!("The server refused: {error}")))
    }

    /// A stream to a port of the server, as `-W` and `-L` make one.
    pub async fn tcp(&self, host: &str, port: u16) -> Result<Channel<Msg>, russh::Error> {
        self.handle.channel_open_direct_tcpip(host, port.into(), "127.0.0.1", 0).await
    }

    /// A stream to a socket file on the server.
    pub async fn unix(&self, path: &str) -> Result<Channel<Msg>, russh::Error> {
        self.handle.channel_open_direct_streamlocal(path).await
    }

    pub fn closed(&self) -> bool {
        self.handle.is_closed()
    }
}

/// Runs a proxy command, whose input and output carry the connection.
fn proxy(command: &str, server: &Resolved, front: &Arc<dyn Front>) -> Result<(Child, Box<dyn Stream>), Error> {
    let command = command
        .replace("%%", "\0")
        .replace("%h", &server.host)
        .replace("%n", &server.alias)
        .replace("%p", &server.port.to_string())
        .replace("%r", &server.user)
        .replace('\0', "%");
    let shell = std::env::var_os("SHELL").filter(|shell| !shell.is_empty()).unwrap_or_else(|| if cfg!(target_os = "android") { "/system/bin/sh".into() } else { "/bin/sh".into() });
    let mut child = Command::new(shell)
        .arg("-c")
        .arg(format!("exec {command}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| Error(format!("The proxy command couldn’t be run: {error}")))?;
    let (Some(input), Some(output), Some(said)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
        return Err(Error("The proxy command couldn’t be run.".into()));
    };
    let front = front.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(said).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            front.say(&format!("{line}\r\n"));
        }
    });
    Ok((child, Box::new(tokio::io::join(output, input))))
}

/// Logs in to the target, through the jump hosts, nearest first.
pub async fn connect(jumps: &[Hop], target: &Hop, env: &Env, front: Arc<dyn Front>) -> Result<Client, Error> {
    let route = route(jumps, target, env)?;
    let mut through: Vec<Handle<Handler>> = Vec::new();
    let mut running = None;
    for server in &route {
        let unreachable = |why: String| Error(format!("{}: {why}", server.alias));
        let limit = server.options.connect_timeout.map_or(CONNECT, Duration::from_secs);
        let stream: Box<dyn Stream> = match (through.last(), &server.options.proxy) {
            (Some(previous), _) => {
                let channel = previous
                    .channel_open_direct_tcpip(&server.host, server.port.into(), "127.0.0.1", 0)
                    .await
                    .map_err(|error| unreachable(format!("the jump host couldn’t reach it: {error}")))?;
                Box::new(channel.into_stream())
            }
            (None, Some(Proxy::Command(command))) => {
                let (child, stream) = proxy(command, server, &front)?;
                running = Some(child);
                stream
            }
            (None, _) => {
                let connecting = tokio::net::TcpStream::connect((server.host.as_str(), server.port));
                let stream = tokio::time::timeout(limit, connecting)
                    .await
                    .map_err(|_| unreachable("the connection timed out.".into()))?
                    .map_err(|error| unreachable(error.to_string()))?;
                let _ = stream.set_nodelay(true);
                Box::new(stream)
            }
        };
        let name = server.known_name();
        let files = server.known_files(env);
        let mut config = client::Config::default();
        config.preferred = preferred(&known::kinds(&name, &files));
        config.keepalive_interval = server.options.alive_interval.or(env.alive_interval).filter(|seconds| *seconds > 0).map(Duration::from_secs);
        config.keepalive_max = server.options.alive_count.unwrap_or(3);
        let refused = Arc::new(Mutex::new(None));
        let strict = server.options.strict.unwrap_or(Strict::Ask);
        let handler = Handler { name, files, strict, front: front.clone(), refused: refused.clone() };
        let mut handle = client::connect_stream(Arc::new(config), stream, handler)
            .await
            .map_err(|error| Error(guard(&refused).take().unwrap_or_else(|| format!("{}: {error}", server.alias))))?;
        auth::log_in(&mut handle, server, env, &*front).await?;
        if let Some(index) = server.report {
            front.hop_connected(index);
        }
        through.push(handle);
    }
    let handle = through.pop().ok_or_else(|| Error("There is no server to connect to.".into()))?;
    Ok(Client { handle, _jumps: through, _proxy: running, runtime: tokio::runtime::Handle::current() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_destination_may_name_a_user_and_a_port() {
        assert_eq!(destination("web"), (None, "web", None));
        assert_eq!(destination("me@web:22"), (Some("me"), "web", Some(22)));
        assert_eq!(destination("ssh://me@[::1]:2200"), (Some("me"), "::1", Some(2200)));
        assert_eq!(destination("fe80::1"), (None, "fe80::1", None));
    }

    #[test]
    fn the_jump_hosts_of_the_config_come_first_unless_the_profile_has_its_own() {
        let folder = tempfile::tempdir().unwrap();
        let text = "Host web\n ProxyJump gate,mid\nHost mid\n HostName 10.0.0.2\nHost gate\n ProxyJump outer\n";
        std::fs::write(folder.path().join("config"), text).unwrap();
        let env = Env { folder: folder.path().into(), config: folder.path().join("config"), system_known_hosts: None, agent: None, alive_interval: None };
        let hop = |host: &str| Hop { host: host.into(), user: "me".into(), ..Hop::default() };
        let hosts = |jumps: &[Hop]| route(jumps, &hop("web"), &env).unwrap().into_iter().map(|server| server.host).collect::<Vec<_>>();
        assert_eq!(hosts(&[]), ["outer", "gate", "10.0.0.2", "web"]);
        assert_eq!(hosts(&[hop("other")]), ["other", "web"]);
    }
}
