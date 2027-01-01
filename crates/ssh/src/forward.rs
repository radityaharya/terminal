//! Ports and sockets that the ssh config leads from one computer to the other, and the agent that
//! a server may ask.

use std::future::Future;
use std::io::{self, ErrorKind};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, Weak};

use russh::client::{Handle, Msg};
use russh::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional};
use tokio::net::{TcpListener, TcpStream, UnixListener, UnixStream};
use tokio::task::AbortHandle;

use super::client::{Handler, Resolved, Stream};
use super::config::{End, Forward};
use crate::guard;

/// What a server was asked to lead here. Only these are let in.
pub(super) type Expected = Arc<Mutex<Vec<Forward>>>;

/// What listens here for a connection. It ends with this.
#[derive(Default)]
pub(super) struct Listening {
    tasks: Vec<AbortHandle>,
    sockets: Vec<PathBuf>,
}

impl Drop for Listening {
    fn drop(&mut self) {
        for task in &self.tasks {
            task.abort();
        }
        for socket in &self.sockets {
            let _ = std::fs::remove_file(socket);
        }
    }
}

fn shown(end: &End) -> String {
    match end {
        End::Port(_, port) => format!("port {port}"),
        End::Socket(path) => path.clone(),
    }
}

/// Opens all that the config asks for. What fails is said, and is an error only if the config wants that.
pub(super) async fn open(handle: &Arc<Handle<Handler>>, server: &Resolved, expected: &Expected, say: impl Fn(String)) -> Result<Listening, String> {
    let mut listening = Listening::default();
    let options = &server.options;
    if options.clear_forwards == Some(true) {
        return Ok(listening);
    }
    let strict = options.exit_on_forward_failure == Some(true);
    let expand = |end: &End| match end {
        End::Socket(path) => End::Socket(server.tokens().path(path).display().to_string()),
        port => port.clone(),
    };
    let expand = |forward: &Forward| Forward { listen: expand(&forward.listen), to: forward.to.as_ref().map(expand) };
    for forward in options.local_forwards.iter().map(expand) {
        if let Err(error) = listen(handle, &forward, options.gateway_ports == Some(true), options.unlink_sockets == Some(true), &mut listening).await {
            let why = format!("Your ssh config forwards {}, which couldn’t be opened here: {error}", shown(&forward.listen));
            if strict {
                return Err(why);
            }
            say(why);
        }
    }
    for forward in options.remote_forwards.iter().map(expand) {
        if let Err(error) = ask(handle, forward.clone(), expected).await {
            let why = format!("Your ssh config forwards {} of the server, which it refused: {error}", shown(&forward.listen));
            if strict {
                return Err(why);
            }
            say(why);
        }
    }
    Ok(listening)
}

async fn listen(handle: &Arc<Handle<Handler>>, forward: &Forward, all: bool, unlink: bool, listening: &mut Listening) -> io::Result<()> {
    let (handle, to) = (Arc::downgrade(handle), forward.to.clone());
    match &forward.listen {
        End::Port(host, port) => {
            let hosts = match host.as_deref() {
                None if all => vec!["0.0.0.0", "::"],
                None | Some("localhost") => vec!["127.0.0.1", "::1"],
                Some("") => vec!["0.0.0.0", "::"],
                Some(host) => vec![host],
            };
            let mut failed = None;
            let mut opened = false;
            for host in hosts {
                match TcpListener::bind((host, *port)).await {
                    Ok(listener) => {
                        opened = true;
                        let (handle, to) = (handle.clone(), to.clone());
                        let task = tokio::spawn(async move {
                            while let Ok((stream, _)) = listener.accept().await {
                                let _ = stream.set_nodelay(true);
                                tokio::spawn(outward(stream, handle.clone(), to.clone()));
                            }
                        });
                        listening.tasks.push(task.abort_handle());
                    }
                    Err(error) => {
                        failed.get_or_insert(error);
                    }
                }
            }
            match failed {
                Some(error) if !opened => Err(error),
                _ => Ok(()),
            }
        }
        End::Socket(path) => {
            if unlink {
                let _ = std::fs::remove_file(path);
            }
            let listener = UnixListener::bind(path)?;
            listening.sockets.push(path.into());
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600))?;
            let task = tokio::spawn(async move {
                while let Ok((stream, _)) = listener.accept().await {
                    tokio::spawn(outward(stream, handle.clone(), to.clone()));
                }
            });
            listening.tasks.push(task.abort_handle());
            Ok(())
        }
    }
}

/// From here to where the server can reach.
async fn outward(here: impl Stream, handle: Weak<Handle<Handler>>, to: Option<End>) {
    let reach = async |end: End| -> io::Result<Box<dyn Stream>> {
        let handle = handle.upgrade().ok_or(ErrorKind::NotConnected)?;
        let channel = match end {
            End::Port(host, port) => handle.channel_open_direct_tcpip(host.unwrap_or_else(|| "localhost".into()), port.into(), "127.0.0.1", 0).await,
            End::Socket(path) => handle.channel_open_direct_streamlocal(path).await,
        };
        let stream: Box<dyn Stream> = Box::new(channel.map_err(io::Error::other)?.into_stream());
        Ok(stream)
    };
    let _ = carry(here, to, reach).await;
}

