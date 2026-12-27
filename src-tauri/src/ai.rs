//! Talks to an OpenAI-compatible server for the AI sidebar. The key never leaves Rust:
//! the interface can save or remove it, and ask whether there is one.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use keyring_core::{Entry, Error as KeyringError, api::CredentialStoreApi};
use reqwest::{Client, RequestBuilder, Response, Url, redirect};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::State;
use tauri::async_runtime::{JoinHandle, spawn, spawn_blocking};
use tauri::ipc::Channel;
use ts_rs::TS;
use zbus_secret_service_keyring_store::Store as Keyring;

use crate::guard;
use crate::sync::service::Service;

pub const SERVICE: &str = "app.terminal";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const LIST_TIMEOUT: Duration = Duration::from_secs(20);
/// A reasoning model may think for minutes before its first word.
const SILENCE_TIMEOUT: Duration = Duration::from_secs(300);
/// One event, or one error page, never needs more than this.
const MAX_EVENT: usize = 4 << 20;

#[derive(Default)]
pub struct Replies(Mutex<HashMap<String, JoinHandle<()>>>);

#[derive(Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ChatRequest {
    base_url: String,
    model: String,
    /// Left out of the request when missing, so the model uses its own default.
    effort: Option<String>,
    /// Messages and tools as Chat Completions defines them.
    #[ts(type = "unknown[]")]
    messages: Vec<Value>,
    #[ts(type = "unknown[]")]
    tools: Vec<Value>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ChatEvent {
    Text { text: String },
    /// A piece of a tool call. Pieces with the same index belong together.
    Call { index: usize, id: String, name: String, arguments: String },
    Done { reason: Option<String> },
    Failed { error: ChatError },
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ChatError {
    /// The HTTP status, when the server answered at all.
    status: Option<u16>,
    message: String,
    /// The part of the request the server refused, if it says so.
    param: Option<String>,
}

impl ChatError {
    fn new(message: impl Into<String>) -> Self {
        Self { status: None, message: message.into(), param: None }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Model {
    id: String,
    /// The efforts it takes, when the server says so.
    efforts: Option<Vec<String>>,
}

pub fn base(url: &str) -> Result<Url, String> {
    let url = Url::parse(url.trim()).map_err(|_| "The server address isn’t a valid URL.")?;
    if !matches!(url.scheme(), "http" | "https") || url.host().is_none() {
        return Err("The server address must start with http:// or https://.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Put the key in its own field, not in the address.".into());
    }
    Ok(url)
}

fn endpoint(base: &Url, path: &str) -> Url {
    let mut url = base.clone();
    url.set_path(&format!("{}/{path}", base.path().trim_end_matches('/')));
    url
}

/// Keys belong to one server, so changing the address never sends a key elsewhere.
fn with_entry<T>(
    base: &Url,
    run: impl FnOnce(Entry) -> Result<T, KeyringError>,
) -> Result<T, String> {
    let entry = Keyring::new()
        .and_then(|store| store.build(SERVICE, &base.origin().ascii_serialization(), None));
    entry.and_then(run).map_err(|error| {
        format!("The system keyring didn’t work: {error}. It needs a Secret Service, such as GNOME Keyring or KWallet, that is unlocked.")
    })
}

fn read_key(base: &Url) -> Result<Option<String>, String> {
    with_entry(base, |entry| match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(KeyringError::NoEntry) => Ok(None),
        Err(error) => Err(error),
    })
}

/// The keyring may wait for the user to unlock it, so it gets a thread of its own.
async fn in_background<T: Send + 'static>(
    run: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    spawn_blocking(run).await.map_err(|error| error.to_string())?
}

/// The key to send, and why there is none if the keyring couldn't say. Many servers need no key,
/// so they work without a keyring too.
fn usable(read: Result<Option<String>, String>) -> (Option<String>, Option<String>) {
    match read {
        Ok(key) => (key, None),
        Err(trouble) => (None, Some(trouble)),
    }
}

/// A server that wanted a key is told apart from one that simply refused.
fn explained(mut error: ChatError, trouble: Option<&String>) -> ChatError {
    if let (Some(401 | 403), Some(trouble)) = (error.status, trouble) {
        error.message = format!("{} {trouble}", error.message);
    }
    error
}

#[tauri::command]
pub async fn has_ai_key(base_url: String) -> Result<bool, String> {
    let base = base(&base_url)?;
    in_background(move || Ok(read_key(&base)?.is_some())).await
}

/// An empty key removes the saved one.
#[tauri::command]
pub async fn save_ai_key(sync: State<'_, Arc<Service>>, base_url: String, key: String) -> Result<(), String> {
    let base = base(&base_url)?;
    let sync = sync.inner().clone();
    in_background(move || {
        sync.own_ai_key(&base.origin().ascii_serialization(), key.trim().is_empty(), || {
            with_entry(&base, |entry| {
                if !key.trim().is_empty() {
                    return entry.set_password(key.trim());
                }
                match entry.delete_credential() {
                    Err(KeyringError::NoEntry) => Ok(()),
                    other => other,
                }
            })
        })
    })
    .await
}

fn client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(SILENCE_TIMEOUT)
        // A redirect could carry the conversation to a server nobody chose.
        .redirect(redirect::Policy::none())
        .build()
        .map_err(|error| error.to_string())
}

