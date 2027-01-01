//! The `known_hosts` files: which keys a server is known by.

use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

use aws_lc_rs::{hmac, rand};
use base64::{Engine, engine::general_purpose::STANDARD};
use russh::keys::ssh_key::known_hosts::{Entry, HostPatterns, Marker};
use russh::keys::ssh_key::certificate::CertType;
use russh::keys::ssh_key::{Algorithm, Certificate, HashAlg, PublicKey};

use super::config::matches;

#[derive(Debug, PartialEq)]
pub enum Verdict {
    Known,
    /// Nothing is recorded for this server.
    Unknown,
    /// Keys are recorded for it and this is none of them, or it was revoked.
    Changed { file: PathBuf, line: usize },
}

struct Recorded {
    key: PublicKey,
    revoked: bool,
    file: PathBuf,
    line: usize,
}

/// A server's name as it is written in these files.
pub fn name(host: &str, port: u16) -> String {
    if port == 22 { host.into() } else { format!("[{host}]:{port}") }
}

fn recorded(name: &str, files: &[PathBuf]) -> Vec<Recorded> {
    let mut found = Vec::new();
    entries(files, |entry, file, line| {
        // What an authority vouches for is in `vouched`.
        if !matches!(entry.marker(), Some(Marker::CertAuthority)) && names(entry.host_patterns(), name) {
            let revoked = matches!(entry.marker(), Some(Marker::Revoked));
            found.push(Recorded { key: entry.public_key().clone(), revoked, file: file.into(), line });
        }
    });
    found
}

fn entries(files: &[PathBuf], mut take: impl FnMut(&Entry, &Path, usize)) {
    for file in files {
        let Ok(text) = fs::read_to_string(file) else { continue };
        for (index, line) in text.lines().enumerate() {
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            // A line that can't be read, such as for a kind of key that isn't known, is passed over.
            let Ok(entry) = line.parse::<Entry>() else { continue };
            take(&entry, file, index + 1);
        }
    }
}

/// The authorities whose certificates are taken for a server. One that is named without a port
/// counts for all ports.
pub fn authorities(name: &str, host: &str, files: &[PathBuf]) -> Vec<PublicKey> {
    let mut found = Vec::new();
    entries(files, |entry, _, _| {
        let patterns = entry.host_patterns();
        if matches!(entry.marker(), Some(Marker::CertAuthority)) && (names(patterns, name) || names(patterns, host)) {
            found.push(entry.public_key().clone());
        }
    });
    found
}

/// Checks a server's certificate. `None` when no trusted authority signed it, and its key then
/// counts as any other.
pub fn vouched(certificate: &Certificate, name: &str, host: &str, files: &[PathBuf]) -> Option<Result<(), String>> {
    let authorities = authorities(name, host, files);
    let signer = authorities.iter().find(|key| key.key_data() == certificate.signature_key())?;
    let revoked = recorded(name, files).into_iter().any(|other| {
        other.revoked && (other.key.key_data() == certificate.signature_key() || other.key.key_data() == certificate.public_key())
    });
    let principals = certificate.valid_principals();
    Some(if revoked {
        Err("it was revoked".into())
    } else if certificate.cert_type() != CertType::Host {
        Err("it is for a user, not a server".into())
    } else if matches!(certificate.signature().algorithm(), Algorithm::Rsa { hash: None }) {
        Err("it is signed in a way that is no longer safe".into())
    } else if certificate.critical_options().iter().next().is_some() {
        Err("it asks for something that isn’t known here".into())
    } else if !principals.is_empty() && !principals.iter().any(|principal| super::config::wildcard(principal, host)) {
        Err(format!("it is for {}", principals.join(", ")))
    } else if certificate.validate([&signer.fingerprint(HashAlg::Sha256)]).is_err() {
        Err("it has expired, isn’t valid yet or was forged".into())
    } else {
        Ok(())
    })
}

/// Whether a file of revoked keys names one of these. An error when that can't be told.
pub fn revoked(file: &Path, keys: &[&PublicKey]) -> Result<bool, String> {
    let unread = |why: String| format!("The revoked keys in {} couldn’t be read: {why}", file.display());
    let data = fs::read(file).map_err(|error| unread(error.to_string()))?;
    if data.starts_with(b"SSHKRL") {
        return Err(unread("only a list of public keys is supported.".into()));
    }
    let text = String::from_utf8(data).map_err(|_| unread("it isn’t text.".into()))?;
    let lines = text.lines().map(str::trim).filter(|line| !line.is_empty() && !line.starts_with('#'));
    Ok(lines.filter_map(|line| PublicKey::from_openssh(line).ok()).any(|other| keys.iter().any(|key| key.key_data() == other.key_data())))
}

fn names(patterns: &HostPatterns, name: &str) -> bool {
    match patterns {
        HostPatterns::Patterns(patterns) => matches(patterns, name),
        HostPatterns::HashedName { salt, hash } => {
            let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, salt);
            hmac::sign(&key, name.as_bytes()).as_ref() == hash
        }
    }
}