async fn ask(handle: &Handle<Handler>, mut forward: Forward, expected: &Expected) -> Result<(), russh::Error> {
    let said = match &mut forward.listen {
        End::Port(host, port) => {
            let name = host.get_or_insert_with(|| "localhost".into()).clone();
            let wanted = *port;
            // It is let in before it is asked for, as the first connection may come right away.
            if wanted != 0 {
                guard(expected).push(forward.clone());
            }
            match handle.tcpip_forward(name.clone(), wanted.into()).await {
                Ok(given) if wanted == 0 => {
                    let given = u16::try_from(given).map_err(|_| russh::Error::RequestDenied)?;
                    guard(expected).push(Forward { listen: End::Port(Some(name), given), to: forward.to.clone() });
                    return Ok(());
                }
                said => said.map(|_| ()),
            }
        }
        End::Socket(path) => {
            let path = path.clone();
            guard(expected).push(forward.clone());
            handle.streamlocal_forward(path).await
        }
    };
    if said.is_err() {
        guard(expected).retain(|other| *other != forward);
    }
    said
}

/// Where a connection to this place of the server was asked to lead, if it was.
pub(super) fn leads(expected: &Expected, listen: &End) -> Option<Option<End>> {
    guard(expected).iter().find(|forward| forward.listen == *listen).map(|forward| forward.to.clone())
}

/// From the server to where this computer can reach.
pub(super) async fn inward(channel: Channel<Msg>, to: Option<End>) {
    let reach = async |end: End| -> io::Result<Box<dyn Stream>> {
        let stream: Box<dyn Stream> = match end {
            End::Port(host, port) => Box::new(TcpStream::connect((host.as_deref().unwrap_or("localhost"), port)).await?),
            End::Socket(path) => Box::new(UnixStream::connect(path).await?),
        };
        Ok(stream)
    };
    let _ = carry(channel.into_stream(), to, reach).await;
}

pub(super) async fn to_agent(channel: Channel<Msg>, agent: impl AsRef<Path>) {
    if let Ok(mut agent) = UnixStream::connect(agent).await {
        let _ = copy_bidirectional(&mut channel.into_stream(), &mut agent).await;
    }
}

async fn carry<F: Future<Output = io::Result<Box<dyn Stream>>>>(mut from: impl Stream, to: Option<End>, reach: impl FnOnce(End) -> F) -> io::Result<()> {
    let mut to = match to {
        Some(to) => reach(to).await?,
        None => {
            let (version, to) = wish(&mut from).await?;
            let found = reach(to).await;
            from.write_all(&answer(version, found.is_ok())).await?;
            found?
        }
    };
    copy_bidirectional(&mut from, &mut to).await.map(|_| ())
}

/// Where a program that speaks SOCKS wants to go, and the version that it speaks.
async fn wish(from: &mut (impl Stream + ?Sized)) -> io::Result<(u8, End)> {
    let wrong = || io::Error::from(ErrorKind::InvalidData);
    let version = from.read_u8().await?;
    match version {
        4 => {
            let command = from.read_u8().await?;
            let port = from.read_u16().await?;
            let mut address = [0; 4];
            from.read_exact(&mut address).await?;
            until_zero(from).await?;
            // An address that can't be stands for a name that follows.
            let host = if address[..3] == [0; 3] && address[3] != 0 { until_zero(from).await? } else { std::net::Ipv4Addr::from(address).to_string() };
            if command != 1 {
                from.write_all(&answer(4, false)).await?;
                return Err(wrong());
            }
            Ok((4, End::Port(Some(host), port)))
        }
        5 => {
            let count = from.read_u8().await?;
            let mut ways = vec![0; count.into()];
            from.read_exact(&mut ways).await?;
            if !ways.contains(&0) {
                from.write_all(&[5, 0xff]).await?;
                return Err(wrong());
            }
            from.write_all(&[5, 0]).await?;
            let mut head = [0; 4];
            from.read_exact(&mut head).await?;
            if head[..2] != [5, 1] {
                from.write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
                return Err(wrong());
            }
            let host = match head[3] {
                1 => std::net::Ipv4Addr::from(from.read_u32().await?).to_string(),
                3 => {
                    let length = from.read_u8().await?;
                    let mut name = vec![0; length.into()];
                    from.read_exact(&mut name).await?;
                    String::from_utf8(name).map_err(|_| wrong())?
                }
                4 => std::net::Ipv6Addr::from(from.read_u128().await?).to_string(),
                _ => return Err(wrong()),
            };
            Ok((5, End::Port(Some(host), from.read_u16().await?)))
        }
        _ => Err(wrong()),
    }
}

fn answer(version: u8, reached: bool) -> Vec<u8> {
    match version {
        4 => vec![0, if reached { 90 } else { 91 }, 0, 0, 0, 0, 0, 0],
        _ => vec![5, if reached { 0 } else { 5 }, 0, 1, 0, 0, 0, 0, 0, 0],
    }
}

async fn until_zero(from: &mut (impl Stream + ?Sized)) -> io::Result<String> {
    let mut text = Vec::new();
    loop {
        match from.read_u8().await? {
            0 => return String::from_utf8(text).map_err(|_| ErrorKind::InvalidData.into()),
            byte if text.len() < 255 => text.push(byte),
            _ => return Err(ErrorKind::InvalidData.into()),
        }
    }
}
