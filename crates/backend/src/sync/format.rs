//! The encrypted format of docs/sync.md: the vault file, the objects and their documents.

use std::collections::BTreeMap;

use argon2::{Algorithm, Argon2, Params, Version};
use aws_lc_rs::aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey};
use aws_lc_rs::{digest, hkdf, rand};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

use super::Code;

pub const MAX_HEADER: usize = 16 << 10;
pub const MAX_OBJECT: usize = 4 << 20;
const FORMAT: &str = "terminal-sync";
const VERSION: u64 = 1;
const MAGIC: &[u8] = b"TSYN";
const HEAD: usize = 50;
const TAG: usize = 16;
const BLOCK: usize = 4096;
const LETTERS: &[u8; 32] = b"0123456789abcdefghjkmnpqrstvwxyz";
pub const SHORTEST_PASSPHRASE: usize = 12;

pub type Key = Zeroizing<[u8; 32]>;
pub type Object = Map<String, Value>;
/// The type and id that name a record.
pub type Name = (String, String);

pub fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    // Without the system's random numbers nothing here is safe, so there is no going on.
    rand::fill(&mut bytes).expect("the system has no random numbers");
    bytes
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex(digest::digest(&digest::SHA256, bytes).as_ref())
}

pub fn is_hex_id(text: &str) -> bool {
    text.len() == 32 && text.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn unhex(text: &str) -> Option<[u8; 16]> {
    let mut bytes = [0; 16];
    if !is_hex_id(text) {
        return None;
    }
    for (index, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[index * 2..index * 2 + 2], 16).ok()?;
    }
    Some(bytes)
}

fn unbase64<const N: usize>(text: &str) -> Result<[u8; N], Code> {
    STANDARD.decode(text).ok().and_then(|bytes| bytes.try_into().ok()).ok_or(Code::Damaged)
}

pub fn normalized(passphrase: &str) -> Zeroizing<String> {
    Zeroizing::new(passphrase.trim_matches([' ', '\t', '\r', '\n']).nfkc().collect())
}

pub fn made_passphrase() -> String {
    let letters = random::<25>().map(|byte| char::from(LETTERS[usize::from(byte % 32)]));
    let groups: Vec<String> = letters.chunks(5).map(|group| group.iter().collect()).collect();
    groups.join("-")
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Kdf {
    name: String,
    version: u32,
    #[serde(rename = "memoryKiB")]
    memory: u32,
    iterations: u32,
    lanes: u32,
    salt: String,
}

#[derive(Clone, Deserialize, Serialize)]
struct Wrapped {
    nonce: String,
    key: String,
}

/// `vault.json`. It isn't secret.
#[derive(Clone, Deserialize, Serialize)]
pub struct Header {
    format: String,
    version: u64,
    pub vault: String,
    kdf: Kdf,
    wrapped: Wrapped,
}

impl Header {
    pub fn read(bytes: &[u8]) -> Result<Self, Code> {
        if bytes.len() > MAX_HEADER {
            return Err(Code::Damaged);
        }
        let value: Value = serde_json::from_slice(bytes).map_err(|_| Code::Damaged)?;
        if value.get("format").and_then(Value::as_str) != Some(FORMAT) {
            return Err(Code::Damaged);
        }
        check_version(&value)?;
        let header: Self = serde_json::from_value(value).map_err(|_| Code::Damaged)?;
        let Kdf { name, version, memory, iterations, lanes, salt } = &header.kdf;
        let allowed = name == "argon2id"
            && *version == 19
            && (65_536..=262_144).contains(memory)
            && (3..=10).contains(iterations)
            && (1..=4).contains(lanes)
            && is_hex_id(&header.vault);
        if !allowed {
            return Err(Code::Damaged);
        }
        unbase64::<16>(salt)?;
        unbase64::<NONCE_LEN>(&header.wrapped.nonce)?;
        unbase64::<48>(&header.wrapped.key)?;
        Ok(header)
    }

    pub fn write(&self) -> Vec<u8> {
        serde_json::to_vec_pretty(self).expect("a header is always JSON")
    }

    /// A header for this vault key. A new passphrase for the same vault is made the same way.
    pub fn wrap(vault: &str, key: &Key, passphrase: &str) -> Result<Self, Code> {
        Self::wrap_with(vault, key, passphrase, random(), random())
    }

    fn wrap_with(vault: &str, key: &Key, passphrase: &str, salt: [u8; 16], nonce: [u8; 12]) -> Result<Self, Code> {
        let kdf = Kdf {
            name: "argon2id".into(),
            version: 19,
            memory: 65_536,
            iterations: 3,
            lanes: 4,
            salt: STANDARD.encode(salt),
        };
        let wrapped = Wrapped { nonce: STANDARD.encode(nonce), key: String::new() };
        let mut header = Self { format: FORMAT.into(), version: VERSION, vault: vault.into(), kdf, wrapped };
        let mut sealed = key.to_vec();
        cipher(&*header.wrapping_key(passphrase)?)
            .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(header.wrap_data()), &mut sealed)
            .map_err(|_| Code::Failed)?;
        header.wrapped.key = STANDARD.encode(sealed);
        Ok(header)
    }

    fn wrap_data(&self) -> String {
        let Kdf { memory, iterations, lanes, .. } = self.kdf;
        format!("terminal-sync/1/wrap|{}|argon2id|19|{memory}|{iterations}|{lanes}", self.vault)
    }

    fn wrapping_key(&self, passphrase: &str) -> Result<Key, Code> {
        let Kdf { memory, iterations, lanes, salt, .. } = &self.kdf;
        let params = Params::new(*memory, *iterations, *lanes, Some(32)).map_err(|_| Code::Damaged)?;
        let mut key = Key::default();
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
            .hash_password_into(normalized(passphrase).as_bytes(), &unbase64::<16>(salt)?, &mut *key)
            .map_err(|_| Code::Failed)?;
        Ok(key)
    }

    pub fn open(&self, passphrase: &str) -> Result<Key, Code> {
        let mut sealed = Zeroizing::new(unbase64::<48>(&self.wrapped.key)?);
        let nonce = Nonce::assume_unique_for_key(unbase64(&self.wrapped.nonce)?);
        let opened = cipher(&*self.wrapping_key(passphrase)?)
            .open_in_place(nonce, Aad::from(self.wrap_data()), &mut *sealed)
            .map_err(|_| Code::WrongPassphrase)?;
        let mut key = Key::default();
        key.copy_from_slice(opened);
        Ok(key)
    }
}

