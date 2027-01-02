//! The window, and what it and the interface ask of each other. The work itself is in `crates/backend`.

mod about;
mod commands;
#[cfg_attr(target_os = "android", path = "desktop_android.rs")]
mod desktop;
#[cfg(not(target_os = "android"))]
mod single;
mod sync;
mod theme_files;

use std::path::PathBuf;
use std::sync::Arc;

use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
#[cfg(not(target_os = "android"))]
use tauri::Emitter;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use terminal_backend::config::{self, Current, SavedTabs, Settings, Window};
use terminal_backend::pane::{PaneSize, Said, SessionRequest};
use terminal_backend::session::Stamp;
use terminal_backend::start::{CommandLine, Imported, Startup, USAGE, command_line};
use terminal_backend::{Backend, Folders, files, pane};

/// First byte of every message on a session's channel.
const DATA: u8 = 0;
const EVENT: u8 = 1;

type Shared<'a> = State<'a, Arc<Backend>>;

#[tauri::command]
fn startup(backend: Shared) -> Startup {
    backend.startup(desktop::prefers_dark())
}

#[tauri::command(async)]
fn open_session(backend: Shared, request: SessionRequest, channel: Channel<InvokeResponseBody>) -> Result<(), String> {
    pane::open_session(&backend, request, move |said| {
        let message = match said {
            Said::Data(mut data) => {
                data.insert(0, DATA);
                data
            }
            Said::Event(event) => {
                let mut message = vec![EVENT];
                if serde_json::to_writer(&mut message, &event).is_err() {
                    return false;
                }
                message
            }
        };
        channel.send(InvokeResponseBody::Raw(message)).is_ok()
    })
}

