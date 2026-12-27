//! What sync remembers between runs, in a file of its own. Never a secret, and of keys only
//! their names and times.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};

use super::format::{Document, hex, random};
use super::records::View;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    /// The vault this device joined. Without one, sync is off.
    pub vault: Option<String>,
    /// Made anew each time this device joins.
    pub device: String,
    /// None until the first sync, which joins.
    pub data: Option<Synced>,
    /// Whether the user turned on key sync here.
    pub keys: bool,
    /// The fingerprints of the ssh keys the user picked here.
    pub picked: BTreeSet<String>,
    pub ai_key: bool,
    pub keys_etag: Option<String>,
    /// The records of `keys` without their values.
    pub known_keys: Document,
    /// Keys that were saved here once, so they don't come back by themselves.
    pub brought_in: BTreeSet<String>,
    /// In milliseconds since 1970.
    pub last_sync: Option<i64>,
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
}

impl Default for State {
    fn default() -> Self {
        Self {
            vault: None,
            device: hex(&random::<16>()),
            data: None,
            keys: false,
            picked: BTreeSet::new(),
            ai_key: false,
            keys_etag: None,
            known_keys: Document::default(),
            brought_in: BTreeSet::new(),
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
        self.device = hex(&random::<16>());
    }

    /// Notes the records of `keys`, without the keys themselves.
    pub fn remember_keys(&mut self, document: &Document, etag: Option<String>) {
        let mut known = Document::default();
        for (name, record) in &document.records {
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
