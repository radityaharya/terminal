//! Opens a port of a server on this computer, for a link someone clicked. The interface only asks for
//! a port and gets the one that leads to it here.
//!
//! The app listens itself, so its ports close with it, however it ends. Each connection goes on to a
//! socket that ssh leads to the server. All that is particular to ssh is in `Way`.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, ErrorKind};
use std::net::{Ipv4Addr, Ipv6Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, mpsc};
use std::thread;
use std::time::Duration;

use tauri::State;
use tauri::async_runtime::{JoinHandle, spawn};
use tokio::io::copy_bidirectional;
use tokio::net::UnixStream;
use tokio::task::JoinSet;
use tokio::time::sleep;

use crate::share::{ANSWER, CLOSED, SMALL, Shares, add_forward, blocking, finish, take_back, through};

const REFUSED: &str = "This server doesn’t let its ports be opened over ssh. Whoever runs it can allow that.";
const FAILED: &str = "The port couldn’t be opened over this connection. Reconnect its tab, then try again.";
/// Every socket on the server that waits for connections. Read by its login shell, whichever that is.
const LISTENING: &str = "grep -h ' 0A ' /proc/net/tcp /proc/net/tcp6";

/// The way to a server's ports through its shared connection.
struct Way {
    folder: PathBuf,
    id: String,
    control: PathBuf,
}

impl Way {
    fn name(&self, port: u16) -> String {
        format!("{}-{port}", self.id)
    }

    /// Fails with the reason when nothing on the server can be reached at this port.
    fn check(&self, port: u16) -> Result<(), String> {
        if self.answers(port)? {
            return Ok(());
        }
        // ssh doesn't tell a server that refuses from a port without a program.
        let mut command = through(&self.control);
        command.args(["-T", "--", "server", LISTENING]);
        let found = finish(command, SMALL, ANSWER)?;
        Err(match listens(&String::from_utf8_lossy(&found.out), port) {
            Some(true) => REFUSED.into(),
            Some(false) => format!("Nothing answers on port {port} of this server. Start your program there, then click again."),
            None => format!("Port {port} of this server can’t be reached. Check that your program runs there, and that the server lets its ports be opened over ssh."),
        })
    }

    /// Connects to the port once, and hangs up as soon as the server has said whether it could.
    fn answers(&self, port: u16) -> Result<bool, String> {
        let mut command = through(&self.control);
        command.args(["-v", "-W", &format!("localhost:{port}"), "--", "server"]);
        let piped = command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
        let mut child = piped.spawn().map_err(|error| format!("Couldn’t run ssh: {error}"))?;
        let (sender, receiver) = mpsc::channel();
        if let Some(said) = child.stderr.take() {
            thread::spawn(move || {
                let mut lines = BufReader::new(said).lines().map_while(Result::ok);
                let _ = sender.send(lines.find_map(|line| verdict(&line)));
            });
        }
        let answer = receiver.recv_timeout(ANSWER);
        let _ = child.kill();
        let _ = child.wait();
        answer.map_err(|_| "The server took too long to answer.")?.ok_or_else(|| CLOSED.into())
    }

    /// A socket that leads to the port. One that is there already is used again.
    fn lead(&self, port: u16) -> Result<PathBuf, String> {
        let name = self.name(port);
        let add = || add_forward(&self.folder, &name, &self.control, &format!("localhost:{port}"));
        add()
            .or_else(|| {
                // A connection that ended leaves its socket behind.
                take_back(&self.folder, &name);
                add()
            })
            .ok_or_else(|| {
                take_back(&self.folder, &name);
                FAILED.into()
            })
    }
}

