//! Notices when sudo asks for a password, and fills in the saved one when the user presses Enter.
//!
//! Passwords are in the system keyring, one for each user on each server. The interface never
//! gets a saved one back.

use std::fs;
use std::sync::{Arc, Mutex, MutexGuard};

use nix::unistd::{Pid, Uid, User};
use serde::Serialize;
use ts_rs::TS;
use zeroize::Zeroizing;

use crate::launch::Hop;
use crate::sync::secrets::{Secrets, System};

const SERVICE: &str = "app.terminal.sudo";
/// Longer than any prompt together with the line before it.
const LONGEST: usize = 512;

/// Where a session's sudo runs.
#[derive(Clone, Debug)]
pub struct Place {
    /// Every server on the way, so an address behind another jump host is another server.
    /// None for this computer.
    route: Option<String>,
    /// The user it logs in as, if known.
    user: String,
    /// What the user calls it. None for this computer.
    server: Option<String>,
}

impl Place {
    pub fn here() -> Self {
        let user = User::from_uid(Uid::current()).ok().flatten().map(|user| user.name);
        Self { route: None, user: user.unwrap_or_default(), server: None }
    }

    pub fn server(own: &Hop, hops: &[Hop], name: &str) -> Self {
        let way: Vec<_> = hops.iter().map(|hop| (hop.user, hop.host, hop.port)).collect();
        let route = serde_json::json!([own.host, own.port, way]).to_string();
        Self { route: Some(route), user: own.user.into(), server: Some(name.into()) }
    }

    fn user<'a>(&'a self, prompt: &'a Prompt) -> &'a str {
        prompt.user.as_deref().unwrap_or(&self.user)
    }

