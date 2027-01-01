//! One login per server, shared by its terminals and screens. Every call here blocks, so Kotlin
//! makes it off the main thread.

use std::path::PathBuf;
use std::sync::Arc;

use russh::ChannelMsg;
use terminal_ssh::{Answer, Client, Env, Front, Hop, connect};
use tokio::runtime::Runtime;
use tokio::sync::mpsc;

/// A server as the app saves it.
#[derive(uniffi::Record)]
pub struct Server {
    pub host: String,
    pub user: String,
    pub port: Option<u16>,
    /// Private key files; `~` is the app's own folder.
    pub identity_files: Vec<String>,
    /// Servers to go through, nearest first. Their own `jumps` are not looked at.
    pub jumps: Vec<Jump>,
    /// Keys the profile wants that aren't on this phone, by fingerprint or path.
    pub missing_keys: Vec<String>,
}

#[derive(uniffi::Record)]
pub struct Jump {
    pub host: String,
    pub user: String,
    pub port: Option<u16>,
    pub identity_files: Vec<String>,
}

#[derive(Debug, uniffi::Error)]
#[uniffi(flat_error)]
pub enum CoreError {
    Failed(String),
}

impl std::fmt::Display for CoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let Self::Failed(text) = self;
        f.write_str(text)
    }
}

pub(crate) fn failed(error: impl std::fmt::Display) -> CoreError {
    CoreError::Failed(error.to_string())
}

/// Whoever is logging in.
#[uniffi::export(callback_interface)]
pub trait Login: Send + Sync {
    fn say(&self, text: String);
    /// Blocks until the person answers. `None` when they give up.
    fn ask(&self, question: String, echo: bool) -> Option<String>;
}

/// The view that shows a terminal. Calls come from the core's own threads.
#[uniffi::export(callback_interface)]
pub trait Screen: Send + Sync {
    fn output(&self, data: Vec<u8>);
    /// The terminal is over. `code` is the program's, and missing when the connection failed.
    fn closed(&self, code: Option<i32>);
}

/// What a command said and how it ended.
#[derive(uniffi::Record)]
pub struct Output {
    pub stdout: Vec<u8>,
    pub stderr: String,
    /// Missing when the server ended it with a signal or didn't say.
    pub code: Option<i32>,
}

/// With the folder of the keys, whose long path says nothing to the person.
struct Speaker(Arc<dyn Login>, String);

impl Front for Speaker {
    fn say(&self, text: &str) {
        self.0.say(text.replace(&self.1, ""));
    }

    fn ask<'a>(&'a self, question: &'a str, echo: bool) -> Answer<'a> {
        let (login, question) = (self.0.clone(), question.replace(&self.1, ""));
        Box::pin(async move { tokio::task::spawn_blocking(move || login.ask(question, echo)).await.ok().flatten() })
    }
}

#[derive(uniffi::Object)]
pub struct Core {
    runtime: Arc<Runtime>,
    env: Env,
}

#[uniffi::export]
impl Core {
    /// `home` is the app's own folder, where `.ssh/known_hosts` is kept.
    #[uniffi::constructor]
    pub fn new(home: String) -> Arc<Self> {
        let home = PathBuf::from(home);
        terminal_ssh::set_home(home.clone());
        let folder = home.join(".ssh");
        let _ = std::fs::create_dir_all(&folder);
        // Mobile networks forget a quiet connection within minutes.
        let env = Env { config: folder.join("config"), system_config: None, system_known_hosts: None, agent: None, display: None, alive_interval: Some(45), folder };
        let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().expect("a runtime");
        Arc::new(Self { runtime: Arc::new(runtime), env })
    }

    pub fn connect(&self, server: Server, login: Box<dyn Login>) -> Result<Arc<Connection>, CoreError> {
        let jumps: Vec<Hop> = server.jumps.into_iter().map(|jump| Hop { host: jump.host, user: jump.user, port: jump.port, identity_files: jump.identity_files }).collect();
        let target = Hop { host: server.host, user: server.user, port: server.port, identity_files: server.identity_files };
        let front = Arc::new(Speaker(login.into(), format!("{}/", self.env.folder.display())));
        let client = self.runtime.block_on(connect(&jumps, &target, &self.env, front)).map_err(|error| failed(explain(&error.to_string(), &target.identity_files, &server.missing_keys)))?;
        Ok(Arc::new(Connection { client: Arc::new(client), runtime: self.runtime.clone() }))
    }
}

#[derive(uniffi::Object)]
pub struct Connection {
    pub(crate) client: Arc<Client>,
    pub(crate) runtime: Arc<Runtime>,
}

enum Input {
    Data(Vec<u8>),
    Size(u16, u16),
}

/// An open terminal, or a command whose output is followed. It ends when closed or dropped.
#[derive(uniffi::Object)]
pub struct Terminal {
    input: mpsc::UnboundedSender<Input>,
    task: tokio::task::AbortHandle,
}

