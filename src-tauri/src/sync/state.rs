//! What sync remembers between runs, in a file of its own. Never a secret, and of keys only
//! their names and times.

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::engine_keys::{AI_KEY, SSH_KEY};
use super::format::{Document, Object, hex, name_of, random, stamp};
use super::records::{View, key, name, says};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    /// The vault this device joined. Without one, sync is off.
    pub vault: Option<String>,
    /// The bucket's.
    pub address: String,
    /// Made anew each time this device joins.
    pub device: String,
    /// None until the first sync, which joins.
    pub data: Option<Synced>,
    pub choices: Choices,
    pub keys_etag: Option<String>,
    /// The records of `keys` without their values.
    pub known_keys: Document,
    /// Vaults that this one replaced, until their objects are deleted.
    pub replaced: BTreeSet<String>,
    /// What a first sync sent, while nothing was heard of it. It becomes `data` if it did arrive.
    pub joining: Option<Synced>,
    /// The new vault while starting over. Its key is in the keyring beside the one in use.
    pub next: Option<String>,
    /// In milliseconds since 1970.
    pub last_sync: Option<i64>,
}

/// What the user decided about keys here. It can change while a sync runs.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Choices {
    /// Whether key sync is on here.
    pub keys: bool,
    /// The fingerprints of the ssh keys the user picked here.
    pub picked: BTreeSet<String>,
    pub ai_key: bool,
    /// What the bucket doesn't have yet, by `type/id`.
    pub wishes: BTreeMap<String, Wish>,
    /// Something was turned on, so the bucket's keys count as new here.
    pub fresh: bool,
    /// Counts the user's decisions, so a sync sees when there was another one.
    pub turn: u64,
}

impl Choices {
    pub fn wish(&mut self, kind: &str, id: &str, wish: Wish) {
        self.wishes.insert(format!("{kind}/{id}"), wish);
    }

    /// Off, only what still has to be deleted is kept, and that is still done.
    pub fn turn_on(&mut self, on: bool) {
        let wishes = std::mem::take(&mut self.wishes);
        *self = Self { keys: on, turn: self.turn, fresh: on, ..Self::default() };
        self.wishes = wishes.into_iter().filter(|(_, wish)| *wish == Wish::Delete).collect();
    }

    pub fn pick(&mut self, fingerprint: &str, on: bool) {
        if on {
            self.picked.insert(fingerprint.into());
        } else {
            self.picked.remove(fingerprint);
        }
        self.wish(SSH_KEY, fingerprint, if on { Wish::Add } else { Wish::Delete });
    }

    /// `known` are the servers whose keys the bucket has.
    pub fn choose_ai_key(&mut self, on: bool, origin: Option<&str>, known: impl IntoIterator<Item = String>) {
        self.ai_key = on;
        self.fresh |= on;
        self.wishes.retain(|id, _| !id.starts_with(AI_KEY));
        if on {
            origin.into_iter().for_each(|origin| self.wish(AI_KEY, origin, Wish::Add));
        } else {
            // Also the one in use, which may be on its way.
            let servers = known.into_iter().chain(origin.map(String::from));
            servers.for_each(|origin| self.wish(AI_KEY, &origin, Wish::Delete));
        }
    }

    /// Keys that the bucket may still have, though the user turned them off.
    pub fn leaving(&self) -> usize {
        self.wishes.values().filter(|wish| **wish == Wish::Delete).count()
    }

