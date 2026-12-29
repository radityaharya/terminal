//! Zellij's sessions on the server: listed, attached to in a terminal, started, ended and deleted.
//! Everything goes through one fixed script for plain `sh`, so a session's name is never a part of a
//! command. This is the desktop app's script, and the same words are read the same way here.

use crate::{Connection, CoreError, failed, quote};

const MARK: &str = "@rh ";
/// The oldest that can manage sessions. Older ones are only told so.
const OLDEST: (u32, u32) = (0, 39);
const UNREADABLE: &str = "Couldn’t read the list of sessions.";
const MISSING: &str = "Zellij isn’t there any more.";
const BAD_NAME: &str = "This session’s name can’t be used.";
/// Finds Zellij where a non-login shell leaves its folder out of PATH, as the desktop app does.
const FIND: &str = r#"p=$(command -v zellij 2>/dev/null); if [ -z "$p" ]; then for d in "$HOME/.cargo/bin" /home/linuxbrew/.linuxbrew/bin "$HOME/.linuxbrew/bin" "$HOME/.nix-profile/bin" /run/current-system/sw/bin; do if [ -x "$d/zellij" ]; then p="$d/zellij"; break; fi; done; fi; echo "$p""#;

/// The sessions of Zellij on the server.
#[derive(uniffi::Record)]
pub struct ZellijList {
    /// Where Zellij is on the server. Every action is given it back.
    pub program: String,
    pub version: String,
    /// Older than what can be managed, so `sessions` is empty.
    pub too_old: bool,
    pub sessions: Vec<ZellijSession>,
}

#[derive(uniffi::Record)]
pub struct ZellijSession {
    pub name: String,
    /// It has ended and can be brought back.
    pub ended: bool,
    /// How many terminals look at it. Missing when that can't be told.
    pub clients: Option<u32>,
    /// How long ago it was made, as Zellij words it, such as “2h 3m 5s”.
    pub age: String,
}

/// How a session is opened in a terminal.
#[derive(uniffi::Enum)]
pub enum ZellijMode {
    /// A session that runs.
    Attach,
    /// A session that has ended, brought back.
    Revive,
    /// A new session with a name nobody uses.
    Create,
}

/// What came of ending or deleting a session.
#[derive(uniffi::Enum)]
pub enum ZellijOutcome {
    /// After an end, `kept` says whether it can be brought back.
    Done { kept: bool },
    /// There is no such session any more, or it has ended meanwhile.
    Gone,
    /// It runs, so it isn't deleted.
    Running,
    /// It couldn't be saved, so it wasn't ended.
    Unsaved { reason: String },
}

/// A word that every login shell hands on unchanged, whatever is in it. The script's printf turns it back.
fn plain(word: &str) -> String {
    let own = |byte: u8| byte.is_ascii_alphanumeric() || b"/._-".contains(&byte);
    word.bytes().map(|byte| if own(byte) { char::from(byte).to_string() } else { format!("\\0{byte:03o}") }).collect()
}

fn words(program: &str, what: &str, name: &str, more: &str) -> Vec<String> {
    vec!["sh".into(), "-c".into(), SCRIPT.into(), "sh".into(), plain(program), what.into(), plain(name), plain(more)]
}

/// The words as one command line for the server's shell, each one quoted.
fn line(words: &[String]) -> String {
    words.iter().map(|word| quote(word)).collect::<Vec<_>>().join(" ")
}

/// Names that Zellij takes, and that are one line in its list. A leading dash would be read as an option.
fn usable(name: &str) -> bool {
    !matches!(name, "" | "." | "..") && !name.starts_with('-') && !name.contains(['/', '\u{2028}', '\u{2029}']) && !name.contains(char::is_control)
}

/// The numbers in “zellij 0.46.2”.
fn version(text: &str) -> Option<(u32, u32, u32)> {
    let mut numbers = text.trim().strip_prefix("zellij ")?.split('.');
    let major = numbers.next()?.parse().ok()?;
    let minor = numbers.next()?.parse().ok()?;
    Some((major, minor, numbers.next().and_then(|patch| patch.parse().ok()).unwrap_or(0)))
}

