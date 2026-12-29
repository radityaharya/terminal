//! Themes: the colours of the interface and the terminal, for dark and light, and
//! perhaps a font. A theme file is data only. Every value is checked here, and one that
//! isn't a plain colour, name, font or number refuses the whole file.

#[cfg(not(target_os = "android"))]
use std::cell::{Cell, RefCell};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "android"))]
use std::rc::Rc;

#[cfg(not(target_os = "android"))]
use gtk::prelude::*;
#[cfg(not(target_os = "android"))]
use gtk::{FileChooserAction, FileChooserNative, FileFilter, ResponseType};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use tauri::{AppHandle, WebviewWindow};
use ts_rs::TS;

#[cfg(not(target_os = "android"))]
use crate::desktop::on_main;

pub const DEFAULT_THEME: &str = "default";
const FORMAT: &str = "terminal-theme";
const VERSION: u64 = 1;
/// A real one has about 3 KB.
const MAX_FILE: u64 = 64 * 1024;
const MAX_NAME: usize = 60;
const MAX_FAMILY: usize = 80;
/// Below this, text can't be told from its ground, not even to undo it.
const MIN_CONTRAST: f64 = 2.0;

/// The terminal's own colours.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ColorScheme {
    pub foreground: String,
    pub background: String,
    pub cursor: String,
    pub cursor_text: String,
    pub selection: String,
    /// The sixteen ANSI colours.
    pub colors: Vec<String>,
}

/// Named after the default theme's tokens. Washes and halos are made from these.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct InterfaceColors {
    pub background: String,
    pub panel: String,
    pub card: String,
    pub muted: String,
    pub foreground: String,
    pub muted_foreground: String,
    pub border: String,
    pub input: String,
    pub primary: String,
    pub primary_foreground: String,
    pub brand: String,
    pub brand_foreground: String,
    pub brand_text: String,
    pub brand_on_primary: String,
    pub ring: String,
    pub peach: String,
    pub success: String,
    pub destructive: String,
    pub destructive_text: String,
}

