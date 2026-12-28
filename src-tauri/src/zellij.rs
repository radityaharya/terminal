//! Zellij's sessions on this computer or on a pane's server. Everything goes through one fixed script for
//! plain `sh`, so it works the same in both places, and a session's name is never a part of a command.

use std::process::Command;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;
use ts_rs::TS;

use crate::launch::quote;
use crate::share::{Connection, Output, Program, Shares, blocking, find_here, finish};

const ZELLIJ: Program = Program {
    name: "zellij",
    folders: &["~/.cargo/bin", "/home/linuxbrew/.linuxbrew/bin", "~/.linuxbrew/bin", "~/.nix-profile/bin", "/run/current-system/sw/bin"],
    env: &[],
};
/// The most a list may hold. Whoever has more sessions has other troubles.
const MOST: u64 = 256 * 1024;
const ANSWER: Duration = Duration::from_secs(20);
const MARK: &str = "@rh ";
/// The oldest that can bring a session back and end one for good, and the oldest that saves when asked to.
const OLDEST: (u32, u32) = (0, 39);
const SAVES: (u32, u32) = (0, 44);
/// The oldest that can be told which pane to show. The patch release matters here.
const FOCUSES: (u32, u32, u32) = (0, 44, 1);

/// An attach ends with 0 when the session still runs, 6 when it ended and can be brought back and 7
/// when it is gone. Only `revive` brings an ended one back, and `attach` ends with 6 for it. One that doesn't happen ends with 3 when the session isn't there, 4 when a new one's
/// name is taken, and 5 when Zellij isn't there.
///
/// Its words are the program, what to do, the session and one more. They come written by `plain`.
/// The login shell that gets it may be fish or csh, so it is one line without single quotes, double
/// backslashes or exclamation marks.
///
/// `state` says what a session is by its whole name, as Zellij itself also takes the start of one.
const SCRIPT: &str = concat!(
    r#"z=$(printf "%b" "$1"); n=$(printf "%b" "$3"); m=$(printf "%b" "$4"); "#,
    r#"unset ZELLIJ ZELLIJ_SESSION_NAME ZELLIJ_PANE_ID; "#,
    r#"tell() { printf "%s\n" "@rh $1"; }; say() { tell "$1"; exit; }; "#,
    r#"failed() { say "failed $(printf "%s" "$1" | tr "\n" " ")"; }; "#,
    r#"list() { "$z" list-sessions -n 2>/dev/null </dev/null; }; "#,
    r#"state() { list | { s=none; while IFS= read -r l; do b=${l%" [Created "*}; e=${l##*" [Created "}; "#,
    r#"if [ "$b" = "$1" ]; then case "$e" in *EXITED*) s=ended;; *) s=running;; esac; fi; done; echo $s; }; }; "#,
    // A change shows in the list a moment after the command that made it.
    r#"until_is() { for i in 1 2 3 4 5 6 7 8 9 10; do s=$(state "$1"); case " $2 " in *" $s "*) return 0;; esac; sleep 0.2 2>/dev/null || sleep 1; done; return 1; }; "#,
    // Says by its code how the session was left, as a server may be out of reach right after.
    // Going somewhere needs a key that a user's config may have turned off for this client.
    r#"open() { k="--support-kitty-keyboard-protocol true"; case "$("$z" --version 2>/dev/null </dev/null)" in "zellij 0.3"*|"zellij 0.4"[0-3]*) k=;; esac; "#,
    r#""$z" attach -c "$n" options --on-force-close detach $k; c=$?; [ $c = 0 ] || exit $c; sleep 0.3 2>/dev/null || sleep 1; case "$(state "$n")" in ended) exit 6;; none) exit 7;; esac; exit 0; }; "#,
    r#"command -v "$z" >/dev/null 2>&1 || { case "$2" in attach|revive|create) exit 5;; esac; say missing; }; "#,
    r#"case "$2" in "#,
    r#"list) v=$("$z" --version 2>/dev/null </dev/null); t=; command -v timeout >/dev/null 2>&1 && t="timeout 5"; "#,
    r#"if o=$(list); then :; else o=; e=$("$z" list-sessions -n 2>&1 >/dev/null </dev/null); case "$e" in ""|*"No active"*) ;; *) tell "version $v"; failed "$e";; esac; fi; "#,
    r#"tell "version $v"; [ -z "$o" ] || printf "%s\n" "$o" | while IFS= read -r l; do c=-; b=${l%" [Created "*}; e=${l##*" [Created "}; "#,
    r#"case "$e" in *EXITED*) ;; *) c=$($t "$z" "--session=$b" action list-clients 2>/dev/null </dev/null) && c=$(printf "%s\n" "$c" | grep -c "^[0-9]") || [ "$c" = 0 ] || c=-;; esac; "#,
    r#"tell "session $c $l"; done; say end;; "#,
    // Of what Zellij says only the lines that are shown come back, which is a tenth of it.
    r#"detail) [ "$(state "$n")" = running ] || say gone; "#,
    r#"t=$("$z" "--session=$n" action list-tabs --json 2>&1 </dev/null) || failed "$t"; "#,
    r#"o=$("$z" "--session=$n" action list-panes --json --all 2>&1 </dev/null) || failed "$o"; "#,
    r#"printf "%s\n" "$t" | grep -E "^(  [{]|    \"(tab_id|active)\": )" | sed "s/^/@rh tab /"; "#,
    r#"printf "%s\n" "$o" | grep -E "^(  [{]|    \"(id|is_plugin|is_floating|is_suppressed|exited|title|pane_x|pane_y|pane_rows|pane_columns|pane_command|terminal_command|tab_id|tab_position|tab_name)\": )" | sed "s/^/@rh pane /"; say end;; "#,
    r#"attach) case "$(state "$n")" in none) exit 3;; ended) exit 6;; esac; open;; "#,
    r#"revive) [ "$(state "$n")" = none ] && exit 3; open;; "#,
    r#"create) [ "$(state "$n")" = none ] || exit 4; open;; "#,
    r#"end) [ "$(state "$n")" = running ] || say gone; "#,
    r#"if [ "$m" = save ]; then o=$("$z" "--session=$n" action save-session 2>&1 </dev/null) || say "unsaved $(printf "%s" "$o" | tr "\n" " ")"; fi; "#,
    r#"o=$("$z" kill-session -- "$n" 2>&1 </dev/null) || failed "$o"; until_is "$n" "ended none" || failed "$o"; say "done $s";; "#,
    r#"delete) case "$(state "$n")" in none) say gone;; running) say running;; esac; "#,
    r#"o=$("$z" delete-session -- "$n" 2>&1 </dev/null) || failed "$o"; until_is "$n" none || failed "$o"; say "done none";; "#,
    r#"rename) [ "$(state "$n")" = running ] || say gone; [ "$(state "$m")" = none ] || say taken; "#,
    r#"o=$("$z" "--session=$n" action rename-session -- "$m" 2>&1 </dev/null) || failed "$o"; until_is "$m" running || failed "$o"; say "done running";; "#,
    // It acts for whoever typed last there, so the app sends a key from its own pane first. While that
    // pane is naming something, the key's letters end up in the name.
    r#"go) [ "$(state "$n")" = running ] || say gone; sleep 0.1 2>/dev/null; "#,
    r#"case "$("$z" "--session=$n" action list-panes --json --all 2>/dev/null </dev/null)" in *"[57360u\""*) say naming;; esac; case "$m" in "#,
    r#"p*) o=$("$z" "--session=$n" action focus-pane-id "terminal_${m#p}" 2>&1 </dev/null) || case "$o" in *"already focused"*) ;; *) failed "$o";; esac;; "#,
    r#"*) o=$("$z" "--session=$n" action go-to-tab-by-id "${m#t}" 2>&1 </dev/null) || failed "$o";; esac; say "done running";; "#,
    r#"esac"#,
);

