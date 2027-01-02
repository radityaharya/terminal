mod about;
mod agent;
mod ai;
mod config;
#[cfg_attr(target_os = "android", path = "desktop_android.rs")]
mod desktop;
mod docker;
mod files;
mod listing;
mod keyring;
mod launch;
mod marks;
mod monitor;
mod ports;
mod runtime;
mod session;
mod sftp;
mod share;
#[cfg(not(target_os = "android"))]
mod single;
mod snapshot;
mod ssh;
mod sudo;
mod sync;
mod tabby;
mod theme;
mod theme_files;
mod updates;
mod web;
mod zellij;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
#[cfg(not(target_os = "android"))]
use config::Window;
#[cfg(not(target_os = "android"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use ts_rs::TS;
use zeroize::Zeroizing;

use config::{Current, Saved, SavedTabs, Settings, Store, Target};
use marks::{Mark, Scanner};
use session::{Activity, Output, Remote, Session, Size, Stamp};
use share::Shares;
use ssh::terminal::{Pane, Way};
use sudo::{Asking, Place, SudoPrompt, Watcher};
use sync::service::Service;
use tabby::ImportSummary;
use theme::Theme;

/// First byte of every message on a session's channel.
const DATA: u8 = 0;
const EVENT: u8 = 1;

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
enum SessionEvent {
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
struct SessionRequest {
    pane: String,
    /// The login shell when missing.
    profile: Option<String>,
    /// A program and its arguments, instead of a profile.
    command: Option<Vec<String>>,
    /// Where the command runs, by its connection. This computer when missing.
    machine: Option<String>,
    /// Attaches to this session, in place of a command. With a profile, it logs in for that.
    zellij: Option<zellij::ZellijAttach>,
    cwd: Option<String>,
    size: PaneSize,
}

#[derive(Clone, Copy, Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
struct PaneSize {
    cols: u16,
    rows: u16,
    /// Device pixels.
    width: u16,
    height: u16,
}

impl From<PaneSize> for Size {
    fn from(PaneSize { cols, rows, width, height }: PaneSize) -> Self {
        Self { cols, rows, width, height }
    }
}

/// What `terminal` was asked to open, and where: a command, a saved profile, or a shell.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
struct CommandLine {
    command: Option<Vec<String>>,
    /// The ID of a saved profile.
    profile: Option<String>,
    cwd: String,
}

const USAGE: &str = "\
terminal               open a window, or a tab in the open one
terminal --profile ID  open a saved profile in a tab
terminal COMMAND ...   run a command in a tab; -e or -- may come first
terminal --version     say which version this is";

/// What these arguments ask for, if anything, or None for an option that doesn't exist.
/// Started from a folder other than home, a plain shell opens there. The desktop may start programs in /.
fn command_line(args: &[String], cwd: String) -> Option<Option<CommandLine>> {
    let command = match args.get(1).map(String::as_str) {
        None => &[],
        Some("--profile") => {
            let [_, _, id] = args else { return None };
            return Some(Some(CommandLine { command: None, profile: Some(id.clone()), cwd }));
        }
        Some("-e" | "--") => &args[2..],
        Some(option) if option.starts_with('-') => return None,
        Some(_) => &args[1..],
    };
    let command = (!command.is_empty()).then(|| command.to_vec());
    let elsewhere = Path::new(&cwd) != config::home() && cwd != "/";
    Some((command.is_some() || elsewhere).then_some(CommandLine { command, profile: None, cwd }))
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
struct Startup {
    current: Current,
    /// The theme the app starts with.
    default_theme: Theme,
    /// Others that come with the app, until they are chosen and are in the settings.
    more_themes: Vec<Theme>,
    tabs: SavedTabs,
    first_run: bool,
    /// Where a settings file that could not be read was kept.
    set_aside: Option<String>,
    /// Whether Tabby has a config file to import.
    tabby_found: bool,
    home: String,
    system_dark: bool,
    /// Whether programs run on this computer, or only on servers.
    local_shells: bool,
    opened_with: Option<CommandLine>,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
struct Imported {
    current: Current,
    summary: ImportSummary,
}

struct App {
    saved: Arc<Saved>,
    sessions: Mutex<HashMap<String, Session>>,
    shells: PathBuf,
    opened_with: Mutex<Option<CommandLine>>,
}

impl App {
    fn sessions(&self) -> MutexGuard<'_, HashMap<String, Session>> {
        guard(&self.sessions)
    }
}

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn tabby_config(app: &AppHandle) -> Option<PathBuf> {
    Some(app.path().config_dir().ok()?.join("tabby/config.yaml"))
}

#[tauri::command]
fn startup(app: AppHandle, state: State<App>, sync: State<Arc<Service>>) -> Startup {
    let (current, loaded) = state.saved.load();
    if sync.begin(loaded.found) {
        let sync = sync.inner().clone();
        // The keyring may be slow, and the window doesn't wait for it.
        std::thread::spawn(move || sync.recover());
    }
    Startup {
        current,
        default_theme: Theme::default_theme(),
        more_themes: vec![Theme::slate()],
        tabs: state.saved.store.tabs(),
        first_run: loaded.first_run,
        set_aside: loaded.set_aside.map(|path| path.display().to_string()),
        tabby_found: tabby_config(&app).is_some_and(|path| path.is_file()),
        home: config::home().display().to_string(),
        system_dark: desktop::prefers_dark(),
        local_shells: cfg!(not(target_os = "android")),
        opened_with: guard(&state.opened_with).take(),
    }
}

#[tauri::command(async)]
fn open_session(
    state: State<App>,
    shares: State<Shares>,
    mut request: SessionRequest,
    channel: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if let Some(session) = &request.zellij {
        request.command = Some(session.words()?);
    }
    let (local, place, mut launch) = {
        let profiles = &state.saved.settings().profiles;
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
        let mut launch = launch::launch(target, profiles, cwd, &state.shells)?;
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
        let shared = shares.find(machine)?;
        let client = shared.client().ok_or(share::CLOSED)?;
        let command = shared.pane_line(request.command.as_deref().unwrap_or_default());
        pane = Some(Pane { way: Way::Over(client), command, connected: Box::new(|_| ()) });
        connection = Some(shared);
    } else if let Some(Remote { jumps, target, command }) = launch.remote.take() {
        let shared = shares.open();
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
        let channel = channel.clone();
        move |event: SessionEvent| {
            let mut message = vec![EVENT];
            serde_json::to_writer(&mut message, &event).is_ok()
                && channel.send(InvokeResponseBody::Raw(message)).is_ok()
        }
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
            let mut message = Vec::with_capacity(data.len() + 1);
            message.push(DATA);
            message.extend(data);
            let mut open = channel.send(InvokeResponseBody::Raw(message)).is_ok();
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
    state.sessions().insert(request.pane, session);
    Ok(())
}

/// Which of the names in a pane's output are files here, from the folder its shell is in.
#[tauri::command(async)]
fn find_files(state: State<App>, pane: &str, folder: Option<PathBuf>, paths: Vec<String>) -> Vec<Option<String>> {
    let front = state.sessions().get(pane).and_then(Session::name_in_front);
    files::find(front.as_deref(), folder.as_deref(), &paths)
}

#[tauri::command(async)]
fn read_file(path: PathBuf, head: bool) -> files::FileRead {
    files::read(&path, head)
}

#[tauri::command(async)]
fn read_pdf(path: PathBuf) -> Result<tauri::ipc::Response, String> {
    files::pdf(&path).map(tauri::ipc::Response::new)
}

#[tauri::command]
async fn fetch_picture(url: String) -> files::FileRead {
    files::fetch(&url).await
}

#[tauri::command(async)]
fn write_file(path: PathBuf, text: String, encoding: files::Encoding, expected: Option<String>, in_place: bool) -> files::FileSave {
    files::write(&path, &text, encoding, expected.as_deref(), in_place)
}

/// Raw bytes, with the pane in a header, so input skips JSON. The `reply` header marks
/// what the terminal answers by itself.
#[tauri::command]
fn write_session(state: State<App>, request: Request) -> Result<(), String> {
    let pane = request.headers().get("pane").and_then(|pane| pane.to_str().ok());
    let (Some(pane), InvokeBody::Raw(data)) = (pane, request.body()) else {
        return Err("Malformed input request.".into());
    };
    let sessions = state.sessions();
    let session = sessions.get(pane).ok_or("This session has ended.")?;
    if request.headers().contains_key("reply") {
        session.reply(data);
    } else {
        session.write(data);
    }
    Ok(())
}

#[tauri::command]
fn stamp_session(state: State<App>, pane: &str) -> Option<Stamp> {
    state.sessions().get(pane).map(Session::stamp)
}

/// Writes only while the pane is what it was at the stamp; false means it isn't.
#[tauri::command]
fn write_if_same(state: State<App>, pane: &str, text: &str, stamp: Option<Stamp>) -> bool {
    let sessions = state.sessions();
    sessions
        .get(pane)
        .is_some_and(|session| session.write_if_same(text.as_bytes(), stamp.as_ref()))
}

fn asking_of(state: &App, pane: &str) -> Option<Asking> {
    state.sessions().get(pane)?.asking.clone()
}

/// Answers sudo's prompt with the saved password; false means it isn't waiting for that any more.
#[tauri::command(async)]
fn fill_sudo_password(state: State<App>, pane: &str, number: u32) -> Result<bool, String> {
    let Some(asking) = asking_of(&state, pane) else { return Ok(false) };
    let Some(password) = asking.password(number)? else { return Ok(false) };
    Ok(state.sessions().get(pane).is_some_and(|session| session.fill(number, &password)))
}

/// Saves the password sudo is asking for. An empty one removes it.
#[tauri::command(async)]
fn save_sudo_password(state: State<App>, pane: &str, number: u32, password: String) -> Result<bool, String> {
    let password = Zeroizing::new(password);
    asking_of(&state, pane).map_or(Ok(false), |asking| asking.save(number, &password))
}

#[tauri::command]
fn acknowledge_session(state: State<App>, pane: &str, bytes: usize) {
    if let Some(session) = state.sessions().get(pane) {
        session.acknowledge(bytes);
    }
}

#[tauri::command]
fn resize_session(state: State<App>, pane: &str, size: PaneSize) -> Result<(), String> {
    match state.sessions().get(pane) {
        Some(session) => session.resize(size.into()).map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
fn close_session(state: State<App>, pane: &str) {
    state.sessions().remove(pane);
}

/// Of these panes, the ones running something in front of their shell, each with the program's name.
#[tauri::command]
fn busy_sessions(state: State<App>, panes: Vec<String>) -> Vec<(String, String)> {
    let sessions = state.sessions();
    let busy = |pane: String| sessions.get(&pane)?.program_in_front().map(|program| (pane, program));
    panes.into_iter().filter_map(busy).collect()
}

/// The directory the shell is in now, even without shell integration.
#[tauri::command]
fn session_directory(state: State<App>, pane: &str) -> Option<String> {
    let path = state.sessions().get(pane)?.working_directory()?;
    Some(path.display().to_string())
}

/// Why the settings couldn't be changed, for the user.
struct Unsaved(String);

impl From<std::io::Error> for Unsaved {
    fn from(error: std::io::Error) -> Self {
        Self(format!("Couldn’t save settings: {error}"))
    }
}

/// Only what differs between `before` and `after` is changed. A sync may have brought in
/// other things that the interface didn't have yet.
#[tauri::command(async)]
fn save_settings(state: State<App>, sync: State<Arc<Service>>, before: Settings, after: Settings) -> Result<Current, String> {
    let mut old = Settings::default();
    let saved = state.saved.update(|now| {
        old.clone_from(now);
        Ok::<_, Unsaved>(sync::rebase(now, &before, &after))
    });
    let current = saved.map_err(|error| error.0)?;
    sync.changed(&old, &current.settings);
    Ok(current)
}

#[tauri::command(async)]
fn save_tabs(state: State<App>, tabs: SavedTabs) -> Result<(), String> {
    state.saved.store.save_tabs(&tabs).map_err(|error| format!("Couldn’t save tabs: {error}"))
}

#[tauri::command(async)]
fn import_tabby(app: AppHandle, state: State<App>, sync: State<Arc<Service>>) -> Result<Imported, String> {
    let path = tabby_config(&app).ok_or("There is no config folder.")?;
    let yaml = std::fs::read_to_string(&path)
        .map_err(|error| format!("Couldn’t read {}: {error}", path.display()))?;
    let mut old = Settings::default();
    let mut summary = None;
    let saved = state.saved.update(|now| {
        old.clone_from(now);
        let mut settings = now.clone();
        summary = Some(tabby::import(&yaml, &mut settings).map_err(Unsaved)?);
        Ok::<_, Unsaved>(settings)
    });
    let current = saved.map_err(|error| error.0)?;
    sync.changed(&old, &current.settings);
    Ok(Imported { current, summary: summary.ok_or("Nothing was imported.")? })
}

/// Closes for real, after the interface has asked about running programs. With `again` it then opens anew.
#[tauri::command]
fn quit(app: AppHandle, state: State<App>, shares: State<Shares>, agents: State<agent::Agents>, snapshots: State<snapshot::Snapshots>, updates: State<updates::Updates>, again: bool) {
    remember_window(&app, &state.saved.store);
    state.sessions().clear();
    agents.end();
    snapshots.end();
    shares.end();
    if again && let Err(error) = updates.start_again() {
        eprintln!("Couldn’t start again: {error}");
    }
    app.exit(0);
}

#[cfg(target_os = "android")]
fn remember_window(_: &AppHandle, _: &Store) {}

#[cfg(not(target_os = "android"))]
fn remember_window(app: &AppHandle, store: &Store) {
    let Some(window) = app.get_webview_window("main") else { return };
    let mut saved = store.window();
    saved.maximized = window.is_maximized().unwrap_or(false);
    let fullscreen = window.is_fullscreen().unwrap_or(false);
    if !saved.maximized
        && !fullscreen
        && let Ok(window) = window.gtk_window()
    {
        // Not inner_size(): that includes the title bar GTK keeps for a window without
        // one, so the window would grow with every start.
        let (width, height) = gtk::prelude::GtkWindowExt::size(&window);
        saved = Window { width: width.into(), height: height.into(), maximized: false };
    }
    if let Err(error) = store.save_window(&saved) {
        eprintln!("Couldn’t save the window size: {error}");
    }
}

fn setup(app: &mut tauri::App, opened_with: Option<CommandLine>) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "android")]
    ssh::set_home(app.path().app_data_dir()?);
    let directory = app.path().app_config_dir()?;
    let store = Store::new(directory)?;
    let shells = launch::install_shell_integration(&app.path().app_data_dir()?)?;
    let window = store.window();
    app.manage(agent::Agents::default());
    app.manage(snapshot::Snapshots::new(app.path().app_data_dir()?.join("undo")));
    app.manage(ai::Replies::default());
    app.manage(updates::Updates::new());
    app.manage(docker::Follows::default());
    #[cfg(not(target_os = "android"))]
    app.manage(Shares::new());
    #[cfg(target_os = "android")]
    app.manage(Shares::inside(Some(app.path().app_cache_dir()?.into())));
    app.manage(monitor::Monitor::default());
    app.manage(sftp::ServerFiles::default());
    app.manage(listing::Listings::default());
    let saved = Arc::new(Saved::new(store));
    app.manage(sync::commands::start(app.handle(), saved.clone()));
    app.manage(App {
        saved,
        sessions: Mutex::default(),
        shells,
        opened_with: Mutex::new(opened_with),
    });
    #[cfg(not(target_os = "android"))]
    desktop_window(app, window)?;
    // Android has one window, which fills the screen.
    #[cfg(target_os = "android")]
    {
        let _ = window;
        let handle = app.handle().clone();
        WebviewWindowBuilder::new(app, "main", WebviewUrl::default()).build()?.on_window_event(move |event| {
            if let WindowEvent::Focused(true) = event {
                handle.state::<Arc<Service>>().focused();
            }
        });
    }
    Ok(())
}

#[cfg(not(target_os = "android"))]
fn desktop_window(app: &mut tauri::App, window: Window) -> Result<(), Box<dyn std::error::Error>> {
    desktop::keep_caret_still();
    let main = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Terminal")
        .inner_size(window.width, window.height)
        .min_inner_size(400.0, 260.0)
        .maximized(window.maximized)
        .decorations(false)
        .background_color(if desktop::prefers_dark() {
            tauri::window::Color(18, 17, 14, 255)
        } else {
            tauri::window::Color(245, 243, 238, 255)
        })
        // Shown below: the window library replaces the title bar after the window is up,
        // and the first one would stay in its height.
        .visible(false)
        .build()?;
    main.with_webview(|web_view| desktop::ignore_pinch(&web_view.inner()))?;
    main.show()?;
    let handle = app.handle().clone();
    main.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = handle.emit("close-requested", ());
        } else if let WindowEvent::Focused(true) = event {
            handle.state::<Arc<Service>>().focused();
        }
    });
    let handle = app.handle().clone();
    desktop::watch_theme(move |dark| {
        let _ = handle.emit("system-theme", dark);
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> =
        std::env::args_os().map(|arg| arg.to_string_lossy().into_owned()).collect();
    if args.get(1).is_some_and(|arg| arg == "--version") {
        println!("terminal {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| config::home());
    let Some(opened_with) = command_line(&args, cwd.display().to_string()) else {
        println!("{USAGE}");
        std::process::exit(if args[1] == "--help" || args[1] == "-h" { 0 } else { 2 });
    };
    let context = tauri::generate_context!();
    // Wayland gets the program's name as the app's ID. The desktop looks for a launcher
    // entry of that name to find the icon and to group the windows.
    #[cfg(not(target_os = "android"))]
    gtk::glib::set_prgname(Some(&context.config().identifier));
    let builder = tauri::Builder::default();
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(tauri_plugin_barcode_scanner::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init());
    #[cfg(not(target_os = "android"))]
    let builder = builder
        // As a plugin, because those start before GTK, which would end a second process by itself.
        .plugin(tauri::plugin::Builder::<_, ()>::new("single").setup(move |app, _| {
            let handle = app.clone();
            let again = move |(args, cwd): (Vec<String>, String)| {
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
                let _ = handle.emit("opened-again", command_line(&args, cwd).flatten());
            };
            if single::hand_over(&app.config().identifier, &(args, cwd.display().to_string()), again)? {
                std::process::exit(0);
            }
            Ok(())
        }).build());
    let builder = builder
        .setup(|app| setup(app, opened_with))
        .invoke_handler(tauri::generate_handler![
            startup,
            open_session,
            write_session,
            stamp_session,
            write_if_same,
            fill_sudo_password,
            save_sudo_password,
            acknowledge_session,
            resize_session,
            close_session,
            busy_sessions,
            session_directory,
            save_settings,
            save_tabs,
            import_tabby,
            quit,
            ai::has_ai_key,
            ai::save_ai_key,
            ai::list_ai_models,
            ai::start_ai_reply,
            ai::stop_ai_reply,
            docker::docker_state,
            docker::swarm::docker_swarm,
            docker::swarm::docker_tasks,
            docker::swarm::docker_service,
            docker::swarm::docker_node,
            docker::swarm::docker_vault,
            docker::swarm::docker_stack,
            docker::swarm::docker_remove_stack,
            docker::follow_service,
            docker::docker_act,
            docker::docker_logs,
            docker::docker_usage,
            monitor::system_sample,
            monitor::end_process,
            sftp::keep_server_files,
            sftp::find_server_files,
            sftp::read_server_file,
            sftp::read_server_pdf,
            sftp::write_server_file,
            sftp::stop_server_reads,
            sftp::read_server_picture,
            listing::list_files,
            listing::stop_listing,
            monitor::details::process_details,
            monitor::sensors::machine_sensors,
            monitor::services::service_list,
            monitor::services::service_report,
            monitor::services::service_act,
            zellij::zellij_state,
            zellij::zellij_act,
            zellij::zellij_detail,
            ports::open_port,
            share::keep_server,
            docker::follow_docker,
            docker::unfollow_docker,
            desktop::monospace_fonts,
            desktop::read_clipboard,
            desktop::write_clipboard,
            desktop::open_link,
            desktop::choose_folder,
            agent::start_agent,
            agent::write_agent,
            agent::close_agent,
            agent::find_folder,
            agent::left_over,
            agent::end_left,
            snapshot::start_undo,
            snapshot::take_picture,
            snapshot::picture_changes,
            snapshot::undo_file,
            snapshot::end_undo,
            desktop::double_click_time,
            find_files,
            read_file,
            read_pdf,
            write_file,
            fetch_picture,
            theme_files::import_theme,
            theme_files::export_theme,
            sync::commands::sync_status,
            sync::commands::sync_now,
            sync::commands::sync_connect,
            sync::commands::sync_connect_with_code,
            sync::commands::sync_connect_again,
            sync::commands::sync_made_passphrase,
            sync::commands::sync_unlock,
            sync::commands::sync_confirm,
            sync::commands::sync_cancel,
            sync::commands::sync_replace_token,
            sync::commands::sync_change_passphrase,
            sync::commands::sync_setup_code,
            sync::commands::sync_turn_off,
            sync::commands::sync_start_over,
            sync::commands::sync_choose_keys,
            sync::commands::sync_choose_key,
            sync::commands::sync_choose_ai_key,
            sync::commands::sync_local_keys,
            sync::commands::sync_bucket_keys,
            sync::commands::sync_save_key,
            about::about,
            about::open_settings_folder,
            updates::check_update,
            updates::install_update,
        ]);
    if let Err(error) = builder.run(context) {
        eprintln!("Terminal couldn’t start: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_is_taken_as_it_is_and_unknown_options_are_refused() {
        let read = |words: &[&str]| {
            let args: Vec<_> = ["terminal"].iter().chain(words).map(|word| word.to_string()).collect();
            command_line(&args, config::home().display().to_string()).map(|line| line.map(|line| line.command))
        };
        assert_eq!(read(&[]), Some(None));
        assert_eq!(read(&["-e"]), Some(None));
        for start in [&["sh", "-c", "a b"][..], &["-e", "sh", "-c", "a b"], &["--", "sh", "-c", "a b"]] {
            assert_eq!(read(start), Some(Some(Some(vec!["sh".into(), "-c".into(), "a b".into()]))));
        }
        assert_eq!(read(&["--wrong"]), None);
    }

    #[test]
    fn a_profile_or_another_folder_can_be_asked_for() {
        let read = |words: &[&str]| {
            let args: Vec<_> = ["terminal"].iter().chain(words).map(|word| word.to_string()).collect();
            command_line(&args, "/work".into())
        };
        let line = |profile: Option<&str>| CommandLine { command: None, profile: profile.map(Into::into), cwd: "/work".into() };
        assert_eq!(read(&["--profile", "tabby:a b"]), Some(Some(line(Some("tabby:a b")))));
        assert_eq!(read(&["--profile"]), None);
        assert_eq!(read(&["--profile", "a", "b"]), None);
        assert_eq!(read(&[]), Some(Some(line(None))));
    }
}
