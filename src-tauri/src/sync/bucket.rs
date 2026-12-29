//! The R2 bucket: its address, the credentials for it, signed requests and what its answers mean.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aws_lc_rs::hmac;
use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use reqwest::{Client, Method, Response, StatusCode, redirect};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::async_runtime::block_on;
use zeroize::Zeroizing;

use super::Code;
use super::format::{MAX_OBJECT, is_hex_id, sha256_hex};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const TIMEOUT: Duration = Duration::from_secs(60);
const DOMAIN: &str = "r2.cloudflarestorage.com";
const CODE: &str = "terminal-sync:1:";

#[derive(Clone, Debug, PartialEq)]
pub struct Address {
    pub host: String,
    account: String,
    pub bucket: String,
}

impl Address {
    pub fn read(text: &str) -> Result<Self, Code> {
        let rest = text.trim().strip_prefix("https://").ok_or(Code::BadAddress)?;
        let (host, bucket) = rest.split_once('/').ok_or(Code::BadAddress)?;
        Self::new(host, bucket.strip_suffix('/').unwrap_or(bucket)).ok_or(Code::BadAddress)
    }

    fn new(host: &str, bucket: &str) -> Option<Self> {
        let (account, domain) = host.split_once('.')?;
        let domain = domain.strip_prefix("eu.").or_else(|| domain.strip_prefix("fedramp.")).unwrap_or(domain);
        let plain = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
        let named = (3..=63).contains(&bucket.len())
            && bucket.bytes().all(|byte| plain(byte) || byte == b'-')
            && !bucket.starts_with('-')
            && !bucket.ends_with('-');
        (is_hex_id(account) && domain == DOMAIN && named)
            .then(|| Self { host: host.into(), account: account.into(), bucket: bucket.into() })
    }

    pub fn text(&self) -> String {
        format!("{}/{}", self.endpoint(), self.bucket)
    }

    fn endpoint(&self) -> String {
        format!("https://{}", self.host)
    }
}

/// What signs the requests. It is only ever in memory and in the system keyring.
#[derive(Clone)]
pub struct Credentials {
    pub address: Address,
    pub key_id: String,
    pub secret: Zeroizing<String>,
}

/// The same as in a setup code, which is also how the keyring holds it.
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Code1 {
    endpoint: String,
    bucket: String,
    access_key_id: String,
    secret_access_key: Zeroizing<String>,
}

impl From<&Credentials> for Code1 {
    fn from(Credentials { address, key_id, secret }: &Credentials) -> Self {
        Self {
            endpoint: address.endpoint(),
            bucket: address.bucket.clone(),
            access_key_id: key_id.clone(),
            secret_access_key: secret.clone(),
        }
    }
}

impl TryFrom<Code1> for Credentials {
    type Error = Code;

    fn try_from(code: Code1) -> Result<Self, Code> {
        let address = Address::read(&format!("{}/{}", code.endpoint, code.bucket)).map_err(|_| Code::BadCode)?;
        let hex = |text: &str, length: usize| text.len() == length && text.bytes().all(|byte| byte.is_ascii_hexdigit());
        if !hex(&code.access_key_id, 32) || !hex(&code.secret_access_key, 64) {
            return Err(Code::BadCode);
        }
        Ok(Self { address, key_id: code.access_key_id, secret: code.secret_access_key })
    }
}

impl Credentials {
    pub fn from_code(text: &str) -> Result<Self, Code> {
        let text: String = text.split_whitespace().collect();
        let encoded = text.strip_prefix(CODE).ok_or(Code::BadCode)?;
        let json = Zeroizing::new(URL_SAFE_NO_PAD.decode(encoded).map_err(|_| Code::BadCode)?);
        serde_json::from_slice::<Code1>(&json).map_err(|_| Code::BadCode)?.try_into()
    }

    pub fn code(&self) -> Zeroizing<String> {
        let json = Zeroizing::new(serde_json::to_vec(&Code1::from(self)).expect("a setup code is always JSON"));
        Zeroizing::new(format!("{CODE}{}", URL_SAFE_NO_PAD.encode(&*json)))
    }

    /// Asks Cloudflare for the token's id, which is the S3 access key id.
    pub fn from_token(address: Address, token: &str) -> Result<Self, Code> {
        let token = token.trim();
        if token.is_empty() || !token.bytes().all(|byte| byte.is_ascii_graphic()) {
            return Err(Code::Refused);
        }
        let client = client()?;
        for path in [format!("accounts/{}", address.account), "user".into()] {
            let url = format!("https://api.cloudflare.com/client/v4/{path}/tokens/verify");
            let answer = block_on(async {
                let response = client.get(url).bearer_auth(token).send().await.map_err(|_| Code::Offline)?;
                let status = response.status();
                if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS {
                    return Err(Code::Offline);
                }
                Ok((status, limited(response, 1 << 16).await?))
            });
            let (status, body) = answer?;
            let body: Value = serde_json::from_slice(&body).unwrap_or_default();
            let id = body["result"]["id"].as_str().filter(|id| is_hex_id(id));
            if status.is_success() && body["result"]["status"] == "active" && let Some(id) = id {
                let secret = Zeroizing::new(sha256_hex(token.as_bytes()));
                return Ok(Self { address, key_id: id.into(), secret });
            }
        }
        Err(Code::Refused)
    }