/// The sessions of one machine.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ZellijState {
    /// Where the program is there. Every action is given it back.
    program: String,
    version: String,
    /// Older than what can be managed, so there are no sessions here.
    too_old: bool,
    /// It can save a session at once. Older ones only do so by themselves, once a minute.
    saves: bool,
    /// It can be told to show a pane, and not only a tab.
    focuses: bool,
    sessions: Vec<ZellijSession>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ZellijSession {
    name: String,
    /// It has ended and can be brought back.
    ended: bool,
    /// How many look at it. Null when that can't be told.
    clients: Option<u32>,
    /// How long ago it was made, as Zellij words it: “2h 3m 5s”.
    age: String,
}

/// The tabs of a running session, in their order.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct ZellijTab {
    id: u32,
    name: String,
    /// The one last looked at.
    active: bool,
    panes: Vec<ZellijPaneBox>,
}

/// A pane and where it is in its tab, in cells.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct ZellijPaneBox {
    id: u32,
    /// What runs in it, or else empty.
    command: String,
    title: String,
    x: u32,
    y: u32,
    width: u32,
    height: u32,
    floating: bool,
    exited: bool,
}

#[derive(Clone, Debug, Deserialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ZellijAction {
    /// With `save`, nothing is ended when saving fails.
    End { save: bool },
    /// Only one that has ended already.
    Delete,
    Rename { to: String },
    /// Shows a tab, or a pane of it.
    Go { tab: u32, pane: Option<u32> },
}

/// What came of an action.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ZellijOutcome {
    /// After an end, `kept` says whether it can be brought back.
    Done { kept: bool },
    /// There is no such session any more, or it has ended meanwhile.
    Gone,
    /// It runs, so it isn't deleted.
    Running,
    /// Another session has the new name.
    Taken,
    /// It couldn't be saved, so it wasn't ended.
    Unsaved { reason: String },
    /// The pane it was asked from is naming a tab or pane, so nothing was moved.
    Naming,
}

