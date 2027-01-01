//! Settings, profiles and sync, with the desktop's own code. Settings and what sync reports go
//! to Kotlin as the JSON the desktop's interface gets, so there is one shape for both.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use terminal_sync::config::{Jump as Via, Saved, Settings, Store, Target, route};
use terminal_sync::sync::bucket::Bucket;
use terminal_sync::sync::format::made_passphrase;
use terminal_sync::sync::rebase;
use terminal_sync::sync::secrets::Secrets;
use terminal_sync::sync::service::{News, Parts, Service, Trouble};
use terminal_sync::theme::Theme;
use zeroize::Zeroizing;

use crate::keys::{self, KeyText, PhoneKey};
use crate::{CoreError, Jump, Server, failed};

/// Where secrets are kept, which is Android's Keystore.
#[uniffi::export(callback_interface)]
pub trait Vault: Send + Sync {
    /// `None` when there is nothing by that name.
    fn get(&self, service: String, name: String) -> Option<String>;
    /// `None` removes it. False when it couldn't be done.
    fn set(&self, service: String, name: String, secret: Option<String>) -> bool;
}

/// Told when sync changed something. Called from the core's threads.
#[uniffi::export(callback_interface)]
pub trait Changes: Send + Sync {
    fn settings(&self, json: String);
    fn sync_status(&self, json: String);
}

struct Keep(Box<dyn Vault>);

impl Secrets for Keep {
    fn get(&self, service: &str, name: &str) -> Result<Option<Zeroizing<String>>, String> {
        Ok(self.0.get(service.into(), name.into()).map(Zeroizing::new))
    }

    fn set(&self, service: &str, name: &str, secret: Option<&str>) -> Result<(), String> {
        match self.0.set(service.into(), name.into(), secret.map(str::to_owned)) {
            true => Ok(()),
            false => Err("Android couldn’t keep a secret.".into()),
        }
    }
}

fn json(value: &impl Serialize) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

/// The code and what else there is to say, for Kotlin to put into words.
fn trouble(trouble: Trouble) -> CoreError {
    failed(json(&trouble))
}

#[derive(uniffi::Record)]
pub struct Picture {
    pub width: u32,
    pub squares: Vec<u8>,
}

/// A profile's `resolved`, as docs/sync.md has it.
#[derive(Deserialize)]
struct Way {
    host: String,
    user: String,
    port: u16,
    #[serde(default)]
    keys: Vec<String>,
    #[serde(default)]
    jumps: Vec<Way>,
}

#[derive(uniffi::Object)]
pub struct Profiles {
    home: PathBuf,
    saved: Arc<Saved>,
    sync: Arc<Service>,
}

#[uniffi::export]
impl Profiles {
    /// `home` is the app's own folder, the same as the core's.
    #[uniffi::constructor]
    pub fn new(home: String, vault: Box<dyn Vault>, changes: Box<dyn Changes>) -> Result<Arc<Self>, CoreError> {
        let home = PathBuf::from(home);
        let saved = Arc::new(Saved::new(Store::new(home.join("settings")).map_err(failed)?));
        let (_, loaded) = saved.load();
        let sync = Arc::new(Service::new(Parts {
            saved: saved.clone(),
            secrets: Box::new(Keep(vault)),
            connect: Box::new(|credentials| Ok(Arc::new(Bucket::new(credentials)?))),
            prefix: "v1/".into(),
            home: home.clone(),
            tell: Box::new(move |news| match news {
                News::Status(status) => changes.sync_status(json(&status)),
                News::Settings(current) => changes.settings(json(&current.settings)),
            }),
        }));
        let runner = sync.clone();
        let intact = loaded.set_aside.is_none();
        std::thread::spawn(move || {
            if runner.begin(intact) {
                runner.recover();
            }
            runner.keep_going();
        });
        Ok(Arc::new(Self { home, saved, sync }))
    }

    pub fn settings(&self) -> String {
        json(&self.saved.settings())
    }

    /// What changed from `before` to `after` is laid over the settings as they now are, which
    /// sync may have moved on. Returns them.
    pub fn save_settings(&self, before: String, after: String) -> Result<String, CoreError> {
        let before: Settings = serde_json::from_str(&before).map_err(failed)?;
        let after: Settings = serde_json::from_str(&after).map_err(failed)?;
        let old = self.saved.settings();
        let current = self.saved.update(|now| Ok::<_, std::io::Error>(rebase(now, &before, &after))).map_err(failed)?;
        self.sync.changed(&old, &current.settings);
        Ok(json(&current.settings))
    }

