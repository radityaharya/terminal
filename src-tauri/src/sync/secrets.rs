//! What sync keeps in the system keyring: the bucket's credentials and the vault key.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use keyring_core::{Error, api::CredentialStoreApi};
use zbus_secret_service_keyring_store::Store as Keyring;
use zeroize::Zeroizing;

use super::bucket::Credentials;
use super::format::{Key, is_hex_id};

pub const SERVICE: &str = "app.terminal.sync";
const CREDENTIALS: &str = "bucket";
const VAULT_KEY: &str = "vault-key";
const NEXT_KEY: &str = "next-vault-key";

/// Named secrets. Tests have their own, so they never touch the user's keyring.
pub trait Secrets: Send + Sync {
    fn get(&self, service: &str, name: &str) -> Result<Option<Zeroizing<String>>, String>;
    /// None removes it.
    fn set(&self, service: &str, name: &str, secret: Option<&str>) -> Result<(), String>;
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
    fn get(&self, service: &str, name: &str) -> Result<Option<Zeroizing<String>>, String> {
        let entry = Keyring::new().and_then(|store| store.build(service, name, None)).map_err(explained)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(Zeroizing::new(secret))),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(explained(error)),
        }
    }

    fn set(&self, service: &str, name: &str, secret: Option<&str>) -> Result<(), String> {
        let entry = Keyring::new().and_then(|store| store.build(service, name, None)).map_err(explained)?;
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
    Ok(secrets.get(SERVICE, CREDENTIALS)?.and_then(|code| Credentials::from_code(&code).ok()))
}

pub fn save_credentials(secrets: &dyn Secrets, credentials: &Credentials) -> Result<(), String> {
    secrets.set(SERVICE, CREDENTIALS, Some(&credentials.code()))
}

/// The vault it belongs to, and the key.
pub fn vault(secrets: &dyn Secrets) -> Result<Option<(String, Key)>, String> {
    read_vault(secrets, VAULT_KEY)
}

/// The same for the vault that is to replace it.
pub fn next_vault(secrets: &dyn Secrets) -> Result<Option<(String, Key)>, String> {
    read_vault(secrets, NEXT_KEY)
}

fn read_vault(secrets: &dyn Secrets, name: &str) -> Result<Option<(String, Key)>, String> {
    let Some(text) = secrets.get(SERVICE, name)? else { return Ok(None) };
    let read = || {
        let (vault, encoded) = text.split_once(':')?;
        let bytes = Zeroizing::new(STANDARD.decode(encoded).ok()?);
        let key = Zeroizing::new(<[u8; 32]>::try_from(bytes.as_slice()).ok()?);
        is_hex_id(vault).then(|| (vault.to_string(), key))
    };
    Ok(read())
}

pub fn save_vault(secrets: &dyn Secrets, vault: &str, key: &Key) -> Result<(), String> {
    write_vault(secrets, VAULT_KEY, vault, key)
}

pub fn save_next_vault(secrets: &dyn Secrets, vault: &str, key: &Key) -> Result<(), String> {
    write_vault(secrets, NEXT_KEY, vault, key)
}

pub fn forget_next_vault(secrets: &dyn Secrets) -> Result<(), String> {
    secrets.set(SERVICE, NEXT_KEY, None)
}

fn write_vault(secrets: &dyn Secrets, name: &str, vault: &str, key: &Key) -> Result<(), String> {
    let encoded = Zeroizing::new(STANDARD.encode(**key));
    secrets.set(SERVICE, name, Some(&Zeroizing::new(format!("{vault}:{}", *encoded))))
}

/// All are tried, so one that fails doesn't leave the other behind.
pub fn forget(secrets: &dyn Secrets) -> Result<(), String> {
    let done = [CREDENTIALS, VAULT_KEY, NEXT_KEY].map(|name| secrets.set(SERVICE, name, None));
    done.into_iter().collect()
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
        fn get(&self, service: &str, name: &str) -> Result<Option<Zeroizing<String>>, String> {
            Ok(self.0.lock().unwrap().get(&format!("{service} {name}")).cloned().map(Zeroizing::new))
        }

        fn set(&self, service: &str, name: &str, secret: Option<&str>) -> Result<(), String> {
            let name = format!("{service} {name}");
            let mut all = self.0.lock().unwrap();
            match secret {
                Some(secret) => drop(all.insert(name, secret.into())),
                None => drop(all.remove(&name)),
            }
            Ok(())
        }
    }

    #[test]
    fn secrets_come_back_as_they_were_and_can_be_forgotten() {
        let secrets = Memory::default();
        assert!(credentials(&secrets).unwrap().is_none() && vault(&secrets).unwrap().is_none());
        let all = vectors();
        let code = all["setupCode"]["text"].as_str().unwrap();
        save_credentials(&secrets, &Credentials::from_code(code).unwrap()).unwrap();
        let key: Key = Zeroizing::new(random());
        save_vault(&secrets, &"0a".repeat(16), &key).unwrap();
        assert_eq!(*credentials(&secrets).unwrap().unwrap().code(), code);
        let (id, saved) = vault(&secrets).unwrap().unwrap();
        assert_eq!((id, *saved), ("0a".repeat(16), *key));
        forget(&secrets).unwrap();
        assert!(credentials(&secrets).unwrap().is_none() && vault(&secrets).unwrap().is_none());
    }

    #[test]
    fn a_keyring_error_never_shows_the_secret() {
        let text = explained(Error::BadEncoding(b"made-up-secret".to_vec()));
        assert!(!text.contains("made-up") && !text.contains("109"), "{text}");
    }
}