    /// The headers of AWS Signature Version 4.
    fn sign(&self, method: &str, path: &str, payload: &str, date: &str) -> String {
        const SIGNED: &str = "host;x-amz-content-sha256;x-amz-date";
        let host = &self.address.host;
        let request = format!("{method}\n{path}\n\nhost:{host}\nx-amz-content-sha256:{payload}\nx-amz-date:{date}\n\n{SIGNED}\n{payload}");
        let day = &date[..8];
        let scope = format!("{day}/auto/s3/aws4_request");
        let text = format!("AWS4-HMAC-SHA256\n{date}\n{scope}\n{}", sha256_hex(request.as_bytes()));
        let first = Zeroizing::new(format!("AWS4{}", *self.secret).into_bytes());
        let signature = [day, "auto", "s3", "aws4_request", &text].iter().fold(first, |key, part| {
            Zeroizing::new(hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, &key), part.as_bytes()).as_ref().to_vec())
        });
        let signature = super::format::hex(&signature);
        format!("AWS4-HMAC-SHA256 Credential={}/{scope}, SignedHeaders={SIGNED}, Signature={signature}", self.key_id)
    }
}

/// `20261227T131102Z`
fn date(seconds: u64) -> String {
    let (days, time) = ((seconds / 86_400) as i64, seconds % 86_400);
    // Counted in eras of 400 years that start in March, so the leap day comes last.
    let shifted = days + 719_468;
    let (era, day) = (shifted.div_euclid(146_097), shifted.rem_euclid(146_097));
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let part = (5 * day + 2) / 153;
    let (day, month) = (day - (153 * part + 2) / 5 + 1, if part < 10 { part + 3 } else { part - 9 });
    let year = year + era * 400 + i64::from(month <= 2);
    format!("{year:04}{month:02}{day:02}T{:02}{:02}{:02}Z", time / 3600, time / 60 % 60, time % 60)
}

fn client() -> Result<Client, Code> {
    crate::web::client()
        .https_only(true)
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(TIMEOUT)
        .redirect(redirect::Policy::none())
        .build()
        .map_err(|_| Code::Failed)
}

async fn limited(mut response: Response, most: usize) -> Result<Vec<u8>, Code> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| Code::Offline)? {
        body.extend_from_slice(&chunk);
        if body.len() > most {
            return Err(Code::TooLarge);
        }
    }
    Ok(body)
}

pub enum Got {
    Missing,
    /// It still has the ETag that was asked about.
    Same,
    Found { body: Vec<u8>, etag: Option<String> },
}

/// What a write expects to replace. There is no way to write without saying.
#[derive(Clone, Copy)]
pub enum Expect<'a> {
    Nothing,
    Tag(&'a str),
}

pub enum Put {
    Done { etag: Option<String> },
    /// Another device was first.
    Conflict,
}

pub trait Objects: Send + Sync {
    fn get(&self, name: &str, known: Option<&str>) -> Result<Got, Code>;
    fn put(&self, name: &str, body: Vec<u8>, expect: Expect) -> Result<Put, Code>;
    /// Only for the objects of a vault that was replaced.
    fn delete(&self, name: &str) -> Result<(), Code>;
}

pub struct Bucket {
    credentials: Credentials,
    client: Client,
}

struct Answer {
    status: StatusCode,
    etag: Option<String>,
    body: Vec<u8>,
}

impl Bucket {
    pub fn new(credentials: Credentials) -> Result<Self, Code> {
        Ok(Self { credentials, client: client()? })
    }

    fn send(&self, method: Method, name: &str, body: Vec<u8>, condition: Option<(&str, &str)>) -> Result<Answer, Code> {
        let path = format!("/{}/{name}", self.credentials.address.bucket);
        let payload = sha256_hex(&body);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| Code::Clock)?;
        let date = date(now.as_secs());
        let signed = self.credentials.sign(method.as_str(), &path, &payload, &date);
        let mut request = self
            .client
            .request(method, format!("{}{path}", self.credentials.address.endpoint()))
            .header("x-amz-content-sha256", payload)
            .header("x-amz-date", date)
            .header("authorization", signed)
            .body(body);
        if let Some((header, value)) = condition {
            request = request.header(header, value);
        }
        block_on(async {
            let response = request.send().await.map_err(|_| Code::Offline)?;
            let status = response.status();
            let etag = response.headers().get("etag").and_then(|etag| etag.to_str().ok()).map(String::from);
            Ok(Answer { status, etag, body: limited(response, MAX_OBJECT).await? })
        })
    }
}

