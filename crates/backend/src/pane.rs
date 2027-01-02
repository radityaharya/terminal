//! Opens what a pane shows: a shell here, a login to a server, or a command on either.

use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::config::Target;
use crate::marks::{self, Mark, Scanner};
use crate::session::{self, Activity, Output, Remote, Session, Size};
use crate::ssh::{self, terminal::{Pane, Way}};
use crate::sudo::{Asking, Place, SudoPrompt, Watcher};
use crate::{Backend, launch, share, zellij};

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum SessionEvent {
    /// `machine` names the connection, for all that is done on that server besides the pane.
    Connected { machine: Option<String> },
    /// A jump host accepted the login; the first is 0.
    HopConnected { index: usize },
    CommandStarted {
        /// Only for the screen, as it may hold secrets.
        #[serde(skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        command: Option<String>,
    },
    CommandFinished { code: Option<i32> },
    WorkingDirectory { path: String },
    /// Only from a local zsh.
    Line { line: marks::Line },
    /// Null once it is over.
    Sudo { prompt: Option<SudoPrompt> },
    Exited { code: Option<i32>, signal: Option<i32> },
}

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SessionRequest {
    pub pane: String,
    /// The login shell when missing.
    pub profile: Option<String>,
    /// A program and its arguments, instead of a profile.
    pub command: Option<Vec<String>>,
    /// Where the command runs, by its connection. This computer when missing.
    pub machine: Option<String>,
    /// Attaches to this session, in place of a command. With a profile, it logs in for that.
    pub zellij: Option<zellij::ZellijAttach>,
    pub cwd: Option<String>,
    pub size: PaneSize,
}

#[derive(Clone, Copy, Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct PaneSize {
    pub cols: u16,
    pub rows: u16,
    /// Device pixels.
    pub width: u16,
    pub height: u16,
}

impl From<PaneSize> for Size {
    fn from(PaneSize { cols, rows, width, height }: PaneSize) -> Self {
        Self { cols, rows, width, height }
    }
}

/// What a session has to say.
#[derive(Debug)]
pub enum Said {
    Data(Vec<u8>),
    Event(SessionEvent),
}

/// `say` runs on the session's own thread, and returns false when nobody listens any more.
pub fn open_session(backend: &Backend, mut request: SessionRequest, say: impl Fn(Said) -> bool + Clone + Send + Sync + 'static) -> Result<(), String> {
    if let Some(session) = &request.zellij {
        request.command = Some(session.words()?);
    }
    let (local, place, mut launch) = {
        let profiles = &backend.saved.settings().profiles;
        let command = request.command.as_deref().and_then(<[String]>::split_first);
        let command = command.map(|(program, args)| Target::Local {
            program: program.clone(),
            args: args.to_vec(),
            cwd: String::new(),
        });
        let target = match &request.profile {
            None => command.as_ref(),
            Some(id) => {
                let profile = profiles.iter().find(|profile| profile.id == *id);
                Some(&profile.ok_or("This profile was deleted.")?.target)
            }
        };
        let cwd = request.cwd.map(PathBuf::from);
        let local = !matches!(target, Some(Target::Ssh { .. }));
        if cfg!(target_os = "android") && local && request.machine.is_none() {
            return Err("Android only opens terminals on servers. Choose a saved server.".into());
        }
        // A command may lead into a container, which has users of its own.
        let place = match target {
            _ if request.command.is_some() || request.machine.is_some() => None,
            Some(Target::Ssh { host, user, port, identity_files, jumps }) => {
                let own = launch::Hop { host, user, port: *port, identity_files };
                let name = profiles.iter().find(|profile| Some(&profile.id) == request.profile.as_ref()).map_or(host, |profile| &profile.name);
                Some(Place::server(&own, &launch::route(jumps, profiles, target)?, name))
            }
            _ => Some(Place::here()),
        };
        let mut launch = launch::launch(target, profiles, cwd, &backend.shells)?;
        if let (Some(words), Some(Target::Ssh { .. })) = (&request.command, target) {
            launch::and_run(&mut launch, words);
        }
        (local && request.machine.is_none(), place, launch)
    };
    // Held by the session, so a connection ends with the last pane that uses it, unless it is kept.
    let mut connection = None;
    let mut pane = None;
    // On a server that the app is logged in to already, so that nothing is waited for.
    let open = request.machine.is_some();
    if let Some(machine) = &request.machine {
        let shared = backend.shares.find(machine)?;
        let client = shared.client().ok_or(share::CLOSED)?;
        let command = shared.pane_line(request.command.as_deref().unwrap_or_default());
        pane = Some(Pane { way: Way::Over(client), command, connected: Box::new(|_| ()) });
        connection = Some(shared);
    } else if let Some(Remote { jumps, target, command }) = launch.remote.take() {
        let shared = backend.shares.open();
        let way = Way::Login { jumps, target, env: ssh::Env::of_this_user() };
        let own = shared.clone();
        pane = Some(Pane { way, command, connected: Box::new(move |client| own.logged_in(client)) });
        connection = Some(shared);
    }
    let machine = connection.as_ref().map(|connection: &Arc<share::Connection>| connection.id.clone());

    let mut scanner = Scanner::default();
    let activity = Activity::default();
    let reported = activity.clone();
    let mut directory = None;
    let send_event = {
        let say = say.clone();
        move |event| say(Said::Event(event))
    };
    let asking = place.map(|place| {
        let send_event = send_event.clone();
        Asking::new(place, move |prompt| {
            send_event(SessionEvent::Sudo { prompt });
        })
    });
    let (listening, mut watcher) = (asking.clone(), Watcher::default());
    if open {
        send_event(SessionEvent::Connected { machine: machine.clone() });
    }
    let emit = move |pid, output| match output {
        Output::Exit { code, signal } => {
            drop(connection.take());
            send_event(SessionEvent::Exited { code, signal })
        }
        Output::Data(data) => {
            let marks = scanner.scan(&data);
            let prompt = listening.as_ref().map(|asking| (asking, watcher.read(&data)));
            for mark in &marks {
                match mark {
                    Mark::CommandStarted(_) => reported.command(true),
                    Mark::CommandFinished(_) => reported.command(false),
                    _ => {}
                }
            }
            let mut open = say(Said::Data(data));
            // A shell's next prompt is output too, whether or not it sets a title.
            if local && let Some(path) = session::moved(pid, &mut directory) {
                open &= send_event(SessionEvent::WorkingDirectory { path: path.display().to_string() });
            }
            for mark in marks {
                open &= match mark {
                    Mark::Connected => send_event(SessionEvent::Connected { machine: machine.clone() }),
                    Mark::Hop(index) => send_event(SessionEvent::HopConnected { index }),
                    Mark::CommandStarted(command) => send_event(SessionEvent::CommandStarted { command }),
                    Mark::Line(line) => !local || send_event(SessionEvent::Line { line }),
                    Mark::CommandFinished(code) => {
                        send_event(SessionEvent::CommandFinished { code })
                    }
                };
            }
            if let Some((asking, prompt)) = prompt {
                asking.heard(pid, prompt);
            }
            open
        }
    };
    let size = request.size.into();
    let started = match pane {
        Some(pane) => Session::carry(size, ssh::terminal::carried(pane), emit),
        None => Session::spawn(&launch, size, emit),
    };
    let mut session = started.map_err(|error| {
        format!("Couldn’t start {}: {error}", launch.program.to_string_lossy())
    })?;
    session.activity = activity;
    session.asking = asking;
    backend.sessions().insert(request.pane, session);
    Ok(())
}

