//! Turns a profile into the program to start.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::{env, fs, io};

use nix::unistd::{Uid, User};

use crate::config::{Jump, Profile, Target, expand_home, home};
use crate::marks::{CONNECTED, HOP};
use crate::session::Launch;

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
        program,
        args,
        env: environment,
        cwd: Some(cwd.filter(|path| path.is_dir()).unwrap_or_else(home)),
    }
}

/// The system's own ssh, so ~/.ssh/config, keys, the agent and host key checks
/// all behave as they do in any other terminal.
///
/// Jump hosts are nested ProxyCommands, which is what `ssh -J` does itself. Written
/// out, each hop keeps its own user, port and keys, which -J would not pass on.
fn ssh(target: &Hop, hops: &[Hop]) -> Launch {
    let mut proxy: Option<String> = None;
    for (index, hop) in hops.iter().enumerate() {
        // The hop's standard output carries the connection, so this goes to the terminal.
        let report = format!(r"printf '\033]{HOP}{index}\007' >/dev/tty");
        // Closing the pane hangs up its programs. This one carries the shared connection, which a
        // container's shell may still use, and it ends with that connection.
        let deaf = ["sh", "-c", "trap '' HUP; exec \"$@\"", "sh", "ssh"];
        let mut words: Vec<_> = deaf.map(String::from).to_vec();
        words.extend(options(hop, &report, proxy.as_deref()));
        words.extend(["-W".into(), "[%h]:%p".into(), "--".into(), hop.host.into()]);
        let line: Vec<_> = words
            .iter()
            .map(|word| if word == "[%h]:%p" { quote(word) } else { quote(&word.replace('%', "%%")) })
            .collect();
        proxy = Some(line.join(" "));
    }
    let report = format!(r"printf '\033]{CONNECTED}\007'");
    let mut args = options(target, &report, proxy.as_deref());
    args.extend(["--".into(), target.host.into()]);
    Launch {
        program: "ssh".into(),
        args: args.into_iter().map(OsString::from).collect(),
        env: Vec::new(),
        cwd: Some(home()),
    }
}

/// Has a login run a program in place of its shell, in a terminal of its own.
pub fn and_run(login: &mut Launch, words: &[String]) {
    let line: Vec<_> = words.iter().map(|word| quote(word)).collect();
    login.args.insert(0, "-tt".into());
    login.args.push(line.join(" ").into());
}

fn options(hop: &Hop, report: &str, proxy: Option<&str>) -> Vec<String> {
    let mut args = vec!["-o".into(), "PermitLocalCommand=yes".into()];
    args.extend(["-o".into(), format!("LocalCommand={report}")]);
    if let Some(proxy) = proxy {
        args.extend(["-o".into(), format!("ProxyCommand={proxy}")]);
    }
    if let Some(port) = hop.port {
        args.extend(["-p".into(), port.to_string()]);
    }
    if !hop.user.is_empty() {
        args.extend(["-l".into(), hop.user.into()]);
    }
    for file in hop.identity_files {
        args.extend(["-i".into(), expand_home(file).to_string_lossy().into_owned()]);
    }
    args
}

