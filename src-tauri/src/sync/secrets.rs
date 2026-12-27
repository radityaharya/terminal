//! What sync keeps in the system keyring: the bucket's credentials and the vault key.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use keyring_core::{Error, api::CredentialStoreApi};
use zbus_secret_service_keyring_store::Store as Keyring;
use zeroize::Zeroizing;

use super::bucket::Credentials;
use super::format::Key;

const SERVICE: &str = "app.terminal.sync";
const CREDENTIALS: &str = "bucket";
const VAULT_KEY: &str = "vault-key";

/// Named secrets. Tests have their own, so they never touch the user's keyring.
pub trait Secrets: Send + Sync {
    fn get(&self, name: &str) -> Result<Option<Zeroizing<String>>, String>;
    /// None removes it.
    fn set(&self, name: &str, secret: Option<&str>) -> Result<(), String>;
}

pub struct System;

fn explained(error: Error) -> String {
    // The whole error could hold the secret itself, when it can't be decoded.
    let reason = match error {
        Error::PlatformFailure(error) | Error::NoStorageAccess(error) => format!(": {error}"),
        _ => String::new(),
    };
    format!("The system keyring didn’t work{reason}. Sync needs a Secret Service, such as GNOME Keyring or KWallet, that is unlocked.")
}

impl Secrets for System {
    fn get(&self, name: &str) -> Result<Option<Zeroizing<String>>, String> {
        let entry = Keyring::new().and_then(|store| store.build(SERVICE, name, None)).map_err(explained)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(explained(error)),
        }
    }

    fn set(&self, name: &str, secret: Option<&str>) -> Result<(), String> {
        let entry = Keyring::new().and_then(|store| store.build(SERVICE, name, None)).map_err(explained)?;
        let done = match secret {
            Some(secret) => entry.set_password(secret),
            None => entry.delete_credential(),
        };
        match done {
            Err(Error::NoEntry) if secret.is_none() => Ok(()),
            other => other.map_err(explained),
        }
    }
}

pub fn credentials(secrets: &dyn Secrets) -> Result<Option<Credentials>, String> {
    Ok(secrets.get(CREDENTIALS)?.and_then(|code| Credentials::from_code(&code).ok()))
}

pub fn save_credentials(secrets: &dyn Secrets, credentials: &Credentials) -> Result<(), String> {
    secrets.set(CREDENTIALS, Some(&credentials.code()))
}

pub fn vault_key(secrets: &dyn Secrets) -> Result<Option<Key>, String> {
    let Some(text) = secrets.get(VAULT_KEY)? else { return Ok(None) };
    let bytes = STANDARD.decode(text.as_bytes()).ok().map(Zeroizing::new);
    Ok(bytes.and_then(|bytes| <[u8; 32]>::try_from(bytes.as_slice()).ok()).map(Zeroizing::new))
}

pub fn save_vault_key(secrets: &dyn Secrets, key: &Key) -> Result<(), String> {
    secrets.set(VAULT_KEY, Some(&Zeroizing::new(STANDARD.encode(**key))))
}

/// Both are tried, so one that fails doesn't leave the other behind.
pub fn forget(secrets: &dyn Secrets) -> Result<(), String> {
    let (credentials, key) = (secrets.set(CREDENTIALS, None), secrets.set(VAULT_KEY, None));
    credentials.and(key)
}

#[cfg(test)]
pub mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::super::format::{random, tests::vectors};
    use super::*;

    #[derive(Default)]
    pub struct Memory(Mutex<HashMap<String, String>>);

    impl Secrets for Memory {
        fn get(&self, name: &str) -> Result<Option<Zeroizing<String>>, String> {
            Ok(self.0.lock().unwrap().get(name).cloned().map(Zeroizing::new))
        }

        fn set(&self, name: &str, secret: Option<&str>) -> Result<(), String> {
            let mut all = self.0.lock().unwrap();
            match secret {
                Some(secret) => drop(all.insert(name.into(), secret.into())),
                None => drop(all.remove(name)),
            }
            Ok(())
        }
    }

    #[test]
    fn secrets_come_back_as_they_were_and_can_be_forgotten() {
        let secrets = Memory::default();
        assert!(credentials(&secrets).unwrap().is_none() && vault_key(&secrets).unwrap().is_none());
        let all = vectors();
        let code = all["setupCode"]["text"].as_str().unwrap();
        save_credentials(&secrets, &Credentials::from_code(code).unwrap()).unwrap();
        let key: Key = Zeroizing::new(random());
        save_vault_key(&secrets, &key).unwrap();
        assert_eq!(*credentials(&secrets).unwrap().unwrap().code(), code);
        assert_eq!(*vault_key(&secrets).unwrap().unwrap(), *key);
        forget(&secrets).unwrap();
        assert!(credentials(&secrets).unwrap().is_none() && vault_key(&secrets).unwrap().is_none());
    }

    #[test]
    fn a_keyring_error_never_shows_the_secret() {
        let text = explained(Error::BadEncoding(b"made-up-secret".to_vec()));
        assert!(!text.contains("made-up") && !text.contains("109"), "{text}");
    }
}
