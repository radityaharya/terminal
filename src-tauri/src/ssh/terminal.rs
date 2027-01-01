//! What runs a pane on a server. It has the program's end of the pane's PTY, asks its questions
//! there, and then carries that to a channel of the connection.

use std::future::Future;
use std::io::{self, Read, Write};
use std::os::fd::{AsFd, OwnedFd};
use std::sync::Arc;

use nix::fcntl::{FcntlArg, OFlag, fcntl};
use nix::sys::termios::{SetArg, cfmakeraw, tcgetattr, tcsetattr};
use russh::ChannelMsg;
use tokio::io::unix::AsyncFd;
use tokio::sync::{Mutex, mpsc, watch};
use zeroize::Zeroize;

use super::{Answer, Client, Env, Error, Front, Hop, LOST, connect};
use crate::guard;
use crate::marks::{CONNECTED, HOP};
use crate::session::{Carried, Size};

pub enum Way {
    /// Logs in first.
    Login { jumps: Vec<Hop>, target: Hop, env: Env },
    /// Over a connection that has logged in already.
    Over(Arc<Client>),
}

/// What the pane shows once it is on the server.
pub struct Pane {
    pub way: Way,
    /// Without one it is the login shell.
    pub command: Option<String>,
    /// Told the connection once it has logged in.
    pub connected: Box<dyn FnOnce(Arc<Client>) + Send>,
}

/// The program's end of the PTY.
struct Tty(AsyncFd<std::fs::File>);

impl Tty {
    async fn read(&self, buffer: &mut [u8]) -> io::Result<usize> {
        loop {
            let mut ready = self.0.readable().await?;
            if let Ok(read) = ready.try_io(|fd| fd.get_ref().read(buffer)) {
                return read;
            }
        }
    }

    async fn write_all(&self, mut data: &[u8]) -> io::Result<()> {
        while !data.is_empty() {
            let mut ready = self.0.writable().await?;
            if let Ok(written) = ready.try_io(|fd| fd.get_ref().write(data)) {
                data = &data[written?..];
            }
        }
        Ok(())
    }
}

/// Speaks in the pane while the login is under way. What is said is queued, as `say` can't wait.
struct Speaker {
    /// Gone after the login: the connection keeps its speaker, and mustn't keep the PTY open.
    tty: std::sync::Mutex<Option<Arc<Tty>>>,
    /// `None` ends the speaking.
    said: mpsc::UnboundedSender<Option<Vec<u8>>>,
    /// Typed and not yet taken by a question.
    typed: Mutex<Vec<u8>>,
}

impl Speaker {
    /// A line typed at a question, edited as far as a password needs it.
    async fn line(&self, echo: bool) -> Option<String> {
        let tty = guard(&self.tty).clone()?;
        let mut typed = self.typed.lock().await;
        let mut line = Vec::new();
        loop {
            while !typed.is_empty() {
                let byte = typed.remove(0);
                match byte {
                    b'\r' | b'\n' => {
                        self.say("\r\n");
                        let answer = String::from_utf8_lossy(&line).into_owned();
                        line.zeroize();
                        return Some(answer);
                    }
                    // Ctrl+C and Ctrl+D give up.
                    3 | 4 => {
                        self.say("\r\n");
                        return None;
                    }
                    8 | 127 => {
                        // All of the last character, however many bytes it has.
                        let had = !line.is_empty();
                        while line.pop().is_some_and(|byte| byte & 0xC0 == 0x80) {}
                        if echo && had {
                            self.say("\x08 \x08");
                        }
                    }
                    21 => {
                        if echo {
                            self.say(&"\x08 \x08".repeat(String::from_utf8_lossy(&line).chars().count()));
                        }
                        line.zeroize();
                        line.clear();
                    }
                    // The answer to what the terminal was asked, or an arrow key, is not typing.
                    27 => typed.clear(),
                    byte if byte < 32 => {}
                    byte => {
                        line.push(byte);
                        if echo {
                            let _ = self.said.send(Some(vec![byte]));
                        }
                    }
                }
            }
            let mut buffer = [0; 1024];
            let count = tty.read(&mut buffer).await.ok().filter(|count| *count > 0)?;
            typed.extend_from_slice(&buffer[..count]);
            buffer.zeroize();
        }
    }
}

impl Front for Speaker {
    fn say(&self, text: &str) {
        let _ = self.said.send(Some(text.as_bytes().to_vec()));
    }

    fn ask<'a>(&'a self, question: &'a str, echo: bool) -> Answer<'a> {
        self.say(question);
        Box::pin(self.line(echo))
    }

    fn hop_connected(&self, index: usize) {
        self.say(&format!("\x1b]{HOP}{index}\x07"));
    }
}