fn authorized(request: RequestBuilder, key: Option<&String>) -> RequestBuilder {
    match key {
        Some(key) => request.bearer_auth(key),
        None => request,
    }
}

fn unreachable(base: &Url, error: &reqwest::Error) -> ChatError {
    let host = base.host_str().unwrap_or_default();
    ChatError::new(if error.is_timeout() {
        format!("{host} took too long to answer.")
    } else if error.is_connect() {
        format!("Couldn’t reach {host}. Check the address and that the server is running.")
    } else {
        format!("The connection to {host} broke off.")
    })
}

/// The server's own words where it has any.
async fn refusal(response: Response) -> ChatError {
    let status = response.status();
    let body = limited(response).await.unwrap_or_default();
    let body: Value = serde_json::from_slice(&body).unwrap_or_default();
    let mut error = described(body.get("error").unwrap_or(&body));
    if error.message.is_empty() {
        error.message = format!("The server answered with {status}.");
    }
    error.status = Some(status.as_u16());
    error
}

fn described(error: &Value) -> ChatError {
    let text = |name: &str| error.get(name).and_then(Value::as_str).map(String::from);
    ChatError {
        status: None,
        message: error.as_str().map(String::from).or_else(|| text("message")).unwrap_or_default(),
        param: text("param"),
    }
}

async fn limited(mut response: Response) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_EVENT {
            return None;
        }
    }
    Some(body)
}

/// Reads both the plain list and the longer one with reasoning levels.
fn parse_models(body: &Value) -> Option<Vec<Model>> {
    if let Some(models) = body.get("models").and_then(Value::as_array) {
        let read = |model: &Value| {
            let levels = model.get("supported_reasoning_levels").and_then(Value::as_array);
            let effort = |level: &Value| Some(level.get("effort")?.as_str()?.to_owned());
            Some(Model {
                id: model.get("slug")?.as_str()?.to_owned(),
                efforts: levels.map(|levels| levels.iter().filter_map(effort).collect()),
            })
        };
        return Some(models.iter().filter_map(read).collect());
    }
    let read =
        |model: &Value| Some(Model { id: model.get("id")?.as_str()?.to_owned(), efforts: None });
    Some(body.get("data")?.as_array()?.iter().filter_map(read).collect())
}

#[tauri::command]
pub async fn list_ai_models(base_url: String) -> Result<Vec<Model>, ChatError> {
    let base = base(&base_url).map_err(ChatError::new)?;
    let keyed = base.clone();
    let (key, trouble) = usable(in_background(move || read_key(&keyed)).await);
    let client = client().map_err(ChatError::new)?;
    let mut last = ChatError::new("The server has no model list.");
    // CLIProxyAPI adds each model's reasoning levels when asked this way. Others ignore it.
    for query in [Some("client_version=1.0.0"), None] {
        let mut url = endpoint(&base, "models");
        url.set_query(query);
        let request = authorized(client.get(url).timeout(LIST_TIMEOUT), key.as_ref());
        let response = request.send().await.map_err(|error| unreachable(&base, &error))?;
        if !response.status().is_success() {
            last = explained(refusal(response).await, trouble.as_ref());
            continue;
        }
        let body = limited(response).await.unwrap_or_default();
        if let Some(models) = serde_json::from_slice(&body).ok().as_ref().and_then(parse_models) {
            return Ok(models);
        }
    }
    Err(last)
}

