//! Logging in, in the order OpenSSH tries things: a Kerberos ticket, certificates, the agent's
//! keys, key files, the server's own questions, then a password.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use russh::client::{Handle, KeyboardInteractiveAuthResponse};
use russh::keys::agent::{AgentIdentity, Constraint};
use russh::keys::agent::client::AgentClient;
use russh::keys::ssh_key::{Algorithm, Certificate, HashAlg, PublicKey};
use russh::keys::{Error as KeyError, PrivateKeyWithHashAlg, load_public_key, load_secret_key};
use russh::{AgentAuthError, MethodKind, MethodSet, Signer};
use tokio::net::UnixStream;
use zeroize::Zeroizing;

use super::client::{Error, Handler, Resolved};
use super::kerberos::{self, Kerberos};
use super::{Env, Front};

pub(super) const DEFAULT_KEYS: [&str; 5] = ["id_rsa", "id_ecdsa", "id_ecdsa_sk", "id_ed25519", "id_ed25519_sk"];
const ORDER: &str = "gssapi-with-mic,publickey,keyboard-interactive,password";
const TRIES: usize = 3;

enum Step {
    In,
    /// What the server still takes.
    Next(MethodSet),
}

fn failed(error: impl std::fmt::Display) -> Error {
    Error(format!("The login broke off: {error}"))
}

const GAVE_UP: &str = "The login was given up.";

pub(super) async fn log_in(handle: &mut Handle<Handler>, server: &Resolved, env: &Env, front: &dyn Front) -> Result<(), Error> {
    let user = server.user.as_str();
    let mut methods = match handle.authenticate_none(user).await.map_err(failed)? {
        russh::client::AuthResult::Success => return Ok(()),
        russh::client::AuthResult::Failure { remaining_methods, .. } => remaining_methods,
    };
    let options = &server.options;
    let on = |kind: MethodKind| match kind {
        MethodKind::GssapiWithMic => options.kerberos_login == Some(true),
        MethodKind::PublicKey => options.public_key_login != Some(false),
        MethodKind::KeyboardInteractive => options.questions_login != Some(false),
        MethodKind::Password => options.password_login != Some(false),
        _ => false,
    };
    let order = options.preferred_logins.as_deref().unwrap_or(ORDER);
    let mut left: Vec<MethodKind> = order.split(',').filter_map(|name| name.trim().parse().ok()).filter(|kind| on(*kind)).collect();
    loop {
        let Some(at) = left.iter().position(|kind| methods.contains(kind)) else {
            let tried: Vec<_> = methods.iter().map(<&str>::from).collect();
            return Err(Error(format!("{user}@{}: permission denied ({}).", server.host, tried.join(","))));
        };
        let step = match left.remove(at) {
            MethodKind::GssapiWithMic => ticket(handle, server).await?,
            MethodKind::PublicKey => public_keys(handle, server, env, front).await?,
            MethodKind::KeyboardInteractive => answer_questions(handle, user, front).await?,
            _ => ask_password(handle, server, front).await?,
        };
        match step {
            Step::In => return Ok(()),
            // Nothing new means this way is used up.
            Step::Next(next) if !next.is_empty() => methods = next,
            Step::Next(_) => {}
        }
    }
}

fn step(result: russh::client::AuthResult, methods: &mut MethodSet) -> Option<Step> {
    match result {
        russh::client::AuthResult::Success => Some(Step::In),
        russh::client::AuthResult::Failure { remaining_methods, partial_success } => {
            *methods = remaining_methods.clone();
            // The server took this one and wants another besides.
            partial_success.then_some(Step::Next(remaining_methods))
        }
    }
}

async fn ticket(handle: &mut Handle<Handler>, server: &Resolved) -> Result<Step, Error> {
    let mut methods = MethodSet::empty();
    let Some(mut kerberos) = Kerberos::new(&server.host, server.options.kerberos_delegate == Some(true)).await else { return Ok(Step::Next(methods)) };
    // A ticket that can't be used is passed over.
    let Ok(result) = handle.authenticate_gssapi_with_mic(&server.user, vec![kerberos::mechanism()], &mut kerberos).await else { return Ok(Step::Next(methods)) };
    Ok(step(result, &mut methods).unwrap_or(Step::Next(methods)))
}

