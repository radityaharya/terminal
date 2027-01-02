//! Sync as the app runs it: when, with which secrets, and how it is set up and turned off.

use std::collections::BTreeSet;
use std::io;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use ts_rs::TS;
use zeroize::Zeroizing;

use super::Code;
use super::bucket::{Address, Credentials, Expect, Got, Objects, Put};
use super::engine::{Device, Vault};
use super::engine_keys::{AI_KEY, KeyHost, SSH_KEY};
use super::format::{Document, Header, Key, Kind, SHORTEST_PASSPHRASE, hex, is_deleted, normalized, random, unseal};
use super::keys::{self, KeyFile};
use super::records::{Preview, key, preview, rebase, says, view};
use super::secrets::{self, SERVICE, Secrets};
use super::state::{Choices, State, Synced, Wish};
use crate::config::{Current, Jump, Saved, Settings, Target, expand_home};
use crate::guard;

const AFTER_START: Duration = Duration::from_secs(2);
const AFTER_CHANGE: Duration = Duration::from_secs(3);
const BETWEEN: Duration = Duration::from_secs(300);
const AFTER_FOCUS: Duration = Duration::from_secs(60);
const AFTER_BUSY: Duration = Duration::from_secs(20);
const AFTER_OFFLINE: Duration = Duration::from_secs(60);

/// Why something didn't work, for the interface to put into words.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct Trouble {
    pub code: Code,
    /// In words, where the code says too little.
    pub detail: Option<String>,
}

impl From<Code> for Trouble {
    fn from(code: Code) -> Self {
        Self { code, detail: None }
    }
}

impl From<String> for Trouble {
    fn from(detail: String) -> Self {
        Self { code: Code::Failed, detail: Some(detail) }
    }
}

impl From<io::Error> for Trouble {
    fn from(error: io::Error) -> Self {
        format!("A file couldn’t be saved on this computer: {error}.").into()
    }
}

type Outcome<T> = Result<T, Trouble>;

#[derive(Clone, Debug, Default, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SyncStatus {
    pub on: bool,
    pub address: String,
    pub syncing: bool,
    /// In milliseconds since 1970.
    #[ts(type = "number | null")]
    pub last_sync: Option<i64>,
    pub trouble: Option<Trouble>,
    pub keys: bool,
    /// The fingerprints of the ssh keys that are synced from here.
    pub picked: Vec<String>,
    pub ai_key: bool,
    /// Keys that were turned off and may still be in the bucket.
    pub leaving: usize,
}

impl SyncStatus {
    fn may_try(&self) -> bool {
        let trouble = self.trouble.as_ref().map(|trouble| trouble.code);
        self.on && matches!(trouble, None | Some(Code::Offline | Code::Busy))
    }
}

/// What comes next while sync is set up.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum SetupStep {
    /// The bucket has no vault, so a passphrase is made.
    Make,
    /// It has one, so its passphrase is needed.
    Join,
    On,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct LocalKey {
    pub fingerprint: String,
    pub path: String,
    pub kind: String,
    pub encrypted: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct BucketKey {
    pub fingerprint: String,
    pub name: String,
    /// Empty when the key isn't what its record says. Then it can't be saved.
    pub kind: String,
    pub encrypted: bool,
}

/// What the interface is told without asking.
pub enum News {
    Status(SyncStatus),
    Settings(Current),
}

type Connect = Box<dyn Fn(Credentials) -> Result<Arc<dyn Objects>, Code> + Send + Sync>;

pub struct Parts {
    pub saved: Arc<Saved>,
    pub secrets: Box<dyn Secrets>,
    pub connect: Connect,
    pub prefix: String,
    pub home: PathBuf,
    pub tell: Box<dyn Fn(News) + Send + Sync>,
}

/// A setup that the user hasn't confirmed yet. Nothing of it is saved.
struct Setup {
    credentials: Credentials,
    objects: Arc<dyn Objects>,
    header: Option<Header>,
    /// Only once the passphrase is known.
    key: Option<Key>,
    make: bool,
}

struct Open {
    objects: Arc<dyn Objects>,
    vault: String,
    key: Key,
}

#[derive(Default)]
struct Plan {
    due: Option<Instant>,
    last: Option<Instant>,
}

pub struct Service {
    parts: Parts,
    state: Mutex<State>,
    /// Held by whatever talks to the bucket, so there is only ever one.
    turn: Mutex<()>,
    open: Mutex<Option<Arc<Open>>>,
    setup: Mutex<Option<Setup>>,
    condition: Mutex<(bool, Option<Trouble>)>,
    shown: Mutex<SyncStatus>,
    begun: AtomicBool,
    /// The AI servers whose key the user saved or removed since the last sync of keys began.
    /// Whoever writes such a key holds this.
    own_ai_keys: Mutex<BTreeSet<String>>,
    plan: Mutex<Plan>,
    woken: Condvar,
}

fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as i64)
}

fn missing_secrets() -> Trouble {
    "The system keyring no longer has what sync needs. Turn sync off and set it up again.".to_string().into()
}

fn check_passphrase(passphrase: &str) -> Outcome<()> {
    if normalized(passphrase).chars().count() < SHORTEST_PASSPHRASE {
        return Err(format!("The passphrase needs at least {SHORTEST_PASSPHRASE} characters.").into());
    }
    Ok(())
}

impl Service {
    pub fn new(parts: Parts) -> Self {
        Self {
            parts,
            state: Mutex::default(),
            turn: Mutex::default(),
            open: Mutex::default(),
            setup: Mutex::default(),
            condition: Mutex::default(),
            shown: Mutex::default(),
            begun: AtomicBool::new(false),
            own_ai_keys: Mutex::default(),
            plan: Mutex::default(),
            woken: Condvar::new(),
        }
    }

    /// Reads what the last run left. `intact` says whether the settings could be read. It has to
    /// be over before the settings can change, or lost ones would look deleted at the next start.
    /// True when `recover` is needed, which may take longer.
    pub fn begin(&self, intact: bool) -> bool {
        if self.begun.swap(true, Ordering::Relaxed) {
            return false;
        }
        let store = &self.parts.saved.store;
        let loaded = store.sync();
        let mut state = loaded.value;
        if !intact && (state.data.is_some() || state.joining.is_some()) {
            state.join_again();
            if store.save_sync(&state).is_err() {
                let _ = store.forget_sync();
            }
        } else if let Some(data) = &mut state.data
            && data.note_applied(&view(&self.parts.saved.settings(), &self.parts.home))
        {
            // Failing changes nothing yet, and the next sync saves it as well.
            let _ = store.save_sync(&state);
        }
        *guard(&self.state) = state;
        self.tell();
        self.due_in(AFTER_START);
        !loaded.found && store.sync_was_broken()
    }

    /// The records are lost, but the keyring still knows the vault, so this device joins again.
    pub fn recover(&self) {
        let _turn = guard(&self.turn);
        if guard(&self.state).vault.is_some() {
            return;
        }
        let secrets = &*self.parts.secrets;
        let (Ok(vault), Ok(credentials)) = (secrets::vault(secrets), secrets::credentials(secrets)) else { return };
        let store = &self.parts.saved.store;
        if let (Some((vault, _)), Some(credentials)) = (vault, credentials) {
            let state = State { address: credentials.address.text(), ..State::joined(&vault) };
            if store.save_sync(&state).is_err() {
                return;
            }
            *guard(&self.state) = state;
            self.tell();
            self.due_in(AFTER_START);
        }
        store.forget_broken_sync();
    }

    /* When */

