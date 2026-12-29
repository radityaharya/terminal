//! What the desktop provides: fonts, the clipboard, links and the colour preference.

use std::cell::{Cell, RefCell};
use std::rc::Rc;

use gtk::gio::prelude::*;
use gtk::glib::Variant;
use gtk::pango::prelude::*;
use gtk::prelude::*;
use gtk::{Clipboard, FileChooserAction, FileChooserNative, ResponseType, gdk, gio, glib};
use tauri::{AppHandle, WebviewWindow};
use tokio::sync::oneshot;

const PORTAL: &str = "org.freedesktop.portal.Desktop";
const PORTAL_PATH: &str = "/org/freedesktop/portal/desktop";
const PORTAL_SETTINGS: &str = "org.freedesktop.portal.Settings";
const APPEARANCE: &str = "org.freedesktop.appearance";
const COLOR_SCHEME: &str = "color-scheme";
const PORTAL_TIMEOUT_MS: i32 = 400;

fn is_dark(value: &Variant) -> Option<bool> {
    let mut value = value.clone();
    while value.is_type(glib::VariantTy::VARIANT) {
        value = value.as_variant()?;
    }
    match value.get::<u32>()? {
        1 => Some(true),
        2 => Some(false),
        _ => None,
    }
}

/// Dark unless the desktop asks for light, or has no preference to give.
pub fn prefers_dark() -> bool {
    let ask = || {
        let bus = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE).ok()?;
        let reply = bus.call_sync(
            Some(PORTAL),
            PORTAL_PATH,
            PORTAL_SETTINGS,
            "Read",
            Some(&(APPEARANCE, COLOR_SCHEME).to_variant()),
            None,
            gio::DBusCallFlags::NONE,
            PORTAL_TIMEOUT_MS,
            gio::Cancellable::NONE,
        );
        is_dark(&reply.ok()?.child_value(0))
    };
    ask().unwrap_or(true)
}

pub fn watch_theme(changed: impl Fn(bool) + 'static) {
    let Ok(bus) = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE) else { return };
    // The subscription lasts as long as the app.
    #[allow(deprecated)]
    bus.signal_subscribe(
        Some(PORTAL),
        Some(PORTAL_SETTINGS),
        Some("SettingChanged"),
        Some(PORTAL_PATH),
        Some(APPEARANCE),
        gio::DBusSignalFlags::NONE,
        move |_, _, _, _, _, parameters| {
            if parameters.child_value(1).str() == Some(COLOR_SCHEME)
                && let Some(dark) = is_dark(&parameters.child_value(2))
            {
                changed(dark);
            }
        },
    );
}

/// The focused terminal holds an invisible text caret, and each of its blinks would make
/// the web view compose the whole window. Switching blinking off is worse: the web view
/// then wakes with every screen refresh. So the caret gets a very long blink instead.
pub fn keep_caret_still() {
    const ONE_DAY_MS: i32 = 24 * 60 * 60 * 1000;
    if let Some(settings) = gtk::Settings::default() {
        settings.set_gtk_cursor_blink_time(ONE_DAY_MS);
    }
}

/// A pinch on the touchpad would enlarge the whole window like a web page.
pub fn ignore_pinch(web_view: &impl IsA<gtk::Widget>) {
    web_view.connect_event(|_, event| {
        if event.event_type() == gdk::EventType::TouchpadPinch {
            glib::Propagation::Stop
        } else {
            glib::Propagation::Proceed
        }
    });
}

/// Runs on GTK's thread and waits for the answer without blocking it.
pub async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    run: impl FnOnce(oneshot::Sender<T>) + Send + 'static,
) -> Result<T, String> {
    let (sender, receiver) = oneshot::channel();
    app.run_on_main_thread(move || run(sender)).map_err(|error| error.to_string())?;
    receiver.await.map_err(|_| "The desktop didn’t answer.".into())
}

/// None means the user changed their mind.
#[tauri::command]
pub async fn choose_folder(app: AppHandle, window: WebviewWindow, start: String) -> Result<Option<String>, String> {
    on_main(&app, move |sender| {
        let parent = window.gtk_window().ok();
        let dialog = FileChooserNative::new(Some("Choose a folder"), parent.as_ref(), FileChooserAction::SelectFolder, Some("Choose"), Some("Cancel"));
        dialog.set_modal(true);
        dialog.set_current_folder(start);
        // Nothing else holds the dialog, so it holds itself until it is answered.
        let held = Rc::new(RefCell::new(Some(dialog.clone())));
        let sender = Cell::new(Some(sender));
        dialog.connect_response(move |dialog, response| {
            let path = (response == ResponseType::Accept).then(|| dialog.filename()).flatten();
            if let Some(sender) = sender.take() {
                let _ = sender.send(path.map(|path| path.display().to_string()));
            }
            held.take();
        });
        dialog.show();
    })
    .await
}

#[tauri::command]
pub async fn monospace_fonts(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Vec<String>, String> {
    on_main(&app, move |sender| {
        let families = window.gtk_window().map(|window| window.pango_context().list_families());
        let mut names: Vec<_> = families
            .into_iter()
            .flatten()
            .filter(|family| family.is_monospace())
            .map(|family| family.name().to_string())
            .collect();
        names.sort_by_key(|name| name.to_lowercase());
        names.dedup();
        let _ = sender.send(names);
    })
    .await
}

#[tauri::command]
pub async fn read_clipboard(app: AppHandle) -> Result<String, String> {
    on_main(&app, |sender| {
        Clipboard::get(&gdk::SELECTION_CLIPBOARD).request_text(move |_, text| {
            let _ = sender.send(text.unwrap_or_default().to_string());
        });
    })
    .await
}

#[tauri::command]
pub async fn write_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    on_main(&app, move |sender| {
        Clipboard::get(&gdk::SELECTION_CLIPBOARD).set_text(&text);
        let _ = sender.send(());
    })
    .await
}

/// Links come from program output, so only kinds that open in a browser or a
/// mail app are passed on.
fn may_open(url: &str) -> bool {
    let scheme = glib::Uri::peek_scheme(url).unwrap_or_default();
    matches!(scheme.as_str(), "http" | "https" | "mailto" | "ftp")
}

/// Within this many milliseconds, a second click makes a double click.
#[tauri::command]
pub async fn double_click_time(app: AppHandle) -> Result<u32, String> {
    on_main(&app, |sender| {
        let time = gtk::Settings::default().map_or(400, |settings| settings.gtk_double_click_time());
        let _ = sender.send(time.max(0) as u32);
    })
    .await
}

#[tauri::command]
pub async fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !may_open(&url) {
        return Err("Only web and mail links can be opened.".into());
    }
    on_main(&app, move |sender| {
        let opened = gio::AppInfo::launch_default_for_uri(&url, gio::AppLaunchContext::NONE);
        let _ = sender.send(opened.map_err(|error| format!("Couldn’t open the link: {error}")));
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_web_and_mail_links_open() {
        assert!(may_open("https://example.com/a?b=c"));
        assert!(may_open("mailto:someone@example.com"));
        for url in ["file:///etc/passwd", "javascript:alert(1)", "ssh://host", "no scheme", ""] {
            assert!(!may_open(url), "{url}");
        }
    }

    #[test]
    fn reads_the_portal_preference_through_nested_variants() {
        let nested = |value: u32| value.to_variant().to_variant().to_variant();
        assert_eq!(is_dark(&nested(1)), Some(true));
        assert_eq!(is_dark(&nested(2)), Some(false));
        assert_eq!(is_dark(&nested(0)), None);
    }
}