type Agent = AgentClient<UnixStream>;

/// Signs for a certificate with the agent's plain key, as the agent may not know the certificate.
struct ByKey<'a>(&'a mut Agent);

impl Signer for ByKey<'_> {
    type Error = AgentAuthError;

    async fn auth_sign(&mut self, identity: &AgentIdentity, hash: Option<HashAlg>, data: Vec<u8>) -> Result<Vec<u8>, Self::Error> {
        let key = AgentIdentity::PublicKey { key: identity.public_key().into_owned(), comment: String::new() };
        self.0.auth_sign(&key, hash, data).await
    }
}

async fn public_keys(handle: &mut Handle<Handler>, server: &Resolved, env: &Env, front: &dyn Front) -> Result<Step, Error> {
    let user = server.user.as_str();
    let options = &server.options;
    let tokens = server.tokens();
    let files: Vec<PathBuf> = match server.identity_files.is_empty() {
        false => server.identity_files.iter().filter(|file| *file != "none").map(|file| tokens.path(file)).collect(),
        true => DEFAULT_KEYS.iter().map(|name| env.folder.join(name)).collect(),
    };
    let halves: Vec<Option<PublicKey>> = files.iter().map(|file| public_half(file)).collect();
    let mut methods = MethodSet::empty();
    let hash = handle.best_supported_rsa_hash().await.map_err(failed)?.flatten();
    let hash_for = |algorithm: &Algorithm| hash.filter(|_| matches!(algorithm, Algorithm::Rsa { .. }));

    let mut agent = match server.agent(env) {
        Some(path) => AgentClient::connect_uds(&path).await.ok(),
        None => None,
    };
    let held = match &mut agent {
        Some(agent) => agent.request_identities().await.unwrap_or_default(),
        None => Vec::new(),
    };

    // Those named in the config, and those beside the keys.
    let beside = files.iter().map(|file| with_end(file, "-cert.pub"));
    let named = options.certificate_files.iter().map(|file| tokens.path(file));
    let mut certificates: Vec<Certificate> = Vec::new();
    for certificate in named.chain(beside).filter_map(|file| Certificate::read_file(&file).ok()) {
        if !certificates.contains(&certificate) {
            certificates.push(certificate);
        }
    }
    for certificate in &certificates {
        let holds = held.iter().any(|identity| matches!(identity, AgentIdentity::PublicKey { key, .. } if key.key_data() == certificate.public_key()));
        let file = halves.iter().position(|half| half.as_ref().is_some_and(|key| key.key_data() == certificate.public_key()));
        let hash = hash_for(&certificate.algorithm());
        let result = if let (true, Some(agent)) = (holds, &mut agent) {
            let Ok(result) = handle.authenticate_certificate_with(user, certificate.clone(), hash, &mut ByKey(agent)).await else { continue };
            result
        } else if let Some(at) = file
            && let Some(key) = load(&files[at], front).await
        {
            handle.authenticate_openssh_cert(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash), certificate.clone()).await.map_err(failed)?
        } else {
            continue;
        };
        if let Some(done) = step(result, &mut methods) {
            return Ok(done);
        }
    }

    // Servers take only a few tries, so the keys that are meant for this one go first.
    let meant = |identity: &AgentIdentity| halves.iter().flatten().any(|half| half.key_data() == identity.public_key().key_data());
    let (first, others): (Vec<_>, Vec<_>) = held.into_iter().partition(meant);
    let others = if options.identities_only == Some(true) { Vec::new() } else { others };
    let mut offered: Vec<PublicKey> = Vec::new();
    if let Some(agent) = &mut agent {
        for identity in first.into_iter().chain(others) {
            let result = match identity {
                AgentIdentity::PublicKey { key, .. } => {
                    offered.push(key.clone());
                    let hash = hash_for(&key.algorithm());
                    handle.authenticate_publickey_with(user, key, hash, agent).await
                }
                AgentIdentity::Certificate { certificate, .. } if certificates.contains(&certificate) => continue,
                AgentIdentity::Certificate { certificate, .. } => {
                    let hash = hash_for(&certificate.algorithm());
                    handle.authenticate_certificate_with(user, certificate, hash, agent).await
                }
            };
            // A key the agent won't sign with is passed over.
            let Ok(result) = result else { continue };
            if let Some(done) = step(result, &mut methods) {
                return Ok(done);
            }
        }
    }

    for (file, half) in files.iter().zip(&halves) {
        if !file.is_file() || half.as_ref().is_some_and(|key| offered.iter().any(|other| other.key_data() == key.key_data())) {
            continue;
        }
        let Some(key) = load(file, front).await else { continue };
        if let Some(agent) = &mut agent {
            keep(agent, &key, options.keep_in_agent.as_deref(), file, front).await;
        }
        let result = if matches!(key.algorithm(), Algorithm::SkEd25519 | Algorithm::SkEcdsaSha2NistP256) {
            let Some((_helper, mut agent)) = hardware(&key).await else {
                front.say(&format!("{} is on a security key, which needs OpenSSH’s ssh-agent on this computer.\r\n", file.display()));
                continue;
            };
            front.say("Touch your security key if it blinks.\r\n");
            let Ok(result) = handle.authenticate_publickey_with(user, key.public_key().clone(), None, &mut agent).await else { continue };
            result
        } else {
            handle.authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash)).await.map_err(failed)?
        };
        if let Some(done) = step(result, &mut methods) {
            return Ok(done);
        }
    }
    Ok(Step::Next(methods))
}