/// One word for the shell ssh hands a ProxyCommand to, which is the user's own. A quote is closed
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

    fn arguments(target: Target) -> Vec<String> {
        launch(Some(&target), &[], None, Path::new("/zsh"))
            .unwrap()
            .args
            .into_iter()
            .map(|argument| argument.into_string().unwrap())
            .collect()
    }

    #[test]
    fn a_login_can_run_a_program_in_a_terminal_in_place_of_its_shell() {
        let target = Target::Ssh { host: "web".into(), user: String::new(), port: None, identity_files: Vec::new(), jumps: Vec::new() };
        let mut login = launch(Some(&target), &[], None, Path::new("/zsh")).unwrap();
        let before = login.args.len();
        and_run(&mut login, &["printf".into(), "it's".into()]);
        assert_eq!(login.args.len(), before + 2);
        assert_eq!(login.args[0], "-tt");
        assert_eq!(login.args[login.args.len() - 3..], ["--".into(), "web".into(), OsString::from(r#"'printf' 'it'"'"'s'"#)]);
    }

    #[test]
    fn ssh_keeps_host_key_checking_and_never_reads_the_host_as_an_option() {
        let args = arguments(Target::Ssh {
            host: "-oProxyCommand=true".into(),
            user: "deploy".into(),
            port: Some(2222),
            identity_files: vec!["/keys/a".into()],
            jumps: Vec::new(),
        });
        assert_eq!(args[4..], ["-p", "2222", "-l", "deploy", "-i", "/keys/a", "--", "-oProxyCommand=true"]);
        assert!(!args.iter().any(|argument| argument.contains("StrictHostKeyChecking")));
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
    fn fish_splits_a_nested_proxy_as_sh_does() {
        let profiles = [server("a", &[]), server("b", &["a"]), server("c", &["b"])];
        let launch = launch(Some(&profiles[2].target), &profiles, None, Path::new("/zsh")).unwrap();
        let args: Vec<_> = launch.args.into_iter().map(|arg| arg.into_string().unwrap()).collect();
        let line = args.iter().find_map(|arg| arg.strip_prefix("ProxyCommand=")).unwrap();
        let split = |shell: &str| {
            let script = format!("printf '%s\\n' {line}");
            std::process::Command::new(shell).args(["-c", &script]).output().ok().map(|done| done.stdout)
        };
        let Some(fish) = split("fish") else { return eprintln!("fish isn't installed") };
        assert_eq!(String::from_utf8_lossy(&fish), String::from_utf8_lossy(&split("sh").unwrap()));
    }

    #[test]
    fn a_typed_jump_host_keeps_its_own_key() {
        let jump = Jump::Address {
            host: "gate.test".into(),
            user: "me".into(),
            port: Some(2201),
            identity_files: vec!["/keys/gate".into()],
        };
        let args = arguments(Target::Ssh {
            host: "a.test".into(),
            user: String::new(),
            port: None,
            identity_files: vec!["/keys/a".into()],
            jumps: vec![jump],
        });
        let proxy = args.iter().find(|arg| arg.starts_with("ProxyCommand=")).unwrap();
        assert!(proxy.contains("'-p' '2201' '-l' 'me' '-i' '/keys/gate'"), "{proxy}");
        assert!(!proxy.contains("/keys/a'"), "{proxy}");
    }

    /// Follows the nesting the way ssh does: expand the tokens, then let a shell split it.
    #[test]
    fn every_hop_keeps_its_own_user_port_and_key() {
        let profiles = [server("a", &[]), server("b", &["a"]), server("c", &["b"])];
        let launch = launch(Some(&profiles[2].target), &profiles, None, Path::new("/zsh")).unwrap();
        let mut args: Vec<String> =
            launch.args.into_iter().map(|arg| arg.into_string().unwrap()).collect();
        for (id, next) in [("c", None), ("b", Some("c")), ("a", Some("b"))] {
            assert!(args.windows(2).any(|pair| pair == ["-l", &format!("user-{id}")]), "{args:?}");
            assert!(args.windows(2).any(|pair| pair == ["-i", &format!("/keys/it's {id}")]));
            assert_eq!(args.last().unwrap(), &format!("{id}.test"));
            if let Some(next) = next {
                assert!(args.contains(&format!("[{next}.test]:2200")), "{args:?}");
            }
            let proxy = args.iter().find_map(|arg| arg.strip_prefix("ProxyCommand="));
            let Some(proxy) = proxy else {
                assert_eq!(id, "a");
                break;
            };
            let line = proxy
                .replace("%%", "\0")
                .replace("%h", &format!("{id}.test"))
                .replace("%p", "2200")
                .replace('\0', "%");
            let script = format!("for word in {line}; do printf '%s\\n' \"$word\"; done");
            let output = std::process::Command::new("sh").args(["-c", &script]).output().unwrap();
            args = String::from_utf8(output.stdout).unwrap().lines().map(String::from).collect();
        }
    }
}