/// None when Zellij isn't there. Lines without the mark are what the login shell itself said.
fn read_list(program: &str, out: &[u8]) -> Result<Option<ZellijList>, CoreError> {
    let text = String::from_utf8_lossy(out);
    let mut list: Option<ZellijList> = None;
    let mut before = String::new();
    let mut complete = false;
    for line in text.lines() {
        let Some(line) = line.strip_prefix(MARK) else { continue };
        let (kind, rest) = line.split_once(' ').unwrap_or((line, ""));
        match kind {
            "missing" => return Ok(None),
            "version" if list.is_none() => {
                let numbers = version(rest).ok_or_else(|| failed("Couldn’t read which version of Zellij this is."))?;
                list = Some(ZellijList {
                    program: program.into(),
                    version: rest.trim().trim_start_matches("zellij ").into(),
                    too_old: (numbers.0, numbers.1) < OLDEST,
                    sessions: Vec::new(),
                });
            }
            "failed" => return Err(failed(rest.trim())),
            "session" => {
                let Some(list) = list.as_mut() else { continue };
                let (clients, line) = rest.split_once(' ').ok_or_else(|| failed(UNREADABLE))?;
                // A name may hold a line break, so its start can stand on the lines before.
                let Some((name, end)) = line.rsplit_once(" [Created ") else {
                    before.push_str(line);
                    before.push('\n');
                    continue;
                };
                let name = std::mem::take(&mut before) + name;
                let ended = end.contains("EXITED");
                let age = end.split_once(" ago]").map_or("", |(age, _)| age).into();
                list.sessions.push(ZellijSession { name, ended, clients: clients.parse().ok(), age });
            }
            "end" if list.is_some() => complete = true,
            _ => {}
        }
    }
    match list {
        Some(list) if list.too_old => Ok(Some(ZellijList { sessions: Vec::new(), ..list })),
        Some(list) if complete && before.is_empty() => Ok(Some(list)),
        _ => Err(failed(UNREADABLE)),
    }
}

fn read_outcome(out: &[u8]) -> Result<ZellijOutcome, CoreError> {
    let text = String::from_utf8_lossy(out);
    let line = text.lines().rev().find_map(|line| line.strip_prefix(MARK)).ok_or_else(|| failed("Zellij didn’t say whether it worked."))?;
    let (kind, rest) = line.split_once(' ').unwrap_or((line, ""));
    let rest = rest.trim();
    match kind {
        "done" => Ok(ZellijOutcome::Done { kept: rest == "ended" }),
        "gone" => Ok(ZellijOutcome::Gone),
        "running" => Ok(ZellijOutcome::Running),
        "unsaved" => Ok(ZellijOutcome::Unsaved { reason: rest.into() }),
        "missing" => Err(failed(MISSING)),
        _ if rest.is_empty() => Err(failed("Zellij couldn’t do it, and didn’t say why.")),
        _ => Err(failed(rest)),
    }
}

#[uniffi::export]
impl Connection {
    /// Zellij's sessions on the server, or nothing when Zellij isn't installed there.
    pub fn zellij_list(&self) -> Result<Option<ZellijList>, CoreError> {
        let found = self.run(format!("sh -c {}", quote(FIND)), None)?;
        let program = String::from_utf8_lossy(&found.stdout).trim().to_owned();
        if program.is_empty() {
            return Ok(None);
        }
        let done = self.run(line(&words(&program, "list", "", "")), None)?;
        read_list(&program, &done.stdout)
    }

    /// The command that opens a session in a terminal: attaches to it, brings an ended one back, or
    /// starts a new one. Give it to the terminal as its command, as it is.
    pub fn zellij_command(&self, program: String, name: String, mode: ZellijMode) -> Result<String, CoreError> {
        if !usable(&name) {
            return Err(failed(BAD_NAME));
        }
        let what = match mode {
            ZellijMode::Attach => "attach",
            ZellijMode::Revive => "revive",
            ZellijMode::Create => "create",
        };
        Ok(line(&words(&program, what, &name, "")))
    }

    /// Saves a session, then ends it. It can be brought back after.
    pub fn zellij_end(&self, program: String, name: String) -> Result<ZellijOutcome, CoreError> {
        self.zellij_act(&name, words(&program, "end", &name, "save"))
    }