    fn due_in(&self, time: Duration) {
        guard(&self.plan).due = Some(Instant::now() + time);
        self.woken.notify_all();
    }

    pub fn sync_soon(&self) {
        guard(&self.condition).1 = None;
        self.due_in(Duration::ZERO);
    }

    /// The user looks at the app again.
    pub fn focused(&self) {
        let recent = guard(&self.plan).last.is_some_and(|last| last.elapsed() < AFTER_FOCUS);
        if !recent && self.status().may_try() {
            self.due_in(Duration::ZERO);
        }
    }

    pub fn changed(&self, before: &Settings, after: &Settings) {
        if self.may_try() && before != after && view(before, &self.parts.home) != view(after, &self.parts.home) {
            self.due_in(AFTER_CHANGE);
        }
    }

    /// Other trouble needs the user first.
    fn may_try(&self) -> bool {
        self.look().may_try()
    }

    /// Runs for as long as the app does, on a thread of its own.
    pub fn keep_going(&self) {
        loop {
            let mut plan = guard(&self.plan);
            loop {
                let left = plan.due.map(|due| due.saturating_duration_since(Instant::now()));
                plan = match left {
                    Some(Duration::ZERO) => break,
                    Some(left) => self.woken.wait_timeout(plan, left).unwrap_or_else(|broken| broken.into_inner()).0,
                    None => self.woken.wait(plan).unwrap_or_else(|broken| broken.into_inner()),
                };
            }
            plan.due = None;
            drop(plan);
            if !self.may_try() {
                continue;
            }
            let next = match self.sync() {
                Ok(()) => BETWEEN,
                Err(Trouble { code: Code::Busy, .. }) => AFTER_BUSY,
                Err(Trouble { code: Code::Offline, .. }) => AFTER_OFFLINE,
                Err(_) => continue,
            };
            // What changed meanwhile may have asked for an earlier one.
            guard(&self.plan).due.get_or_insert(Instant::now() + next);
        }
    }

    /* What the interface shows */

    /// As it was last told. It never waits, because the window asks for it.
    pub fn status(&self) -> SyncStatus {
        guard(&self.shown).clone()
    }

    fn look(&self) -> SyncStatus {
        let (syncing, trouble) = guard(&self.condition).clone();
        let state = guard(&self.state);
        SyncStatus {
            on: state.vault.is_some(),
            address: state.address.clone(),
            syncing,
            last_sync: state.last_sync,
            trouble,
            keys: state.choices.keys,
            picked: state.choices.picked.iter().cloned().collect(),
            ai_key: state.choices.ai_key,
            leaving: state.choices.leaving(),
        }
    }

    fn tell(&self) {
        let status = self.look();
        guard(&self.shown).clone_from(&status);
        (self.parts.tell)(News::Status(status));
    }

    fn condition(&self, syncing: bool, trouble: Option<Trouble>) {
        *guard(&self.condition) = (syncing, trouble);
        self.tell();
    }

    /* Syncing */

    pub fn sync(&self) -> Outcome<()> {
        let _turn = guard(&self.turn);
        if guard(&self.state).vault.is_none() {
            return Ok(());
        }
        self.sync_now()
    }

    /// For those who have the turn already.
    fn sync_now(&self) -> Outcome<()> {
        guard(&self.plan).last = Some(Instant::now());
        let trouble = guard(&self.condition).1.clone();
        self.condition(true, trouble);
        let done = self.sync_all();
        self.condition(false, done.clone().err());
        done
    }

    fn sync_all(&self) -> Outcome<()> {
        self.finish_starting_over()?;
        let open = self.open()?;
        let vault = self.vault(&open);
        let mut state = guard(&self.state).clone();
        vault.sync_data(self, &mut state, &self.parts.home, now())?;
        let choices = self.choices();
        if choices.keys || choices.leaving() > 0 {
            vault.sync_keys(self, &mut state, now())?;
            self.save(&state)?;
        }
        while let Some(old) = state.replaced.first().cloned() {
            for kind in [Kind::Data, Kind::Keys] {
                open.objects.delete(&format!("{}{old}/{}", self.parts.prefix, kind.name()))?;
            }
            state.replaced.remove(&old);
            self.save(&state)?;
        }
        Ok(())
    }

    fn vault<'a>(&'a self, open: &'a Open) -> Vault<'a> {
        Vault { objects: &*open.objects, prefix: &self.parts.prefix, id: &open.vault, key: &open.key }
    }

    /// The secrets are read once, because a keyring may ask the user each time.
    fn open(&self) -> Outcome<Arc<Open>> {
        let mut cached = guard(&self.open);
        if let Some(open) = &*cached {
            return Ok(open.clone());
        }
        let credentials = secrets::credentials(&*self.parts.secrets)?.ok_or_else(missing_secrets)?;
        let (vault, key) = secrets::vault(&*self.parts.secrets)?.ok_or_else(missing_secrets)?;
        if guard(&self.state).vault.as_ref() != Some(&vault) {
            return Err(missing_secrets());
        }
        let open = Arc::new(Open { objects: (self.parts.connect)(credentials)?, vault, key });
        *cached = Some(open.clone());
        Ok(open)
    }

    fn vault_name(&self) -> String {
        format!("{}vault.json", self.parts.prefix)
    }

    /* Setting up */

    pub fn connect(&self, address: &str, token: &str) -> Outcome<SetupStep> {
        let address = Address::read(address)?;
        self.check_keyring()?;
        self.prepare(Credentials::from_token(address, token)?)
    }

    pub fn connect_with_code(&self, code: &str) -> Outcome<SetupStep> {
        let credentials = Credentials::from_code(code)?;
        self.check_keyring()?;
        self.prepare(credentials)
    }

    /// Sets up again with the bucket that is in use, after its vault was replaced or deleted.
    pub fn connect_again(&self) -> Outcome<SetupStep> {
        self.prepare(secrets::credentials(&*self.parts.secrets)?.ok_or_else(missing_secrets)?)
    }

    /// Asked first, so nobody enters everything for nothing.
    fn check_keyring(&self) -> Outcome<()> {
        let secret = hex(&random::<16>());
        self.parts.secrets.set(SERVICE, "check", Some(&secret))?;
        let read = self.parts.secrets.get(SERVICE, "check")?;
        self.parts.secrets.set(SERVICE, "check", None)?;
        if read.as_deref() != Some(&secret) {
            return Err("The system keyring doesn’t keep what is saved in it, so sync can’t be turned on.".to_string().into());
        }
        Ok(())
    }

    fn prepare(&self, credentials: Credentials) -> Outcome<SetupStep> {
        let objects = (self.parts.connect)(credentials.clone())?;
        let header = match objects.get(&self.vault_name(), None)? {
            Got::Found { body, .. } => Some(Header::read(&body)?),
            _ => None,
        };
        let step = if header.is_some() { SetupStep::Join } else { SetupStep::Make };
        *guard(&self.setup) = Some(Setup { credentials, objects, header, key: None, make: false });
        Ok(step)
    }

    /// Says what the first sync would do. Nothing is written yet, here or in the bucket.
    pub fn unlock(&self, passphrase: &str) -> Outcome<Preview> {
        let mut setup = guard(&self.setup);
        let setup = setup.as_mut().ok_or_else(|| "Enter the address and token first.".to_string())?;
        let document = match &setup.header {
            Some(header) if !setup.make => {
                let key = header.open(passphrase)?;
                let name = format!("{}{}/{}", self.parts.prefix, header.vault, Kind::Data.name());
                let document = match setup.objects.get(&name, None)? {
                    Got::Found { body, .. } => unseal(&body, &header.vault, &key, Kind::Data)?,
                    _ => Document::default(),
                };
                setup.key = Some(key);
                document
            }
            _ => {
                check_passphrase(passphrase)?;
                let key: Key = Zeroizing::new(random());
                setup.header = Some(Header::wrap(&hex(&random::<16>()), &key, passphrase)?);
                setup.key = Some(key);
                setup.make = true;
                Document::default()
            }
        };
        Ok(preview(&document, &self.settings(), &self.parts.home))
    }