    /// The same choices for a new vault, which has nothing yet.
    pub fn again(mut self) -> Self {
        self.wishes.clear();
        for fingerprint in self.picked.clone() {
            self.wish(SSH_KEY, &fingerprint, Wish::Add);
        }
        self
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Wish {
    /// Unless the bucket has one, which then stays.
    Add,
    Replace,
    Delete,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Synced {
    pub document: Document,
    pub etag: Option<String>,
    /// What the app showed of the document.
    pub applied: View,
    /// Set while the settings are saved, in case that is cut off.
    pub applying: Option<View>,
    /// What was on its way to the bucket when nothing more was heard.
    pub sent: Vec<Sent>,
}

/// A change by its record's name, time and device, and what the app showed for it.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Sent {
    id: String,
    at: i64,
    by: String,
    shown: Option<Value>,
}

impl Sent {
    pub fn new(record: &Object, here: &View) -> Self {
        let ((kind, name), (at, by)) = (name_of(record), stamp(record));
        let id = key(&kind, &name);
        Self { at, by: by.into(), shown: here.get(&id).cloned(), id }
    }
}

impl Synced {
    /// Whether the bucket has what a first sync sent, though nobody said so.
    pub fn has_arrived(&self, bucket: &Document) -> bool {
        let at = |sent: &Sent| Some(stamp(bucket.records.get(&name(&sent.id))?));
        let all_later = || self.sent.iter().all(|sent| at(sent).is_some_and(|at| at > (sent.at, &sent.by)));
        !self.sent.is_empty() && (self.sent.iter().any(|sent| at(sent) == Some((sent.at, &sent.by))) || all_later())
    }

    /// Counts what did reach the bucket as synced, so undoing it is a new change, and what another
    /// device wrote after it is newer.
    pub fn note_arrived(&mut self, bucket: &Document) {
        let sent = std::mem::take(&mut self.sent);
        let at = |sent: &Sent| Some(stamp(bucket.records.get(&name(&sent.id))?));
        // They were all in one write, so one of them is proof for the others.
        let arrived = sent.iter().any(|sent| at(sent) == Some((sent.at, &sent.by)));
        for sent in sent {
            if at(&sent).is_none_or(|at| at < (sent.at, &sent.by)) {
                continue;
            }
            let name = name(&sent.id);
            let record = &bucket.records[&name];
            let shown = match (sent.shown, self.applied.get(&sent.id)) {
                (shown, before) if !arrived && self.document.records.contains_key(&name) => {
                    let old = self.document.records[&name].get("value");
                    without_proof(shown.as_ref(), before, old, record.get("value"))
                }
                (shown, _) => shown,
            };
            self.document.records.insert(name, record.clone());
            match shown {
                Some(shown) => self.applied.insert(sent.id, shown),
                None => self.applied.remove(&sent.id),
            };
        }
    }

    /// The last run may have ended while it saved the settings. `here` tells which of them it did,
    /// as long as the user changed nothing since. True when there was something to find out.
    pub fn note_applied(&mut self, here: &View) -> bool {
        let Some(applying) = self.applying.take() else { return false };
        let ids: BTreeSet<String> = applying.keys().chain(self.applied.keys()).cloned().collect();
        for id in ids.into_iter().filter(|id| here.get(id) == applying.get(id)) {
            match applying.get(&id) {
                Some(value) => self.applied.insert(id, value.clone()),
                None => self.applied.remove(&id),
            };
        }
        true
    }
}

/// What counts as synced of a change from `before` to `shown` that may not have arrived. Where the
/// bucket still has the `old` record's value, the change is yet to be made. Any other value there is
/// newer. The app may show something else than the record says, so both are needed.
fn without_proof(shown: Option<&Value>, before: Option<&Value>, old: Option<&Value>, there: Option<&Value>) -> Option<Value> {
    let same = |old: Option<&Value>, there: Option<&Value>| match (old, there) {
        (Some(old), Some(there)) => says(there, old) && says(old, there),
        (None, None) => true,
        _ => false,
    };
    if same(old, there) {
        return before.cloned();
    }
    let (Some(Value::Object(shown)), Some(Value::Object(before)), Some(Value::Object(old)), Some(Value::Object(there))) =
        (shown, before, old, there)
    else {
        return shown.cloned();
    };
    let mut next = serde_json::Map::new();
    for key in shown.keys().chain(before.keys().filter(|key| !shown.contains_key(*key))) {
        let (shown, before, old, there) = (shown.get(key), before.get(key), old.get(key), there.get(key));
        let value = if key == "target" {
            // One server is never made of two. Fields that only others know don't count.
            let unchanged = old.zip(there).is_some_and(|(old, there)| says(there, old));
            if unchanged { before } else { shown }.cloned()
        } else {
            without_proof(shown, before, old, there)
        };
        if let Some(value) = value {
            next.insert(key.clone(), value);
        }
    }
    Some(Value::Object(next))
}

impl Default for State {
    fn default() -> Self {
        Self {
            vault: None,
            address: String::new(),
            device: hex(&random::<16>()),
            data: None,
            choices: Choices::default(),
            keys_etag: None,
            known_keys: Document::default(),
            replaced: BTreeSet::new(),
            joining: None,
            next: None,
            last_sync: None,
        }
    }
}

impl State {
    pub fn joined(vault: &str) -> Self {
        Self { vault: Some(vault.into()), ..Self::default() }
    }

    /// The app's own data was lost, so the next sync joins instead of deleting everything.
    pub fn join_again(&mut self) {
        self.data = None;
        self.joining = None;
        self.device = hex(&random::<16>());
    }

    /// Notes the records of `keys`, without the keys themselves. A later time that is known stays.
    pub fn remember_keys(&mut self, document: &Document, etag: Option<String>) {
        let before = std::mem::take(&mut self.known_keys);
        let mut known = Document::default();
        for (name, record) in &document.records {
            let record = before.records.get(name).filter(|known| stamp(known) > stamp(record)).unwrap_or(record);
            let mut record = record.clone();
            record.retain(|field, _| matches!(field.as_str(), "type" | "id" | "at" | "by" | "deleted"));
            // A record needs a value or a deletion to be read again.
            record.entry("value").or_insert(serde_json::Value::Null);
            if record.contains_key("deleted") {
                record.remove("value");
            }
            known.records.insert(name.clone(), record);
        }
        self.known_keys = known;
        self.keys_etag = etag;
    }
}

#[cfg(test)]
mod tests {
    use super::super::format::{is_hex_id, tests::vectors};
    use super::*;

    #[test]
    fn a_key_is_never_part_of_what_is_remembered() {
        let document = Document::read(&vectors()["objects"][1]["document"]).unwrap();
        let mut state = State::joined("0123");
        state.remember_keys(&document, Some("tag".into()));
        let text = serde_json::to_string(&state).unwrap();
        for secret in ["PRIVATE", "not-a-real-key", "publicKey", "sync_example"] {
            assert!(!text.contains(secret), "{secret}");
        }
        let read: State = serde_json::from_str(&text).unwrap();
        assert_eq!(read, state);
        assert_eq!(read.known_keys.records.len(), 2);
    }

    #[test]
    fn everything_survives_a_round_trip_and_joining_again_makes_a_new_device() {
        let document = Document::read(&vectors()["objects"][0]["document"]).unwrap();
        let data = Synced { document, etag: Some("\"a\"".into()), ..Synced::default() };
        let mut state = State { data: Some(data), ..State::joined("0123") };
        let read: State = serde_json::from_str(&serde_json::to_string(&state).unwrap()).unwrap();
        assert_eq!(read, state);
        let device = state.device.clone();
        state.join_again();
        assert!(state.data.is_none() && state.device != device && is_hex_id(&state.device));
        assert_eq!(state.vault.as_deref(), Some("0123"));
    }
}