    /// What it takes to log in to a saved ssh profile, its jump hosts first. A profile from another
    /// computer goes where that computer's ssh config leads.
    pub fn server(&self, profile: String) -> Result<Server, CoreError> {
        let settings = self.saved.settings();
        let found = settings.profiles.iter().find(|other| other.id == profile).ok_or_else(|| failed("That server was deleted."))?;
        let Target::Ssh { host, user, port, identity_files, jumps } = &found.target else { return Err(failed("That profile isn’t a server.")) };
        let chosen = self.chosen_keys();
        let own = chosen.get(&profile).map(String::as_str);
        if let Some(way) = self.sync.resolved(&profile).and_then(|way| serde_json::from_value::<Way>(way).ok()) {
            let (files, missing_keys) = keys::pick(&self.home, own, identity_files, &way.keys);
            let jumps = way.jumps.into_iter().map(|hop| Jump { identity_files: keys::pick(&self.home, None, &[], &hop.keys).0, host: hop.host, user: hop.user, port: Some(hop.port) }).collect();
            return Ok(Server { host: way.host, user: way.user, port: Some(way.port), identity_files: files, jumps, missing_keys });
        }
        let jumps: &[Via] = jumps;
        let way = route(jumps, &settings.profiles, Some(&found.target)).map_err(failed)?;
        let jumps = way.iter().map(|hop| Jump { host: hop.host.into(), user: hop.user.into(), port: hop.port, identity_files: keys::pick(&self.home, None, hop.identity_files, &[]).0 }).collect();
        let (files, missing_keys) = keys::pick(&self.home, own, identity_files, &[]);
        Ok(Server { host: host.clone(), user: user.clone(), port: *port, identity_files: files, jumps, missing_keys })
    }

    /// The keys on this phone.
    pub fn keys(&self) -> Vec<PhoneKey> {
        keys::list(&self.home)
    }

    pub fn look_at_key(&self, text: String, passphrase: Option<String>) -> KeyText {
        keys::look(&text, passphrase.as_deref())
    }

    pub fn add_key(&self, name: String, text: String, passphrase: Option<String>) -> Result<PhoneKey, CoreError> {
        keys::add(&self.home, &name, &text, passphrase.as_deref())
    }

    /// A new Ed25519 key. Servers let it in once they have its public line.
    pub fn make_key(&self, name: String) -> Result<PhoneKey, CoreError> {
        keys::make(&self.home, &name)
    }

    pub fn remove_key(&self, path: String) -> Result<(), CoreError> {
        keys::remove(&self.home, &path)?;
        self.choose(|chosen| chosen.retain(|_, other| *other != path))
    }

    /// The key picked on this phone for a server. It isn't synced: its file is only here, and in
    /// the profile it would take the place of the computers' own.
    pub fn server_key(&self, profile: String) -> Option<String> {
        self.chosen_keys().remove(&profile)
    }

    /// `None` goes back to the profile's own keys.
    pub fn choose_server_key(&self, profile: String, path: Option<String>) -> Result<(), CoreError> {
        self.choose(|chosen| match path {
            Some(path) => drop(chosen.insert(profile, path)),
            None => drop(chosen.remove(&profile)),
        })
    }

    pub fn default_theme(&self) -> String {
        json(&Theme::default_theme())
    }

    /// The theme in the text of a theme file, without an id yet.
    pub fn read_theme(&self, file: String) -> Result<String, CoreError> {
        Theme::from_file(file.as_bytes()).map(|theme| json(&theme)).map_err(failed)
    }

    /// The text of a theme file for `theme`.
    pub fn theme_file(&self, theme: String) -> Result<String, CoreError> {
        let theme: Theme = serde_json::from_str(&theme).map_err(failed)?;
        Ok(format!("{:#}\n", theme.to_file()))
    }

    pub fn sync_status(&self) -> String {
        json(&self.sync.status())
    }

    pub fn sync_now(&self) {
        self.sync.sync_soon();
    }

    /// The app came to the front.
    pub fn focused(&self) {
        self.sync.focused();
    }

