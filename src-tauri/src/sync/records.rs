//! Between the app's settings and the records they are synced as.

use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;
use serde_json::{Value, json};
use ts_rs::TS;

use super::format::{Document, Name, Object, changed, is_deleted, name_of, stamp};
use crate::config::{Jump, Profile, Settings, Target};
use crate::theme::{DEFAULT_THEME, Theme};

const SETTINGS: [&str; 20] = [
    "appearance", "theme", "fontFamily", "fontSize", "fontWeight", "fontWeightBold", "linePadding", "ligatures",
    "minimumContrast", "cursorStyle", "cursorBlink", "copyOnSelect", "rightClick", "scrollbackLines", "restoreTabs",
    "tabLayout", "ai.baseUrl", "ai.model", "ai.efforts", "ai.favourites",
];

/// The synced part of the settings, one value for each record.
pub type View = BTreeMap<String, Value>;

pub fn key(kind: &str, id: &str) -> String {
    format!("{kind}/{id}")
}

pub fn name(key: &str) -> Name {
    let (kind, id) = key.split_once('/').unwrap_or((key, ""));
    (kind.into(), id.into())
}

/// A number as anyone would write it: 13.1 and not 13.100000381469727, 13 and not 13.0.
fn plain(value: f32) -> Value {
    if value.fract() == 0.0 { json!(value as i64) } else { json!(value.to_string().parse::<f64>().unwrap_or_default()) }
}

fn tilde(path: &str, home: &Path) -> String {
    match path.strip_prefix(&*home.to_string_lossy()) {
        Some("") => "~".into(),
        Some(rest) if rest.starts_with('/') => format!("~{rest}"),
        _ => path.into(),
    }
}

fn portable(target: &Target, home: &Path) -> Target {
    let mut target = target.clone();
    let files = |files: &mut Vec<String>| files.iter_mut().for_each(|file| *file = tilde(file, home));
    match &mut target {
        Target::Local { program, args, cwd } => {
            *program = tilde(program, home);
            *cwd = tilde(cwd, home);
            for arg in args {
                // A lone ~ would reach the program as it is.
                if Path::new(arg) != home {
                    *arg = tilde(arg, home);
                }
            }
        }
        Target::Ssh { identity_files, jumps, .. } => {
            files(identity_files);
            for jump in jumps {
                if let Jump::Address { identity_files, .. } = jump {
                    files(identity_files);
                }
            }
        }
    }
    target
}

fn without_id(value: impl serde::Serialize) -> Value {
    let mut value = json!(value);
    if let Some(fields) = value.as_object_mut() {
        fields.remove("id");
    }
    value
}

fn field<'a>(settings: &'a Value, name: &str) -> &'a Value {
    match name.split_once('.') {
        Some((group, name)) => &settings[group][name],
        None => &settings[name],
    }
}

pub fn view(settings: &Settings, home: &Path) -> View {
    let mut all = json!(settings);
    all["fontSize"] = plain(settings.font_size);
    all["minimumContrast"] = plain(settings.minimum_contrast);
    let mut view: View =
        SETTINGS.iter().map(|name| (key("setting", name), json!({ "value": field(&all, name) }))).collect();
    for profile in &settings.profiles {
        let portable = Profile { target: portable(&profile.target, home), ..profile.clone() };
        view.insert(key("profile", &profile.id), without_id(portable));
    }
    for theme in &settings.themes {
        view.insert(key("theme", &theme.id), without_id(theme));
    }
    for (action, keys) in &settings.shortcuts {
        view.insert(key("shortcut", action), json!({ "keys": keys }));
    }
    view
}

/// One word that ssh can't take for an option, and no shell in the user's ssh config for a command.
pub fn is_address(text: &str) -> bool {
    !text.starts_with('-') && !text.chars().any(|char| char.is_control() || char.is_whitespace() || "'\"`$;&<>|(){}".contains(char))
}

fn is_text(text: &str) -> bool {
    !text.chars().any(char::is_control)
}

/// The profile in a record, if it passes the checks a typed one would.
fn read_profile(id: &str, value: &Value, home: &Path) -> Option<Profile> {
    let mut value = value.clone();
    let ssh = value["target"]["type"] == "ssh";
    let fields = value.as_object_mut()?;
    fields.insert("id".into(), id.into());
    // A look this version doesn't know is no reason to do without the server.
    if !matches!(fields.get("icon").and_then(Value::as_str), Some("terminal" | "server" | "key" | "monitor")) {
        fields.insert("icon".into(), if ssh { "server" } else { "terminal" }.into());
    }
    let color = fields.get("color").and_then(Value::as_str).unwrap_or_default();
    if !(color.len() == 7 && color.starts_with('#') && color[1..].bytes().all(|digit| digit.is_ascii_hexdigit())) {
        fields.insert("color".into(), "".into());
    }
    let mut profile: Profile = serde_json::from_value(value).ok()?;
    if let Target::Local { args, .. } = &mut profile.target {
        // Unlike the other paths, nothing expands these when the program starts.
        for arg in args.iter_mut().filter(|arg| arg.starts_with("~/")) {
            arg.replace_range(..1, &home.to_string_lossy());
        }
    }
    let files = |files: &[String]| files.iter().all(|file| is_text(file));
    let server = |host: &str, user: &str, port: Option<u16>| !host.is_empty() && is_address(host) && is_address(user) && port != Some(0);
    let valid = match &profile.target {
        Target::Local { program, args, cwd } => is_text(program) && is_text(cwd) && args.iter().all(|arg| !arg.contains('\0')),
        Target::Ssh { host, user, port, identity_files, jumps } => {
            server(host, user, *port)
                && files(identity_files)
                && jumps.iter().all(|jump| match jump {
                    Jump::Profile { .. } => true,
                    Jump::Address { host, user, port, identity_files } => server(host, user, *port) && files(identity_files),
                })
        }
    };
    (valid && !id.is_empty() && is_text(id) && is_text(&profile.name) && is_text(&profile.group)).then_some(profile)
}