/// The session a pane is attached to.
#[derive(Clone, Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ZellijAttach {
    program: String,
    name: String,
    /// It is new. Without this it has to be there already.
    create: bool,
    /// One that has ended is brought back. Without this it is left as it is.
    revive: bool,
}

/// A word that every login shell hands on unchanged, whatever is in it. The script's printf turns it back.
fn plain(word: &str) -> String {
    let own = |byte: u8| byte.is_ascii_alphanumeric() || b"/._-".contains(&byte);
    word.bytes().map(|byte| if own(byte) { char::from(byte).to_string() } else { format!("\\0{byte:03o}") }).collect()
}

fn words(program: &str, what: &str, name: &str, more: &str) -> Vec<String> {
    ["sh", "-c", SCRIPT, "sh", &plain(program), what, &plain(name), &plain(more)].map(String::from).to_vec()
}

/// Names that Zellij takes, and that are one line in its list. A leading dash would be read as an option.
pub fn usable(name: &str) -> bool {
    !matches!(name, "" | "." | "..") && !name.starts_with('-') && !name.contains(['/', '\u{2028}', '\u{2029}']) && !name.contains(char::is_control)
}

impl ZellijAttach {
    pub fn words(&self) -> Result<Vec<String>, String> {
        if !usable(&self.name) {
            return Err("This session’s name can’t be used.".into());
        }
        let what = match () {
            () if self.create => "create",
            () if self.revive => "revive",
            () => "attach",
        };
        Ok(words(&self.program, what, &self.name, ""))
    }
}

/// The numbers in “zellij 0.46.2”.
fn version(text: &str) -> Option<(u32, u32, u32)> {
    let mut numbers = text.trim().strip_prefix("zellij ")?.split('.');
    let first = (numbers.next()?.parse().ok()?, numbers.next()?.parse().ok()?);
    Some((first.0, first.1, numbers.next().and_then(|patch| patch.parse().ok()).unwrap_or(0)))
}

/// None when Zellij isn't there. What a login shell says of its own stands without a mark.
fn read_list(program: &str, out: &[u8]) -> Result<Option<ZellijState>, String> {
    let text = String::from_utf8_lossy(out);
    let mut state = None;
    let mut before = String::new();
    let mut complete = false;
    for line in text.lines() {
        let Some(line) = line.strip_prefix(MARK) else { continue };
        let (kind, rest) = line.split_once(' ').unwrap_or((line, ""));
        match (kind, &mut state) {
            ("missing", _) => return Ok(None),
            ("version", None) => {
                let numbers = version(rest).ok_or("Couldn’t read which version of Zellij this is.")?;
                state = Some(ZellijState {
                    program: program.into(),
                    version: rest.trim().trim_start_matches("zellij ").into(),
                    too_old: (numbers.0, numbers.1) < OLDEST,
                    saves: (numbers.0, numbers.1) >= SAVES,
                    focuses: numbers >= FOCUSES,
                    sessions: Vec::new(),
                });
            }
            ("failed", _) => return Err(rest.trim().into()),
            ("session", Some(state)) => {
                let (clients, line) = rest.split_once(' ').ok_or(UNREADABLE)?;
                // A name may hold a line break, so its start can stand on lines before.
                let Some((name, end)) = line.rsplit_once(" [Created ") else {
                    before.push_str(line);
                    before.push('\n');
                    continue;
                };
                let name = std::mem::take(&mut before) + name;
                let ended = end.contains("EXITED");
                let age = end.split_once(" ago]").map_or("", |(age, _)| age).into();
                state.sessions.push(ZellijSession { name, ended, clients: clients.parse().ok(), age });
            }
            ("end", Some(_)) => complete = true,
            _ => {}
        }
    }
    match state {
        Some(state) if state.too_old => Ok(Some(ZellijState { sessions: Vec::new(), ..state })),
        Some(state) if complete && before.is_empty() => Ok(Some(state)),
        _ => Err(UNREADABLE.into()),
    }
}

/// One object for each `{` line, with the fields that follow it.
fn objects<'a>(text: &'a str, kind: &'a str) -> Vec<serde_json::Map<String, serde_json::Value>> {
    let mut all: Vec<serde_json::Map<String, serde_json::Value>> = Vec::new();
    for line in text.lines().filter_map(|line| line.strip_prefix(MARK)?.strip_prefix(kind)?.strip_prefix(' ')) {
        if line.trim() == "{" {
            all.push(Default::default());
        } else if let Some(object) = all.last_mut()
            && let Ok(serde_json::Value::Object(field)) = serde_json::from_str(&format!("{{{}}}", line.trim().trim_end_matches(',')))
        {
            object.extend(field);
        }
    }
    all
}

