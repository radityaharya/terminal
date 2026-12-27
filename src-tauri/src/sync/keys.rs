//! SSH key files: which ones there are, and checking and saving those that arrive.

use std::fs::{self, OpenOptions};
use std::io::{self, Read, Seek, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::Command;

use aws_lc_rs::digest;
use base64::Engine as _;
use base64::engine::general_purpose::{STANDARD, STANDARD_NO_PAD};
use nix::sys::memfd::{MFdFlags, memfd_create};
use serde_json::{Value, json};
use zeroize::Zeroizing;

use super::way::output_for;

const MAX_KEY: u64 = 64 << 10;

/// A private key file on this computer. Its text is only read when it is synced.
#[derive(Clone, Debug, PartialEq)]
pub struct KeyFile {
    pub path: PathBuf,
    pub public: String,
    pub fingerprint: String,
    pub encrypted: bool,
}

/// The file name in a path that a key may be saved as.
pub fn allowed_name(path: &str) -> Option<&str> {
    let name = path.strip_prefix("~/.ssh/")?;
    let plain = |byte: u8| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-');
    let taken = matches!(name, "config" | "environment" | "rc")
        || ["authorized_keys", "known_hosts"].iter().any(|start| name.starts_with(start));
    (!name.is_empty() && name.bytes().all(plain) && !name.starts_with(['.', '-']) && !name.ends_with(".pub") && !taken)
        .then_some(name)
}

/// `ssh-ed25519 AAAA…` without its comment, and its fingerprint.
fn public_key(line: &str) -> Option<(String, String)> {
    let mut words = line.split_whitespace();
    let (kind, encoded) = (words.next()?, words.next()?);
    let blob = STANDARD.decode(encoded).ok()?;
    if field(&mut &blob[..])? != kind.as_bytes() {
        return None;
    }
    let print = STANDARD_NO_PAD.encode(digest::digest(&digest::SHA256, &blob));
    Some((format!("{kind} {encoded}"), format!("SHA256:{print}")))
}

fn field<'a>(rest: &mut &'a [u8]) -> Option<&'a [u8]> {
    let (length, after) = rest.split_first_chunk::<4>()?;
    let (value, after) = after.split_at_checked(u32::from_be_bytes(*length) as usize)?;
    *rest = after;
    Some(value)
}

/// OpenSSH's own format has the public key outside the encrypted part.
fn outer_public(text: &str) -> Option<String> {
    Some(outer(text)?.1)
}

/// Whether it is encrypted, and the public key.
fn outer(text: &str) -> Option<(bool, String)> {
    let body = text.trim().strip_prefix("-----BEGIN OPENSSH PRIVATE KEY-----")?;
    let body: String = body.strip_suffix("-----END OPENSSH PRIVATE KEY-----")?.split_whitespace().collect();
    let bytes = Zeroizing::new(STANDARD.decode(body).ok()?);
    let mut rest = bytes.strip_prefix(b"openssh-key-v1\0")?;
    let locked = field(&mut rest)? != b"none";
    for _ in 0..2 {
        field(&mut rest)?;
    }
    let (_, mut rest) = rest.split_first_chunk::<4>()?;
    let blob = field(&mut rest)?;
    let kind = String::from_utf8(field(&mut &blob[..])?.to_vec()).ok()?;
    Some((locked, format!("{kind} {}", STANDARD.encode(blob))))
}

fn is_private(text: &str) -> bool {
    let first = text.trim_start().lines().next().unwrap_or_default().trim_end();
    first.starts_with("-----BEGIN ") && first.ends_with("PRIVATE KEY-----")
}

/// The public key of a private one that has no passphrase. ssh-keygen gets it from memory: a file
/// could be left behind, and it refuses the user's own when others may read it.
fn derived(text: &str) -> Option<String> {
    let mut file = fs::File::from(memfd_create(c"key", MFdFlags::MFD_CLOEXEC).ok()?);
    file.set_permissions(fs::Permissions::from_mode(0o600)).ok()?;
    file.write_all(text.as_bytes()).ok()?;
    file.rewind().ok()?;
    output_for(Command::new("ssh-keygen").args(["-y", "-P", "", "-f", "/dev/stdin"]), file.into())
}

/// Whether a private key has a passphrase, as the file itself says. None when it can't be read.
fn is_locked(text: &str) -> Option<bool> {
    if !text.contains("BEGIN OPENSSH PRIVATE KEY") {
        return Some(text.contains("BEGIN ENCRYPTED PRIVATE KEY") || text.contains("Proc-Type: 4,ENCRYPTED"));
    }
    Some(outer(text)?.0)
}