/// Whether others may get this. A server with an address that they must refuse stays here.
fn is_sendable(name: &Name, value: &Value) -> bool {
    name.0 != "profile" || read_profile(&name.1, value, Path::new("")).is_some()
}

/// What counts as synced of a view: for what was not sent, still the value from before.
pub fn sent_part(mut view: View, before: Option<&View>) -> View {
    let kept: Vec<String> = view.iter().filter(|(id, value)| !is_sendable(&name(id), value)).map(|(id, _)| id.clone()).collect();
    for id in kept {
        match before.and_then(|before| before.get(&id)) {
            Some(value) => view.insert(id, value.clone()),
            None => view.remove(&id),
        };
    }
    view
}

fn read_theme(id: &str, value: &Value) -> Option<Theme> {
    let mut value = value.clone();
    value.as_object_mut()?.insert("id".into(), id.into());
    let theme: Theme = serde_json::from_value(value).ok()?;
    (!id.is_empty() && id != DEFAULT_THEME && theme.is_usable()).then_some(theme)
}

/// Keys that would stop plain typing are not taken from elsewhere.
fn read_keys(value: &Value) -> Option<Vec<String>> {
    let keys: Vec<String> = serde_json::from_value(value.get("keys")?.clone()).ok()?;
    let starts = |keys: &String| {
        let press = keys.split(' ').next().unwrap_or_default();
        let bare = press.strip_prefix("Shift+").unwrap_or(press);
        let function = bare.strip_prefix('F').is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|digit| digit.is_ascii_digit()));
        is_text(keys)
            && (["Ctrl+", "Alt+", "Meta+"].iter().any(|held| press.contains(held) && !press.ends_with(held))
                || function
                || matches!(bare, "Insert" | "Home" | "End" | "PageUp" | "PageDown"))
    };
    keys.iter().all(starts).then_some(keys)
}

/// Whether this version can use the value for that setting. Limits are applied later.
fn fits(name: &str, value: &Value) -> bool {
    let mut settings = json!(Settings::default());
    put(&mut settings, name, value.clone());
    let text = value.as_str().unwrap_or_default();
    serde_json::from_value::<Settings>(settings).is_ok()
        && match name {
            "fontFamily" => !text.trim().is_empty() && text.chars().count() <= 80 && text.chars().all(|char| char.is_alphanumeric() || " -_.+&".contains(char)),
            "ai.baseUrl" => text.is_empty() || crate::ai::base(text).is_ok(),
            _ => true,
        }
}

fn put(settings: &mut Value, name: &str, value: Value) {
    match name.split_once('.') {
        Some((group, name)) => settings[group][name] = value,
        None => settings[name] = value,
    }
}

/// The settings with what the records say. What this app can't use stays as it was here.
pub fn apply(document: &Document, settings: &Settings, home: &Path) -> Settings {
    let mut all = json!(settings);
    for name in SETTINGS {
        if let Some(value) = document.value("setting", name).and_then(|value| value.get("value"))
            && fits(name, value)
        {
            put(&mut all, name, value.clone());
        }
    }
    let mut next: Settings = serde_json::from_value(all).unwrap_or_else(|_| settings.clone());
    let deleted = |kind: &str, id: &str| document.get(kind, id).is_some_and(is_deleted);
    next.profiles.retain(|profile| !deleted("profile", &profile.id));
    next.themes.retain(|theme| !deleted("theme", &theme.id));
    next.shortcuts.retain(|action, _| !deleted("shortcut", action));
    for ((kind, id), record) in &document.records {
        let Some(value) = record.get("value").filter(|_| !is_deleted(record)) else { continue };
        match kind.as_str() {
            "profile" => {
                let own = next.profiles.iter().find(|own| own.id == *id);
                if own.is_some_and(|own| !is_sendable(&(kind.clone(), id.clone()), &without_id(own))) {
                    continue;
                }
                if let Some(mut profile) = read_profile(id, value, home) {
                    // The same place stays written as the user wrote it here.
                    if let Some(own) = own
                        && portable(&own.target, home) == portable(&profile.target, home)
                    {
                        profile.target = own.target.clone();
                    }
                    replace(&mut next.profiles, profile, |profile| &profile.id);
                }
            }
            "theme" => {
                if let Some(theme) = read_theme(id, value) {
                    replace(&mut next.themes, theme, |theme| &theme.id);
                }
            }
            "shortcut" => {
                if let Some(keys) = read_keys(value) {
                    next.shortcuts.insert(id.clone(), keys);
                }
            }
            _ => {}
        }
    }
    next.sanitize();
    next
}

