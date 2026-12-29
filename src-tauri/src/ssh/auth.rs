//! Logging in, in the order OpenSSH tries things: the agent's keys, key files, the server's own
//! questions, then a password.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use russh::client::{Handle, KeyboardInteractiveAuthResponse};
use russh::keys::agent::AgentIdentity;
use russh::keys::agent::client::AgentClient;
use russh::keys::ssh_key::PublicKey;
use russh::keys::{Error as KeyError, PrivateKeyWithHashAlg, load_public_key, load_secret_key};
use russh::{MethodKind, MethodSet};
use zeroize::Zeroizing;

use super::client::{Error, Handler, Resolved};
use super::{Env, Front};
use crate::config::expand_home;

pub(super) const DEFAULT_KEYS: [&str; 3] = ["id_rsa", "id_ecdsa", "id_ed25519"];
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
    let (mut keys, mut questions, mut password) = (false, false, false);
    loop {
        let has = |method| methods.contains(&method);
        let step = if has(MethodKind::PublicKey) && !keys {
            keys = true;
            public_keys(handle, server, env, front).await?
        } else if has(MethodKind::KeyboardInteractive) && !questions {
            questions = true;
            answer_questions(handle, user, front).await?
        } else if has(MethodKind::Password) && !password {
            password = true;
            ask_password(handle, server, front).await?
        } else {
            let tried: Vec<_> = methods.iter().map(<&str>::from).collect();
            return Err(Error(format!("{user}@{}: permission denied ({}).", server.host, tried.join(","))));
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

async fn public_keys(handle: &mut Handle<Handler>, server: &Resolved, env: &Env, front: &dyn Front) -> Result<Step, Error> {
    let user = server.user.as_str();
    let named = !server.identity_files.is_empty();
    let files: Vec<PathBuf> = match named {
        true => server.identity_files.iter().map(|file| expand_home(&file.replace("%d", "~"))).collect(),
        false => DEFAULT_KEYS.iter().map(|name| env.folder.join(name)).collect(),
    };
    let mut methods = MethodSet::empty();
    let hash = handle.best_supported_rsa_hash().await.map_err(failed)?.flatten();
    let mut offered: Vec<PublicKey> = Vec::new();

    let agent = server.options.identity_agent.as_deref();
    let agent = match agent {
        Some("none") => None,
        Some("SSH_AUTH_SOCK") | None => env.agent.clone(),
        Some(path) => Some(expand_home(path)),
    };
    if let Some(path) = agent
        && let Ok(mut agent) = AgentClient::connect_uds(&path).await
    {
        let only: Option<Vec<PublicKey>> = server.options.identities_only.unwrap_or_default().then(|| files.iter().filter_map(|file| public_half(file)).collect());
        for identity in agent.request_identities().await.unwrap_or_default() {
            let AgentIdentity::PublicKey { key, .. } = identity else { continue };
            if only.as_ref().is_some_and(|only| !only.iter().any(|other| other.key_data() == key.key_data())) {
                continue;
            }
            offered.push(key.clone());
            // A key the agent won't sign with is passed over.
            let Ok(result) = handle.authenticate_publickey_with(user, key.clone(), hash.filter(|_| key.algorithm().is_rsa()), &mut agent).await else { continue };
            if let Some(done) = step(result, &mut methods) {
                return Ok(done);
            }
        }
    }

    for file in &files {
        if !file.is_file() || public_half(file).is_some_and(|key| offered.iter().any(|other| other.key_data() == key.key_data())) {
            continue;
        }
        let Some(key) = load(file, front).await else { continue };
        let key = PrivateKeyWithHashAlg::new(Arc::new(key), hash);
        let result = handle.authenticate_publickey(user, key).await.map_err(failed)?;
        if let Some(done) = step(result, &mut methods) {
            return Ok(done);
        }
    }
    Ok(Step::Next(methods))
}

/// The public key of a file, from the `.pub` beside it or from the file itself.
fn public_half(file: &Path) -> Option<PublicKey> {
    let mut beside = file.as_os_str().to_owned();
    beside.push(".pub");
    load_public_key(beside).ok().or_else(|| load_secret_key(file, None).ok().map(|key| key.public_key().clone()))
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
