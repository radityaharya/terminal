//! Turns a profile into the program to start.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::{env, fs, io};

use nix::unistd::{Uid, User};

use crate::config::{Target, expand_home, home};
use crate::marks::CONNECTED;
use crate::session::Launch;

const ZSHENV: &str = include_str!("../shell/zshenv");

pub fn launch(target: Option<&Target>, cwd: Option<PathBuf>, zsh_dir: &Path) -> Launch {
    let mut launch = match target {
        Some(Target::Ssh { host, user, port, identity_files }) => {
            ssh(host, user, *port, identity_files)
        }
        Some(Target::Local { program, args, cwd: own }) => {
            let own = (!own.is_empty()).then(|| expand_home(own));
            local(program, args, cwd.or(own), zsh_dir)
        }
        None => local("", &[], cwd, zsh_dir),
    };
    let set = |key: &str, value: &str| (OsString::from(key), OsString::from(value));
    launch.env.extend([
        set("TERM", "xterm-256color"),
        set("COLORTERM", "truecolor"),
        set("TERM_PROGRAM", "terminal"),
        set("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION")),
    ]);
    launch
}

fn login_shell() -> OsString {
    env::var_os("SHELL")
        .filter(|shell| !shell.is_empty())
        .or_else(|| Some(User::from_uid(Uid::current()).ok()??.shell.into_os_string()))
        .unwrap_or_else(|| "/bin/sh".into())
}

fn local(program: &str, args: &[String], cwd: Option<PathBuf>, zsh_dir: &Path) -> Launch {
    let program = if program.is_empty() { login_shell() } else { expand_home(program).into() };
    let mut environment = Vec::new();
    if Path::new(&program).file_name() == Some(OsStr::new("zsh")) {
        if let Some(own) = env::var_os("ZDOTDIR") {
            environment.push(("TERMINAL_ZDOTDIR".into(), own));
        }
        environment.push(("ZDOTDIR".into(), zsh_dir.into()));
    }
    Launch {
        program,
        args: args.iter().map(OsString::from).collect(),
        env: environment,
        cwd: Some(cwd.filter(|path| path.is_dir()).unwrap_or_else(home)),
    }
}

/// The system's own ssh, so ~/.ssh/config, keys, the agent and host key checks
/// all behave as they do in any other terminal.
fn ssh(host: &str, user: &str, port: Option<u16>, identity_files: &[String]) -> Launch {
    let mut args: Vec<OsString> = vec![
        "-o".into(),
        "PermitLocalCommand=yes".into(),
        "-o".into(),
        format!(r"LocalCommand=printf '\033]{CONNECTED}\007'").into(),
    ];
    if let Some(port) = port {
        args.extend(["-p".into(), port.to_string().into()]);
    }
    if !user.is_empty() {
        args.extend(["-l".into(), user.into()]);
    }
    for file in identity_files {
        args.extend(["-i".into(), expand_home(file).into()]);
    }
    args.extend(["--".into(), host.into()]);
    Launch { program: "ssh".into(), args, env: Vec::new(), cwd: Some(home()) }
}

/// zsh reads this before the user's own files, which it then loads unchanged.
pub fn install_shell_integration(directory: &Path) -> io::Result<PathBuf> {
    let zsh = directory.join("zsh");
    fs::create_dir_all(&zsh)?;
    fs::write(zsh.join(".zshenv"), ZSHENV)?;
    Ok(zsh)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn arguments(target: Target) -> Vec<String> {
        launch(Some(&target), None, Path::new("/zsh"))
            .args
            .into_iter()
            .map(|argument| argument.into_string().unwrap())
            .collect()
    }

    #[test]
    fn ssh_keeps_host_key_checking_and_never_reads_the_host_as_an_option() {
        let args = arguments(Target::Ssh {
            host: "-oProxyCommand=true".into(),
            user: "deploy".into(),
            port: Some(2222),
            identity_files: vec!["/keys/a".into()],
        });
        assert_eq!(args[4..], ["-p", "2222", "-l", "deploy", "-i", "/keys/a", "--", "-oProxyCommand=true"]);
        assert!(!args.iter().any(|argument| argument.contains("StrictHostKeyChecking")));
    }

    #[test]
    fn a_missing_directory_falls_back_to_home() {
        let launch = launch(None, Some("/no/such/place".into()), Path::new("/zsh"));
        assert_eq!(launch.cwd, Some(home()));
    }

    #[test]
    fn only_zsh_gets_the_zsh_integration() {
        let shell = |program: &str| {
            let target = Target::Local {
                program: program.into(),
                args: Vec::new(),
                cwd: String::new(),
            };
            let launch = launch(Some(&target), None, Path::new("/zsh"));
            launch.env.iter().any(|(key, _)| key == "ZDOTDIR")
        };
        assert!(shell("/usr/bin/zsh"));
        assert!(!shell("/bin/bash"));
    }
}
