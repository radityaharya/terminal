//! Turns a profile into the program to start.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::{env, fs, io};

use nix::unistd::{Uid, User};

use crate::config::{Jump, Profile, Target, expand_home, home};
use crate::session::{Launch, Remote};
use crate::ssh;

const ZSHENV: &str = include_str!("../shell/zshenv");
const BASHRC: &str = include_str!("../shell/bashrc");

/// More than anyone needs, and few enough to keep the command line short.
pub const MOST_HOPS: usize = 8;

pub fn launch(
    target: Option<&Target>,
    profiles: &[Profile],
    cwd: Option<PathBuf>,
    shells: &Path,
) -> Result<Launch, String> {
    let mut launch = match target {
        Some(Target::Ssh { host, user, port, identity_files, jumps }) => {
            let own = Hop { host, user, port: *port, identity_files };
            ssh(&own, &route(jumps, profiles, target)?)
        }
        Some(Target::Local { program, args, cwd: own }) => {
            let own = (!own.is_empty()).then(|| expand_home(own));
            local(program, args, cwd.or(own), shells)
        }
        None => local("", &[], cwd, shells),
    };
    let set = |key: &str, value: &str| (OsString::from(key), OsString::from(value));
    launch.env.extend([
        set("TERM", "xterm-256color"),
        set("COLORTERM", "truecolor"),
        set("TERM_PROGRAM", "terminal"),
        set("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION")),
    ]);
    Ok(launch)
}

#[derive(Debug, PartialEq)]
pub struct Hop<'a> {
    pub host: &'a str,
    pub user: &'a str,
    pub port: Option<u16>,
    pub identity_files: &'a [String],
}

/// Every server on the way, nearest first. A profile used as a jump host brings
/// its own jump hosts along; one that is already on the way is not repeated.
pub fn route<'a>(
    jumps: &'a [Jump],
    profiles: &'a [Profile],
    target: Option<&Target>,
) -> Result<Vec<Hop<'a>>, String> {
    fn visit<'a>(
        jumps: &'a [Jump],
        profiles: &'a [Profile],
        open: &mut Vec<&'a str>,
        hops: &mut Vec<Hop<'a>>,
    ) -> Result<(), String> {
        for jump in jumps {
            let hop = match jump {
                Jump::Address { host, user, port, identity_files } => {
                    Hop { host, user, port: *port, identity_files }
                }
                Jump::Profile { id } => {
                    let profile = profiles.iter().find(|profile| profile.id == *id);
                    let profile = profile.ok_or("A jump host in this profile was deleted.")?;
                    let name = &profile.name;
                    let Target::Ssh { host, user, port, identity_files, jumps } = &profile.target
                    else {
                        return Err(format!("{name} isn’t an SSH profile, so it can’t be a jump host."));
                    };
                    if open.contains(&id.as_str()) {
                        return Err(format!("The jump hosts go in a circle through {name}."));
                    }
                    open.push(id);
                    visit(jumps, profiles, open, hops)?;
                    open.pop();
                    Hop { host, user, port: *port, identity_files }
                }
            };
            if !hops.contains(&hop) {
                hops.push(hop);
            }
            if hops.len() > MOST_HOPS {
                return Err(format!("More than {MOST_HOPS} jump hosts aren’t supported."));
            }
        }
        Ok(())
    }
    let own = profiles.iter().find(|profile| Some(&profile.target) == target);
    let mut open: Vec<_> = own.map(|profile| profile.id.as_str()).into_iter().collect();
    let mut hops = Vec::new();
    visit(jumps, profiles, &mut open, &mut hops)?;
    Ok(hops)
}

fn login_shell() -> OsString {
    env::var_os("SHELL")
        .filter(|shell| !shell.is_empty())
        .or_else(|| Some(User::from_uid(Uid::current()).ok()??.shell.into_os_string()))
        .unwrap_or_else(|| "/bin/sh".into())
}

fn local(program: &str, args: &[String], cwd: Option<PathBuf>, shells: &Path) -> Launch {
    let program = if program.is_empty() { login_shell() } else { expand_home(program).into() };
    let mut environment = Vec::new();
    let mut args: Vec<OsString> = args.iter().map(OsString::from).collect();
    let name = Path::new(&program).file_name();
    if name == Some(OsStr::new("zsh")) {
        if let Some(own) = env::var_os("ZDOTDIR") {
            environment.push(("TERMINAL_ZDOTDIR".into(), own));
        }
        environment.push(("ZDOTDIR".into(), shells.join("zsh").into()));
    }
    // Only a bash started without options reads a file that can be named; with others, such as
    // `-l`, it stays as it is. A file that isn't there would leave out the user's own.
    let bashrc = shells.join("bashrc");
    if name == Some(OsStr::new("bash")) && args.is_empty() && bashrc.is_file() {
        args = vec!["--rcfile".into(), bashrc.into()];
    }
    Launch {
        remote: None,
        program,
        args,
        env: environment,
        cwd: Some(cwd.filter(|path| path.is_dir()).unwrap_or_else(home)),
    }
}

/// The login to a server, which the app makes itself.
fn ssh(target: &Hop, hops: &[Hop]) -> Launch {
    let hop = |hop: &Hop| ssh::Hop { host: hop.host.into(), user: hop.user.into(), port: hop.port, identity_files: hop.identity_files.to_vec() };
    Launch {
        remote: Some(Remote { jumps: hops.iter().map(hop).collect(), target: hop(target), command: None }),
        program: "ssh".into(),
        ..Launch::default()
    }
}

/// Has a login run a program in place of its shell, in a terminal of its own.
pub fn and_run(login: &mut Launch, words: &[String]) {
    if let Some(remote) = &mut login.remote {
        remote.command = Some(words.iter().map(|word| quote(word)).collect::<Vec<_>>().join(" "));
    }
}