/// A known server that shows a key of another kind is treated as changed, as anyone can make up
/// a key of a kind that wasn't recorded.
pub fn check(name: &str, key: &PublicKey, files: &[PathBuf]) -> Verdict {
    let recorded = recorded(name, files);
    let same = |other: &&Recorded| other.key.key_data() == key.key_data();
    if let Some(revoked) = recorded.iter().filter(same).find(|other| other.revoked) {
        return Verdict::Changed { file: revoked.file.clone(), line: revoked.line };
    }
    if recorded.iter().any(|other| !other.revoked && same(&other)) {
        return Verdict::Known;
    }
    let trusted: Vec<_> = recorded.iter().filter(|other| !other.revoked).collect();
    match trusted.iter().find(|other| other.key.algorithm() == key.algorithm()).or(trusted.first()) {
        Some(other) => Verdict::Changed { file: other.file.clone(), line: other.line },
        None => Verdict::Unknown,
    }
}

/// The kinds of key recorded for a server, so that it is asked for one of them.
pub fn kinds(name: &str, files: &[PathBuf]) -> Vec<Algorithm> {
    recorded(name, files).iter().filter(|found| !found.revoked).map(|found| found.key.algorithm()).collect()
}

/// Adds a server's key to a file, which is made if it isn't there.
pub fn learn(name: &str, key: &PublicKey, file: &Path, hashed: bool) -> io::Result<()> {
    if let Some(folder) = file.parent() {
        DirBuilder::new().recursive(true).mode(0o700).create(folder)?;
    }
    let mut to = OpenOptions::new().read(true).append(true).create(true).mode(0o600).open(file)?;
    let mut line = String::new();
    // The last line may have no end.
    if to.seek(SeekFrom::End(0))? > 0 {
        to.seek(SeekFrom::End(-1))?;
        let mut last = [0];
        to.read_exact(&mut last)?;
        if last != *b"\n" {
            line.push('\n');
        }
    }
    let name = if hashed {
        let mut salt = [0; 20];
        rand::fill(&mut salt).map_err(|_| io::Error::other("no random numbers"))?;
        let hash = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, &salt), name.as_bytes());
        format!("|1|{}|{}", STANDARD.encode(salt), STANDARD.encode(hash.as_ref()))
    } else {
        name.to_owned()
    };
    let key = PublicKey::from(key.key_data().clone()).to_openssh().map_err(io::Error::other)?;
    line.push_str(&format!("{name} {key}\n"));
    to.write_all(line.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ";
    const TWO: &str = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAILIG2T/B0l0gaqj3puu510tu9N1OkQ4znY3LYuEm5zCF";

    fn key(text: &str) -> PublicKey {
        PublicKey::from_openssh(text).unwrap()
    }

    fn file(text: &str) -> (tempfile::TempDir, Vec<PathBuf>) {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("known_hosts");
        fs::write(&file, text).unwrap();
        (folder, vec![file])
    }

    #[test]
    fn a_server_is_known_changed_or_unknown() {
        let (_folder, files) = file(&format!("# a note\nweb,10.0.0.1 {ONE}\n[web]:2200 {TWO}\n"));
        assert_eq!(check("web", &key(ONE), &files), Verdict::Known);
        assert_eq!(check("10.0.0.1", &key(ONE), &files), Verdict::Known);
        assert_eq!(check(&name("web", 2200), &key(TWO), &files), Verdict::Known);
        assert_eq!(check("web", &key(TWO), &files), Verdict::Changed { file: files[0].clone(), line: 2 });
        assert_eq!(check("db", &key(ONE), &files), Verdict::Unknown);
    }

    #[test]
    fn a_revoked_key_is_never_trusted() {
        let (_folder, files) = file(&format!("web {ONE}\n@revoked * {ONE}\n"));
        assert!(matches!(check("web", &key(ONE), &files), Verdict::Changed { line: 2, .. }));
    }

    #[test]
    fn hashed_names_are_found() {
        // Made with `ssh-keygen -H` from a line for the host "web".
        let salt = b"01234567890123456789";
        let hash = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, salt), b"web");
        let (_folder, files) = file(&format!("|1|{}|{} {ONE}\n", STANDARD.encode(salt), STANDARD.encode(hash.as_ref())));
        assert_eq!(check("web", &key(ONE), &files), Verdict::Known);
        assert_eq!(check("db", &key(ONE), &files), Verdict::Unknown);
    }

    #[test]
    fn a_new_key_goes_on_a_line_of_its_own() {
        let (_folder, files) = file(&format!("db {ONE}"));
        learn("web", &key(TWO), &files[0], false).unwrap();
        learn("nas", &key(TWO), &files[0], true).unwrap();
        for (name, known) in [("db", ONE), ("web", TWO), ("nas", TWO)] {
            assert_eq!(check(name, &key(known), &files), Verdict::Known);
        }
        assert!(!fs::read_to_string(&files[0]).unwrap().contains("nas"));
    }

    #[test]
    fn a_list_of_revoked_keys_is_heeded_or_the_login_ends() {
        let (folder, files) = file(&format!("# gone\n{ONE}\n"));
        assert_eq!(revoked(&files[0], &[&key(ONE)]), Ok(true));
        assert_eq!(revoked(&files[0], &[&key(TWO)]), Ok(false));
        assert!(revoked(&folder.path().join("none"), &[&key(TWO)]).is_err());
    }
}
