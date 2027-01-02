//! What the app was started with, and what its window needs to begin.

use std::path::Path;

use serde::Serialize;
use ts_rs::TS;

use crate::config::{self, Current, SavedTabs};
use crate::tabby::ImportSummary;
use crate::theme::Theme;

/// What `terminal` was asked to open, and where: a command, a saved profile, or a shell.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct CommandLine {
    pub command: Option<Vec<String>>,
    /// The ID of a saved profile.
    pub profile: Option<String>,
    pub cwd: String,
}

pub const USAGE: &str = "\
terminal               open a window, or a tab in the open one
terminal --profile ID  open a saved profile in a tab
terminal COMMAND ...   run a command in a tab; -e or -- may come first
terminal --version     say which version this is";

/// What these arguments ask for, if anything, or None for an option that doesn't exist.
/// Started from a folder other than home, a plain shell opens there. The desktop may start programs in /.
pub fn command_line(args: &[String], cwd: String) -> Option<Option<CommandLine>> {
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
pub struct Startup {
    pub current: Current,
    /// The theme the app starts with.
    pub default_theme: Theme,
    /// Others that come with the app, until they are chosen and are in the settings.
    pub more_themes: Vec<Theme>,
    pub tabs: SavedTabs,
    pub first_run: bool,
    /// Where a settings file that could not be read was kept.
    pub set_aside: Option<String>,
    /// Whether Tabby has a config file to import.
    pub tabby_found: bool,
    pub home: String,
    pub system_dark: bool,
    /// Whether programs run on this computer, or only on servers.
    pub local_shells: bool,
    pub opened_with: Option<CommandLine>,
}

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Imported {
    pub current: Current,
    pub summary: ImportSummary,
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