fn check_version(value: &Value) -> Result<(), Code> {
    match value.get("version").and_then(Value::as_u64) {
        Some(VERSION) => Ok(()),
        Some(newer) if newer > VERSION => Err(Code::NewerVersion),
        _ => Err(Code::Damaged),
    }
}

fn cipher(key: &[u8; 32]) -> LessSafeKey {
    LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).expect("the key has the right length"))
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Kind {
    Data = 1,
    Keys = 2,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Data => "data",
            Self::Keys => "keys",
        }
    }
}

fn object_key(vault_key: &Key, salt: &[u8], kind: Kind) -> Key {
    let info = format!("terminal-sync/1/{}", kind.name());
    let mut key = Key::default();
    let made = hkdf::Salt::new(hkdf::HKDF_SHA256, salt).extract(&**vault_key);
    let info = [info.as_bytes()];
    let output = made.expand(&info, hkdf::HKDF_SHA256).expect("32 bytes are allowed");
    output.fill(&mut *key).expect("the key has the right length");
    key
}

fn additional(head: &[u8], vault: &str) -> Result<Vec<u8>, Code> {
    Ok([head, &unhex(vault).ok_or(Code::Damaged)?].concat())
}

pub fn seal(document: &Document, vault: &str, key: &Key, kind: Kind) -> Result<Vec<u8>, Code> {
    seal_with(document, vault, key, kind, random(), random())
}

fn seal_with(document: &Document, vault: &str, key: &Key, kind: Kind, salt: [u8; 32], nonce: [u8; 12]) -> Result<Vec<u8>, Code> {
    let mut plain = Zeroizing::new(serde_json::to_vec(&document.to_value()).map_err(|_| Code::Failed)?);
    let padded = plain.len().next_multiple_of(BLOCK);
    if HEAD + padded + TAG > MAX_OBJECT {
        return Err(Code::TooLarge);
    }
    plain.resize(padded, b' ');
    let mut sealed = [MAGIC, &[VERSION as u8, kind as u8], &salt, &nonce].concat();
    let data = additional(&sealed, vault)?;
    let tag = cipher(&object_key(key, &salt, kind))
        .seal_in_place_separate_tag(Nonce::assume_unique_for_key(nonce), Aad::from(data), &mut plain)
        .map_err(|_| Code::Failed)?;
    sealed.extend_from_slice(&plain);
    sealed.extend_from_slice(tag.as_ref());
    Ok(sealed)
}

