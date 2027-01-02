//! One sync of the `keys` object. Nothing but names and times is remembered of it, so what
//! changed here is told by the user's choices and not by comparing.

use serde_json::{Value, json};
use zeroize::Zeroizing;

use super::Code;
use super::bucket::{Expect, Got, Put};
use super::engine::{ATTEMPTS, Vault, wait};
use super::format::{Document, Kind, Name, changed, is_deleted, seal, stamp, unseal};
use super::records::name;
use super::state::{Choices, State, Wish};

pub const SSH_KEY: &str = "ssh-key";
pub const AI_KEY: &str = "ai-key";
const LONGEST_AI_KEY: usize = 4096;

/// The keys on this computer, and what the user chose about them.
pub trait KeyHost {
    fn choices(&self) -> Choices;
    /// The record's value for a key file that is still here.
    fn ssh_key(&self, fingerprint: &str) -> Option<Value>;
    /// The AI server in use.
    fn ai_origin(&self) -> Option<String>;
    fn ai_key(&self, origin: &str) -> Result<Option<Zeroizing<String>>, Code>;
    /// From here on, `save_ai_key` leaves the keys alone that the user saves or removes.
    fn watch_ai_keys(&self);
    fn save_ai_key(&self, origin: &str, key: &str) -> Result<(), Code>;
    /// Notes what became of the choices, unless the user made another one meanwhile.
    fn settle(&self, before: &Choices, after: Choices) -> Result<(), Code>;
}

/// The key in a record, if it can belong to the server the record names.
fn read_ai_key<'a>(origin: &str, value: &'a Value) -> Option<&'a str> {
    let named = crate::ai::base(origin).ok()?.origin().ascii_serialization();
    let key = value.get("key")?.as_str()?;
    let plain = !key.is_empty() && key.len() <= LONGEST_AI_KEY && key.bytes().all(|byte| byte.is_ascii_graphic());
    (named == origin && plain).then_some(key)
}

