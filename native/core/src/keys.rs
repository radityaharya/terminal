//! The private keys on this phone, in the app's own `~/.ssh`.

use std::fs;
use std::path::{Path, PathBuf};

use russh::keys::ssh_key::LineEnding;
use russh::keys::{Error as KeyError, PrivateKey, decode_secret_key};
use serde_json::json;
use terminal_sync::sync::keys as files;
use terminal_sync::sync::keys::KeyFile;
use zeroize::Zeroizing;

use crate::{CoreError, failed};

/// A key on this phone.
#[derive(Clone, Debug, PartialEq, uniffi::Record)]
pub struct PhoneKey {
    pub name: String,
    /// `~/.ssh/…`
    pub path: String,
    /// As in `ssh-ed25519`.
    pub kind: String,
    pub fingerprint: String,
    /// The line for a server's `authorized_keys`.
    pub public_line: String,
    pub encrypted: bool,
}

/// What a text that should be a private key is.
#[derive(Debug, PartialEq, uniffi::Enum)]
pub enum KeyText {
    Ready { kind: String, fingerprint: String },
    /// It is read once its passphrase is known.
    Locked,
    /// Why it can't be used, for the person.
    Wrong { why: String },
}

fn shown(key: KeyFile) -> PhoneKey {
    let name = key.path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    PhoneKey {
        path: format!("~/.ssh/{name}"),
        kind: key.public.split(' ').next().unwrap_or_default().into(),
        public_line: format!("{} {name}", key.public),
        fingerprint: key.fingerprint,
        encrypted: key.encrypted,
        name,
    }
}

pub(crate) fn list(home: &Path) -> Vec<PhoneKey> {
    files::list(&home.join(".ssh"), []).into_iter().map(shown).collect()
}

/// Copying through chats and notes adds spaces, or makes one line of all of it. A key reader
/// skips such lines without a word, so the armour is written anew.
fn tidy(text: &str) -> Zeroizing<String> {
    let text = text.trim().trim_start_matches('\u{feff}');
    let lines = || text.lines().map(str::trim).filter(|line| !line.is_empty());
    let plain = || Zeroizing::new(lines().collect::<Vec<_>>().join("\n") + "\n");
    // These two have lines that mean something each.
    if text.contains("DEK-Info:") || text.starts_with("PuTTY-User-Key-File-") {
        return Zeroizing::new(text.lines().map(str::trim).collect::<Vec<_>>().join("\n") + "\n");
    }
    let parts = || {
        let (label, rest) = text.split_once("-----BEGIN ")?.1.split_once("-----")?;
        let body = rest.split_once("-----END ")?.0;
        Some((label, body.split_whitespace().collect::<String>()))
    };
    let Some((label, body)) = parts() else { return plain() };
    let mut out = Zeroizing::new(format!("-----BEGIN {label}-----\n"));
    let body = Zeroizing::new(body.into_bytes());
    for line in body.chunks(70) {
        out.push_str(&String::from_utf8_lossy(line));
        out.push('\n');
    }
    out.push_str(&format!("-----END {label}-----\n"));
    out
}

fn is_public(text: &str) -> bool {
    let first = text.split_whitespace().next().unwrap_or_default();
    ["ssh-", "ecdsa-", "sk-"].iter().any(|start| first.starts_with(start)) || text.contains("BEGIN SSH2 PUBLIC KEY") || text.contains("BEGIN PUBLIC KEY")
}

enum Read {
    Open(PrivateKey),
    Locked,
}

fn read(text: &str, passphrase: Option<&str>) -> Result<Read, String> {
    if is_public(text.trim()) {
        return Err("That is the public half. The private key is the file without “.pub”.".into());
    }
    if !text.contains("PRIVATE KEY-----") && !text.starts_with("PuTTY-User-Key-File-") {
        return Err("That isn’t a private key. It starts with “-----BEGIN … PRIVATE KEY-----”.".into());
    }
    if text.contains("-----BEGIN ") && !text.contains("-----END ") {
        return Err("The end of the key is missing. Copy all of it, or choose the file.".into());
    }
    let locked_putty = text.starts_with("PuTTY-User-Key-File-") && !text.contains("Encryption: none");
    if locked_putty && passphrase.is_none() {
        return Ok(Read::Locked);
    }
    match decode_secret_key(text, passphrase) {
        Ok(key) if key.is_encrypted() => Ok(Read::Locked),
        Ok(key) => Ok(Read::Open(key)),
        Err(KeyError::KeyIsEncrypted) => Ok(Read::Locked),
        Err(_) if passphrase.is_some() => Err("That passphrase didn’t open the key.".into()),
        Err(_) if text.contains("ENCRYPTED") => Ok(Read::Locked),
        Err(error) => Err(format!("This key can’t be read: {error}")),
    }
}

