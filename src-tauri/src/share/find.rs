//! Finds a program on this computer or on a server. An app started from the desktop, and a command
//! sent over ssh, often have a shorter PATH than the user's own shell.

use std::collections::HashMap;
use std::process::Command;
use std::sync::{LazyLock, Mutex};

use super::{ANSWER, CLOSED, Output, SMALL, finish};
use crate::guard;

pub struct Program {
    pub name: &'static str,
    /// Where else it is often found, besides `USUAL`. A `~/` at the start is the user's home.
    pub folders: &'static [&'static str],
    /// Variables such as `NAME=value` for the login shell, if it has to be asked for this program.
    pub env: &'static [&'static str],
}

const USUAL: [&str; 6] = ["/usr/local/bin", "/usr/bin", "/snap/bin", "/opt/homebrew/bin", "~/bin", "~/.local/bin"];

/// Takes the program's name, then folders. These scripts are one line each, for login shells such as csh.
const FIND: &str = r#"n=$1; shift; p=$(command -v "$n" 2>/dev/null); case $p in /*) ;; *) p=; for d in "$@"; do case $d in "~/"*) d=$HOME/${d#??} ;; esac; if [ -f "$d/$n" ] && [ -x "$d/$n" ]; then p=$d/$n; break; fi; done ;; esac; printf "found:%s\n" "$p""#;

/// Asks the user's login shell for its PATH. Its startup files may print, wait for an answer, open
/// a window, leave something running or start Zellij. So it gets no input, terminal or display, is
/// told that it is inside Zellij already, and is read only up to the line that counts. It has a
/// session of its own, which `WITHIN` ends whole, after so many seconds at the latest. Without
/// `setsid` it isn't asked. csh takes no `-l` here and reads its file anyway.
const ASK: &str = r#"command -v setsid >/dev/null 2>&1 || exit 0; t=$1; w=$2; shift 2; s=${SHELL:-/bin/sh}; l=-l; case $s in *csh) l= ;; esac; unset DISPLAY WAYLAND_DISPLAY; setsid env ZELLIJ=0 "$@" sh -c "$w" sh "$t" "$s" $l </dev/null 2>/dev/null | sed -n "/^login-path:/{p;q;}""#;
const WITHIN: &str = r#"(sleep "$1"; kill -s KILL 0) & shift; "$@" -c "exec /bin/sh -c 'echo; echo \"login-path:\$PATH\"'"; kill -s KILL 0"#;
const PATIENCE: &str = "5";

fn ask(seconds: &str, env: &[&str]) -> Vec<String> {
    script(ASK, [seconds, WITHIN].into_iter().chain(env.iter().copied()).map(String::from))
}

/// What was found on one machine.
#[derive(Default)]
pub struct Found {
    programs: HashMap<&'static str, String>,
    /// The folders of the login shell's PATH, once it was asked. It is asked only once.
    login: Option<Vec<String>>,
}

impl Found {
    pub fn known(&self, name: &str) -> Option<&String> {
        self.programs.get(name)
    }

    /// As if it had been found there.
    #[cfg(test)]
    pub fn put(&mut self, program: &Program, path: String) {
        self.programs.insert(program.name, path);
    }

    /// Lets it be looked for again, as it may have been moved or removed.
    pub fn forget(&mut self, program: &Program) {
        self.programs.remove(program.name);
    }
}

/// The last line that starts like this. A shell may print something of its own first.
fn said(done: &Output, start: &str) -> Option<String> {
    let out = String::from_utf8_lossy(&done.out);
    let value = out.lines().rev().find_map(|line| line.strip_prefix(start))?;
    Some(value.to_owned()).filter(|value| !value.is_empty())
}

pub fn script(text: &str, args: impl IntoIterator<Item = String>) -> Vec<String> {
    ["sh", "-c", text, "sh"].map(String::from).into_iter().chain(args).collect()
}

type Run<'a> = &'a dyn Fn(&[String]) -> Result<Output, String>;

/// Looks without asking the login shell, so none of the user's startup files run for it.
fn search(found: &mut Found, program: &Program, run: Run) -> Result<Option<String>, String> {
    if let Some(path) = found.known(program.name) {
        return Ok(Some(path.clone()));
    }
    let folders = program.folders.iter().chain(&USUAL).map(|folder| folder.to_string());
    let login = found.login.iter().flatten().cloned();
    let done = run(&script(FIND, [program.name.to_owned()].into_iter().chain(folders).chain(login)))?;
    let path = said(&done, "found:");
    if let Some(path) = &path {
        found.programs.insert(program.name, path.clone());
    }
    Ok(path)
}

/// `find` without the login shell, for when the program may well be done without.
pub fn find_near(found: &Mutex<Found>, program: &Program, run: Run) -> Result<Option<String>, String> {
    search(&mut guard(found), program, run)
}

