//! What the app saves: settings with profiles, and the window with its tabs.

use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;
use ts_rs::TS;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ColorScheme {
    pub name: String,
    pub foreground: String,
    pub background: String,
    pub cursor: String,
    pub cursor_text: String,
    pub selection: String,
    /// The sixteen ANSI colours.
    pub colors: Vec<String>,
}

impl ColorScheme {
    fn new(name: &str, base: [&str; 5], colors: [&str; 16]) -> Self {
        let [foreground, background, cursor, cursor_text, selection] = base.map(String::from);
        Self {
            name: name.into(),
            foreground,
            background,
            cursor,
            cursor_text,
            selection,
            colors: colors.map(String::from).into(),
        }
    }

    pub fn dark() -> Self {
        Self::new(
            "Default Dark",
            ["#f3f1ea", "#12110e", "#c9f25d", "#12110e", "#3a382f"],
            [
                "#2a2822", "#ff8a5c", "#6fd08f", "#f5c460", "#9fe3e8", "#c7b8ff", "#9fe3e8",
                "#b9b4a7", "#6b665a", "#ffb38a", "#c9f25d", "#fbd98f", "#bdedf0", "#ddd3ff",
                "#bdedf0", "#f3f1ea",
            ],
        )
    }

    pub fn light() -> Self {
        Self::new(
            "Default Light",
            ["#16140f", "#fbfaf7", "#486100", "#fbfaf7", "#e2ded4"],
            [
                "#16140f", "#b23a0c", "#2f7a45", "#8a5a00", "#1c7f88", "#7059c4", "#1c7f88",
                "#8f897b", "#5e5a51", "#c2410c", "#486100", "#8a5a00", "#1c7f88", "#7059c4",
                "#1c7f88", "#5e5a51",
            ],
        )
    }
}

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
    pub dark_scheme: String,
    pub light_scheme: String,
    pub schemes: Vec<ColorScheme>,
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
    pub tab_layout: TabLayout,
    /// Whether the sidebar shows when tabs are on the left.
    pub sidebar: bool,
    /// Only the actions the user changed; the rest keep the app's defaults.
    /// Keys pressed one after the other are separated by spaces.
    pub shortcuts: BTreeMap<String, Vec<String>>,
    pub profiles: Vec<Profile>,
    pub ai: AiSettings,
}

impl Default for Settings {
    fn default() -> Self {
        let (dark, light) = (ColorScheme::dark(), ColorScheme::light());
        Self {
            appearance: Appearance::System,
            dark_scheme: dark.name.clone(),
            light_scheme: light.name.clone(),
            schemes: vec![dark, light],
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
            tab_layout: TabLayout::Top,
            sidebar: true,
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
        self.scrollback_lines = self.scrollback_lines.min(200_000);
        self.schemes.retain(|scheme| scheme.colors.len() == 16);
        for built_in in [ColorScheme::light(), ColorScheme::dark()] {
            if !self.schemes.iter().any(|scheme| scheme.name == built_in.name) {
                self.schemes.insert(0, built_in);
            }
        }
        let known = |name: &str| self.schemes.iter().any(|scheme| scheme.name == name);
        if !known(&self.dark_scheme) {
            self.dark_scheme = defaults.dark_scheme;
        }
        if !known(&self.light_scheme) {
            self.light_scheme = defaults.light_scheme;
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

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum SavedPane {
    Pane { profile: Option<String>, cwd: Option<String> },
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

pub struct Loaded<T> {
    pub value: T,
    pub first_run: bool,
    /// Where an unreadable file was moved, so nothing is lost.
    pub set_aside: Option<PathBuf>,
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

    pub fn save_window(&self, window: &Window) -> io::Result<()> {
        self.write(WINDOW, window)
    }

    fn read<T: DeserializeOwned + Default>(&self, name: &str) -> Loaded<T> {
        let path = self.directory.join(name);
        let fallback = |first_run, set_aside| Loaded { value: T::default(), first_run, set_aside };
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) => return fallback(error.kind() == io::ErrorKind::NotFound, None),
        };
        match serde_json::from_slice(&bytes) {
            Ok(value) => Loaded { value, first_run: false, set_aside: None },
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

pub fn home() -> PathBuf {
    std::env::home_dir().unwrap_or_else(|| PathBuf::from("/"))
}

pub fn expand_home(path: &str) -> PathBuf {
    match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => {
            home().join(rest.trim_start_matches('/'))
        }
        _ => Path::new(path).to_path_buf(),
    }
}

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
            dark_scheme: "gone".into(),
            schemes: Vec::new(),
            ..Settings::default()
        };
        settings.sanitize();
        assert_eq!(settings.font_size, 13.0);
        assert_eq!(settings.dark_scheme, ColorScheme::dark().name);
        assert_eq!(settings.schemes.len(), 2);
    }

    #[test]
    fn a_nested_layout_survives_a_round_trip() {
        let (_directory, store) = store();
        let pane = || Box::new(SavedPane::Pane { profile: None, cwd: Some("/tmp".into()) });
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
}
