//! The systemd services of a machine, to look at: nothing here starts, stops or changes one. The same
//! script reads them here and on a server. A log can hold secrets, so it is read only for the service
//! that is open, goes to the screen and is neither kept nor logged.

use serde::Serialize;
use tauri::State;
use tauri::async_runtime::spawn_blocking;
use ts_rs::TS;

use super::{ANSWER, remote};
use crate::share::{Connection, Shares, run_on};

/// Lines of a log, and bytes of each.
const LINES: usize = 500;
const LONGEST: usize = 2000;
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
    log: Vec<String>,
    /// The user may not read all of it.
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
    format!(r#"{START}{}{}echo "@rh end""#, ask("system"), ask("user"))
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
fn parse_list(output: &[u8]) -> Result<Option<Vec<Service>>, String> {
    let text = String::from_utf8_lossy(output);
    let mut found = Vec::new();
    let (mut user, mut answered, mut ended) = (false, false, false);
    for line in text.lines() {
        match line {
            "@rh system" => user = false,
            "@rh user" => user = true,
            "@rh ok" => answered = true,
            "@rh end" => ended = true,
            _ => {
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
    Ok(answered.then_some(found))
}

fn report_script(name: &str, user: bool) -> String {
    let scope = if user { "--user" } else { "--system" };
    [
        START,
        &format!(r#"echo "@rh details"; systemctl {scope} show --no-pager --property={DETAILS} -- "{name}"; "#),
        // journalctl says by itself that it may not show everything.
        &format!(r#"echo "@rh hint"; journalctl {scope} -n 0 --no-pager 2>&1; "#),
        &format!(r#"echo "@rh log"; journalctl {scope} --unit="{name}" -n {LINES} --no-pager -q --output=short-iso | cut -b 1-{LONGEST}; echo "@rh end""#),
    ]
    .concat()
}

fn parse_report(output: &[u8]) -> Result<ServiceReport, String> {
    let text = String::from_utf8_lossy(output);
    let mut part = "";
    let mut report = ServiceReport { state: None, details: Vec::new(), log: Vec::new(), denied: false };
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
            "log" => report.log.push(line.to_owned()),
            _ => {}
        }
    }
    if part != "end" {
        return Err("The monitor couldn’t read this service.".into());
    }
    let said = |name: &str| report.details.iter().find(|detail| detail.name == name).map(|detail| detail.value.as_str());
    report.state = said("ActiveState").map(|active| state(active, said("SubState").unwrap_or_default()));
    Ok(report)
}

/// The script has no single quotes, double backslashes or exclamation marks, so any login shell hands it to `sh` as it is.
fn run(server: Option<&Connection>, script: &str) -> Result<Vec<u8>, String> {
    let most = remote::LIMIT as u64;
    Ok(match server {
        Some(server) => server.run(&format!("exec sh -c '{script}'"), most, ANSWER)?.out,
        None => run_on(None, &["sh".into(), "-c".into(), script.into()], None, most, ANSWER)?.out,
    })
}

#[tauri::command]
pub async fn service_list(shares: State<'_, Shares>, machine: Option<String>, all: bool) -> Result<Option<Vec<Service>>, String> {
    let server = machine.map(|id| shares.find(&id)).transpose()?;
    spawn_blocking(move || parse_list(&run(server.as_deref(), &list_script(all))?)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn service_report(shares: State<'_, Shares>, machine: Option<String>, name: String, user: bool) -> Result<ServiceReport, String> {
    if !is_service(&name) {
        return Err("That isn’t a service.".into());
    }
    let server = machine.map(|id| shares.find(&id)).transpose()?;
    spawn_blocking(move || parse_report(&run(server.as_deref(), &report_script(&name, user))?)).await.map_err(|error| error.to_string())?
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
        for script in [list_script(true), list_script(false), report_script(r"a\x2db.service", true)] {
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
        let found = parse_list(&with(systemctl, "", &list_script(true))).unwrap().unwrap();
        let shown: Vec<_> = found.iter().map(|service| (service.name.as_str(), service.user, service.state, service.description.as_str())).collect();
        assert_eq!(shown, [("web.service", false, ServiceState::Failed, "The web server"), ("once.service", false, ServiceState::Finished, "Ran once"), ("sync.service", true, ServiceState::Starting, "Sync of مرحبا")]);
    }

    #[test]
    fn a_machine_without_systemd_has_no_services() {
        assert_eq!(parse_list(&with("echo not booted with systemd >&2; exit 1", "", &list_script(false))).unwrap(), None);
        assert_eq!(parse_list(&with("exit 0", "", &list_script(false))).unwrap(), Some(Vec::new()));
        assert!(parse_list(b"@rh system\n").is_err());
    }

    #[test]
    fn reads_a_service_and_says_when_its_log_may_not_be_read() {
        let script = report_script("web.service", false);
        let report = parse_report(&with("echo Description=The web; echo MainPID=7", r#"case "$*" in *--unit=web.service*) printf "2026-01-01T00:00:00+0000 h web[7]: @rh end\n                      \033[31mred\n";; esac"#, &script)).unwrap();
        assert_eq!(report.details, [ServiceDetail { name: "Description".into(), value: "The web".into() }, ServiceDetail { name: "MainPID".into(), value: "7".into() }]);
        assert_eq!((report.log.len(), report.denied, report.state), (2, false, None));
        assert!(report.log[0].ends_with("@rh end") && report.log[1].contains('\u{1b}'));

        let denied = r#"case "$*" in *--unit=*) ;; *) echo "Hint: You are currently not seeing messages from other users and the system." >&2;; esac"#;
        let report = parse_report(&with("true", denied, &script)).unwrap();
        assert!(report.denied && report.log.is_empty());
        let report = parse_report(&with("echo ActiveState=failed; echo SubState=failed", "true", &script)).unwrap();
        assert_eq!(report.state, Some(ServiceState::Failed));

        let long = parse_report(&with("true", r#"case "$*" in *--unit=*) head -c 100000 /dev/zero | tr "\000" x; echo;; esac"#, &script)).unwrap();
        assert_eq!(long.log[0].len(), LONGEST);
        assert!(parse_report(b"@rh details\n").is_err());
    }
}
