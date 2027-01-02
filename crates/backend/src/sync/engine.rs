//! One sync of the `data` object, in the order docs/sync.md gives.

use std::path::Path;
use std::thread::sleep;
use std::time::Duration;

use super::Code;
use super::bucket::{Expect, Got, Objects, Put};
use super::format::{Document, Header, Key, Kind, Object, random, seal, unseal};
use super::records::{Before, Changes, apply, sent_part, view};
use super::state::{Sent, State, Synced};
use super::way::resolve;
use crate::config::{Profile, Settings};

pub const ATTEMPTS: usize = 5;

/// A short time, so two devices don't keep getting in each other's way.
pub fn wait(attempt: usize) {
    if attempt > 0 {
        sleep(Duration::from_millis(50 + u64::from(random::<1>()[0]) * 2));
    }
}

/// The app around the engine.
pub trait Device {
    fn settings(&self) -> Settings;
    /// Brings in what changed from `before` to `after`. What the user did meanwhile stays.
    fn bring_in(&self, before: &Settings, after: &Settings) -> Result<(), Code>;
    fn save(&self, state: &State) -> Result<(), Code>;
}

pub struct Vault<'a> {
    pub objects: &'a dyn Objects,
    /// `v1/`, or a test's own.
    pub prefix: &'a str,
    pub id: &'a str,
    pub key: &'a Key,
}

impl Vault<'_> {
    pub fn name(&self, kind: Kind) -> String {
        format!("{}{}/{}", self.prefix, self.id, kind.name())
    }

    pub fn check(&self) -> Result<(), Code> {
        match self.objects.get(&format!("{}vault.json", self.prefix), None)? {
            Got::Found { body, .. } if Header::read(&body)?.vault == self.id => Ok(()),
            Got::Found { .. } => Err(Code::VaultChanged),
            Got::Missing | Got::Same => Err(Code::VaultGone),
        }
    }

    pub fn sync_data(&self, device: &dyn Device, state: &mut State, home: &Path, now: i64) -> Result<(), Code> {
        for attempt in 0..ATTEMPTS {
            wait(attempt);
            self.check()?;
            if self.attempt(device, state, home, now)? {
                state.last_sync = Some(now);
                return device.save(state);
            }
        }
        Err(Code::Busy)
    }

    /// False when another device wrote first. The bucket gets everything before anything changes
    /// here, so a write that fails leaves both as they were.
    fn attempt(&self, device: &dyn Device, state: &mut State, home: &Path, now: i64) -> Result<bool, Code> {
        let name = self.name(Kind::Data);
        let known = state.data.as_ref().and_then(|data| data.etag.as_deref());
        let (bucket, etag) = match self.objects.get(&name, known)? {
            Got::Found { body, etag } => (unseal(&body, self.id, self.key, Kind::Data)?, Some(etag.ok_or(Code::Failed)?)),
            Got::Same => state.data.clone().map(|data| (data.document, data.etag)).ok_or(Code::Failed)?,
            Got::Missing => (Document::default(), None),
        };
        // Also when that first write didn't arrive: what the user changed since is still newer.
        if let Some(joining) = state.joining.take().filter(|_| state.data.is_none()) {
            state.data = Some(joining);
        }
        let defaults = view(&Settings::default(), home);
        if let Some(data) = &mut state.data {
            data.note_arrived(&bucket, &defaults);
        }

        let settings = device.settings();
        let here = view(&settings, home);
        let find = |profiles: Option<&[Profile]>| {
            let before = state.data.as_ref().map(|data| Before {
                document: &data.document,
                applied: &data.applied,
                applying: data.applying.as_ref(),
            });
            let way = |id: &str| profiles.map_or(serde_json::Value::Null, |profiles| resolve(id, profiles));
            Changes { bucket: Some(&bucket), before, now, by: &state.device }.find(&here, &defaults, way)
        };
        let merge = |found: &[Object]| {
            let mut merged = bucket.clone();
            if let Some(data) = &state.data {
                // The bucket may have lost some, or be an older copy.
                merged.merge(data.document.records.values().cloned());
                if etag.is_none() {
                    merged.rest = data.document.rest.clone();
                }
            }
            merged.merge(found.iter().cloned());
            merged
        };
        // A way may lead through a jump host that only just arrived.
        let arrived = apply(&merge(&find(None)), &settings, home);
        let found = find(Some(&arrived.profiles));
        let merged = merge(&found);
        let next = apply(&merged, &settings, home);
        let applied = state.data.as_ref().map(|data| &data.applied);
        let shown = sent_part(view(&next, home), applied);
        let here = sent_part(here, applied);

        let mut tag = etag.clone();
        if etag.is_none() || merged != bucket {
            let sealed = seal(&merged, self.id, self.key, Kind::Data)?;
            // The answer may get lost, or the app may end before it comes.
            let sent = found.iter().map(|record| Sent::new(record, &here)).collect();
            match &mut state.data {
                Some(data) => data.sent = sent,
                None => state.joining = Some(Synced { document: merged.clone(), applied: here.clone(), sent, ..Synced::default() }),
            }
            device.save(state)?;
            match self.objects.put(&name, sealed, etag.as_deref().map_or(Expect::Nothing, Expect::Tag))? {
                Put::Conflict => {
                    // This one surely didn't arrive.
                    state.joining = None;
                    if let Some(data) = &mut state.data {
                        data.sent.clear();
                    }
                    device.save(state)?;
                    return Ok(false);
                }
                Put::Done { etag } => tag = etag,
            }
        }

        // The bucket has all that was here, so what differs from it later is a new change.
        state.joining = None;
        state.data = Some(Synced { document: merged, etag: tag, applied: here, applying: Some(shown.clone()), sent: Vec::new() });
        device.save(state)?;
        if next != settings {
            device.bring_in(&settings, &next)?;
        }
        let data = state.data.as_mut().ok_or(Code::Failed)?;
        data.applied = shown;
        data.applying = None;
        device.save(state)?;
        Ok(true)
    }
}

