//! Docker for the tools sidebar, on this computer or over a pane's ssh connection on its server. Nothing runs while the tool is
//! closed: changes arrive on Docker's own event stream, which ends with the tool.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::{Client, Method, Response};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State};
use tauri::async_runtime::{JoinHandle, spawn, spawn_blocking};
use tauri::ipc::Channel;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::UnixStream;
use ts_rs::TS;

use crate::guard;
use crate::share::{CLOSED, Connection, DOCKER, Shares, find_here};

pub mod swarm;

const SOCKET: &str = "/var/run/docker.sock";
/// How long a connection to Docker waits for the next request. Each new one costs a round trip to a server.
const IDLE: Duration = Duration::from_secs(15);
const PROJECT: &str = "com.docker.compose.project";
const SERVICE: &str = "com.docker.compose.service";
const LIST_TIMEOUT: Duration = Duration::from_secs(20);
/// Stopping waits ten seconds before Docker kills, and a project stops one after another.
const ACT_TIMEOUT: Duration = Duration::from_secs(120);
/// A line longer than this is cut, so a program without line ends can't fill the memory.
const MAX_LINE: usize = 16 * 1024;
/// A log is sent on this often, and no more of it at once than anyone could read.
const BATCH_TIME: Duration = Duration::from_millis(100);
const BATCH_LINES: usize = 1000;
const BATCH_BYTES: usize = 256 * 1024;
const READ: usize = 256 * 1024;