fn open(slave: OwnedFd) -> io::Result<Tty> {
    let mut modes = tcgetattr(slave.as_fd())?;
    // All bytes pass as they are, both ways. The server's terminal does the rest.
    cfmakeraw(&mut modes);
    tcsetattr(slave.as_fd(), SetArg::TCSANOW, &modes)?;
    fcntl(&slave, FcntlArg::F_SETFL(OFlag::O_RDWR | OFlag::O_NONBLOCK))?;
    // SAFETY: the file owns its descriptor, which stays the same as long as this holds it.
    let registered = unsafe { AsyncFd::register(std::fs::File::from(slave)) };
    Ok(Tty(registered?))
}

/// The exit code of the remote program, or `LOST` when the connection failed.
async fn run(pane: Pane, tty: Arc<Tty>, sizes: watch::Receiver<Size>) -> Option<i32> {
    let (said, mut saying) = mpsc::unbounded_channel::<Option<Vec<u8>>>();
    let speaker = Arc::new(Speaker { tty: std::sync::Mutex::new(Some(tty.clone())), said, typed: Mutex::default() });
    let out = tty.clone();
    let say = async move {
        while let Some(Some(text)) = saying.recv().await {
            if out.write_all(&text).await.is_err() {
                break;
            }
        }
    };
    let login = async {
        let logs_in = matches!(pane.way, Way::Login { .. });
        let client = match pane.way {
            Way::Over(client) => Ok(client),
            Way::Login { jumps, target, env } => {
                let client = connect(&jumps, &target, &env, speaker.clone()).await.map(Arc::new);
                if let Ok(client) = &client {
                    (pane.connected)(client.clone());
                    speaker.say(&format!("\x1b]{CONNECTED}\x07"));
                }
                client
            }
        };
        let typed = std::mem::take(&mut *speaker.typed.lock().await);
        guard(&speaker.tty).take();
        let _ = speaker.said.send(None);
        client.map(|client| {
            let command = pane.command.or_else(|| client.remote_command.clone().filter(|_| logs_in));
            (client, command, typed)
        })
    };
    // Ends once all has been said, which is after the login.
    let (client, ()) = tokio::join!(login, say);
    let (client, command, typed) = match client {
        Ok(found) => found,
        Err(error) => return fail(&tty, error).await,
    };
    match carry(&client, command, typed, &tty, sizes).await {
        Ok(code) => code,
        Err(error) => fail(&tty, error).await,
    }
}

async fn fail(tty: &Tty, error: Error) -> Option<i32> {
    let _ = tty.write_all(format!("{error}\r\n").as_bytes()).await;
    Some(LOST)
}

async fn carry(client: &Client, command: Option<String>, typed: Vec<u8>, tty: &Tty, mut sizes: watch::Receiver<Size>) -> Result<Option<i32>, Error> {
    let failed = |error: russh::Error| Error(format!("The server didn’t start a terminal: {error}"));
    let channel = client.session().await?;
    let size = *sizes.borrow_and_update();
    let (cols, rows) = (u32::from(size.cols.max(1)), u32::from(size.rows.max(1)));
    channel.request_pty(true, "xterm-256color", cols, rows, size.width.into(), size.height.into(), &[]).await.map_err(failed)?;
    // Most servers don't take it.
    let _ = channel.set_env(false, "COLORTERM", "truecolor").await;
    client.show_windows(&channel).await;
    match command {
        Some(command) => channel.exec(true, command).await,
        None => channel.request_shell(true).await,
    }
    .map_err(failed)?;
    let (mut reading, writing) = channel.split();
    let input = async {
        if !typed.is_empty() && writing.data_bytes(typed).await.is_err() {
            return;
        }
        let mut buffer = vec![0; 4096];
        while let Ok(count @ 1..) = tty.read(&mut buffer).await {
            if writing.data_bytes(buffer[..count].to_vec()).await.is_err() {
                break;
            }
        }
    };
    let resize = async {
        while sizes.changed().await.is_ok() {
            let size = *sizes.borrow_and_update();
            let (cols, rows) = (u32::from(size.cols.max(1)), u32::from(size.rows.max(1)));
            let _ = writing.window_change(cols, rows, size.width.into(), size.height.into()).await;
        }
        std::future::pending::<()>().await;
    };
    let output = async {
        let mut code = None;
        let mut signalled = false;
        while let Some(message) = reading.wait().await {
            match message {
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    if tty.write_all(&data).await.is_err() {
                        return None;
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status as i32),
                ChannelMsg::ExitSignal { .. } => signalled = true,
                _ => {}
            }
        }
        code.or((!signalled).then_some(LOST))
    };
    let code = tokio::select! {
        code = output => code,
        // The pane was closed.
        () = input => None,
        () = resize => None,
    };
    let _ = writing.close().await;
    Ok(code)
}

/// The pane as the session takes it.
pub fn carried(pane: Pane) -> Carried {
    Box::new(move |slave, sizes| -> std::pin::Pin<Box<dyn Future<Output = Option<i32>> + Send>> {
        Box::pin(async move {
            let tty = Arc::new(open(slave).ok()?);
            run(pane, tty, sizes).await
        })
    })
}
