//! What `~/.ssh/config` says about a server, read the way OpenSSH reads it: the first value found
//! for a setting counts, and the files named by `Include` are read where they are named.

use std::fs;
use std::path::{Path, PathBuf};

/// Includes within includes, as OpenSSH allows them.
const DEEPEST: usize = 16;

#[derive(Debug, Default, PartialEq)]
pub struct Options {
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_files: Vec<String>,
    pub identities_only: Option<bool>,
    pub identity_agent: Option<String>,
    /// Either a proxy command or jump hosts, whichever was named first. `none` is kept, as it
    /// stops a later line from setting one.
    pub proxy: Option<Proxy>,
    pub host_key_alias: Option<String>,
    pub user_known_hosts: Option<Vec<String>>,
    pub global_known_hosts: Option<Vec<String>>,
    pub strict: Option<Strict>,
    pub alive_interval: Option<u64>,
    pub alive_count: Option<usize>,
    pub connect_timeout: Option<u64>,
}

#[derive(Debug, PartialEq)]
pub enum Proxy {
    Command(String),
    Jump(String),
    None,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Strict {
    Yes,
    AcceptNew,
    Ask,
}

/// All that the config says for a host, as it was typed. `folder` is `~/.ssh`, where relative
/// includes are looked for.
pub fn read(host: &str, file: &Path, folder: &Path) -> Options {
    let mut options = Options::default();
    let mut applies = true;
    include(file, folder, host, &mut applies, &mut options, 0);
    options
}

fn include(file: &Path, folder: &Path, host: &str, applies: &mut bool, options: &mut Options, depth: usize) {
    let Ok(text) = fs::read_to_string(file) else { return };
    for line in text.lines() {
        let words = words(line);
        let Some((key, values)) = words.split_first() else { continue };
        let Some(value) = values.first() else { continue };
        match key.to_ascii_lowercase().as_str() {
            "host" => *applies = matches(values, host),
            // Of all that `Match` can ask, only `all` needs nothing to be run or connected.
            "match" => *applies = values.len() == 1 && value.eq_ignore_ascii_case("all"),
            "include" if *applies && depth < DEEPEST => {
                // What an included file says about hosts ends with it.
                for pattern in values {
                    for found in files(pattern, folder) {
                        include(&found, folder, host, &mut applies.clone(), options, depth + 1);
                    }
                }
            }
            key if *applies => set(options, key, values, line),
            _ => {}
        }
    }
}

fn set(options: &mut Options, key: &str, values: &[String], line: &str) {
    let value = values[0].as_str();
    let number = || value.parse().ok();
    let yes = || match value.to_ascii_lowercase().as_str() {
        "yes" | "true" => Some(true),
        "no" | "false" => Some(false),
        _ => None,
    };
    let all = || Some(values.to_vec());
    match key {
        "hostname" => options.host_name = options.host_name.take().or_else(|| Some(value.into())),
        "user" => options.user = options.user.take().or_else(|| Some(value.into())),
        "port" => options.port = options.port.or_else(|| value.parse().ok()),
        "identityfile" => options.identity_files.push(value.into()),
        "identitiesonly" => options.identities_only = options.identities_only.or_else(yes),
        "identityagent" => options.identity_agent = options.identity_agent.take().or_else(|| Some(value.into())),
        "proxycommand" if options.proxy.is_none() => {
            // The command is the rest of the line, quotes and all.
            let rest = after_key(line);
            options.proxy = Some(if rest.eq_ignore_ascii_case("none") { Proxy::None } else { Proxy::Command(rest.into()) });
        }
        "proxyjump" if options.proxy.is_none() => {
            options.proxy = Some(if value.eq_ignore_ascii_case("none") { Proxy::None } else { Proxy::Jump(value.into()) });
        }
        "hostkeyalias" => options.host_key_alias = options.host_key_alias.take().or_else(|| Some(value.into())),
        "userknownhostsfile" => options.user_known_hosts = options.user_known_hosts.take().or_else(all),
        "globalknownhostsfile" => options.global_known_hosts = options.global_known_hosts.take().or_else(all),
        "stricthostkeychecking" => {
            options.strict = options.strict.or(match value.to_ascii_lowercase().as_str() {
                "yes" | "true" => Some(Strict::Yes),
                "no" | "off" | "false" | "accept-new" => Some(Strict::AcceptNew),
                "ask" => Some(Strict::Ask),
                _ => None,
            });
        }
        "serveraliveinterval" => options.alive_interval = options.alive_interval.or_else(number),
        "serveralivecountmax" => options.alive_count = options.alive_count.or_else(|| value.parse().ok()),
        "connecttimeout" => options.connect_timeout = options.connect_timeout.or_else(number),
        _ => {}
    }
}

fn after_key(line: &str) -> &str {
    let line = line.trim();
    let end = line.find(|c: char| c.is_whitespace() || c == '=').unwrap_or(line.len());
    let rest = line[end..].trim_start();
    rest.strip_prefix('=').unwrap_or(rest).trim()
}

/// The keyword and its arguments. A `=` may separate the two, and quotes keep spaces.
fn words(line: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut word = String::new();
    let (mut quoted, mut started) = (false, false);
    for c in line.trim().chars() {
        match c {
            '"' => (quoted, started) = (!quoted, true),
            '#' if !quoted && !started => break,
            '=' if !quoted && words.is_empty() && started => {
                words.push(std::mem::take(&mut word));
                started = false;
            }
            '=' if !quoted && words.len() == 1 && !started => {}
            c if c.is_whitespace() && !quoted => {
                if started {
                    words.push(std::mem::take(&mut word));
                    started = false;
                }
            }
            c => {
                word.push(c);
                started = true;
            }
        }
    }
    if started {
        words.push(word);
    }
    words
}

/// Whether a `Host` line is for this host. One `!` pattern that matches rules it out.
pub fn matches(patterns: &[String], host: &str) -> bool {
    let mut found = false;
    for pattern in patterns.iter().flat_map(|patterns| patterns.split(',')) {
        match pattern.strip_prefix('!') {
            Some(not) if wildcard(not, host) => return false,
            Some(_) => {}
            None => found |= wildcard(pattern, host),
        }
    }
    found
}

/// `*` stands for any text and `?` for one character.
pub fn wildcard(pattern: &str, text: &str) -> bool {
    let (pattern, text): (Vec<char>, Vec<char>) = (pattern.chars().collect(), text.chars().collect());
    let (mut p, mut t, mut star) = (0, 0, None);
    while t < text.len() {
        if p < pattern.len() && pattern[p] == '*' {
            star = Some((p, t));
            p += 1;
        } else if p < pattern.len() && (pattern[p] == '?' || pattern[p] == text[t]) {
            p += 1;
            t += 1;
        } else if let Some((at, from)) = star {
            star = Some((at, from + 1));
            (p, t) = (at + 1, from + 1);
        } else {
            return false;
        }
    }
    pattern[p..].iter().all(|c| *c == '*')
}

/// The files an `Include` names. Only the last part of a path may hold wildcards.
fn files(pattern: &str, folder: &Path) -> Vec<PathBuf> {
    let mut path = crate::config::expand_home(pattern);
    if path.is_relative() {
        path = folder.join(path);
    }
    let Some(name) = path.file_name().and_then(|name| name.to_str()).filter(|name| name.contains(['*', '?'])) else {
        return vec![path];
    };
    let entries = path.parent().and_then(|parent| fs::read_dir(parent).ok());
    let mut found: Vec<_> = entries
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(|other| !other.starts_with('.') && wildcard(name, other)))
        .map(|entry| entry.path())
        .collect();
    found.sort();
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_text(host: &str, text: &str) -> Options {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("config"), text).unwrap();
        read(host, &folder.path().join("config"), folder.path())
    }

    #[test]
    fn the_first_value_counts_and_keys_add_up() {
        let text = "Host web\n  User deploy\n  Port=2200\n  IdentityFile \"~/my keys/a\"\nHost *\n  User other\n  IdentityFile ~/b\n";
        let options = read_text("web", text);
        assert_eq!((options.user.as_deref(), options.port), (Some("deploy"), Some(2200)));
        assert_eq!(options.identity_files, ["~/my keys/a", "~/b"]);
        assert_eq!(read_text("db", text).user.as_deref(), Some("other"));
    }

    #[test]
    fn host_patterns_may_rule_a_host_out() {
        let patterns = ["*.lan".to_owned(), "!old.*".to_owned()];
        assert!(matches(&patterns, "web.lan"));
        assert!(!matches(&patterns, "old.lan"));
        assert!(!matches(&patterns, "web.example"));
        assert!(wildcard("a*b?", "axxbxbc"));
        assert!(!wildcard("a?", "a"));
    }

    #[test]
    fn a_proxy_command_keeps_its_quotes_and_the_first_proxy_wins() {
        let options = read_text("web", "ProxyCommand ssh -W '%h:%p' \"my gate\"\nProxyJump other\n");
        assert_eq!(options.proxy, Some(Proxy::Command("ssh -W '%h:%p' \"my gate\"".into())));
        assert_eq!(read_text("web", "ProxyJump none\nProxyCommand nc\n").proxy, Some(Proxy::None));
    }

    #[test]
    fn included_files_are_read_where_they_are_named() {
        let folder = tempfile::tempdir().unwrap();
        fs::create_dir(folder.path().join("conf.d")).unwrap();
        fs::write(folder.path().join("conf.d/a"), "Host web\n User from-a\nHost nothing\n").unwrap();
        fs::write(folder.path().join("conf.d/b"), "Port 2000\n").unwrap();
        fs::write(folder.path().join("config"), "Include conf.d/*\nUser after\nPort 22\n").unwrap();
        let options = read("web", &folder.path().join("config"), folder.path());
        assert_eq!((options.user.as_deref(), options.port), (Some("from-a"), Some(2000)));
    }

    #[test]
    fn match_blocks_are_passed_over() {
        let options = read_text("web", "Match host web\n User no\nMatch all\n Port 23\n");
        assert_eq!((options.user, options.port), (None, Some(23)));
    }
}