    /// Deletes a session that has ended. One that runs is left as it is.
    pub fn zellij_delete(&self, program: String, name: String) -> Result<ZellijOutcome, CoreError> {
        self.zellij_act(&name, words(&program, "delete", &name, ""))
    }
}

impl Connection {
    fn zellij_act(&self, name: &str, words: Vec<String>) -> Result<ZellijOutcome, CoreError> {
        if !usable(name) {
            return Err(failed(BAD_NAME));
        }
        read_outcome(&self.run(line(&words), None)?.stdout)
    }
}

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


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_running_and_ended_sessions() {
        let out = b"@rh version zellij 0.44.1\n@rh session 2 work [Created 2h 3m 5s ago]\n@rh session - old [Created 1h ago] (EXITED - attach to resurrect)\n@rh end\n";
        let list = read_list("/usr/bin/zellij", out).unwrap().unwrap();
        assert_eq!(list.version, "0.44.1");
        assert_eq!(list.program, "/usr/bin/zellij");
        assert!(!list.too_old);
        assert_eq!(list.sessions.len(), 2);
        assert_eq!(list.sessions[0].name, "work");
        assert_eq!(list.sessions[0].clients, Some(2));
        assert_eq!(list.sessions[0].age, "2h 3m 5s");
        assert!(!list.sessions[0].ended);
        assert_eq!(list.sessions[1].name, "old");
        assert_eq!(list.sessions[1].clients, None);
        assert!(list.sessions[1].ended);
        assert_eq!(list.sessions[1].age, "1h");
    }

    #[test]
    fn an_old_zellij_has_no_sessions_listed() {
        let out = b"@rh version zellij 0.38.2\n@rh session 0 work [Created 1m 2s ago]\n@rh end\n";
        let list = read_list("zellij", out).unwrap().unwrap();
        assert!(list.too_old);
        assert!(list.sessions.is_empty());
    }

    #[test]
    fn missing_zellij_is_none() {
        assert!(read_list("zellij", b"@rh missing\n").unwrap().is_none());
    }

    #[test]
    fn an_unfinished_list_is_an_error() {
        assert!(read_list("zellij", b"@rh version zellij 0.44.1\n@rh session 0 work [Created 1m ago]\n").is_err());
    }

    #[test]
    fn a_failure_keeps_its_reason() {
        let error = read_list("zellij", b"@rh failed socket is busy\n").err().unwrap();
        assert_eq!(error.to_string(), "socket is busy");
    }

    #[test]
    fn outcomes_are_read_from_the_last_mark() {
        assert!(matches!(read_outcome(b"@rh done ended\n").unwrap(), ZellijOutcome::Done { kept: true }));
        assert!(matches!(read_outcome(b"@rh done none\n").unwrap(), ZellijOutcome::Done { kept: false }));
        assert!(matches!(read_outcome(b"@rh running\n").unwrap(), ZellijOutcome::Running));
        assert!(matches!(read_outcome(b"@rh gone\n").unwrap(), ZellijOutcome::Gone));
        match read_outcome(b"@rh unsaved disk full\n").unwrap() {
            ZellijOutcome::Unsaved { reason } => assert_eq!(reason, "disk full"),
            _ => panic!("expected unsaved"),
        }
        assert!(read_outcome(b"no mark here\n").is_err());
    }

    #[test]
    fn versions_read() {
        assert_eq!(version("zellij 0.46.2"), Some((0, 46, 2)));
        assert_eq!(version("zellij 0.40"), Some((0, 40, 0)));
        assert_eq!(version("tmux 3.4"), None);
    }

    #[test]
    fn names_that_zellij_cannot_take_are_refused() {
        assert!(usable("work"));
        assert!(!usable(""));
        assert!(!usable("-x"));
        assert!(!usable("a/b"));
        assert!(!usable("a\nb"));
    }

    #[test]
    fn words_are_plain_for_any_shell() {
        assert_eq!(plain("a b'c"), "a\\0040b\\0047c");
        assert_eq!(plain("/usr/bin/zellij"), "/usr/bin/zellij");
        let command = line(&words("/usr/bin/zellij", "attach", "work", ""));
        assert!(command.starts_with("'sh' '-c' '"));
        assert!(command.ends_with(" 'attach' 'work' ''"));
    }
}
