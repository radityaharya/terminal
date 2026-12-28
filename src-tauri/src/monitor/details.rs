//! Whose a process is and the whole command that started it. A command line can hold passwords, so this
//! is asked for only for the rows that show it, goes to the screen and is neither kept nor logged.

use std::collections::HashMap;
use std::fs;

use nix::unistd::{Uid, User};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::async_runtime::spawn_blocking;
use ts_rs::TS;

use super::{ANSWER, owner, parse_process, read, remote};
use crate::share::Shares;

/// More rows than any screen shows.
const MOST: usize = 200;
/// Bytes of a command line that are read.
const LONGEST: usize = 4000;

#[derive(Clone, Copy, Deserialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct ProcessRef {
    pid: i32,
    #[ts(type = "number")]
    started: u64,
}

#[derive(Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct ProcessDetail {
    pid: i32,
    #[ts(type = "number")]
    started: u64,
    user: String,
    command: String,
}

/// Arguments stand apart by zero bytes, and may hold line breaks and other controls.
fn words(cmdline: &[u8]) -> String {
    let text = String::from_utf8_lossy(&cmdline[..cmdline.len().min(LONGEST)]);
    text.chars().map(|char| if char.is_control() { ' ' } else { char }).collect::<String>().trim_end().to_owned()
}

fn here(wanted: &[ProcessRef]) -> Vec<ProcessDetail> {
    let mut users = HashMap::new();
    let one = |&ProcessRef { pid, started }: &ProcessRef| {
        let uid = owner(pid)?;
        let command = fs::read(format!("/proc/{pid}/cmdline")).ok()?;
        // Still the same process once everything was read.
        (parse_process(pid, &read(&format!("/proc/{pid}/stat")), 1)?.started == started).then_some(())?;
        let user = users.entry(uid).or_insert_with(|| User::from_uid(Uid::from_raw(uid)).ok().flatten().map_or_else(|| uid.to_string(), |user| user.name));
        Some(ProcessDetail { pid, started, user: user.clone(), command: words(&command) })
    };
    wanted.iter().filter_map(one).collect()
}

/// Only numbers go into the text. It is one line without single quotes or exclamation marks, for any
/// login shell, and each command line is turned into one line, so that none can pose as another.
fn command(wanted: &[ProcessRef]) -> String {
    let asked: String = wanted.iter().map(|process| format!("{}:{} ", process.pid, process.started)).collect();
    [
        "exec sh -c '",
        r#"exec 2>/dev/null; export LC_ALL=C; cd /proc; echo "@rh processes"; seen=" "; "#,
        &format!("for a in {asked}; do "),
        r#"p=${a%:*}; r=$(cat $p/stat) || continue; r=${r##*") "}; set -- $r; [ "${20}" = "${a#*:}" ] || continue; "#,
        r#"set -- $(ls -ldn $p); u=$3; [ -n "$u" ] || continue; case "$seen" in *" $u "*) ;; *) seen="$seen$u ";; esac; "#,
        &format!(r#"printf "%s %s " "$a" "$u"; head -c {LONGEST} $p/cmdline | tr "\000-\037\177" " "; echo; done; "#),
        r#"echo "@rh users"; for u in $seen; do getent passwd $u || grep "^[^:]*:[^:]*:$u:" /etc/passwd; done; echo "@rh end"'"#,
    ]
    .concat()
}

fn parse(output: &[u8]) -> Result<Vec<ProcessDetail>, String> {
    let text = String::from_utf8_lossy(output);
    let mut lines = text.lines().skip_while(|line| *line != "@rh processes").skip(1);
    let found: Vec<&str> = lines.by_ref().take_while(|line| *line != "@rh users").collect();
    let mut users = HashMap::new();
    let mut ended = false;
    for line in lines {
        ended |= line == "@rh end";
        let mut fields = line.split(':');
        if let (Some(name), Some(_), Some(uid)) = (fields.next(), fields.next(), fields.next()) {
            users.entry(uid).or_insert(name);
        }
    }
    if !ended {
        return Err("The monitor couldn’t read this server.".into());
    }
    let one = |line: &&str| {
        let mut parts = line.splitn(3, ' ');
        let (pid, started) = parts.next()?.split_once(':')?;
        let uid = parts.next()?;
        let user = users.get(uid).map_or(uid, |name| name).to_owned();
        Some(ProcessDetail { pid: pid.parse().ok()?, started: started.parse().ok()?, user, command: words(parts.next().unwrap_or_default().as_bytes()) })
    };
    Ok(found.iter().filter_map(one).collect())
}

#[tauri::command]
pub async fn process_details(shares: State<'_, Shares>, machine: Option<String>, mut processes: Vec<ProcessRef>) -> Result<Vec<ProcessDetail>, String> {
    processes.truncate(MOST);
    processes.retain(|process| process.pid > 0);
    let server = machine.map(|id| shares.find(&id)).transpose()?;
    let ask = move || match server {
        None => Ok(here(&processes)),
        Some(server) => parse(&server.run(&command(&processes), remote::LIMIT as u64, ANSWER)?.out),
    };
    spawn_blocking(ask).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use std::process::Command;

    use super::*;

    #[test]
    fn a_server_and_this_computer_tell_the_same() {
        // Made-up arguments that try to look like parts of the answer.
        let mut child = Command::new("sh").args(["-c", "sleep 30; :", "name with  spaces", "x\n@rh users\nroot:x:0:", "\u{202e}مرحبا", "it's $HOME"]).spawn().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(100));
        let pid = child.id() as i32;
        let started = parse_process(pid, &read(&format!("/proc/{pid}/stat")), 1).unwrap().started;
        let wanted = [ProcessRef { pid, started }, ProcessRef { pid, started: started + 1 }];
        let local = here(&wanted);
        let shell = |path: Option<&str>| {
            let mut shell = Command::new("/bin/sh");
            if let Some(path) = path {
                shell.env("PATH", path);
            }
            parse(&shell.args(["-c", &command(&wanted)]).output().unwrap().stdout).unwrap()
        };
        assert_eq!(shell(None), local);
        // Every program from busybox alone, whose `tr` knows less.
        if let Some(busybox) = ["/usr/bin/busybox", "/bin/busybox"].into_iter().find(|path| std::path::Path::new(path).exists()) {
            let folder = tempfile::tempdir().unwrap();
            for name in ["sh", "cat", "ls", "head", "tr", "grep"] {
                std::os::unix::fs::symlink(busybox, folder.path().join(name)).unwrap();
            }
            assert_eq!(shell(folder.path().to_str()), local);
        }
        assert_eq!(local.len(), 1);
        assert!(local[0].command.starts_with("sh -c sleep 30; : name with  spaces x @rh users root:x:0: "), "{}", local[0].command);
        assert_eq!(local[0].user, User::from_uid(Uid::current()).unwrap().unwrap().name);
        child.kill().unwrap();
        child.wait().unwrap();
    }

    #[test]
    fn an_answer_cut_short_is_no_answer() {
        assert!(parse(b"@rh processes\n1:2 0 init\n").is_err());
        assert_eq!(parse(b"hello\n@rh processes\n1:2 0 init --a\nrubbish\n@rh users\n@rh end\n").unwrap(), [ProcessDetail { pid: 1, started: 2, user: "0".into(), command: "init --a".into() }]);
    }
}