fn body(request: &ChatRequest) -> Value {
    let mut body = json!({ "model": request.model, "messages": request.messages, "stream": true });
    if !request.tools.is_empty() {
        body["tools"] = json!(request.tools);
    }
    if let Some(effort) = &request.effort {
        body["reasoning_effort"] = json!(effort);
    }
    body
}

/// Cuts a stream of server-sent events into the data of each event.
#[derive(Default)]
struct Events {
    line: Vec<u8>,
    data: String,
}

impl Events {
    fn push(&mut self, bytes: &[u8]) -> Result<Vec<String>, ChatError> {
        let mut events = Vec::new();
        for &byte in bytes {
            if byte != b'\n' {
                self.line.push(byte);
                if self.line.len() + self.data.len() > MAX_EVENT {
                    return Err(ChatError::new("The server sent more than the app can read."));
                }
                continue;
            }
            let line = std::mem::take(&mut self.line);
            let line = String::from_utf8_lossy(&line);
            let line = line.strip_suffix('\r').unwrap_or(&line);
            if line.is_empty() {
                if !self.data.is_empty() {
                    events.push(std::mem::take(&mut self.data));
                }
            } else if let Some(data) = line.strip_prefix("data:") {
                if !self.data.is_empty() {
                    self.data.push('\n');
                }
                self.data.push_str(data.strip_prefix(' ').unwrap_or(data));
            }
        }
        Ok(events)
    }
}

/// What one chunk says. `reason` is set once the reply has ended.
fn read_chunk(data: &str, reason: &mut Option<String>) -> Result<Vec<ChatEvent>, ChatError> {
    let chunk: Value = serde_json::from_str(data)
        .map_err(|_| ChatError::new("The server sent something that isn’t a chat reply."))?;
    if let Some(error) = chunk.get("error").filter(|error| !error.is_null()) {
        return Err(described(error));
    }
    let choice = &chunk["choices"][0];
    if let Some(end) = choice["finish_reason"].as_str() {
        *reason = Some(end.to_owned());
    }
    let delta = &choice["delta"];
    let mut events = Vec::new();
    if let Some(text) = delta["content"].as_str().filter(|text| !text.is_empty()) {
        events.push(ChatEvent::Text { text: text.to_owned() });
    }
    for (at, call) in delta["tool_calls"].as_array().into_iter().flatten().enumerate() {
        let text = |value: &Value| value.as_str().unwrap_or_default().to_owned();
        events.push(ChatEvent::Call {
            index: call["index"].as_u64().map_or(at, |index| index as usize),
            id: text(&call["id"]),
            name: text(&call["function"]["name"]),
            arguments: text(&call["function"]["arguments"]),
        });
    }
    Ok(events)
}

async fn reply(request: ChatRequest, send: impl Fn(ChatEvent) -> bool) -> Result<(), ChatError> {
    let base = base(&request.base_url).map_err(ChatError::new)?;
    let keyed = base.clone();
    let (key, trouble) = usable(in_background(move || read_key(&keyed)).await);
    let client = client().map_err(ChatError::new)?;
    let post = client.post(endpoint(&base, "chat/completions")).json(&body(&request));
    let sent = authorized(post, key.as_ref()).send().await;
    let mut response = sent.map_err(|error| unreachable(&base, &error))?;
    if !response.status().is_success() {
        return Err(explained(refusal(response).await, trouble.as_ref()));
    }
    let mut events = Events::default();
    let mut reason = None;
    while let Some(bytes) = response.chunk().await.map_err(|error| unreachable(&base, &error))? {
        for data in events.push(&bytes)? {
            if data == "[DONE]" {
                send(ChatEvent::Done { reason });
                return Ok(());
            }
            for event in read_chunk(&data, &mut reason)? {
                if !send(event) {
                    return Ok(());
                }
            }
        }
    }
    // Some servers leave out [DONE]. Without a reason either, the reply was cut off.
    if reason.is_none() {
        return Err(ChatError::new("The reply broke off before its end."));
    }
    send(ChatEvent::Done { reason });
    Ok(())
}

#[tauri::command]
pub fn start_ai_reply(
    replies: State<Replies>,
    id: String,
    request: ChatRequest,
    channel: Channel<ChatEvent>,
) {
    let task = spawn(async move {
        let send = |event| channel.send(event).is_ok();
        if let Err(error) = reply(request, send).await {
            send(ChatEvent::Failed { error });
        }
    });
    let mut running = guard(&replies.0);
    running.retain(|_, task| !task.inner().is_finished());
    running.insert(id, task);
}