    pub fn cancel_setup(&self) {
        *guard(&self.setup) = None;
    }

    /// Turns sync on. The first sync follows at once.
    pub fn confirm(&self) -> Outcome<SetupStep> {
        let _turn = guard(&self.turn);
        let mut pending = guard(&self.setup);
        let ready = pending.as_ref().and_then(|setup| Some((setup, setup.header.as_ref()?, setup.key.as_ref()?)));
        let (setup, header, key) = ready.ok_or_else(|| "Enter the passphrase first.".to_string())?;
        if setup.make && let Put::Conflict = setup.objects.put(&self.vault_name(), header.write(), Expect::Nothing)? {
            // Another device made one meanwhile, so its passphrase is needed.
            let credentials = setup.credentials.clone();
            drop(pending);
            return self.prepare(credentials);
        }
        secrets::save_credentials(&*self.parts.secrets, &setup.credentials)?;
        secrets::save_vault(&*self.parts.secrets, &header.vault, key)?;
        let state = State { address: setup.credentials.address.text(), ..State::joined(&header.vault) };
        if let Err(error) = self.parts.saved.store.save_sync(&state) {
            let _ = secrets::forget(&*self.parts.secrets);
            return Err(error.into());
        }
        *guard(&self.open) = Some(Arc::new(Open { objects: setup.objects.clone(), vault: header.vault.clone(), key: key.clone() }));
        *guard(&self.state) = state;
        *pending = None;
        drop(pending);
        self.condition(false, None);
        self.sync_soon();
        Ok(SetupStep::On)
    }

    /* Changing */

    /// Another token for the same bucket. This device stays joined.
    pub fn replace_token(&self, token: &str) -> Outcome<()> {
        let address = Address::read(&guard(&self.state).address)?;
        let credentials = Credentials::from_token(address, token)?;
        let _turn = guard(&self.turn);
        let objects = (self.parts.connect)(credentials.clone())?;
        // A token for another bucket would only be found out later.
        objects.get(&self.vault_name(), None)?;
        secrets::save_credentials(&*self.parts.secrets, &credentials)?;
        *guard(&self.open) = None;
        self.sync_soon();
        Ok(())
    }

    pub fn change_passphrase(&self, passphrase: &str) -> Outcome<()> {
        check_passphrase(passphrase)?;
        let _turn = guard(&self.turn);
        // Unlike a sync, this isn't tried again by itself.
        let unchanged = |code: Code| match code {
            Code::Offline => Trouble { code, detail: Some("Not connected. The passphrase wasn’t changed.".into()) },
            code => code.into(),
        };
        let open = self.open()?;
        let (header, etag) = match open.objects.get(&self.vault_name(), None).map_err(unchanged)? {
            Got::Found { body, etag } => (Header::read(&body)?, etag.ok_or(Code::Failed)?),
            _ => return Err(Code::VaultGone.into()),
        };
        if header.vault != open.vault {
            return Err(Code::VaultChanged.into());
        }
        let next = Header::wrap(&open.vault, &open.key, passphrase)?.write();
        match open.objects.put(&self.vault_name(), next.clone(), Expect::Tag(&etag)) {
            Ok(Put::Done { .. }) => Ok(()),
            Ok(Put::Conflict) => Err(Code::Busy.into()),
            // It may have arrived all the same.
            Err(Code::Offline) => match open.objects.get(&self.vault_name(), None) {
                Ok(Got::Found { body, .. }) if body == next => Ok(()),
                Ok(_) => Err(unchanged(Code::Offline)),
                Err(_) => {
                    let detail = "The connection broke, so the new passphrase may or may not count already. Change it again once you’re connected.";
                    Err(Trouble { code: Code::Offline, detail: Some(detail.into()) })
                }
            },
            Err(code) => Err(code.into()),
        }
    }

    pub fn setup_code(&self) -> Outcome<Zeroizing<String>> {
        Ok(secrets::credentials(&*self.parts.secrets)?.ok_or_else(missing_secrets)?.code())
    }

    /// Forgets the bucket on this computer. Everything else stays, here and there.
    pub fn turn_off(&self) -> Outcome<()> {
        let _turn = guard(&self.turn);
        // The secrets first: once sync shows as off, nobody would look for them.
        secrets::forget(&*self.parts.secrets).map_err(|reason| format!("Sync is still on. {reason}"))?;
        *guard(&self.open) = None;
        *guard(&self.setup) = None;
        self.parts.saved.store.forget_sync()?;
        *guard(&self.state) = State::default();
        self.condition(false, None);
        Ok(())
    }

    /// A new vault with what is on this computer. Every other device has to join again.
    pub fn start_over(&self, passphrase: &str) -> Outcome<()> {
        check_passphrase(passphrase)?;
        let _turn = guard(&self.turn);
        // An earlier try may have reached the bucket, and its key is about to be replaced.
        match self.finish_starting_over() {
            Err(trouble) if trouble.code != Code::Damaged => return Err(trouble),
            _ => {}
        }
        let secrets = &*self.parts.secrets;
        let credentials = secrets::credentials(secrets)?.ok_or_else(missing_secrets)?;
        let objects = (self.parts.connect)(credentials)?;
        let mut state = guard(&self.state).clone();
        let etag = match objects.get(&self.vault_name(), None)? {
            Got::Found { body, etag } => {
                match Header::read(&body) {
                    Ok(header) => drop(state.replaced.insert(header.vault)),
                    // Being unreadable is one reason to start over. Being newer is not.
                    Err(Code::Damaged) => {}
                    Err(code) => return Err(code.into()),
                }
                Some(etag.ok_or(Code::Failed)?)
            }
            _ => None,
        };
        state.replaced.extend(state.vault.clone());
        let (vault, key): (String, Key) = (hex(&random::<16>()), Zeroizing::new(random()));
        let header = Header::wrap(&vault, &key, passphrase)?;
        // All that finishing needs is saved first, in case this is cut off anywhere from here.
        secrets::save_next_vault(secrets, &vault, &key)?;
        state.next = Some(vault);
        self.save(&state)?;
        let expect = etag.as_deref().map_or(Expect::Nothing, Expect::Tag);
        if let Put::Conflict = objects.put(&self.vault_name(), header.write(), expect)? {
            self.finish_starting_over()?;
            return Err(Code::Busy.into());
        }
        self.finish_starting_over()?;
        // Whatever goes wrong now is tried again like any other sync.
        let _ = self.sync_now();
        guard(&self.plan).due.get_or_insert(Instant::now() + AFTER_OFFLINE);
        self.woken.notify_all();
        Ok(())
    }

