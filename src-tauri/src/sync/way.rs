//! Where an ssh profile really leads, for apps that don't have this computer's ~/.ssh/config.

use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde_json::{Value, json};

use super::records::is_address;
use crate::config::{Profile, Target, expand_home, home};
use crate::launch::{Hop, MOST_HOPS, route};

/// A config may run programs of its own to decide, and one of them may hang.
const PATIENCE: Duration = Duration::from_secs(5);

/// One server as ssh sees it.
#[derive(Debug, Default, PartialEq)]
struct Seen {
    host: String,
    user: String,
    port: u16,
    files: Vec<String>,
    jump: Option<String>,
    command: bool,
}

/// Null for a program, and when it can't be known.
pub fn resolve(id: &str, profiles: &[Profile]) -> Value {
    let profile = profiles.iter().find(|profile| profile.id == id);
    profile.and_then(|profile| find(&profile.target, profiles, &ask)).unwrap_or(Value::Null)
}

fn find(target: &Target, profiles: &[Profile], ask: &impl Fn(&Hop) -> Option<Seen>) -> Option<Value> {
    let Target::Ssh { host, user, port, identity_files, jumps } = target else { return None };
    let mut chain = route(jumps, profiles, Some(target)).ok()?;
    chain.push(Hop { host, user, port: *port, identity_files });
    let mut way = Vec::new();
    for (index, hop) in chain.iter().enumerate() {
        let seen = ask(hop)?;
        // Each later one gets the app's own ProxyCommand, which wins over the config's.
        if index == 0 {
            before(&seen, 0, ask, &mut way)?;
        }
        way.push(seen);
    }
    let last = way.pop()?;
    let mut value = written(&last);
    value["jumps"] = way.iter().map(written).collect();
    Some(value)
}

/// The jump hosts that the config itself puts in front of a server.
fn before(seen: &Seen, depth: usize, ask: &impl Fn(&Hop) -> Option<Seen>, way: &mut Vec<Seen>) -> Option<()> {
    if seen.command || depth > MOST_HOPS {
        return None;
    }
    let Some(jumps) = &seen.jump else { return Some(()) };
    for (index, jump) in jumps.split(',').enumerate() {
        let (user, host, port) = address(jump)?;
        let next = ask(&Hop { host, user, port, identity_files: &[] })?;
        // ssh goes to the first one as its config says, and to each other one through those before it.
        if index == 0 {
            before(&next, depth + 1, ask, way)?;
        }
        way.push(next);
    }
    (way.len() <= MOST_HOPS).then_some(())
}

/// `user@host:port` as ProxyJump has it.
fn address(text: &str) -> Option<(&str, &str, Option<u16>)> {
    let text = text.trim().strip_prefix("ssh://").unwrap_or(text.trim());
    let (user, rest) = text.rsplit_once('@').unwrap_or(("", text));
    let (host, port) = match rest.strip_prefix('[') {
        Some(rest) => {
            let (host, port) = rest.split_once(']')?;
            (host, port.strip_prefix(':'))
        }
        None if rest.matches(':').count() == 1 => rest.split_once(':').map(|(host, port)| (host, Some(port)))?,
        None => (rest, None),
    };
    Some((user, host, port.map(str::parse).transpose().ok()?))
}

fn written(seen: &Seen) -> Value {
    let keys: Vec<String> = seen.files.iter().filter_map(|file| fingerprint(&expand_home(file))).collect();
    json!({ "host": seen.host, "user": seen.user, "port": seen.port, "keys": keys })
}

/// What ssh would use for this server. It connects to nothing.
fn ask(hop: &Hop) -> Option<Seen> {
    if hop.host.is_empty() || !is_address(hop.host) || !is_address(hop.user) {
        return None;
    }
    let mut command = Command::new("ssh");
    command.arg("-G");
    if let Some(port) = hop.port {
        command.args(["-p", &port.to_string()]);
    }
    if !hop.user.is_empty() {
        command.args(["-l", hop.user]);
    }
    for file in hop.identity_files {
        command.arg("-i").arg(expand_home(file));
    }
    read(&output(command.arg("--").arg(hop.host))?)
}

fn read(text: &str) -> Option<Seen> {
    let mut seen = Seen::default();
    for line in text.lines() {
        let Some((key, value)) = line.split_once(' ') else { continue };
        match key {
            "hostname" => seen.host = value.into(),
            "user" => seen.user = value.into(),
            "port" => seen.port = value.parse().ok()?,
            "identityfile" => seen.files.push(value.into()),
            "proxyjump" if value != "none" => seen.jump = Some(value.into()),
            "proxycommand" if value != "none" => seen.command = true,
            _ => {}
        }
    }
    let named = |text: &str| !text.is_empty() && is_address(text);
    (named(&seen.host) && named(&seen.user) && seen.port != 0).then_some(seen)
}

/// The output of a program that ends well and in time.
pub fn output(command: &mut Command) -> Option<String> {
    output_for(command, Stdio::null())
}

