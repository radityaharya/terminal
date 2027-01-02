//! What this copy is and what it runs on.

use std::path::Path;

use serde::Serialize;
use ts_rs::TS;

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct About {
    pub version: String,
    /// Such as “Ubuntu 24.04 LTS”.
    pub system: String,
    /// The desktop and how windows are drawn on it, such as “GNOME, wayland”.
    pub desktop: String,
    pub web_kit: String,
    pub settings_folder: String,
}

/// The value of one line of `/etc/os-release`, which is written the way a shell reads it.
fn value(text: &str, name: &str) -> Option<String> {
    let line = text.lines().find_map(|line| line.strip_prefix(name)?.strip_prefix('='))?.trim();
    let bare = ['"', '\''].iter().find_map(|&quote| line.strip_prefix(quote)?.strip_suffix(quote)).unwrap_or(line);
    let mut read = String::new();
    let mut chars = bare.chars();
    while let Some(char) = chars.next() {
        read.extend(if char == '\\' { chars.next() } else { Some(char) });
    }
    (!read.is_empty()).then_some(read)
}

fn system() -> String {
    if cfg!(target_os = "android") {
        return "Android".into();
    }
    let read = |path| value(&std::fs::read_to_string(path).ok()?, "PRETTY_NAME");
    read("/etc/os-release").or_else(|| read("/usr/lib/os-release")).unwrap_or_else(|| "Linux".into())
}

pub fn about(settings_folder: &Path) -> About {
    let desktop = ["XDG_CURRENT_DESKTOP", "XDG_SESSION_TYPE"].map(|name| std::env::var(name).unwrap_or_default());
    About {
        version: crate::VERSION.into(),
        system: system(),
        desktop: desktop.into_iter().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(", "),
        web_kit: String::new(),
        settings_folder: settings_folder.display().to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_name_of_the_system() {
        let text = "NAME=x\nPRETTY_NAME=\"Ubuntu 24.04 LTS\"\nPRETTY_NAME_TOO=no\n";
        assert_eq!(value(text, "PRETTY_NAME").as_deref(), Some("Ubuntu 24.04 LTS"));
        assert_eq!(value("PRETTY_NAME=Arch", "PRETTY_NAME").as_deref(), Some("Arch"));
        assert_eq!(value(r#"PRETTY_NAME="a \"b\" \$c""#, "PRETTY_NAME").as_deref(), Some("a \"b\" $c"));
        assert_eq!(value("PRETTY_NAME=\"\"", "PRETTY_NAME"), None);
    }
}