    /// Goes over to the new vault if the bucket has it, and otherwise stays with the old one.
    fn finish_starting_over(&self) -> Outcome<()> {
        let before = guard(&self.state).clone();
        let Some(next) = before.next.clone() else { return Ok(()) };
        let secrets = &*self.parts.secrets;
        let credentials = secrets::credentials(secrets)?.ok_or_else(missing_secrets)?;
        let objects = (self.parts.connect)(credentials)?;
        let there = match objects.get(&self.vault_name(), None)? {
            Got::Found { body, .. } => Some(Header::read(&body)?.vault),
            _ => None,
        };
        let key = secrets::next_vault(secrets)?.filter(|(vault, _)| *vault == next && there.as_ref() == Some(vault));
        let Some((vault, key)) = key else {
            // The bucket still has another one, whose objects have to stay.
            let mut replaced = before.replaced.clone();
            replaced.retain(|vault| Some(vault) != there.as_ref() && Some(vault) != before.vault.as_ref());
            self.save(&State { next: None, replaced, ..before })?;
            return Ok(secrets::forget_next_vault(secrets)?);
        };
        secrets::save_vault(secrets, &vault, &key)?;
        let mut replaced = before.replaced;
        replaced.remove(&vault);
        {
            let mut now = guard(&self.state);
            let state = State {
                address: before.address,
                // The user may have changed them since this began.
                choices: now.choices.clone().again(),
                replaced,
                // With all that only other apps know, and what was deleted.
                data: before.data.map(|data| Synced { etag: None, ..data }),
                ..State::joined(&vault)
            };
            self.parts.saved.store.save_sync(&state)?;
            *now = state;
        }
        *guard(&self.open) = Some(Arc::new(Open { objects, vault, key }));
        Ok(secrets::forget_next_vault(secrets)?)
    }

    /* Keys */

    fn choose(&self, choose: impl FnOnce(&mut Choices, &Document)) -> Outcome<()> {
        {
            let mut state = guard(&self.state);
            let mut next = state.clone();
            if next.vault.is_none() {
                return Err("Sync is off.".to_string().into());
            }
            choose(&mut next.choices, &state.known_keys);
            next.choices.turn += 1;
            self.parts.saved.store.save_sync(&next)?;
            *state = next;
        }
        self.tell();
        if self.may_try() {
            self.due_in(Duration::ZERO);
        }
        Ok(())
    }

    pub fn choose_keys(&self, on: bool) -> Outcome<()> {
        self.choose(|choices, _| choices.turn_on(on))
    }

    pub fn choose_key(&self, fingerprint: &str, on: bool) -> Outcome<()> {
        self.choose(|choices, _| choices.pick(fingerprint, on))
    }

    pub fn choose_ai_key(&self, on: bool) -> Outcome<()> {
        let origin = self.ai_origin();
        self.choose(|choices, known| {
            let live = known.records.iter().filter(|(name, record)| name.0 == AI_KEY && !is_deleted(record));
            choices.choose_ai_key(on, origin.as_deref(), live.map(|(name, _)| name.1.clone()));
        })
    }

    /// The user saves or removes the key for a server here. A sync can't put another one in between.
    pub fn own_ai_key(&self, origin: &str, removed: bool, write: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        let mut own = guard(&self.own_ai_keys);
        write()?;
        own.insert(origin.into());
        self.ai_key_saved(origin, removed);
        Ok(())
    }

    fn ai_key_saved(&self, origin: &str, removed: bool) {
        let on = {
            let choices = &guard(&self.state).choices;
            choices.keys && choices.ai_key
        };
        if !on {
            return;
        }
        // It is safe in the keyring already. If this can't be noted, only the bucket has the older one.
        let _ = self.choose(|choices, _| {
            if removed {
                choices.wishes.remove(&format!("{AI_KEY}/{origin}"));
            } else {
                choices.wish(AI_KEY, origin, Wish::Replace);
            }
        });
    }

    fn key_files(&self) -> Vec<KeyFile> {
        let settings = self.settings();
        let mut named = Vec::new();
        for profile in &settings.profiles {
            let Target::Ssh { identity_files, jumps, .. } = &profile.target else { continue };
            named.extend(identity_files);
            for jump in jumps {
                if let Jump::Address { identity_files, .. } = jump {
                    named.extend(identity_files);
                }
            }
        }
        keys::list(&self.parts.home.join(".ssh"), named.into_iter().map(|file| expand_home(file)))
    }

    /// Where a profile leads by the ssh config of the computer it was entered on. None when that
    /// isn't known, or no longer fits the profile as it is here.
    #[cfg_attr(not(test), allow(dead_code))] // Only an app without that config needs it.
    pub fn resolved(&self, profile: &str) -> Option<Value> {
        let here = view(&self.parts.saved.settings(), &self.parts.home).remove(&key("profile", profile))?;
        let state = guard(&self.state);
        let value = state.data.as_ref()?.document.value("profile", profile)?;
        let way = value.get("resolved").filter(|way| way.is_object())?;
        let hops = |way: &Value| way["jumps"].as_array().map_or(0, Vec::len);
        // Without its jump hosts it would connect past them.
        let lost = hops(way) == 0 && hops(&here["target"]) > 0;
        (says(&value["target"], &here["target"]) && !lost).then(|| way.clone())
    }

    pub fn local_keys(&self) -> Vec<LocalKey> {
        let shown = |key: KeyFile| LocalKey {
            path: match key.path.strip_prefix(&self.parts.home) {
                Ok(rest) => format!("~/{}", rest.display()),
                Err(_) => key.path.display().to_string(),
            },
            kind: key.public.split(' ').next().unwrap_or_default().into(),
            fingerprint: key.fingerprint,
            encrypted: key.encrypted,
        };
        self.key_files().into_iter().map(shown).collect()
    }

    fn records_of_keys(&self) -> Outcome<Document> {
        if !self.choices().keys {
            return Err("Key sync is off.".to_string().into());
        }
        let open = self.open()?;
        Ok(self.vault(&open).read_keys()?)
    }

    pub fn bucket_keys(&self) -> Outcome<Vec<BucketKey>> {
        let document = self.records_of_keys()?;
        let live = document.records.iter().filter(|(name, record)| name.0 == SSH_KEY && !is_deleted(record));
        let shown = live.map(|((_, id), record)| {
            let value = record.get("value").unwrap_or(&Value::Null);
            let key = keys::check(id, value);
            let (name, kind, encrypted) = key.map(|key| (key.name, key.kind, key.encrypted)).unwrap_or_default();
            BucketKey { fingerprint: id.clone(), name, kind, encrypted }
        });
        Ok(shown.collect())
    }

    /// Saves a key from the bucket to `~/.ssh`, and says where.
    pub fn save_key(&self, fingerprint: &str) -> Outcome<String> {
        if self.key_files().iter().any(|key| key.fingerprint == fingerprint) {
            return Err("This key is on this computer already.".to_string().into());
        }
        let document = self.records_of_keys()?;
        let value = document.value(SSH_KEY, fingerprint).ok_or_else(|| "This key is no longer in the bucket.".to_string())?;
        let key = keys::check(fingerprint, value).ok_or_else(|| "This key isn’t what it says it is, so it wasn’t saved.".to_string())?;
        let wish = value["path"].as_str().unwrap_or_default();
        let own = format!("~/.ssh/{}", key.name);
        let name = [wish, &own].into_iter().find(|path| keys::allowed_name(path).is_some()).unwrap_or("~/.ssh/synced_key");
        let path = keys::save(&self.parts.home.join(".ssh"), name, &key)?;
        Ok(format!("~/.ssh/{}", path.file_name().unwrap_or_default().to_string_lossy()))
    }
}

impl Device for Service {
    fn settings(&self) -> Settings {
        self.parts.saved.settings()
    }