/// None when the session doesn't run any more.
fn read_detail(out: &[u8]) -> Result<Option<Vec<ZellijTab>>, String> {
    let text = String::from_utf8_lossy(out);
    let last = text.lines().rev().find_map(|line| line.strip_prefix(MARK)).ok_or(UNREADABLE_TABS)?;
    match last.split_once(' ').unwrap_or((last, "")) {
        ("gone", _) => return Ok(None),
        ("missing", _) => return Err(MISSING.into()),
        ("failed", reason) => return Err(reason.trim().into()),
        ("end", _) => {}
        _ => return Err(UNREADABLE_TABS.into()),
    }
    let active: Vec<_> = objects(&text, "tab").into_iter().filter(|tab| tab.get("active").and_then(|active| active.as_bool()) == Some(true)).filter_map(|tab| tab.get("tab_id")?.as_u64()).collect();
    let mut tabs: std::collections::BTreeMap<u64, ZellijTab> = Default::default();
    for pane in objects(&text, "pane") {
        let flag = |key: &str| pane.get(key).and_then(|value| value.as_bool()).unwrap_or(false);
        let number = |key: &str| pane.get(key).and_then(|value| value.as_u64()).unwrap_or(0);
        let words = |key: &str| pane.get(key).and_then(|value| value.as_str()).unwrap_or_default().to_owned();
        // Zellij's own bars are plugins, and a hidden pane isn't part of the picture.
        if flag("is_plugin") || flag("is_suppressed") {
            continue;
        }
        let short = |key: &str| u32::try_from(number(key)).unwrap_or(0);
        let tab = tabs.entry(number("tab_position")).or_insert_with(|| ZellijTab { id: short("tab_id"), name: words("tab_name"), active: active.contains(&number("tab_id")), panes: Vec::new() });
        let command = Some(words("pane_command")).filter(|command| !command.is_empty()).unwrap_or_else(|| words("terminal_command"));
        tab.panes.push(ZellijPaneBox {
            id: short("id"),
            command,
            title: words("title"),
            x: short("pane_x"),
            y: short("pane_y"),
            width: short("pane_columns"),
            height: short("pane_rows"),
            floating: flag("is_floating"),
            exited: flag("exited"),
        });
    }
    Ok(Some(tabs.into_values().collect()))
}

const UNREADABLE_TABS: &str = "Couldn’t read its tabs and panes.";
const UNREADABLE: &str = "Couldn’t read the list of sessions.";
const MISSING: &str = "Zellij isn’t there any more.";

fn read_outcome(out: &[u8]) -> Result<ZellijOutcome, String> {
    let text = String::from_utf8_lossy(out);
    let line = text.lines().rev().find_map(|line| line.strip_prefix(MARK)).ok_or("Zellij didn’t say whether it worked.")?;
    let (kind, rest) = line.split_once(' ').unwrap_or((line, ""));
    let rest = rest.trim();
    match kind {
        "done" => Ok(ZellijOutcome::Done { kept: rest == "ended" }),
        "gone" => Ok(ZellijOutcome::Gone),
        "running" => Ok(ZellijOutcome::Running),
        "taken" => Ok(ZellijOutcome::Taken),
        "unsaved" => Ok(ZellijOutcome::Unsaved { reason: rest.into() }),
        "naming" => Ok(ZellijOutcome::Naming),
        "missing" => Err(MISSING.into()),
        _ if rest.is_empty() => Err("Zellij couldn’t do it, and didn’t say why.".into()),
        _ => Err(rest.into()),
    }
}

/// The connection of a server, or nothing for this computer.
fn server(shares: &Shares, machine: Option<&str>) -> Result<Option<Arc<Connection>>, String> {
    machine.map(|machine| shares.find(machine)).transpose()
}

fn run(server: Option<&Connection>, words: &[String]) -> Result<Output, String> {
    if let Some(server) = server {
        let line: Vec<_> = words.iter().map(|word| quote(word)).collect();
        return server.run(&line.join(" "), MOST, ANSWER);
    }
    let mut command = Command::new(&words[0]);
    command.args(&words[1..]);
    finish(command, MOST, ANSWER).map_err(|_| "Zellij took too long to answer.".into())
}

/// Null when Zellij isn't there.
#[tauri::command]
pub async fn zellij_state(shares: State<'_, Shares>, machine: Option<String>) -> Result<Option<ZellijState>, String> {
    let server = server(&shares, machine.as_deref())?;
    blocking(move || {
        let program = match &server {
            Some(server) => server.find(&ZELLIJ)?,
            None => find_here(&ZELLIJ),
        };
        let Some(program) = program else { return Ok(None) };
        let done = run(server.as_deref(), &words(&program, "list", "", ""))?;
        read_list(&program, &done.out)
    })
    .await
}

/// Null when the session doesn't run any more. Needs Zellij 0.44.
#[tauri::command]
pub async fn zellij_detail(shares: State<'_, Shares>, machine: Option<String>, program: String, name: String) -> Result<Option<Vec<ZellijTab>>, String> {
    if !usable(&name) {
        return Err("This session’s name can’t be used.".into());
    }
    let words = words(&program, "detail", &name, "");
    let server = server(&shares, machine.as_deref())?;
    blocking(move || read_detail(&run(server.as_deref(), &words)?.out)).await
}

