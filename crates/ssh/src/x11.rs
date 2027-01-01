//! Windows of programs on a server, shown by this computer's X server. The server is given a made-up
//! cookie, which is swapped here for the real one, so it never learns that.

use std::io::{self, ErrorKind};
use std::path::Path;
use std::process::{Command, Stdio};

use aws_lc_rs::rand;
use russh::Channel;
use russh::client::Msg;
use tokio::io::{AsyncReadExt, AsyncWriteExt, copy_bidirectional};
use tokio::net::{TcpStream, UnixStream};

use super::client::Stream;

pub(super) const PROTOCOL: &str = "MIT-MAGIC-COOKIE-1";
const COOKIE: usize = 16;
const FIRST_PORT: u16 = 6000;
/// For how long programs that aren't trusted may open windows, in seconds.
const UNTRUSTED: &str = "1200";

pub(super) struct Windows {
    host: String,
    number: u16,
    pub screen: u32,
    real: [u8; COOKIE],
    shown: [u8; COOKIE],
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn random() -> Option<[u8; COOKIE]> {
    let mut bytes = [0; COOKIE];
    rand::fill(&mut bytes).ok()?;
    Some(bytes)
}

/// Of the first line with one, in what `xauth list` prints.
fn cookie(text: &str) -> Option<[u8; COOKIE]> {
    let line = text.lines().map(|line| line.split_whitespace().collect::<Vec<_>>()).find(|words| words.get(1) == Some(&PROTOCOL))?;
    let text = line.get(2)?;
    let bytes: Option<Vec<u8>> = (0..text.len()).step_by(2).map(|at| u8::from_str_radix(text.get(at..at + 2)?, 16).ok()).collect();
    bytes?.try_into().ok()
}

fn xauth(args: &[&str]) -> Option<String> {
    let done = Command::new("xauth").args(args).stdin(Stdio::null()).stderr(Stdio::null()).output().ok()?;
    done.status.success().then(|| String::from_utf8_lossy(&done.stdout).into_owned())
}

impl Windows {
    /// Runs `xauth`, so not for a thread that may not wait.
    pub fn on(display: &str, trusted: bool) -> Option<Self> {
        let (host, rest) = display.rsplit_once(':')?;
        let (number, screen) = rest.split_once('.').unwrap_or((rest, "0"));
        let number = number.parse().ok()?;
        // Cookies of this computer's own displays are kept under this name.
        let name = if matches!(host, "" | "unix" | "localhost") { format!("unix:{number}") } else { display.to_owned() };
        let real = if trusted {
            // Without one the X server may still let this user in.
            xauth(&["list", &name]).and_then(|text| cookie(&text)).or_else(random)?
        } else {
            let folder = tempfile::tempdir().ok()?;
            let file = folder.path().join("xauth").display().to_string();
            xauth(&["-f", &file, "generate", display, PROTOCOL, "untrusted", "timeout", UNTRUSTED])?;
            xauth(&["-f", &file, "list"]).and_then(|text| cookie(&text))?
        };
        Some(Self { host: host.into(), number, screen: screen.parse().ok()?, real, shown: random()? })
    }

    pub fn cookie(&self) -> String {
        hex(&self.shown)
    }

    async fn reach(&self) -> io::Result<Box<dyn Stream>> {
        Ok(match self.host.as_str() {
            "" | "unix" => Box::new(UnixStream::connect(format!("/tmp/.X11-unix/X{}", self.number)).await?),
            path if path.starts_with('/') => {
                let whole = format!("{path}:{}", self.number);
                Box::new(UnixStream::connect(if Path::new(&whole).exists() { &whole } else { path }).await?)
            }
            host => Box::new(TcpStream::connect((host, FIRST_PORT.checked_add(self.number).ok_or(ErrorKind::InvalidInput)?)).await?),
        })
    }

    pub async fn carry(&self, channel: Channel<Msg>) -> io::Result<()> {
        let mut from = channel.into_stream();
        let mut head = [0; 12];
        from.read_exact(&mut head).await?;
        let number = |at: usize| {
            let pair = [head[at], head[at + 1]];
            usize::from(if head[0] == b'B' { u16::from_be_bytes(pair) } else { u16::from_le_bytes(pair) })
        };
        let (protocol, data) = (number(6), number(8));
        let start = protocol.next_multiple_of(4);
        let mut rest = vec![0; start + data.next_multiple_of(4)];
        from.read_exact(&mut rest).await?;
        // Whoever doesn't know the made-up cookie wasn't started in this session.
        if &rest[..protocol] != PROTOCOL.as_bytes() || aws_lc_rs::constant_time::verify_slices_are_equal(&rest[start..start + data], &self.shown).is_err() {
            return Err(ErrorKind::PermissionDenied.into());
        }
        rest[start..start + data].copy_from_slice(&self.real);
        let mut to = self.reach().await?;
        to.write_all(&head).await?;
        to.write_all(&rest).await?;
        copy_bidirectional(&mut from, &mut to).await.map(|_| ())
    }
}