/// Which of the names in a pane's output are files here, from the folder its shell is in.
#[tauri::command(async)]
fn find_files(backend: Shared, pane: &str, folder: Option<PathBuf>, paths: Vec<String>) -> Vec<Option<String>> {
    backend.find_files(pane, folder, &paths)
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
fn write_session(backend: Shared, request: Request) -> Result<(), String> {
    let pane = request.headers().get("pane").and_then(|pane| pane.to_str().ok());
    let (Some(pane), InvokeBody::Raw(data)) = (pane, request.body()) else {
        return Err("Malformed input request.".into());
    };
    backend.write(pane, data, request.headers().contains_key("reply"))
}

#[tauri::command]
fn stamp_session(backend: Shared, pane: &str) -> Option<Stamp> {
    backend.stamp(pane)
}

#[tauri::command]
fn write_if_same(backend: Shared, pane: &str, text: &str, stamp: Option<Stamp>) -> bool {
    backend.write_if_same(pane, text, stamp.as_ref())
}

#[tauri::command(async)]
fn fill_sudo_password(backend: Shared, pane: &str, number: u32) -> Result<bool, String> {
    backend.fill_sudo_password(pane, number)
}

#[tauri::command(async)]
fn save_sudo_password(backend: Shared, pane: &str, number: u32, password: String) -> Result<bool, String> {
    backend.save_sudo_password(pane, number, password)
}

#[tauri::command]
fn acknowledge_session(backend: Shared, pane: &str, bytes: usize) {
    backend.acknowledge(pane, bytes);
}

#[tauri::command]
fn resize_session(backend: Shared, pane: &str, size: PaneSize) -> Result<(), String> {
    backend.resize(pane, size.into())
}

#[tauri::command]
fn close_session(backend: Shared, pane: &str) {
    backend.close(pane);
}

#[tauri::command]
fn busy_sessions(backend: Shared, panes: Vec<String>) -> Vec<(String, String)> {
    backend.busy(panes)
}

#[tauri::command]
fn session_directory(backend: Shared, pane: &str) -> Option<String> {
    backend.directory(pane)
}

#[tauri::command(async)]
fn save_settings(backend: Shared, before: Settings, after: Settings) -> Result<Current, String> {
    backend.save_settings(&before, &after)
}

#[tauri::command(async)]
fn save_tabs(backend: Shared, tabs: SavedTabs) -> Result<(), String> {
    backend.save_tabs(&tabs)
}

#[tauri::command(async)]
fn import_tabby(backend: Shared) -> Result<Imported, String> {
    backend.import_tabby()
}

/// Closes for real, after the interface has asked about running programs. With `again` it then opens anew.
#[tauri::command]
fn quit(app: AppHandle, backend: Shared, again: bool) {
    backend.quit(&window_now(&app, backend.window()), again);
    app.exit(0);
}

#[cfg(target_os = "android")]
fn window_now(_: &AppHandle, saved: Window) -> Window {
    saved
}

/// The window's size, or the last one it had before it was made to fill the screen.
#[cfg(not(target_os = "android"))]
fn window_now(app: &AppHandle, mut saved: Window) -> Window {
    let Some(window) = app.get_webview_window("main") else { return saved };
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
    saved
}

fn setup(app: &mut tauri::App, opened_with: Option<CommandLine>) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "android")]
    terminal_backend::ssh::set_home(app.path().app_data_dir()?);
    let folders = Folders {
        config: app.path().app_config_dir()?,
        data: app.path().app_data_dir()?,
        #[cfg(not(target_os = "android"))]
        sockets: None,
        #[cfg(target_os = "android")]
        sockets: Some(app.path().app_cache_dir()?),
        others: app.path().config_dir().ok(),
    };
    let backend = Backend::new(folders, opened_with, sync::tell(app.handle()))?;
    let window = backend.window();
    app.manage(Arc::new(backend));
    #[cfg(not(target_os = "android"))]
    desktop_window(app, window)?;
    // Android has one window, which fills the screen.
    #[cfg(target_os = "android")]
    {
        let _ = window;
        let handle = app.handle().clone();
        WebviewWindowBuilder::new(app, "main", WebviewUrl::default()).build()?.on_window_event(move |event| {
            if let WindowEvent::Focused(true) = event {
                handle.state::<Arc<Backend>>().sync.focused();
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
            handle.state::<Arc<Backend>>().sync.focused();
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
            commands::has_ai_key,
            commands::save_ai_key,
            commands::list_ai_models,
            commands::start_ai_reply,
            commands::stop_ai_reply,
            commands::docker_state,
            commands::docker_swarm,
            commands::docker_tasks,
            commands::docker_service,
            commands::docker_node,
            commands::docker_vault,
            commands::docker_stack,
            commands::docker_remove_stack,
            commands::follow_service,
            commands::docker_act,
            commands::docker_logs,
            commands::docker_usage,
            commands::system_sample,
            commands::end_process,
            commands::keep_server_files,
            commands::find_server_files,
            commands::read_server_file,
            commands::read_server_pdf,
            commands::write_server_file,
            commands::stop_server_reads,
            commands::read_server_picture,
            commands::list_files,
            commands::stop_listing,
            commands::process_details,
            commands::machine_sensors,
            commands::service_list,
            commands::service_report,
            commands::service_act,
            commands::zellij_state,
            commands::zellij_act,
            commands::zellij_detail,
            commands::open_port,
            commands::keep_server,
            commands::follow_docker,
            commands::unfollow_docker,
            desktop::monospace_fonts,
            desktop::read_clipboard,
            desktop::write_clipboard,
            desktop::open_link,
            desktop::choose_folder,
            commands::start_agent,
            commands::write_agent,
            commands::close_agent,
            commands::find_folder,
            commands::left_over,
            commands::end_left,
            commands::start_undo,
            commands::take_picture,
            commands::picture_changes,
            commands::undo_file,
            commands::end_undo,
            desktop::double_click_time,
            find_files,
            read_file,
            read_pdf,
            write_file,
            fetch_picture,
            theme_files::import_theme,
            theme_files::export_theme,
            sync::sync_status,
            sync::sync_now,
            sync::sync_connect,
            sync::sync_connect_with_code,
            sync::sync_connect_again,
            sync::sync_made_passphrase,
            sync::sync_unlock,
            sync::sync_confirm,
            sync::sync_cancel,
            sync::sync_replace_token,
            sync::sync_change_passphrase,
            sync::sync_setup_code,
            sync::sync_turn_off,
            sync::sync_start_over,
            sync::sync_choose_keys,
            sync::sync_choose_key,
            sync::sync_choose_ai_key,
            sync::sync_local_keys,
            sync::sync_bucket_keys,
            sync::sync_save_key,
            about::about,
            about::open_settings_folder,
            commands::check_update,
            commands::install_update,
        ]);
    if let Err(error) = builder.run(context) {
        eprintln!("Terminal couldn’t start: {error}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_backend_says_the_version_of_this_app() {
        assert_eq!(terminal_backend::VERSION, env!("CARGO_PKG_VERSION"));
    }
}
