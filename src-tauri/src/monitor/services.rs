//! The systemd services of a machine, to look at, start, restart and stop. The same scripts run here
//! and on a server. A log can hold secrets, so it is read only for the service
//! that is open, goes to the screen and is neither kept nor logged.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::async_runtime::spawn_blocking;
use ts_rs::TS;

use super::{ANSWER, remote};
use crate::share::{CLOSED, Connection, Shares, run_on};

/// Lines of a log, and bytes of each.
const LINES: usize = 500;
const LONGEST: usize = 2000;
/// Bytes of a log, and of the details, that one answer may hold. The server cuts it, so no more is sent.
const MOST_LOG: usize = 64 * 1024;
const MOST_DETAILS: usize = 16 * 1024;
/// Starting and stopping waits for the service, which may take a while.
const ACTING: Duration = Duration::from_secs(100);
/// The user's own services are asked of their manager, which a connection without a login session has to be told of.
const START: &str = r#"exec 2>/dev/null; export LC_ALL=C.UTF-8 SYSTEMD_COLORS=0; [ -n "$XDG_RUNTIME_DIR" ] || export XDG_RUNTIME_DIR=/run/user/$(id -u); "#;
const DETAILS: &str = "Description,ActiveState,SubState,UnitFileState,MainPID,MemoryCurrent,NRestarts,StateChangeTimestamp,Result,FragmentPath";

#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ServiceState {
    Failed,
    Starting,
    Running,
    Finished,
    Stopped,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Service {
    name: String,
    /// The user's own, and not the system's.
    user: bool,
    state: ServiceState,
    description: String,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct ServiceList {
    /// Whoever asks is root there, and needs no sudo.
    root: bool,
    services: Vec<Service>,
}

#[derive(Clone, Copy, Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ServiceVerb {
    Start,
    Restart,
    Stop,
}