/// The whole path of a program, or `None` if it isn't there. `run` runs words on the machine. Whoever
/// asks at the same time waits, so that nothing is looked for twice.
pub fn find(found: &Mutex<Found>, program: &Program, run: Run) -> Result<Option<String>, String> {
    let mut found = guard(found);
    let near = search(&mut found, program, run)?;
    if near.is_some() || found.login.is_some() {
        return Ok(near);
    }
    let path = match run(&ask(PATIENCE, program.env)) {
        Ok(done) => said(&done, "login-path:"),
        Err(error) if error == CLOSED => return Err(error),
        Err(_) => None,
    };
    let folders = path.iter().flat_map(|path| path.split(':')).filter(|folder| folder.starts_with('/'));
    found.login = Some(folders.map(String::from).collect());
    search(&mut found, program, run)
}

/// The same on this computer. It may take seconds, so not on a thread that others wait for.
pub fn find_here(program: &Program) -> Option<String> {
    static FOUND: LazyLock<Mutex<Found>> = LazyLock::new(Mutex::default);
    if guard(&FOUND).known(program.name).is_some_and(|path| !std::path::Path::new(path).is_file()) {
        guard(&FOUND).forget(program);
    }
    let run = |words: &[String]| {
        let mut command = Command::new(&words[0]);
        command.args(&words[1..]);
        finish(command, SMALL, ANSWER)
    };
    find(&FOUND, program, &run).ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::share::line;
    use std::cell::RefCell;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::Path;
    use std::time::{Duration, Instant};

    const PROGRAM: Program = Program { name: "maple", folders: &["~/a b/bin"], env: &["BIRCH=a b"] };

    fn put(home: &Path, folder: &str) -> String {
        let folder = home.join(folder);
        fs::create_dir_all(&folder).unwrap();
        let file = folder.join("maple");
        fs::write(&file, "#!/bin/sh\n").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
        file.display().to_string()
    }

    /// A machine with this home, whose login shell is sh. Its words go through a shell, as over ssh.
    fn on(home: &Path, words: &[String]) -> Result<Output, String> {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", &line(words)]).env_clear().envs([("PATH", "/usr/bin:/bin"), ("SHELL", "/bin/sh"), ("DISPLAY", ":0")]).env("HOME", home);
        finish(command, SMALL, ANSWER)
    }

    #[test]
    fn looks_in_the_usual_folders_and_in_those_of_the_program() {
        let home = tempfile::tempdir().unwrap();
        let look = || find(&Mutex::default(), &PROGRAM, &|words| on(home.path(), words)).unwrap();
        assert_eq!(look(), None);
        fs::create_dir_all(home.path().join("bin/maple")).unwrap();
        assert_eq!(look(), None, "a folder is no program");
        let usual = put(home.path(), ".local/bin");
        assert_eq!(look(), Some(usual));
        let own = put(home.path(), "a b/bin");
        assert_eq!(look(), Some(own));
    }

    #[test]
    fn asks_the_login_shell_last_and_only_once() {
        let home = tempfile::tempdir().unwrap();
        let folder = home.path().join("it's far");
        let profile = r#"echo login-path; printf welcome; read answer; [ "$ZELLIJ $BIRCH" = "0 a b" ] && [ -z "$DISPLAY" ] && PATH="$HOME/it's far:$PATH"; sleep 9 &"#;
        fs::write(home.path().join(".profile"), profile).unwrap();
        let (found, asked) = (Mutex::default(), RefCell::new(0));
        let look = || {
            find(&found, &PROGRAM, &|words| {
                *asked.borrow_mut() += i32::from(words[2] == ASK);
                on(home.path(), words)
            })
        };
        assert_eq!(find_near(&found, &PROGRAM, &|words| on(home.path(), words)), Ok(None));
        assert!(guard(&found).login.is_none());
        let started = Instant::now();
        assert_eq!(look(), Ok(None));
        assert!(started.elapsed() < Duration::from_secs(5), "waited for what the profile left running");
        assert_eq!(guard(&found).login.as_ref().unwrap()[0], folder.display().to_string());
        let path = put(home.path(), "it's far");
        assert_eq!(look(), Ok(Some(path.clone())));
        // It is known now, until it is forgotten.
        fs::remove_file(&path).unwrap();
        assert_eq!(look(), Ok(Some(path)));
        guard(&found).forget(&PROGRAM);
        assert_eq!((look(), asked.into_inner()), (Ok(None), 1));
    }

    #[test]
    fn gives_up_on_a_login_shell_that_hangs() {
        let home = tempfile::tempdir().unwrap();
        fs::write(home.path().join(".profile"), "sleep 60").unwrap();
        let started = Instant::now();
        let done = on(home.path(), &ask("1", &[])).unwrap();
        assert_eq!(said(&done, "login-path:"), None);
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn a_closed_connection_is_not_a_missing_program() {
        let found = Mutex::default();
        let closes = |words: &[String]| if words[2] == ASK { Err(CLOSED.into()) } else { Ok(Output { ok: true, out: b"found:\n".to_vec(), said: String::new() }) };
        assert_eq!(find(&found, &PROGRAM, &closes), Err(CLOSED.into()));
        assert!(guard(&found).login.is_none());
        let slow = |words: &[String]| if words[2] == ASK { Err("slow".into()) } else { closes(words) };
        assert_eq!(find(&found, &PROGRAM, &slow), Ok(None));
    }
}
