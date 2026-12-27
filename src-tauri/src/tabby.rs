//! Reads Tabby's config.yaml and merges it into the app's settings.
//! The file is only ever read. Saved passwords and vault data are not copied.

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;

use crate::config::{CursorStyle, Jump, Profile, ProfileIcon, RightClick, Settings, Target};
use crate::theme::{ColorScheme, Theme, imported_id};

/// Keeps imported profiles apart from the user's own, so a repeat updates them.
const ID_PREFIX: &str = "tabby:";

#[derive(Clone, Debug, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ImportSummary {
    pub added: usize,
    pub updated: usize,
    pub unchanged: usize,
    pub groups: usize,
    pub shortcuts: usize,
    /// What could not be carried over, in plain words and without private values.
    pub skipped: Vec<String>,
}

pub fn import(yaml: &str, settings: &mut Settings) -> Result<ImportSummary, String> {
    // The parser's own message can quote the file, so it is not passed on.
    let config: Value = serde_saphyr::from_str(yaml)
        .map_err(|_| "Tabby's config file isn't valid YAML.".to_string())?;
    if !config.is_object() {
        return Err("Tabby's config file is empty.".into());
    }
    let mut summary = ImportSummary::default();
    let mut skipped = BTreeSet::new();
    import_terminal(&config["terminal"], &config["appearance"], settings);
    if let Some(restore) = config["recoverTabs"].as_bool() {
        settings.restore_tabs = restore;
    }
    import_shortcuts(&config["hotkeys"], settings, &mut summary, &mut skipped);
    import_profiles(&config, settings, &mut summary, &mut skipped);
    summary.skipped = skipped.into_iter().collect();
    settings.sanitize();
    Ok(summary)
}

fn text(value: &Value) -> Option<&str> {
    value.as_str().filter(|text| !text.is_empty())
}

fn set<T>(target: &mut T, value: Option<T>) {
    if let Some(value) = value {
        *target = value;
    }
}

fn import_terminal(terminal: &Value, appearance: &Value, settings: &mut Settings) {
    let number = |key: &str| terminal[key].as_f64();
    let whole = |key: &str| terminal[key].as_u64();
    let flag = |key: &str| terminal[key].as_bool();

    set(&mut settings.font_family, text(&terminal["font"]).map(String::from));
    set(&mut settings.font_size, number("fontSize").map(|value| value as f32));
    set(&mut settings.font_weight, whole("fontWeight").map(|value| value.min(900) as u16));
    set(&mut settings.font_weight_bold, whole("fontWeightBold").map(|value| value.min(900) as u16));
    set(&mut settings.line_padding, whole("linePadding").map(|value| value.min(24) as u16));
    set(&mut settings.ligatures, flag("ligatures"));
    set(&mut settings.minimum_contrast, number("minimumContrastRatio").map(|value| value as f32));
    set(&mut settings.cursor_blink, flag("cursorBlink"));
    set(&mut settings.copy_on_select, flag("copyOnSelect"));
    set(
        &mut settings.scrollback_lines,
        whole("scrollbackLines").map(|value| value.min(u32::MAX.into()) as u32),
    );
    set(
        &mut settings.cursor_style,
        match terminal["cursor"].as_str() {
            Some("beam") => Some(CursorStyle::Bar),
            Some("block") => Some(CursorStyle::Block),
            Some("underline") => Some(CursorStyle::Underline),
            _ => None,
        },
    );
    set(
        &mut settings.right_click,
        match terminal["rightClick"].as_str() {
            Some("paste") => Some(RightClick::Paste),
            Some("menu") => Some(RightClick::Menu),
            _ => None,
        },
    );
    set(
        &mut settings.appearance,
        match appearance["colorSchemeMode"].as_str() {
            Some("auto") => Some(crate::config::Appearance::System),
            Some("light") => Some(crate::config::Appearance::Light),
            Some("dark") => Some(crate::config::Appearance::Dark),
            _ => None,
        },
    );

    for custom in terminal["customColorSchemes"].as_array().into_iter().flatten() {
        if let Some((name, scheme)) = color_scheme(custom) {
            add_theme(settings, Theme::with_scheme(&imported_id(&name), &name, scheme));
        }
    }
    let (dark, light) =
        (color_scheme(&terminal["colorScheme"]), color_scheme(&terminal["lightColorScheme"]));
    if let Some(name) = dark.as_ref().or(light.as_ref()).map(|(name, _)| name.clone()) {
        let (dark, light) = (dark.map(|(_, scheme)| scheme), light.map(|(_, scheme)| scheme));
        // The pair in use replaces a theme of that name, which would hold only one half.
        let id = imported_id(&name);
        settings.theme.clone_from(&id);
        add_theme(settings, Theme::with_schemes(&id, &name, dark, light));
    }
}