    /// Returns `"make"`, `"join"` or `"on"`: what comes next.
    pub fn sync_connect(&self, address: String, token: String) -> Result<String, CoreError> {
        self.sync.connect(&address, &token).map(|step| json(&step)).map_err(trouble)
    }

    pub fn sync_connect_with_code(&self, code: String) -> Result<String, CoreError> {
        self.sync.connect_with_code(&code).map(|step| json(&step)).map_err(trouble)
    }

    pub fn sync_connect_again(&self) -> Result<String, CoreError> {
        self.sync.connect_again().map(|step| json(&step)).map_err(trouble)
    }

    pub fn sync_made_passphrase(&self) -> String {
        made_passphrase()
    }

    /// What joining would do, before it is confirmed.
    pub fn sync_unlock(&self, passphrase: String) -> Result<String, CoreError> {
        self.sync.unlock(&passphrase).map(|preview| json(&preview)).map_err(trouble)
    }

    pub fn sync_confirm(&self) -> Result<String, CoreError> {
        self.sync.confirm().map(|step| json(&step)).map_err(trouble)
    }

    pub fn sync_cancel(&self) {
        self.sync.cancel_setup();
    }

    pub fn sync_replace_token(&self, token: String) -> Result<(), CoreError> {
        self.sync.replace_token(&token).map_err(trouble)
    }

    pub fn sync_change_passphrase(&self, passphrase: String) -> Result<(), CoreError> {
        self.sync.change_passphrase(&passphrase).map_err(trouble)
    }

    /// What another device reads, as a QR code or typed. It holds the bucket's secret.
    pub fn sync_setup_code(&self) -> Result<String, CoreError> {
        self.sync.setup_code().map(|code| code.to_string()).map_err(trouble)
    }

    /// The setup code as a QR picture: its width, and a byte per square, 1 for dark.
    pub fn sync_setup_picture(&self) -> Result<Picture, CoreError> {
        let code = self.sync.setup_code().map_err(trouble)?;
        let drawn = qrcode::QrCode::with_error_correction_level(code.as_bytes(), qrcode::EcLevel::M).map_err(failed)?;
        let squares = drawn.to_colors().into_iter().map(|square| u8::from(square == qrcode::Color::Dark)).collect();
        Ok(Picture { width: drawn.width() as u32, squares })
    }

    pub fn sync_turn_off(&self) -> Result<(), CoreError> {
        self.sync.turn_off().map_err(trouble)
    }

    pub fn sync_start_over(&self, passphrase: String) -> Result<(), CoreError> {
        self.sync.start_over(&passphrase).map_err(trouble)
    }

    pub fn sync_choose_keys(&self, on: bool) -> Result<(), CoreError> {
        self.sync.choose_keys(on).map_err(trouble)
    }

    pub fn sync_choose_key(&self, fingerprint: String, on: bool) -> Result<(), CoreError> {
        self.sync.choose_key(&fingerprint, on).map_err(trouble)
    }

    pub fn sync_local_keys(&self) -> String {
        json(&self.sync.local_keys())
    }

    pub fn sync_bucket_keys(&self) -> Result<String, CoreError> {
        self.sync.bucket_keys().map(|keys| json(&keys)).map_err(trouble)
    }

    /// Writes a key from the bucket into `~/.ssh` and says where.
    pub fn sync_save_key(&self, fingerprint: String) -> Result<String, CoreError> {
        self.sync.save_key(&fingerprint).map_err(trouble)
    }
}

impl Profiles {
    fn chosen_keys(&self) -> BTreeMap<String, String> {
        std::fs::read(self.home.join("keys.json")).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default()
    }

