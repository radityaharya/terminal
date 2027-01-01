//! What the ssh config says about a server, read the way OpenSSH reads it: the user's file comes
//! before the system's, the first value found for a setting counts, and the files named by
//! `Include` are read where they are named.

use std::fs;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::{expand_home, home, local_user};

/// Includes within includes, as OpenSSH allows them.
const DEEPEST: usize = 16;
/// What `Match exec` runs may hang.
const PATIENCE: Duration = Duration::from_secs(10);

#[derive(Debug, Default, PartialEq)]
pub struct Options {
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_files: Vec<String>,
    pub identities_only: Option<bool>,
    pub identity_agent: Option<String>,
    pub certificate_files: Vec<String>,
    /// `yes`, `confirm`, or for how long.
    pub keep_in_agent: Option<String>,
    /// Either a proxy command or jump hosts, whichever was named first. `none` is kept, as it
    /// stops a later line from setting one.
    pub proxy: Option<Proxy>,
    /// The proxy command hands over a connection in place of carrying one.
    pub proxy_hands_over: Option<bool>,
    pub host_key_alias: Option<String>,
    pub user_known_hosts: Option<Vec<String>>,
    pub global_known_hosts: Option<Vec<String>>,
    pub revoked_host_keys: Option<String>,
    pub hash_known_hosts: Option<bool>,
    pub strict: Option<Strict>,
    pub alive_interval: Option<u64>,
    pub alive_count: Option<usize>,
    pub connect_timeout: Option<u64>,
    pub bind_address: Option<String>,
    pub address_family: Option<Family>,
    /// Names of variables that are sent along, which may hold wildcards.
    pub send_env: Vec<String>,
    pub set_env: Option<Vec<(String, String)>>,
    pub remote_command: Option<String>,
    /// `yes`, `no`, a path or a `$VARIABLE` that holds one.
    pub forward_agent: Option<String>,
    pub forward_windows: Option<bool>,
    pub trust_windows: Option<bool>,
    pub local_forwards: Vec<Forward>,
    pub remote_forwards: Vec<Forward>,
    pub clear_forwards: Option<bool>,
    pub exit_on_forward_failure: Option<bool>,
    pub gateway_ports: Option<bool>,
    pub unlink_sockets: Option<bool>,
    pub ciphers: Option<String>,
    pub macs: Option<String>,
    pub key_exchanges: Option<String>,
    pub host_key_algorithms: Option<String>,
    pub preferred_logins: Option<String>,
    pub public_key_login: Option<bool>,
    pub password_login: Option<bool>,
    pub questions_login: Option<bool>,
    pub kerberos_login: Option<bool>,
    pub kerberos_delegate: Option<bool>,
    pub tag: Option<String>,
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

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Family {
    Any,
    V4,
    V6,
}

/// One end of a forwarding.
#[derive(Debug, Clone, PartialEq)]
pub enum End {
    /// Without a host it is for this computer only, and an empty one stands for all addresses.
    Port(Option<String>, u16),
    Socket(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Forward {
    pub listen: End,
    /// Without one, whoever connects says where to, as to a SOCKS proxy.
    pub to: Option<End>,
}

/// What is known of a server before the config is read.
#[derive(Clone, Copy, Debug, Default)]
pub struct Asked<'a> {
    pub host: &'a str,
    pub user: Option<&'a str>,
    pub port: Option<u16>,
}

/// A config, and the folder where its relative includes are looked for.
pub struct Source {
    pub file: PathBuf,
    pub folder: PathBuf,
}

/// All that the config says for a host, as it was typed.
pub fn read(asked: Asked, sources: &[Source]) -> Options {
    let mut reader = Reader { asked, options: Options::default(), last: false, wants_last: false };
    reader.all(sources);
    if reader.wants_last {
        reader.options.host_name = Some(reader.host());
        reader.last = true;
        reader.all(sources);
    }
    reader.options
}

/// What stands for a `%` and a letter in a setting.
pub struct Tokens<'a> {
    pub host: &'a str,
    pub name: &'a str,
    pub alias: Option<&'a str>,
    pub port: u16,
    pub user: &'a str,
    pub jump: &'a str,
}

fn this_computer() -> String {
    nix::unistd::gethostname().ok().and_then(|name| name.into_string().ok()).unwrap_or_default()
}

impl Tokens<'_> {
    pub fn expand(&self, text: &str) -> String {
        let mut out = String::new();
        let mut chars = text.chars();
        while let Some(c) = chars.next() {
            if c != '%' {
                out.push(c);
                continue;
            }
            match chars.next() {
                Some('%') => out.push('%'),
                Some('h') => out.push_str(self.host),
                Some('n') => out.push_str(self.name),
                Some('k') => out.push_str(self.alias.unwrap_or(self.name)),
                Some('p') => out.push_str(&self.port.to_string()),
                Some('r') => out.push_str(self.user),
                Some('j') => out.push_str(self.jump),
                Some('u') => out.push_str(&local_user().unwrap_or_default()),
                Some('i') => out.push_str(&nix::unistd::Uid::current().to_string()),
                Some('d') => out.push_str(&home().to_string_lossy()),
                Some('l') => out.push_str(&this_computer()),
                Some('L') => out.push_str(this_computer().split('.').next().unwrap_or_default()),
                Some('C') => {
                    let text = format!("{}{}{}{}{}", this_computer(), self.host, self.port, self.user, self.jump);
                    let hash = aws_lc_rs::digest::digest(&aws_lc_rs::digest::SHA1_FOR_LEGACY_USE_ONLY, text.as_bytes());
                    out.extend(hash.as_ref().iter().map(|byte| format!("{byte:02x}")));
                }
                Some(other) => out.extend(['%', other]),
                None => out.push('%'),
            }
        }
        out
    }