#[tauri::command]
pub async fn zellij_act(
    shares: State<'_, Shares>,
    machine: Option<String>,
    program: String,
    name: String,
    action: ZellijAction,
) -> Result<ZellijOutcome, String> {
    let words = act(&program, &name, &action)?;
    let server = server(&shares, machine.as_deref())?;
    blocking(move || read_outcome(&run(server.as_deref(), &words)?.out)).await
}

fn act(program: &str, name: &str, action: &ZellijAction) -> Result<Vec<String>, String> {
    // One that starts with a dash can be renamed, which is the way to use it again.
    let renamed = matches!(action, ZellijAction::Rename { .. });
    if !usable(name) && !(renamed && usable(name.trim_start_matches('-'))) {
        return Err("This session’s name can’t be used.".into());
    }
    Ok(match action {
        ZellijAction::End { save } => words(program, "end", name, if *save { "save" } else { "" }),
        ZellijAction::Delete => words(program, "delete", name, ""),
        ZellijAction::Rename { to } if usable(to) => words(program, "rename", name, to),
        ZellijAction::Rename { .. } => return Err("A session can’t have this name.".into()),
        ZellijAction::Go { tab, pane } => words(program, "go", name, &pane.map_or_else(|| format!("t{tab}"), |pane| format!("p{pane}"))),
    })
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::{Path, PathBuf};

    use super::*;

    /// Stands in for Zellij: its sessions are lines in a file, and it notes what it was asked.
    /// It also takes the start of a name where the real one does.
    const FAKE: &str = r#"#!/bin/sh
cd "$(dirname "$0")" || exit 9
[ -z "$ZELLIJ$ZELLIJ_SESSION_NAME" ] || { echo "nested" >&2; exit 101; }
for word; do printf '<%s>' "$word"; done >> asked; echo >> asked
case "$1" in
attach) if [ -s after ]; then cp after sessions; fi; exit 0;;
--version) cat version; exit;;
list-sessions) [ -s broken ] && { cat broken >&2; exit 1; }; [ -s sessions ] || { echo "No active zellij sessions found." >&2; exit 1; }; cat sessions; exit;;
--session=*) name=${1#--session=}; grep -qF -- "$name [" sessions || exit 1
  case "$3" in
  list-tabs) cat tabs; exit;;
  list-panes) [ -f panes ] && cat panes; exit 0;;
  list-clients) [ -s clients ] || exit 2; cat clients; exit;;
  save-session) [ -s unsaved ] && { cat unsaved >&2; exit 1; }; touch saved; exit 0;;
  focus-pane-id) exit 0;;
  go-to-tab-by-id) exit 0;;
  rename-session) OLD="$name [" NEW="$5 [" awk '{ old = ENVIRON["OLD"]; print index($0, old) == 1 ? ENVIRON["NEW"] substr($0, length(old) + 1) : $0 }' sessions > next; mv next sessions; exit;;
  esac;;