    fn choose(&self, change: impl FnOnce(&mut BTreeMap<String, String>)) -> Result<(), CoreError> {
        let mut chosen = self.chosen_keys();
        change(&mut chosen);
        std::fs::write(self.home.join("keys.json"), json(&chosen)).map_err(failed)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use serde_json::Value;

    use super::*;

    #[derive(Default)]
    struct Memory(Mutex<HashMap<String, String>>);

    impl Vault for Memory {
        fn get(&self, service: String, name: String) -> Option<String> {
            self.0.lock().unwrap().get(&format!("{service} {name}")).cloned()
        }

        fn set(&self, service: String, name: String, secret: Option<String>) -> bool {
            let mut all = self.0.lock().unwrap();
            let name = format!("{service} {name}");
            match secret {
                Some(secret) => drop(all.insert(name, secret)),
                None => drop(all.remove(&name)),
            }
            true
        }
    }

    struct Quiet;

    impl Changes for Quiet {
        fn settings(&self, _: String) {}
        fn sync_status(&self, _: String) {}
    }

    #[test]
    fn a_profile_is_saved_and_its_jump_hosts_come_with_it() {
        let folder = tempfile::tempdir().unwrap();
        let open = || Profiles::new(folder.path().display().to_string(), Box::new(Memory::default()), Box::new(Quiet)).unwrap();
        let library = open();
        let before = library.settings();
        let mut after: Value = serde_json::from_str(&before).unwrap();
        let profile = |id: &str, host: &str, jumps: Value| {
            serde_json::json!({ "id": id, "name": id, "group": "", "icon": "server", "color": "", "fixedTitle": false,
                "target": { "type": "ssh", "host": host, "user": "me", "port": null, "identityFiles": [], "jumps": jumps } })
        };
        after["profiles"] = serde_json::json!([profile("gate", "gate.test", serde_json::json!([])), profile("web", "web.test", serde_json::json!([{ "type": "profile", "id": "gate" }]))]);
        library.save_settings(before, after.to_string()).unwrap();
        let server = open().server("web".into()).unwrap();
        assert_eq!((server.host.as_str(), server.jumps.len(), server.jumps[0].host.as_str()), ("web.test", 1, "gate.test"));
    }

    /// The host is a name that only the computer's ssh config knows, and its key has another path here.
    #[test]
    fn a_synced_alias_leads_where_the_computer_said() {
        let folder = tempfile::tempdir().unwrap();
        let file = folder.path().join("made");
        assert!(std::process::Command::new("ssh-keygen").args(["-q", "-t", "ed25519", "-N", "", "-f"]).arg(&file).status().unwrap().success());
        let key = keys::add(folder.path(), "mine", &std::fs::read_to_string(file).unwrap(), None).unwrap();
        let open = || Profiles::new(folder.path().display().to_string(), Box::new(Memory::default()), Box::new(Quiet)).unwrap();
        let target = serde_json::json!({ "type": "ssh", "host": "web", "user": "", "port": null, "identityFiles": ["~/.ssh/work"], "jumps": [] });
        let library = open();
        let before = library.settings();
        let mut after: Value = serde_json::from_str(&before).unwrap();
        after["profiles"] = serde_json::json!([{ "id": "web", "name": "Web", "group": "", "icon": "server", "color": "", "fixedTitle": false, "target": target }]);
        library.save_settings(before, after.to_string()).unwrap();
        assert_eq!(library.server("web".into()).unwrap().host, "web");
        drop(library);
        let record = serde_json::json!({ "type": "profile", "id": "web", "at": 1, "by": "computer", "value": { "name": "Web", "target": target,
            "resolved": { "host": "10.0.0.5", "user": "admin", "port": 2200, "keys": [key.fingerprint, "SHA256:elsewhere"],
                "jumps": [{ "host": "gate.test", "user": "me", "port": 22, "keys": [] }] } } });
        let state = serde_json::json!({ "vault": "made-up", "data": { "document": { "version": 1, "records": [record] }, "etag": null, "applied": {}, "applying": null, "sent": [] } });
        std::fs::write(folder.path().join("settings/sync.json"), state.to_string()).unwrap();
        let library = open();
        let mut server = library.server("web".into()).unwrap();
        for _ in 0..200 {
            if server.host != "web" {
                break;
            }
            // It is read by a thread of its own.
            std::thread::sleep(std::time::Duration::from_millis(10));
            server = library.server("web".into()).unwrap();
        }
        assert_eq!((server.host.as_str(), server.user.as_str(), server.port, server.jumps[0].host.as_str()), ("10.0.0.5", "admin", Some(2200), "gate.test"));
        assert_eq!((&server.identity_files, &server.missing_keys), (&vec![key.path.clone()], &vec!["SHA256:elsewhere".to_owned()]));

        // Picking a key here leaves the profile, which the computers share, as it was.
        let shared = library.settings();
        library.choose_server_key("web".into(), Some(key.path.clone())).unwrap();
        assert_eq!((library.settings(), library.server_key("web".into())), (shared, Some(key.path.clone())));
        library.remove_key(key.path).unwrap();
        assert_eq!(library.server_key("web".into()), None);
    }
}
