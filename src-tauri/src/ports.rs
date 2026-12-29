//! Opens a port of a server on this computer, for a link someone clicked. The interface only asks for
//! a port and gets the one that leads to it here.
//!
//! The app listens itself, so its ports close with it, however it ends. Each connection goes on to a
//! channel of the server's SSH connection.

use std::collections::HashMap;
use std::io::{self, ErrorKind};
use std::net::{Ipv4Addr, Ipv6Addr, TcpListener};
use std::sync::Arc;
use std::time::Duration;

use russh::ChannelOpenFailure;
use tauri::State;
use tauri::async_runtime::{JoinHandle, spawn};
use tokio::io::copy_bidirectional;
use tokio::task::JoinSet;
use tokio::time::{sleep, timeout};

use crate::share::{ANSWER, CLOSED, Connection, SMALL, Shares, TOO_LONG, blocking};
use crate::ssh::Client;

const REFUSED: &str = "This server doesn’t let its ports be opened over ssh. Whoever runs it can allow that.";
/// Every socket on the server that waits for connections. Read by its login shell, whichever that is.
const LISTENING: &str = "grep -h ' 0A ' /proc/net/tcp /proc/net/tcp6";

/// Fails with the reason when nothing on the server can be reached at this port.
async fn check(connection: &Arc<Connection>, client: &Client, port: u16) -> Result<(), String> {
    let refused = match timeout(ANSWER, client.tcp("localhost", port)).await {
        Err(_) => return Err(TOO_LONG.into()),
        Ok(Ok(channel)) => {
            let _ = channel.close().await;
            return Ok(());
        }
        Ok(Err(russh::Error::ChannelOpenFailure(ChannelOpenFailure::AdministrativelyProhibited))) => true,
        Ok(Err(russh::Error::ChannelOpenFailure(_))) => false,
        Ok(Err(_)) => return Err(CLOSED.into()),
    };
    let connection = connection.clone();
    let found = blocking(move || connection.run(LISTENING, SMALL, ANSWER)).await?;
    Err(match listens(&String::from_utf8_lossy(&found.out), port) {
        listening if refused || listening == Some(true) => REFUSED.into(),
        Some(_) => format!("Nothing answers on port {port} of this server. Start your program there, then click again."),
        None => format!("Port {port} of this server can’t be reached. Check that your program runs there, and that the server lets its ports be opened over ssh."),
    })
}

/// Whether Linux's list of sockets has one that `localhost` leads to at this port. None without a
/// list, as on other systems: on Linux at least ssh's own server is in it.
fn listens(sockets: &str, port: u16) -> Option<bool> {
    // Any address, 127.0.0.1 and ::1, in the byte order of either kind of processor.
    const V4: [&str; 3] = ["00000000", "0100007F", "7F000001"];
    const V6: [&str; 3] = ["00000000000000000000000000000000", "00000000000000000000000001000000", "00000000000000000000000000000001"];
    let port = format!("{port:04X}");
    let listening = sockets.lines().filter_map(|line| {
        let mut words = line.split_whitespace();
        let own = words.nth(1)?.split_once(':')?;
        (words.nth(1)? == "0A").then_some(own)
    });
    let mut listening = listening.peekable();
    listening.peek()?;
    Some(listening.any(|(address, at)| at == port && (V4.contains(&address) || V6.contains(&address))))
}

/// Listens at this port of this computer, or at a free one when it can't be had. Nobody else can reach it.
fn listen(port: u16) -> io::Result<(u16, Vec<TcpListener>)> {
    both(port).or_else(|_| both(0))
}

/// A browser may take either address for `localhost`, so both have to be ours.
fn both(port: u16) -> io::Result<(u16, Vec<TcpListener>)> {
    loop {
        let four = TcpListener::bind((Ipv4Addr::LOCALHOST, port))?;
        let found = four.local_addr()?.port();
        match TcpListener::bind((Ipv6Addr::LOCALHOST, found)) {
            Ok(six) => return Ok((found, vec![four, six])),
            Err(error) if error.kind() == ErrorKind::AddrInUse => {
                if port != 0 {
                    return Err(error);
                }
            }
            // This computer has no IPv6.
            Err(_) => return Ok((found, vec![four])),
        }
    }
}

/// Takes connections to the port here. They end with this.
async fn carry(listener: tokio::net::TcpListener, client: Arc<Client>, port: u16) {
    let mut streams = JoinSet::new();
    loop {
        let Ok((mut here, _)) = listener.accept().await else {
            // Such as too many open files, which passes.
            sleep(Duration::from_millis(100)).await;
            continue;
        };
        while streams.try_join_next().is_some() {}
        let client = client.clone();
        streams.spawn(async move {
            let _ = here.set_nodelay(true);
            if let Ok(there) = client.tcp("localhost", port).await {
                let _ = copy_bidirectional(&mut here, &mut there.into_stream()).await;
            }
        });
    }
}