fn replace<T>(list: &mut Vec<T>, item: T, id: impl Fn(&T) -> &String) {
    match list.iter_mut().find(|own| id(own) == id(&item)) {
        Some(own) => *own = item,
        None => list.push(item),
    }
}

/// `old` with only what differs between the two views. What the views don't show stays.
fn overlay(old: &Value, before: &Value, after: &Value) -> Value {
    match (old, before, after) {
        _ if before == after => old.clone(),
        (Value::Object(old), Value::Object(before), Value::Object(after)) => {
            let mut next = old.clone();
            next.retain(|key, _| after.contains_key(key) || !before.contains_key(key));
            for (key, value) in after {
                let value = match (old.get(key), before.get(key)) {
                    // Another device took it out, and nothing was changed in it here.
                    (None, Some(before)) if before == value => continue,
                    (Some(old), Some(before)) => overlay(old, before, value),
                    // Added on two devices. What only the other one knows of it stays.
                    (Some(old), None) if says(old, value) => old.clone(),
                    (Some(old), None) if old.is_object() && value.is_object() && old.get("type") == value.get("type") => {
                        overlay(old, &json!({}), value)
                    }
                    _ => value.clone(),
                };
                next.insert(key.clone(), value);
            }
            Value::Object(next)
        }
        (Value::Array(old), Value::Array(before), Value::Array(after)) if old.len() == before.len() => {
            let same_length = before.len() == after.len();
            // Another device may have changed the list too, and then the places don't belong together.
            let same = |at: &usize| says(&old[*at], &before[*at]);
            let item = |(index, value): (usize, &Value)| match before.iter().position(|item| item == value) {
                Some(at) if same(&at) => old[at].clone(),
                None if same_length && same(&index) => overlay(&old[index], &before[index], value),
                _ => value.clone(),
            };
            after.iter().enumerate().map(item).collect()
        }
        _ => after.clone(),
    }
}

/// Whether a record's value already says all of this.
pub fn says(value: &Value, wanted: &Value) -> bool {
    match (value, wanted) {
        (Value::Object(value), Value::Object(wanted)) => {
            wanted.iter().all(|(key, wanted)| value.get(key).is_some_and(|value| says(value, wanted)))
        }
        (Value::Array(value), Value::Array(wanted)) => {
            value.len() == wanted.len() && value.iter().zip(wanted).all(|(value, wanted)| says(value, wanted))
        }
        (Value::Number(value), Value::Number(wanted)) => value.as_f64() == wanted.as_f64(),
        _ => value == wanted,
    }
}

/// What the last sync left behind, to find what changed here since.
pub struct Before<'a> {
    pub document: &'a Document,
    /// What the app showed of it. A value it had to adjust is in here as adjusted.
    pub applied: &'a View,
    /// The same for a sync that may have been cut off while it was saved.
    pub applying: Option<&'a View>,
}

pub struct Changes<'a> {
    /// The bucket's document, unless it is still the one of the last sync.
    pub bucket: Option<&'a Document>,
    /// None when this device joins.
    pub before: Option<Before<'a>>,
    pub now: i64,
    pub by: &'a str,
}