impl Vault<'_> {
    /// The keys in the bucket, with their values.
    pub fn read_keys(&self) -> Result<Document, Code> {
        self.check()?;
        match self.objects.get(&self.name(Kind::Keys), None)? {
            Got::Found { body, .. } => unseal(&body, self.id, self.key, Kind::Keys),
            _ => Ok(Document::default()),
        }
    }

    pub fn sync_keys(&self, host: &dyn KeyHost, state: &mut State, now: i64) -> Result<(), Code> {
        host.watch_ai_keys();
        for attempt in 0..ATTEMPTS {
            wait(attempt);
            self.check()?;
            if self.try_keys(host, state, now)? {
                return Ok(());
            }
        }
        Err(Code::Busy)
    }

    /// False when another device wrote first.
    fn try_keys(&self, host: &dyn KeyHost, state: &mut State, now: i64) -> Result<bool, Code> {
        let choices = host.choices();
        if choices.fresh {
            // Only the deletions still count, so an older copy can't undo them.
            state.known_keys.records.retain(|_, record| is_deleted(record));
            state.keys_etag = None;
        }
        let known = &state.known_keys;
        let origin = host.ai_origin().filter(|_| choices.ai_key);
        let ai_key = origin.as_deref().map(|origin| host.ai_key(origin)).transpose()?.flatten();
        let live = |kind: &str, id: &str| known.get(kind, id).is_some_and(|record| !is_deleted(record));
        let settled = choices.wishes.is_empty()
            && choices.picked.iter().all(|id| live(SSH_KEY, id))
            && (ai_key.is_none() || origin.as_deref().is_none_or(|origin| known.get(AI_KEY, origin).is_some()));

        let object = self.name(Kind::Keys);
        let tag = state.keys_etag.as_deref().filter(|_| settled);
        let (bucket, etag) = match self.objects.get(&object, tag)? {
            Got::Same => return Ok(true),
            Got::Found { body, etag } => (unseal(&body, self.id, self.key, Kind::Keys)?, Some(etag.ok_or(Code::Failed)?)),
            Got::Missing => (Document::default(), None),
        };

        let mut merged = bucket.clone();
        merged.merge(known.records.values().filter(|record| is_deleted(record)).cloned());
        let mut after = choices.clone();
        after.wishes.clear();
        after.fresh = false;
        let set = |merged: &mut Document, name: Name, value: Option<Value>| {
            let last = merged.records.get(&name).into_iter().chain(known.records.get(&name)).max_by_key(|record| stamp(record)).cloned();
            merged.records.insert(name.clone(), changed(last.as_ref(), &name, value, now, &state.device));
        };
        for (id, wish) in &choices.wishes {
            let name = name(id);
            let there = merged.records.get(&name).filter(|record| !is_deleted(record));
            match wish {
                Wish::Delete if there.is_some() => set(&mut merged, name, None),
                Wish::Add if there.is_none() && name.0 == SSH_KEY => {
                    if let Some(value) = host.ssh_key(&name.1) {
                        set(&mut merged, name, Some(value));
                    }
                }
                Wish::Add | Wish::Replace if name.0 == AI_KEY && (there.is_none() || *wish == Wish::Replace) => {
                    let old = there.map_or(Some(json!({})), |record| record.get("value").cloned());
                    // A value of another shape isn't this version's to change.
                    if let Some(Value::Object(mut value)) = old
                        && let Some(key) = host.ai_key(&name.1)?
                    {
                        value.insert("key".into(), key.as_str().into());
                        set(&mut merged, name, Some(value.into()));
                    }
                }
                _ => {}
            }
        }
        // Whether it is deleted. What is older than the one known here counts as lost, except for an ssh
        // key that is there: it is the same key, and that copy may have a passphrase.
        let state_of = |merged: &Document, kind: &str, id: &str| {
            let record = merged.get(kind, id)?;
            let older = known.get(kind, id).is_some_and(|known| stamp(known) > stamp(record));
            if older && (is_deleted(record) || kind == AI_KEY) { None } else { Some(is_deleted(record)) }
        };
        for id in &choices.picked {
            match state_of(&merged, SSH_KEY, id) {
                Some(false) => {}
                // Another device took it out.
                Some(true) => drop(after.picked.remove(id)),
                // The bucket lost it.
                None => match host.ssh_key(id) {
                    Some(value) => set(&mut merged, (SSH_KEY.into(), id.clone()), Some(value)),
                    None => drop(after.picked.remove(id)),
                },
            }
        }
        if let Some(origin) = &origin {
            match (state_of(&merged, AI_KEY, origin), &ai_key) {
                (None, Some(key)) => set(&mut merged, (AI_KEY.into(), origin.clone()), Some(json!({ "key": key.as_str() }))),
                (Some(true), _) if live(AI_KEY, origin) => after.ai_key = false,
                _ => {}
            }
        }

        let mut tag = etag.clone();
        if merged != bucket {
            let sealed = seal(&merged, self.id, self.key, Kind::Keys)?;
            match self.objects.put(&object, sealed, etag.as_deref().map_or(Expect::Nothing, Expect::Tag))? {
                Put::Conflict => return Ok(false),
                Put::Done { etag } => tag = etag,
            }
        }
        if choices.ai_key {
            for ((_, origin), record) in merged.records.iter().filter(|(name, _)| name.0 == AI_KEY) {
                // Once each, so a key the user removed here doesn't come back by itself.
                let new = known.get(AI_KEY, origin).is_none_or(|known| stamp(known) < stamp(record));
                let mine = record.get("by").and_then(Value::as_str) == Some(&state.device);
                if new && !mine && let Some(key) = record.get("value").and_then(|value| read_ai_key(origin, value)) {
                    host.save_ai_key(origin, key)?;
                }
            }
        }
        state.remember_keys(&merged, tag);
        host.settle(&choices, after)?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::collections::BTreeMap;

    use super::super::bucket::Objects;
    use super::super::engine::tests::{Fake, ID, bucket};
    use super::super::format::Key;
    use super::*;

    const AI: &str = "https://ai.example.com";

    #[derive(Default)]
    struct Computer {
        choices: RefCell<Choices>,
        files: RefCell<BTreeMap<String, Value>>,
        ai: RefCell<Option<String>>,
        state: RefCell<State>,
    }

    impl KeyHost for Computer {
        fn choices(&self) -> Choices {
            self.choices.borrow().clone()
        }

        fn ssh_key(&self, fingerprint: &str) -> Option<Value> {
            self.files.borrow().get(fingerprint).cloned()
        }

        fn ai_origin(&self) -> Option<String> {
            Some(AI.into())
        }

        fn ai_key(&self, _: &str) -> Result<Option<Zeroizing<String>>, Code> {
            Ok(self.ai.borrow().clone().map(Zeroizing::new))
        }

        fn watch_ai_keys(&self) {}

        fn save_ai_key(&self, _: &str, key: &str) -> Result<(), Code> {
            *self.ai.borrow_mut() = Some(key.into());
            Ok(())
        }

        fn settle(&self, _: &Choices, after: Choices) -> Result<(), Code> {
            *self.choices.borrow_mut() = after;
            Ok(())
        }
    }

    impl Computer {
        fn new(files: &[&str]) -> Self {
            let computer = Self::default();
            computer.choices.borrow_mut().keys = true;
            *computer.files.borrow_mut() = files.iter().map(|id| (id.to_string(), json!({ "privateKey": id }))).collect();
            computer
        }

        fn sync(&self, bucket: &Fake, now: i64) -> Result<(), Code> {
            let vault = Vault { objects: bucket, prefix: "test-x/", id: ID, key: &Key::default() };
            vault.sync_keys(self, &mut self.state.borrow_mut(), now)
        }

        fn pick(&self, id: &str, on: bool) {
            self.choices.borrow_mut().pick(id, on);
        }
    }

    fn document(bucket: &Fake) -> Document {
        Vault { objects: bucket, prefix: "test-x/", id: ID, key: &Key::default() }.read_keys().unwrap()
    }

    #[test]
    fn only_picked_keys_go_in_and_turning_one_off_takes_it_out_everywhere() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one", "two"]), Computer::new(&["one"]));
        a.sync(&bucket, 1).unwrap();
        assert!(!bucket.has("keys"), "nothing was picked, so nothing is written");
        a.pick("one", true);
        a.sync(&bucket, 2).unwrap();
        b.pick("one", true);
        b.sync(&bucket, 3).unwrap();
        assert!(document(&bucket).value(SSH_KEY, "one").is_some() && document(&bucket).get(SSH_KEY, "two").is_none());
        assert_eq!(document(&bucket).get(SSH_KEY, "one").unwrap()["at"], 2, "the bucket's one stays");
        a.pick("one", false);
        a.sync(&bucket, 4).unwrap();
        b.sync(&bucket, 5).unwrap();
        assert!(is_deleted(document(&bucket).get(SSH_KEY, "one").unwrap()));
        assert!(b.choices.borrow().picked.is_empty());
        assert_eq!(b.files.borrow().len(), 1, "the file stays");
        b.pick("one", true);
        b.sync(&bucket, 6).unwrap();
        assert!(document(&bucket).value(SSH_KEY, "one").is_some());
    }

    #[test]
    fn a_lost_key_is_added_again_only_where_it_was_picked_and_still_is() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one", "gone"]), Computer::new(&["one"]));
        a.pick("one", true);
        a.pick("gone", true);
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.files.borrow_mut().remove("gone");
        bucket.delete(&format!("test-x/{ID}/keys")).unwrap();
        b.sync(&bucket, 3).unwrap();
        assert!(!bucket.has("keys"));
        a.sync(&bucket, 4).unwrap();
        let document = document(&bucket);
        assert!(document.value(SSH_KEY, "one").is_some() && document.get(SSH_KEY, "gone").is_none());
        assert_eq!(a.choices.borrow().picked.len(), 1);
    }

    #[test]
    fn an_older_copy_does_not_bring_back_what_was_deleted() {
        let (bucket, a) = (bucket(), Computer::new(&["one"]));
        a.pick("one", true);
        a.sync(&bucket, 1).unwrap();
        let old = bucket.body("keys");
        a.pick("one", false);
        a.sync(&bucket, 2).unwrap();
        bucket.replace("keys", old);
        a.sync(&bucket, 3).unwrap();
        assert!(is_deleted(document(&bucket).get(SSH_KEY, "one").unwrap()));
    }

    #[test]
    fn the_ai_key_arrives_once_and_a_new_one_replaces_it() {
        let (bucket, a, b) = (bucket(), Computer::new(&[]), Computer::new(&[]));
        *a.ai.borrow_mut() = Some("made-up-1".into());
        a.choices.borrow_mut().choose_ai_key(true, Some(AI), []);
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        assert_eq!(*b.ai.borrow(), None, "its switch is off here");
        b.choices.borrow_mut().choose_ai_key(true, Some(AI), []);
        b.sync(&bucket, 3).unwrap();
        assert_eq!(b.ai.borrow().as_deref(), Some("made-up-1"));
        *b.ai.borrow_mut() = None;
        b.sync(&bucket, 4).unwrap();
        assert_eq!(*b.ai.borrow(), None, "removed here, so it stays away");
        *a.ai.borrow_mut() = Some("made-up-2".into());
        a.choices.borrow_mut().wish(AI_KEY, AI, Wish::Replace);
        a.sync(&bucket, 5).unwrap();
        b.sync(&bucket, 6).unwrap();
        assert_eq!(b.ai.borrow().as_deref(), Some("made-up-2"));
        a.choices.borrow_mut().choose_ai_key(false, None, [AI.into()]);
        a.sync(&bucket, 7).unwrap();
        b.sync(&bucket, 8).unwrap();
        assert!(is_deleted(document(&bucket).get(AI_KEY, AI).unwrap()) && !b.choices.borrow().ai_key);
        assert_eq!(b.ai.borrow().as_deref(), Some("made-up-2"));
    }

    #[test]
    fn ai_keys_for_odd_places_are_not_used() {
        let read = |origin: &str, key: &str| read_ai_key(origin, &json!({ "key": key })).is_some();
        assert!(read(AI, "made-up"));
        for origin in ["https://ai.example.com/v1", "https://me@ai.example.com", "file:///etc", "ai.example.com", ""] {
            assert!(!read(origin, "made-up"), "{origin}");
        }
        assert!(!read(AI, "") && !read(AI, "a\nb") && !read(AI, &"a".repeat(LONGEST_AI_KEY + 1)));
    }

    #[test]
    fn an_older_copy_changes_nothing_here() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        for computer in [&a, &b] {
            computer.choices.borrow_mut().choose_ai_key(true, Some(AI), []);
        }
        *a.ai.borrow_mut() = Some("made-up-1".into());
        a.pick("one", true);
        a.sync(&bucket, 1).unwrap();
        a.pick("one", false);
        a.sync(&bucket, 2).unwrap();
        let old = bucket.body("keys");
        a.pick("one", true);
        *a.ai.borrow_mut() = Some("made-up-2".into());
        a.choices.borrow_mut().wish(AI_KEY, AI, Wish::Replace);
        a.sync(&bucket, 3).unwrap();
        b.sync(&bucket, 4).unwrap();
        bucket.replace("keys", old);
        b.sync(&bucket, 5).unwrap();
        a.sync(&bucket, 6).unwrap();
        for computer in [&a, &b] {
            assert_eq!(computer.ai.borrow().as_deref(), Some("made-up-2"));
        }
        assert!(a.choices.borrow().picked.contains("one") && document(&bucket).value(SSH_KEY, "one").is_some());
    }

    #[test]
    fn an_ai_key_of_another_shape_is_left_alone() {
        let (bucket, a) = (bucket(), Computer::new(&[]));
        let odd = json!({ "version": 1, "records": [{ "type": AI_KEY, "id": AI, "at": 1, "by": "x", "value": "odd" }] });
        let odd = Document::read(&odd).unwrap();
        bucket.put(&format!("test-x/{ID}/keys"), seal(&odd, ID, &Key::default(), Kind::Keys).unwrap(), Expect::Nothing).unwrap();
        *a.ai.borrow_mut() = Some("made-up".into());
        a.choices.borrow_mut().choose_ai_key(true, Some(AI), []);
        a.choices.borrow_mut().wish(AI_KEY, AI, Wish::Replace);
        a.sync(&bucket, 2).unwrap();
        assert_eq!(document(&bucket), odd);
    }

    #[test]
    fn a_key_leaves_the_bucket_also_when_key_sync_was_turned_off_since() {
        let (bucket, a) = (bucket(), Computer::new(&["one"]));
        a.pick("one", true);
        a.sync(&bucket, 1).unwrap();
        a.pick("one", false);
        a.choices.borrow_mut().turn_on(false);
        assert_eq!(a.choices.borrow().leaving(), 1);
        a.sync(&bucket, 2).unwrap();
        assert!(is_deleted(document(&bucket).get(SSH_KEY, "one").unwrap()));
        assert_eq!(a.choices.borrow().leaving(), 0);
    }

    #[test]
    fn an_older_ai_key_in_the_bucket_counts_as_lost() {
        let (bucket, a) = (bucket(), Computer::new(&[]));
        *a.ai.borrow_mut() = Some("made-up-1".into());
        a.choices.borrow_mut().choose_ai_key(true, Some(AI), []);
        a.sync(&bucket, 1).unwrap();
        let old = bucket.body("keys");
        *a.ai.borrow_mut() = Some("made-up-2".into());
        a.choices.borrow_mut().wish(AI_KEY, AI, Wish::Replace);
        a.sync(&bucket, 2).unwrap();
        bucket.replace("keys", old);
        a.sync(&bucket, 3).unwrap();
        assert_eq!(document(&bucket).value(AI_KEY, AI).unwrap()["key"], "made-up-2");
    }
}