impl ServiceVerb {
    fn word(self) -> &'static str {
        match self {
            Self::Start => "start",
            Self::Restart => "restart",
            Self::Stop => "stop",
        }
    }
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase", tag = "type")]
#[ts(export, export_to = "bindings.ts")]
pub enum ServiceActed {
    Done,
    /// Nothing was done: it takes sudo, which asks in a terminal.
    Sudo,
    /// What systemd said.
    Failed { said: String },
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct ServiceDetail {
    /// What systemd calls it, and what it says.
    name: String,
    value: String,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct ServiceReport {
    /// As it is now, unless systemd didn't say.
    state: Option<ServiceState>,
    details: Vec<ServiceDetail>,
    /// Only what came after the cursor that was asked from.
    log: Vec<String>,
    /// Where to ask from next, unless nothing was there.
    cursor: Option<String>,
    /// Lines between the cursor and these were left out.
    cut: bool,
    /// The user may not read all of it. Only said when asked without a cursor.
    denied: bool,
}

/// Only a name systemd could have given goes into a command. It stands in double quotes there, so a
/// backslash stays one, but two in a row would not pass every login shell.
fn is_service(name: &str) -> bool {
    name.len() <= 256 && name.ends_with(".service") && !name.starts_with('-') && !name.contains(r"\\") && name.chars().all(|char| char.is_ascii_alphanumeric() || r":_.\@-".contains(char))
}

fn list_script(all: bool) -> String {
    let which = if all { "--all" } else { "--state=failed" };
    let ask = |scope: &str| format!(r#"echo "@rh {scope}"; systemctl --{scope} list-units --type=service {which} --plain --no-legend --no-pager --full && echo "@rh ok"; "#);
    format!(r#"{START}echo "@rh uid $(id -u)"; {}{}echo "@rh end""#, ask("system"), ask("user"))
}

fn state(active: &str, sub: &str) -> ServiceState {
    match (active, sub) {
        ("failed", _) => ServiceState::Failed,
        ("activating", _) => ServiceState::Starting,
        ("active", "exited") => ServiceState::Finished,
        ("active" | "reloading", _) => ServiceState::Running,
        _ => ServiceState::Stopped,
    }
}

/// Nothing where no systemd answers.
fn parse_list(output: &[u8]) -> Result<Option<ServiceList>, String> {
    let text = String::from_utf8_lossy(output);
    let mut found = Vec::new();
    let (mut root, mut user, mut answered, mut ended) = (false, false, false, false);
    for line in text.lines() {
        match line {
            "@rh uid 0" => root = true,
            "@rh system" => user = false,
            "@rh user" => user = true,
            "@rh ok" => answered = true,
            "@rh end" => ended = true,
            _ => {
                if line.starts_with("@rh ") {
                    continue;
                }
                let mut words = line.trim_start_matches(['●', ' ']).splitn(2, ' ');
                let (Some(name), Some(rest)) = (words.next(), words.next()) else { continue };
                let mut rest = rest.trim_start();
                let mut field = || {
                    let (field, after) = rest.split_once(' ').unwrap_or((rest, ""));
                    rest = after.trim_start();
                    field
                };
                let (load, active, sub) = (field(), field(), field());
                if !is_service(name) || load == "not-found" {
                    continue;
                }
                found.push(Service { name: name.to_owned(), user, state: state(active, sub), description: rest.trim_end().to_owned() });
            }
        }
    }
    if !ended {
        return Err("The monitor couldn’t read the services.".into());
    }
    Ok(answered.then_some(ServiceList { root, services: found }))
}

/// As journalctl writes one.
fn is_cursor(cursor: &str) -> bool {
    cursor.len() <= 256 && !cursor.is_empty() && cursor.chars().all(|char| char.is_ascii_alphanumeric() || char == '=' || char == ';')
}

fn report_script(name: &str, user: bool, after: Option<&str>) -> String {
    let scope = if user { "--user" } else { "--system" };
    // With a cursor, `-n` would give the oldest after it, so `tail` takes the newest: one line more than is
    // kept, so that it shows when something was left out, and the line with the cursor.
    let (from, newest) = match after {
        Some(cursor) => (format!(r#"--after-cursor="{cursor}""#), format!("tail -n {} | ", LINES + 2)),
        None => (format!("-n {LINES}"), String::new()),
    };
    // journalctl says by itself that it may not show everything.
    let hint = if after.is_some() { String::new() } else { format!(r#"echo "@rh hint"; journalctl {scope} -n 0 --no-pager 2>&1 | head -c 4096; "#) };
    [
        START,
        &format!(r#"echo "@rh details"; systemctl {scope} show --no-pager --property={DETAILS} -- "{name}" | head -c {MOST_DETAILS}; echo; "#),
        &hint,
        // The end is what is kept, where the newest lines and the cursor are. One byte more tells that it was cut.
        &format!(r#"echo "@rh log"; journalctl {scope} --unit="{name}" {from} --show-cursor --no-pager -q --output=short-iso | {newest}cut -b 1-{LONGEST} | tail -c {}; echo "@rh end""#, MOST_LOG + 1),
    ]
    .concat()
}

fn parse_report(output: &[u8], after: Option<&str>) -> Result<ServiceReport, String> {
    let text = String::from_utf8_lossy(output);
    let mut part = "";
    let mut report = ServiceReport { state: None, details: Vec::new(), log: Vec::new(), cursor: None, cut: false, denied: false };
    let mut bytes = 0;
    for line in text.lines() {
        // A line of the log starts with its time, or with spaces when a message goes on.
        if let Some(next) = line.strip_prefix("@rh ") {
            part = next;
            continue;
        }
        match part {
            "details" => {
                if let Some((name, value)) = line.split_once('=') {
                    report.details.push(ServiceDetail { name: name.to_owned(), value: value.to_owned() });
                }
            }
            "hint" => report.denied |= line.contains("insufficient permissions") || line.contains("not seeing messages"),
            "log" => {
                bytes += line.len() + 1;
                match line.strip_prefix("-- cursor: ") {
                    Some(cursor) => report.cursor = is_cursor(cursor).then(|| cursor.to_owned()),
                    None => report.log.push(line.to_owned()),
                }
            }
            _ => {}
        }
    }
    if part != "end" {
        return Err("The monitor couldn’t read this service.".into());
    }
    if bytes > MOST_LOG {
        // Its beginning was cut away.
        report.log.drain(..report.log.len().min(1));
        report.cut = true;
    } else if report.log.len() > LINES {
        report.log.drain(..report.log.len() - LINES);
        report.cut = true;
    }
    let said = |name: &str| report.details.iter().find(|detail| detail.name == name).map(|detail| detail.value.as_str());
    report.state = said("ActiveState").map(|active| state(active, said("SubState").unwrap_or_default()));
    Ok(report)
}

fn act_script(name: &str, user: bool, verb: ServiceVerb) -> String {
    let verb = verb.word();
    let scope = if user { "--user" } else { "--system" };
    // Without a password question of systemd's own, which nobody could answer here.
    let act = format!(r#"o=$(systemctl {scope} --no-ask-password {verb} -- "{name}" 2>&1); s=$?; echo "$o" | head -c 4096; echo; echo "@rh status $s""#);
    if user {
        format!("{START}{act}")
    } else {
        format!(r#"{START}if [ "$(id -u)" = 0 ]; then {act}; else echo "@rh sudo"; fi"#)
    }
}

fn parse_act(output: &[u8]) -> Result<ServiceActed, String> {
    let text = String::from_utf8_lossy(output);
    let lines: Vec<&str> = text.lines().collect();
    match lines.last() {
        Some(&"@rh sudo") => Ok(ServiceActed::Sudo),
        Some(&"@rh status 0") => Ok(ServiceActed::Done),
        Some(last) if last.starts_with("@rh status ") => Ok(ServiceActed::Failed { said: lines[..lines.len() - 1].join("\n").trim().to_owned() }),
        _ => Err("No answer came back, so it may or may not have been done.".into()),
    }
}

/// The script has no single quotes, double backslashes or exclamation marks, so any login shell hands it to `sh` as it is.
fn run(server: Option<&Connection>, script: &str, time: Duration) -> Result<Vec<u8>, String> {
    let most = remote::LIMIT as u64;
    Ok(match server {
        Some(server) => server.run(&format!("exec sh -c '{script}'"), most, time)?.out,
        None => run_on(None, &["sh".into(), "-c".into(), script.into()], None, most, time)?.out,
    })
}

#[tauri::command]
pub async fn service_list(shares: State<'_, Shares>, machine: Option<String>, all: bool) -> Result<Option<ServiceList>, String> {
    let server = machine.map(|id| shares.find(&id)).transpose()?;
    spawn_blocking(move || parse_list(&run(server.as_deref(), &list_script(all), ANSWER)?)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn service_report(shares: State<'_, Shares>, machine: Option<String>, name: String, user: bool, after: Option<String>) -> Result<ServiceReport, String> {
    if after.as_deref().is_some_and(|cursor| !is_cursor(cursor)) {
        return Err("The monitor couldn’t read this service.".into());
    }
    if !is_service(&name) {
        return Err("That isn’t a service.".into());
    }
    let server = machine.map(|id| shares.find(&id)).transpose()?;
    spawn_blocking(move || parse_report(&run(server.as_deref(), &report_script(&name, user, after.as_deref()), ANSWER)?, after.as_deref())).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn service_act(shares: State<'_, Shares>, machine: Option<String>, name: String, user: bool, verb: ServiceVerb) -> Result<ServiceActed, String> {
    if !is_service(&name) {
        return Err("That isn’t a service.".into());
    }
    let server = machine.map(|id| shares.find(&id)).transpose().map_err(|error| format!("Nothing was done. {error}"))?;
    let act = move || {
        // Asked first, so that a connection lost during the question is known to have done nothing.
        if let Some(server) = &server {
            let answered = server.run("true", 1024, ANSWER).and_then(|done| if done.ok { Ok(()) } else { Err(CLOSED.into()) });
            answered.map_err(|error| format!("Nothing was done. {error}"))?;
        }
        let output = run(server.as_deref(), &act_script(&name, user, verb), ACTING);
        parse_act(&output.map_err(|error| format!("{error} It may or may not have been done."))?)
    };
    spawn_blocking(act).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;
    use std::process::Command;

    use super::*;

    #[test]
    fn only_a_name_systemd_could_give_goes_into_a_command() {
        for name in ["web.service", r"fsck@dev-disk-by\x2duuid.service", "user@1000.service"] {
            assert!(is_service(name), "{name}");
        }
        for name in ["web", "-web.service", "a b.service", "a;reboot.service", "$(x).service", "a\".service", "a`b`.service", r"a\\.service", "a'.service", "a!.service", "a\n.service"] {
            assert!(!is_service(name), "{name}");
        }
        for script in [list_script(true), list_script(false), report_script(r"a\x2db.service", true, None), report_script("a.service", false, Some("s=a1;i=2"))] {
            assert!(!script.contains(['\'', '\n', '!']) && !script.contains(r"\\"), "{script}");
        }
    }

    /// Runs a script with made-up programs in place of systemd's.
    fn with(systemctl: &str, journalctl: &str, script: &str) -> Vec<u8> {
        let folder = tempfile::tempdir().unwrap();
        for (name, body) in [("systemctl", systemctl), ("journalctl", journalctl)] {
            let path = folder.path().join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let path = format!("{}:/usr/bin:/bin", folder.path().display());
        Command::new("/bin/sh").args(["-c", script]).env("PATH", path).output().unwrap().stdout
    }

    #[test]
    fn lists_both_kinds_and_leaves_out_what_makes_no_sense() {
        let systemctl = r#"if [ "$1" = --system ]; then echo "● web.service     loaded failed failed  The web server"; echo "once.service loaded active exited Ran once"; echo "gone.service not-found inactive dead gone.service"; echo "rubbish"; else echo "sync.service loaded activating start Sync of مرحبا"; fi"#;
        let found = parse_list(&with(systemctl, "", &list_script(true))).unwrap().unwrap().services;
        let shown: Vec<_> = found.iter().map(|service| (service.name.as_str(), service.user, service.state, service.description.as_str())).collect();
        assert_eq!(shown, [("web.service", false, ServiceState::Failed, "The web server"), ("once.service", false, ServiceState::Finished, "Ran once"), ("sync.service", true, ServiceState::Starting, "Sync of مرحبا")]);
    }

    #[test]
    fn a_machine_without_systemd_has_no_services() {
        assert_eq!(parse_list(&with("echo not booted with systemd >&2; exit 1", "", &list_script(false))).unwrap(), None);
        assert!(parse_list(&with("exit 0", "", &list_script(false))).unwrap().unwrap().services.is_empty());
        assert!(parse_list(b"@rh uid 0\n@rh system\n@rh ok\n@rh end\n").unwrap().unwrap().root);
        assert!(parse_list(b"@rh system\n").is_err());
    }

    fn parse_report_first(output: &[u8]) -> Result<ServiceReport, String> {
        parse_report(output, None)
    }

    #[test]
    fn a_later_look_gets_what_is_new_and_no_more_than_fits() {
        let journalctl = |body: &str| format!(r#"case "$*" in *--after-cursor=s=a1*) {body};; *) printf "old\n-- cursor: s=a1;i=1\n";; esac"#);
        let look = |body: &str, after: Option<&str>| {
            let out = with("true", &journalctl(body), &report_script("web.service", false, after));
            (out.len(), parse_report(&out, after).unwrap())
        };
        let (_, first) = look("", None);
        assert_eq!((first.log.as_slice(), first.cursor.as_deref(), first.cut), (&["old".to_owned()][..], Some("s=a1;i=1"), false));
        let (bytes, quiet) = look("true", Some("s=a1;i=1"));
        assert!(bytes < 100 && quiet.log.is_empty() && quiet.cursor.is_none() && !quiet.cut);
        let (bytes, long) = look(r#"i=0; while [ $i -lt 500 ]; do head -c 5000 /dev/zero | tr "\000" x; echo; i=$((i+1)); done; echo "-- cursor: s=a2""#, Some("s=a1;i=1"));
        assert!(bytes < MOST_LOG + 200, "{bytes}");
        assert!(long.cut && long.cursor.as_deref() == Some("s=a2") && long.log.len() > 20 && long.log.iter().all(|line| line.len() == LONGEST));
        let (_, many) = look(r#"seq 501; echo " and more""#, Some("s=a1;i=1"));
        assert!(many.cut && many.log.first().unwrap() == "3" && many.log.len() == LINES && many.log.last().unwrap() == " and more");
        assert!(!is_cursor("s=$(x)") && !is_cursor("a b") && !is_cursor(""));
    }

    #[test]
    fn acts_on_the_users_own_and_leaves_the_rest_to_sudo() {
        let act = |systemctl: &str, user: bool| parse_act(&with(systemctl, "", &act_script(r"a\x2db.service", user, ServiceVerb::Restart))).unwrap();
        let exact = r#"[ "$*" = "--user --no-ask-password restart -- a\x2db.service" ]"#;
        assert_eq!(act(exact, true), ServiceActed::Done);
        assert_eq!(act("echo Job failed. >&2; echo \"@rh status 0\"; exit 1", true), ServiceActed::Failed { said: "Job failed.\n@rh status 0".into() });
        // The tests don't run as root, so nothing of the system's is touched.
        if !nix::unistd::Uid::current().is_root() {
            assert_eq!(act("exit 7", false), ServiceActed::Sudo);
        }
        assert!(parse_act(b"").is_err());
        for script in [act_script("a.service", true, ServiceVerb::Stop), act_script("a.service", false, ServiceVerb::Start)] {
            assert!(!script.contains(['\'', '\n', '!']) && !script.contains(r"\\"), "{script}");
        }
    }

    #[test]
    fn reads_a_service_and_says_when_its_log_may_not_be_read() {
        let script = report_script("web.service", false, None);
        let report = parse_report_first(&with("echo Description=The web; echo MainPID=7", r#"case "$*" in *--unit=web.service*) printf "2026-01-01T00:00:00+0000 h web[7]: @rh end\n                      \033[31mred\n";; esac"#, &script)).unwrap();
        assert_eq!(report.details, [ServiceDetail { name: "Description".into(), value: "The web".into() }, ServiceDetail { name: "MainPID".into(), value: "7".into() }]);
        assert_eq!((report.log.len(), report.denied, report.state), (2, false, None));
        assert!(report.log[0].ends_with("@rh end") && report.log[1].contains('\u{1b}'));

        let denied = r#"case "$*" in *--unit=*) ;; *) echo "Hint: You are currently not seeing messages from other users and the system." >&2;; esac"#;
        let report = parse_report_first(&with("true", denied, &script)).unwrap();
        assert!(report.denied && report.log.is_empty());
        let report = parse_report_first(&with("echo ActiveState=failed; echo SubState=failed", "true", &script)).unwrap();
        assert_eq!(report.state, Some(ServiceState::Failed));

        let long = parse_report_first(&with("true", r#"case "$*" in *--unit=*) head -c 100000 /dev/zero | tr "\000" x; echo;; esac"#, &script)).unwrap();
        assert_eq!(long.log[0].len(), LONGEST);
        assert!(parse_report_first(b"@rh details\n").is_err());
    }
}