/// What keeps a key on a security key, for an agent.
fn from_hardware(key: &russh::keys::PrivateKey) -> Option<Constraint> {
    let hardware = matches!(key.algorithm(), Algorithm::SkEd25519 | Algorithm::SkEcdsaSha2NistP256);
    hardware.then(|| Constraint::Extensions { name: b"sk-provider@openssh.com".to_vec(), details: b"internal".to_vec() })
}

/// An agent for one login, as OpenSSH's knows how to talk to security keys.
async fn hardware(key: &russh::keys::PrivateKey) -> Option<((tokio::process::Child, tempfile::TempDir), Agent)> {
    let folder = tempfile::tempdir().ok()?;
    let socket = folder.path().join("agent");
    let helper = tokio::process::Command::new("ssh-agent").arg("-D").arg("-a").arg(&socket).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true).spawn().ok()?;
    for _ in 0..100 {
        if let Ok(mut agent) = AgentClient::connect_uds(&socket).await {
            agent.add_identity(key, &[from_hardware(key)?]).await.ok()?;
            return Some(((helper, folder), agent));
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    None
}

/// Seconds, from a time such as `90`, `10m` or `1h30m`.
fn seconds(text: &str) -> Option<u32> {
    let (mut all, mut number) = (0u32, None::<u32>);
    for c in text.chars() {
        if let Some(digit) = c.to_digit(10) {
            number = Some(number.unwrap_or(0).checked_mul(10)?.checked_add(digit)?);
            continue;
        }
        let unit = match c.to_ascii_lowercase() {
            's' => 1,
            'm' => 60,
            'h' => 3600,
            'd' => 86400,
            'w' => 604800,
            _ => return None,
        };
        all = all.checked_add(number.take()?.checked_mul(unit)?)?;
    }
    all.checked_add(number.unwrap_or(0))
}

/// Gives the agent a key that was just opened, where the config has `AddKeysToAgent`.
async fn keep(agent: &mut Agent, key: &russh::keys::PrivateKey, how: Option<&str>, file: &Path, front: &dyn Front) {
    let mut limits = Vec::new();
    for word in how.unwrap_or("no").split_whitespace() {
        match word.to_ascii_lowercase().as_str() {
            "yes" | "true" => {}
            "confirm" => limits.push(Constraint::Confirm),
            "ask" => {
                let question = format!("Add key {} to the agent (yes/no)? ", file.display());
                if front.ask(&question, true).await.is_none_or(|answer| answer.trim() != "yes") {
                    return;
                }
            }
            time => match seconds(time) {
                Some(seconds) => limits.push(Constraint::KeyLifetime { seconds }),
                None => return,
            },
        }
    }
    limits.extend(from_hardware(key));
    let _ = agent.add_identity(key, &limits).await;
}

fn with_end(file: &Path, end: &str) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(end);
    name.into()
}