    /// The same for a path, which may also name `${VARIABLES}` and begin with `~`.
    pub fn path(&self, text: &str) -> PathBuf {
        expand_home(&self.expand(&variables(text)))
    }
}

/// Puts in what `${NAME}` stands for. An unknown one is left as it is.
pub fn variables(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some((before, after)) = rest.split_once("${") {
        out.push_str(before);
        let Some((name, after)) = after.split_once('}') else {
            out.push_str("${");
            rest = after;
            continue;
        };
        match std::env::var(name) {
            Ok(value) => out.push_str(&value),
            Err(_) => out.push_str(&format!("${{{name}}}")),
        }
        rest = after;
    }
    out + rest
}

struct Reader<'a> {
    asked: Asked<'a>,
    options: Options,
    /// A `Match final` has all files read once more, and applies only then.
    last: bool,
    wants_last: bool,
}

impl Reader<'_> {
    fn all(&mut self, sources: &[Source]) {
        for source in sources {
            self.include(&source.file, &source.folder, &mut true, 0);
        }
    }

    /// Where the host's name leads, as far as the config has said.
    fn host(&self) -> String {
        match &self.options.host_name {
            Some(name) => name.replace("%h", self.asked.host).replace("%%", "%"),
            None => self.asked.host.into(),
        }
    }

    fn user(&self) -> String {
        self.asked.user.map(str::to_owned).or_else(|| self.options.user.clone()).or_else(local_user).unwrap_or_default()
    }

    fn include(&mut self, file: &Path, folder: &Path, applies: &mut bool, depth: usize) {
        let Ok(text) = fs::read_to_string(file) else { return };
        for line in text.lines() {
            let words = words(line);
            let Some((key, values)) = words.split_first() else { continue };
            let Some(value) = values.first() else { continue };
            match key.to_ascii_lowercase().as_str() {
                "host" => {
                    // The last time it is about where the name leads.
                    let host = if self.last { self.host() } else { self.asked.host.into() };
                    *applies = matches(values, &host);
                }
                "match" => *applies = self.fits(values),
                "include" if *applies && depth < DEEPEST => {
                    // What an included file says about hosts ends with it.
                    for pattern in values {
                        for found in files(&variables(pattern), folder) {
                            self.include(&found, folder, &mut applies.clone(), depth + 1);
                        }
                    }
                }
                key if *applies => set(&mut self.options, key, value, values, line),
                _ => {}
            }
        }
    }

    /// Whether all that a `Match` line asks for is so.
    fn fits(&mut self, criteria: &[String]) -> bool {
        let mut fits = true;
        let mut words = criteria.iter();
        while let Some(word) = words.next() {
            let (negated, word) = word.strip_prefix('!').map_or((false, word.as_str()), |word| (true, word));
            let (name, given) = word.split_once('=').map_or((word, None), |(name, value)| (name, Some(value)));
            let name = name.to_ascii_lowercase();
            let found = match name.as_str() {
                "all" => true,
                // Names aren't made canonical, so these are the same.
                "canonical" => self.last,
                "final" => {
                    self.wants_last = true;
                    self.last
                }
                _ => {
                    let Some(value) = given.or_else(|| words.next().map(String::as_str)) else { return false };
                    let listed = |text: &str| matches(&[value.to_owned()], text);
                    match name.as_str() {
                        "host" => listed(&self.host()),
                        "originalhost" => listed(self.asked.host),
                        "user" => listed(&self.user()),
                        "localuser" => listed(&local_user().unwrap_or_default()),
                        "tagged" => self.options.tag.as_deref().map_or(value.is_empty(), listed),
                        // Connections are made for a terminal, and then used for all else.
                        "command" => value.is_empty(),
                        "sessiontype" => listed("shell"),
                        "localnetwork" => on_network(value),
                        // Nothing is run for a line that doesn't apply anyway.
                        "exec" => fits && self.exec(value),
                        _ => return false,
                    }
                }
            };
            fits &= found != negated;
        }
        fits
    }

    fn exec(&self, command: &str) -> bool {
        let (host, user) = (self.host(), self.user());
        let jump = match &self.options.proxy {
            Some(Proxy::Jump(jump)) => jump,
            _ => "",
        };
        let port = self.asked.port.or(self.options.port).unwrap_or(22);
        let tokens = Tokens { host: &host, name: self.asked.host, alias: self.options.host_key_alias.as_deref(), port, user: &user, jump };
        let shell = crate::shell();
        let mut command = Command::new(shell).arg("-c").arg(tokens.expand(command)).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
        let Ok(child) = &mut command else { return false };
        let end = Instant::now() + PATIENCE;
        loop {
            match child.try_wait() {
                Ok(Some(status)) => return status.success(),
                Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(5)),
                _ => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return false;
                }
            }
        }
    }
}