impl Changes<'_> {
    /// The records for what changed here. `resolve` finds where an ssh profile really leads.
    pub fn find(&self, view: &View, defaults: &View, resolve: impl Fn(&str) -> Value) -> Vec<Object> {
        let mut found = Vec::new();
        let empty = View::new();
        let applied = self.before.as_ref().map_or(&empty, |before| before.applied);
        for id in view.keys().chain(applied.keys().filter(|id| !view.contains_key(*id))) {
            let (here, was) = (view.get(id), applied.get(id));
            let name = name(id);
            if here.is_some_and(|here| !is_sendable(&name, here)) {
                continue;
            }
            let in_bucket = self.bucket.and_then(|bucket| bucket.records.get(&name));
            let last = self.before.as_ref().and_then(|before| before.document.records.get(&name));
            let now = self.after(in_bucket, last);
            // A setting nobody synced yet, perhaps because this version is the first to have it, joins too.
            let known = self.before.as_ref().filter(|_| name.0 != "setting" || was.is_some());
            let Some(before) = known else {
                let last = in_bucket.or(last);
                let live = last.is_some_and(|record| !is_deleted(record));
                if live || (name.0 == "setting" && here == defaults.get(id)) {
                    continue;
                }
                if let Some(here) = here {
                    let value = with_way(here.clone(), &name, None, &resolve);
                    found.push(changed(last, &name, Some(value), now, self.by));
                }
                continue;
            };
            let cut_off = before.applying.is_some_and(|applying| applying.get(id) == here);
            if here == was || cut_off {
                continue;
            }
            let newer = in_bucket.filter(|record| last.is_none_or(|last| stamp(record) >= stamp(last)));
            // What another device changed in it meanwhile stays, beside what changed here.
            let base = newer.filter(|record| !is_deleted(record)).or(last);
            let value = here.map(|here| {
                let old = base.and_then(|record| record.get("value"));
                let mut next = old.map_or_else(|| here.clone(), |old| overlay(old, was.unwrap_or(&json!({})), here));
                let targets = was.map(|was| (&was["target"], &here["target"]));
                if let Some((was, here)) = targets
                    && was != here
                {
                    // Half of each would be a server that nobody entered.
                    if old.is_some_and(|old| old["target"]["type"] != here["type"]) {
                        next["target"] = here.clone();
                    } else if let (Some(target), Some(here)) = (next["target"].as_object_mut(), here.as_object()) {
                        for (field, value) in here {
                            if !target.get(field).is_some_and(|own| says(own, value)) {
                                target.insert(field.clone(), value.clone());
                            }
                        }
                    }
                }
                (next, targets)
            });
            // Another device made the same change.
            let there = newer.is_some_and(|record| match (&value, record.get("value")) {
                (Some((next, _)), Some(there)) => !is_deleted(record) && says(there, next) && says(next, there),
                (None, _) => is_deleted(record),
                _ => false,
            });
            if there {
                continue;
            }
            let value = value.map(|(next, targets)| with_way(next, &name, targets, &resolve));
            found.push(changed(base, &name, value, now, self.by));
        }
        self.renew_ways(view, applied, &mut found, &resolve);
        found
    }

    /// Later than all that was seen of a record, whichever of them its value is based on.
    fn after(&self, in_bucket: Option<&Object>, last: Option<&Object>) -> i64 {
        let seen = in_bucket.into_iter().chain(last).map(|record| stamp(record).0).max();
        seen.map_or(self.now, |seen| self.now.max(seen.saturating_add(1)))
    }

    /// Profiles that go through one whose target was changed here lead another way now.
    fn renew_ways(&self, view: &View, applied: &View, found: &mut Vec<Object>, resolve: impl Fn(&str) -> Value) {
        let Some(before) = &self.before else { return };
        let same_target = |id: &str| Some(applied.get(id)?["target"] == view.get(id)?["target"]);
        let moved: BTreeSet<String> = found
            .iter()
            .map(name_of)
            .filter(|name| name.0 == "profile" && same_target(&key(&name.0, &name.1)) == Some(false))
            .map(|name| name.1)
            .collect();
        if moved.is_empty() {
            return;
        }
        for id in view.keys().filter(|id| same_target(id) == Some(true)) {
            let name = name(id);
            if name.0 != "profile" || !leads_through(view, &name.1, &moved, &mut BTreeSet::new()) {
                continue;
            }
            let last = before.document.records.get(&name);
            let in_bucket = self.bucket.and_then(|bucket| bucket.records.get(&name));
            let Some(newer) = last.into_iter().chain(in_bucket).max_by_key(|record| stamp(record)) else { continue };
            let target = |record: Option<&Object>| record.and_then(|record| record.get("value")).map(|value| value["target"].clone());
            // Another device knows a newer way.
            if !is_deleted(newer) && target(Some(newer)) != target(last) {
                continue;
            }
            if let Some(value) = found.iter_mut().find(|record| name_of(record) == name).and_then(|record| record.get_mut("value")) {
                renew(value, resolve(&name.1));
                continue;
            }
            let Some(old) = newer.get("value").filter(|value| value.is_object() && !is_deleted(newer)) else { continue };
            let mut value = old.clone();
            renew(&mut value, resolve(&name.1));
            if value != *old {
                found.push(changed(Some(newer), &name, Some(value), self.after(in_bucket, last), self.by));
            }
        }
        found.sort_by_key(name_of);
    }
}

fn leads_through(view: &View, id: &str, moved: &BTreeSet<String>, seen: &mut BTreeSet<String>) -> bool {
    let jumps = view.get(&key("profile", id)).and_then(|value| value["target"]["jumps"].as_array());
    jumps.into_iter().flatten().filter(|jump| jump["type"] == "profile").filter_map(|jump| jump["id"].as_str()).any(|jump| {
        moved.contains(jump) || (seen.insert(jump.into()) && leads_through(view, jump, moved, seen))
    })
}

/// Puts a new way in a profile's value. Fields of the old one that this version doesn't know stay.
fn renew(value: &mut Value, mut way: Value) {
    if let (Some(old), Some(way)) = (value["resolved"].as_object(), way.as_object_mut()) {
        for (field, value) in old.iter().filter(|(field, _)| !["host", "user", "port", "keys", "jumps"].contains(&field.as_str())) {
            way.insert(field.clone(), value.clone());
        }
    }
    value["resolved"] = way;
}

/// A profile gets a new `resolved` when its target is new.
fn with_way(mut value: Value, name: &Name, targets: Option<(&Value, &Value)>, resolve: impl Fn(&str) -> Value) -> Value {
    if name.0 == "profile" && targets.is_none_or(|(was, now)| was != now) {
        renew(&mut value, resolve(&name.1));
    }
    value
}

/// What the first sync would do, in numbers.
#[derive(Debug, Default, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts", rename = "SyncPreview")]
pub struct Preview {
    /// Profiles.
    pub arriving: usize,
    pub leaving: usize,
    pub replaced: usize,
    pub same: usize,
    /// Settings, themes and shortcuts that the bucket has another value for.
    pub settings: usize,
}