pub fn unseal(object: &[u8], vault: &str, key: &Key, kind: Kind) -> Result<Document, Code> {
    if object.len() > MAX_OBJECT {
        return Err(Code::TooLarge);
    }
    if object.len() < HEAD + TAG || &object[..4] != MAGIC {
        return Err(Code::Damaged);
    }
    if u64::from(object[4]) > VERSION {
        return Err(Code::NewerVersion);
    }
    if u64::from(object[4]) != VERSION || object[5] != kind as u8 {
        return Err(Code::Damaged);
    }
    let (head, body) = object.split_at(HEAD);
    let nonce = Nonce::try_assume_unique_for_key(&head[38..]).map_err(|_| Code::Damaged)?;
    let mut body = Zeroizing::new(body.to_vec());
    let plain = cipher(&object_key(key, &head[6..38], kind))
        .open_in_place(nonce, Aad::from(additional(head, vault)?), &mut body)
        .map_err(|_| Code::Damaged)?;
    if plain.len() % BLOCK != 0 {
        return Err(Code::Damaged);
    }
    Document::read(&serde_json::from_slice(plain).map_err(|_| Code::Damaged)?)
}

/// What an object holds. Everything the app doesn't know stays in here as it came.
#[derive(Clone, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(try_from = "Value", into = "Value")]
pub struct Document {
    /// Fields beside the version and the records.
    pub rest: Object,
    pub records: BTreeMap<Name, Object>,
}

impl TryFrom<Value> for Document {
    type Error = &'static str;

    fn try_from(value: Value) -> Result<Self, Self::Error> {
        Self::read(&value).map_err(|_| "not a document")
    }
}

impl From<Document> for Value {
    fn from(document: Document) -> Self {
        document.to_value()
    }
}

impl Document {
    pub fn read(value: &Value) -> Result<Self, Code> {
        check_version(value)?;
        let mut rest = value.as_object().ok_or(Code::Damaged)?.clone();
        rest.remove("version");
        let Some(Value::Array(list)) = rest.remove("records") else { return Err(Code::Damaged) };
        let mut records = BTreeMap::new();
        for record in list {
            let Value::Object(record) = record else { return Err(Code::Damaged) };
            let text = |field: &str| record.get(field).and_then(Value::as_str);
            let (Some(kind), Some(id), Some(_)) = (text("type"), text("id"), text("by")) else {
                return Err(Code::Damaged);
            };
            let valid = record.get("at").and_then(Value::as_i64).is_some_and(|at| at >= 0)
                && (is_deleted(&record) || record.contains_key("value"));
            if !valid || records.insert((kind.into(), id.into()), record).is_some() {
                return Err(Code::Damaged);
            }
        }
        Ok(Self { rest, records })
    }

    pub fn to_value(&self) -> Value {
        let mut value = self.rest.clone();
        value.insert("version".into(), VERSION.into());
        value.insert("records".into(), self.records.values().cloned().map(Value::Object).collect());
        Value::Object(value)
    }

    pub fn get(&self, kind: &str, id: &str) -> Option<&Object> {
        self.records.get(&(kind.into(), id.into()))
    }

    /// The value of a record that wasn't deleted.
    pub fn value(&self, kind: &str, id: &str) -> Option<&Value> {
        self.get(kind, id).filter(|record| !is_deleted(record))?.get("value")
    }

    /// The later record of each name stays. Equal ones keep the one in here, the bucket's.
    pub fn merge(&mut self, records: impl IntoIterator<Item = Object>) {
        for record in records {
            let name = name_of(&record);
            if self.records.get(&name).is_none_or(|own| stamp(&record) > stamp(own)) {
                self.records.insert(name, record);
            }
        }
    }
}

pub fn is_deleted(record: &Object) -> bool {
    record.get("deleted") == Some(&Value::Bool(true))
}

pub fn name_of(record: &Object) -> Name {
    let text = |field: &str| record.get(field).and_then(Value::as_str).unwrap_or_default().to_string();
    (text("type"), text("id"))
}