/// What an answer means that is neither the object nor a failed condition.
fn trouble(status: StatusCode, body: &[u8]) -> Code {
    let says = |word: &str| String::from_utf8_lossy(body).contains(&format!("<Code>{word}</Code>"));
    match status.as_u16() {
        403 if says("RequestTimeTooSkewed") => Code::Clock,
        404 if says("NoSuchBucket") => Code::NoBucket,
        401 | 403 => Code::Refused,
        408 | 429 | 500..=599 => Code::Offline,
        // The request itself was wrong, and would be again.
        _ => Code::Failed,
    }
}

impl Objects for Bucket {
    fn get(&self, name: &str, known: Option<&str>) -> Result<Got, Code> {
        let Answer { status, etag, body } =
            self.send(Method::GET, name, Vec::new(), known.map(|etag| ("if-none-match", etag)))?;
        match status {
            StatusCode::OK => Ok(Got::Found { body, etag }),
            StatusCode::NOT_MODIFIED if known.is_some() => Ok(Got::Same),
            StatusCode::NOT_FOUND if String::from_utf8_lossy(&body).contains("<Code>NoSuchKey</Code>") => Ok(Got::Missing),
            _ => Err(trouble(status, &body)),
        }
    }

    fn put(&self, name: &str, body: Vec<u8>, expect: Expect) -> Result<Put, Code> {
        let condition = match expect {
            Expect::Nothing => ("if-none-match", "*"),
            Expect::Tag(etag) => ("if-match", etag),
        };
        let Answer { status, etag, body } = self.send(Method::PUT, name, body, Some(condition))?;
        match status.as_u16() {
            200 => Ok(Put::Done { etag }),
            409 | 412 => Ok(Put::Conflict),
            _ => Err(trouble(status, &body)),
        }
    }

    fn delete(&self, name: &str) -> Result<(), Code> {
        let Answer { status, body, .. } = self.send(Method::DELETE, name, Vec::new(), None)?;
        if status.is_success() { Ok(()) } else { Err(trouble(status, &body)) }
    }
}

#[cfg(test)]
mod tests {
    use super::super::format::tests::vectors;
    use super::*;

    #[test]
    fn addresses_match_the_vectors() {
        let all = vectors();
        for good in all["addresses"]["good"].as_array().unwrap() {
            assert_eq!(Address::read(good.as_str().unwrap()).unwrap().bucket, "example-bucket");
        }
        for bad in all["addresses"]["bad"].as_array().unwrap() {
            assert_eq!(Address::read(bad.as_str().unwrap()), Err(Code::BadAddress), "{bad}");
        }
    }

    #[test]
    fn credentials_signature_and_setup_code_match_the_vectors() {
        let all = vectors();
        let secret = |value: &Value| value["secretAccessKey"].as_str().unwrap().to_string();
        assert_eq!(sha256_hex(all["credentials"]["token"].as_str().unwrap().as_bytes()), secret(&all["credentials"]));
        let code = all["setupCode"]["text"].as_str().unwrap();
        let credentials = Credentials::from_code(code).unwrap();
        assert_eq!(*credentials.code(), code);
        assert_eq!(serde_json::to_value(Code1::from(&credentials)).unwrap(), all["setupCode"]["value"]);
        let signature = &all["signature"];
        assert_eq!(credentials.key_id, signature["accessKeyId"]);
        let request = &signature["request"];
        let text = |field: &str| request[field].as_str().unwrap();
        assert_eq!(credentials.address.host, text("host"));
        let signed = credentials.sign(text("method"), text("path"), text("payloadSha256"), text("date"));
        assert_eq!(signed, signature["authorization"]);
    }

    #[test]
    fn a_setup_code_for_another_server_is_refused() {
        let encode = |json: String| format!("{CODE}{}", URL_SAFE_NO_PAD.encode(json));
        let mut value = vectors()["setupCode"]["value"].clone();
        value["endpoint"] = "https://example.com".into();
        for code in ["", "terminal-sync:2:e30", "terminal-sync:1:!", &encode("{}".into()), &encode(value.to_string())] {
            assert_eq!(Credentials::from_code(code).err(), Some(Code::BadCode), "{code}");
        }
    }

    #[test]
    fn dates_are_written_as_the_signature_wants_them() {
        assert_eq!(date(0), "19700101T000000Z");
        assert_eq!(date(1_709_210_096), "20240229T123456Z");
        assert_eq!(date(1_798_377_062), "20261227T131102Z");
        assert_eq!(date(1_798_761_599), "20261231T235959Z");
    }

    #[test]
    fn answers_get_the_contracts_codes() {
        let code = |status, word: &str| trouble(StatusCode::from_u16(status).unwrap(), format!("<Error><Code>{word}</Code></Error>").as_bytes());
        assert_eq!(code(403, "AccessDenied"), Code::Refused);
        assert_eq!(code(401, "Unauthorized"), Code::Refused);
        assert_eq!(code(403, "RequestTimeTooSkewed"), Code::Clock);
        assert_eq!(code(404, "NoSuchBucket"), Code::NoBucket);
        for status in [429, 500, 503] {
            assert_eq!(code(status, "Other"), Code::Offline);
        }
        for status in [302, 400, 404, 405] {
            assert_eq!(code(status, "Other"), Code::Failed);
        }
    }
}