kill-session) [ "$2" = -- ] || exit 7; NAME="$3 [" awk -v kept="$(ls saved 2>/dev/null)" 'index($0, ENVIRON["NAME"]) != 1 { print; next } kept { print $0 "(EXITED - attach to resurrect)" }' sessions > next; mv next sessions; exit;;
delete-session) [ "$2" = -- ] || exit 7; NAME="$3 [" awk 'index($0, ENVIRON["NAME"]) != 1' sessions > next; mv next sessions; exit;;
esac
exit 2
"#;

    /// As 0.46.2 printed it, with names that are hard to read.
    const SESSIONS: &str = "test [Created 1s ago] (current) [Created 2s ago] \ntest اختبار الاسم [Created 1day 2h 3m 2s ago] \ntest-one [Created 2s ago] \ntest-one-two [Created 1s ago] (EXITED - attach to resurrect)\ntest 'q\\\" $(touch hacked)\\\\ ! [Created 2s ago] \n";
    const CLIENTS: &str = "CLIENT_ID  ZELLIJ_PANE_ID RUNNING_COMMAND\n7          plugin_4       zellij:configuration\n10         plugin_4       zellij:configuration\n";

    struct Fake {
        folder: tempfile::TempDir,
        shell: Vec<String>,
    }

    impl Fake {
        fn new(sessions: &str) -> Self {
            let folder = tempfile::Builder::new().prefix("a folder").tempdir().unwrap();
            let fake = Self { folder, shell: vec!["/bin/sh".into(), "-c".into()] };
            fs::write(fake.path("zellij"), FAKE).unwrap();
            fs::set_permissions(fake.path("zellij"), fs::Permissions::from_mode(0o755)).unwrap();
            for (name, text) in [("sessions", sessions), ("version", "zellij 0.46.2\n"), ("clients", CLIENTS), ("asked", "")] {
                fake.set(name, text);
            }
            fake
        }

        fn path(&self, name: &str) -> PathBuf {
            self.folder.path().join(name)
        }

        fn set(&self, name: &str, text: &str) {
            fs::write(self.path(name), text).unwrap();
        }

        fn text(&self, name: &str) -> String {
            fs::read_to_string(self.path(name)).unwrap()
        }

        fn program(&self) -> String {
            self.path("zellij").display().to_string()
        }

        /// As a server's login shell gets it.
        fn run(&self, words: &[String]) -> Output {
            let line: Vec<_> = words.iter().map(|word| quote(word)).collect();
            let mut command = Command::new(&self.shell[0]);
            command.args(&self.shell[1..]).arg(line.join(" ")).current_dir(self.folder.path());
            command.env("ZELLIJ", "0").env("ZELLIJ_SESSION_NAME", "test-one");
            finish(command, MOST, ANSWER).unwrap()
        }

        fn list(&self) -> Result<Option<ZellijState>, String> {
            let program = self.program();
            read_list(&program, &self.run(&words(&program, "list", "", "")).out)
        }

        fn act(&self, name: &str, action: ZellijAction) -> Result<ZellijOutcome, String> {
            read_outcome(&self.run(&act(&self.program(), name, &action)?).out)
        }

        fn sessions(&self) -> Vec<(String, bool)> {
            self.list().unwrap().unwrap().sessions.into_iter().map(|session| (session.name, session.ended)).collect()
        }
    }

    #[test]
    fn reads_every_session_whatever_its_name() {
        let state = Fake::new(SESSIONS).list().unwrap().unwrap();
        let session = |name: &str, ended, clients, age: &str| ZellijSession { name: name.into(), ended, clients, age: age.into() };
        assert_eq!(state.version, "0.46.2");
        assert!(state.saves && !state.too_old);
        assert_eq!(
            state.sessions,
            [
                session("test [Created 1s ago] (current)", false, Some(2), "2s"),
                session("test اختبار الاسم", false, Some(2), "1day 2h 3m 2s"),
                session("test-one", false, Some(2), "2s"),
                session("test-one-two", true, None, "1s"),
                session("test 'q\\\" $(touch hacked)\\\\ !", false, Some(2), "2s"),
            ]
        );
    }

    #[test]
    fn a_name_of_two_lines_is_one_session_that_cannot_be_used() {
        let fake = Fake::new("test\nline [Created 0s ago] \ntest-one [Created 0s ago] \n");
        assert_eq!(fake.sessions(), [("test\nline".into(), false), ("test-one".into(), false)]);
        for name in ["test\nline", "a\u{1b}[31m", "a/b", "", ".", "..", "-x", "a\u{2028}b"] {
            assert!(!usable(name), "{name:?}");
            assert!(fake.act(name, ZellijAction::Delete).is_err());
            assert!(ZellijAttach { program: "zellij".into(), name: name.into(), create: true, revive: false }.words().is_err());
        }
        assert!(usable("test اختبار الاسم") && usable("a b") && usable("...") && usable("a-"));
    }

    #[test]
    fn no_sessions_no_zellij_and_trouble_are_told_apart() {
        let fake = Fake::new("");
        assert_eq!(fake.sessions(), []);
        fake.set("broken", "Error occurred: something\nelse");
        assert_eq!(fake.list().unwrap_err(), "Error occurred: something else");
        fs::remove_file(fake.path("zellij")).unwrap();
        assert_eq!(fake.list(), Ok(None));
        assert!(read_list("zellij", b"Welcome!\n").is_err());
        assert!(read_list("zellij", b"@rh version zellij 0.46.2\n@rh session 1 a [Created 1s ago] \n").is_err(), "the end is missing");
        assert!(read_list("zellij", b"@rh version zellij 0.46.2\n@rh session 1 something else\n@rh end\n").is_err());
    }

    #[test]
    fn older_versions_do_what_they_can() {
        let fake = Fake::new(SESSIONS);
        fake.set("version", "zellij 0.41.2\n");
        assert!(!fake.list().unwrap().unwrap().saves);
        // It doesn't know the command that lists who is attached.
        fake.set("version", "zellij 0.39.2\n");
        fake.set("clients", "");
        let state = fake.list().unwrap().unwrap();
        assert!(!state.too_old && state.sessions.len() == 5 && state.sessions.iter().all(|session| session.clients.is_none()));
        fake.set("version", "zellij 0.38.2\n");
        let state = fake.list().unwrap().unwrap();
        assert!(state.too_old && state.sessions.is_empty());
        assert_eq!(version("zellij 1.0.0"), Some((1, 0, 0)));
        assert_eq!(version("something 0.46.2"), None);
    }

    #[test]
    fn nobody_attached_is_not_the_same_as_not_known() {
        let fake = Fake::new("test-one [Created 2s ago] \n");
        fake.set("clients", "CLIENT_ID  ZELLIJ_PANE_ID RUNNING_COMMAND\n");
        assert_eq!(fake.list().unwrap().unwrap().sessions[0].clients, Some(0));
    }

    #[test]
    fn ends_only_after_saving() {
        let fake = Fake::new("test-one [Created 2s ago] \ntest-one-two [Created 2s ago] \n");
        fake.set("unsaved", "No room\nleft");
        assert_eq!(fake.act("test-one", ZellijAction::End { save: true }), Ok(ZellijOutcome::Unsaved { reason: "No room left".into() }));
        assert!(!fake.text("asked").contains("kill-session"));
        assert_eq!(fake.act("test-one", ZellijAction::End { save: false }), Ok(ZellijOutcome::Done { kept: false }));
        assert_eq!(fake.sessions(), [("test-one-two".into(), false)]);
        fake.set("unsaved", "");
        assert_eq!(fake.act("test-one-two", ZellijAction::End { save: true }), Ok(ZellijOutcome::Done { kept: true }));
        assert_eq!(fake.sessions(), [("test-one-two".into(), true)]);
        assert_eq!(fake.act("test-one-two", ZellijAction::End { save: true }), Ok(ZellijOutcome::Gone));
    }

    #[test]
    fn a_name_is_never_taken_for_the_start_of_another() {
        let fake = Fake::new("test-cc [Created 2s ago] \ntest-dd [Created 2s ago] (EXITED - attach to resurrect)\n");
        assert_eq!(fake.act("test-c", ZellijAction::End { save: true }), Ok(ZellijOutcome::Gone));
        assert_eq!(fake.act("test-d", ZellijAction::Delete), Ok(ZellijOutcome::Gone));
        assert_eq!(fake.act("test-c", ZellijAction::Rename { to: "x".into() }), Ok(ZellijOutcome::Gone));
        let attach = |name: &str, create| {
            fake.set("asked", "");
            fake.run(&ZellijAttach { program: fake.program(), name: name.into(), create, revive: true }.words().unwrap());
            fake.text("asked").contains("<attach>")
        };
        assert!(!attach("test-c", false) && attach("test-cc", false) && attach("test-dd", false));
        assert!(attach("test-c", true) && !attach("test-cc", true) && !attach("test-dd", true));
    }

    #[test]
    fn an_attach_says_how_the_session_was_left() {
        let fake = Fake::new("test-one [Created 2s ago] \n");
        for (after, code) in [("", 0), ("test-one [Created 2s ago] (EXITED - attach to resurrect)\n", 6), ("other [Created 2s ago] \n", 7)] {
            fake.set("sessions", "test-one [Created 2s ago] \n");
            fake.set("after", after);
            let words = ZellijAttach { program: fake.program(), name: "test-one".into(), create: false, revive: false }.words().unwrap();
            let line: Vec<_> = words.iter().map(|word| quote(word)).collect();
            let status = Command::new("/bin/sh").args(["-c", &line.join(" ")]).current_dir(fake.folder.path()).status().unwrap();
            assert_eq!(status.code(), Some(code), "{after}");
        }
    }

    #[test]
    fn an_ended_session_comes_back_only_when_asked_to() {
        let fake = Fake::new("test-one [Created 2s ago] (EXITED - attach to resurrect)\n");
        let attach = |revive| {
            fake.set("asked", "");
            let words = ZellijAttach { program: fake.program(), name: "test-one".into(), create: false, revive }.words().unwrap();
            let line: Vec<_> = words.iter().map(|word| quote(word)).collect();
            let status = Command::new("/bin/sh").args(["-c", &line.join(" ")]).current_dir(fake.folder.path()).status().unwrap();
            (status.code(), fake.text("asked").contains("<attach>"))
        };
        assert_eq!(attach(false), (Some(6), false));
        assert!(attach(true).1);
    }

    #[test]
    fn goes_to_a_tab_or_a_pane_of_a_running_session() {
        let fake = Fake::new("test-one [Created 2s ago] \n");
        for (pane, asked) in [(None, "<action><go-to-tab-by-id><4>"), (Some(7), "<action><focus-pane-id><terminal_7>")] {
            fake.set("asked", "");
            assert_eq!(fake.act("test-one", ZellijAction::Go { tab: 4, pane }), Ok(ZellijOutcome::Done { kept: false }));
            assert!(fake.text("asked").contains(asked), "{}", fake.text("asked"));
        }
        assert_eq!(fake.act("test", ZellijAction::Go { tab: 0, pane: None }), Ok(ZellijOutcome::Gone));
        // As JSON words a name that the key's letters were typed into.
        fake.set("panes", "[\n  {\n    \"title\": \"work[57360u\",\n  }\n]\n");
        fake.set("asked", "");
        assert_eq!(fake.act("test-one", ZellijAction::Go { tab: 4, pane: None }), Ok(ZellijOutcome::Naming));
        assert!(!fake.text("asked").contains("go-to-tab"));
    }

    #[test]
    fn tabs_and_panes_are_read_without_what_is_nested() {
        let fake = Fake::new("test-one [Created 2s ago] \n");
        fake.set("tabs", "[\n  {\n    \"active\": false,\n    \"tab_id\": 0\n  },\n  {\n    \"active\": true,\n    \"tab_id\": 4\n  }\n]\n");
        let pane = |tab: u32, more: &str| format!("  {{\n    \"tab_id\": {tab},\n    \"tab_position\": {},\n    \"tab_name\": \"watch \\\"q\\\"\",\n{more}    \"attention\": {{\n      \"title\": \"nested\"\n    }},\n    \"pane_columns\": 80\n  }}", u32::from(tab != 0));
        let panes = [pane(4, "    \"title\": \"Pane #1\",\n    \"pane_command\": \"nvim src\",\n"), pane(0, "    \"is_plugin\": true,\n"), pane(0, "    \"is_floating\": true,\n    \"terminal_command\": \"htop\",\n")];
        fake.set("panes", &format!("[\n{}\n]\n", panes.join(",\n")));
        let out = fake.run(&words(&fake.program(), "detail", "test-one", ""));
        let tabs = read_detail(&out.out).unwrap().unwrap();
        assert_eq!(tabs.iter().map(|tab| (tab.name.as_str(), tab.active, tab.panes.len())).collect::<Vec<_>>(), [("watch \"q\"", false, 1), ("watch \"q\"", true, 1)]);
        assert_eq!((tabs[0].panes[0].command.as_str(), tabs[0].panes[0].floating, tabs[0].panes[0].width), ("htop", true, 80));
        assert_eq!((tabs[1].panes[0].command.as_str(), tabs[1].panes[0].title.as_str()), ("nvim src", "Pane #1"));
        assert_eq!(read_detail(&fake.run(&words(&fake.program(), "detail", "test-on", "")).out).unwrap(), None);
    }

    #[test]
    fn an_attach_without_zellij_says_so_by_its_code_alone() {
        let fake = Fake::new("");
        fs::remove_file(fake.path("zellij")).unwrap();
        let done = fake.run(&ZellijAttach { program: fake.program(), name: "test-one".into(), create: true, revive: false }.words().unwrap());
        assert!(!done.ok && done.out.is_empty());
    }

    #[test]
    fn deletes_only_what_has_ended_and_renames_only_to_a_free_name() {
        let fake = Fake::new("-a [Created 2s ago] \nb [Created 2s ago] \nc [Created 2s ago] (EXITED - attach to resurrect)\n");
        assert_eq!(fake.act("b", ZellijAction::Delete), Ok(ZellijOutcome::Running));
        assert_eq!(fake.act("b", ZellijAction::Rename { to: "c".into() }), Ok(ZellijOutcome::Taken));
        assert_eq!(fake.act("c", ZellijAction::Delete), Ok(ZellijOutcome::Done { kept: false }));
        assert_eq!(fake.act("-a", ZellijAction::Rename { to: "a اسم".into() }), Ok(ZellijOutcome::Done { kept: false }));
        assert!(fake.act("b", ZellijAction::Rename { to: "-b".into() }).is_err());
        assert_eq!(fake.sessions(), [("a اسم".into(), false), ("b".into(), false)]);
    }

    /// Every shell a server may greet with, where this computer has it.
    #[test]
    fn hostile_names_pass_through_any_login_shell() {
        let name = "it's \"$(touch hacked)\" `touch hacked` \\\\ \\' ! $HOME ; * اسم";
        for shell in [&["/bin/sh"][..], &["dash"], &["busybox", "sh"], &["bash"], &["zsh"], &["fish"], &["tcsh"]] {
            if Command::new(shell[0]).args(&shell[1..]).args(["-c", "true"]).output().is_err() {
                continue;
            }
            let mut fake = Fake::new(&format!("{name} [Created 2s ago] \n"));
            fake.shell = shell.iter().copied().chain(["-c"]).map(String::from).collect();
            assert_eq!(fake.sessions(), [(name.into(), false)], "{shell:?}");
            fake.set("asked", "");
            fake.run(&ZellijAttach { program: fake.program(), name: name.into(), create: false, revive: false }.words().unwrap());
            assert!(fake.text("asked").contains(&format!("<attach><-c><{name}><options><--on-force-close><detach>")), "{shell:?}");
            assert_eq!(fake.act(name, ZellijAction::End { save: true }), Ok(ZellijOutcome::Done { kept: true }), "{shell:?}");
            assert!(!Path::new(&fake.path("hacked")).exists(), "{shell:?}");
        }
        assert!(!SCRIPT.contains(['\'', '\n', '!']) && !SCRIPT.contains("\\\\"));
        assert_eq!(plain("a b"), "a\\0040b");
    }
}
