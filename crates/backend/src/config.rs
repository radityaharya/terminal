//! What the app saves: settings with profiles, and the window with its tabs.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::Mutex;

use serde::de::DeserializeOwned;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use ts_rs::TS;

use crate::guard;
use crate::sync::state::State;
use crate::theme::{DEFAULT_THEME, Theme};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Appearance {
    System,
    Light,
    Dark,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum TabLayout {
    Top,
    Left,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum CursorStyle {
    Bar,
    Block,
    Underline,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum RightClick {
    Paste,
    Menu,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ProfileIcon {
    Terminal,
    Server,
    Key,
    Monitor,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Jump {
    /// A saved ssh profile, with its own user, port, keys and jump hosts.
    Profile { id: String },
    Address {
        host: String,
        user: String,
        port: Option<u16>,
        #[serde(default)]
        identity_files: Vec<String>,
    },
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Target {
    Local {
        /// The login shell when empty.
        program: String,
        args: Vec<String>,
        cwd: String,
    },
    Ssh {
        /// A host name or an alias from ~/.ssh/config.
        host: String,
        user: String,
        port: Option<u16>,
        identity_files: Vec<String>,
        /// Servers to go through, nearest first.
        #[serde(default)]
        jumps: Vec<Jump>,
    },
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub group: String,
    pub icon: ProfileIcon,
    /// `#rrggbb`, or empty for none.
    pub color: String,
    /// Keep the profile's name as the title, whatever the program sends.
    pub fixed_title: bool,
    pub target: Target,
}

/// More than anyone needs, and few enough to keep the command line short.
pub const MOST_HOPS: usize = 8;

#[derive(Debug, PartialEq)]
pub struct Hop<'a> {
    pub host: &'a str,
    pub user: &'a str,
    pub port: Option<u16>,
    pub identity_files: &'a [String],
}

/// Every server on the way, nearest first. A profile used as a jump host brings
/// its own jump hosts along; one that is already on the way is not repeated.
pub fn route<'a>(
    jumps: &'a [Jump],
    profiles: &'a [Profile],
    target: Option<&Target>,
) -> Result<Vec<Hop<'a>>, String> {
    fn visit<'a>(
        jumps: &'a [Jump],
        profiles: &'a [Profile],
        open: &mut Vec<&'a str>,
        hops: &mut Vec<Hop<'a>>,
    ) -> Result<(), String> {
        for jump in jumps {
            let hop = match jump {
                Jump::Address { host, user, port, identity_files } => {
                    Hop { host, user, port: *port, identity_files }
                }
                Jump::Profile { id } => {
                    let profile = profiles.iter().find(|profile| profile.id == *id);
                    let profile = profile.ok_or("A jump host in this profile was deleted.")?;
                    let name = &profile.name;
                    let Target::Ssh { host, user, port, identity_files, jumps } = &profile.target
                    else {
                        return Err(format!("{name} isn’t an SSH profile, so it can’t be a jump host."));
                    };
                    if open.contains(&id.as_str()) {
                        return Err(format!("The jump hosts go in a circle through {name}."));
                    }
                    open.push(id);
                    visit(jumps, profiles, open, hops)?;
                    open.pop();
                    Hop { host, user, port: *port, identity_files }
                }
            };
            if !hops.contains(&hop) {
                hops.push(hop);
            }
            if hops.len() > MOST_HOPS {
                return Err(format!("More than {MOST_HOPS} jump hosts aren’t supported."));
            }
        }
        Ok(())
    }
    let own = profiles.iter().find(|profile| Some(&profile.target) == target);
    let mut open: Vec<_> = own.map(|profile| profile.id.as_str()).into_iter().collect();
    let mut hops = Vec::new();
    visit(jumps, profiles, &mut open, &mut hops)?;
    Ok(hops)
}

pub fn base(url: &str) -> Result<Url, String> {
    let url = Url::parse(url.trim()).map_err(|_| "The server address isn’t a valid URL.")?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err("The server address must start with http:// or https://.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Put the key in its own field, not in the address.".into());
    }
    Ok(url)
}

/// The model server for the AI sidebar. Its key is only in the system keyring.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "bindings.ts")]
pub struct AiSettings {
    /// Up to and including `/v1`. Empty until the user sets it.
    pub base_url: String,
    pub model: String,
    /// The effort chosen for each model; models without one use their own default.
    pub efforts: BTreeMap<String, String>,
    pub favourites: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "bindings.ts")]