/// One word for a shell, which may be the user's own on a server. A quote is closed
/// and written in double quotes, because fish reads `\'` inside single quotes its own way.
pub fn quote(word: &str) -> String {
    format!("'{}'", word.replace('\'', r#"'"'"'"#))
}

/// What zsh and bash read to report their commands. Both then load the user's own files unchanged.
pub fn install_shell_integration(directory: &Path) -> io::Result<PathBuf> {
    let zsh = directory.join("zsh");
    fs::create_dir_all(&zsh)?;
    fs::write(zsh.join(".zshenv"), ZSHENV)?;
    fs::write(directory.join("bashrc"), BASHRC)?;
    Ok(directory.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_is_logged_in_to_and_may_run_a_program_in_place_of_its_shell() {
        let target = Target::Ssh { host: "-oProxyCommand=true".into(), user: "deploy".into(), port: Some(2222), identity_files: vec!["/keys/a".into()], jumps: Vec::new() };
        let mut login = launch(Some(&target), &[], None, Path::new("/zsh")).unwrap();
        and_run(&mut login, &["printf".into(), "it's".into()]);
        let remote = login.remote.unwrap();
        // It is only ever a name to connect to, never an option.
        assert_eq!(remote.target.host, "-oProxyCommand=true");
        assert_eq!((remote.target.user.as_str(), remote.target.port), ("deploy", Some(2222)));
        assert_eq!(remote.command.as_deref(), Some(r#"'printf' 'it'"'"'s'"#));
    }

    #[test]
    fn a_missing_directory_falls_back_to_home() {
        let launch = launch(None, &[], Some("/no/such/place".into()), Path::new("/zsh")).unwrap();
        assert_eq!(launch.cwd, Some(home()));
    }

    #[test]
    fn a_plain_bash_reads_the_file_with_marks_if_it_is_there() {
        let data = tempfile::tempdir().unwrap();
        let shells = install_shell_integration(data.path()).unwrap();
        let args = |program: &str, args: &[&str], shells: &Path| {
            let target = Target::Local { program: program.into(), args: args.iter().map(ToString::to_string).collect(), cwd: String::new() };
            launch(Some(&target), &[], None, shells).unwrap().args
        };
        assert_eq!(args("/bin/bash", &[], &shells), ["--rcfile".into(), shells.join("bashrc").into_os_string()]);
        assert_eq!(args("/bin/bash", &["-l"], &shells), ["-l"]);
        assert!(args("/bin/bash", &[], Path::new("/nowhere")).is_empty());
        assert!(args("/bin/sh", &[], &shells).is_empty());
    }

    #[test]
    fn only_zsh_gets_the_zsh_integration() {
        let shell = |program: &str| {
            let target = Target::Local {
                program: program.into(),
                args: Vec::new(),
                cwd: String::new(),
            };
            let launch = launch(Some(&target), &[], None, Path::new("/zsh")).unwrap();
            launch.env.iter().any(|(key, _)| key == "ZDOTDIR")
        };
        assert!(shell("/usr/bin/zsh"));
        assert!(!shell("/bin/bash"));
    }

    fn server(id: &str, jumps: &[&str]) -> Profile {
        Profile {
            id: id.into(),
            name: id.to_uppercase(),
            group: String::new(),
            icon: crate::config::ProfileIcon::Server,
            color: String::new(),
            fixed_title: true,
            target: Target::Ssh {
                host: format!("{id}.test"),
                user: format!("user-{id}"),
                port: Some(2200),
                identity_files: vec![format!("/keys/it's {id}")],
                jumps: jumps.iter().map(|id| Jump::Profile { id: (*id).into() }).collect(),
            },
        }
    }

    fn hosts(profile: &Profile, profiles: &[Profile]) -> Result<Vec<String>, String> {
        let Target::Ssh { jumps, .. } = &profile.target else { unreachable!() };
        let hops = route(jumps, profiles, Some(&profile.target))?;
        Ok(hops.iter().map(|hop| hop.host.to_string()).collect())
    }

    #[test]
    fn a_jump_host_brings_its_own_jump_hosts_once() {
        let profiles = [server("a", &[]), server("b", &["a"]), server("c", &["a", "b"])];
        assert_eq!(hosts(&profiles[2], &profiles).unwrap(), ["a.test", "b.test"]);
        assert_eq!(hosts(&server("d", &["b"]), &profiles).unwrap(), ["a.test", "b.test"]);
    }

    #[test]
    fn circles_and_missing_jump_hosts_are_refused() {
        let profiles = [server("a", &["b"]), server("b", &["a"]), server("c", &["gone"])];
        assert!(hosts(&profiles[0], &profiles).unwrap_err().contains("circle"));
        assert!(hosts(&server("d", &["a"]), &profiles).unwrap_err().contains("circle"));
        assert!(hosts(&profiles[2], &profiles).unwrap_err().contains("deleted"));
    }

    #[test]
    fn every_hop_keeps_its_own_user_port_and_key() {
        let profiles = [server("a", &[]), server("b", &["a"]), server("c", &["b"])];
        let launch = launch(Some(&profiles[2].target), &profiles, None, Path::new("/zsh")).unwrap();
        let remote = launch.remote.unwrap();
        for (hop, id) in remote.jumps.iter().chain([&remote.target]).zip(["a", "b", "c"]) {
            assert_eq!((hop.host.as_str(), hop.user.as_str(), hop.port), (format!("{id}.test").as_str(), format!("user-{id}").as_str(), Some(2200)));
            assert_eq!(hop.identity_files, [format!("/keys/it's {id}")]);
        }
        assert_eq!(remote.jumps.len(), 2);
    }
}