/// Whether this computer has an address in one of the networks, such as `10.0.0.0/8`.
fn on_network(networks: &str) -> bool {
    let bits = |address: IpAddr| match address {
        IpAddr::V4(address) => (u128::from(u32::from(address)) << 96, 32),
        IpAddr::V6(address) => (u128::from(address), 128),
    };
    let Ok(interfaces) = nix::ifaddrs::getifaddrs() else { return false };
    let own: Vec<IpAddr> = interfaces
        .filter(|interface| interface.flags.contains(nix::net::if_::InterfaceFlags::IFF_UP) && !interface.flags.contains(nix::net::if_::InterfaceFlags::IFF_LOOPBACK))
        .filter_map(|interface| {
            let address = interface.address?;
            let v4 = address.as_sockaddr_in().map(|address| IpAddr::V4(address.ip()));
            v4.or_else(|| address.as_sockaddr_in6().map(|address| IpAddr::V6(address.ip())))
        })
        .collect();
    let within = |network: &str| {
        let (address, length) = network.split_once('/').map_or((network, None), |(address, length)| (address, length.parse::<u32>().ok()));
        let Ok(address) = address.parse::<IpAddr>() else { return false };
        let (wanted, most) = bits(address);
        let length = length.unwrap_or(most);
        own.iter().any(|own| {
            let (own_bits, own_most) = bits(*own);
            own_most == most && length <= most && (length == 0 || (own_bits ^ wanted) >> (128 - length) == 0)
        })
    };
    let mut found = false;
    for network in networks.split(',') {
        match network.strip_prefix('!') {
            Some(not) if within(not) => return false,
            Some(_) => {}
            None => found |= within(network),
        }
    }
    found
}

