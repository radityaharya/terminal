//! Reaching a server, through jump hosts and proxy commands.

use std::borrow::Cow;
use std::io::{self, IoSliceMut};
use std::net::SocketAddr;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use nix::sys::socket::{ControlMessageOwned, MsgFlags, recvmsg, setsockopt, sockopt};
use russh::keys::PublicKeyOrCertificate;
use russh::client::{self, ChannelOpenHandle, Handle, Msg};
use russh::keys::ssh_key::{Algorithm, EcdsaCurve, HashAlg, PublicKey};
use russh::{Channel, Preferred, cipher, kex, mac};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, BufReader};
use tokio::net::{TcpSocket, TcpStream, UnixStream};
use tokio::process::{Child, Command};

use super::config::{self, Asked, End, Family, Options, Proxy, Source, Strict, Tokens};
use super::forward::{self, Expected, Listening};
use super::x11::{self, Windows};
use super::{Env, Front, Hop, auth, known};
use crate::expand_home;
use crate::{guard, local_user};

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

    pub fn tokens(&self) -> Tokens<'_> {
        let jump = match &self.options.proxy {
            Some(Proxy::Jump(jump)) => jump,
            _ => "",
        };
        Tokens { host: &self.host, name: &self.alias, alias: self.options.host_key_alias.as_deref(), port: self.port, user: &self.user, jump }
    }

    pub fn agent(&self, env: &Env) -> Option<PathBuf> {
        self.socket(self.options.identity_agent.as_deref().unwrap_or("SSH_AUTH_SOCK"), env)
    }

    /// Where an agent listens: a path, or a variable that holds one.
    fn socket(&self, named: &str, env: &Env) -> Option<PathBuf> {
        match named {
            "none" => None,
            "SSH_AUTH_SOCK" | "$SSH_AUTH_SOCK" => env.agent.clone(),
            named => match named.strip_prefix('$').filter(|name| !name.starts_with('{')) {
                Some(name) => std::env::var_os(name).map(PathBuf::from),
                None => Some(self.tokens().path(named)),
            },
        }
    }

    /// The agent that the server may ask, if the config allows that.
    fn lent_agent(&self, env: &Env) -> Option<PathBuf> {
        match self.options.forward_agent.as_deref()? {
            "no" | "false" => None,
            "yes" | "true" => self.agent(env),
            named => self.socket(named, env),
        }
    }

    fn known_files(&self, env: &Env) -> Vec<PathBuf> {
        let own = match &self.options.user_known_hosts {
            Some(files) => files.iter().filter(|file| *file != "none").map(|file| self.tokens().path(file)).collect(),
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

fn sources(env: &Env) -> Vec<Source> {
    let own = Source { file: env.config.clone(), folder: env.folder.clone() };
    let system = env.system_config.as_ref().and_then(|file| Some(Source { file: file.clone(), folder: file.parent()?.into() }));
    [Some(own), system].into_iter().flatten().collect()
}

fn resolve(hop: &Hop, env: &Env, report: Option<usize>) -> Result<Resolved, Error> {
    let (user, alias, port) = destination(&hop.host);
    let asked = Asked { host: alias, user: Some(hop.user.as_str()).filter(|user| !user.is_empty()).or(user), port: hop.port.or(port) };
    let options = config::read(asked, &sources(env));
    let host = match &options.host_name {
        Some(name) => name.replace("%h", alias).replace("%%", "%"),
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
    /// As `known_hosts` has it, with the port if it isn't the usual one.
    name: String,
    /// The same without the port, which is what a certificate names.
    host: String,
    files: Vec<PathBuf>,
    revoked: Option<PathBuf>,
    hashed: bool,
    strict: Strict,
    front: Arc<dyn Front>,
    /// Why the server's key wasn't trusted.
    refused: Arc<Mutex<Option<String>>>,
    expected: Expected,
    agent: Option<PathBuf>,
    windows: Shown,
}

/// Set once the server was told how to show windows here.
type Shown = Arc<Mutex<Option<Arc<Windows>>>>;

impl Handler {
    /// Whether the key is the server's, or else why it isn't trusted.
    async fn trusts(&self, presented: &PublicKeyOrCertificate) -> Result<(), String> {
        let (key, certificate) = match presented {
            PublicKeyOrCertificate::PublicKey { key, .. } => (key.clone(), None),
            PublicKeyOrCertificate::Certificate(certificate) => (PublicKey::from(certificate.public_key().clone()), Some(certificate)),
        };
        if let Some(file) = &self.revoked {
            let signer = certificate.map(|certificate| PublicKey::from(certificate.signature_key().clone()));
            let keys: Vec<_> = std::iter::once(&key).chain(&signer).collect();
            if known::revoked(file, &keys)? {
                return Err(format!("The key of {} was revoked in {}.", self.name, file.display()));
            }
        }
        if let Some(certificate) = certificate
            && let Some(found) = known::vouched(certificate, &self.name, &self.host, &self.files)
        {
            return found.map_err(|why| format!("The certificate of {} can’t be trusted: {why}.", self.name));
        }
        let shown = key.fingerprint(Default::default());
        match known::check(&self.name, &key, &self.files) {
            known::Verdict::Known => return Ok(()),
            known::Verdict::Changed { file, line } => {
                return Err(format!(
                    "The key of {} has changed. It could be someone pretending to be the server. Its key is now {shown}. If you trust it, remove line {line} of {}.",
                    self.name,
                    file.display()
                ));
            }
            known::Verdict::Unknown => {}
        }
        match self.strict {
            Strict::Yes => return Err(format!("{} isn’t a known server, and your ssh config only allows known ones.", self.name)),
            Strict::AcceptNew => {}
            Strict::Ask => {
                let question = format!(
                    "{} isn’t a known server.\r\nIts {} key is {shown}.\r\nConnect and remember it (yes/no)? ",
                    self.name,
                    key.algorithm()
                );
                let not = || Err("The server’s key wasn’t accepted.".into());
                loop {
                    let Some(answer) = self.front.ask(&question, true).await else { return not() };
                    match answer.trim() {
                        "yes" => break,
                        "no" => return not(),
                        _ => self.front.say("Please type yes or no.\r\n"),
                    }
                }
            }
        }
        if let Some(file) = self.files.first()
            && let Err(error) = known::learn(&self.name, &key, file, self.hashed)
        {
            self.front.say(&format!("The server’s key couldn’t be saved: {error}\r\n"));
        }
        Ok(())
    }

    /// Lets in what was asked for, and nothing else.
    async fn lead(&self, listen: End, channel: Channel<Msg>, reply: ChannelOpenHandle) {
        if let Some(to) = forward::leads(&self.expected, &listen) {
            reply.accept().await;
            tokio::spawn(forward::inward(channel, to));
        }
    }
}

impl client::Handler for Handler {
    type Error = russh::Error;

    async fn check_server_key(&mut self, presented: &PublicKeyOrCertificate) -> Result<bool, Self::Error> {
        let trusted = self.trusts(presented).await;
        let trusts = trusted.is_ok();
        *guard(&self.refused) = trusted.err();
        Ok(trusts)
    }

    async fn server_channel_open_forwarded_tcpip(&mut self, channel: Channel<Msg>, host: &str, port: u32, _: &str, _: u32, reply: ChannelOpenHandle, _: &mut client::Session) -> Result<(), Self::Error> {
        if let Ok(port) = port.try_into() {
            self.lead(End::Port(Some(host.into()), port), channel, reply).await;
        }
        Ok(())
    }

    async fn server_channel_open_forwarded_streamlocal(&mut self, channel: Channel<Msg>, path: &str, reply: ChannelOpenHandle, _: &mut client::Session) -> Result<(), Self::Error> {
        self.lead(End::Socket(path.into()), channel, reply).await;
        Ok(())
    }

    async fn server_channel_open_agent_forward(&mut self, channel: Channel<Msg>, reply: ChannelOpenHandle, _: &mut client::Session) -> Result<(), Self::Error> {
        if let Some(agent) = self.agent.clone() {
            reply.accept().await;
            tokio::spawn(forward::to_agent(channel, agent));
        }
        Ok(())
    }

    async fn server_channel_open_x11(&mut self, channel: Channel<Msg>, _: &str, _: u32, reply: ChannelOpenHandle, _: &mut client::Session) -> Result<(), Self::Error> {
        let windows = guard(&self.windows).clone();
        if let Some(windows) = windows {
            reply.accept().await;
            tokio::spawn(async move { windows.carry(channel).await });
        }
        Ok(())
    }

    async fn auth_banner(&mut self, banner: &str, _: &mut client::Session) -> Result<(), Self::Error> {
        self.front.say(&banner.replace('\r', "").replace('\n', "\r\n"));
        Ok(())
    }
}

/// Changes a list as OpenSSH does: `+` adds to its end, `^` to its front, `-` takes away, and a
/// list without any of these stands in its place. What isn't known is passed over.
fn changed<T: Clone + AsRef<str>>(usual: Vec<T>, wish: Option<&str>, find: impl Fn(&str) -> Option<T>) -> Vec<T> {
    let Some(wish) = wish else { return usual };
    let (how, names) = match wish.chars().next() {
        Some(how @ ('+' | '^' | '-')) => (how, &wish[1..]),
        _ => ('=', wish),
    };
    if how == '-' {
        return usual.into_iter().filter(|name| !names.split(',').any(|pattern| config::wildcard(pattern, name.as_ref()))).collect();
    }
    let (wished, usual): (Vec<T>, Vec<T>) = (names.split(',').filter_map(|name| find(name.trim())).collect(), usual);
    let (front, back) = match how {
        '+' => (usual, wished),
        '^' => (wished, usual),
        _ => (wished, Vec::new()),
    };
    let mut all: Vec<T> = Vec::new();
    for name in front.into_iter().chain(back) {
        if !all.iter().any(|other| other.as_ref() == name.as_ref()) {
            all.push(name);
        }
    }
    all
}

/// What OpenSSH offers, as far as it is known here.
const EXCHANGES: [kex::Name; 11] = [
    kex::MLKEM768X25519_SHA256,
    kex::CURVE25519,
    kex::CURVE25519_PRE_RFC_8731,
    kex::ECDH_SHA2_NISTP256,
    kex::ECDH_SHA2_NISTP384,
    kex::ECDH_SHA2_NISTP521,
    kex::DH_GEX_SHA256,
    kex::DH_G16_SHA512,
    kex::DH_G18_SHA512,
    kex::DH_G14_SHA256,
    kex::DH_G17_SHA512,
];
const CIPHERS: [cipher::Name; 6] =
    [cipher::CHACHA20_POLY1305, cipher::AES_128_GCM, cipher::AES_256_GCM, cipher::AES_128_CTR, cipher::AES_192_CTR, cipher::AES_256_CTR];
const MACS: [mac::Name; 6] = [mac::HMAC_SHA256_ETM, mac::HMAC_SHA512_ETM, mac::HMAC_SHA1_ETM, mac::HMAC_SHA256, mac::HMAC_SHA512, mac::HMAC_SHA1];

#[derive(Clone)]
struct KeyKind(Algorithm, String);

impl AsRef<str> for KeyKind {
    fn as_ref(&self) -> &str {
        &self.1
    }
}

/// What is offered to a server. Its keys of a kind that is already recorded are asked for first,
/// and its certificate only where an authority is trusted for it.
fn preferred(options: &Options, recorded: &[Algorithm], certified: bool) -> Result<Preferred, String> {
    let mut preferred = Preferred::default();
    // These only say what is understood.
    let marks: Vec<_> = preferred.kex.iter().filter(|name| name.as_ref().contains("ext-info") || name.as_ref().contains("strict")).cloned().collect();
    let exchanges = changed(EXCHANGES.to_vec(), options.key_exchanges.as_deref(), |name| kex::Name::try_from(name).ok());
    let ciphers = changed(CIPHERS.to_vec(), options.ciphers.as_deref(), |name| cipher::Name::try_from(name).ok().filter(|name| !matches!(name.as_ref(), "none" | "clear")));
    let macs = changed(MACS.to_vec(), options.macs.as_deref(), |name| mac::Name::try_from(name).ok().filter(|name| name.as_ref() != "none"));
    let usual = [
        Algorithm::Ed25519,
        Algorithm::Ecdsa { curve: EcdsaCurve::NistP256 },
        Algorithm::Ecdsa { curve: EcdsaCurve::NistP384 },
        Algorithm::Ecdsa { curve: EcdsaCurve::NistP521 },
        Algorithm::Rsa { hash: Some(HashAlg::Sha512) },
        Algorithm::Rsa { hash: Some(HashAlg::Sha256) },
    ];
    let kinds = usual.iter().map(|kind| KeyKind(kind.clone(), kind.to_certificate_type())).chain(usual.iter().map(|kind| KeyKind(kind.clone(), kind.to_string()))).collect();
    let find = |name: &str| {
        let kind = Algorithm::new(name).ok().filter(|kind| !matches!(kind, Algorithm::Other(_))).or_else(|| Algorithm::new_certificate(name).ok())?;
        Some(KeyKind(kind, name.into()))
    };
    let kinds = changed(kinds, options.host_key_algorithms.as_deref(), find);
    for (none, what) in [(exchanges.is_empty(), "KexAlgorithms"), (ciphers.is_empty(), "Ciphers"), (macs.is_empty(), "MACs"), (kinds.is_empty(), "HostKeyAlgorithms")] {
        if none {
            return Err(format!("nothing that {what} names in your ssh config is supported."));
        }
    }
    let (certificates, mut keys): (Vec<_>, Vec<_>) = kinds.into_iter().partition(|kind| kind.1.contains("-cert-v01@"));
    let known = |key: &KeyKind| recorded.iter().any(|other| *other == key.0 || matches!((other, &key.0), (Algorithm::Rsa { .. }, Algorithm::Rsa { .. })));
    keys.sort_by_key(|key| !known(key));
    let plain = |kinds: Vec<KeyKind>| Cow::Owned(kinds.into_iter().map(|kind| kind.0).collect());
    preferred.kex = exchanges.into_iter().chain(marks).collect();
    preferred.cipher = ciphers.into();
    preferred.mac = macs.into();
    preferred.key = plain(keys);
    if certified {
        preferred.host_key_certificates = plain(certificates);
    }
    Ok(preferred)
}

pub(super) trait Stream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Stream for T {}

/// A connection that has logged in. It ends when this is dropped.
pub struct Client {
    handle: Arc<Handle<Handler>>,
    _listening: Listening,
    /// What every session on the server is told.
    variables: Vec<(String, String)>,
    lends_agent: bool,
    windows: Option<Arc<Windows>>,
    /// What the config runs in place of the login shell.
    pub remote_command: Option<String>,
    /// The jump hosts carry the connection, so they live as long.
    _jumps: Vec<Handle<Handler>>,
    _proxy: Option<Child>,
    /// Where it logged in, which is where its streams are carried.
    pub(super) runtime: tokio::runtime::Handle,
}

impl Client {
    pub async fn session(&self) -> Result<Channel<Msg>, Error> {
        let refused = |error| Error(format!("The server refused: {error}"));
        let channel = self.handle.channel_open_session().await.map_err(refused)?;
        for (name, value) in &self.variables {
            channel.set_env(false, name, value).await.map_err(refused)?;
        }
        if self.lends_agent {
            channel.agent_forward(false).await.map_err(refused)?;
        }
        Ok(channel)
    }

    /// Lets programs of a session show their windows here, where the config asks for that.
    pub async fn show_windows(&self, channel: &Channel<Msg>) {
        if let Some(windows) = &self.windows {
            let _ = channel.request_x11(false, false, x11::PROTOCOL, windows.cookie(), windows.screen).await;
        }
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
async fn proxy(command: &str, server: &Resolved, front: &Arc<dyn Front>) -> Result<(Child, Box<dyn Stream>), Error> {
    let command = server.tokens().expand(command);
    let hands_over = server.options.proxy_hands_over == Some(true);
    let (ours, theirs) = if hands_over {
        let (ours, theirs) = std::os::unix::net::UnixStream::pair().map_err(|error| Error(error.to_string()))?;
        (Some(ours), Stdio::from(OwnedFd::from(theirs)))
    } else {
        (None, Stdio::piped())
    };
    let mut child = Command::new(crate::shell())
        .arg("-c")
        .arg(format!("exec {command}"))
        .stdin(Stdio::piped())
        .stdout(theirs)
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| Error(format!("The proxy command couldn’t be run: {error}")))?;
    let not = || Error("The proxy command couldn’t be run.".into());
    let (input, output) = (child.stdin.take(), child.stdout.take());
    let said = child.stderr.take().ok_or_else(not)?;
    let front = front.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(said).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            front.say(&format!("{line}\r\n"));
        }
    });
    if let Some(ours) = ours {
        let taken = tokio::task::spawn_blocking(move || taken(&ours)).await.ok().flatten();
        let stream = taken.and_then(|stream| UnixStream::from_std(stream).ok());
        return Ok((child, Box::new(stream.ok_or_else(|| Error("The proxy command gave no connection.".into()))?)));
    }
    let (Some(input), Some(output)) = (input, output) else { return Err(not()) };
    Ok((child, Box::new(tokio::io::join(output, input))))
}

/// The connection that a proxy command hands over. It may be of any kind of socket, and all of them
/// are read and written alike.
fn taken(from: &std::os::unix::net::UnixStream) -> Option<std::os::unix::net::UnixStream> {
    from.set_read_timeout(Some(CONNECT)).ok()?;
    let mut byte = [0];
    let mut data = [IoSliceMut::new(&mut byte)];
    let mut space = nix::cmsg_space!([i32; 1]);
    let message = recvmsg::<()>(from.as_raw_fd(), &mut data, Some(&mut space), MsgFlags::MSG_CMSG_CLOEXEC).ok()?;
    let handed = message.cmsgs().ok()?.find_map(|message| match message {
        ControlMessageOwned::ScmRights(handed) => handed.first().copied(),
        _ => None,
    })?;
    // SAFETY: the descriptor was made for this process by the call above, and nothing else has it.
    let stream = std::os::unix::net::UnixStream::from(unsafe { OwnedFd::from_raw_fd(handed) });
    stream.set_nonblocking(true).ok()?;
    Some(stream)
}

/// Connects to the first address of the server that answers.
async fn dial(server: &Resolved) -> io::Result<TcpStream> {
    let options = &server.options;
    let wanted = |address: &SocketAddr| match options.address_family {
        Some(Family::V4) => address.is_ipv4(),
        Some(Family::V6) => address.is_ipv6(),
        _ => true,
    };
    let from: Vec<SocketAddr> = match &options.bind_address {
        Some(address) => tokio::net::lookup_host((address.as_str(), 0)).await?.collect(),
        None => Vec::new(),
    };
    let mut failed = io::Error::new(io::ErrorKind::AddrNotAvailable, "it has no address of the wanted kind");
    for address in tokio::net::lookup_host((server.host.as_str(), server.port)).await?.filter(wanted) {
        let connecting = async {
            let socket = if address.is_ipv4() { TcpSocket::new_v4()? } else { TcpSocket::new_v6()? };
            if options.bind_address.is_some() {
                let own = from.iter().find(|own| own.is_ipv4() == address.is_ipv4());
                socket.bind(*own.ok_or(io::ErrorKind::AddrNotAvailable)?)?;
            }
            socket.connect(address).await
        };
        match connecting.await {
            Ok(stream) => {
                let _ = stream.set_nodelay(true);
                let _ = setsockopt(&stream, sockopt::KeepAlive, &true);
                return Ok(stream);
            }
            Err(error) => failed = error,
        }
    }
    Err(failed)
}

/// The variables of this process that the config sends along, and those that it sets.
fn told(options: &Options) -> Vec<(String, String)> {
    let set = options.set_env.clone().unwrap_or_default();
    let own = std::env::vars_os().filter_map(|(name, value)| Some((name.into_string().ok()?, value.into_string().ok()?)));
    let sent = own.filter(|(name, _)| options.send_env.iter().any(|pattern| config::wildcard(pattern, name)) && !set.iter().any(|(other, _)| other == name));
    sent.chain(set.iter().cloned()).collect()
}

/// Debian and what comes from it trust programs on servers with the screen unless told otherwise.
fn trusts_windows(options: &Options) -> bool {
    options.trust_windows.unwrap_or_else(|| Path::new("/etc/debian_version").exists())
}

/// Logs in to the target, through the jump hosts, nearest first.
pub async fn connect(jumps: &[Hop], target: &Hop, env: &Env, front: Arc<dyn Front>) -> Result<Client, Error> {
    let route = route(jumps, target, env)?;
    let mut through: Vec<Handle<Handler>> = Vec::new();
    let mut running = None;
    for (index, server) in route.iter().enumerate() {
        let last = index + 1 == route.len();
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
                let (child, stream) = proxy(command, server, &front).await?;
                running = Some(child);
                stream
            }
            (None, _) => {
                let stream = tokio::time::timeout(limit, dial(server))
                    .await
                    .map_err(|_| unreachable("the connection timed out.".into()))?
                    .map_err(|error| unreachable(error.to_string()))?;
                Box::new(stream)
            }
        };
        let name = server.known_name();
        let host = server.options.host_key_alias.clone().unwrap_or_else(|| server.host.clone());
        let files = server.known_files(env);
        let certified = !known::authorities(&name, &host, &files).is_empty();
        let mut config = client::Config::default();
        config.preferred = preferred(&server.options, &known::kinds(&name, &files), certified).map_err(unreachable)?;
        config.keepalive_interval = server.options.alive_interval.or(env.alive_interval).filter(|seconds| *seconds > 0).map(Duration::from_secs);
        config.keepalive_max = server.options.alive_count.unwrap_or(3);
        let refused = Arc::new(Mutex::new(None));
        let strict = server.options.strict.unwrap_or(Strict::Ask);
        // The jump hosts only pass the connection on.
        let agent = if last { server.lent_agent(env) } else { None };
        let revoked = server.options.revoked_host_keys.as_deref().filter(|file| *file != "none").map(|file| server.tokens().path(file));
        let hashed = server.options.hash_known_hosts == Some(true);
        let (expected, windows) = (Expected::default(), Shown::default());
        let handler = Handler { name, host, files, revoked, hashed, strict, front: front.clone(), refused: refused.clone(), expected: expected.clone(), agent: agent.clone(), windows: windows.clone() };
        let mut handle = client::connect_stream(Arc::new(config), stream, handler)
            .await
            .map_err(|error| Error(guard(&refused).take().unwrap_or_else(|| format!("{}: {error}", server.alias))))?;
        auth::log_in(&mut handle, server, env, &*front).await?;
        if let Some(index) = server.report {
            front.hop_connected(index);
        }
        if last {
            let options = &server.options;
            let handle = Arc::new(handle);
            let listening = forward::open(&handle, server, &expected, |why| front.say(&format!("{why}\r\n"))).await?;
            if options.forward_windows == Some(true)
                && let Some(display) = env.display.clone()
            {
                let trusted = trusts_windows(options);
                *guard(&windows) = tokio::task::spawn_blocking(move || Windows::on(&display, trusted)).await.ok().flatten().map(Arc::new);
                if guard(&windows).is_none() {
                    front.say("Your ssh config forwards windows, which couldn’t be set up with xauth on this computer.\r\n");
                }
            }
            let windows = guard(&windows).clone();
            let remote_command = options.remote_command.as_deref().filter(|command| *command != "none").map(|command| server.tokens().expand(command));
            return Ok(Client {
                handle,
                _listening: listening,
                variables: told(options),
                lends_agent: agent.is_some(),
                windows,
                remote_command,
                _jumps: through,
                _proxy: running,
                runtime: tokio::runtime::Handle::current(),
            });
        }
        through.push(handle);
    }
    Err(Error("There is no server to connect to.".into()))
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
        let env = Env { folder: folder.path().into(), config: folder.path().join("config"), system_config: None, system_known_hosts: None, agent: None, display: None, alive_interval: None };
        let hop = |host: &str| Hop { host: host.into(), user: "me".into(), ..Hop::default() };
        let hosts = |jumps: &[Hop]| route(jumps, &hop("web"), &env).unwrap().into_iter().map(|server| server.host).collect::<Vec<_>>();
        assert_eq!(hosts(&[]), ["outer", "gate", "10.0.0.2", "web"]);
        assert_eq!(hosts(&[hop("other")]), ["other", "web"]);
    }

    #[test]
    fn lists_of_algorithms_are_changed_as_openssh_does() {
        let offered = |text: &str| {
            let options = Options { ciphers: Some(text.into()), ..Options::default() };
            preferred(&options, &[], false).map(|preferred| preferred.cipher.iter().map(|name| name.as_ref().to_owned()).collect::<Vec<_>>())
        };
        let usual = preferred(&Options::default(), &[], false).unwrap().cipher.len();
        assert_eq!(offered("aes256-ctr,unheard-of").unwrap(), ["aes256-ctr"]);
        assert_eq!(offered("+aes256-cbc").unwrap().len(), usual + 1);
        assert_eq!(offered("^aes256-ctr").unwrap()[0], "aes256-ctr");
        assert_eq!(offered("-aes*").unwrap(), ["chacha20-poly1305@openssh.com"]);
        assert!(offered("none").is_err());
    }
}