#[cfg(test)]
pub mod tests {
    use std::cell::{Cell, RefCell};
    use std::collections::HashMap;
    use std::sync::Mutex;

    use super::super::records::{rebase, tests::server};
    use super::*;

    pub const ID: &str = "00112233445566778899aabbccddeeff";

    #[derive(Clone, Copy, PartialEq)]
    pub enum Lost {
        Write,
        Answer,
    }

    #[derive(Default)]
    pub struct Fake {
        pub files: Mutex<HashMap<String, (Vec<u8>, usize)>>,
        /// How many of the next writes another device beats.
        pub beaten: Mutex<usize>,
        pub offline: Mutex<bool>,
        /// The next write doesn't arrive, or only its answer doesn't.
        pub lost: Mutex<Option<Lost>>,
    }

    impl Fake {
        fn path(name: &str) -> String {
            format!("test-x/{ID}/{name}")
        }

        pub fn has(&self, name: &str) -> bool {
            self.files.lock().unwrap().contains_key(&Self::path(name))
        }

        pub fn body(&self, name: &str) -> Vec<u8> {
            self.files.lock().unwrap()[&Self::path(name)].0.clone()
        }

        pub fn replace(&self, name: &str, body: Vec<u8>) {
            let mut files = self.files.lock().unwrap();
            let file = files.get_mut(&Self::path(name)).unwrap();
            *file = (body, file.1 + 1);
        }
    }

    impl Objects for Fake {
        fn get(&self, name: &str, known: Option<&str>) -> Result<Got, Code> {
            if *self.offline.lock().unwrap() {
                return Err(Code::Offline);
            }
            Ok(match self.files.lock().unwrap().get(name) {
                None => Got::Missing,
                Some((_, tag)) if known == Some(&tag.to_string()) => Got::Same,
                Some((body, tag)) => Got::Found { body: body.clone(), etag: Some(tag.to_string()) },
            })
        }

        fn put(&self, name: &str, body: Vec<u8>, expect: Expect) -> Result<Put, Code> {
            let lost = self.lost.lock().unwrap().take();
            if lost == Some(Lost::Write) {
                return Err(Code::Offline);
            }
            let mut beaten = self.beaten.lock().unwrap();
            if *beaten > 0 {
                *beaten -= 1;
                return Ok(Put::Conflict);
            }
            let mut files = self.files.lock().unwrap();
            let tag = files.get(name).map(|file| file.1);
            let fits = match expect {
                Expect::Nothing => tag.is_none(),
                Expect::Tag(wanted) => tag.is_some_and(|tag| tag.to_string() == wanted),
            };
            if !fits {
                return Ok(Put::Conflict);
            }
            let next = tag.unwrap_or(0) + 1;
            files.insert(name.into(), (body, next));
            if lost == Some(Lost::Answer) {
                return Err(Code::Offline);
            }
            Ok(Put::Done { etag: Some(next.to_string()) })
        }

        fn delete(&self, name: &str) -> Result<(), Code> {
            self.files.lock().unwrap().remove(name);
            Ok(())
        }
    }

    struct Computer {
        settings: RefCell<Settings>,
        state: RefCell<State>,
        /// What the user does while a sync brings something in.
        meanwhile: Cell<Option<fn(&mut Settings)>>,
    }

    impl Device for Computer {
        fn settings(&self) -> Settings {
            self.settings.borrow().clone()
        }

        fn bring_in(&self, before: &Settings, after: &Settings) -> Result<(), Code> {
            let mut settings = self.settings.borrow_mut();
            if let Some(change) = self.meanwhile.take() {
                change(&mut settings);
            }
            let next = rebase(after, before, &settings);
            *settings = next;
            Ok(())
        }

        fn save(&self, _: &State) -> Result<(), Code> {
            Ok(())
        }
    }