fn set(options: &mut Options, key: &str, value: &str, values: &[String], line: &str) {
    let text = |to: &mut Option<String>| {
        to.get_or_insert_with(|| value.into());
    };
    let flag = |to: &mut Option<bool>| {
        *to = to.or(match value.to_ascii_lowercase().as_str() {
            "yes" | "true" => Some(true),
            "no" | "false" => Some(false),
            _ => None,
        });
    };
    let list = |to: &mut Option<Vec<String>>| {
        to.get_or_insert_with(|| values.to_vec());
    };
    let add = |to: &mut Vec<String>| {
        if !to.iter().any(|other| other == value) {
            to.push(value.into());
        }
    };
    let forward = |to: &mut Vec<Forward>, found: Option<Forward>| {
        if let Some(found) = found.filter(|found| !to.contains(found)) {
            to.push(found);
        }
    };
    let number = || value.parse().ok();
    match key {
        "hostname" => text(&mut options.host_name),
        "user" => text(&mut options.user),
        "port" => options.port = options.port.or_else(|| value.parse().ok()),
        "identityfile" => add(&mut options.identity_files),
        "identitiesonly" => flag(&mut options.identities_only),
        "identityagent" => text(&mut options.identity_agent),
        "addkeystoagent" => {
            options.keep_in_agent.get_or_insert_with(|| values.join(" "));
        }
        "certificatefile" => add(&mut options.certificate_files),
        "proxycommand" if options.proxy.is_none() => {
            // The command is the rest of the line, quotes and all.
            let rest = after_key(line);
            options.proxy = Some(if rest.eq_ignore_ascii_case("none") { Proxy::None } else { Proxy::Command(rest.into()) });
        }
        "proxyjump" if options.proxy.is_none() => {
            options.proxy = Some(if value.eq_ignore_ascii_case("none") { Proxy::None } else { Proxy::Jump(value.into()) });
        }
        "proxyusefdpass" => flag(&mut options.proxy_hands_over),
        "hostkeyalias" => text(&mut options.host_key_alias),
        "userknownhostsfile" => list(&mut options.user_known_hosts),
        "globalknownhostsfile" => list(&mut options.global_known_hosts),
        "revokedhostkeys" => text(&mut options.revoked_host_keys),
        "hashknownhosts" => flag(&mut options.hash_known_hosts),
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
        "bindaddress" => text(&mut options.bind_address),
        "addressfamily" => {
            options.address_family = options.address_family.or(match value.to_ascii_lowercase().as_str() {
                "any" => Some(Family::Any),
                "inet" => Some(Family::V4),
                "inet6" => Some(Family::V6),
                _ => None,
            });
        }
        "sendenv" => {
            for name in values {
                match name.strip_prefix('-') {
                    Some(pattern) => options.send_env.retain(|other| !wildcard(pattern, other)),
                    None if options.send_env.contains(name) => {}
                    None => options.send_env.push(name.clone()),
                }
            }
        }
        // Only the first line of these counts, with all that it names.
        "setenv" => {
            options.set_env.get_or_insert_with(|| values.iter().filter_map(|pair| pair.split_once('=')).map(|(name, value)| (name.into(), value.into())).collect());
        }
        "remotecommand" => {
            options.remote_command.get_or_insert_with(|| after_key(line).into());
        }
        "forwardagent" => text(&mut options.forward_agent),
        "forwardx11" => flag(&mut options.forward_windows),
        "forwardx11trusted" => flag(&mut options.trust_windows),
        "localforward" => forward(&mut options.local_forwards, forwarding(values).filter(|found| found.to.is_some())),
        "dynamicforward" => forward(&mut options.local_forwards, forwarding(&values[..1])),
        "remoteforward" => forward(&mut options.remote_forwards, forwarding(values)),
        "clearallforwardings" => flag(&mut options.clear_forwards),
        "exitonforwardfailure" => flag(&mut options.exit_on_forward_failure),
        "gatewayports" => flag(&mut options.gateway_ports),
        "streamlocalbindunlink" => flag(&mut options.unlink_sockets),
        "ciphers" => text(&mut options.ciphers),
        "macs" => text(&mut options.macs),
        "kexalgorithms" => text(&mut options.key_exchanges),
        "hostkeyalgorithms" => text(&mut options.host_key_algorithms),
        "preferredauthentications" => text(&mut options.preferred_logins),
        "pubkeyauthentication" if matches!(value, "unbound" | "host-bound") => options.public_key_login = options.public_key_login.or(Some(true)),
        "pubkeyauthentication" => flag(&mut options.public_key_login),
        "passwordauthentication" => flag(&mut options.password_login),
        "kbdinteractiveauthentication" | "challengeresponseauthentication" => flag(&mut options.questions_login),
        "gssapiauthentication" => flag(&mut options.kerberos_login),
        "gssapidelegatecredentials" => flag(&mut options.kerberos_delegate),
        "tag" => text(&mut options.tag),
        _ => {}
    }
}

fn forwarding(values: &[String]) -> Option<Forward> {
    let listen = end(values.first()?, true)?;
    let to = match values.get(1) {
        Some(to) => Some(end(to, false)?),
        None => None,
    };
    Some(Forward { listen, to })
}

