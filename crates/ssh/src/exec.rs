//! A program that is talked to through pipes, on this computer or over a connection to a server.

use std::io::{self, Read, Write};
use std::process::{Command, Stdio};
use std::sync::{Arc, Condvar, Mutex};

use russh::ChannelMsg;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::unix::pipe;
use tokio::sync::oneshot;

use super::Client;
use crate::guard;

/// What `ssh` ends with when the connection fails, which stands for the same here.
pub const LOST: i32 = 255;

pub enum Exec {
    Local(Command),
    /// A command line, read by the login shell of the server.
    Remote(Arc<Client>, String),
    /// Such as `sftp`.
    Subsystem(Arc<Client>, &'static str),
    /// There is no connection to run it over, so it ends as one that was lost.
    Closed,
}

/// How a program ended. No code means that a signal ended it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Status(Option<i32>);

impl Status {
    pub fn code(self) -> Option<i32> {
        self.0
    }

    pub fn success(self) -> bool {
        self.0 == Some(0)
    }
}

#[derive(Default)]
struct Ending {
    status: Mutex<Option<Status>>,
    told: Condvar,
}

impl Ending {
    fn tell(&self, status: Status) {
        guard(&self.status).get_or_insert(status);
        self.told.notify_all();
    }
}

impl From<std::process::Command> for Exec {
    fn from(command: std::process::Command) -> Self {
        Self::Local(command)
    }
}

enum Process {
    Local(std::process::Child),
    Remote(Arc<Ending>, Option<oneshot::Sender<()>>),
}

pub struct Child {
    pub stdin: Option<Box<dyn Write + Send>>,
    pub stdout: Option<Box<dyn Read + Send>>,
    pub stderr: Option<Box<dyn Read + Send>>,
    process: Process,
}

fn boxed_in(pipe: impl Write + Send + 'static) -> Box<dyn Write + Send> {
    Box::new(pipe)
}

fn boxed_out(pipe: impl Read + Send + 'static) -> Box<dyn Read + Send> {
    Box::new(pipe)
}

impl Exec {
    /// Without `input` the program reads nothing, and without `errors` what it says is dropped.
    pub fn spawn(self, input: bool, errors: bool) -> io::Result<Child> {
        let piped = |wanted| if wanted { Stdio::piped() } else { Stdio::null() };
        match self {
            Self::Local(mut command) => {
                let mut child = command.stdin(piped(input)).stdout(Stdio::piped()).stderr(piped(errors)).spawn()?;
                Ok(Child {
                    stdin: child.stdin.take().map(boxed_in),
                    stdout: child.stdout.take().map(boxed_out),
                    stderr: child.stderr.take().map(boxed_out),
                    process: Process::Local(child),
                })
            }
            Self::Remote(client, line) => remote(client, Ask::Line(line), input, errors),
            Self::Subsystem(client, name) => remote(client, Ask::Subsystem(name), input, errors),
            Self::Closed => {
                let ending = Arc::new(Ending::default());
                ending.tell(Status(Some(LOST)));
                Ok(Child {
                    stdin: input.then(|| boxed_in(io::sink())),
                    stdout: Some(boxed_out(io::empty())),
                    stderr: errors.then(|| boxed_out(io::empty())),
                    process: Process::Remote(ending, None),
                })
            }
        }
    }
}

enum Ask {
    Line(String),
    Subsystem(&'static str),
}

/// Opens a channel and carries it to pipes, so that it is used like a program of this computer.
fn remote(client: Arc<Client>, ask: Ask, input: bool, errors: bool) -> io::Result<Child> {
    let (from_us, to_it) = io::pipe()?;
    let (from_it, to_us) = io::pipe()?;
    let (said, say) = io::pipe()?;
    let ending = Arc::new(Ending::default());
    let (kill, killed) = oneshot::channel::<()>();
    let end = ending.clone();
    client.runtime.clone().spawn(async move {
        let carried = async {
            let mut to_us = pipe::Sender::from_owned_fd(to_us.into()).ok()?;
            let mut say = errors.then(|| pipe::Sender::from_owned_fd(say.into()).ok()).flatten();
            let mut from_us = input.then(|| pipe::Receiver::from_owned_fd(from_us.into()).ok()).flatten();
            let channel = client.session().await.ok()?;
            let asked = match ask {
                Ask::Line(line) => channel.exec(true, line).await,
                Ask::Subsystem(name) => channel.request_subsystem(true, name).await,
            };
            asked.ok()?;
            let (mut reading, writing) = channel.split();
            let feed = async {
                let mut buffer = vec![0; 32 * 1024];
                if let Some(from_us) = &mut from_us {
                    while let Ok(count @ 1..) = from_us.read(&mut buffer).await {
                        if writing.data_bytes(buffer[..count].to_vec()).await.is_err() {
                            break;
                        }
                    }
                }
                let _ = writing.eof().await;
                std::future::pending::<()>().await;
            };
            let take = async {
                let mut code = None;
                let mut signalled = false;
                while let Some(message) = reading.wait().await {
                    match message {
                        ChannelMsg::Data { data } => {
                            // Nobody reads on.
                            if to_us.write_all(&data).await.is_err() {
                                return None;
                            }
                        }
                        ChannelMsg::ExtendedData { data, .. } => {
                            if let Some(say) = &mut say {
                                let _ = say.write_all(&data).await;
                            }
                        }
                        ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status as i32),
                        ChannelMsg::ExitSignal { .. } => signalled = true,
                        ChannelMsg::Failure => return None,
                        _ => {}
                    }
                }
                // Without either the connection broke off.
                Some(Status(code.or((!signalled).then_some(LOST))))
            };
            let status = tokio::select! {
                status = take => status,
                () = feed => None,
                _ = killed => None,
            };
            let _ = writing.close().await;
            status.or(Some(Status(None)))
        };
        let status = carried.await.unwrap_or(Status(Some(LOST)));
        end.tell(status);
    });
    Ok(Child {
        stdin: input.then(|| boxed_in(to_it)),
        stdout: Some(boxed_out(from_it)),
        stderr: errors.then(|| boxed_out(said)),
        process: Process::Remote(ending, Some(kill)),
    })
}

impl Child {
    pub fn try_wait(&mut self) -> io::Result<Option<Status>> {
        match &mut self.process {
            Process::Local(child) => Ok(child.try_wait()?.map(|status| Status(status.code()))),
            Process::Remote(ending, _) => Ok(*guard(&ending.status)),
        }
    }

    pub fn wait(&mut self) -> io::Result<Status> {
        match &mut self.process {
            Process::Local(child) => Ok(Status(child.wait()?.code())),
            Process::Remote(ending, _) => {
                let mut status = guard(&ending.status);
                loop {
                    if let Some(status) = *status {
                        return Ok(status);
                    }
                    status = ending.told.wait(status).unwrap_or_else(|poisoned| poisoned.into_inner());
                }
            }
        }
    }

    /// What ends a program on a server from elsewhere, while someone waits for it. Once taken,
    /// dropping it ends the program too. `None` for one of this computer.
    pub fn killer(&mut self) -> Option<oneshot::Sender<()>> {
        match &mut self.process {
            Process::Local(_) => None,
            Process::Remote(_, kill) => kill.take(),
        }
    }

    pub fn kill(&mut self) -> io::Result<()> {
        match &mut self.process {
            Process::Local(child) => child.kill(),
            Process::Remote(_, kill) => {
                if let Some(kill) = kill.take() {
                    let _ = kill.send(());
                }
                Ok(())
            }
        }
    }
}