    fn bring_in(&self, before: &Settings, after: &Settings) -> Result<(), Code> {
        let current = self.parts.saved.update(|now| Ok::<_, io::Error>(rebase(after, before, now)));
        (self.parts.tell)(News::Settings(current.map_err(|_| Code::Failed)?));
        // Even if this can't be saved any more, what the user does from now on is a new change.
        if let Some(data) = &mut guard(&self.state).data
            && let Some(applying) = data.applying.take()
        {
            data.applied = applying;
        }
        Ok(())
    }

    fn save(&self, next: &State) -> Result<(), Code> {
        let mut state = guard(&self.state);
        // The choices are the user's, who may have changed them since this sync began.
        let next = State { choices: state.choices.clone(), ..next.clone() };
        self.parts.saved.store.save_sync(&next).map_err(|_| Code::Failed)?;
        *state = next;
        Ok(())
    }
}

impl KeyHost for Service {
    fn choices(&self) -> Choices {
        guard(&self.state).choices.clone()
    }

    fn ssh_key(&self, fingerprint: &str) -> Option<Value> {
        let key = self.key_files().into_iter().find(|key| key.fingerprint == fingerprint)?;
        keys::value(&key, &self.parts.home).ok()
    }

    fn ai_origin(&self) -> Option<String> {
        Some(crate::ai::base(&self.settings().ai.base_url).ok()?.origin().ascii_serialization())
    }

    fn ai_key(&self, origin: &str) -> Result<Option<Zeroizing<String>>, Code> {
        self.parts.secrets.get(crate::ai::SERVICE, origin).map_err(|_| Code::Failed)
    }

    fn watch_ai_keys(&self) {
        guard(&self.own_ai_keys).clear();
    }

    fn save_ai_key(&self, origin: &str, key: &str) -> Result<(), Code> {
        let own = guard(&self.own_ai_keys);
        if own.contains(origin) {
            return Ok(());
        }
        self.parts.secrets.set(crate::ai::SERVICE, origin, Some(key)).map_err(|_| Code::Failed)
    }