pub fn output_for(command: &mut Command, input: Stdio) -> Option<String> {
    let mut out = tempfile::tempfile().ok()?;
    let mut child =
        command.current_dir(home()).stdin(input).stdout(out.try_clone().ok()?).stderr(Stdio::null()).spawn().ok()?;
    let end = Instant::now() + PATIENCE;
    let status = loop {
        match child.try_wait().ok()? {
            Some(status) => break status,
            None if Instant::now() > end => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
            None => std::thread::sleep(Duration::from_millis(5)),
        }
    };
    let mut text = String::new();
    std::io::Seek::rewind(&mut out).ok()?;
    std::io::Read::read_to_string(&mut out, &mut text).ok()?;
    status.success().then_some(text)
}

/// Of the key in a file, as `ssh-keygen -l` shows it.
pub fn fingerprint(file: &Path) -> Option<String> {
    if !file.is_file() {
        return None;
    }
    let text = output(Command::new("ssh-keygen").arg("-l").arg("-f").arg(file))?;
    text.split(' ').nth(1).filter(|print| print.starts_with("SHA256:")).map(String::from)
}

#[cfg(test)]
mod tests {
    use super::super::records::tests::server;
    use super::*;
    use crate::config::Jump;

    /// Answers as ssh would with a small config.
    fn config(hop: &Hop) -> Option<Seen> {
        let (host, jump, command) = match hop.host {
            "web" => ("10.0.0.5", Some("me@gate:2200,inner"), false),
            "gate" => ("gate.test", Some("outer"), false),
            "odd" => ("odd.test", None, true),
            "loop" => ("loop.test", Some("loop"), false),
            other => (other, None, false),
        };
        let user = if hop.user.is_empty() { "admin" } else { hop.user };
        Some(Seen { host: host.into(), user: user.into(), port: hop.port.unwrap_or(22), jump: jump.map(Into::into), command, files: vec![] })
    }

    fn hosts(profile: &Profile, profiles: &[Profile]) -> Option<Vec<String>> {
        let value = find(&profile.target, profiles, &config)?;
        let hosts = value["jumps"].as_array()?.iter().chain([&value]);
        Some(hosts.map(|hop| format!("{}@{}:{}", hop["user"].as_str().unwrap(), hop["host"].as_str().unwrap(), hop["port"])).collect())
    }

    fn through(id: &str, host: &str, jump: &str) -> Profile {
        let mut profile = server(id, host);
        let Target::Ssh { jumps, .. } = &mut profile.target else { unreachable!() };
        jumps.push(Jump::Profile { id: jump.into() });
        profile
    }

    #[test]
    fn the_whole_way_is_found_nearest_first() {
        let web = server("web", "web");
        let way = ["admin@outer:22", "me@gate.test:2200", "admin@inner:22", "admin@10.0.0.5:22"];
        assert_eq!(hosts(&web, &[]).unwrap(), way);
        // The app's own jump host replaces those of the config, and brings its own along.
        let behind = through("b", "web", "g");
        let profiles = [server("g", "gate"), behind.clone()];
        assert_eq!(hosts(&behind, &profiles).unwrap(), ["admin@outer:22", "admin@gate.test:22", "admin@10.0.0.5:22"]);
    }

    #[test]
    fn a_way_through_jump_hosts_always_says_so() {
        let behind = through("b", "same", "g");
        let profiles = [server("g", "same"), behind.clone()];
        // Even through a server with the very same address.
        assert_eq!(find(&behind.target, &profiles, &config).unwrap()["jumps"].as_array().unwrap().len(), 1);
        assert_eq!(find(&server("a", "a").target, &[], &config).unwrap()["jumps"], json!([]));
        assert_eq!(read("hostname a;b\nuser me\nport 22\n"), None, "not to be written");
    }

    #[test]
    fn what_cannot_be_known_is_null() {
        assert_eq!(hosts(&server("a", "odd"), &[]), None);
        assert_eq!(hosts(&server("a", "loop"), &[]), None);
        assert_eq!(hosts(&through("a", "a.test", "gone"), &[]), None);
        assert_eq!(resolve("gone", &[]), Value::Null);
        assert_eq!(ask(&Hop { host: "-V", user: "", port: None, identity_files: &[] }), None);
    }

    #[test]
    fn jump_addresses_are_read_as_ssh_reads_them() {
        assert_eq!(address("me@gate:2200"), Some(("me", "gate", Some(2200))));
        assert_eq!(address("ssh://me@[::1]:22"), Some(("me", "::1", Some(22))));
        assert_eq!(address("fe80::1"), Some(("", "fe80::1", None)));
        assert_eq!(address("gate:x"), None);
    }

    #[test]
    fn a_program_that_hangs_is_given_up() {
        let start = Instant::now();
        assert_eq!(output(Command::new("sleep").arg("60")), None);
        assert!(start.elapsed() < PATIENCE * 2);
    }
}