fn add_theme(settings: &mut Settings, theme: Theme) {
    match settings.themes.iter_mut().find(|known| known.id == theme.id) {
        Some(known) => *known = theme,
        None => settings.themes.push(theme),
    }
}

fn color(value: &Value) -> Option<String> {
    let digits = value.as_str()?.strip_prefix('#')?;
    let hex = digits.chars().all(|digit| digit.is_ascii_hexdigit());
    match digits.len() {
        6 if hex => Some(format!("#{}", digits.to_lowercase())),
        3 if hex => {
            let long: String = digits.chars().flat_map(|digit| [digit, digit]).collect();
            Some(format!("#{}", long.to_lowercase()))
        }
        _ => None,
    }
}

fn color_scheme(value: &Value) -> Option<(String, ColorScheme)> {
    let colors: Vec<_> = value["colors"].as_array()?.iter().filter_map(color).collect();
    let foreground = color(&value["foreground"])?;
    let background = color(&value["background"])?;
    if colors.len() != 16 {
        return None;
    }
    let scheme = ColorScheme {
        cursor: color(&value["cursor"]).unwrap_or_else(|| foreground.clone()),
        cursor_text: color(&value["cursorAccent"]).unwrap_or_else(|| background.clone()),
        selection: color(&value["selection"]).unwrap_or_else(|| colors[8].clone()),
        foreground,
        background,
        colors,
    };
    Some((text(&value["name"]).unwrap_or("Imported").into(), scheme))
}

/// Tabby's name for an action, and ours.
const ACTIONS: &[(&str, &str)] = &[
    ("new-tab", "newTab"),
    ("close-tab", "closeTab"),
    ("reopen-tab", "reopenTab"),
    ("rename-tab", "renameTab"),
    ("next-tab", "nextTab"),
    ("previous-tab", "previousTab"),
    ("move-tab-left", "moveTabLeft"),
    ("move-tab-right", "moveTabRight"),
    ("tab-1", "tab1"),
    ("tab-2", "tab2"),
    ("tab-3", "tab3"),
    ("tab-4", "tab4"),
    ("tab-5", "tab5"),
    ("tab-6", "tab6"),
    ("tab-7", "tab7"),
    ("tab-8", "tab8"),
    ("tab-9", "tab9"),
    ("tab-10", "tab10"),
    ("split-right", "splitRight"),
    ("split-bottom", "splitDown"),
    ("close-pane", "closePane"),
    ("pane-nav-left", "focusLeft"),
    ("pane-nav-right", "focusRight"),
    ("pane-nav-up", "focusUp"),
    ("pane-nav-down", "focusDown"),
    ("pane-maximize", "maximizePane"),
    ("pane-nav-next", "focusNextPane"),
    ("pane-nav-previous", "focusPreviousPane"),
    ("pane-increase-horizontal", "widenPane"),
    ("pane-decrease-horizontal", "narrowPane"),
    ("pane-increase-vertical", "heightenPane"),
    ("pane-decrease-vertical", "shortenPane"),
    ("profile-selector", "openSwitcher"),
    ("command-selector", "openCommands"),
    ("search", "find"),
    ("copy", "copy"),
    ("ctrl-c", "copyOrInterrupt"),
    ("paste", "paste"),
    ("select-all", "selectAll"),
    ("clear", "clear"),
    ("zoom-in", "zoomIn"),
    ("zoom-out", "zoomOut"),
    ("reset-zoom", "resetZoom"),
    ("scroll-to-top", "scrollToTop"),
    ("scroll-to-bottom", "scrollToBottom"),
    ("scroll-page-up", "scrollPageUp"),
    ("scroll-page-down", "scrollPageDown"),
    ("scroll-up", "scrollUp"),
    ("scroll-down", "scrollDown"),
    ("previous-word", "previousWord"),
    ("next-word", "nextWord"),
    ("delete-previous-word", "deletePreviousWord"),
    ("delete-next-word", "deleteNextWord"),
    ("delete-line", "deleteLine"),
    ("reconnect-tab", "restartPane"),
    ("settings", "openSettings"),
    ("toggle-fullscreen", "toggleFullscreen"),
];