/// What joining would do.
pub fn preview(document: &Document, settings: &Settings, home: &Path) -> Preview {
    let (before, after) = (view(settings, home), view(&apply(document, settings, home), home));
    let mut preview = Preview::default();
    for (id, value) in &after {
        let name = name(id);
        let live = document.records.get(&name).is_some_and(|record| !is_deleted(record));
        match (before.get(id), name.0 == "profile") {
            (None, true) => preview.arriving += 1,
            (Some(_), true) if !live => preview.leaving += 1,
            (Some(own), true) if own == value => preview.same += 1,
            (Some(_), true) => preview.replaced += 1,
            (Some(own), false) if own != value => preview.settings += 1,
            _ => {}
        }
    }
    // A deleted record deletes nothing on a device that joins.
    preview.leaving += before.keys().filter(|id| id.starts_with("profile/") && !after.contains_key(*id)).count();
    preview
}

/// `onto` with what someone changed from `before` to `after`, so neither side undoes the other.
/// Where both changed the same thing, `after` stays.
pub fn rebase(onto: &Settings, before: &Settings, after: &Settings) -> Settings {
    fn values(onto: &Value, before: &Value, after: &Value, deep: bool) -> Value {
        if before == after {
            return onto.clone();
        }
        // Nothing else happened meanwhile, so this is taken as it is, also in its order.
        if onto == before {
            return after.clone();
        }
        if let (Some(onto), Some(before), Some(after)) = (onto.as_object(), before.as_object(), after.as_object()) {
            let mut next = onto.clone();
            next.retain(|key, _| after.contains_key(key) || !before.contains_key(key));
            for (key, value) in after {
                let was = before.get(key);
                if was == Some(value) {
                    continue;
                }
                let value = match (onto.get(key), was) {
                    (Some(onto), Some(was)) if deep => values(onto, was, value, deep),
                    _ => value.clone(),
                };
                next.insert(key.clone(), value);
            }
            return Value::Object(next);
        }
        if let (Some(onto), Some(before), Some(after)) = (listed(onto), listed(before), listed(after)) {
            let find = |list: &[(&str, &Value)], id: &str| list.iter().find(|item| item.0 == id).map(|item| item.1.clone());
            let mut next: Vec<Value> = Vec::new();
            for (id, value) in &onto {
                match (find(&before, id), find(&after, id)) {
                    (Some(_), None) => {}
                    // The fields of one item, such as a server's target, are not mixed any further.
                    (Some(was), Some(now)) => next.push(values(value, &was, &now, false)),
                    (None, Some(now)) => next.push(now),
                    (None, None) => next.push((*value).clone()),
                }
            }
            for (id, value) in &after {
                if find(&onto, id).is_none() && find(&before, id).as_ref() != Some(*value) {
                    next.push((*value).clone());
                }
            }
            return Value::Array(next);
        }
        after.clone()
    }
    fn listed(value: &Value) -> Option<Vec<(&str, &Value)>> {
        value.as_array()?.iter().map(|item| Some((item.get("id")?.as_str()?, item))).collect()
    }
    let next = values(&json!(onto), &json!(before), &json!(after), true);
    serde_json::from_value(next).unwrap_or_else(|_| after.clone())
}

#[cfg(test)]
pub mod tests {
    use super::super::format::tests::vectors;
    use super::*;

    const HOME: &str = "/home/someone";

    pub fn server(id: &str, host: &str) -> Profile {
        let value = json!({
            "name": id, "group": "", "icon": "server", "color": "", "fixedTitle": false,
            "target": { "type": "ssh", "host": host, "user": "", "port": null, "identityFiles": [], "jumps": [] },
        });
        read_profile(id, &value, home()).unwrap()
    }