/// What a line of ssh's says about the port: whether it answered, or nothing.
fn verdict(line: &str) -> Option<bool> {
    if line.contains("master session id") { Some(true) } else { line.contains("forwarding request").then_some(false) }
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

/// Takes connections to the socket. They end with this.
async fn carry(listener: tokio::net::TcpListener, socket: PathBuf) {
    let mut streams = JoinSet::new();
    loop {
        let Ok((mut here, _)) = listener.accept().await else {
            // Such as too many open files, which passes.
            sleep(Duration::from_millis(100)).await;
            continue;
        };
        while streams.try_join_next().is_some() {}
        let socket = socket.clone();
        streams.spawn(async move {
            let _ = here.set_nodelay(true);
            if let Ok(mut there) = UnixStream::connect(socket).await {
                let _ = copy_bidirectional(&mut here, &mut there).await;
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
    fn new(local: u16, listeners: Vec<TcpListener>, socket: &Path) -> io::Result<Self> {
        let mut open = Self { local, carriers: Vec::new() };
        for listener in listeners {
            listener.set_nonblocking(true)?;
            let listener = tokio::net::TcpListener::from_std(listener)?;
            open.carriers.push(spawn(carry(listener, socket.to_owned())));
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
pub struct Ports {
    way: Way,
    open: tokio::sync::Mutex<HashMap<u16, Open>>,
}

impl Ports {
    pub fn new(folder: PathBuf, id: String, control: PathBuf) -> Self {
        Self { way: Way { folder, id, control }, open: tokio::sync::Mutex::default() }
    }

    async fn open(self: &Arc<Self>, port: u16) -> Result<u16, String> {
        let mut open = self.open.lock().await;
        let own = self.clone();
        blocking(move || own.way.check(port)).await?;
        let failed = |error: io::Error| format!("Couldn’t open a port on this computer: {error}");
        let found = if open.contains_key(&port) { None } else { Some(listen(port).map_err(failed)?) };
        let own = self.clone();
        let socket = blocking(move || own.way.lead(port)).await?;
        if let Some((local, listeners)) = found {
            open.insert(port, Open::new(local, listeners, &socket).map_err(failed)?);
        }
        Ok(open[&port].local)
    }
}

impl Drop for Ports {
    fn drop(&mut self) {
        for (port, open) in self.open.get_mut().drain() {
            drop(open);
            take_back(&self.way.folder, &self.way.name(port));
        }
    }
}

/// Makes a port of this server reachable on this computer, and says at which port.
#[tauri::command]
pub async fn open_port(shares: State<'_, Shares>, machine: String, port: u16) -> Result<u16, String> {
    let connection = shares.find(&machine)?;
    connection.ports.open(port).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::io::{Read, Write};
    use std::os::unix::net::{UnixListener, UnixStream as Socket};
    use std::sync::Mutex;

    use tauri::async_runtime::block_on;

    const CHECK: u32 = 0x1000_0004;
    const FORWARD: u32 = 0x1000_0006;
    const CANCEL: u32 = 0x1000_0007;
    const CONNECT: u32 = 0x1000_0008;

    fn packet(words: &[u32], text: Option<&str>) -> Vec<u8> {
        let mut body: Vec<u8> = words.iter().flat_map(|word| word.to_be_bytes()).collect();
        if let Some(text) = text {
            body.extend((text.len() as u32).to_be_bytes());
            body.extend(text.as_bytes());
        }
        [(body.len() as u32).to_be_bytes().to_vec(), body].concat()
    }

    fn serve(mut client: Socket, answers: bool, asked: &Mutex<Vec<u32>>) -> io::Result<()> {
        client.write_all(&packet(&[1, 4], None))?;
        loop {
            let mut length = [0; 4];
            client.read_exact(&mut length)?;
            let mut body = vec![0; u32::from_be_bytes(length) as usize];
            client.read_exact(&mut body)?;
            let word = |at: usize| u32::from_be_bytes(body[at..at + 4].try_into().unwrap());
            let kind = word(0);
            if kind == 1 {
                continue;
            }
            asked.lock().unwrap().push(kind);
            let reply = match kind {
                CHECK => packet(&[0x8000_0005, word(4), std::process::id()], None),
                CONNECT => {
                    // A byte comes with each of its two descriptors.
                    client.read_exact(&mut [0; 2])?;
                    if answers { packet(&[0x8000_0006, word(4), 1], None) } else { packet(&[0x8000_0003, word(4)], Some("Session open refused by peer")) }
                }
                _ => packet(&[0x8000_0001, word(4)], None),
            };
            client.write_all(&reply)?;
        }
    }

    /// Stands in for a shared connection, so the real ssh can be asked. Returns what it was asked for.
    fn connection(control: &Path, answers: bool) -> Arc<Mutex<Vec<u32>>> {
        let listener = UnixListener::bind(control).unwrap();
        let asked = Arc::new(Mutex::new(Vec::new()));
        let noted = asked.clone();
        thread::spawn(move || {
            for client in listener.incoming().flatten() {
                let _ = serve(client, answers, &noted);
            }
        });
        asked
    }

    fn count(asked: &Mutex<Vec<u32>>, kind: u32) -> usize {
        asked.lock().unwrap().iter().filter(|&&other| other == kind).count()
    }

    fn free() -> u16 {
        both(0).unwrap().0
    }

    #[test]
    fn a_port_opens_once_and_is_taken_back_in_the_end() {
        let folder = tempfile::tempdir().unwrap();
        let control = folder.path().join("a.ssh");
        let asked = connection(&control, true);
        let ports = Arc::new(Ports::new(folder.path().into(), "server-1".into(), control));
        let port = free();
        let local = block_on(ports.open(port)).unwrap();
        assert!(folder.path().join(format!("server-1-{port}.forward")).exists());
        assert_eq!(block_on(ports.open(port)), Ok(local));
        assert_eq!((count(&asked, CONNECT), ports.open.blocking_lock().len()), (2, 1));
        drop(ports);
        assert_eq!(count(&asked, CANCEL), 1);
        assert!(!folder.path().join(format!("server-1-{port}.forward")).exists());
    }

    #[test]
    fn two_servers_get_a_port_each() {
        let folder = tempfile::tempdir().unwrap();
        let open = |id: &str| {
            let control = folder.path().join(format!("{id}.ssh"));
            connection(&control, true);
            Arc::new(Ports::new(folder.path().into(), id.into(), control))
        };
        let (one, two) = (open("server-1"), open("server-2"));
        let port = free();
        let first = block_on(one.open(port)).unwrap();
        let second = block_on(two.open(port)).unwrap();
        assert_ne!(first, second);
        assert_eq!(block_on(one.open(port)), Ok(first));
    }

    #[test]
    fn knows_a_port_without_an_answer_and_a_closed_connection() {
        let folder = tempfile::tempdir().unwrap();
        let control = folder.path().join("a.ssh");
        let way = Way { folder: folder.path().into(), id: "server-1".into(), control: control.clone() };
        assert_eq!(way.answers(80), Err(CLOSED.into()));
        let asked = connection(&control, false);
        assert_eq!(way.answers(80), Ok(false));
        assert_eq!(count(&asked, FORWARD), 0);
    }

    #[test]
    fn a_crash_leaves_nothing_on_the_connection() {
        let folder = tempfile::tempdir().unwrap();
        let control = folder.path().join("theirs");
        let asked = connection(&control, true);
        let left = folder.path().join("left");
        fs::create_dir(&left).unwrap();
        let way = Way { folder: left.clone(), id: "server-1".into(), control };
        way.lead(5173).unwrap();
        crate::share::sweep(&left);
        // It belongs to the user, so it is asked for nothing else.
        assert_eq!(*asked.lock().unwrap(), [FORWARD, CANCEL]);
        assert!(!left.exists());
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
    fn carries_both_ways_and_stops_at_once() {
        let folder = tempfile::tempdir().unwrap();
        let socket = folder.path().join("server.socket");
        let server = UnixListener::bind(&socket).unwrap();
        thread::spawn(move || {
            for mut client in server.incoming().flatten() {
                let mut read = [0; 4];
                client.read_exact(&mut read).unwrap();
                client.write_all(&read).unwrap();
            }
        });
        let (local, listeners) = listen(0).unwrap();
        let open = block_on(async { Open::new(local, listeners, &socket) }).unwrap();
        let mut browser = std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, local)).unwrap();
        browser.write_all(b"ping").unwrap();
        let mut read = Vec::new();
        browser.read_to_end(&mut read).unwrap();
        assert_eq!(read, b"ping");
        let mut waiting = std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, local)).unwrap();
        waiting.write_all(b"a").unwrap();
        drop(open);
        // Ends without the server having to answer.
        assert!(matches!(waiting.read(&mut [0; 1]), Ok(0) | Err(_)));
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