pub struct Settings {
    pub appearance: Appearance,
    /// The id of the theme in use.
    pub theme: String,
    /// The user's own. The default theme is built in and never in here.
    pub themes: Vec<Theme>,
    pub font_family: String,
    pub font_size: f32,
    pub font_weight: u16,
    pub font_weight_bold: u16,
    /// Extra pixels in each row.
    pub line_padding: u16,
    pub ligatures: bool,
    pub minimum_contrast: f32,
    pub cursor_style: CursorStyle,
    pub cursor_blink: bool,
    pub copy_on_select: bool,
    pub right_click: RightClick,
    pub scrollback_lines: u32,
    pub restore_tabs: bool,
    /// Whether to look for a newer release. Of this computer alone, as is the next one.
    pub check_updates: bool,
    /// The version whose card the user has put away.
    pub update_seen: String,
    pub tab_layout: TabLayout,
    /// Whether the sidebar shows when tabs are on the left.
    pub sidebar: bool,
    /// In pixels, as the user dragged them. A smaller window shows less, but keeps these.
    pub tab_width: u16,
    pub sidebar_width: u16,
    pub tool_width: u16,
    /// Whether each side tool was last left narrow, wide or filling the window. Of this computer alone.
    #[serde(deserialize_with = "tool_sizes")]
    pub tool_sizes: BTreeMap<String, ToolSize>,
    /// Only the actions the user changed; the rest keep the app's defaults.
    /// Keys pressed one after the other are separated by spaces.
    pub shortcuts: BTreeMap<String, Vec<String>>,
    pub profiles: Vec<Profile>,
    pub ai: AiSettings,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ToolSize {
    Narrow,
    Wide,
    Full,
}

/// What can't be read is forgotten, and doesn't cost the rest of the file.
fn tool_sizes<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<BTreeMap<String, ToolSize>, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    let entries = value.as_object().into_iter().flatten();
    Ok(entries.filter_map(|(tool, size)| Some((tool.clone(), ToolSize::deserialize(size).ok()?))).collect())
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            appearance: Appearance::System,
            theme: DEFAULT_THEME.into(),
            themes: Vec::new(),
            font_family: "JetBrainsMono Nerd Font".into(),
            font_size: 13.0,
            font_weight: 500,
            font_weight_bold: 700,
            line_padding: 3,
            ligatures: true,
            minimum_contrast: 3.0,
            cursor_style: CursorStyle::Bar,
            cursor_blink: true,
            copy_on_select: true,
            right_click: RightClick::Paste,
            scrollback_lines: 50_000,
            restore_tabs: true,
            check_updates: true,
            update_seen: String::new(),
            tab_layout: TabLayout::Top,
            sidebar: true,
            tab_width: 192,
            sidebar_width: 224,
            tool_width: 352,
            tool_sizes: BTreeMap::new(),
            shortcuts: BTreeMap::new(),
            profiles: Vec::new(),
            ai: AiSettings::default(),
        }
    }
}