/// What is being followed, by the name the interface gave it.
#[derive(Default)]
pub struct Follows(Mutex<HashMap<String, JoinHandle<()>>>);

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct DockerContainer {
    id: String,
    name: String,
    image: String,
    /// created, running, paused, restarting, removing, exited or dead.
    state: String,
    /// In Docker's words, such as “Up 3 minutes (healthy)”.
    status: String,
    ports: Vec<String>,
    project: Option<String>,
    service: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct DockerImage {
    id: String,
    /// Every name it goes by. Empty for one that lost its name to a newer build.
    tags: Vec<String>,
    #[ts(type = "number")]
    size: u64,
    /// Names of the containers made from it.
    used_by: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct DockerVolume {
    name: String,
    driver: String,
    project: Option<String>,
    used_by: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct DockerNetwork {
    id: String,
    name: String,
    driver: String,
    /// bridge, host and none come with Docker and can't be removed.
    built_in: bool,
    project: Option<String>,
    used_by: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct DockerState {
    containers: Vec<DockerContainer>,
    images: Vec<DockerImage>,
    volumes: Vec<DockerVolume>,
    networks: Vec<DockerNetwork>,
}

/// What a running container has used. Its share of the processor takes two of these.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct ContainerUsage {
    id: String,
    name: String,
    /// Nanoseconds of one core since it started.
    #[ts(type = "number")]
    cpu_time: u64,
    /// When this was read, in milliseconds.
    #[ts(type = "number")]
    at: u64,
    #[ts(type = "number")]
    memory: u64,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum DockerKind {
    Container,
    Image,
    Volume,
    Network,
    Project,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum DockerAction {
    Start,
    Stop,
    Restart,
    Remove,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum DockerEvent {
    /// Something was made, changed or removed, so the lists are out of date.
    Changed,
    /// `skipped` lines before these came too fast to be sent.
    Lines { lines: Vec<String>, #[ts(type = "number")] skipped: usize },
    /// The stream is over, with the reason if it didn't end by itself.
    Ended { error: Option<String> },
}

/// Where a request goes. It never holds the connection, which ends with its last pane.
#[derive(Clone)]
struct Place {
    socket: PathBuf,
    server: Option<Weak<Connection>>,
}

/// This computer, or the server at the other end of a connection. Never one in place of the other.
async fn place(shares: &Shares, machine: Option<&str>) -> Result<Place, String> {
    let Some(machine) = machine else { return Ok(Place { socket: socket(), server: None }) };
    let connection = shares.find(machine)?;
    Ok(Place { socket: connection.docker().await?, server: Some(Arc::downgrade(&connection)) })
}

impl Place {
    async fn why(&self, error: &reqwest::Error) -> String {
        match &self.server {
            _ if error.is_timeout() => "Docker took too long to answer.".into(),
            None => {
                let socket = self.socket.clone();
                spawn_blocking(move || unreachable(&socket)).await.unwrap_or_else(|error| error.to_string())
            }
            Some(server) => match server.upgrade() {
                Some(connection) => connection.why().await,
                None => CLOSED.into(),
            },
        }
    }
}

/// `DOCKER_HOST` when it names a socket. A rootless Docker has its own in the user's runtime folder.
fn socket() -> PathBuf {
    let host = std::env::var("DOCKER_HOST").unwrap_or_default();
    let runtime = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from);
    socket_for(&host, Path::new(SOCKET), runtime.as_deref())
}

fn socket_for(host: &str, system: &Path, runtime: Option<&Path>) -> PathBuf {
    if let Some(path) = host.strip_prefix("unix://") {
        return path.into();
    }
    let rootless = runtime.map(|runtime| runtime.join("docker.sock")).filter(|path| path.exists());
    rootless.filter(|_| !system.exists()).unwrap_or_else(|| system.into())
}

fn client(socket: &Path) -> Result<Client, String> {
    static CLIENTS: LazyLock<Mutex<HashMap<PathBuf, Client>>> = LazyLock::new(Mutex::default);
    let mut clients = guard(&CLIENTS);
    if let Some(client) = clients.get(socket) {
        return Ok(client.clone());
    }
    // A closed connection's socket is gone, and with its client go the streams that it still held.
    clients.retain(|socket, _| socket.exists());
    // A server's own command takes one of the few sessions that ssh allows for every connection kept.
    let kept = if carried(socket) { 1 } else { 4 };
    let client = crate::web::client().unix_socket(socket).pool_idle_timeout(IDLE).pool_max_idle_per_host(kept).build().map_err(|error| error.to_string())?;
    clients.insert(socket.to_owned(), client.clone());
    Ok(client)
}

fn unreachable(socket: &Path) -> String {
    match std::os::unix::net::UnixStream::connect(socket).map_err(|error| error.kind()) {
        Err(std::io::ErrorKind::PermissionDenied) => {
            "You may not use Docker. Add your user to the docker group, then log in again.".into()
        }
        Err(std::io::ErrorKind::NotFound) if find_here(&DOCKER).is_none() => "Docker isn’t installed on this computer.".into(),
        Err(_) => "Docker isn’t running. Start it, then try again.".into(),
        Ok(_) => "The connection to Docker broke off.".into(),
    }
}

async fn call(place: &Place, method: Method, path: &str, timeout: Option<Duration>) -> Result<Response, String> {
    send_with(place, method, path, None, timeout).await
}

async fn send_with(place: &Place, method: Method, path: &str, body: Option<&Value>, timeout: Option<Duration>) -> Result<Response, String> {
    let mut request = client(&place.socket)?.request(method, format!("http://docker{path}"));
    if let Some(body) = body {
        request = request.header("Content-Type", "application/json").body(body.to_string());
    }
    if let Some(timeout) = timeout {
        request = request.timeout(timeout);
    }
    let response = match request.send().await {
        Ok(response) => response,
        Err(error) => return Err(place.why(&error).await),
    };
    // 304 means it already was as asked.
    if response.status().is_success() || response.status().as_u16() == 304 {
        return Ok(response);
    }
    let status = response.status();
    let body: Value = response.json().await.unwrap_or_default();
    let message = body["message"].as_str().map(String::from);
    Err(message.unwrap_or_else(|| format!("Docker answered with {status}.")))
}

async fn list(place: &Place, path: &str) -> Result<Value, String> {
    let response = call(place, Method::GET, path, Some(LIST_TIMEOUT)).await?;
    response.json().await.map_err(|_| "Docker sent something the app can’t read.".into())
}

/// Whether the server's own command carries the requests, as it can't forward its socket.
fn carried(socket: &Path) -> bool {
    socket.extension().is_some_and(|kind| kind == "dial")
}

/// Several lists at once, as a far server takes a round trip for each. Where the server's own command
/// carries the requests, each one side by side takes another session, so they go one after another.
async fn together<const N: usize>(place: &Place, paths: [&'static str; N]) -> Result<[Value; N], String> {
    let carried = place.server.is_some() && carried(&place.socket);
    let mut read = Vec::with_capacity(N);
    if carried {
        for path in paths {
            read.push(list(place, path).await?);
        }
    } else {
        let asked = paths.map(|path| {
            let place = place.clone();
            spawn(async move { list(&place, path).await })
        });
        for one in asked {
            read.push(one.await.map_err(|error| error.to_string())??);
        }
    }
    read.try_into().map_err(|_| "Docker sent something the app can’t read.".into())
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_owned()
}

fn label(item: &Value, name: &str) -> Option<String> {
    item["Labels"][name].as_str().map(String::from)
}

fn items(value: &Value) -> impl Iterator<Item = &Value> {
    value.as_array().into_iter().flatten()
}

fn name_of(container: &Value) -> String {
    text(&container["Names"][0]).trim_start_matches('/').to_owned()
}

fn ports(container: &Value) -> Vec<String> {
    let mut ports: Vec<String> = items(&container["Ports"])
        .filter_map(|port| {
            let inside = port["PrivatePort"].as_u64()?;
            let outside = port["PublicPort"].as_u64()?;
            Some(format!("{outside}:{inside}"))
        })
        .collect();
    // The same port is listed once for IPv4 and once for IPv6.
    ports.sort();
    ports.dedup();
    ports
}

fn read_state(containers: &Value, images: &Value, volumes: &Value, networks: &Value) -> DockerState {
    let users = |uses: &dyn Fn(&Value) -> bool| -> Vec<String> {
        items(containers).filter(|container| uses(container)).map(name_of).collect()
    };
    let mut state = DockerState {
        containers: items(containers)
            .map(|item| DockerContainer {
                id: text(&item["Id"]),
                name: name_of(item),
                image: text(&item["Image"]),
                state: text(&item["State"]),
                status: text(&item["Status"]),
                ports: ports(item),
                project: label(item, PROJECT),
                service: label(item, SERVICE),
            })
            .collect(),
        images: items(images)
            .map(|item| DockerImage {
                id: text(&item["Id"]),
                tags: items(&item["RepoTags"]).map(text).filter(|tag| tag != "<none>:<none>").collect(),
                size: item["Size"].as_u64().unwrap_or_default(),
                used_by: users(&|container| container["ImageID"] == item["Id"]),
            })
            .collect(),
        volumes: items(&volumes["Volumes"])
            .map(|item| DockerVolume {
                name: text(&item["Name"]),
                driver: text(&item["Driver"]),
                project: label(item, PROJECT),
                used_by: users(&|container| {
                    items(&container["Mounts"]).any(|mount| mount["Type"] == "volume" && mount["Name"] == item["Name"])
                }),
            })
            .collect(),
        networks: items(networks)
            .map(|item| DockerNetwork {
                id: text(&item["Id"]),
                name: text(&item["Name"]),
                driver: text(&item["Driver"]),
                built_in: matches!(item["Name"].as_str(), Some("bridge" | "host" | "none")) || item["Ingress"] == true,
                project: label(item, PROJECT),
                used_by: users(&|container| {
                    let joined = container["NetworkSettings"]["Networks"].as_object();
                    joined.is_some_and(|joined| joined.values().any(|network| network["NetworkID"] == item["Id"]))
                }),
            })
            .collect(),
    };
    // Docker's own order changes with every restart.
    state.containers.sort_by(|a, b| a.name.cmp(&b.name));
    state.images.sort_by(|a, b| (a.tags.is_empty(), &a.tags, &a.id).cmp(&(b.tags.is_empty(), &b.tags, &b.id)));
    state.volumes.sort_by(|a, b| a.name.cmp(&b.name));
    state.networks.sort_by(|a, b| (a.built_in, &a.name).cmp(&(b.built_in, &b.name)));
    state
}

#[tauri::command]
pub async fn docker_state(shares: State<'_, Shares>, machine: Option<String>) -> Result<DockerState, String> {
    let place = &place(&shares, machine.as_deref()).await?;
    let [containers, images, volumes, networks] = together(place, ["/containers/json?all=1", "/images/json", "/volumes", "/networks"]).await?;
    let mut state = read_state(&containers, &images, &volumes, &networks);
    // Only a manager tells which services use a network of the swarm, whose containers may all be elsewhere.
    if items(&networks).any(|network| network["Scope"] == "swarm")
        && let Ok(services) = list(place, "/services").await
    {
        note_services(&mut state, &services);
    }
    Ok(state)
}

fn note_services(state: &mut DockerState, services: &Value) {
    for network in &mut state.networks {
        let theirs: Vec<String> = items(services)
            .filter(|service| items(&service["Spec"]["TaskTemplate"]["Networks"]).any(|joined| joined["Target"] == network.id.as_str()))
            .map(|service| text(&service["Spec"]["Name"]))
            .collect();
        if !theirs.is_empty() {
            network.used_by = theirs;
        }
    }
}

/// Without the files it only keeps in memory while there is room, as `docker stats` counts.
fn usage_of(id: String, name: String, at: u64, stats: &Value) -> ContainerUsage {
    let memory = &stats["memory_stats"];
    let files = memory["stats"]["inactive_file"].as_u64().unwrap_or_default();
    ContainerUsage {
        id,
        name,
        cpu_time: stats["cpu_stats"]["cpu_usage"]["total_usage"].as_u64().unwrap_or_default(),
        at,
        memory: memory["usage"].as_u64().unwrap_or_default().saturating_sub(files),
    }
}

/// What every running container uses now.
#[tauri::command]
pub async fn docker_usage(shares: State<'_, Shares>, machine: Option<String>) -> Result<Vec<ContainerUsage>, String> {
    let place = place(&shares, machine.as_deref()).await?;
    let containers = list(&place, "/containers/json").await?;
    let asked: Vec<_> = items(&containers)
        .map(|item| {
            let (id, name, place) = (text(&item["Id"]), name_of(item), place.clone());
            spawn(async move {
                let stats = list(&place, &format!("/containers/{id}/stats?stream=false&one-shot=true")).await.ok()?;
                let at = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
                Some(usage_of(id, name, at, &stats))
            })
        })
        .collect();
    let mut usage = Vec::new();
    for one in asked {
        // One that stopped just now has nothing to tell.
        usage.extend(one.await.ok().flatten());
    }
    Ok(usage)
}

/// Ids and names go into a path, so nothing that could change that path is let through.
fn checked(id: &str) -> Result<&str, String> {
    let fits = |byte: u8| byte.is_ascii_alphanumeric() || b"_.-:".contains(&byte);
    let starts_well = id.bytes().next().is_some_and(|byte| byte.is_ascii_alphanumeric());
    if starts_well && id.bytes().all(fits) { Ok(id) } else { Err("That isn’t a Docker name.".into()) }
}

/// The request for one item. Nothing is ever forced, so Docker refuses what is in use.
fn request_for(kind: DockerKind, action: DockerAction, id: &str) -> Result<(Method, String), String> {
    let id = checked(id)?;
    let path = match kind {
        DockerKind::Container => "containers",
        DockerKind::Image => "images",
        DockerKind::Volume => "volumes",
        DockerKind::Network => "networks",
        DockerKind::Project => return Err("A project isn’t a single item.".into()),
    };
    let verb = match action {
        DockerAction::Remove => return Ok((Method::DELETE, format!("/{path}/{id}"))),
        _ if kind != DockerKind::Container => return Err("Only containers start and stop.".into()),
        DockerAction::Start => "start",
        DockerAction::Stop => "stop",
        DockerAction::Restart => "restart",
    };
    Ok((Method::POST, format!("/{path}/{id}/{verb}")))
}

/// Compose keeps its own order between services, so projects go through its command.
fn compose(project: &str, action: DockerAction) -> Result<Vec<String>, String> {
    let action = match action {
        DockerAction::Start => "start",
        DockerAction::Stop => "stop",
        DockerAction::Restart => "restart",
        // Its containers and networks. Volumes hold data, so they stay.
        DockerAction::Remove => "down",
    };
    Ok(["compose", "-p", checked(project)?, action].map(String::from).to_vec())
}

fn run_compose(args: &[String]) -> Result<(), String> {
    let done = std::process::Command::new(find_here(&DOCKER).as_deref().unwrap_or(DOCKER.name))
        .args(args)
        .current_dir("/")
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|error| format!("Couldn’t run docker compose: {error}"))?;
    if done.status.success() { Ok(()) } else { Err(last_line(&String::from_utf8_lossy(&done.stderr))) }
}

fn last_line(said: &str) -> String {
    let last = said.lines().rev().find(|line| !line.trim().is_empty());
    last.unwrap_or("docker compose failed without a reason.").trim().to_owned()
}

#[tauri::command]
pub async fn docker_act(
    shares: State<'_, Shares>,
    machine: Option<String>,
    kind: DockerKind,
    action: DockerAction,
    id: String,
) -> Result<(), String> {
    if kind == DockerKind::Project {
        let args = compose(&id, action)?;
        let server = machine.as_deref().map(|machine| shares.find(machine)).transpose()?;
        let run = move || {
            // The server's own compose, as its files and settings are there too.
            let Some(server) = server else { return run_compose(&args) };
            let done = server.run_words(&server.docker_words(&args)?, ACT_TIMEOUT)?;
            if done.ok { Ok(()) } else { Err(last_line(&done.said)) }
        };
        return spawn_blocking(run).await.map_err(|error| error.to_string())?;
    }
    let (method, path) = request_for(kind, action, &id)?;
    let place = place(&shares, machine.as_deref()).await?;
    call(&place, method, &path, Some(ACT_TIMEOUT)).await.map(drop)
}

/// Takes apart what a container printed. Without a terminal of its own, Docker puts
/// eight bytes before each piece: which stream it is, and how long.
struct Lines {
    framed: bool,
    header: Vec<u8>,
    left: usize,
    line: Vec<u8>,
}

impl Lines {
    fn new(framed: bool) -> Self {
        Self { framed, header: Vec::new(), left: 0, line: Vec::new() }
    }

    /// The lines these bytes complete, still as bytes: most of a flood is never shown.
    fn push(&mut self, mut bytes: &[u8]) -> Vec<Vec<u8>> {
        let mut lines = Vec::new();
        while !bytes.is_empty() {
            if self.framed && self.left == 0 {
                let (head, rest) = bytes.split_at(bytes.len().min(8 - self.header.len()));
                self.header.extend(head);
                bytes = rest;
                if let [_, _, _, _, a, b, c, d] = self.header[..] {
                    self.left = u32::from_be_bytes([a, b, c, d]) as usize;
                    self.header.clear();
                }
                continue;
            }
            let here = if self.framed { bytes.len().min(self.left) } else { bytes.len() };
            let end = bytes[..here].iter().position(|&byte| byte == b'\n');
            let text = &bytes[..end.unwrap_or(here)];
            self.line.extend(&text[..text.len().min(MAX_LINE - self.line.len())]);
            let used = end.map_or(here, |end| end + 1);
            self.left = self.left.saturating_sub(used);
            bytes = &bytes[used..];
            if end.is_some() {
                lines.push(self.take());
            }
        }
        lines
    }

    fn take(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.line)
    }
}

/// Without colours and other control sequences, which a list of lines can't show.
fn plain(line: &[u8]) -> String {
    let line = String::from_utf8_lossy(line);
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(char) = chars.next() {
        if char == '\x1b' {
            match chars.next() {
                Some('[') => while chars.next().is_some_and(|next| !('@'..='~').contains(&next)) {},
                Some(']') => while chars.next().is_some_and(|next| next != '\x07' && next != '\x1b') {},
                _ => {}
            }
        } else if char == '\t' || !char.is_control() {
            out.push(char);
        }
    }
    out
}

/// The newest lines since the last batch.
#[derive(Default)]
struct Batch {
    lines: VecDeque<Vec<u8>>,
    bytes: usize,
    skipped: usize,
}

impl Batch {
    fn add(&mut self, lines: Vec<Vec<u8>>) {
        for line in lines {
            self.bytes += line.len();
            self.lines.push_back(line);
            while self.lines.len() > BATCH_LINES || (self.bytes > BATCH_BYTES && self.lines.len() > 1) {
                self.bytes -= self.lines.pop_front().map_or(0, |line| line.len());
                self.skipped += 1;
            }
        }
    }

    fn take(&mut self) -> DockerEvent {
        let Self { lines, skipped, .. } = std::mem::take(self);
        DockerEvent::Lines { lines: lines.iter().map(|line| plain(line)).collect(), skipped }
    }
}

async fn follow_events(place: &Place, send: &impl Fn(DockerEvent) -> bool) -> Result<(), String> {
    let mut response = call(place, Method::GET, "/events", None).await?;
    // Whatever changed before the stream was open is caught by one look now.
    if !send(DockerEvent::Changed) {
        return Ok(());
    }
    while let Some(chunk) = response.chunk().await.map_err(|_| "The connection to Docker broke off.")? {
        // Health checks and shells come and go without changing any list.
        let news = String::from_utf8_lossy(&chunk);
        let quiet = |line: &str| line.contains("\"Action\":\"exec_");
        if news.lines().any(|line| !line.trim().is_empty() && !quiet(line)) && !send(DockerEvent::Changed) {
            break;
        }
    }
    Ok(())
}

/// A container's log, read straight from the socket. Docker sends every line of a busy log as
/// a chunk of its own, and taking those one by one costs far more than reading them. HTTP/1.0
/// has no chunks, so what waits is read in one go.
struct Log {
    stream: UnixStream,
    buffer: Vec<u8>,
    lines: Lines,
}

const BROKEN: &str = "The connection to Docker broke off.";

impl Log {
    async fn open(place: &Place, container: &str, tail: u32, follow: bool) -> Result<Self, String> {
        let container = checked(container)?;
        let details = list(place, &format!("/containers/{container}/json")).await?;
        let framed = !details["Config"]["Tty"].as_bool().unwrap_or(false);
        let follow = u8::from(follow);
        let path = format!("/containers/{container}/logs?follow={follow}&stdout=1&stderr=1&tail={tail}");
        Self::request(place, &path, framed).await
    }

    async fn request(place: &Place, path: &str, framed: bool) -> Result<Self, String> {
        let request = format!("GET {path} HTTP/1.0\r\nHost: docker\r\n\r\n");
        let mut stream = UnixStream::connect(&place.socket).await.map_err(|_| BROKEN)?;
        stream.write_all(request.as_bytes()).await.map_err(|_| BROKEN)?;
        let mut log = Self { stream, buffer: Vec::with_capacity(READ), lines: Lines::new(framed) };
        let mut head = Vec::new();
        let end = loop {
            if log.fill().await? == 0 || head.len() > MAX_LINE {
                return Err(BROKEN.into());
            }
            head.append(&mut log.buffer);
            if let Some(end) = head.windows(4).position(|four| four == b"\r\n\r\n") {
                break end + 4;
            }
        };
        let body = head.split_off(end);
        if head.split(|&byte| byte == b' ').nth(1) != Some(b"200") {
            let said = serde_json::from_slice::<Value>(&body).ok();
            let message = said.and_then(|said| said["message"].as_str().map(String::from));
            return Err(message.unwrap_or_else(|| "Docker couldn’t open this log.".into()));
        }
        log.buffer = body;
        Ok(log)
    }

    /// Reads what waits, if nothing is left from before. Nothing at all means the end.
    async fn fill(&mut self) -> Result<usize, String> {
        if self.buffer.is_empty() {
            self.buffer.reserve(READ);
            self.stream.read_buf(&mut self.buffer).await.map_err(|_| BROKEN)?;
        }
        Ok(self.buffer.len())
    }

    /// The next whole lines, which may be none yet, or `None` at the end. Safe to give up on halfway.
    async fn next(&mut self) -> Result<Option<Vec<Vec<u8>>>, String> {
        if self.fill().await? > 0 {
            let lines = self.lines.push(&self.buffer);
            self.buffer.clear();
            return Ok(Some(lines));
        }
        let last = self.lines.take();
        Ok((!last.is_empty()).then(|| vec![last]))
    }
}

async fn follow_logs(place: &Place, container: &str, tail: u32, send: &impl Fn(DockerEvent) -> bool) -> Result<(), String> {
    let mut log = Log::open(place, container, tail, true).await?;
    let mut batch = Batch::default();
    let mut due = Instant::now();
    loop {
        let next = if batch.lines.is_empty() {
            log.next().await?
        } else {
            match tokio::time::timeout_at(due.into(), log.next()).await {
                Ok(next) => next?,
                Err(_) => Some(Vec::new()),
            }
        };
        if batch.lines.is_empty() {
            due = Instant::now() + BATCH_TIME;
        }
        let over = next.is_none();
        batch.add(next.unwrap_or_default());
        if !batch.lines.is_empty() && (over || Instant::now() >= due) && !send(batch.take()) {
            return Ok(());
        }
        if over {
            return Ok(());
        }
    }
}

/// The last lines of a log, once.
#[tauri::command]
pub async fn docker_logs(
    shares: State<'_, Shares>,
    machine: Option<String>,
    container: String,
    tail: u32,
) -> Result<Vec<String>, String> {
    let place = place(&shares, machine.as_deref()).await?;
    let read = async {
        let mut log = Log::open(&place, &container, tail.min(BATCH_LINES as u32), false).await?;
        let mut batch = Batch::default();
        while let Some(lines) = log.next().await? {
            batch.add(lines);
        }
        Ok(batch.lines.iter().map(|line| plain(line)).collect())
    };
    tokio::time::timeout(LIST_TIMEOUT, read).await.map_err(|_| "Docker took too long to answer.")?
}

/// Follows a container's log, or Docker's own events without one, until `unfollow_docker`.
#[tauri::command]
pub fn follow_docker(
    app: AppHandle,
    follows: State<Follows>,
    id: String,
    machine: Option<String>,
    container: Option<String>,
    tail: u32,
    channel: Channel<DockerEvent>,
) {
    let task = spawn(async move {
        let send = |event| channel.send(event).is_ok();
        let follow = async {
            let place = place(&app.state::<Shares>(), machine.as_deref()).await?;
            match &container {
                Some(container) => follow_logs(&place, container, tail, &send).await,
                None => follow_events(&place, &send).await,
            }
        };
        let ended = follow.await;
        send(DockerEvent::Ended { error: ended.err() });
    });
    if let Some(old) = guard(&follows.0).insert(id, task) {
        old.abort();
    }
}

/// Follows the log of all of a service's tasks, or of one, until `unfollow_docker`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn follow_service(app: AppHandle, follows: State<Follows>, id: String, machine: Option<String>, service: String, task: Option<String>, tail: u32, channel: Channel<DockerEvent>) {
    let task = spawn(async move {
        let send = |event| channel.send(event).is_ok();
        let follow = async {
            let place = place(&app.state::<Shares>(), machine.as_deref()).await?;
            swarm::follow_logs(&place, &service, task.as_deref(), tail, &send).await
        };
        let ended = follow.await;
        send(DockerEvent::Ended { error: ended.err() });
    });
    if let Some(old) = guard(&follows.0).insert(id, task) {
        old.abort();
    }
}

#[tauri::command]
pub fn unfollow_docker(follows: State<Follows>, id: &str) {
    if let Some(task) = guard(&follows.0).remove(id) {
        task.abort();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn frame(text: &str) -> Vec<u8> {
        let mut bytes = vec![1, 0, 0, 0];
        bytes.extend((text.len() as u32).to_be_bytes());
        bytes.extend(text.as_bytes());
        bytes
    }

    #[test]
    fn a_rootless_socket_is_used_only_without_the_system_one() {
        let folder = tempfile::tempdir().unwrap();
        let system = folder.path().join("system.sock");
        let rootless = folder.path().join("docker.sock");
        let found = || socket_for("", &system, Some(folder.path()));
        assert_eq!(found(), system);
        std::fs::write(&rootless, "").unwrap();
        assert_eq!(found(), rootless);
        std::fs::write(&system, "").unwrap();
        assert_eq!(found(), system);
        assert_eq!(socket_for("unix:///a.sock", &system, None), Path::new("/a.sock"));
    }

    #[test]
    fn puts_log_lines_together_however_they_are_cut() {
        let mut bytes = frame("one\ntw");
        bytes.extend(frame("o\r\n\x1b[31mred\x1b[0m\n"));
        let mut lines = Lines::new(true);
        let read: Vec<String> = bytes.chunks(3).flat_map(|chunk| lines.push(chunk)).map(|line| plain(&line)).collect();
        assert_eq!(read, ["one", "two", "red"]);
        assert_eq!(Lines::new(false).push(b"plain\n\nmore\n"), [&b"plain"[..], b"", b"more"]);
    }

    #[test]
    fn cuts_a_line_that_never_ends() {
        let mut lines = Lines::new(false);
        lines.push(&vec![b'x'; MAX_LINE * 3]);
        assert_eq!(lines.push(b"\n")[0].len(), MAX_LINE);
    }

    #[test]
    fn a_batch_keeps_the_newest_and_counts_the_rest() {
        let mut batch = Batch::default();
        batch.add((0..BATCH_LINES + 5).map(|number| number.to_string().into_bytes()).collect());
        let DockerEvent::Lines { lines, skipped } = batch.take() else { panic!() };
        assert_eq!((lines.len(), lines[0].as_str(), skipped), (BATCH_LINES, "5", 5));
        batch.add(vec![vec![b'x'; BATCH_BYTES]; 3]);
        assert_eq!((batch.lines.len(), batch.skipped), (1, 2));
    }

    #[test]
    fn memory_leaves_out_files_kept_while_there_is_room() {
        let stats = json!({"cpu_stats": {"cpu_usage": {"total_usage": 5}}, "memory_stats": {"usage": 100, "stats": {"inactive_file": 30}}});
        let usage = usage_of("a".into(), "web".into(), 7, &stats);
        assert_eq!((usage.cpu_time, usage.memory, usage.at), (5, 70, 7));
        assert_eq!(usage_of("a".into(), "web".into(), 7, &json!({})).memory, 0);
    }

    #[test]
    fn knows_who_uses_what() {
        let containers = json!([{
            "Id": "c1", "Names": ["/maple"], "Image": "birch:1", "ImageID": "i1", "State": "running", "Status": "Up 1 second",
            "Ports": [
                { "PrivatePort": 80, "PublicPort": 8080, "IP": "0.0.0.0" },
                { "PrivatePort": 80, "PublicPort": 8080, "IP": "::" },
                { "PrivatePort": 443 },
            ],
            "Labels": { PROJECT: "forest", SERVICE: "web" },
            "Mounts": [{ "Type": "volume", "Name": "v1" }],
            "NetworkSettings": { "Networks": { "forest": { "NetworkID": "n1" } } },
        }]);
        let images = json!([{ "Id": "i2", "RepoTags": null, "Size": 5 }, { "Id": "i1", "RepoTags": ["birch:1"], "Size": 7 }]);
        let volumes = json!({ "Volumes": [{ "Name": "v1", "Driver": "local", "Labels": null }] });
        let networks = json!([{ "Id": "n0", "Name": "bridge", "Driver": "bridge" }, { "Id": "n1", "Name": "forest", "Driver": "bridge" }]);
        let state = read_state(&containers, &images, &volumes, &networks);
        assert_eq!(state.containers[0].name, "maple");
        assert_eq!(state.containers[0].ports, ["8080:80"]);
        assert_eq!(state.containers[0].project.as_deref(), Some("forest"));
        // The one without a name comes last, and Docker's own networks do too.
        assert_eq!((state.images[0].id.as_str(), &state.images[0].used_by), ("i1", &vec!["maple".to_owned()]));
        assert!(state.images[1].used_by.is_empty());
        assert_eq!(state.volumes[0].used_by, ["maple"]);
        assert_eq!((state.networks[0].name.as_str(), &state.networks[0].used_by), ("forest", &vec!["maple".to_owned()]));
        assert!(state.networks[1].built_in);
        let mut state = state;
        note_services(&mut state, &json!([{ "Spec": { "Name": "web", "TaskTemplate": { "Networks": [{ "Target": "n1" }] } } }]));
        assert_eq!(state.networks[0].used_by, ["web"]);
    }

    #[test]
    fn reads_empty_lists() {
        let none = read_state(&json!([]), &json!([]), &json!({ "Volumes": null }), &json!([]));
        assert!(none.containers.is_empty() && none.volumes.is_empty());
    }

    #[test]
    fn never_forces_and_never_leaves_its_path() {
        let (method, path) = request_for(DockerKind::Volume, DockerAction::Remove, "forest_data").unwrap();
        assert_eq!((method, path.as_str()), (Method::DELETE, "/volumes/forest_data"));
        for bad in ["", "../images/x", "a/b", "a?force=1", "-f", ".."] {
            assert!(request_for(DockerKind::Container, DockerAction::Remove, bad).is_err(), "{bad}");
            assert!(compose(bad, DockerAction::Remove).is_err(), "{bad}");
        }
        assert!(request_for(DockerKind::Image, DockerAction::Start, "a").is_err());
        assert_eq!(compose("forest", DockerAction::Remove).unwrap(), ["compose", "-p", "forest", "down"]);
    }
}