pub fn stamp(record: &Object) -> (i64, &str) {
    let at = record.get("at").and_then(Value::as_i64).unwrap_or(0);
    (at, record.get("by").and_then(Value::as_str).unwrap_or_default())
}

/// The record after a change made now, or its deletion. It is always later than the one before it.
pub fn changed(before: Option<&Object>, name: &Name, value: Option<Value>, now: i64, by: &str) -> Object {
    let mut record = before.cloned().unwrap_or_default();
    let at = before.map_or(now, |before| now.max(stamp(before).0.saturating_add(1)));
    record.insert("type".into(), name.0.clone().into());
    record.insert("id".into(), name.1.clone().into());
    record.insert("at".into(), at.into());
    record.insert("by".into(), by.into());
    match value {
        Some(value) => {
            record.remove("deleted");
            record.insert("value".into(), value);
        }
        None => {
            record.remove("value");
            record.insert("deleted".into(), true.into());
        }
    }
    record
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use serde_json::json;

    pub fn vectors() -> Value {
        serde_json::from_str(include_str!("../../../../docs/sync-vectors.json")).unwrap()
    }

    fn text(value: &Value) -> &str {
        value.as_str().unwrap()
    }

    fn from_hex<const N: usize>(value: &Value) -> [u8; N] {
        let digits = text(value);
        let bytes: Vec<u8> =
            (0..digits.len() / 2).map(|at| u8::from_str_radix(&digits[at * 2..at * 2 + 2], 16).unwrap()).collect();
        bytes.try_into().unwrap()
    }

    fn kind(name: &Value) -> Kind {
        if name == "data" { Kind::Data } else { Kind::Keys }
    }

    #[test]
    fn the_vault_file_matches_the_vectors() {
        let all = vectors();
        let typed = text(&all["passphrase"]["typed"]);
        assert_eq!(hex(normalized(typed).as_bytes()), text(&all["passphrase"]["normalizedHex"]));
        let vault = &all["vault"];
        let header = Header::read(vault["file"].to_string().as_bytes()).unwrap();
        assert_eq!(header.wrap_data(), text(&vault["additionalData"]));
        assert_eq!(hex(&*header.wrapping_key(typed).unwrap()), text(&vault["wrappingKeyHex"]));
        let key = header.open(typed).unwrap();
        assert_eq!(hex(&*key), text(&vault["vaultKeyHex"]));
        let salt = unbase64(&header.kdf.salt).unwrap();
        let nonce = unbase64(&header.wrapped.nonce).unwrap();
        let made = Header::wrap_with(&header.vault, &key, typed, salt, nonce).unwrap();
        assert_eq!(serde_json::to_value(made).unwrap(), vault["file"]);
    }

    #[test]
    fn objects_match_the_vectors_both_ways() {
        let all = vectors();
        let vault = text(&all["vault"]["file"]["vault"]);
        let key = Zeroizing::new(from_hex(&all["vault"]["vaultKeyHex"]));
        for object in all["objects"].as_array().unwrap() {
            let kind = kind(&object["kind"]);
            let sealed = STANDARD.decode(text(&object["object"])).unwrap();
            assert_eq!(hex(&*object_key(&key, &sealed[6..38], kind)), text(&object["objectKeyHex"]));
            assert_eq!(hex(&additional(&sealed[..HEAD], vault).unwrap()), text(&object["additionalDataHex"]));
            let document = unseal(&sealed, vault, &key, kind).unwrap();
            // Every number, unknown field and unknown type is still there.
            let sorted = |value: &Value| {
                let mut value = value.clone();
                let records = value["records"].as_array_mut().unwrap();
                records.sort_by_key(|record| name_of(record.as_object().unwrap()));
                value
            };
            assert_eq!(sorted(&document.to_value()), sorted(&object["document"]));
            let again = seal(&document, vault, &key, kind).unwrap();
            assert_eq!(unseal(&again, vault, &key, kind).unwrap(), document);
            assert_ne!(again[6..HEAD], seal(&document, vault, &key, kind).unwrap()[6..HEAD]);
            assert_eq!((again.len() - HEAD - TAG) % BLOCK, 0);
        }
    }

    #[test]
    fn what_the_vectors_refuse_is_refused_with_their_code() {
        let all = vectors();
        let refuse = &all["refuse"];
        let code = |value: &Value| serde_json::from_value::<Code>(value.clone()).unwrap();
        let wrong = &refuse["wrong_passphrase"];
        let header = Header::read(wrong["file"].to_string().as_bytes()).unwrap();
        assert_eq!(header.open(text(&wrong["passphrase"])).unwrap_err(), Code::WrongPassphrase);
        for case in refuse["headers"].as_array().unwrap() {
            let read = Header::read(case["file"].to_string().as_bytes());
            let error = read.and_then(|header| header.open(text(&all["passphrase"]["typed"]))).err();
            assert_eq!(error, Some(code(&case["code"])), "{}", case["why"]);
        }
        let vault = text(&all["vault"]["file"]["vault"]);
        let key = Zeroizing::new(from_hex(&all["vault"]["vaultKeyHex"]));
        for case in refuse["objects"].as_array().unwrap() {
            let encoded = text(&case["object"]);
            let lenient = base64::engine::GeneralPurpose::new(
                &base64::alphabet::STANDARD,
                base64::engine::GeneralPurposeConfig::new()
                    .with_decode_padding_mode(base64::engine::DecodePaddingMode::Indifferent)
                    .with_decode_allow_trailing_bits(true),
            );
            let sealed = lenient.decode(encoded).unwrap();
            assert_eq!(unseal(&sealed, vault, &key, kind(&case["kind"])).unwrap_err(), code(&case["code"]), "{}", case["why"]);
        }
    }

    #[test]
    fn merging_matches_the_vectors() {
        for case in vectors()["merge"].as_array().unwrap() {
            let bucket = json!({ "version": 1, "records": [case["bucket"]] });
            let mut document = Document::read(&bucket).unwrap();
            document.merge([case["local"].as_object().unwrap().clone()]);
            assert_eq!(document.to_value()["records"], json!([case["result"]]), "{}", case["name"]);
        }
    }

    #[test]
    fn a_change_is_later_than_what_it_changed_with_any_clock() {
        let name = ("setting".to_string(), "fontSize".to_string());
        let ahead = changed(None, &name, Some(json!({ "value": 1 })), 9_000, "a");
        let behind = changed(Some(&ahead), &name, None, 5, "0");
        assert_eq!(stamp(&behind).0, 9_001);
        assert!(is_deleted(&behind) && !behind.contains_key("value"));
        let back = changed(Some(&behind), &name, Some(json!({ "value": 2 })), 5, "0");
        assert!(!back.contains_key("deleted") && stamp(&back).0 == 9_002);
        let last = json!({ "at": i64::MAX, "by": "a" });
        assert_eq!(stamp(&changed(last.as_object(), &name, None, 5, "b")).0, i64::MAX);
    }

    #[test]
    fn broken_documents_and_oversized_ones_are_refused() {
        let record = json!({ "type": "a", "id": "1", "at": 1, "by": "x", "value": 1 });
        let read = |records: Value| Document::read(&json!({ "version": 1, "records": records })).err();
        assert_eq!(read(json!([record, record])), Some(Code::Damaged));
        for (field, value) in [("at", json!(-1)), ("at", json!(1.5)), ("by", json!(null)), ("id", json!(4))] {
            let mut broken = record.clone();
            broken[field] = value;
            assert_eq!(read(json!([broken])), Some(Code::Damaged), "{field}");
        }
        assert_eq!(read(json!([{ "type": "a", "id": "1", "at": 1, "by": "x" }])), Some(Code::Damaged));
        assert_eq!(Document::read(&json!({ "version": 2, "records": [] })).err(), Some(Code::NewerVersion));
        let mut large = Document::default();
        large.rest.insert("x".into(), "y".repeat(MAX_OBJECT).into());
        assert_eq!(seal(&large, &"0".repeat(32), &Key::default(), Kind::Data).unwrap_err(), Code::TooLarge);
        assert_eq!(unseal(&vec![0; MAX_OBJECT + 1], "", &Key::default(), Kind::Data).unwrap_err(), Code::TooLarge);
    }

    #[test]
    fn made_passphrases_have_five_groups_and_differ() {
        let made = made_passphrase();
        assert_eq!(made.len(), 29);
        assert!(made.split('-').all(|group| group.len() == 5 && group.bytes().all(|byte| LETTERS.contains(&byte))));
        assert_ne!(made, made_passphrase());
    }
}