const INTERFACE: [&str; 19] = [
    "background", "panel", "card", "muted", "foreground", "mutedForeground", "border", "input",
    "primary", "primaryForeground", "brand", "brandForeground", "brandText", "brandOnPrimary",
    "ring", "peach", "success", "destructive", "destructiveText",
];
const TERMINAL: [&str; 5] = ["foreground", "background", "cursor", "cursorText", "selection"];

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Palette {
    pub interface: InterfaceColors,
    pub terminal: ColorScheme,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ThemeFont {
    pub family: String,
    pub size: f64,
    pub weight: u16,
    pub weight_bold: u16,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Theme {
    pub id: String,
    pub name: String,
    pub dark: Palette,
    pub light: Palette,
    /// The terminal's font. Without one, the font in the settings is used.
    pub font: Option<ThemeFont>,
}

fn interface(colors: [&str; 19]) -> InterfaceColors {
    let [
        background, panel, card, muted, foreground, muted_foreground, border, input, primary,
        primary_foreground, brand, brand_foreground, brand_text, brand_on_primary, ring, peach,
        success, destructive, destructive_text,
    ] = colors.map(String::from);
    InterfaceColors {
        background,
        panel,
        card,
        muted,
        foreground,
        muted_foreground,
        border,
        input,
        primary,
        primary_foreground,
        brand,
        brand_foreground,
        brand_text,
        brand_on_primary,
        ring,
        peach,
        success,
        destructive,
        destructive_text,
    }
}

fn terminal(base: [&str; 5], colors: [&str; 16]) -> ColorScheme {
    let [foreground, background, cursor, cursor_text, selection] = base.map(String::from);
    let colors = colors.map(String::from).into();
    ColorScheme { foreground, background, cursor, cursor_text, selection, colors }
}

impl Theme {
    /// The one built in. Its interface colours are those of src/tokens.css.
    pub fn default_theme() -> Self {
        let dark = Palette {
            interface: interface([
                "#12110e", "#171613", "#1c1a16", "#2a2822", "#f3f1ea", "#a39e91", "#2e2b25",
                "#6b665a", "#f3f1ea", "#12110e", "#c9f25d", "#16140f", "#c9f25d", "#486100",
                "#c9f25d", "#ffb38a", "#6fd08f", "#c2410c", "#ff8a5c",
            ]),
            terminal: terminal(
                ["#f3f1ea", "#12110e", "#c9f25d", "#12110e", "#3a382f"],
                [
                    "#2a2822", "#ff8a5c", "#6fd08f", "#f5c460", "#78abfa", "#c7b8ff", "#9fe3e8",
                    "#b9b4a7", "#6b665a", "#ffb38a", "#c9f25d", "#fbd98f", "#9ec5ff", "#ddd3ff",
                    "#bdedf0", "#f3f1ea",
                ],
            ),
        };
        let light = Palette {
            interface: interface([
                "#f5f3ee", "#fbfaf7", "#ffffff", "#e9e6de", "#16140f", "#5e5a51", "#e2ded4",
                "#8f897b", "#16140f", "#f5f3ee", "#c9f25d", "#16140f", "#486100", "#c9f25d",
                "#16140f", "#ffb38a", "#2f7a45", "#c2410c", "#b23a0c",
            ]),
            terminal: terminal(
                ["#16140f", "#fbfaf7", "#486100", "#fbfaf7", "#e2ded4"],
                [
                    "#16140f", "#9c3009", "#2f7a45", "#7a4f00", "#1d4fa8", "#5a43ad", "#125f67",
                    "#8f897b", "#5e5a51", "#c2410c", "#486100", "#966300", "#2b6cd9", "#7a61cf",
                    "#1c7f88", "#5e5a51",
                ],
            ),
        };
        Self { id: DEFAULT_THEME.into(), name: "Default".into(), dark, light, font: None }
    }

    /// The default theme with other terminal colours.
    pub fn with_schemes(
        id: &str,
        name: &str,
        dark: Option<ColorScheme>,
        light: Option<ColorScheme>,
    ) -> Self {
        let mut theme = Self { id: id.into(), name: tidy_name(name), ..Self::default_theme() };
        if let Some(scheme) = dark {
            theme.dark.terminal = scheme;
        }
        if let Some(scheme) = light {
            theme.light.terminal = scheme;
        }
        theme
    }

    /// The same, for a scheme that doesn't say whether it is dark.
    pub fn with_scheme(id: &str, name: &str, scheme: ColorScheme) -> Self {
        if luminance(&scheme.background) < 0.18 {
            Self::with_schemes(id, name, Some(scheme), None)
        } else {
            Self::with_schemes(id, name, None, Some(scheme))
        }
    }

    pub fn is_valid(&self) -> bool {
        check(&self.to_file()).is_ok()
    }

    /// Valid, and its text can be read. For themes that come from elsewhere.
    pub fn is_usable(&self) -> bool {
        self.is_valid() && readable("dark", &self.dark).is_ok() && readable("light", &self.light).is_ok()
    }

    fn to_file(&self) -> Value {
        let Self { id: _, name, dark, light, font } = self;
        let mut file = json!({
            "format": FORMAT, "version": VERSION, "name": name, "dark": dark, "light": light,
        });
        if let Some(font) = font {
            file["font"] = json!(font);
        }
        file
    }

    /// Reads the text of a theme file, or says what is wrong with it.
    fn from_file(text: &[u8]) -> Result<Self, String> {
        let file: Value =
            serde_json::from_slice(text).map_err(|_| "It isn’t a theme file.".to_string())?;
        check(&file)?;
        let broken = |error: serde_json::Error| format!("It can’t be read: {error}.");
        let palette = |mode: &str| serde_json::from_value(lowercase(&file[mode])).map_err(broken);
        let (dark, light): (Palette, Palette) = (palette("dark")?, palette("light")?);
        for (mode, palette) in [("dark", &dark), ("light", &light)] {
            readable(mode, palette)?;
        }
        Ok(Self {
            id: String::new(),
            name: file["name"].as_str().unwrap_or_default().trim().into(),
            dark,
            light,
            font: file.get("font").map(|font| serde_json::from_value(font.clone())).transpose().map_err(broken)?,
        })
    }
}

/// So that importing colours from Tabby again updates their theme.
pub fn imported_id(name: &str) -> String {
    format!("tabby:colors:{name}")
}

/// Characters that can't be seen, or that turn the text around them.
fn hidden(char: char) -> bool {
    char.is_control()
        || matches!(char, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

fn tidy_name(name: &str) -> String {
    let name: String = name.chars().filter(|char| !hidden(*char)).take(MAX_NAME).collect();
    if name.trim().is_empty() { "Imported".into() } else { name.trim().into() }
}

fn is_color(value: &Value) -> bool {
    value.as_str().and_then(|text| text.strip_prefix('#')).is_some_and(|digits| {
        digits.len() == 6 && digits.bytes().all(|digit| digit.is_ascii_hexdigit())
    })
}

/// So that one colour is always written one way.
fn lowercase(value: &Value) -> Value {
    match value {
        Value::String(text) => text.to_lowercase().into(),
        Value::Array(items) => items.iter().map(lowercase).collect(),
        Value::Object(fields) => {
            Value::Object(fields.iter().map(|(key, value)| (key.clone(), lowercase(value))).collect())
        }
        other => other.clone(),
    }
}

/// An object with exactly these fields.
fn fields<'a>(
    value: &'a Value,
    place: &str,
    needed: &[&str],
    optional: &[&str],
) -> Result<&'a Map<String, Value>, String> {
    let object = value.as_object().ok_or(format!("“{place}” is missing or isn’t a group."))?;
    let path = |key: &str| if place.is_empty() { key.into() } else { format!("{place}.{key}") };
    if let Some(key) = needed.iter().find(|key| !object.contains_key(**key)) {
        return Err(format!("“{}” is missing.", path(key)));
    }
    let known = |key: &str| needed.contains(&key) || optional.contains(&key);
    if let Some(key) = object.keys().find(|key| !known(key)) {
        return Err(format!("“{}” isn’t part of a theme.", path(&tidy_name(key))));
    }
    Ok(object)
}

fn check(file: &Value) -> Result<(), String> {
    if file.get("format").and_then(Value::as_str) != Some(FORMAT) {
        return Err("It isn’t a theme file.".into());
    }
    match file.get("version").and_then(Value::as_u64) {
        Some(VERSION) => {}
        Some(newer) if newer > VERSION => {
            return Err("It was made by a newer version of Terminal.".into());
        }
        _ => return Err("“version” isn’t one this app knows.".into()),
    }
    let top = fields(file, "", &["format", "version", "name", "dark", "light"], &["font"])?;
    let name = top["name"].as_str().unwrap_or_default();
    if name.trim().is_empty() || name.chars().count() > MAX_NAME || name.chars().any(hidden) {
        return Err(format!("“name” must be plain text of 1 to {MAX_NAME} characters."));
    }
    let color = |place: String, value: &Value| {
        if is_color(value) { Ok(()) } else { Err(format!("“{place}” isn’t a colour such as #c9f25d.")) }
    };
    for mode in ["dark", "light"] {
        let palette = fields(&top[mode], mode, &["interface", "terminal"], &[])?;
        let place = format!("{mode}.interface");
        for (key, value) in fields(&palette["interface"], &place, &INTERFACE, &[])? {
            color(format!("{place}.{key}"), value)?;
        }
        let place = format!("{mode}.terminal");
        let needed = [&TERMINAL[..], &["colors"]].concat();
        let scheme = fields(&palette["terminal"], &place, &needed, &[])?;
        for key in TERMINAL {
            color(format!("{place}.{key}"), &scheme[key])?;
        }
        let colors = scheme["colors"].as_array().filter(|colors| colors.len() == 16);
        let colors = colors.ok_or(format!("“{place}.colors” must hold 16 colours."))?;
        for (index, value) in colors.iter().enumerate() {
            color(format!("{place}.colors[{index}]"), value)?;
        }
    }
    match top.get("font") {
        Some(font) => check_font(font),
        None => Ok(()),
    }
}

fn check_font(font: &Value) -> Result<(), String> {
    let font = fields(font, "font", &["family", "size", "weight", "weightBold"], &[])?;
    let family = font["family"].as_str().unwrap_or_default();
    let plain = |char: char| char.is_alphanumeric() || " -_.+&".contains(char);
    if family.trim().is_empty() || family.chars().count() > MAX_FAMILY || !family.chars().all(plain) {
        return Err("“font.family” isn’t the name of a font.".into());
    }
    if !font["size"].as_f64().is_some_and(|size| (6.0..=48.0).contains(&size)) {
        return Err("“font.size” must be a number from 6 to 48.".into());
    }
    for key in ["weight", "weightBold"] {
        if !font[key].as_u64().is_some_and(|weight| (100..=900).contains(&weight)) {
            return Err(format!("“font.{key}” must be a whole number from 100 to 900."));
        }
    }
    Ok(())
}

fn luminance(color: &str) -> f64 {
    let channel = |at: usize| {
        let value = color.get(at..at + 2).and_then(|digits| u8::from_str_radix(digits, 16).ok());
        let value = f64::from(value.unwrap_or(0)) / 255.0;
        if value <= 0.04045 { value / 12.92 } else { ((value + 0.055) / 1.055).powf(2.4) }
    };
    0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

fn contrast(a: &str, b: &str) -> f64 {
    let (a, b) = (luminance(a), luminance(b));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

/// A theme that hides its own text would leave no way back.
fn readable(mode: &str, Palette { interface, terminal }: &Palette) -> Result<(), String> {
    let pairs = [
        ("interface.foreground", &interface.foreground, "interface.background", &interface.background),
        ("interface.foreground", &interface.foreground, "interface.panel", &interface.panel),
        ("interface.foreground", &interface.foreground, "interface.card", &interface.card),
        ("interface.foreground", &interface.foreground, "interface.muted", &interface.muted),
        ("interface.mutedForeground", &interface.muted_foreground, "interface.panel", &interface.panel),
        ("interface.primaryForeground", &interface.primary_foreground, "interface.primary", &interface.primary),
        ("terminal.foreground", &terminal.foreground, "terminal.background", &terminal.background),
    ];
    for (text, color, ground, behind) in pairs {
        if contrast(color, behind) < MIN_CONTRAST {
            return Err(format!("“{mode}.{text}” can’t be read on “{mode}.{ground}”."));
        }
    }
    Ok(())
}

fn read(path: &Path) -> Result<Theme, String> {
    let unreadable = |error| format!("Couldn’t read the file: {error}");
    // Asked first, because opening a pipe would wait for its other end.
    if !fs::metadata(path).map_err(unreadable)?.is_file() {
        return Err("The theme wasn’t added. It isn’t a file.".into());
    }
    let mut text = Vec::new();
    let file = File::open(path).map_err(unreadable)?;
    file.take(MAX_FILE + 1).read_to_end(&mut text).map_err(unreadable)?;
    if text.len() as u64 > MAX_FILE {
        return Err("The theme wasn’t added. The file is too large for a theme.".into());
    }
    Theme::from_file(&text).map_err(|problem| format!("The theme wasn’t added. {problem}"))
}

fn write(path: &Path, theme: &Theme) -> Result<(), String> {
    let file = theme.to_file();
    check(&file).map_err(|problem| format!("Couldn’t export the theme. {problem}"))?;
    fs::write(path, format!("{file:#}\n")).map_err(|error| format!("Couldn’t export the theme: {error}"))
}

#[cfg(target_os = "android")]
async fn choose(_: &AppHandle, _: WebviewWindow, _: Option<String>) -> Result<Option<PathBuf>, String> {
    Err("Theme files can’t be picked on Android yet.".into())
}

/// Asks for a file. None means the user changed their mind.
#[cfg(not(target_os = "android"))]
async fn choose(
    app: &AppHandle,
    window: WebviewWindow,
    save_as: Option<String>,
) -> Result<Option<PathBuf>, String> {
    on_main(app, move |sender| {
        let (title, action, accept) = match save_as {
            Some(_) => ("Export theme", FileChooserAction::Save, "Export"),
            None => ("Import theme", FileChooserAction::Open, "Import"),
        };
        let parent = window.gtk_window().ok();
        let dialog =
            FileChooserNative::new(Some(title), parent.as_ref(), action, Some(accept), Some("Cancel"));
        dialog.set_modal(true);
        let filter = FileFilter::new();
        filter.set_name(Some("Themes"));
        filter.add_pattern("*.json");
        dialog.add_filter(filter);
        if let Some(name) = save_as {
            dialog.set_do_overwrite_confirmation(true);
            dialog.set_current_name(&name);
        }
        // Nothing else holds the dialog, so it holds itself until it is answered.
        let held = Rc::new(RefCell::new(Some(dialog.clone())));
        let sender = Cell::new(Some(sender));
        dialog.connect_response(move |dialog, response| {
            let path = (response == ResponseType::Accept).then(|| dialog.filename()).flatten();
            if let Some(sender) = sender.take() {
                let _ = sender.send(path);
            }
            held.take();
        });
        dialog.show();
    })
    .await
}

fn file_name(theme: &str) -> String {
    let safe = |char: char| if char.is_alphanumeric() || "-_".contains(char) { char } else { '-' };
    let name: String = theme.to_lowercase().chars().map(safe).collect();
    format!("{}.json", name.trim_matches('-'))
}

/// The theme in a file the user picks. It has no id yet, and nothing is saved here.
#[tauri::command]
pub async fn import_theme(app: AppHandle, window: WebviewWindow) -> Result<Option<Theme>, String> {
    choose(&app, window, None).await?.map(|path| read(&path)).transpose()
}

/// False when the user changed their mind.
#[tauri::command]
pub async fn export_theme(app: AppHandle, window: WebviewWindow, theme: Theme) -> Result<bool, String> {
    let Some(path) = choose(&app, window, Some(file_name(&theme.name))).await? else {
        return Ok(false);
    };
    write(&path, &theme)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> Theme {
        let font = ThemeFont { family: "Fira Code".into(), size: 14.5, weight: 400, weight_bold: 700 };
        let mut theme = Theme { id: String::new(), name: "Dusk – ünïcode".into(), font: Some(font), ..Theme::default_theme() };
        theme.dark.interface.brand = "#5dc9f2".into();
        theme.light.terminal.colors[9] = "#aa0011".into();
        theme
    }

    /// The error for the example file after a change to it.
    fn refused(change: impl FnOnce(&mut Value)) -> String {
        let mut file = example().to_file();
        change(&mut file);
        Theme::from_file(file.to_string().as_bytes()).unwrap_err()
    }

    #[test]
    fn a_file_gives_back_the_same_theme() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("theme.json");
        for theme in [example(), Theme { id: String::new(), ..Theme::default_theme() }] {
            write(&path, &theme).unwrap();
            assert_eq!(read(&path).unwrap(), theme);
        }
    }

    #[test]
    fn the_default_theme_is_the_one_in_the_tokens() {
        let css = include_str!("../../src/tokens.css");
        let (light, dark) = css.split_once("[data-theme=\"dark\"] {").unwrap();
        let design = Theme::default_theme();
        for (block, palette) in [(light, &design.light), (dark, &design.dark)] {
            let colors = serde_json::to_value(&palette.interface).unwrap();
            for key in INTERFACE {
                let token: String = key
                    .chars()
                    .flat_map(|char| char.is_uppercase().then_some('-').into_iter().chain(char.to_lowercase()))
                    .collect();
                let start = format!("--{token}: ");
                let value = block.split_once(&start).unwrap().1.split(';').next().unwrap();
                assert_eq!(colors[key], value, "{token}");
            }
            assert_eq!(colors.as_object().unwrap().len(), INTERFACE.len());
        }
        assert!(design.is_valid());
        readable("dark", &design.dark).unwrap();
        readable("light", &design.light).unwrap();
    }

    #[test]
    fn the_default_terminal_colours_differ_and_can_be_read() {
        let Theme { dark, light, .. } = Theme::default_theme();
        for ColorScheme { background, colors, .. } in [dark.terminal, light.terminal] {
            let hues: Vec<_> = colors[1..7].iter().chain(&colors[9..15]).collect();
            for (index, color) in hues.iter().enumerate() {
                assert!(!hues[..index].contains(color), "{color} is there twice");
                assert!(contrast(color, &background) >= 4.5, "{color} on {background}");
            }
        }
    }

    #[test]
    fn anything_but_a_plain_colour_is_refused() {
        for value in [
            "red", "#fff", "#12345g", "#12345678", "", " #123456", "url(https://example.test/x)", "var(--panel)",
            "#123456; } body { display: none", "rgb(0,0,0)", "javascript:alert(1)", "＃123456",
        ] {
            let error = refused(|file| file["dark"]["interface"]["panel"] = value.into());
            assert_eq!(error, "“dark.interface.panel” isn’t a colour such as #c9f25d.", "{value}");
            assert!(refused(|file| file["light"]["terminal"]["colors"][3] = value.into()).contains("light.terminal.colors[3]"));
        }
        for value in [json!(5), json!(null), json!(["#123456"]), json!({ "a": 1 })] {
            assert!(refused(|file| file["dark"]["terminal"]["cursor"] = value).contains("dark.terminal.cursor"));
        }
    }

    #[test]
    fn a_partial_or_padded_file_says_which_part_is_wrong() {
        let remove = |value: &mut Value, key: &str| drop(value.as_object_mut().unwrap().remove(key));
        assert_eq!(refused(|file| remove(file, "light")), "“light” is missing.");
        assert_eq!(refused(|file| remove(&mut file["dark"]["interface"], "ring")), "“dark.interface.ring” is missing.");
        assert_eq!(refused(|file| file["css"] = "body{}".into()), "“css” isn’t part of a theme.");
        assert_eq!(refused(|file| file["dark"]["interface"]["--x"] = "#123456".into()), "“dark.interface.--x” isn’t part of a theme.");
        assert!(refused(|file| drop(file["dark"]["terminal"]["colors"].as_array_mut().unwrap().pop())).contains("16 colours"));
        assert!(refused(|file| file["version"] = 2.into()).contains("newer version"));
        assert!(refused(|file| file["version"] = "1".into()).contains("version"));
        assert!(refused(|file| file["dark"] = json!([])).contains("“dark”"));
        for text in ["", "{", "[]", "null", "body { color: red }", r#"{"name":"x"}"#] {
            assert_eq!(Theme::from_file(text.as_bytes()).unwrap_err(), "It isn’t a theme file.", "{text}");
        }
        assert!(Theme::from_file("[".repeat(60_000).as_bytes()).is_err());
    }

    #[test]
    fn names_and_fonts_are_plain() {
        for name in ["", "  ", "a\nb", "a\u{202e}b", &"x".repeat(61)] {
            assert!(refused(|file| file["name"] = name.into()).contains("“name”"), "{name:?}");
        }
        for family in ["", "a\"b", "x; src: url(y)", "url(x)", "a\\b", "a,b", &"x".repeat(81)] {
            assert!(refused(|file| file["font"]["family"] = family.into()).contains("font.family"), "{family}");
        }
        for size in [json!(5), json!(1e9), json!("13"), json!(null)] {
            assert!(refused(|file| file["font"]["size"] = size).contains("font.size"));
        }
        assert!(refused(|file| file["font"]["weight"] = json!(450.5)).contains("font.weight"));
    }

    #[test]
    fn a_theme_nobody_could_read_is_refused() {
        let error = refused(|file| file["dark"]["interface"]["foreground"] = "#171614".into());
        assert_eq!(error, "“dark.interface.foreground” can’t be read on “dark.interface.background”.");
        assert!(refused(|file| file["light"]["terminal"]["foreground"] = "#ffffff".into()).contains("light.terminal"));
    }

    #[test]
    fn only_a_small_plain_file_is_read() {
        let directory = tempfile::tempdir().unwrap();
        assert!(read(directory.path()).unwrap_err().contains("isn’t a file"));
        assert!(read(&directory.path().join("gone")).is_err());
        let path = directory.path().join("large");
        let padded = format!("{}{}", example().to_file(), " ".repeat(MAX_FILE as usize));
        fs::write(&path, padded).unwrap();
        assert!(read(&path).unwrap_err().contains("too large"));
        nix::unistd::mkfifo(&directory.path().join("pipe"), nix::sys::stat::Mode::S_IRWXU).unwrap();
        assert!(read(&directory.path().join("pipe")).unwrap_err().contains("isn’t a file"));
    }

    #[test]
    fn exported_names_are_safe_file_names() {
        assert_eq!(file_name("Dusk 2"), "dusk-2.json");
        assert_eq!(file_name("../../etc/passwd"), "etc-passwd.json");
    }
}