    impl Computer {
        fn new(profiles: &[&str]) -> Self {
            let profiles = profiles.iter().map(|id| server(id, &format!("{id}.test"))).collect();
            Self {
                settings: RefCell::new(Settings { profiles, ..Settings::default() }),
                state: RefCell::new(State::joined(ID)),
                meanwhile: Cell::new(None),
            }
        }

        fn sync(&self, bucket: &Fake, now: i64) -> Result<(), Code> {
            let vault = Vault { objects: bucket, prefix: "test-x/", id: ID, key: &Key::default() };
            vault.sync_data(self, &mut self.state.borrow_mut(), Path::new("/home/someone"), now)
        }

        fn ids(&self) -> Vec<String> {
            let mut ids: Vec<_> = self.settings.borrow().profiles.iter().map(|profile| profile.id.clone()).collect();
            ids.sort();
            ids
        }
    }

    pub fn bucket() -> Fake {
        let fake = Fake::default();
        let header = Header::wrap(ID, &Key::default(), "made up for tests").unwrap();
        fake.files.lock().unwrap().insert("test-x/vault.json".into(), (header.write(), 1));
        fake
    }

    fn data_tag(bucket: &Fake) -> usize {
        bucket.files.lock().unwrap()[&format!("test-x/{ID}/data")].1
    }