/// `port`, `host:port`, `[host]:port` or the path of a socket.
fn end(text: &str, listens: bool) -> Option<End> {
    if text.contains('/') {
        return Some(End::Socket(text.into()));
    }
    let Some((host, port)) = text.rsplit_once(':') else {
        return listens.then(|| text.parse().ok().map(|port| End::Port(None, port))).flatten();
    };
    let host = host.strip_prefix('[').and_then(|host| host.strip_suffix(']')).unwrap_or(host);
    let host = if listens && host == "*" { "" } else { host };
    Some(End::Port(Some(host.into()), port.parse().ok()?))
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
    let (mut quote, mut started, mut separated) = (None, false, false);
    let mut chars = line.trim().chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\\' if !words.is_empty() && matches!(chars.peek(), Some('"' | '\'' | '\\')) => {
                word.extend(chars.next());
                started = true;
            }
            c if quote == Some(c) => quote = None,
            '"' | '\'' if quote.is_none() => (quote, started) = (Some(c), true),
            '#' if quote.is_none() && !started => break,
            '=' if quote.is_none() && words.is_empty() && started => {
                words.push(std::mem::take(&mut word));
                (started, separated) = (false, true);
            }
            '=' if quote.is_none() && words.len() == 1 && !started && !separated => separated = true,
            c if c.is_whitespace() && quote.is_none() => {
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
    let mut path = expand_home(pattern);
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

    fn source(folder: &tempfile::TempDir) -> Source {
        Source { file: folder.path().join("config"), folder: folder.path().into() }
    }

    fn read_text(host: &str, text: &str) -> Options {
        let folder = tempfile::tempdir().unwrap();
        fs::write(folder.path().join("config"), text).unwrap();
        read(Asked { host, ..Asked::default() }, &[source(&folder)])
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
    fn included_files_are_read_where_they_are_named_and_the_systems_come_last() {
        let (folder, system) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        fs::create_dir(folder.path().join("conf.d")).unwrap();
        fs::write(folder.path().join("conf.d/a"), "Host web\n User from-a\nHost nothing\n").unwrap();
        fs::write(folder.path().join("conf.d/b"), "Port 2000\n").unwrap();
        fs::write(folder.path().join("config"), "Include conf.d/*\nUser after\nPort 22\n").unwrap();
        fs::write(system.path().join("config"), "Include more\nHost *\n Port 23\n SendEnv LANG LC_*\n").unwrap();
        fs::write(system.path().join("more"), "HashKnownHosts yes\n").unwrap();
        let options = read(Asked { host: "web", ..Asked::default() }, &[source(&folder), source(&system)]);
        assert_eq!((options.user.as_deref(), options.port), (Some("from-a"), Some(2000)));
        assert_eq!((options.send_env, options.hash_known_hosts), (vec!["LANG".into(), "LC_*".into()], Some(true)));
    }

    #[test]
    fn networks_and_hanging_programs_are_weighed() {
        assert!(!on_network("203.0.113.0/24,nonsense"));
        assert!(!on_network("0.0.0.0/0,!0.0.0.0/0"));
        let start = Instant::now();
        assert_eq!(read_text("web", "Match exec \"sleep 60\"\n Port 23\n").port, None);
        assert!(start.elapsed() < PATIENCE * 2);
    }

    /// Asks the real ssh what it makes of the same text.
    #[test]
    fn configs_are_read_as_openssh_reads_them() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("config");
        if Command::new("ssh").arg("-V").stderr(Stdio::null()).status().is_err() {
            return;
        }
        let me = local_user().unwrap();
        let texts = [
            "Host web\n HostName %h.example\nMatch host web.example\n User by-host\nMatch originalhost web.example\n User wrong\n".to_owned(),
            "Match user deploy\n Port 2201\nMatch !user deploy\n Port 2202\n".into(),
            format!("Match localuser {me} host w*,!web2\n Port 2203\n"),
            "Match exec \"test %n = web\"\n Port 2204\nMatch exec false\n User no\n".into(),
            "Match final host web.example\n Port 2205\nHost web\n HostName web.example\n Port=2206\n".into(),
            "Match final all\n User last\nHost web\n HostName web.example\nHost web.example\n Port 2207\n".into(),
            "Host web\n Tag big\nMatch tagged big\n Port 2208\n".into(),
            "Match sessiontype shell\n Port 2209\n".into(),
            "Match all\n SendEnv LANG LC_* FOO\n SendEnv -F*\n SetEnv A=1 \"B=two words\"\n SetEnv C=3\n".into(),
            "LocalForward 8080 db:5432\nLocalForward [::1]:8081 [fe80::1]:80\nLocalForward *:8082 a:1\nLocalForward /tmp/a.sock /run/b.sock\n".into(),
            "DynamicForward 1080\nRemoteForward 9000 localhost:3000\nRemoteForward 9001\nRemoteForward 9000 localhost:3000\n".into(),
            "ForwardAgent yes\nForwardAgent no\nIdentityFile ~/a\nIdentityFile ~/a\nCertificateFile ~/a-cert.pub\n".into(),
            "RemoteCommand tmux new -A -s \"my session\"\nRequestTTY yes\n".into(),
            "Match host=web\n Port = 2210\n".into(),
            "GSSAPIAuthentication yes\nPasswordAuthentication no\nBindAddress 127.0.0.1\nAddressFamily inet\nServerAliveInterval 7\n".into(),
        ];
        for text in texts {
            fs::write(&file, &text).unwrap();
            for (host, user) in [("web", None), ("web2", None), ("web", Some("deploy"))] {
                let mut ssh = Command::new("ssh");
                ssh.arg("-G").arg("-F").arg(&file);
                if let Some(user) = user {
                    ssh.args(["-l", user]);
                }
                let out = ssh.arg(host).output().unwrap();
                assert!(out.status.success(), "{text}{}", String::from_utf8_lossy(&out.stderr));
                let out = String::from_utf8(out.stdout).unwrap();
                let said = |key: &str| -> Vec<String> { out.lines().filter_map(|line| line.split_once(' ')).filter(|(name, _)| *name == key).map(|(_, value)| value.to_owned()).collect() };
                let first = |key: &str| said(key).into_iter().next().filter(|value| value != "none");
                let ours = read(Asked { host, user, port: None }, &[Source { file: file.clone(), folder: folder.path().into() }]);
                let reader = Reader { asked: Asked { host, user, port: None }, options: ours, last: false, wants_last: false };
                let at = format!("{text}for {host} as {user:?}");
                assert_eq!(said("hostname"), [reader.host()], "{at}");
                assert_eq!(said("user"), [reader.user()], "{at}");
                let ours = reader.options;
                assert_eq!(said("port"), [ours.port.unwrap_or(22).to_string()], "{at}");
                assert_eq!(said("sendenv"), ours.send_env, "{at}");
                assert_eq!(said("setenv"), ours.set_env.unwrap_or_default().iter().map(|(name, value)| format!("{name}={value}")).collect::<Vec<_>>(), "{at}");
                assert_eq!(said("certificatefile"), ours.certificate_files, "{at}");
                assert_eq!(first("remotecommand"), ours.remote_command, "{at}");
                assert_eq!(said("forwardagent"), [ours.forward_agent.unwrap_or("no".into())], "{at}");
                assert_eq!(said("bindaddress"), ours.bind_address.into_iter().collect::<Vec<_>>(), "{at}");
                assert_eq!(said("passwordauthentication"), [if ours.password_login == Some(false) { "no" } else { "yes" }], "{at}");
                assert_eq!(said("gssapiauthentication"), [if ours.kerberos_login == Some(true) { "yes" } else { "no" }], "{at}");
                if !ours.identity_files.is_empty() {
                    assert_eq!(said("identityfile"), ours.identity_files, "{at}");
                }
                let shown = |end: &End| match end {
                    End::Port(None, port) => port.to_string(),
                    End::Port(Some(host), port) if host.is_empty() => format!("[*]:{port}"),
                    End::Port(Some(host), port) => format!("[{host}]:{port}"),
                    End::Socket(path) => path.clone(),
                };
                let pairs = |forwards: &[Forward], dynamic: bool| -> Vec<String> {
                    let picked = forwards.iter().filter(|forward| forward.to.is_none() == dynamic);
                    picked.map(|forward| [Some(shown(&forward.listen)), forward.to.as_ref().map(shown)].into_iter().flatten().collect::<Vec<_>>().join(" ")).collect()
                };
                assert_eq!(said("localforward"), pairs(&ours.local_forwards, false), "{at}");
                // ssh also lists sockets here, whatever they lead to.
                let dynamic: Vec<_> = said("dynamicforward").into_iter().filter(|line| !line.starts_with('/')).collect();
                assert_eq!(dynamic, pairs(&ours.local_forwards, true), "{at}");
                let remote: Vec<_> = said("remoteforward").iter().map(|line| line.trim_end_matches(" [socks]:0").trim().to_owned()).collect();
                assert_eq!(remote.len(), ours.remote_forwards.len(), "{at}{remote:?}");
            }
        }
    }
}