/// A port of the server that is open here.
struct Open {
    local: u16,
    carriers: Vec<JoinHandle<()>>,
}

impl Open {
    fn new(local: u16, listeners: Vec<TcpListener>, client: &Arc<Client>, port: u16) -> io::Result<Self> {
        let mut open = Self { local, carriers: Vec::new() };
        for listener in listeners {
            listener.set_nonblocking(true)?;
            let listener = tokio::net::TcpListener::from_std(listener)?;
            open.carriers.push(spawn(carry(listener, client.clone(), port)));
        }
        Ok(open)
    }
}

impl Drop for Open {
    fn drop(&mut self) {
        for carrier in &self.carriers {
            carrier.abort();
        }
    }
}

/// The ports of one connection that are open here. They close with the last pane that uses it.
#[derive(Default)]
pub struct Ports {
    open: tokio::sync::Mutex<HashMap<u16, Open>>,
}

async fn open(connection: &Arc<Connection>, port: u16) -> Result<u16, String> {
    let client = connection.client().ok_or(CLOSED)?;
    let mut open = connection.ports.open.lock().await;
    check(connection, &client, port).await?;
    if let Some(found) = open.get(&port) {
        return Ok(found.local);
    }
    let failed = |error: io::Error| format!("Couldn’t open a port on this computer: {error}");
    let (local, listeners) = listen(port).map_err(failed)?;
    open.insert(port, Open::new(local, listeners, &client, port).map_err(failed)?);
    Ok(local)
}

/// Makes a port of this server reachable on this computer, and says at which port.
#[tauri::command]
pub async fn open_port(shares: State<'_, Shares>, machine: String, port: u16) -> Result<u16, String> {
    let connection = shares.find(&machine)?;
    open(&connection, port).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::thread;

    use tauri::async_runtime::block_on;

    use crate::share::Shares;
    use crate::ssh::tests::Server;

    fn free() -> u16 {
        both(0).unwrap().0
    }

    #[test]
    fn takes_another_port_when_either_address_is_in_use() {
        // Another program may take the port just after it was found free.
        let (port, held) = (0..20)
            .find_map(|_| {
                let port = free();
                listen(port).ok().filter(|(same, _)| *same == port)
            })
            .expect("the port that was asked for");
        assert!(held.iter().all(|listener| listener.local_addr().unwrap().ip().is_loopback()));
        assert_ne!(listen(port).unwrap().0, port);
        for listener in held {
            // Only one of the two stays in use.
            let address = listener.local_addr().unwrap();
            assert_ne!(listen(port).unwrap().0, port, "{address}");
        }
    }

    #[test]
    fn a_port_opens_once_and_carries_both_ways() {
        let Some(server) = Server::start() else { return };
        let shares = Shares::new();
        let connection = shares.open();
        assert_eq!(block_on(open(&connection, 80)), Err(CLOSED.into()));
        connection.logged_in(block_on(server.log_in()));
        let program = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = program.local_addr().unwrap().port();
        thread::spawn(move || {
            for mut client in program.incoming().flatten() {
                let mut read = [0; 4];
                if client.read_exact(&mut read).is_ok() {
                    client.write_all(&read).unwrap();
                }
            }
        });
        let local = block_on(open(&connection, port)).unwrap();
        // Both are on this computer, so the port itself is taken already.
        assert_ne!(local, port);
        assert_eq!(block_on(open(&connection, port)), Ok(local));
        let mut browser = std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, local)).unwrap();
        browser.write_all(b"ping").unwrap();
        let mut read = Vec::new();
        browser.read_to_end(&mut read).unwrap();
        assert_eq!(read, b"ping");
        let nothing = block_on(open(&connection, free())).unwrap_err();
        assert!(nothing.starts_with("Nothing answers"), "{nothing}");
        drop(connection);
        // The listener goes as soon as its task has ended.
        let closed = (0..500).any(|_| {
            thread::sleep(Duration::from_millis(10));
            std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, local)).is_err()
        });
        assert!(closed);
    }

    #[test]
    fn only_sockets_localhost_leads_to_count_as_listening() {
        let list = |address: &str, state: &str| format!("   0: {address}:1435 00000000:0000 {state} 00000000:00000000 00:00000000 00000000  1000 0 1 1\n");
        for address in ["00000000", "0100007F", "00000000000000000000000001000000"] {
            assert_eq!(listens(&list(address, "0A"), 5173), Some(true), "{address}");
        }
        assert_eq!(listens(&list("0100007F", "0A"), 5174), Some(false));
        assert_eq!(listens(&list("0201A8C0", "0A"), 5173), Some(false));
        assert_eq!(listens(&list("0100007F", "01"), 5173), None);
        assert_eq!(listens("grep: /proc/net/tcp: No such file or directory", 5173), None);
    }
}