fn import_shortcuts(
    hotkeys: &Value,
    settings: &mut Settings,
    summary: &mut ImportSummary,
    skipped: &mut BTreeSet<String>,
) {
    let Some(hotkeys) = hotkeys.as_object() else { return };
    let known: BTreeMap<_, _> = ACTIONS.iter().copied().collect();
    for (name, value) in hotkeys {
        let one = std::slice::from_ref(value);
        let bindings = match value {
            Value::Array(list) => list.as_slice(),
            Value::String(_) => one,
            _ => continue,
        };
        // These keys already work without a shortcut.
        if matches!(name.as_str(), "home" | "end") {
            continue;
        }
        let Some(action) = known.get(name.as_str()) else {
            if !bindings.is_empty() {
                skipped.insert(format!("Shortcut “{name}”: there is no such action here"));
            }
            continue;
        };
        let mut shortcuts = Vec::new();
        for binding in bindings {
            match sequence(binding) {
                Some(shortcut) => shortcuts.push(shortcut),
                None => {
                    skipped.insert(format!("Shortcut “{name}”: one of its keys isn’t known here"));
                }
            }
        }
        // An action Tabby leaves unbound keeps this app's default.
        if !shortcuts.is_empty() {
            summary.shortcuts += shortcuts.len();
            settings.shortcuts.insert((*action).into(), shortcuts);
        }
    }
}

/// Tabby writes one key press as text and a sequence as a list of them.
fn sequence(binding: &Value) -> Option<String> {
    match binding {
        Value::String(key) => shortcut(key),
        Value::Array(keys) if !keys.is_empty() => {
            let keys: Option<Vec<_>> = keys.iter().map(|key| shortcut(key.as_str()?)).collect();
            Some(keys?.join(" "))
        }
        _ => None,
    }
}

/// `Ctrl-Shift--` becomes `Ctrl+Shift+-`.
fn shortcut(binding: &str) -> Option<String> {
    let (modifiers, key) = match binding.strip_suffix('-') {
        Some(rest) => (rest.strip_suffix('-').unwrap_or(rest), "-"),
        None => binding.rsplit_once('-').unwrap_or(("", binding)),
    };
    let modifiers: Vec<_> = modifiers.split('-').filter(|part| !part.is_empty()).collect();
    let is_modifier = |part: &str| matches!(part, "Ctrl" | "Alt" | "Shift" | "Meta");
    if key.is_empty() || is_modifier(key) || !modifiers.iter().all(|part| is_modifier(part)) {
        return None;
    }
    // The app writes modifiers in one fixed order.
    let mut parts: Vec<_> = ["Ctrl", "Alt", "Shift", "Meta"]
        .into_iter()
        .filter(|part| modifiers.contains(part))
        .collect();
    parts.push(key);
    Some(parts.join("+"))
}

fn import_profiles(
    config: &Value,
    settings: &mut Settings,
    summary: &mut ImportSummary,
    skipped: &mut BTreeSet<String>,
) {
    let groups: BTreeMap<_, _> = config["groups"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|group| Some((group["id"].as_str()?, text(&group["name"])?)))
        .collect();

    let mut incoming = Vec::new();
    for entry in config["profiles"].as_array().into_iter().flatten() {
        let kind = entry["type"].as_str().unwrap_or("unknown");
        match profile(entry, config, &groups) {
            Some(profile) => {
                note_unsupported(entry, skipped);
                incoming.push(profile);
            }
            None => {
                skipped.insert(match kind {
                    "ssh" | "local" => format!("A profile of type “{kind}” that is incomplete"),
                    _ => format!("Profiles of type “{kind}”"),
                });
            }
        }
    }
    let known = |id: &String| incoming.iter().any(|(_, profile)| profile.id == *id);
    let missing = incoming.iter().any(|(_, profile)| match &profile.target {
        Target::Ssh { jumps, .. } => {
            jumps.iter().any(|jump| matches!(jump, Jump::Profile { id } if !known(id)))
        }
        Target::Local { .. } => false,
    });
    if missing {
        skipped.insert("A jump host that is no longer among Tabby’s profiles".into());
    }
    incoming.sort_by_key(|(weight, _)| *weight);
    summary.groups = incoming
        .iter()
        .map(|(_, profile)| profile.group.as_str())
        .filter(|group| !group.is_empty())
        .collect::<BTreeSet<_>>()
        .len();

    // Two entries could carry the same id by hand; the last one wins.
    for (_, profile) in incoming {
        match settings.profiles.iter_mut().find(|known| known.id == profile.id) {
            Some(known) if *known == profile => summary.unchanged += 1,
            Some(known) => {
                *known = profile;
                summary.updated += 1;
            }
            None => {
                settings.profiles.push(profile);
                summary.added += 1;
            }
        }
    }
}