pub(crate) fn look(text: &str, passphrase: Option<&str>) -> KeyText {
    match read(&tidy(text), passphrase.filter(|passphrase| !passphrase.is_empty())) {
        Ok(Read::Open(key)) => {
            let public = key.public_key();
            KeyText::Ready { kind: public.algorithm().as_str().into(), fingerprint: public.fingerprint(Default::default()).to_string() }
        }
        Ok(Read::Locked) => KeyText::Locked,
        Err(why) => KeyText::Wrong { why },
    }
}

/// Keeps a key, in OpenSSH's format whatever it came in. One with a passphrase stays locked with it.
pub(crate) fn add(home: &Path, name: &str, text: &str, passphrase: Option<&str>) -> Result<PhoneKey, CoreError> {
    let passphrase = passphrase.filter(|passphrase| !passphrase.is_empty());
    let text = tidy(text);
    let locked = matches!(read(&text, None).map_err(failed)?, Read::Locked);
    let Read::Open(key) = read(&text, passphrase).map_err(failed)? else { return Err(failed("Enter the key’s passphrase.")) };
    let kept = match passphrase {
        Some(passphrase) if locked => key.encrypt(&mut russh::keys::key::safe_rng(), passphrase).map_err(failed)?,
        _ => key.clone(),
    };
    let fingerprint = key.public_key().fingerprint(Default::default()).to_string();
    let public = key.public_key().to_openssh().map_err(failed)?;
    // The same key a second time is the one that is here.
    if let Some(here) = list(home).into_iter().find(|here| here.fingerprint == fingerprint) {
        return Ok(here);
    }
    let private = kept.to_openssh(LineEnding::LF).map_err(failed)?;
    let value = json!({ "name": name, "publicKey": public, "privateKey": *private, "encrypted": locked });
    let checked = files::check(&fingerprint, &value).ok_or_else(|| failed("This key can’t be kept."))?;
    let plain: String = name.trim().chars().map(|char| if char.is_ascii_alphanumeric() || "._-".contains(char) { char } else { '-' }).take(60).collect();
    let wish = format!("~/.ssh/{}", plain.trim_matches(['.', '-']));
    let wish = if files::allowed_name(&wish).is_some() { wish } else { "~/.ssh/key".into() };
    let path = files::save(&home.join(".ssh"), &wish, &checked).map_err(failed)?;
    files::read(&path).map(shown).ok_or_else(|| failed("The key was written but can’t be read back."))
}

/// Makes a new key on this phone. Its private half has never been anywhere else.
pub(crate) fn make(home: &Path, name: &str) -> Result<PhoneKey, CoreError> {
    let key = PrivateKey::random(&mut russh::keys::key::safe_rng(), russh::keys::Algorithm::Ed25519).map_err(failed)?;
    add(home, name, &key.to_openssh(LineEnding::LF).map_err(failed)?, None)
}

/// The file of `path` if it is one of the app's own.
fn own(home: &Path, path: &str) -> Option<PathBuf> {
    files::allowed_name(path).map(|name| home.join(".ssh").join(name))
}

pub(crate) fn remove(home: &Path, path: &str) -> Result<(), CoreError> {
    let file = own(home, path).ok_or_else(|| failed("That isn’t a key on this phone."))?;
    fs::remove_file(&file).map_err(failed)?;
    let _ = fs::remove_file(format!("{}.pub", file.display()));
    Ok(())
}

/// The key files to log in with, in the order to try them, and the keys that are wanted but aren't
/// here. `chosen` is what the person picked on this phone and is used alone. `named` are the
/// profile's files, whose paths are the computer's, and `prints` the fingerprints of its keys.
pub(crate) fn pick(home: &Path, chosen: Option<&str>, named: &[String], prints: &[String]) -> (Vec<String>, Vec<String>) {
    let here = list(home);
    if let Some(chosen) = chosen {
        if own(home, chosen).is_some_and(|file| file.is_file()) {
            return (vec![chosen.into()], Vec::new());
        }
    }
    let mut found: Vec<String> = named.iter().filter(|path| terminal_ssh::expand_home(path).is_file()).cloned().collect();
    for key in here.iter().filter(|key| prints.contains(&key.fingerprint)) {
        if !found.contains(&key.path) {
            found.push(key.path.clone());
        }
    }
    let lacking = |print: &&String| !here.iter().any(|key| key.fingerprint == **print);
    let missing = match prints.is_empty() {
        false => prints.iter().filter(lacking).cloned().collect(),
        true => named.iter().filter(|path| !found.contains(path)).cloned().collect(),
    };
    if found.is_empty() {
        // Servers hang up after a few keys, and one with a passphrase would ask for it.
        let mut rest = here;
        rest.sort_by_key(|key| key.encrypted);
        found = rest.into_iter().take(4).map(|key| key.path).collect();
    }
    (found, missing)
}