/// Drops the connection, so the server stops too.
#[tauri::command]
pub fn stop_ai_reply(replies: State<Replies>, id: &str) {
    if let Some(task) = guard(&replies.0).remove(id) {
        task.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_keep_their_path_and_refuse_what_is_unsafe() {
        for url in ["http://127.0.0.1:8317/v1", "http://127.0.0.1:8317/v1/", " http://127.0.0.1:8317/v1 "] {
            let url = endpoint(&base(url).unwrap(), "chat/completions");
            assert_eq!(url.as_str(), "http://127.0.0.1:8317/v1/chat/completions");
        }
        for url in ["", "localhost", "file:///etc/passwd", "https://me:secret@example.test/v1"] {
            assert!(base(url).is_err(), "{url}");
        }
    }

    #[test]
    fn a_keyring_that_fails_only_shows_when_a_key_was_wanted() {
        let (key, trouble) = usable(Err("No keyring.".into()));
        assert_eq!(key, None);
        let refused = |status| ChatError { status: Some(status), ..ChatError::new("No.") };
        assert_eq!(explained(refused(401), trouble.as_ref()).message, "No. No keyring.");
        assert_eq!(explained(refused(500), trouble.as_ref()).message, "No.");
        assert_eq!(explained(refused(401), None).message, "No.");
    }

    #[test]
    fn effort_and_tools_are_left_out_when_unset() {
        let mut request = ChatRequest {
            base_url: String::new(),
            model: "maple".into(),
            effort: None,
            messages: vec![json!({ "role": "user", "content": "hi" })],
            tools: vec![],
        };
        let plain = body(&request);
        assert!(plain.get("reasoning_effort").is_none() && plain.get("tools").is_none());
        request.effort = Some("high".into());
        assert_eq!(body(&request)["reasoning_effort"], "high");
    }

    #[test]
    fn events_survive_being_cut_anywhere() {
        let stream = "data: {\"a\":\"é\"}\r\n\r\n: a comment\n\ndata: one\ndata: two\n\ndata: [DONE]\n\n";
        for size in 1..stream.len() {
            let mut events = Events::default();
            let read: Vec<_> =
                stream.as_bytes().chunks(size).flat_map(|part| events.push(part).unwrap()).collect();
            assert_eq!(read, ["{\"a\":\"é\"}", "one\ntwo", "[DONE]"], "in pieces of {size}");
        }
    }

    #[test]
    fn chunks_give_text_calls_and_the_reason() {
        let mut reason = None;
        let text = r#"{"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}"#;
        assert_eq!(read_chunk(text, &mut reason).unwrap(), [ChatEvent::Text { text: "Hi".into() }]);
        assert_eq!(reason, None);
        let call = r#"{"choices":[{"delta":{"tool_calls":[{"index":1,"function":{"arguments":"{\"a"}}]},"finish_reason":"tool_calls"}]}"#;
        assert_eq!(
            read_chunk(call, &mut reason).unwrap(),
            [ChatEvent::Call { index: 1, id: String::new(), name: String::new(), arguments: "{\"a".into() }]
        );
        assert_eq!(reason.as_deref(), Some("tool_calls"));
        // The last chunk may hold only the usage.
        assert_eq!(read_chunk(r#"{"choices":[],"usage":{}}"#, &mut reason).unwrap(), []);
        assert!(read_chunk("<html>", &mut reason).is_err());
        let error = read_chunk(r#"{"error":{"message":"overloaded"}}"#, &mut reason).unwrap_err();
        assert_eq!(error.message, "overloaded");
    }

    #[test]
    fn both_kinds_of_model_list_are_read() {
        let plain = json!({ "data": [{ "id": "a" }, { "name": "no id" }] });
        assert_eq!(parse_models(&plain).unwrap(), [Model { id: "a".into(), efforts: None }]);
        let long = json!({ "models": [
            { "slug": "b", "supported_reasoning_levels": [{ "effort": "low" }, { "effort": "max" }] },
            { "slug": "c", "supported_reasoning_levels": [] },
        ] });
        let efforts: Vec<_> = parse_models(&long).unwrap().into_iter().map(|model| model.efforts).collect();
        assert_eq!(efforts, [Some(vec!["low".into(), "max".into()]), Some(vec![])]);
        assert_eq!(parse_models(&json!({ "error": "no" })), None);
    }
}