fn profile(
    entry: &Value,
    config: &Value,
    groups: &BTreeMap<&str, &str>,
) -> Option<(i64, Profile)> {
    let options = &entry["options"];
    let kind = entry["type"].as_str()?;
    let target = match kind {
        "ssh" => Target::Ssh {
            host: text(&options["host"])?.into(),
            user: text(&options["user"]).unwrap_or_default().into(),
            port: options["port"].as_u64().and_then(|port| u16::try_from(port).ok()),
            identity_files: strings(&options["privateKeys"])
                .iter()
                .map(|path| path.strip_prefix("file://").unwrap_or(path).to_string())
                .collect(),
            jumps: text(&options["jumpHost"])
                .map(|id| Jump::Profile { id: format!("{ID_PREFIX}{id}") })
                .into_iter()
                .collect(),
        },
        "local" => Target::Local {
            program: text(&options["command"])?.into(),
            args: strings(&options["args"]),
            cwd: text(&options["cwd"]).unwrap_or_default().into(),
        },
        _ => return None,
    };
    let name = text(&entry["name"])?.to_string();
    let group = text(&entry["group"]).unwrap_or_default();
    let icon = entry["icon"].as_str().unwrap_or_default();
    let fixed_title = entry["disableDynamicTitle"]
        .as_bool()
        .or_else(|| config["profileDefaults"][kind]["disableDynamicTitle"].as_bool())
        .unwrap_or(false);
    let id = text(&entry["id"]).map_or_else(|| format!("{kind}:{name}"), String::from);
    Some((
        entry["weight"].as_i64().unwrap_or(0),
        Profile {
            id: format!("{ID_PREFIX}{id}"),
            group: groups.get(group).copied().unwrap_or_default().into(),
            icon: match () {
                () if icon.contains("key") => ProfileIcon::Key,
                () if icon.contains("desktop") => ProfileIcon::Monitor,
                () if icon.contains("server") || kind == "ssh" => ProfileIcon::Server,
                () => ProfileIcon::Terminal,
            },
            color: color(&entry["color"]).unwrap_or_default(),
            name,
            fixed_title,
            target,
        },
    ))
}

fn strings(value: &Value) -> Vec<String> {
    let entries = value.as_array().into_iter().flatten();
    entries.filter_map(text).map(String::from).collect()
}