/// The public key of a file, from the `.pub` beside it or from the file itself.
fn public_half(file: &Path) -> Option<PublicKey> {
    load_public_key(with_end(file, ".pub")).ok().or_else(|| load_secret_key(file, None).ok().map(|key| key.public_key().clone()))
}

async fn load(file: &Path, front: &dyn Front) -> Option<russh::keys::PrivateKey> {
    match load_secret_key(file, None) {
        Ok(key) => return Some(key),
        Err(KeyError::KeyIsEncrypted) => {}
        Err(error) => {
            front.say(&format!("{} couldn’t be read: {error}\r\n", file.display()));
            return None;
        }
    }
    let question = format!("Enter passphrase for key '{}': ", file.display());
    for _ in 0..TRIES {
        let passphrase = Zeroizing::new(front.ask(&question, false).await?);
        // As with OpenSSH, an empty one skips the key.
        if passphrase.is_empty() {
            return None;
        }
        if let Ok(key) = load_secret_key(file, Some(&passphrase)) {
            return Some(key);
        }
        front.say("That passphrase didn’t open the key.\r\n");
    }
    None
}

async fn answer_questions(handle: &mut Handle<Handler>, user: &str, front: &dyn Front) -> Result<Step, Error> {
    let mut asked = 0;
    let mut answer = handle.authenticate_keyboard_interactive_start(user, None).await.map_err(failed)?;
    loop {
        answer = match answer {
            KeyboardInteractiveAuthResponse::Success => return Ok(Step::In),
            KeyboardInteractiveAuthResponse::Failure { remaining_methods, partial_success } => {
                // A wrong password shows only as a new failure, so it may be asked for again.
                if !partial_success && asked > 0 && asked < TRIES {
                    handle.authenticate_keyboard_interactive_start(user, None).await.map_err(failed)?
                } else {
                    return Ok(Step::Next(remaining_methods));
                }
            }
            KeyboardInteractiveAuthResponse::InfoRequest { name, instructions, prompts } => {
                for text in [name, instructions].into_iter().filter(|text| !text.is_empty()) {
                    front.say(&format!("{text}\r\n"));
                }
                asked += usize::from(!prompts.is_empty());
                let mut answers = Vec::new();
                for prompt in prompts {
                    answers.push(front.ask(&prompt.prompt, prompt.echo).await.ok_or_else(|| Error(GAVE_UP.into()))?);
                }
                handle.authenticate_keyboard_interactive_respond(answers).await.map_err(failed)?
            }
        };
    }
}

async fn ask_password(handle: &mut Handle<Handler>, server: &Resolved, front: &dyn Front) -> Result<Step, Error> {
    let mut methods = MethodSet::empty();
    let question = format!("{}@{}'s password: ", server.user, server.host);
    for _ in 0..TRIES {
        let password = front.ask(&question, false).await.ok_or_else(|| Error(GAVE_UP.into()))?;
        let result = handle.authenticate_password(&server.user, password).await.map_err(failed)?;
        if let Some(done) = step(result, &mut methods) {
            return Ok(done);
        }
        front.say("Permission denied, please try again.\r\n");
    }
    Ok(Step::Next(methods))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_read_as_openssh_writes_them() {
        assert_eq!([seconds("90"), seconds("10m"), seconds("1h30m"), seconds("1x"), seconds("h")], [Some(90), Some(600), Some(5400), None, None]);
    }
}