impl Settings {
    /// Keeps hand-edited or imported values inside what the app can draw.
    pub fn sanitize(&mut self) {
        let defaults = Self::default();
        let finite = |value: f32, fallback: f32| if value.is_finite() { value } else { fallback };
        self.font_size = finite(self.font_size, defaults.font_size).clamp(6.0, 48.0);
        self.minimum_contrast =
            finite(self.minimum_contrast, defaults.minimum_contrast).clamp(1.0, 21.0);
        self.font_weight = self.font_weight.clamp(100, 900);
        self.font_weight_bold = self.font_weight_bold.clamp(100, 900);
        self.line_padding = self.line_padding.min(24);
        self.tab_width = self.tab_width.clamp(96, 400);
        self.sidebar_width = self.sidebar_width.clamp(180, 480);
        self.tool_width = self.tool_width.clamp(320, 4000);
        self.scrollback_lines = self.scrollback_lines.min(200_000);
        let mut ids = HashSet::from([DEFAULT_THEME.to_string()]);
        self.themes.retain(|theme| theme.is_valid() && ids.insert(theme.id.clone()));
        if !ids.contains(&self.theme) {
            self.theme = defaults.theme;
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Direction {
    /// Side by side.
    Row,
    /// One above the other.
    Column,
}

/// A file that was open in a pane. Never its contents.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SavedFile {
    pub path: String,
    /// The server it is on, by name, and null on this computer. Kept so that it is never looked for on another machine.
    pub server: Option<String>,
    pub profile: Option<String>,
    pub way: Option<String>,
    pub line: u32,
    pub column: u32,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SavedFiles {
    pub open: Vec<SavedFile>,
    pub active: usize,
}

/// The session a pane was attached to, to attach to it again. Never what was in it.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SavedSession {
    pub name: String,
    /// Where Zellij was on that machine.
    pub program: String,
}

/// What can't be read leaves that pane a plain terminal.
fn saved_session<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<SavedSession>, D::Error> {
    Ok(serde_json::from_value(serde_json::Value::deserialize(deserializer)?).ok())
}

/// What can't be read leaves that one pane empty, and every other pane as it was.
fn saved_files<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<SavedFiles>, D::Error> {
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok((!value.is_null()).then(|| serde_json::from_value(value).unwrap_or_default()))
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum SavedPane {
    Pane {
        profile: Option<String>,
        cwd: Option<String>,
        /// Where the profile led when the user last started it.
        #[serde(default)]
        way: Option<String>,
        /// Only on a pane that shows files; its other fields are then those of the file in front.
        #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "saved_files")]
        #[ts(optional)]
        files: Option<SavedFiles>,
        /// Only on a pane that was attached to a Zellij session.
        #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "saved_session")]
        #[ts(optional)]
        zellij: Option<SavedSession>,
    },
    Split { direction: Direction, ratio: f64, first: Box<SavedPane>, second: Box<SavedPane> },
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SavedTab {
    /// Only when the user renamed the tab.
    pub name: Option<String>,
    pub root: SavedPane,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, export_to = "bindings.ts")]
pub struct SavedTabs {
    pub tabs: Vec<SavedTab>,
    pub active: usize,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Window {
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

impl Default for Window {
    fn default() -> Self {
        Self { width: 1100.0, height: 700.0, maximized: false }
    }
}

/// The app's own directory. Everything in it is readable by the user only.
pub struct Store {
    directory: PathBuf,
}

const SETTINGS: &str = "settings.json";
const TABS: &str = "tabs.json";
const WINDOW: &str = "window.json";
const SYNC: &str = "sync.json";
const SYNC_BROKEN: &str = "sync.broken.json";

pub struct Loaded<T> {
    pub value: T,
    pub first_run: bool,
    /// Where an unreadable file was moved, so nothing is lost.
    pub set_aside: Option<PathBuf>,
    /// False when these are defaults, because there was no file or it couldn't be read.
    pub found: bool,
}

impl Store {
    pub fn new(directory: PathBuf) -> io::Result<Self> {
        fs::create_dir_all(&directory)?;
        Ok(Self { directory })
    }

    pub fn settings(&self) -> Loaded<Settings> {
        let mut loaded: Loaded<Settings> = self.read(SETTINGS);
        loaded.value.sanitize();
        loaded
    }

    pub fn save_settings(&self, settings: &Settings) -> io::Result<()> {
        self.write(SETTINGS, settings)
    }

    pub fn tabs(&self) -> SavedTabs {
        self.read(TABS).value
    }

    pub fn save_tabs(&self, tabs: &SavedTabs) -> io::Result<()> {
        self.write(TABS, tabs)
    }

    pub fn window(&self) -> Window {
        self.read(WINDOW).value
    }

    #[cfg_attr(target_os = "android", allow(dead_code))]
    pub fn save_window(&self, window: &Window) -> io::Result<()> {
        self.write(WINDOW, window)
    }

    /// The records and times of the last sync. The settings themselves stay in their own file.
    pub fn sync(&self) -> Loaded<State> {
        self.read(SYNC)
    }

    pub fn save_sync(&self, state: &State) -> io::Result<()> {
        self.write(SYNC, state)
    }

    pub fn forget_sync(&self) -> io::Result<()> {
        for name in [SYNC, SYNC_BROKEN] {
            match fs::remove_file(self.directory.join(name)) {
                Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
                _ => {}
            }
        }
        Ok(())
    }

    /// Whether there was a sync state that couldn't be read, now or at an earlier start.
    pub fn sync_was_broken(&self) -> bool {
        self.directory.join(SYNC_BROKEN).exists()
    }

    pub fn forget_broken_sync(&self) {
        let _ = fs::remove_file(self.directory.join(SYNC_BROKEN));
    }

    fn read<T: DeserializeOwned + Default>(&self, name: &str) -> Loaded<T> {
        let path = self.directory.join(name);
        let fallback = |first_run, set_aside| Loaded { value: T::default(), first_run, set_aside, found: false };
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) => return fallback(error.kind() == io::ErrorKind::NotFound, None),
        };
        match serde_json::from_slice(&bytes) {
            Ok(value) => Loaded { value, first_run: false, set_aside: None, found: true },
            Err(_) => {
                let aside = path.with_extension("broken.json");
                let moved = fs::rename(&path, &aside).is_ok();
                fallback(false, moved.then_some(aside))
            }
        }
    }

    /// Replaces the file in one step, so a crash leaves the old or the new one.
    fn write(&self, name: &str, value: &impl Serialize) -> io::Result<()> {
        let mut file = NamedTempFile::new_in(&self.directory)?;
        serde_json::to_writer_pretty(&mut file, value)?;
        file.write_all(b"\n")?;
        file.as_file().sync_all()?;
        file.persist(self.directory.join(name))?;
        Ok(())
    }
}

/// The settings, and how often they changed since the start, so an older copy is never taken for a newer one.
#[derive(Clone, Debug, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Current {
    pub revision: u32,
    pub settings: Settings,
}

/// The settings in use. The interface, imports and sync all change them through here.
pub struct Saved {
    pub store: Store,
    current: Mutex<Current>,
}

impl Saved {
    pub fn new(store: Store) -> Self {
        Self { store, current: Mutex::default() }
    }

    pub fn load(&self) -> (Current, Loaded<Settings>) {
        let loaded = self.store.settings();
        let mut current = guard(&self.current);
        *current = Current { revision: current.revision + 1, settings: loaded.value.clone() };
        (current.clone(), loaded)
    }

    pub fn settings(&self) -> Settings {
        guard(&self.current).settings.clone()
    }

    /// Changes them in one step, on disk first.
    pub fn update<E: From<io::Error>>(&self, change: impl FnOnce(&Settings) -> Result<Settings, E>) -> Result<Current, E> {
        let mut current = guard(&self.current);
        let mut settings = change(&current.settings)?;
        settings.sanitize();
        if settings != current.settings {
            self.store.save_settings(&settings)?;
            *current = Current { revision: current.revision + 1, settings };
        }
        Ok(current.clone())
    }
}

pub use terminal_ssh::{expand_home, home};

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn store() -> (tempfile::TempDir, Store) {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::new(directory.path().join("app")).unwrap();
        (directory, store)
    }

    #[test]
    fn settings_survive_a_round_trip_and_stay_private() {
        let (_directory, store) = store();
        assert!(store.settings().first_run);
        let mut settings = Settings { font_size: 15.5, ..Settings::default() };
        settings.shortcuts.insert("newTab".into(), vec!["Ctrl+T".into()]);
        store.save_settings(&settings).unwrap();
        let loaded = store.settings();
        assert_eq!(loaded.value, settings);
        assert!(!loaded.first_run);
        let mode = fs::metadata(store.directory.join(SETTINGS)).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
    }

    #[test]
    fn a_missing_field_takes_its_default() {
        let (_directory, store) = store();
        fs::write(store.directory.join(SETTINGS), r#"{"fontSize": 20}"#).unwrap();
        let settings = store.settings().value;
        assert_eq!(settings.font_size, 20.0);
        assert_eq!(settings.scrollback_lines, Settings::default().scrollback_lines);
    }

    #[test]
    fn widths_are_kept_inside_their_limits_and_no_older_file_needs_them() {
        let (_directory, store) = store();
        let widths = |text: &str| {
            fs::write(store.directory.join(SETTINGS), text).unwrap();
            let loaded = store.settings();
            assert!(loaded.set_aside.is_none());
            (loaded.value.tab_width, loaded.value.sidebar_width, loaded.value.tool_width)
        };
        assert_eq!(widths(r#"{"fontSize": 20}"#), (192, 224, 352));
        assert_eq!(widths(r#"{"tabWidth": 300, "sidebarWidth": 400, "toolWidth": 700}"#), (300, 400, 700));
        assert_eq!(widths(r#"{"tabWidth": 1, "sidebarWidth": 9000, "toolWidth": 1}"#), (96, 480, 320));
        // As the version before these widths would read a file that has them.
        assert_eq!(widths(r#"{"somethingNewer": 5}"#), (192, 224, 352));
    }

    #[test]
    fn a_broken_tool_size_is_forgotten_and_nothing_else() {
        let (_directory, store) = store();
        let sizes = |text: &str| {
            fs::write(store.directory.join(SETTINGS), text).unwrap();
            let loaded = store.settings();
            assert!(loaded.set_aside.is_none());
            assert_eq!(loaded.value.font_size, 20.0);
            loaded.value.tool_sizes.into_iter().collect::<Vec<_>>()
        };
        assert_eq!(sizes(r#"{"fontSize": 20}"#), []);
        assert_eq!(sizes(r#"{"fontSize": 20, "toolSizes": {"ai": "full", "docker": "huge", "monitor": 3}}"#), [("ai".to_string(), ToolSize::Full)]);
        assert_eq!(sizes(r#"{"fontSize": 20, "toolSizes": "wide"}"#), []);
    }

    #[test]
    fn an_unreadable_file_is_kept_aside() {
        let (_directory, store) = store();
        fs::write(store.directory.join(SETTINGS), "{ not json").unwrap();
        let loaded = store.settings();
        assert_eq!(loaded.value, Settings::default());
        assert_eq!(fs::read_to_string(loaded.set_aside.unwrap()).unwrap(), "{ not json");
    }

    #[test]
    fn sanitize_repairs_values_that_cannot_be_drawn() {
        let mut settings = Settings {
            font_size: f32::NAN,
            theme: "gone".into(),
            ..Settings::default()
        };
        let own = Theme { id: "own".into(), ..Theme::default_theme() };
        let mut unsafe_one = Theme { id: "unsafe".into(), ..own.clone() };
        unsafe_one.dark.interface.panel = "url(https://example.test)".into();
        settings.themes = vec![own.clone(), own.clone(), Theme::default_theme(), unsafe_one];
        settings.sanitize();
        assert_eq!(settings.font_size, 13.0);
        assert_eq!(settings.theme, DEFAULT_THEME);
        assert_eq!(settings.themes, [own]);
    }

    #[test]
    fn a_nested_layout_survives_a_round_trip() {
        let (_directory, store) = store();
        let pane = || Box::new(SavedPane::Pane { profile: None, cwd: Some("/tmp".into()), way: None, files: None, zellij: None });
        let root = SavedPane::Split {
            direction: Direction::Row,
            ratio: 0.4,
            first: pane(),
            second: Box::new(SavedPane::Split {
                direction: Direction::Column,
                ratio: 0.5,
                first: pane(),
                second: pane(),
            }),
        };
        let tabs = SavedTabs { tabs: vec![SavedTab { name: Some("work".into()), root }], active: 0 };
        store.save_tabs(&tabs).unwrap();
        assert_eq!(store.tabs(), tabs);
    }

    #[test]
    fn tabs_saved_before_there_were_files_load_and_save_unchanged() {
        let (_directory, store) = store();
        let old = serde_json::json!({ "tabs": [{ "name": null, "root": { "type": "split", "direction": "row", "ratio": 0.5,
            "first": { "type": "pane", "profile": null, "cwd": "/tmp", "way": null },
            "second": { "type": "pane", "profile": "server", "cwd": null, "way": "led" } } }], "active": 0 });
        fs::write(store.directory.join(TABS), old.to_string()).unwrap();
        store.save_tabs(&store.tabs()).unwrap();
        let written: serde_json::Value = serde_json::from_slice(&fs::read(store.directory.join(TABS)).unwrap()).unwrap();
        assert_eq!(written, old);
    }

    /// An older version knows nothing of the session, and keeps every other part of the pane.
    #[test]
    fn a_pane_of_a_session_reads_as_a_plain_one_where_sessions_are_unknown() {
        #[derive(Deserialize)]
        #[serde(tag = "type", rename_all = "camelCase")]
        enum Before {
            Pane { profile: Option<String>, cwd: Option<String>, way: Option<String> },
        }
        let (_directory, store) = store();
        let session = SavedSession { name: "forest".into(), program: "/opt/zellij".into() };
        let root = SavedPane::Pane { profile: Some("server".into()), cwd: None, way: Some("led".into()), files: None, zellij: Some(session) };
        let tabs = SavedTabs { tabs: vec![SavedTab { name: None, root }], active: 0 };
        store.save_tabs(&tabs).unwrap();
        assert_eq!(store.tabs(), tabs);
        let mut written: serde_json::Value = serde_json::from_slice(&fs::read(store.directory.join(TABS)).unwrap()).unwrap();
        let Before::Pane { profile, cwd, way } = serde_json::from_value(written["tabs"][0]["root"].clone()).unwrap();
        assert_eq!((profile.as_deref(), cwd, way.as_deref()), (Some("server"), None, Some("led")));
        written["tabs"][0]["root"]["zellij"] = serde_json::json!({ "name": 7 });
        fs::write(store.directory.join(TABS), written.to_string()).unwrap();
        assert!(matches!(&store.tabs().tabs[0].root, SavedPane::Pane { zellij: None, way: Some(_), .. }));
    }

    #[test]
    fn a_broken_list_of_files_costs_only_its_own_pane() {
        let (_directory, store) = store();
        let file = serde_json::json!({ "path": "/tmp/a", "server": null, "profile": null, "way": null, "line": 3, "column": 1 });
        for broken in [serde_json::json!("nonsense"), serde_json::json!({ "open": [{ "path": 7 }], "active": 0 })] {
            let tabs = serde_json::json!({ "tabs": [{ "name": "work", "root": { "type": "split", "direction": "row", "ratio": 0.5,
                "first": { "type": "pane", "profile": null, "cwd": null, "way": null, "files": broken },
                "second": { "type": "pane", "profile": null, "cwd": null, "way": null, "files": { "open": [file], "active": 0 } } } }], "active": 0 });
            fs::write(store.directory.join(TABS), tabs.to_string()).unwrap();
            let loaded = store.tabs();
            let SavedPane::Split { first, second, .. } = &loaded.tabs[0].root else { panic!("{loaded:?}") };
            let held = |pane: &SavedPane| match pane {
                SavedPane::Pane { files: Some(files), .. } => files.open.len(),
                _ => panic!("{pane:?}"),
            };
            assert_eq!((held(first), held(second)), (0, 1));
        }
    }
}