#[uniffi::export]
impl Terminal {
    pub fn send(&self, data: Vec<u8>) {
        let _ = self.input.send(Input::Data(data));
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let _ = self.input.send(Input::Size(cols, rows));
    }

    pub fn stop(&self) {
        self.task.abort();
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.task.abort();
    }
}

#[uniffi::export]
impl Connection {
    pub fn closed(&self) -> bool {
        self.client.closed()
    }

    /// Runs a command to its end. At most 16 MiB of what it says is kept.
    pub fn run(&self, command: String, stdin: Option<Vec<u8>>) -> Result<Output, CoreError> {
        const MOST: usize = 16 << 20;
        self.runtime.block_on(async {
            let mut channel = self.client.session().await.map_err(failed)?;
            channel.exec(true, command).await.map_err(failed)?;
            if let Some(stdin) = stdin {
                channel.data_bytes(stdin).await.map_err(failed)?;
            }
            channel.eof().await.map_err(failed)?;
            let (mut stdout, mut stderr, mut code) = (Vec::new(), Vec::new(), None);
            while let Some(message) = channel.wait().await {
                match message {
                    ChannelMsg::Data { data } if stdout.len() < MOST => stdout.extend_from_slice(&data),
                    ChannelMsg::ExtendedData { data, .. } if stderr.len() < MOST => stderr.extend_from_slice(&data),
                    ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status as i32),
                    _ => {}
                }
            }
            Ok(Output { stdout, stderr: String::from_utf8_lossy(&stderr).into_owned(), code })
        })
    }

    /// A terminal of `cols` by `rows` running `command`, or the login shell.
    pub fn shell(&self, command: Option<String>, cols: u16, rows: u16, screen: Box<dyn Screen>) -> Result<Arc<Terminal>, CoreError> {
        let channel = self.runtime.block_on(async {
            let channel = self.client.session().await.map_err(failed)?;
            channel.request_pty(true, "xterm-256color", cols.into(), rows.into(), 0, 0, &[]).await.map_err(failed)?;
            // Most servers don't take it.
            let _ = channel.set_env(false, "COLORTERM", "truecolor").await;
            match command {
                Some(command) => channel.exec(true, command).await,
                None => channel.request_shell(true).await,
            }
            .map_err(failed)?;
            Ok::<_, CoreError>(channel)
        })?;
        Ok(self.carry(channel, screen.into()))
    }

    /// Follows a command without a terminal, as for a log. Closing it ends the command.
    pub fn follow(&self, command: String, screen: Box<dyn Screen>) -> Result<Arc<Terminal>, CoreError> {
        let channel = self.runtime.block_on(async {
            let channel = self.client.session().await.map_err(failed)?;
            channel.exec(true, command).await.map_err(failed)?;
            Ok::<_, CoreError>(channel)
        })?;
        Ok(self.carry(channel, screen.into()))
    }
}

impl Connection {
    fn carry(&self, channel: russh::Channel<russh::client::Msg>, screen: Arc<dyn Screen>) -> Arc<Terminal> {
        let (input, mut typed) = mpsc::unbounded_channel();
        let (mut reading, writing) = channel.split();
        let task = self.runtime.spawn(async move {
            let feed = async {
                while let Some(next) = typed.recv().await {
                    let sent = match next {
                        Input::Data(data) => writing.data_bytes(data).await,
                        Input::Size(cols, rows) => writing.window_change(cols.into(), rows.into(), 0, 0).await,
                    };
                    if sent.is_err() {
                        break;
                    }
                }
                std::future::pending::<()>().await;
            };
            let output = async {
                let mut code = None;
                while let Some(message) = reading.wait().await {
                    match message {
                        ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => screen.output(data.to_vec()),
                        ChannelMsg::ExitStatus { exit_status } => code = Some(exit_status as i32),
                        _ => {}
                    }
                }
                code
            };
            let code = tokio::select! {
                code = output => code,
                () = feed => None,
            };
            let _ = writing.close().await;
            screen.closed(code);
        });
        Arc::new(Terminal { input, task: task.abort_handle() })
    }
}

/// Adds which key was used, or that there was none, to a login the server turned down.
fn explain(error: &str, keys: &[String], missing: &[String]) -> String {
    let Some((_, methods)) = error.split_once("permission denied (") else { return error.into() };
    if !methods.contains("publickey") {
        return error.into();
    }
    let names: Vec<_> = keys.iter().map(|path| path.rsplit('/').next().unwrap_or(path)).collect();
    let why = match (names.is_empty(), missing.is_empty()) {
        (true, true) => "There is no SSH key on this phone to log in with.".into(),
        (true, false) => format!("Its key isn’t on this phone: {}.", missing.join(", ")),
        (false, true) => format!("The server didn’t accept {}.", names.join(", ")),
        (false, false) => format!("The server didn’t accept {}, and its own key isn’t on this phone: {}.", names.join(", "), missing.join(", ")),
    };
    format!("{error} {why}")
}

/// Puts `text` in single quotes for the server's shell.
pub(crate) fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}