    /// Its name in the keyring.
    fn entry(&self, prompt: &Prompt) -> String {
        serde_json::json!([self.user(prompt), self.route]).to_string()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Prompt {
    /// Not every sudo says whose password it wants.
    user: Option<String>,
    /// The last password was wrong.
    again: bool,
}

/// Finds a prompt that is the last thing a program wrote.
#[derive(Default)]
pub struct Watcher(Vec<u8>);

impl Watcher {
    pub fn read(&mut self, data: &[u8]) -> Option<Prompt> {
        self.0.extend(&data[data.len().saturating_sub(LONGEST)..]);
        self.0.drain(..self.0.len().saturating_sub(LONGEST));
        if !self.0.windows(5).any(|part| part == b"[sudo") {
            return None;
        }
        let text = plain(&self.0);
        let mut lines = text.rsplit(['\n', '\r']);
        let user = asked(lines.next()?)?;
        let before = lines.find(|line| !line.trim().is_empty()).unwrap_or_default();
        Some(Prompt { user, again: before.trim_end().ends_with("try again.") })
    }
}

/// Whether this line is sudo's prompt, and whose password it wants if it says so.
fn asked(line: &str) -> Option<Option<String>> {
    let line = line.trim_end_matches(' ');
    if let Some(user) = line.strip_prefix("[sudo] password for ").and_then(|rest| rest.strip_suffix(':')) {
        return (!user.is_empty() && !user.contains([' ', ':'])).then(|| Some(user.into()));
    }
    let (reason, rest) = line.strip_prefix("[sudo: ")?.split_once("] ")?;
    (!reason.contains(']') && rest == "Password:").then_some(None)
}

/// The text without escape sequences.
fn plain(data: &[u8]) -> String {
    let text = String::from_utf8_lossy(data);
    let mut out = String::new();
    let mut chars = text.chars();
    while let Some(char) = chars.next() {
        if char != '\x1b' {
            if char >= ' ' || char == '\n' || char == '\r' {
                out.push(char);
            }
            continue;
        }
        match chars.next() {
            Some('[') => {
                chars.find(|char| ('@'..='~').contains(char));
            }
            Some(']') => {
                while let Some(char) = chars.next() {
                    if char == '\x07' {
                        break;
                    }
                    if char == '\x1b' {
                        chars.next();
                        break;
                    }
                }
            }
            _ => {}
        }
    }
    out
}

/// A prompt as the interface shows it.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SudoPrompt {
    /// Tells it from later ones, so an answer never goes to the wrong one.
    pub number: u32,
    /// Empty when neither sudo nor the profile says.
    pub user: String,
    /// The server's name. Null for this computer.
    pub server: Option<String>,
    /// There is a password for it in the keyring.
    pub saved: bool,
    /// That password was just tried and is wrong.
    pub refused: bool,
}

#[derive(Default)]
struct State {
    number: u32,
    current: Option<Prompt>,
    /// The interface knows about the current one.
    told: bool,
    /// The last answer was the saved password.
    filled: bool,
}

/// What a session's sudo is waiting for, shared with the thread that reads its output.
#[derive(Clone)]
pub struct Asking {
    place: Place,
    state: Arc<Mutex<State>>,
    /// Gets None once a prompt it was told about is over.
    tell: Arc<dyn Fn(Option<SudoPrompt>) + Send + Sync>,
}

impl Asking {
    pub fn new(place: Place, tell: impl Fn(Option<SudoPrompt>) + Send + Sync + 'static) -> Self {
        Self { place, state: Arc::default(), tell: Arc::new(tell) }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn end(&self, state: &mut State) {
        state.current = None;
        if std::mem::take(&mut state.told) {
            (self.tell)(None);
        }
    }

    fn begin(&self, prompt: Prompt) -> u32 {
        let mut state = self.lock();
        state.number += 1;
        state.filled &= prompt.again;
        state.current = Some(prompt);
        state.number
    }

    /// The program wrote something, which ends in a prompt or not. The keyring may be slow, and
    /// the output doesn't wait for it.
    pub fn heard(&self, shell: Pid, prompt: Option<Prompt>) {
        let Some(prompt) = prompt else { return self.end(&mut self.lock()) };
        let (entry, user) = (self.place.entry(&prompt), self.place.user(&prompt).to_owned());
        let number = self.begin(prompt);
        let asking = self.clone();
        std::thread::spawn(move || {
            if !asking.is_sudo(shell) {
                return;
            }
            // Without a keyring there is nothing to offer.
            let Ok(saved) = System.get(SERVICE, &entry).map(|saved| saved.is_some()) else { return };
            let mut state = asking.lock();
            if state.number == number && state.current.is_some() {
                state.told = true;
                let (server, refused) = (asking.place.server.clone(), saved && state.filled);
                (asking.tell)(Some(SudoPrompt { number, user, server, saved, refused }));
            }
        });
    }

    /// Something else was typed or sent.
    pub fn typed(&self) {
        let mut state = self.lock();
        state.filled = false;
        self.end(&mut state);
    }

    fn entry(&self, number: u32) -> Option<String> {
        let state = self.lock();
        state.current.as_ref().filter(|_| state.number == number).map(|prompt| self.place.entry(prompt))
    }

    pub fn password(&self, number: u32) -> Result<Option<Zeroizing<String>>, String> {
        self.entry(number).map_or(Ok(None), |entry| System.get(SERVICE, &entry))
    }

    /// An empty one removes it. False when this prompt is over.
    pub fn save(&self, number: u32, password: &str) -> Result<bool, String> {
        if password.contains(char::is_control) {
            return Err("A password can’t have line breaks or control characters.".into());
        }
        let Some(entry) = self.entry(number) else { return Ok(false) };
        System.set(SERVICE, &entry, (!password.is_empty()).then_some(password))?;
        Ok(true)
    }

    /// Whether this prompt still waits. From then on it counts as answered.
    pub fn take(&self, number: u32, shell: Pid) -> bool {
        let mut state = self.lock();
        let waits = state.number == number && state.current.is_some() && self.is_sudo(shell);
        if waits {
            state.filled = true;
            self.end(&mut state);
        }
        waits
    }

    /// What a server writes can't be checked, but it only ever gets its own password.
    fn is_sudo(&self, shell: Pid) -> bool {
        self.place.route.is_some() || runs_sudo(shell)
    }
}

/// Whether a sudo of this computer is waiting in front. The same text may come from a server
/// that a shell here is logged in to, which must not get this computer's password.
fn runs_sudo(shell: Pid) -> bool {
    let Some(front) = Process::read(shell.as_raw()).map(|shell| shell.front) else { return false };
    let Ok(entries) = fs::read_dir("/proc") else { return false };
    let all: Vec<_> = entries
        .flatten()
        .filter_map(|entry| Process::read(entry.file_name().to_str()?.parse().ok()?))
        .collect();
    // Once it runs its command, what is written comes from that.
    all.iter().any(|sudo| {
        sudo.group == front
            && matches!(sudo.name.as_str(), "sudo" | "sudo-rs" | "sudo.ws")
            && !all.iter().any(|other| other.parent == sudo.id)
    })
}

struct Process {
    id: i32,
    name: String,
    parent: i32,
    group: i32,
    /// The group in front of its terminal.
    front: i32,
}

impl Process {
    fn read(id: i32) -> Option<Self> {
        let stat = fs::read_to_string(format!("/proc/{id}/stat")).ok()?;
        let (start, rest) = stat.rsplit_once(") ")?;
        let mut fields = rest.split(' ').skip(1).map(|field| field.parse().ok());
        let (parent, group) = (fields.next()??, fields.next()??);
        let front = fields.nth(2)??;
        Some(Self { id, name: start.split_once('(')?.1.into(), parent, group, front })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(text: &str) -> Option<Prompt> {
        Watcher::default().read(text.as_bytes())
    }

    fn prompt(user: Option<&str>, again: bool) -> Option<Prompt> {
        Some(Prompt { user: user.map(Into::into), again })
    }

    #[test]
    fn finds_the_prompts_of_both_sudos_at_the_end_of_the_output() {
        assert_eq!(read("$ sudo ls\r\n[sudo] password for ada: "), prompt(Some("ada"), false));
        assert_eq!(read("\x1b[?2004l\r\x1b]133;C\x07\x1b[1m[sudo] password for ada:\x1b[0m "), prompt(Some("ada"), false));
        assert_eq!(read("$ sudo ls\r\n[sudo: authenticate] Password: "), prompt(None, false));
        assert_eq!(read("\r\nSorry, try again.\r\n[sudo] password for ada: "), prompt(Some("ada"), true));
        assert_eq!(read("[sudo: authenticate] Authentication failed, try again.\r\n[sudo: authenticate] Password: "), prompt(None, true));
    }

    #[test]
    fn other_text_is_no_prompt() {
        for text in [
            "[sudo] password for ada: \r\n",
            "[sudo] password for ada: \r\n$ ",
            "echo [sudo] password for ada: ",
            "[sudo] password for ada: x",
            "[sudo] password for a b: ",
            "[sudo] password for : ",
            "[sudo: authenticate] Verification code: ",
            "Password: ",
            "ada@web's password: ",
        ] {
            assert_eq!(read(text), None, "{text:?}");
        }
    }

    #[test]
    fn joins_a_prompt_split_at_any_byte_and_after_a_flood() {
        let whole = b"\r\n[sudo] password for ada: ";
        for cut in 0..whole.len() - 1 {
            let mut watcher = Watcher::default();
            watcher.read(&[b'x'; 100_000]);
            assert_eq!(watcher.read(&whole[..cut]), None);
            assert_eq!(watcher.read(&whole[cut..]), prompt(Some("ada"), false), "cut at {cut}");
            assert!(watcher.0.len() <= LONGEST);
        }
    }

    #[test]
    fn every_user_and_every_way_to_a_server_has_its_own_password() {
        let hop = |host, user, port| Hop { host, user, port, identity_files: &[] };
        let asked = |user: Option<&str>| prompt(user, false).unwrap();
        let web = Place::server(&hop("10.0.0.5", "ada", None), &[], "Web");
        let entries = [
            Place::here().entry(&asked(Some("ada"))),
            web.entry(&asked(Some("ada"))),
            web.entry(&asked(Some("root"))),
            Place::server(&hop("10.0.0.5", "ada", Some(2222)), &[], "Web").entry(&asked(None)),
            Place::server(&hop("10.0.0.5", "ada", None), &[hop("gate", "", None)], "Web").entry(&asked(None)),
            Place::server(&hop("10.0.0.6", "ada", None), &[], "Web").entry(&asked(None)),
        ];
        for (index, entry) in entries.iter().enumerate() {
            assert!(!entries[..index].contains(entry), "{entry}");
        }
        assert_eq!(web.entry(&asked(None)), web.entry(&asked(Some("ada"))));
        assert_eq!(web.entry(&asked(None)), Place::server(&hop("10.0.0.5", "ada", None), &[], "Renamed").entry(&asked(None)));
    }

    #[test]
    fn a_prompt_is_answered_once_and_only_while_it_waits() {
        let place = Place::server(&Hop { host: "web", user: "ada", port: None, identity_files: &[] }, &[], "Web");
        let (asking, shell) = (Asking::new(place, |_| ()), Pid::from_raw(1));
        let asked = |again| Prompt { user: None, again };
        let first = asking.begin(asked(false));
        let second = asking.begin(asked(false));
        assert!(!asking.take(first, shell));
        assert!(asking.take(second, shell));
        assert!(!asking.take(second, shell));

        asking.begin(asked(true));
        assert!(asking.lock().filled, "the saved password was wrong");
        asking.typed();
        asking.begin(asked(true));
        assert!(!asking.lock().filled, "a typed one was wrong");
        let last = asking.begin(asked(false));
        asking.heard(shell, None);
        assert!(!asking.take(last, shell));
    }

    #[test]
    fn this_computers_password_only_goes_to_a_sudo_that_runs_here() {
        let asking = Asking::new(Place::here(), |_| ());
        let number = asking.begin(Prompt { user: None, again: false });
        assert!(!asking.take(number, Pid::this()));
    }
}