    #[test]
    fn two_computers_end_up_the_same_and_deletions_stay() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&["two"]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.sync(&bucket, 3).unwrap();
        assert_eq!((a.ids(), b.ids()), (vec!["one".into(), "two".into()], vec!["one".into(), "two".into()]));
        a.settings.borrow_mut().profiles.retain(|profile| profile.id != "two");
        b.settings.borrow_mut().font_size = 20.0;
        a.sync(&bucket, 4).unwrap();
        b.sync(&bucket, 5).unwrap();
        a.sync(&bucket, 6).unwrap();
        assert_eq!((a.ids(), b.ids()), (vec!["one".into()], vec!["one".into()]));
        assert_eq!(a.settings.borrow().font_size, 20.0);
        let tag = data_tag(&bucket);
        a.sync(&bucket, 7).unwrap();
        b.sync(&bucket, 8).unwrap();
        assert_eq!(data_tag(&bucket), tag, "nothing changed, so nothing is written");
    }

    #[test]
    fn a_change_made_during_a_sync_is_kept_and_goes_out_next() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.meanwhile.set(Some(|settings| {
            settings.line_padding = 9;
            settings.profiles.push(server("mine", "mine.test"));
        }));
        b.sync(&bucket, 2).unwrap();
        assert_eq!((b.ids(), b.settings.borrow().line_padding), (vec!["mine".into(), "one".into()], 9));
        b.sync(&bucket, 3).unwrap();
        a.sync(&bucket, 4).unwrap();
        assert_eq!((a.ids(), a.settings.borrow().line_padding), (vec!["mine".into(), "one".into()], 9));
    }

    #[test]
    fn a_lost_race_is_tried_again_and_loses_nothing() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&["two"]));
        a.sync(&bucket, 1).unwrap();
        *bucket.beaten.lock().unwrap() = 2;
        b.sync(&bucket, 2).unwrap();
        *bucket.beaten.lock().unwrap() = ATTEMPTS;
        b.settings.borrow_mut().line_padding = 9;
        assert_eq!(b.sync(&bucket, 3), Err(Code::Busy));
        b.sync(&bucket, 4).unwrap();
        a.sync(&bucket, 5).unwrap();
        assert_eq!((a.ids().len(), a.settings.borrow().line_padding), (2, 9));
    }

    #[test]
    fn trouble_changes_nothing_on_either_side() {
        let (bucket, a) = (bucket(), Computer::new(&["one"]));
        a.sync(&bucket, 1).unwrap();
        *bucket.offline.lock().unwrap() = true;
        a.settings.borrow_mut().line_padding = 9;
        assert_eq!(a.sync(&bucket, 2), Err(Code::Offline));
        *bucket.offline.lock().unwrap() = false;
        let data = format!("test-x/{ID}/data");
        let whole = bucket.files.lock().unwrap().insert(data.clone(), (b"broken".to_vec(), 7)).unwrap();
        assert_eq!(a.sync(&bucket, 3), Err(Code::Damaged));
        assert_eq!(bucket.files.lock().unwrap()[&data], (b"broken".to_vec(), 7));
        assert_eq!(a.ids(), ["one"]);
        bucket.files.lock().unwrap().insert(data, (whole.0, 8));
        a.sync(&bucket, 4).unwrap();
        let b = Computer::new(&[]);
        b.sync(&bucket, 5).unwrap();
        assert_eq!(b.settings.borrow().line_padding, 9);

        let other = Header::wrap(&"0".repeat(32), &Key::default(), "made up for tests").unwrap();
        bucket.files.lock().unwrap().insert("test-x/vault.json".into(), (other.write(), 2));
        assert_eq!(a.sync(&bucket, 6), Err(Code::VaultChanged));
        bucket.delete("test-x/vault.json").unwrap();
        assert_eq!(a.sync(&bucket, 7), Err(Code::VaultGone));
        assert_eq!(a.ids(), ["one"]);
    }

    #[test]
    fn a_bucket_that_lost_its_data_gets_it_back() {
        let (bucket, a) = (bucket(), Computer::new(&["one"]));
        a.sync(&bucket, 1).unwrap();
        bucket.delete(&format!("test-x/{ID}/data")).unwrap();
        a.sync(&bucket, 2).unwrap();
        let b = Computer::new(&[]);
        b.sync(&bucket, 3).unwrap();
        assert_eq!((a.ids(), b.ids()), (vec!["one".into()], vec!["one".into()]));
    }

    #[test]
    fn a_change_can_be_undone_after_a_write_that_got_lost() {
        for lost in [Lost::Write, Lost::Answer] {
            let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
            a.settings.borrow_mut().line_padding = 9;
            a.sync(&bucket, 1).unwrap();
            a.settings.borrow_mut().line_padding = 12;
            *bucket.lost.lock().unwrap() = Some(lost);
            assert_eq!(a.sync(&bucket, 2), Err(Code::Offline));
            a.settings.borrow_mut().line_padding = 9;
            *bucket.lost.lock().unwrap() = Some(Lost::Write);
            let _ = a.sync(&bucket, 3);
            a.sync(&bucket, 4).unwrap();
            b.sync(&bucket, 5).unwrap();
            assert_eq!((a.settings.borrow().line_padding, b.settings.borrow().line_padding), (9, 9));
        }
    }

    #[test]
    fn what_the_user_does_meanwhile_wins_over_what_arrives() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.settings.borrow_mut().line_padding = 5;
        a.settings.borrow_mut().profiles[0].name = "Theirs".into();
        a.sync(&bucket, 3).unwrap();
        b.meanwhile.set(Some(|settings| {
            settings.line_padding = 9;
            settings.profiles.clear();
        }));
        b.sync(&bucket, 4).unwrap();
        assert_eq!((b.settings.borrow().line_padding, b.ids().len()), (9, 0));
        b.sync(&bucket, 5).unwrap();
        a.sync(&bucket, 6).unwrap();
        assert_eq!((a.settings.borrow().line_padding, a.ids().len()), (9, 0));
    }

    #[test]
    fn joining_is_not_over_before_its_write_is() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&["two"]));
        a.sync(&bucket, 1).unwrap();
        b.settings.borrow_mut().line_padding = 9;
        *bucket.beaten.lock().unwrap() = ATTEMPTS;
        assert_eq!(b.sync(&bucket, 2), Err(Code::Busy));
        a.settings.borrow_mut().line_padding = 5;
        a.sync(&bucket, 3).unwrap();
        b.sync(&bucket, 4).unwrap();
        assert_eq!(b.settings.borrow().line_padding, 5, "the bucket wins");
    }

    #[test]
    fn two_edits_of_one_profile_are_both_kept() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.settings.borrow_mut().profiles[0].group = "Work".into();
        b.settings.borrow_mut().profiles[0].name = "Mine".into();
        a.sync(&bucket, 3).unwrap();
        b.sync(&bucket, 4).unwrap();
        a.sync(&bucket, 5).unwrap();
        for computer in [a, b] {
            let settings = computer.settings.borrow();
            assert_eq!((settings.profiles[0].name.as_str(), settings.profiles[0].group.as_str()), ("Mine", "Work"));
        }
    }

    #[test]
    fn a_newer_change_beats_one_whose_answer_got_lost() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.settings.borrow_mut().line_padding = 12;
        a.settings.borrow_mut().profiles[0].name = "Mine".into();
        *bucket.lost.lock().unwrap() = Some(Lost::Answer);
        assert!(a.sync(&bucket, 3).is_err());
        b.sync(&bucket, 4).unwrap();
        assert_eq!(b.settings.borrow().line_padding, 12);
        b.settings.borrow_mut().line_padding = 5;
        b.settings.borrow_mut().profiles[0].name = "Theirs".into();
        b.sync(&bucket, 5).unwrap();
        // Also when the next try fails too.
        a.settings.borrow_mut().font_size += 1.0;
        *bucket.lost.lock().unwrap() = Some(Lost::Write);
        assert!(a.sync(&bucket, 6).is_err());
        a.sync(&bucket, 7).unwrap();
        b.sync(&bucket, 8).unwrap();
        for computer in [a, b] {
            let settings = computer.settings.borrow();
            assert_eq!((settings.line_padding, settings.profiles[0].name.as_str()), (5, "Theirs"));
        }
    }

    #[test]
    fn a_change_that_never_arrived_is_kept_beside_a_newer_one() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.settings.borrow_mut().profiles[0].name = "Mine".into();
        *bucket.lost.lock().unwrap() = Some(Lost::Write);
        assert!(a.sync(&bucket, 3).is_err());
        b.settings.borrow_mut().profiles[0].group = "Work".into();
        b.sync(&bucket, 4).unwrap();
        a.sync(&bucket, 5).unwrap();
        b.sync(&bucket, 6).unwrap();
        for computer in [a, b] {
            let settings = computer.settings.borrow();
            assert_eq!((settings.profiles[0].name.as_str(), settings.profiles[0].group.as_str()), ("Mine", "Work"));
        }
    }

    #[test]
    fn what_happens_after_a_first_sync_without_an_answer_counts() {
        let (bucket, a) = (bucket(), Computer::new(&["one", "two"]));
        *bucket.lost.lock().unwrap() = Some(Lost::Answer);
        assert!(a.sync(&bucket, 1).is_err());
        a.settings.borrow_mut().profiles[0].name = "New".into();
        a.settings.borrow_mut().profiles.remove(1);
        a.sync(&bucket, 2).unwrap();
        a.sync(&bucket, 3).unwrap();
        assert_eq!((a.ids().len(), a.settings.borrow().profiles[0].name.as_str()), (1, "New"));
    }

    #[test]
    fn an_edit_is_later_than_a_deletion_it_has_seen() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        b.settings.borrow_mut().profiles.clear();
        b.sync(&bucket, 9000).unwrap();
        a.settings.borrow_mut().profiles[0].name = "Edited".into();
        a.sync(&bucket, 3).unwrap();
        b.sync(&bucket, 4).unwrap();
        for computer in [a, b] {
            assert_eq!(computer.settings.borrow().profiles[0].name, "Edited");
        }
    }

    #[test]
    fn what_is_taken_out_of_a_map_or_list_stays_out() {
        let (bucket, a, b) = (bucket(), Computer::new(&[]), Computer::new(&[]));
        let list = |names: &[&str]| names.iter().map(|name| name.to_string()).collect::<Vec<_>>();
        a.settings.borrow_mut().ai.efforts.insert("maple".into(), "high".into());
        a.settings.borrow_mut().ai.favourites = list(&["a", "b"]);
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.settings.borrow_mut().ai.efforts.clear();
        a.settings.borrow_mut().ai.favourites = list(&["a"]);
        b.settings.borrow_mut().ai.favourites = list(&["b", "c"]);
        b.sync(&bucket, 3).unwrap();
        a.sync(&bucket, 4).unwrap();
        b.sync(&bucket, 5).unwrap();
        for computer in [a, b] {
            let settings = computer.settings.borrow();
            assert!(settings.ai.efforts.is_empty());
            assert_eq!(settings.ai.favourites, list(&["a"]));
        }
    }

    #[test]
    fn entries_added_on_two_devices_are_both_kept_after_a_lost_write() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        let add = |computer: &Computer, model: &str| drop(computer.settings.borrow_mut().ai.efforts.insert(model.into(), "high".into()));
        add(&a, "maple");
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        add(&a, "birch");
        a.settings.borrow_mut().ai.efforts.remove("maple");
        a.settings.borrow_mut().profiles.clear();
        *bucket.lost.lock().unwrap() = Some(Lost::Write);
        assert!(a.sync(&bucket, 3).is_err());
        add(&b, "oak");
        b.sync(&bucket, 4).unwrap();
        a.sync(&bucket, 5).unwrap();
        b.sync(&bucket, 6).unwrap();
        for computer in [a, b] {
            let settings = computer.settings.borrow();
            assert_eq!(settings.ai.efforts.keys().collect::<Vec<_>>(), ["birch", "oak"]);
            assert!(settings.profiles.is_empty());
        }
    }

    #[test]
    fn a_field_put_back_elsewhere_stays_so_when_the_write_is_known_to_have_arrived() {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        let old = b.settings.borrow().profiles[0].name.clone();
        a.settings.borrow_mut().profiles[0].name = "Mine".into();
        a.settings.borrow_mut().line_padding = 9;
        *bucket.lost.lock().unwrap() = Some(Lost::Answer);
        assert!(a.sync(&bucket, 3).is_err());
        b.sync(&bucket, 4).unwrap();
        assert_eq!(b.settings.borrow().profiles[0].name, "Mine");
        b.settings.borrow_mut().profiles[0].name = old.clone();
        b.sync(&bucket, 5).unwrap();
        a.sync(&bucket, 6).unwrap();
        b.sync(&bucket, 7).unwrap();
        for computer in [a, b] {
            assert_eq!(computer.settings.borrow().profiles[0].name, old);
        }
    }

    fn edit(bucket: &Fake, change: impl FnOnce(&mut Document)) {
        let mut document = unseal(&bucket.body("data"), ID, &Key::default(), Kind::Data).unwrap();
        change(&mut document);
        bucket.replace("data", seal(&document, ID, &Key::default(), Kind::Data).unwrap());
    }

    fn record<'a>(document: &'a mut Document, id: &str) -> &'a mut serde_json::Map<String, serde_json::Value> {
        document.records.get_mut(&("profile".to_string(), id.to_string())).unwrap()
    }

    #[test]
    fn an_entry_removed_elsewhere_stays_removed_when_another_one_changes() {
        let (bucket, a, b) = (bucket(), Computer::new(&[]), Computer::new(&[]));
        let set = |computer: &Computer, model: &str, effort: &str| drop(computer.settings.borrow_mut().ai.efforts.insert(model.into(), effort.into()));
        set(&a, "maple", "high");
        set(&a, "oak", "high");
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        a.settings.borrow_mut().ai.efforts.remove("maple");
        set(&b, "oak", "low");
        a.sync(&bucket, 3).unwrap();
        b.sync(&bucket, 4).unwrap();
        a.sync(&bucket, 5).unwrap();
        for computer in [a, b] {
            assert_eq!(computer.settings.borrow().ai.efforts, [("oak".to_string(), "low".to_string())].into());
        }
    }

    #[test]
    fn a_lost_change_is_made_again_also_where_the_app_shows_something_else() {
        use crate::config::{ProfileIcon, Target};
        let changes: [fn(&mut Settings); 3] = [
            |settings| settings.profiles[0].icon = ProfileIcon::Key,
            |settings| {
                let Target::Ssh { host, .. } = &mut settings.profiles[0].target else { unreachable!() };
                *host = "new.test".into();
            },
            |settings| settings.profiles.clear(),
        ];
        for (index, change) in changes.into_iter().enumerate() {
            let (bucket, a) = (bucket(), Computer::new(&["one"]));
            a.sync(&bucket, 1).unwrap();
            edit(&bucket, |document| {
                let record = record(document, "one");
                record["at"] = 2.into();
                record["value"]["icon"] = "rocket".into();
                record["value"]["target"].as_object_mut().unwrap().remove("jumps");
            });
            a.sync(&bucket, 3).unwrap();
            change(&mut a.settings.borrow_mut());
            let wanted = a.settings.borrow().profiles.clone();
            *bucket.lost.lock().unwrap() = Some(Lost::Write);
            assert!(a.sync(&bucket, 4).is_err());
            edit(&bucket, |document| {
                let record = record(document, "one");
                record["at"] = 9.into();
                if index < 2 {
                    record["value"]["group"] = "Work".into();
                }
            });
            a.sync(&bucket, 10).unwrap();
            let profiles = a.settings.borrow().profiles.clone();
            assert_eq!(profiles.len(), wanted.len(), "case {index}");
            if let (Some(own), Some(wanted)) = (profiles.first(), wanted.first()) {
                assert_eq!((own.icon, &own.target, own.group.as_str()), (wanted.icon, &wanted.target, "Work"), "case {index}");
            }
        }
    }

    #[test]
    fn a_moved_jump_host_gives_new_ways_with_what_arrived_too() {
        use crate::config::{Jump, Target};
        let (bucket, a, b) = (bucket(), Computer::new(&["gate", "web"]), Computer::new(&[]));
        let target = |computer: &Computer, id: &str, change: &dyn Fn(&mut String, &mut Vec<Jump>)| {
            let mut settings = computer.settings.borrow_mut();
            let profile = settings.profiles.iter_mut().find(|profile| profile.id == id).unwrap();
            let Target::Ssh { host, jumps, .. } = &mut profile.target else { unreachable!() };
            change(host, jumps);
        };
        target(&a, "web", &|_, jumps| jumps.push(Jump::Profile { id: "gate".into() }));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        let way = |computer: &Computer| {
            let state = computer.state.borrow();
            let value = state.data.as_ref().unwrap().document.value("profile", "web").unwrap()["resolved"].clone();
            (value["host"].as_str().unwrap().to_string(), value["jumps"][0]["host"].as_str().unwrap().to_string())
        };
        assert_eq!(way(&b), ("web.test".into(), "gate.test".into()));
        target(&a, "gate", &|host, _| *host = "gate2.test".into());
        target(&b, "web", &|host, _| *host = "web2.test".into());
        a.sync(&bucket, 3).unwrap();
        assert_eq!(way(&a), ("web.test".into(), "gate2.test".into()));
        b.sync(&bucket, 4).unwrap();
        assert_eq!(way(&b), ("web2.test".into(), "gate2.test".into()), "the jump host that just arrived");
    }

    #[test]
    fn edits_after_a_first_write_without_an_answer_stay() {
        for lost in [Lost::Write, Lost::Answer] {
            let (bucket, a, b) = (bucket(), Computer::new(&["one", "two", "three"]), Computer::new(&["one", "two", "three", "mine"]));
            a.settings.borrow_mut().profiles[2].name = "Theirs".into();
            a.sync(&bucket, 1).unwrap();
            *bucket.lost.lock().unwrap() = Some(lost);
            assert!(b.sync(&bucket, 2).is_err());
            b.settings.borrow_mut().profiles[0].name = "Edited since".into();
            b.settings.borrow_mut().profiles.remove(1);
            b.sync(&bucket, 3).unwrap();
            a.sync(&bucket, 4).unwrap();
            for computer in [a, b] {
                let settings = computer.settings.borrow();
                let mut names: Vec<_> = settings.profiles.iter().map(|profile| (profile.id.as_str(), profile.name.as_str())).collect();
                names.sort();
                assert_eq!(names.iter().map(|(id, _)| *id).collect::<Vec<_>>(), ["mine", "one", "three"]);
                assert_eq!((names[1].1, names[2].1), ("Edited since", "Theirs"), "the bucket wins where nothing was edited since");
            }
        }
    }

    #[test]
    fn a_profile_that_comes_back_after_a_write_without_an_answer_is_whole() {
        for lost in [Lost::Write, Lost::Answer] {
            // With another change that nobody touches, there is proof of what arrived.
            for proof in [false, true] {
                let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
                a.sync(&bucket, 1).unwrap();
                edit(&bucket, |document| {
                    let record = record(document, "one");
                    record["at"] = 2.into();
                    record.insert("later".into(), 1.into());
                    record["value"]["ext"] = serde_json::json!({ "org.example.app": { "favorite": true } });
                });
                a.sync(&bucket, 3).unwrap();
                b.sync(&bucket, 4).unwrap();
                a.settings.borrow_mut().profiles[0].name = "First".into();
                if proof {
                    a.settings.borrow_mut().line_padding = 9;
                }
                *bucket.lost.lock().unwrap() = Some(lost);
                assert!(a.sync(&bucket, 5).is_err());
                b.settings.borrow_mut().profiles.clear();
                b.sync(&bucket, 6).unwrap();
                a.settings.borrow_mut().profiles[0].group = "Work".into();
                a.sync(&bucket, 7).unwrap();
                b.sync(&bucket, 8).unwrap();
                let state = b.state.borrow();
                let back = state.data.as_ref().unwrap().document.get("profile", "one").unwrap();
                let value = &back["value"];
                assert_eq!((&value["name"], &value["group"]), (&"First".into(), &"Work".into()));
                assert_eq!(value["ext"]["org.example.app"]["favorite"], true);
                assert_eq!((&value["resolved"]["host"], &back["later"]), (&"one.test".into(), &1.into()));
            }
        }
    }

    /// Two computers that sync, with no setting changed yet. The first one's next write gets no answer.
    fn before_a_lost_write(lost: Lost, change: impl Fn(&mut Settings)) -> (Fake, Computer, Computer) {
        let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
        a.sync(&bucket, 1).unwrap();
        b.sync(&bucket, 2).unwrap();
        change(&mut a.settings.borrow_mut());
        *bucket.lost.lock().unwrap() = Some(lost);
        assert!(a.sync(&bucket, 3).is_err());
        (bucket, a, b)
    }

    fn put_effort(settings: &mut Settings, model: &str, effort: &str) {
        settings.ai.efforts.insert(model.into(), effort.into());
    }

    fn efforts(computer: &Computer) -> Vec<(String, String)> {
        computer.settings.borrow().ai.efforts.clone().into_iter().collect()
    }

    fn pairs(wanted: &[(&str, &str)]) -> Vec<(String, String)> {
        wanted.iter().map(|(model, effort)| (model.to_string(), effort.to_string())).collect()
    }

    #[test]
    fn the_first_entries_of_two_devices_are_both_kept_after_a_lost_write() {
        // The second one is set differently on both, and then the bucket's value stays.
        for (own, theirs, wanted) in [
            (&[("birch", "high")][..], &[("maple", "low"), ("oak", "low")][..], &[("birch", "high"), ("maple", "low"), ("oak", "low")][..]),
            (&[("birch", "high"), ("oak", "high")][..], &[("birch", "low"), ("maple", "low")][..], &[("birch", "low"), ("maple", "low"), ("oak", "high")][..]),
        ] {
            let (bucket, a, b) = before_a_lost_write(Lost::Write, |settings| own.iter().for_each(|(model, effort)| put_effort(settings, model, effort)));
            theirs.iter().for_each(|(model, effort)| put_effort(&mut b.settings.borrow_mut(), model, effort));
            b.sync(&bucket, 4).unwrap();
            a.sync(&bucket, 5).unwrap();
            b.sync(&bucket, 6).unwrap();
            let tag = data_tag(&bucket);
            a.sync(&bucket, 7).unwrap();
            b.sync(&bucket, 8).unwrap();
            assert_eq!((efforts(&a), efforts(&b)), (pairs(wanted), pairs(wanted)));
            assert_eq!(data_tag(&bucket), tag, "nothing is left to write");
        }
    }

    #[test]
    fn the_first_value_of_a_setting_gives_way_to_a_newer_one_after_a_lost_write() {
        let (bucket, a, b) = before_a_lost_write(Lost::Write, |settings| settings.line_padding = 9);
        b.settings.borrow_mut().line_padding = 5;
        b.sync(&bucket, 4).unwrap();
        a.sync(&bucket, 5).unwrap();
        b.sync(&bucket, 6).unwrap();
        for computer in [a, b] {
            assert_eq!(computer.settings.borrow().line_padding, 5);
        }
    }

    #[test]
    fn a_first_entry_that_was_removed_stays_removed() {
        // By another device after it arrived, which another change proves.
        let (bucket, a, b) = before_a_lost_write(Lost::Answer, |settings| {
            put_effort(settings, "birch", "high");
            settings.line_padding = 9;
        });
        b.sync(&bucket, 4).unwrap();
        b.settings.borrow_mut().ai.efforts.remove("birch");
        put_effort(&mut b.settings.borrow_mut(), "maple", "low");
        b.sync(&bucket, 5).unwrap();
        a.sync(&bucket, 6).unwrap();
        b.sync(&bucket, 7).unwrap();
        assert_eq!((efforts(&a), efforts(&b)), (pairs(&[("maple", "low")]), pairs(&[("maple", "low")])));

        // By the user here, after the write got lost.
        let (bucket, a, b) = before_a_lost_write(Lost::Write, |settings| put_effort(settings, "birch", "high"));
        put_effort(&mut b.settings.borrow_mut(), "maple", "low");
        b.sync(&bucket, 4).unwrap();
        a.settings.borrow_mut().ai.efforts.remove("birch");
        a.sync(&bucket, 5).unwrap();
        b.sync(&bucket, 6).unwrap();
        assert_eq!((efforts(&a), efforts(&b)), (pairs(&[("maple", "low")]), pairs(&[("maple", "low")])));
    }

    #[test]
    fn what_a_joining_device_sent_or_a_new_item_is_not_mixed_with_the_bucket() {
        let (bucket, a, b) = (bucket(), Computer::new(&[]), Computer::new(&[]));
        put_effort(&mut a.settings.borrow_mut(), "birch", "high");
        *bucket.lost.lock().unwrap() = Some(Lost::Write);
        assert!(a.sync(&bucket, 1).is_err());
        put_effort(&mut b.settings.borrow_mut(), "maple", "low");
        b.sync(&bucket, 2).unwrap();
        a.sync(&bucket, 3).unwrap();
        assert_eq!(efforts(&a), pairs(&[("maple", "low")]));

        let (bucket, a, b) = before_a_lost_write(Lost::Write, |settings| settings.profiles.push(server("new", "mine.test")));
        b.settings.borrow_mut().profiles.push(Profile { name: "Theirs".into(), ..server("new", "theirs.test") });
        b.sync(&bucket, 4).unwrap();
        a.sync(&bucket, 5).unwrap();
        b.sync(&bucket, 6).unwrap();
        assert_eq!(a.settings.borrow().profiles, b.settings.borrow().profiles);
        assert_eq!(a.settings.borrow().profiles[1], Profile { name: "Theirs".into(), ..server("new", "theirs.test") });
    }

    #[test]
    fn a_second_change_that_got_lost_is_kept_after_a_first_one_that_arrived() {
        for restarts in [false, true] {
            // With an entry from before, and with the first one ever.
            for known in [false, true] {
                let (bucket, a, b) = (bucket(), Computer::new(&["one"]), Computer::new(&[]));
                let restart = || {
                    if restarts {
                        let text = serde_json::to_string(&*a.state.borrow()).unwrap();
                        *a.state.borrow_mut() = serde_json::from_str(&text).unwrap();
                    }
                };
                let change = |text: &str| {
                    let mut settings = a.settings.borrow_mut();
                    settings.profiles[0].name = text.into();
                    put_effort(&mut settings, "birch", text);
                };
                if known {
                    put_effort(&mut a.settings.borrow_mut(), "birch", "old");
                }
                a.sync(&bucket, 1).unwrap();
                b.sync(&bucket, 2).unwrap();
                restart();
                change("X");
                *bucket.lost.lock().unwrap() = Some(Lost::Answer);
                assert!(a.sync(&bucket, 3).is_err());
                restart();
                change("Y");
                *bucket.lost.lock().unwrap() = Some(Lost::Write);
                assert!(a.sync(&bucket, 4).is_err());
                restart();
                b.sync(&bucket, 5).unwrap();
                assert_eq!(b.settings.borrow().profiles[0].name, "X");
                assert_eq!(efforts(&b), pairs(&[("birch", "X")]));
                b.settings.borrow_mut().profiles[0].group = "Work".into();
                put_effort(&mut b.settings.borrow_mut(), "maple", "low");
                b.sync(&bucket, 6).unwrap();
                a.sync(&bucket, 7).unwrap();
                b.sync(&bucket, 8).unwrap();
                for computer in [&a, &b] {
                    let settings = computer.settings.borrow();
                    let one = &settings.profiles[0];
                    assert_eq!((one.name.as_str(), one.group.as_str()), ("Y", "Work"), "restarts {restarts}, known {known}");
                    drop(settings);
                    assert_eq!(efforts(computer), pairs(&[("birch", "Y"), ("maple", "low")]), "restarts {restarts}, known {known}");
                }
            }
        }
    }
}