pub fn text(path: &Path) -> io::Result<Zeroizing<String>> {
    let refused = || io::Error::new(io::ErrorKind::InvalidData, "not a private key");
    if !fs::metadata(path)?.is_file() {
        return Err(refused());
    }
    let mut text = Zeroizing::new(String::new());
    fs::File::open(path)?.take(MAX_KEY + 1).read_to_string(&mut text)?;
    if text.len() as u64 > MAX_KEY || !is_private(&text) { Err(refused()) } else { Ok(text) }
}

pub fn read(path: &Path) -> Option<KeyFile> {
    let text = text(path).ok()?;
    let encrypted = is_locked(&text)?;
    let open = if encrypted { None } else { derived(&text) };
    let beside = || fs::read_to_string(format!("{}.pub", path.display())).ok();
    let (public, fingerprint) = public_key(&open.or_else(|| outer_public(&text)).or_else(beside)?)?;
    Some(KeyFile { path: path.into(), public, fingerprint, encrypted })
}

/// The keys in a folder and those named besides, each once.
pub fn list(folder: &Path, named: impl IntoIterator<Item = PathBuf>) -> Vec<KeyFile> {
    let inside = fs::read_dir(folder).into_iter().flatten().flatten().map(|entry| entry.path());
    let mut paths: Vec<_> = inside.chain(named).collect();
    paths.sort();
    paths.dedup();
    let mut keys: Vec<KeyFile> = Vec::new();
    for key in paths.iter().filter_map(|path| read(path)) {
        if !keys.iter().any(|other| other.fingerprint == key.fingerprint) {
            keys.push(key);
        }
    }
    keys
}

/// The value of an `ssh-key` record.
pub fn value(key: &KeyFile, home: &Path) -> io::Result<Value> {
    let name = key.path.file_name().unwrap_or_default().to_string_lossy();
    let path = match key.path.strip_prefix(home) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => key.path.display().to_string(),
    };
    let text = text(&key.path)?;
    Ok(json!({ "name": name, "path": path, "publicKey": key.public, "privateKey": *text, "encrypted": key.encrypted }))
}

/// A key that arrived, after the checks that it is what its record says.
pub struct Arrived {
    pub name: String,
    pub kind: String,
    pub encrypted: bool,
    text: Zeroizing<String>,
    public: String,
}

pub fn check(fingerprint: &str, value: &Value) -> Option<Arrived> {
    let text = Zeroizing::new(value["privateKey"].as_str()?.to_string());
    if text.len() as u64 > MAX_KEY || !is_private(&text) {
        return None;
    }
    let (public, print) = public_key(value["publicKey"].as_str()?)?;
    if print != fingerprint {
        return None;
    }
    let encrypted = is_locked(&text)?;
    // What is outside the encrypted part can be compared without the passphrase.
    let inner = if encrypted { outer_public(&text) } else { Some(derived(&text)?) };
    if let Some(inner) = inner
        && public_key(&inner)?.1 != fingerprint
    {
        return None;
    }
    if encrypted && value["encrypted"] != true {
        return None;
    }
    let kind = public.split(' ').next()?.to_string();
    let name = value["name"].as_str().unwrap_or_default().chars().filter(|char| !char.is_control()).take(80).collect();
    Some(Arrived { name, kind, encrypted, text, public })
}

/// Saves the key under the name it asks for, or one like it. No file is ever replaced.
pub fn save(folder: &Path, wish: &str, key: &Arrived) -> io::Result<PathBuf> {
    let name = allowed_name(wish).ok_or(io::Error::new(io::ErrorKind::InvalidInput, "the name isn’t allowed"))?;
    fs::DirBuilder::new().recursive(true).mode(0o700).create(folder)?;
    let create = |path: &Path, mode: u32, text: &str| {
        let mut file = OpenOptions::new().write(true).create_new(true).mode(mode).open(path)?;
        let written = file.write_all(text.as_bytes()).and_then(|()| file.sync_all());
        written.inspect_err(|_| drop(fs::remove_file(path)))
    };
    for number in 1..100 {
        let path = folder.join(if number == 1 { name.into() } else { format!("{name}-{number}") });
        let beside = folder.join(format!("{}.pub", path.file_name().unwrap_or_default().to_string_lossy()));
        // Someone else's public key beside this one would confuse ssh.
        if beside.symlink_metadata().is_ok() {
            continue;
        }
        match create(&path, 0o600, &key.text) {
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
            Ok(()) => {
                let _ = create(&beside, 0o644, &format!("{}\n", key.public));
                return Ok(path);
            }
        }
    }
    Err(io::Error::new(io::ErrorKind::AlreadyExists, "every name like it is taken"))
}