    fn settle(&self, before: &Choices, after: Choices) -> Result<(), Code> {
        let mut state = guard(&self.state);
        // Otherwise the next sync does it again, which changes nothing.
        if state.choices == *before {
            state.choices = after;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::process::Command;
    use serde_json::json;

    use super::super::bucket::Bucket;
    use super::super::engine::tests::{Fake, Lost};
    use super::super::records::tests::server;
    use super::super::secrets::tests::Memory;
    use super::*;
    use crate::config::Store;

    const FIRST: &str = "made up for a test";
    const SECOND: &str = "another made up one";

    type Interruption = Box<dyn FnOnce() + Send>;

    /// The connection of one computer to the bucket.
    struct Line {
        objects: Arc<dyn Objects>,
        cut: AtomicBool,
        /// What another computer does just before the next write from here arrives.
        before_put: Mutex<Option<Interruption>>,
    }

    impl Line {
        fn check(&self) -> Result<(), Code> {
            if self.cut.load(Ordering::Relaxed) { Err(Code::Offline) } else { Ok(()) }
        }
    }

    impl Objects for Line {
        fn get(&self, name: &str, known: Option<&str>) -> Result<Got, Code> {
            self.check()?;
            self.objects.get(name, known)
        }

        fn put(&self, name: &str, body: Vec<u8>, expect: Expect) -> Result<Put, Code> {
            self.check()?;
            let interruption = guard(&self.before_put).take();
            if let Some(interrupt) = interruption {
                interrupt();
            }
            self.objects.put(name, body, expect)
        }

        fn delete(&self, name: &str) -> Result<(), Code> {
            self.check()?;
            self.objects.delete(name)
        }
    }

    /// A keyring that several runs of the app share.
    struct Shared(Arc<Memory>);

    impl Secrets for Shared {
        fn get(&self, service: &str, name: &str) -> Result<Option<Zeroizing<String>>, String> {
            self.0.get(service, name)
        }

        fn set(&self, service: &str, name: &str, secret: Option<&str>) -> Result<(), String> {
            self.0.set(service, name, secret)
        }
    }

    struct Computer {
        folder: tempfile::TempDir,
        line: Arc<Line>,
        service: Service,
    }

    impl Computer {
        fn new(objects: &Arc<dyn Objects>, prefix: &str, profiles: &[&str]) -> Self {
            let folder = tempfile::tempdir().unwrap();
            let line = Arc::new(Line { objects: objects.clone(), cut: AtomicBool::new(false), before_put: Mutex::default() });
            let service = Self::service(folder.path(), &line, prefix, Box::new(Memory::default()));
            let computer = Self { folder, line, service };
            computer.change(|settings| settings.profiles = profiles.iter().map(|id| server(id, &format!("{id}.test"))).collect());
            computer
        }

        fn service(folder: &Path, line: &Arc<Line>, prefix: &str, secrets: Box<dyn Secrets>) -> Service {
            let line = line.clone();
            Service::new(Parts {
                saved: Arc::new(Saved::new(Store::new(folder.join("config")).unwrap())),
                secrets,
                connect: Box::new(move |_| Ok(line.clone())),
                prefix: prefix.into(),
                home: folder.into(),
                tell: Box::new(|_| {}),
            })
        }

        fn change(&self, change: impl FnOnce(&mut Settings)) {
            let update = |now: &Settings| {
                let mut next = now.clone();
                change(&mut next);
                Ok::<_, io::Error>(next)
            };
            self.service.parts.saved.update(update).unwrap();
        }

        fn settings(&self) -> Settings {
            self.service.parts.saved.settings()
        }

        fn ids(&self) -> Vec<String> {
            let mut ids: Vec<_> = self.settings().profiles.into_iter().map(|profile| profile.id).collect();
            ids.sort();
            ids
        }

        fn sync(&self) {
            self.service.sync().unwrap();
        }

        fn code(&self) -> Option<Code> {
            self.service.sync().err().map(|trouble| trouble.code)
        }

        fn join(&self, code: &str, passphrase: &str) -> Preview {
            assert_eq!(self.service.connect_with_code(code), Ok(SetupStep::Join));
            let preview = self.service.unlock(passphrase).unwrap();
            assert_eq!(self.service.confirm(), Ok(SetupStep::On));
            self.sync();
            preview
        }

        fn files(&self) -> String {
            let files = std::fs::read_dir(self.folder.path().join("config")).unwrap();
            files.map(|file| std::fs::read_to_string(file.unwrap().path()).unwrap()).collect()
        }

        fn vault(&self) -> String {
            guard(&self.service.state).vault.clone().unwrap()
        }
    }

    /// Everything two computers go through together. It is the same with a real bucket.
    fn live_together(objects: &Arc<dyn Objects>, prefix: &str, code: &str, vaults: &Mutex<Vec<String>>) {
        let a = Arc::new(Computer::new(objects, prefix, &["one", "both"]));
        let b = Computer::new(objects, prefix, &["two", "both"]);
        b.change(|settings| settings.profiles[1].name = "Mine".into());

        // The first makes the vault. Nothing is written before the user agrees.
        assert_eq!(a.service.connect_with_code(code), Ok(SetupStep::Make));
        assert!(a.service.unlock("too short").is_err());
        assert_eq!(a.service.unlock(FIRST).unwrap(), Preview { leaving: 2, ..Preview::default() });
        assert!(matches!(objects.get(&format!("{prefix}vault.json"), None), Ok(Got::Missing)));
        assert_eq!(a.service.confirm(), Ok(SetupStep::On));
        guard(vaults).push(a.vault());
        a.sync();

        // The second joins, and the bucket wins where both have something.
        assert_eq!(b.service.connect_with_code(code), Ok(SetupStep::Join));
        assert_eq!(b.service.unlock(SECOND).unwrap_err().code, Code::WrongPassphrase);
        assert!(b.service.confirm().is_err());
        let preview = b.join(code, FIRST);
        assert_eq!(preview, Preview { arriving: 1, leaving: 1, replaced: 1, same: 0, settings: 0 });
        a.sync();
        assert_eq!((a.ids(), b.ids()), (["both", "one", "two"].map(String::from).to_vec(), a.ids()));
        assert_eq!(b.settings().profiles.iter().find(|profile| profile.id == "both").unwrap().name, "both");

        // Changes on both sides, with a deletion.
        a.change(|settings| settings.profiles.retain(|profile| profile.id != "two"));
        b.change(|settings| settings.font_size = 20.5);
        a.sync();
        b.sync();
        a.sync();
        assert_eq!((a.ids(), b.ids(), a.settings().font_size), (["both", "one"].map(String::from).to_vec(), a.ids(), 20.5));

        // Both write at the same time.
        a.change(|settings| settings.line_padding = 9);
        b.change(|settings| settings.scrollback_lines = 1000);
        let other = a.clone();
        *guard(&b.line.before_put) = Some(Box::new(move || other.sync()));
        b.sync();
        assert!(guard(&b.line.before_put).is_none(), "the write was interrupted");
        a.sync();
        assert_eq!((b.settings().line_padding, a.settings().scrollback_lines), (9, 1000));

        // Offline, both sides change, and then it is back.
        b.line.cut.store(true, Ordering::Relaxed);
        b.change(|settings| settings.profiles.push(server("away", "away.test")));
        assert_eq!(b.code(), Some(Code::Offline));
        a.change(|settings| settings.ligatures = false);
        a.sync();
        b.line.cut.store(false, Ordering::Relaxed);
        b.sync();
        a.sync();
        assert!(!b.settings().ligatures && a.ids().contains(&"away".into()));

        // Where a profile leads comes along, until its target is changed here.
        assert_eq!(b.service.resolved("away").unwrap()["host"], "away.test");
        let way = a.service.resolved("away").unwrap();
        assert_eq!((&way["port"], &way["jumps"]), (&json!(22), &json!([])));
        let mut moved = a.settings();
        let profile = moved.profiles.iter_mut().find(|profile| profile.id == "away").unwrap();
        profile.target = server("away", "moved.test").target;
        a.change(|settings| *settings = moved);
        assert_eq!(a.service.resolved("away"), None);
        a.sync();
        b.sync();

        // Keys: only the picked one goes, and it is saved elsewhere only when asked.
        let ssh = a.folder.path().join(".ssh");
        std::fs::create_dir(&ssh).unwrap();
        for name in ["picked", "private"] {
            let made = Command::new("ssh-keygen").args(["-q", "-t", "ed25519", "-N", "", "-C", "made up", "-f"]).arg(ssh.join(name)).status();
            assert!(made.unwrap().success());
        }
        let print = a.service.local_keys().into_iter().find(|key| key.path == "~/.ssh/picked").unwrap().fingerprint;
        assert!(b.service.bucket_keys().is_err(), "key sync is off");
        a.service.choose_keys(true).unwrap();
        a.service.choose_key(&print, true).unwrap();
        a.sync();
        b.service.choose_keys(true).unwrap();
        b.sync();
        let there = b.service.bucket_keys().unwrap();
        assert_eq!(there.iter().map(|key| (&key.fingerprint, key.name.as_str())).collect::<Vec<_>>(), [(&print, "picked")]);
        assert!(!b.folder.path().join(".ssh").exists(), "nothing is saved by itself");
        assert_eq!(b.service.save_key(&print).unwrap(), "~/.ssh/picked");
        assert!(b.service.save_key(&print).is_err());
        b.sync();
        assert!(b.service.choices().picked.is_empty(), "saving a key is not picking it");
        a.service.choose_key(&print, false).unwrap();
        a.sync();
        assert!(b.service.bucket_keys().unwrap().is_empty());
        assert!(b.folder.path().join(".ssh/picked").exists());

        // Another passphrase: those who joined stay, and the old one no longer opens it.
        a.service.change_passphrase(SECOND).unwrap();
        b.sync();
        let c = Computer::new(objects, prefix, &[]);
        assert_eq!(c.service.connect_with_code(code), Ok(SetupStep::Join));
        assert_eq!(c.service.unlock(FIRST).unwrap_err().code, Code::WrongPassphrase);
        c.join(code, SECOND);
        assert_eq!(c.ids(), a.ids());

        // Starting over: the others notice, lose nothing, and join again.
        let old = a.vault();
        a.service.start_over(FIRST).unwrap();
        guard(vaults).push(a.vault());
        assert_eq!(a.service.status().trouble, None);
        assert!(matches!(objects.get(&format!("{prefix}{old}/data"), None), Ok(Got::Missing)));
        assert!(matches!(objects.get(&format!("{prefix}{old}/keys"), None), Ok(Got::Missing)));
        let before = b.settings();
        assert_eq!(b.code(), Some(Code::VaultChanged));
        assert_eq!(b.settings(), before);
        assert_eq!(b.service.connect_again(), Ok(SetupStep::Join));
        b.service.unlock(FIRST).unwrap();
        b.service.confirm().unwrap();
        b.sync();
        assert_eq!((b.settings(), b.vault()), (before, a.vault()));

        // The vault is gone: nothing here changes.
        objects.delete(&format!("{prefix}vault.json")).unwrap();
        assert_eq!(b.code(), Some(Code::VaultGone));
        assert!(!b.ids().is_empty());
        b.service.turn_off().unwrap();
        assert!(!b.service.status().on && !b.ids().is_empty());
        assert!(!b.folder.path().join("config/sync.json").exists());

        // No file has a secret in it.
        let credentials = Credentials::from_code(code).unwrap();
        for computer in [&*a, &c] {
            let files = computer.files();
            let key = secrets::vault(&*computer.service.parts.secrets).unwrap().unwrap().1;
            let encoded = base64::Engine::encode(&base64::engine::general_purpose::STANDARD, *key);
            for secret in [&*credentials.secret, &credentials.key_id, code, FIRST, SECOND, "PRIVATE KEY", &encoded, &hex(&*key)] {
                assert!(!files.contains(secret));
            }
        }
    }

    fn sample_code() -> String {
        super::super::format::tests::vectors()["setupCode"]["text"].as_str().unwrap().into()
    }

    #[test]
    fn two_computers_live_together() {
        let bucket: Arc<dyn Objects> = Arc::new(Fake::default());
        live_together(&bucket, "test-x/", &sample_code(), &Mutex::default());
    }

    /// Needs `TERMINAL_SYNC_TEST_ADDRESS`, the token in the file `TERMINAL_SYNC_TEST_TOKEN_FILE`, and
    /// an ssh config that names only the user “someone”.
    #[test]
    #[ignore = "uses a real bucket"]
    fn two_computers_live_together_in_a_real_bucket() {
        struct Clean(Arc<dyn Objects>, String, Mutex<Vec<String>>);
        impl Drop for Clean {
            fn drop(&mut self) {
                let _ = self.0.delete(&format!("{}vault.json", self.1));
                for vault in guard(&self.2).iter() {
                    let _ = self.0.delete(&format!("{}{vault}/data", self.1));
                    let _ = self.0.delete(&format!("{}{vault}/keys", self.1));
                }
            }
        }
        // The profiles are made up, but the config would add this user's own name and keys to them.
        let way = super::super::way::resolve("one", &[server("one", "one.test")]);
        assert!(way["user"] == "someone" && way["keys"] == json!([]), "run this with a HOME whose ssh config has only the user “someone”");
        let variable = |name: &str| std::env::var(name).unwrap_or_else(|_| panic!("{name} is missing"));
        let address = Address::read(&variable("TERMINAL_SYNC_TEST_ADDRESS")).unwrap();
        let token = Zeroizing::new(std::fs::read_to_string(variable("TERMINAL_SYNC_TEST_TOKEN_FILE")).unwrap());
        assert_eq!(Credentials::from_token(address.clone(), "made-up").err(), Some(Code::Refused));
        let credentials = Credentials::from_token(address, &token).unwrap();
        let prefix = format!("test-{}/", hex(&random::<8>()));
        let mut wrong = credentials.clone();
        wrong.secret = Zeroizing::new("0".repeat(64));
        assert_eq!(Bucket::new(wrong).unwrap().get(&format!("{prefix}x"), None).err(), Some(Code::Refused));
        let bucket: Arc<dyn Objects> = Arc::new(Bucket::new(credentials.clone()).unwrap());
        let clean = Clean(bucket.clone(), prefix.clone(), Mutex::default());
        live_together(&bucket, &prefix, &credentials.code(), &clean.2);
    }

    #[test]
    fn a_restart_goes_on_and_lost_files_join_again() {
        let bucket: Arc<dyn Objects> = Arc::new(Fake::default());
        let a = Computer::new(&bucket, "test-x/", &["one", "two"]);
        a.service.connect_with_code(&sample_code()).unwrap();
        a.service.unlock(FIRST).unwrap();
        a.service.confirm().unwrap();
        a.sync();
        let Computer { folder, line, service } = a;
        let restart = |service: Service| {
            let Parts { secrets, .. } = service.parts;
            let next = Computer::service(folder.path(), &line, "test-x/", secrets);
            let (_, loaded) = next.parts.saved.load();
            if next.begin(loaded.found) {
                next.recover();
            }
            next
        };
        let service = restart(service);
        assert!(service.status().on && service.status().last_sync.is_some());
        service.sync().unwrap();

        // Without its settings, this computer must not look as if everything was deleted.
        std::fs::remove_file(folder.path().join("config/settings.json")).unwrap();
        let service = restart(service);
        assert!(service.settings().profiles.is_empty());
        service.sync().unwrap();
        assert_eq!(service.settings().profiles.len(), 2);

        // Without its records, it joins again too.
        std::fs::write(folder.path().join("config/sync.json"), "{ broken").unwrap();
        let service = restart(service);
        assert!(service.status().on && !service.status().address.is_empty());
        service.sync().unwrap();
        assert_eq!(service.settings().profiles.len(), 2);
    }

    #[test]
    fn a_keyring_that_does_not_work_keeps_sync_off() {
        struct Broken;
        impl Secrets for Broken {
            fn get(&self, _: &str, _: &str) -> Result<Option<Zeroizing<String>>, String> {
                Err("No keyring.".into())
            }

            fn set(&self, _: &str, _: &str, _: Option<&str>) -> Result<(), String> {
                Err("No keyring.".into())
            }
        }
        let bucket: Arc<dyn Objects> = Arc::new(Fake::default());
        let mut a = Computer::new(&bucket, "test-x/", &[]);
        a.service.parts.secrets = Box::new(Broken);
        let trouble = a.service.connect_with_code(&sample_code()).unwrap_err();
        assert_eq!(trouble.detail.as_deref(), Some("No keyring."));
        assert!(!a.service.status().on);
    }

    #[test]
    fn starting_over_keeps_what_only_other_apps_know() {
        let bucket: Arc<dyn Objects> = Arc::new(Fake::default());
        let a = Computer::new(&bucket, "test-x/", &["one"]);
        a.service.connect_with_code(&sample_code()).unwrap();
        a.service.unlock(FIRST).unwrap();
        a.service.confirm().unwrap();
        a.sync();
        let other = json!({ "type": "from-later", "id": "x", "at": 1, "by": "y", "value": { "kept": true } });
        let record = other.as_object().unwrap().clone();
        guard(&a.service.state).data.as_mut().unwrap().document.merge([record.clone()]);
        a.service.start_over(SECOND).unwrap();
        let open = a.service.open().unwrap();
        let name = format!("test-x/{}/data", open.vault);
        let Ok(Got::Found { body, .. }) = bucket.get(&name, None) else { panic!("it is missing") };
        let document = unseal(&body, &open.vault, &open.key, Kind::Data).unwrap();
        assert_eq!(document.get("from-later", "x"), Some(&record));
    }

    /// A computer that syncs, and what a new run of its app needs.
    fn running(bucket: &Arc<Fake>, profiles: &[&str]) -> (Computer, impl Fn() -> Service) {
        let objects: Arc<dyn Objects> = bucket.clone();
        let mut computer = Computer::new(&objects, "test-x/", profiles);
        let keyring = Arc::new(Memory::default());
        computer.service.parts.secrets = Box::new(Shared(keyring.clone()));
        computer.service.connect_with_code(&sample_code()).unwrap();
        computer.service.unlock(FIRST).unwrap();
        computer.service.confirm().unwrap();
        computer.sync();
        let (folder, line) = (computer.folder.path().to_path_buf(), computer.line.clone());
        let restart = move || {
            let service = Computer::service(&folder, &line, "test-x/", Box::new(Shared(keyring.clone())));
            let (_, loaded) = service.parts.saved.load();
            if service.begin(loaded.found) {
                service.recover();
            }
            service
        };
        (computer, restart)
    }

    #[test]
    fn lost_settings_never_look_deleted_however_the_next_starts_go() {
        let bucket = Arc::new(Fake::default());
        let (a, restart) = running(&bucket, &["one", "two"]);
        std::fs::write(a.folder.path().join("config/settings.json"), "{ broken").unwrap();
        a.line.cut.store(true, Ordering::Relaxed);
        let service = restart();
        assert!(service.sync().is_err());
        service.parts.saved.update(|now| Ok::<_, io::Error>(Settings { line_padding: 9, ..now.clone() })).unwrap();
        a.line.cut.store(false, Ordering::Relaxed);
        let service = restart();
        service.sync().unwrap();
        assert_eq!(service.settings().profiles.len(), 2);
    }

    #[test]
    fn a_broken_state_is_recovered_also_at_a_later_start() {
        let bucket = Arc::new(Fake::default());
        let (a, restart) = running(&bucket, &["one"]);
        std::fs::write(a.folder.path().join("config/sync.json"), "{ broken").unwrap();
        // Ends before it could ask the keyring.
        let cut_off = Computer::service(a.folder.path(), &a.line, "test-x/", Box::new(Memory::default()));
        assert!(cut_off.begin(true));
        assert!(restart().status().on);
        assert!(restart().status().on && !a.folder.path().join("config/sync.broken.json").exists());
    }

    #[test]
    fn starting_over_survives_being_cut_off() {
        for lost in [Lost::Write, Lost::Answer] {
            let bucket = Arc::new(Fake::default());
            let (a, restart) = running(&bucket, &["one"]);
            let old = a.vault();
            let other = json!({ "type": "from-later", "id": "x", "at": 1, "by": "y", "value": 1 });
            {
                let mut state = guard(&a.service.state);
                let data = state.data.as_mut().unwrap();
                data.document.merge([other.as_object().unwrap().clone()]);
                data.etag = None;
            }
            *bucket.lost.lock().unwrap() = Some(lost);
            assert_eq!(a.service.start_over(SECOND).unwrap_err().code, Code::Offline);
            let service = restart();
            service.sync().unwrap();
            let open = service.open().unwrap();
            assert_eq!(open.vault == old, lost == Lost::Write);
            let Ok(Got::Found { body, .. }) = bucket.get(&format!("test-x/{}/data", open.vault), None) else { panic!("it is missing") };
            assert!(unseal(&body, &open.vault, &open.key, Kind::Data).unwrap().get("from-later", "x").is_some());
            let old = bucket.get(&format!("test-x/{old}/data"), None);
            assert_eq!(matches!(old, Ok(Got::Missing)), lost == Lost::Answer);
            assert!(secrets::next_vault(&*service.parts.secrets).unwrap().is_none());
        }
    }

    #[test]
    fn starting_over_leaves_a_newer_vault_alone() {
        let bucket = Arc::new(Fake::default());
        let (a, _) = running(&bucket, &["one"]);
        let newer = br#"{"format":"terminal-sync","version":2}"#.to_vec();
        bucket.files.lock().unwrap().insert("test-x/vault.json".into(), (newer.clone(), 7));
        assert_eq!(a.service.start_over(SECOND).unwrap_err().code, Code::NewerVersion);
        assert_eq!(bucket.files.lock().unwrap()["test-x/vault.json"], (newer, 7));
    }

    #[test]
    fn sync_only_shows_as_off_once_its_secrets_are_gone() {
        struct Stuck(Arc<Memory>);
        impl Secrets for Stuck {
            fn get(&self, service: &str, name: &str) -> Result<Option<Zeroizing<String>>, String> {
                self.0.get(service, name)
            }

            fn set(&self, _: &str, _: &str, _: Option<&str>) -> Result<(), String> {
                Err("It is locked.".into())
            }
        }
        let bucket = Arc::new(Fake::default());
        let (mut a, _) = running(&bucket, &["one"]);
        a.service.parts.secrets = Box::new(Stuck(Arc::default()));
        assert!(a.service.turn_off().is_err() && a.service.status().on);
        a.service.parts.secrets = Box::new(Memory::default());
        a.service.turn_off().unwrap();
        assert!(!a.service.status().on);
    }

    #[test]
    fn starting_over_twice_keeps_the_key_of_the_first_try() {
        let bucket = Arc::new(Fake::default());
        let (a, _) = running(&bucket, &["one"]);
        let first = a.vault();
        *bucket.lost.lock().unwrap() = Some(Lost::Answer);
        assert!(a.service.start_over(SECOND).is_err());
        *bucket.lost.lock().unwrap() = Some(Lost::Write);
        assert!(a.service.start_over(FIRST).is_err());
        a.sync();
        let open = a.service.open().unwrap();
        assert_ne!(open.vault, first);
        let Ok(Got::Found { body, .. }) = bucket.get("test-x/vault.json", None) else { panic!("it is missing") };
        assert_eq!(Header::read(&body).unwrap().vault, open.vault);
        assert_eq!(bucket.files.lock().unwrap().len(), 2, "only the new vault and its data");
    }

    #[test]
    fn key_sync_stays_off_when_it_is_turned_off_while_starting_over() {
        /// The user turns it off just as the new vault's key is saved.
        struct Meddling(Arc<Memory>, Arc<std::sync::OnceLock<std::sync::Weak<Service>>>);
        impl Secrets for Meddling {
            fn get(&self, service: &str, name: &str) -> Result<Option<Zeroizing<String>>, String> {
                self.0.get(service, name)
            }

            fn set(&self, service: &str, name: &str, secret: Option<&str>) -> Result<(), String> {
                if name == "vault-key" && let Some(service) = self.1.get().and_then(|service| service.upgrade()) {
                    service.choose_keys(false).unwrap();
                }
                self.0.set(service, name, secret)
            }
        }
        let bucket = Arc::new(Fake::default());
        let (mut a, _) = running(&bucket, &["one"]);
        a.service.choose_keys(true).unwrap();
        a.service.choose_key("SHA256:made-up", true).unwrap();
        let (memory, user) = (Arc::new(Memory::default()), Arc::default());
        let credentials = secrets::credentials(&*a.service.parts.secrets).unwrap().unwrap();
        secrets::save_credentials(&*memory, &credentials).unwrap();
        a.service.parts.secrets = Box::new(Meddling(memory, Arc::clone(&user)));
        let service = Arc::new(a.service);
        assert!(user.set(Arc::downgrade(&service)).is_ok());
        service.start_over(SECOND).unwrap();
        let choices = service.choices();
        assert!(!choices.keys && choices.picked.is_empty() && choices.wishes.is_empty(), "{choices:?}");
    }

    #[test]
    fn an_ai_key_saved_or_removed_during_a_sync_stays_so() {
        let bucket = Arc::new(Fake::default());
        let (a, _) = running(&bucket, &[]);
        let (ours, other) = ("https://ai.example.com", "https://other.example.com");
        let get = |origin| a.service.ai_key(origin).unwrap().map(|key| key.to_string());
        let put = |key| a.service.parts.secrets.set(crate::ai::SERVICE, ours, key);
        a.service.watch_ai_keys();
        a.service.own_ai_key(ours, false, || put(Some("mine"))).unwrap();
        a.service.save_ai_key(ours, "theirs").unwrap();
        a.service.save_ai_key(other, "theirs").unwrap();
        assert_eq!((get(ours), get(other)), (Some("mine".into()), Some("theirs".into())));
        a.service.own_ai_key(ours, true, || put(None)).unwrap();
        a.service.save_ai_key(ours, "theirs").unwrap();
        assert_eq!(get(ours), None);
        a.service.watch_ai_keys();
        a.service.save_ai_key(ours, "theirs").unwrap();
        assert_eq!(get(ours), Some("theirs".into()));
    }

    #[test]
    fn undoing_what_a_cut_off_sync_brought_is_a_change() {
        let bucket = Arc::new(Fake::default());
        let (a, restart) = running(&bucket, &["one"]);
        let set = |service: &Service, padding| {
            service.parts.saved.update(|now| Ok::<_, io::Error>(Settings { line_padding: padding, ..now.clone() })).unwrap();
        };
        set(&a.service, 7);
        a.sync();
        let old = guard(&a.service.state).data.clone().unwrap().applied;
        set(&a.service, 5);
        a.sync();
        // As it was just before the end: the settings are saved, and the state doesn't know yet.
        let mut state = guard(&a.service.state).clone();
        let data = state.data.as_mut().unwrap();
        data.applying = Some(std::mem::replace(&mut data.applied, old));
        a.service.parts.saved.store.save_sync(&state).unwrap();
        let service = restart();
        set(&service, 7);
        service.sync().unwrap();
        assert_eq!(service.settings().line_padding, 7);
    }

    #[test]
    fn a_passphrase_change_without_an_answer_is_looked_up() {
        for lost in [Lost::Write, Lost::Answer] {
            let bucket = Arc::new(Fake::default());
            let (a, _) = running(&bucket, &["one"]);
            *bucket.lost.lock().unwrap() = Some(lost);
            let answer = a.service.change_passphrase(SECOND);
            assert_eq!(answer.is_ok(), lost == Lost::Answer);
            if let Err(trouble) = answer {
                assert!(trouble.detail.unwrap().contains("wasn’t changed"));
            }
            let Ok(Got::Found { body, .. }) = bucket.get(&a.service.vault_name(), None) else { panic!("it is missing") };
            let now = if lost == Lost::Answer { SECOND } else { FIRST };
            assert!(Header::read(&body).unwrap().open(now).is_ok());
        }
    }
}