    fn home() -> &'static Path {
        Path::new(HOME)
    }

    fn sample() -> Document {
        Document::read(&vectors()["objects"][0]["document"]).unwrap()
    }

    fn changes(document: &Document, was: &Settings, now: &Settings) -> Vec<Object> {
        let applied = view(was, home());
        let before = Before { document, applied: &applied, applying: None };
        Changes { bucket: None, before: Some(before), now: 5, by: "me" }
            .find(&view(now, home()), &view(&Settings::default(), home()), |_| json!("new way"))
    }

    #[test]
    fn records_become_settings_and_nothing_counts_as_changed() {
        let document = sample();
        let settings = apply(&document, &Settings::default(), home());
        assert_eq!(settings.profiles.len(), 3);
        assert_eq!(settings.font_size, 13.1);
        assert_eq!(settings.shortcuts["newTab"], ["Ctrl+T"]);
        assert_eq!(view(&settings, home())["setting/fontSize"], json!({ "value": 13.1 }));
        assert!(changes(&document, &settings, &settings).is_empty());
        assert_eq!(apply(&document, &settings, home()), settings);
    }

    #[test]
    fn a_change_keeps_everything_the_app_does_not_know() {
        let document = sample();
        let was = apply(&document, &Settings::default(), home());
        let mut now = was.clone();
        now.profiles.iter_mut().find(|profile| profile.id == "custom:web:2").unwrap().name = "Renamed".into();
        let found = changes(&document, &was, &now);
        assert_eq!(found.len(), 1);
        let mut expected = document.value("profile", "custom:web:2").unwrap().clone();
        expected["name"] = "Renamed".into();
        assert_eq!(found[0]["value"], expected);
        assert_eq!(stamp(&found[0]), (1_798_373_462_001, "me"));
    }

    #[test]
    fn only_another_target_gets_another_way() {
        let mut document = sample();
        let record = document.records.get_mut(&("profile".into(), "custom:web:2".into())).unwrap();
        record["value"]["target"]["fromLater"] = json!(1);
        record["value"]["target"]["jumps"][0]["fromLater"] = json!(2);
        let was = apply(&document, &Settings::default(), home());
        let mut now = was.clone();
        let web = now.profiles.iter_mut().find(|profile| profile.id == "custom:web:2").unwrap();
        let Target::Ssh { port, .. } = &mut web.target else { unreachable!() };
        *port = Some(2022);
        let value = &changes(&document, &was, &now)[0]["value"];
        assert_eq!(value["resolved"], "new way");
        assert_eq!(value["target"]["port"], 2022);
        assert_eq!((&value["target"]["fromLater"], &value["target"]["jumps"][0]["fromLater"]), (&json!(1), &json!(2)));
        assert_eq!(value["aFieldFromLater"], json!({ "kept": true }));
    }

    #[test]
    fn an_adjusted_value_is_no_change_and_an_unusable_one_is_kept() {
        let record = |kind: &str, id: &str, value: Value| json!({ "type": kind, "id": id, "at": 1, "by": "x", "value": value });
        let document = Document::read(&json!({ "version": 1, "records": [
            record("setting", "fontSize", json!({ "value": 400 })),
            record("setting", "fontWeight", json!({ "value": "heavy" })),
            record("setting", "fromLater", json!({ "value": 1 })),
            record("setting", "theme", json!({ "value": "not here yet" })),
            record("theme", "default", json!({})),
            record("shortcut", "newTab", json!({ "keys": ["a"] })),
            record("profile", "odd", json!({ "name": "Odd", "target": { "type": "carrier-pigeon" } })),
        ] })).unwrap();
        let settings = apply(&document, &Settings::default(), home());
        assert_eq!((settings.font_size, settings.font_weight), (48.0, 500));
        assert_eq!(settings.theme, DEFAULT_THEME);
        assert!(settings.profiles.is_empty() && settings.themes.is_empty() && settings.shortcuts.is_empty());
        assert!(changes(&document, &settings, &settings).is_empty());
        let smaller = Settings { font_size: 20.0, ..settings.clone() };
        let found = changes(&document, &settings, &smaller);
        assert_eq!((found.len(), &found[0]["value"]), (1, &json!({ "value": 20 })));
    }

    #[test]
    fn hosts_and_users_that_could_be_options_are_not_used() {
        for (host, user) in [("-oProxyCommand=x", ""), ("a b", ""), ("a\nb", ""), ("", ""), ("a", "-l"), ("a", "b c"), ("$(x)", ""), ("a;b", ""), ("a", "`x`")] {
            let mut value = without_id(server("a", "a.test"));
            value["target"]["host"] = host.into();
            value["target"]["user"] = user.into();
            assert!(read_profile("a", &value, home()).is_none(), "{host:?} {user:?}");
            let mut value = without_id(server("a", "a.test"));
            value["target"]["jumps"] = json!([{ "type": "address", "host": host, "user": user, "port": null }]);
            assert!(read_profile("a", &value, home()).is_none(), "{host:?} {user:?} as a jump host");
        }
        let mut value = without_id(server("a", "a.test"));
        value["icon"] = "rocket".into();
        value["color"] = "url(x)".into();
        assert_eq!(read_profile("a", &value, home()).unwrap(), server("a", "a.test"));
    }

    #[test]
    fn paths_in_the_home_folder_are_written_without_it() {
        let target = Target::Local {
            program: format!("{HOME}/bin/x"),
            args: vec![format!("{HOME}/notes"), HOME.into(), "/home/someone-else/a".into()],
            cwd: HOME.into(),
        };
        let expected = Target::Local {
            program: "~/bin/x".into(),
            args: vec!["~/notes".into(), HOME.into(), "/home/someone-else/a".into()],
            cwd: "~".into(),
        };
        assert_eq!(portable(&target, home()), expected);
        assert_eq!(tilde(&format!("{HOME}/a/"), home()), "~/a/");
        // On another computer they lead to its own home, and here everything stays as it was typed.
        let profile = Profile { target, ..server("a", "a.test") };
        let settings = Settings { profiles: vec![profile], ..Settings::default() };
        let value = view(&settings, home())["profile/a"].clone();
        let there = read_profile("a", &value, Path::new("/home/other")).unwrap();
        let Target::Local { args, .. } = there.target else { unreachable!() };
        assert_eq!(args[0], "/home/other/notes");
        let record = json!({ "type": "profile", "id": "a", "at": 1, "by": "x", "value": value });
        let document = Document::read(&json!({ "version": 1, "records": [record] })).unwrap();
        assert_eq!(apply(&document, &settings, home()), settings);
    }

    #[test]
    fn deleting_and_resetting_delete_the_record() {
        let document = sample();
        let was = apply(&document, &Settings::default(), home());
        let mut now = was.clone();
        now.profiles.retain(|profile| profile.id != "local-notes");
        now.shortcuts.clear();
        now.font_size = 13.0;
        let found = changes(&document, &was, &now);
        let deleted: Vec<_> = found.iter().filter(|record| is_deleted(record)).map(|record| record["id"].as_str().unwrap()).collect();
        assert_eq!(deleted, ["local-notes", "newTab"]);
        // Back to the default is a change like any other.
        assert!(found.iter().any(|record| record["id"] == "fontSize" && record["value"] == json!({ "value": 13 })));
    }

    #[test]
    fn joining_adds_what_is_only_here_and_lets_the_bucket_win() {
        let document = sample();
        let mut settings = Settings { font_size: 20.0, line_padding: 7, ..Settings::default() };
        settings.profiles = vec![server("custom:gate:1", "mine.test"), server("gone", "back.test"), server("new", "new.test")];
        let join = Changes { bucket: Some(&document), before: None, now: 5, by: "me" };
        let found = join.find(&view(&settings, home()), &view(&Settings::default(), home()), |_| Value::Null);
        let ids: Vec<_> = found.iter().map(|record| record["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["gone", "new", "linePadding"]);
        assert_eq!(found[0]["at"], 1_798_373_462_002_i64, "later than the deletion");
        let preview = preview(&document, &settings, home());
        assert_eq!(preview, Preview { arriving: 2, leaving: 2, replaced: 1, same: 0, settings: 1 });
    }

    #[test]
    fn a_setting_that_is_new_in_this_version_takes_the_buckets_value() {
        let document = sample();
        let was = apply(&document, &Settings::default(), home());
        let mut applied = view(&was, home());
        applied.remove("setting/fontSize");
        let before = Before { document: &document, applied: &applied, applying: None };
        let changes = Changes { bucket: None, before: Some(before), now: 5, by: "me" };
        let here = view(&Settings { font_size: 13.0, ..was }, home());
        assert!(changes.find(&here, &view(&Settings::default(), home()), |_| Value::Null).is_empty());
    }

    #[test]
    fn both_sides_of_a_race_are_kept() {
        let before = Settings { profiles: vec![server("a", "a.test"), server("b", "b.test")], ..Settings::default() };
        let mut arrived = before.clone();
        arrived.font_size = 20.0;
        arrived.profiles[0].group = "Work".into();
        arrived.profiles.push(server("c", "c.test"));
        arrived.shortcuts.insert("find".into(), vec!["Ctrl+F".into()]);
        let mut user = before.clone();
        user.line_padding = 9;
        user.profiles[0].name = "Mine".into();
        user.profiles.remove(1);
        user.profiles.push(server("d", "d.test"));
        user.shortcuts.insert("newTab".into(), vec!["Ctrl+T".into()]);
        for next in [rebase(&arrived, &before, &user), rebase(&user, &before, &arrived)] {
            assert_eq!((next.font_size, next.line_padding, next.shortcuts.len()), (20.0, 9, 2));
            let mut ids: Vec<_> = next.profiles.iter().map(|profile| profile.id.as_str()).collect();
            ids.sort_unstable();
            assert_eq!(ids, ["a", "c", "d"]);
            assert_eq!((next.profiles[0].name.as_str(), next.profiles[0].group.as_str()), ("Mine", "Work"));
        }
        assert_eq!(rebase(&before, &before, &user), user);
        // Undoing one's own change is a change too.
        assert_eq!(rebase(&user, &user, &before), before);
        // Someone edited what was deleted elsewhere meanwhile: the edit brings it back.
        let gone = Settings { profiles: vec![], ..before.clone() };
        assert_eq!(rebase(&gone, &before, &user).profiles.iter().filter(|profile| profile.name == "Mine").count(), 1);
    }

    #[test]
    fn a_profile_added_on_two_devices_keeps_what_only_one_knows() {
        let there = json!({ "name": "A", "target": { "type": "ssh", "host": "a", "later": 1, "jumps": [{ "host": "j", "later": 2 }] } });
        let here = json!({ "name": "B", "target": { "type": "ssh", "host": "b", "jumps": [{ "host": "j" }] } });
        let both = json!({ "name": "B", "target": { "type": "ssh", "host": "b", "later": 1, "jumps": [{ "host": "j", "later": 2 }] } });
        assert_eq!(overlay(&there, &json!({}), &here), both);
        let local = json!({ "target": { "type": "local", "program": "sh" } });
        assert_eq!(overlay(&there, &json!({}), &local)["target"], local["target"]);
    }

    #[test]
    fn changes_match_the_vectors() {
        let cases = vectors()["changes"].as_array().unwrap().clone();
        assert_eq!(cases.len(), 13);
        for mut case in cases {
            let title = case["name"].as_str().unwrap().to_string();
            let (last, here) = (&case["last"]["value"], &case["here"]);
            // Here a way only changes by itself when a profile on it does, so the jump host is one.
            let moved = !here.is_null() && here["target"] == last["target"] && here["resolved"] != last["resolved"];
            if moved {
                for place in ["/last/value", "/bucket/value", "/here", "/result/value"] {
                    case.pointer_mut(place).unwrap()["target"]["jumps"] = json!([{ "type": "profile", "id": "gate" }]);
                }
            }
            let shown = |value: &Value| {
                let mut value = value.clone();
                value.as_object_mut().unwrap().remove("resolved");
                value
            };
            let mut records = vec![case["last"].clone()];
            let mut bucket = vec![case["bucket"].clone()];
            let (mut was, mut view) = (View::new(), View::new());
            was.insert("profile/web".into(), shown(&case["last"]["value"]));
            if !case["here"].is_null() {
                view.insert("profile/web".into(), shown(&case["here"]));
            }
            if moved {
                let gate = |host: &str| without_id(server("gate", host));
                let record = json!({ "type": "profile", "id": "gate", "at": 1, "by": "x", "value": gate("gate.example.com") });
                records.push(record.clone());
                bucket.push(record);
                was.insert("profile/gate".into(), gate("gate.example.com"));
                view.insert("profile/gate".into(), gate("gate2.example.com"));
            }
            let read = |records: Vec<Value>| Document::read(&json!({ "version": 1, "records": records })).unwrap();
            let (document, bucket) = (read(records), read(bucket));
            let before = Before { document: &document, applied: &was, applying: None };
            let changes = Changes { bucket: Some(&bucket), before: Some(before), now: case["now"].as_i64().unwrap(), by: case["by"].as_str().unwrap() };
            let found = changes.find(&view, &View::new(), |_| case["here"]["resolved"].clone());
            let mut merged = bucket.clone();
            merged.merge(document.records.values().cloned());
            merged.merge(found);
            assert_eq!(json!(merged.get("profile", "web").unwrap()), case["result"], "{title}");
        }
    }

    #[test]
    fn a_way_is_only_renewed_for_profiles_that_are_still_there() {
        let through = |id: &str, jump: &str| {
            let mut value = without_id(server(id, id));
            value["target"]["jumps"] = json!([{ "type": "profile", "id": jump }]);
            value
        };
        let record = |id: &str, value: &Value| json!({ "type": "profile", "id": id, "at": 1, "by": "x", "value": value });
        let mut with_more = through("far", "near");
        with_more["resolved"] = json!({ "host": "far", "later": 1, "jumps": [] });
        let read = |records: Value| Document::read(&json!({ "version": 1, "records": records })).unwrap();
        let gate = without_id(server("gate", "old"));
        let (near, gone) = (through("near", "gate"), through("gone", "gate"));
        let document = read(json!([record("gate", &gate), record("near", &near), record("far", &with_more), record("gone", &gone)]));
        let deleted = json!({ "type": "profile", "id": "gone", "at": 2, "by": "y", "deleted": true });
        let bucket = read(json!([record("gate", &gate), record("near", &near), record("far", &with_more), deleted]));
        let was: View = [("gate", gate), ("near", near), ("far", through("far", "near")), ("gone", gone)].into_iter().map(|(id, value)| (key("profile", id), value)).collect();
        let mut here = was.clone();
        here.insert("profile/gate".into(), without_id(server("gate", "new")));
        let before = Before { document: &document, applied: &was, applying: None };
        let changes = Changes { bucket: Some(&bucket), before: Some(before), now: 5, by: "me" };
        let found = changes.find(&here, &View::new(), |_| json!({ "host": "h", "jumps": [{ "host": "new" }] }));
        let ids: Vec<_> = found.iter().map(|record| record["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["far", "gate", "near"], "what was deleted elsewhere stays deleted");
        assert_eq!(found[0]["value"]["resolved"], json!({ "host": "h", "later": 1, "jumps": [{ "host": "new" }] }));
        assert_eq!(found[0]["value"]["target"], with_more["target"]);
    }

    #[test]
    fn an_address_that_must_not_be_written_stays_here() {
        let settings = Settings { profiles: vec![Profile { target: Target::Ssh { host: "a;b".into(), user: String::new(), port: None, identity_files: vec![], jumps: vec![] }, ..server("a", "a.test") }], ..Settings::default() };
        let join = Changes { bucket: None, before: None, now: 5, by: "me" };
        assert!(join.find(&view(&settings, home()), &view(&Settings::default(), home()), |_| Value::Null).is_empty());
        let was = Settings { profiles: vec![server("a", "a.test")], ..Settings::default() };
        let record = json!({ "type": "profile", "id": "a", "at": 1, "by": "x", "value": view(&was, home())["profile/a"] });
        let document = Document::read(&json!({ "version": 1, "records": [record] })).unwrap();
        assert!(changes(&document, &was, &settings).is_empty());
        assert_eq!(apply(&document, &settings, home()), settings);
    }

    #[test]
    fn a_way_is_not_put_in_a_value_of_another_shape() {
        let gate = without_id(server("gate", "old"));
        let mut web = without_id(server("web", "web"));
        web["target"]["jumps"] = json!([{ "type": "profile", "id": "gate" }]);
        for odd in [json!("odd"), json!(1), json!([1]), Value::Null] {
            let record = |id: &str, value: &Value| json!({ "type": "profile", "id": id, "at": 1, "by": "x", "value": value });
            let document = Document::read(&json!({ "version": 1, "records": [record("gate", &gate), record("web", &odd)] })).unwrap();
            let was: View = [("gate", gate.clone()), ("web", web.clone())].into_iter().map(|(id, value)| (key("profile", id), value)).collect();
            let mut here = was.clone();
            here.insert("profile/gate".into(), without_id(server("gate", "new")));
            let before = Before { document: &document, applied: &was, applying: None };
            let found = Changes { bucket: Some(&document), before: Some(before), now: 5, by: "me" }.find(&here, &View::new(), |_| json!({}));
            let ids: Vec<_> = found.iter().map(|record| record["id"].as_str().unwrap()).collect();
            assert_eq!(ids, ["gate"], "{odd}");
        }
    }
}