#[cfg(test)]
mod tests {
    use super::super::format::tests::vectors;
    use super::*;

    fn made(folder: &Path, name: &str, passphrase: &str) -> KeyFile {
        let path = folder.join(name);
        let args = ["-q", "-t", "ed25519", "-C", "made up", "-N", passphrase, "-f"];
        assert!(Command::new("ssh-keygen").args(args).arg(&path).status().unwrap().success());
        read(&path).unwrap()
    }

    #[test]
    fn names_match_the_vectors() {
        let all = vectors();
        for (group, allowed) in [("good", true), ("bad", false)] {
            for path in all["keyPaths"][group].as_array().unwrap() {
                assert_eq!(allowed_name(path.as_str().unwrap()).is_some(), allowed, "{path}");
            }
        }
    }

    #[test]
    fn keys_are_found_with_and_without_a_passphrase() {
        let folder = tempfile::tempdir().unwrap();
        let (plain, locked) = (made(folder.path(), "a", ""), made(folder.path(), "b", "made up"));
        assert!(!plain.encrypted && locked.encrypted);
        fs::set_permissions(&plain.path, fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(read(&plain.path).unwrap(), plain, "readable by others is not a passphrase");
        for (passphrase, encrypted) in [("", false), ("made up", true)] {
            let path = folder.path().join(format!("pem{encrypted}"));
            let args = ["-q", "-t", "rsa", "-b", "2048", "-m", "PEM", "-N", passphrase, "-f"];
            assert!(Command::new("ssh-keygen").args(args).arg(&path).status().unwrap().success());
            assert_eq!(read(&path).unwrap().encrypted, encrypted);
            for path in [path.clone(), path.with_extension("pub")] {
                fs::remove_file(path).unwrap();
            }
        }
        fs::write(folder.path().join("config"), "Host x\n").unwrap();
        fs::copy(&plain.path, folder.path().join("copy")).unwrap();
        assert_eq!(list(folder.path(), [locked.path.clone()]), [plain.clone(), locked.clone()]);
        for key in [plain, locked] {
            let arrived = check(&key.fingerprint, &value(&key, folder.path()).unwrap()).unwrap();
            assert_eq!((arrived.encrypted, arrived.kind.as_str()), (key.encrypted, "ssh-ed25519"));
        }
    }

    #[test]
    fn a_key_that_is_not_what_it_says_is_refused() {
        let folder = tempfile::tempdir().unwrap();
        let sample = &vectors()["objects"][1]["document"]["records"][0];
        let id = sample["id"].as_str().unwrap();
        assert!(check(id, &sample["value"]).is_some());
        assert!(check("SHA256:other", &sample["value"]).is_none());
        for passphrase in ["", "made up"] {
            let other = made(folder.path(), &format!("k{}", passphrase.len()), passphrase);
            let mut swapped = sample["value"].clone();
            swapped["privateKey"] = text(&other.path).unwrap().as_str().into();
            swapped["encrypted"] = other.encrypted.into();
            assert!(check(id, &swapped).is_none());
        }
        for text in ["", "#!/bin/sh", &format!("-----BEGIN PRIVATE KEY-----\n{}", "x".repeat(MAX_KEY as usize))] {
            let mut broken = sample["value"].clone();
            broken["privateKey"] = text.into();
            assert!(check(id, &broken).is_none());
        }
    }

    #[test]
    fn saving_never_replaces_a_file() {
        let home = tempfile::tempdir().unwrap();
        let folder = home.path().join(".ssh");
        let sample = &vectors()["objects"][1]["document"]["records"][0];
        let key = check(sample["id"].as_str().unwrap(), &sample["value"]).unwrap();
        let first = save(&folder, "~/.ssh/work", &key).unwrap();
        assert_eq!(first, folder.join("work"));
        assert_eq!(fs::metadata(&first).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(&folder).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(read(&first).unwrap().fingerprint, sample["id"]);
        fs::write(&first, "mine").unwrap();
        std::os::unix::fs::symlink("/nowhere", folder.join("work-2")).unwrap();
        assert_eq!(save(&folder, "~/.ssh/work", &key).unwrap(), folder.join("work-3"));
        assert_eq!(fs::read_to_string(&first).unwrap(), "mine");
        assert!(save(&folder, "~/.ssh/config", &key).is_err());
        assert!(save(&folder, "~/.ssh/../x", &key).is_err());
    }
}