fn note_unsupported(entry: &Value, skipped: &mut BTreeSet<String>) {
    let options = &entry["options"];
    let filled = |key: &str| options[key].as_array().is_some_and(|list| !list.is_empty());
    if text(&options["password"]).is_some() {
        skipped.insert("Saved passwords: ssh asks for them instead".into());
    }
    if filled("forwardedPorts") {
        skipped.insert("Port forwards: set them in ~/.ssh/config".into());
    }
    if filled("scripts") {
        skipped.insert("Login scripts".into());
    }
    if text(&options["proxyCommand"]).is_some() || text(&options["socksProxyHost"]).is_some() {
        skipped.insert("Proxies: set them in ~/.ssh/config".into());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = include_str!("../tests/tabby.yaml");

    fn imported() -> (Settings, ImportSummary) {
        let mut settings = Settings::default();
        let summary = import(SAMPLE, &mut settings).unwrap();
        (settings, summary)
    }

    #[test]
    fn carries_over_terminal_settings() {
        let (settings, _) = imported();
        assert_eq!(settings.font_family, "FiraCode Nerd Font");
        assert_eq!((settings.font_size, settings.font_weight, settings.line_padding), (14.0, 400, 2));
        assert_eq!(settings.cursor_style, CursorStyle::Underline);
        assert_eq!(settings.right_click, RightClick::Menu);
        assert_eq!(settings.scrollback_lines, 12_000);
        let theme = settings.themes.iter().find(|theme| theme.id == settings.theme).unwrap();
        let dusk = &theme.dark.terminal;
        assert_eq!(theme.name, "Dusk");
        assert_eq!((dusk.cursor.as_str(), dusk.colors[1].as_str()), ("#ffcc00", "#ff0000"));
        assert_eq!(theme.light, Theme::default_theme().light);
        assert_eq!(theme.dark.interface, Theme::default_theme().dark.interface);
        assert!(settings.themes.iter().all(Theme::is_valid));
    }

    #[test]
    fn carries_over_profiles_with_groups_in_order() {
        let (settings, summary) = imported();
        assert_eq!((summary.added, summary.groups), (3, 1));
        let names: Vec<_> = settings.profiles.iter().map(|profile| profile.name.as_str()).collect();
        assert_eq!(names, ["box-b", "box-a", "Notes"]);
        let first = &settings.profiles[1];
        assert_eq!((first.group.as_str(), first.icon, first.fixed_title), ("Example", ProfileIcon::Key, true));
        assert_eq!(
            first.target,
            Target::Ssh {
                host: "a.example.test".into(),
                user: "tester".into(),
                port: Some(2222),
                identity_files: vec!["/keys/example".into()],
                jumps: vec![Jump::Profile { id: "tabby:ssh:custom:box-b:2".into() }],
            }
        );
    }

    #[test]
    fn importing_twice_changes_nothing_and_keeps_own_profiles() {
        let (mut settings, _) = imported();
        settings.profiles.insert(0, Profile { id: "own".into(), ..settings.profiles[0].clone() });
        settings.profiles[1].name = "renamed here".into();
        let summary = import(SAMPLE, &mut settings).unwrap();
        assert_eq!((summary.added, summary.updated, summary.unchanged), (0, 1, 2));
        assert_eq!(settings.profiles.len(), 4);
        assert_eq!(settings.profiles[0].id, "own");
        let before = settings.clone();
        import(SAMPLE, &mut settings).unwrap();
        assert_eq!(settings, before);
    }

    #[test]
    fn carries_over_shortcuts_and_names_what_it_cannot() {
        let (settings, summary) = imported();
        assert_eq!(settings.shortcuts["newTab"], ["Ctrl+Shift+T", "Ctrl+A C"]);
        assert_eq!(settings.shortcuts["renameTab"], ["F2"]);
        assert_eq!(settings.shortcuts["zoomOut"], ["Ctrl+-", "Ctrl+Shift+-"]);
        assert_eq!(settings.shortcuts["focusLeft"], ["Ctrl+Alt+Left"]);
        assert!(!settings.shortcuts.contains_key("clear"));
        assert!(summary.skipped.iter().any(|note| note.contains("toggle-window")));
        assert!(summary.skipped.iter().any(|note| note.contains("serial")));
    }

    #[test]
    fn never_copies_or_reports_a_saved_password() {
        let (settings, summary) = imported();
        let saved = serde_json::to_string(&settings).unwrap() + &summary.skipped.join("\n");
        assert!(!saved.contains("hunter2"));
        assert!(summary.skipped.iter().any(|note| note.starts_with("Saved passwords")));
    }

    #[test]
    fn a_broken_file_changes_nothing_and_is_not_quoted() {
        let mut settings = Settings::default();
        let error = import("profiles: [secret-host\n  : :", &mut settings).unwrap_err();
        assert!(!error.contains("secret-host"));
        assert_eq!(settings, Settings::default());
        assert!(import("", &mut settings).is_err());
    }

    #[test]
    fn shortcut_syntax() {
        assert_eq!(shortcut("Ctrl-Shift-,").as_deref(), Some("Ctrl+Shift+,"));
        assert_eq!(shortcut("Ctrl-Alt-Shift-I").as_deref(), Some("Ctrl+Alt+Shift+I"));
        assert_eq!(shortcut("F11").as_deref(), Some("F11"));
        assert_eq!(shortcut("Ctrl--").as_deref(), Some("Ctrl+-"));
        assert_eq!(shortcut("Ctrl-Shift"), None);
    }

    /// Prints counts only. Run by hand: cargo test real_config -- --ignored --nocapture
    #[test]
    #[ignore = "reads this machine's own Tabby config"]
    fn real_config() {
        let path = crate::config::home().join(".config/tabby/config.yaml");
        let yaml = std::fs::read_to_string(path).unwrap();
        let mut settings = Settings::default();
        let first = import(&yaml, &mut settings).unwrap();
        println!(
            "added {}, groups {}, shortcuts {}, notes {:?}",
            first.added, first.groups, first.shortcuts, first.skipped
        );
        let second = import(&yaml, &mut settings).unwrap();
        println!("again: added {}, unchanged {}", second.added, second.unchanged);
        assert_eq!((second.added, second.updated), (0, 0));
        assert_eq!(settings.profiles.len(), first.added);
    }
}
