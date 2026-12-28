//! What a Docker swarm has, as its managers tell it. A service's settings often hold passwords, so
//! only the fields that are shown ever leave this file.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;
use ts_rs::TS;

use super::{ACT_TIMEOUT, BATCH_LINES, BATCH_TIME, Batch, DockerEvent, Log, Place, checked, items, list, place, send_with, text, together};
use crate::share::Shares;

const STACK: &str = "com.docker.stack.namespace";

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SwarmNode {
    id: String,
    name: String,
    manager: bool,
    leader: bool,
    /// active, pause or drain.
    availability: String,
    /// ready, down, unknown or disconnected.
    state: String,
    /// A manager that the others can't reach.
    unreachable: bool,
    address: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SwarmService {
    id: String,
    name: String,
    stack: Option<String>,
    image: String,
    /// replicated, global or job.
    mode: String,
    #[ts(type = "number")]
    wanted: u64,
    #[ts(type = "number")]
    running: u64,
    ports: Vec<String>,
    /// How the last update or rollback stands, such as updating or rollback_completed.
    update: Option<String>,
    /// How many tasks an update replaces at a time. None stands for all of them.
    #[ts(type = "number")]
    parallel: u64,
    /// What it would go back to, if Docker kept it.
    previous: Option<Previous>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct Previous {
    image: String,
    #[ts(type = "number | null")]
    wanted: Option<u64>,
}

#[derive(Clone, Copy, Debug, Deserialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum ServiceChange {
    Scale { replicas: u32 },
    /// Its tasks are replaced, with the same settings.
    Update,
    Rollback,
    Remove,
}

#[derive(Clone, Copy, Debug, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum NodeChange {
    Drain,
    Activate,
    /// Only one that is down and no manager. Nothing is forced.
    Remove,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SwarmTask {
    id: String,
    service: String,
    /// Which replica it is. A service on every node has none.
    #[ts(type = "number | null")]
    slot: Option<u64>,
    node: String,
    /// What it is meant to be, such as running or shutdown.
    wanted: String,
    state: String,
    /// When it came into this state, by the server's clock, as RFC 3339.
    at: String,
    /// Why it failed or waits, in Docker's words.
    reason: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum DockerSwarm {
    None,
    Locked,
    /// It takes part, but only a manager can tell about the swarm.
    Worker { managers: Vec<String> },
    Broken { error: String },
    Manager {
        /// The server's time, to count ages by.
        now: String,
        nodes: Vec<SwarmNode>,
        services: Vec<SwarmService>,
        tasks: Vec<SwarmTask>,
    },
}

fn filled(value: &Value) -> Option<String> {
    value.as_str().filter(|text| !text.is_empty()).map(String::from)
}

/// Its part in a swarm, or `None` for a manager, whose lists are still to be read.
fn role(info: &Value) -> Option<DockerSwarm> {
    let swarm = &info["Swarm"];
    match swarm["LocalNodeState"].as_str().unwrap_or_default() {
        "" | "inactive" => Some(DockerSwarm::None),
        "locked" => Some(DockerSwarm::Locked),
        "active" if swarm["ControlAvailable"] == true => None,
        "active" => {
            let mut managers: Vec<String> = items(&swarm["RemoteManagers"])
                .filter_map(|manager| filled(&manager["Addr"]))
                .map(|address| address.rsplit_once(':').map_or(address.clone(), |(host, _)| host.to_owned()))
                .collect();
            managers.sort();
            Some(DockerSwarm::Worker { managers })
        }
        state => Some(DockerSwarm::Broken { error: filled(&swarm["Error"]).unwrap_or_else(|| format!("Its swarm is {state}.")) }),
    }
}

fn node(item: &Value) -> SwarmNode {
    let name = filled(&item["Spec"]["Name"]).or_else(|| filled(&item["Description"]["Hostname"]));
    let id = text(&item["ID"]);
    SwarmNode {
        name: name.unwrap_or_else(|| id.clone()),
        id,
        manager: item["Spec"]["Role"] == "manager",
        leader: item["ManagerStatus"]["Leader"] == true,
        availability: text(&item["Spec"]["Availability"]),
        state: text(&item["Status"]["State"]),
        unreachable: item["ManagerStatus"]["Reachability"] == "unreachable",
        address: text(&item["Status"]["Addr"]),
    }
}

fn task(item: &Value) -> SwarmTask {
    let status = &item["Status"];
    let state = text(&status["State"]);
    // A running task says “started”, which is no reason for anything.
    let reason = filled(&status["Err"]).or_else(|| filled(&status["Message"]).filter(|_| matches!(state.as_str(), "failed" | "rejected" | "pending")));
    SwarmTask {
        id: text(&item["ID"]),
        service: text(&item["ServiceID"]),
        slot: item["Slot"].as_u64().filter(|slot| *slot > 0),
        node: text(&item["NodeID"]),
        wanted: text(&item["DesiredState"]),
        state,
        at: text(&status["Timestamp"]),
        reason,
    }
}

fn service(item: &Value, tasks: &[SwarmTask]) -> SwarmService {
    let spec = &item["Spec"];
    let id = text(&item["ID"]);
    let mode = if !spec["Mode"]["Replicated"].is_null() {
        "replicated"
    } else if !spec["Mode"]["Global"].is_null() {
        "global"
    } else {
        "job"
    };
    let own = || tasks.iter().filter(|task| task.service == id && task.wanted == "running");
    // Docker counts them itself since 20.10.
    let status = &item["ServiceStatus"];
    let wanted = status["DesiredTasks"].as_u64().or_else(|| spec["Mode"]["Replicated"]["Replicas"].as_u64()).unwrap_or_else(|| own().count() as u64);
    let running = status["RunningTasks"].as_u64().unwrap_or_else(|| own().filter(|task| task.state == "running").count() as u64);
    let mut ports: Vec<String> = items(&item["Endpoint"]["Ports"])
        .filter_map(|port| Some(format!("{}:{}", port["PublishedPort"].as_u64()?, port["TargetPort"].as_u64()?)))
        .collect();
    ports.sort();
    ports.dedup();
    // The digest that Docker pins it to says nothing to a person.
    let image = |spec: &Value| text(&spec["TaskTemplate"]["ContainerSpec"]["Image"]).split('@').next().unwrap_or_default().to_owned();
    let previous = &item["PreviousSpec"];
    SwarmService {
        name: text(&spec["Name"]),
        stack: filled(&spec["Labels"][STACK]),
        image: image(spec),
        parallel: spec["UpdateConfig"]["Parallelism"].as_u64().unwrap_or(1),
        previous: previous.is_object().then(|| Previous { image: image(previous), wanted: previous["Mode"]["Replicated"]["Replicas"].as_u64() }),
        mode: mode.into(),
        wanted,
        running,
        ports,
        update: filled(&item["UpdateStatus"]["State"]),
        id,
    }
}

fn manager(info: &Value, nodes: &Value, services: &Value, tasks: &Value) -> DockerSwarm {
    let tasks: Vec<SwarmTask> = items(tasks).map(task).collect();
    let mut nodes: Vec<SwarmNode> = items(nodes).map(node).collect();
    nodes.sort_by(|a, b| (&a.name, &a.id).cmp(&(&b.name, &b.id)));
    let mut services: Vec<SwarmService> = items(services).map(|item| service(item, &tasks)).collect();
    services.sort_by(|a, b| a.name.cmp(&b.name));
    DockerSwarm::Manager { now: text(&info["SystemTime"]), nodes, services, tasks }
}

async fn read(place: &Place) -> Result<DockerSwarm, String> {
    let info = list(place, "/info").await?;
    if let Some(other) = role(&info) {
        return Ok(other);
    }
    let [nodes, services, tasks] = together(place, ["/nodes", "/services?status=true", "/tasks"]).await?;
    Ok(manager(&info, &nodes, &services, &tasks))
}

#[tauri::command]
pub async fn docker_swarm(shares: State<'_, Shares>, machine: Option<String>) -> Result<DockerSwarm, String> {
    read(&place(&shares, machine.as_deref()).await?).await
}

/// The tasks of one service, which is looked at more often than all the rest.
#[tauri::command]
pub async fn docker_tasks(shares: State<'_, Shares>, machine: Option<String>, service: String) -> Result<Vec<SwarmTask>, String> {
    // The filter is `{"service":["…"]}`.
    let path = format!("/tasks?filters=%7B%22service%22%3A%5B%22{}%22%5D%7D", checked(&service)?);
    let tasks = list(&place(&shares, machine.as_deref()).await?, &path).await?;
    Ok(items(&tasks).map(task).collect())
}

/// The settings to send back for a change. All but what changes goes back as it came.
fn changed(mut spec: Value, change: ServiceChange) -> Result<Value, String> {
    match change {
        ServiceChange::Scale { replicas } => {
            let replicated = spec["Mode"]["Replicated"].as_object_mut().ok_or("This service has no number of replicas to change.")?;
            replicated.insert("Replicas".into(), replicas.into());
        }
        ServiceChange::Update => {
            let template = spec["TaskTemplate"].as_object_mut().ok_or("Docker sent something the app can’t read.")?;
            let force = template.get("ForceUpdate").and_then(Value::as_u64).unwrap_or(0);
            template.insert("ForceUpdate".into(), (force + 1).into());
        }
        // Docker takes the earlier settings itself, and a removal sends none.
        ServiceChange::Rollback | ServiceChange::Remove => {}
    }
    Ok(spec)
}

#[tauri::command]
pub async fn docker_service(shares: State<'_, Shares>, machine: Option<String>, service: String, change: ServiceChange) -> Result<(), String> {
    let place = place(&shares, machine.as_deref()).await?;
    let id = checked(&service)?;
    if matches!(change, ServiceChange::Remove) {
        return send_with(&place, Method::DELETE, &format!("/services/{id}"), None, Some(ACT_TIMEOUT)).await.map(drop).map_err(|error| refused("It", error));
    }
    let mut found = list(&place, &format!("/services/{id}")).await?;
    let version = found["Version"]["Index"].as_u64().ok_or("Docker sent something the app can’t read.")?;
    let name = text(&found["Spec"]["Name"]);
    let spec = changed(found["Spec"].take(), change)?;
    let back = if matches!(change, ServiceChange::Rollback) { "&rollback=previous" } else { "" };
    let path = format!("/services/{id}/update?version={version}{back}");
    send_with(&place, Method::POST, &path, Some(&spec), Some(ACT_TIMEOUT)).await.map(drop).map_err(|error| {
        refused(&name, error)
    })
}

/// Docker's own words, without what only its programmers need.
fn plain(error: String) -> String {
    match error.split_once(" desc = ") {
        Some((start, said)) if start.starts_with("rpc error:") => said.to_owned(),
        _ => error,
    }
}

fn refused(name: &str, error: String) -> String {
    if error.contains("out of sequence") {
        format!("{name} was just changed elsewhere, so nothing was done. Look, then try again.")
    } else if error.contains("is not down") {
        format!("{name} is up again, so it wasn’t removed.")
    } else if error.contains("is a cluster manager") {
        format!("{name} is a manager, so it wasn’t removed.")
    } else if error.ends_with("not found") {
        "It was removed meanwhile, so nothing was done.".into()
    } else {
        plain(error)
    }
}

#[tauri::command]
pub async fn docker_node(shares: State<'_, Shares>, machine: Option<String>, node: String, change: NodeChange) -> Result<(), String> {
    let place = place(&shares, machine.as_deref()).await?;
    let id = checked(&node)?;
    let mut found = list(&place, &format!("/nodes/{id}")).await.map_err(|error| refused("It", error))?;
    let name = self::node(&found).name;
    let sent = if matches!(change, NodeChange::Remove) {
        send_with(&place, Method::DELETE, &format!("/nodes/{id}"), None, Some(ACT_TIMEOUT)).await
    } else {
        let version = found["Version"]["Index"].as_u64().ok_or("Docker sent something the app can’t read.")?;
        let mut spec = found["Spec"].take();
        let availability = if matches!(change, NodeChange::Drain) { "drain" } else { "active" };
        spec.as_object_mut().ok_or("Docker sent something the app can’t read.")?.insert("Availability".into(), availability.into());
        send_with(&place, Method::POST, &format!("/nodes/{id}/update?version={version}"), Some(&spec), Some(ACT_TIMEOUT)).await
    };
    sent.map(drop).map_err(|error| refused(&name, error))
}

/// How long the first lines of a service's log are gathered, to put them in order of time.
const QUIET: Duration = Duration::from_millis(300);
const GATHER: Duration = Duration::from_secs(1);

/// The time, the task and the text of a line, which Docker sends as `time name=value,… text`.
fn parts(line: &[u8]) -> Option<(&[u8], &str, &[u8])> {
    let mut parts = line.splitn(3, |&byte| byte == b' ');
    let (time, about) = (parts.next()?, std::str::from_utf8(parts.next()?).ok()?);
    let task = about.split(',').find_map(|one| one.strip_prefix("com.docker.swarm.task.id="))?;
    Some((time, task, parts.next().unwrap_or_default()))
}

/// What stands before a task's lines, such as `api.3`, or the node where it runs on every one.
async fn label(place: &Place, service: &str, task: &Value) -> String {
    if let Some(slot) = task["Slot"].as_u64().filter(|slot| *slot > 0) {
        return format!("{service}.{slot}");
    }
    let node = match checked(task["NodeID"].as_str().unwrap_or_default()) {
        Ok(id) => list(place, &format!("/nodes/{id}")).await.ok().and_then(|node| filled(&node["Description"]["Hostname"])),
        Err(_) => None,
    };
    format!("{service}.{}", node.unwrap_or_else(|| text(&task["ID"])))
}

/// The line with its task's name before it.
async fn named(place: &Place, service: &str, labels: &mut HashMap<String, String>, line: Vec<u8>) -> Vec<u8> {
    let Some((_, task, said)) = parts(&line) else { return line };
    if !labels.contains_key(task) {
        let found = match checked(task) {
            Ok(id) => list(place, &format!("/tasks/{id}")).await.unwrap_or_default(),
            Err(_) => Value::Null,
        };
        labels.insert(task.to_owned(), label(place, service, &found).await);
    }
    [labels[task].as_bytes(), b"  ", said].concat()
}

/// All tasks' lines from one stream, which takes in those that start later.
pub(super) async fn follow_logs(place: &Place, service: &str, task: Option<&str>, tail: u32, send: &impl Fn(DockerEvent) -> bool) -> Result<(), String> {
    let id = checked(service)?;
    let found = list(place, &format!("/services/{id}")).await?;
    let name = text(&found["Spec"]["Name"]);
    let framed = found["Spec"]["TaskTemplate"]["ContainerSpec"]["TTY"] != true;
    let of = match task {
        Some(task) => format!("tasks/{}", checked(task)?),
        None => format!("services/{id}"),
    };
    let path = format!("/{of}/logs?follow=1&stdout=1&stderr=1&timestamps=1&details=1&tail={tail}");
    let mut log = Log::request(place, &path, framed).await?;
    let mut labels = HashMap::new();

    let started = Instant::now();
    let mut first: Vec<Vec<u8>> = Vec::new();
    let mut over = false;
    while !over && first.len() < BATCH_LINES && started.elapsed() < GATHER {
        let wait = if first.is_empty() { GATHER } else { QUIET };
        match tokio::time::timeout(wait, log.next()).await {
            Ok(next) => match next? {
                Some(lines) => first.extend(lines),
                None => over = true,
            },
            Err(_) => break,
        }
    }
    // Docker sends each task's earlier lines in a block of its own.
    first.sort_by(|a, b| parts(a).map(|part| part.0).cmp(&parts(b).map(|part| part.0)));

    let mut batch = Batch::default();
    let mut waiting = first;
    let mut due = Instant::now();
    loop {
        if batch.lines.is_empty() && !waiting.is_empty() {
            due = Instant::now() + BATCH_TIME;
        }
        let mut lines = Vec::with_capacity(waiting.len());
        for line in waiting.drain(..) {
            lines.push(named(place, &name, &mut labels, line).await);
        }
        batch.add(lines);
        if !batch.lines.is_empty() && (over || Instant::now() >= due) && !send(batch.take()) {
            return Ok(());
        }
        if over {
            return Ok(());
        }
        let next = if batch.lines.is_empty() {
            log.next().await?
        } else {
            match tokio::time::timeout_at(due.into(), log.next()).await {
                Ok(next) => next?,
                Err(_) => Some(Vec::new()),
            }
        };
        over = next.is_none();
        waiting = next.unwrap_or_default();
    }
}

/// A secret or a config by its name and date. Docker sends a config's contents along, which stay here.
#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SwarmStored {
    id: String,
    name: String,
    /// As RFC 3339.
    created: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub struct SwarmVault {
    secrets: Vec<SwarmStored>,
    configs: Vec<SwarmStored>,
}

fn stored(list: &Value) -> Vec<SwarmStored> {
    let mut found: Vec<SwarmStored> = items(list).map(|item| SwarmStored { id: text(&item["ID"]), name: text(&item["Spec"]["Name"]), created: text(&item["CreatedAt"]) }).collect();
    found.sort_by(|a, b| a.name.cmp(&b.name));
    found
}

#[tauri::command]
pub async fn docker_vault(shares: State<'_, Shares>, machine: Option<String>) -> Result<SwarmVault, String> {
    let [secrets, configs] = together(&place(&shares, machine.as_deref()).await?, ["/secrets", "/configs"]).await?;
    Ok(SwarmVault { secrets: stored(&secrets), configs: stored(&configs) })
}

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct StackPart {
    id: String,
    name: String,
}

/// What a stack is made of: what bears its label.
#[derive(Clone, Debug, PartialEq, Deserialize, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct StackParts {
    services: Vec<StackPart>,
    secrets: Vec<StackPart>,
    configs: Vec<StackPart>,
    networks: Vec<StackPart>,
}

#[derive(Clone, Debug, PartialEq, Serialize, TS)]
#[ts(export, export_to = "bindings.ts")]
pub struct StackLeft {
    name: String,
    /// Docker's words for why it is still there.
    reason: String,
    /// service, secret, config or network.
    kind: String,
}

fn parts_of(stack: &str, services: &Value, secrets: &Value, configs: &Value, networks: &Value) -> StackParts {
    let within = |list: &Value| {
        items(list)
            .filter(|item| item["Spec"]["Labels"][STACK] == stack)
            .map(|item| StackPart { id: text(&item["ID"]), name: text(&item["Spec"]["Name"]) })
            .collect()
    };
    StackParts {
        services: within(services),
        secrets: within(secrets),
        configs: within(configs),
        networks: items(networks)
            .filter(|item| item["Scope"] == "swarm" && item["Labels"][STACK] == stack)
            .map(|item| StackPart { id: text(&item["Id"]), name: text(&item["Name"]) })
            .collect(),
    }
}

#[tauri::command]
pub async fn docker_stack(shares: State<'_, Shares>, machine: Option<String>, stack: String) -> Result<StackParts, String> {
    let place = place(&shares, machine.as_deref()).await?;
    let [services, secrets, configs, networks] = together(&place, ["/services", "/secrets", "/configs", "/networks"]).await?;
    Ok(parts_of(&stack, &services, &secrets, &configs, &networks))
}

/// How long a network may stay in use by tasks that are still stopping.
const LETTING_GO: Duration = Duration::from_secs(20);

fn users_of(services: &Value, network: &str) -> Vec<String> {
    items(services)
        .filter(|service| items(&service["Spec"]["TaskTemplate"]["Networks"]).any(|joined| joined["Target"] == network))
        .map(|service| text(&service["Spec"]["Name"]))
        .collect()
}

/// Who uses a secret or a config, as Docker names them when it refuses.
fn used_by(error: &str) -> Option<String> {
    let (_, users) = error.split_once("is in use by the following service")?;
    Some(format!("used by {}", users.trim_start_matches('s').trim_start_matches(':').trim().trim_end_matches('.')))
}

/// Removes what was asked about and nothing else, by ID. Returns what is still there.
#[tauri::command]
pub async fn docker_remove_stack(shares: State<'_, Shares>, machine: Option<String>, parts: StackParts) -> Result<Vec<StackLeft>, String> {
    let place = place(&shares, machine.as_deref()).await?;
    let StackParts { services, secrets, configs, networks } = parts;
    let until = Instant::now() + LETTING_GO;
    let mut left = Vec::new();
    for (kind, theirs) in [("service", services), ("secret", secrets), ("config", configs), ("network", networks)] {
        for part in theirs {
            let path = format!("/{kind}s/{}", checked(&part.id)?);
            loop {
                let Err(error) = send_with(&place, Method::DELETE, &path, None, Some(ACT_TIMEOUT)).await else { break };
                if error.ends_with("not found") {
                    break;
                }
                let mut reason = used_by(&error).unwrap_or_else(|| plain(error.clone()));
                if kind == "network" && error.contains("in use") {
                    // A service that stays won't let go of it, and tasks that stop will.
                    let users = list(&place, "/services").await.map(|services| users_of(&services, &part.id)).unwrap_or_default();
                    if !users.is_empty() {
                        reason = format!("used by {}", users.join(", "));
                    } else if Instant::now() < until {
                        tokio::time::sleep(Duration::from_millis(500)).await;
                        continue;
                    }
                }
                // Docker refusing one thing is told at the end. Not reaching Docker ends it here.
                if list(&place, "/info").await.is_err() {
                    return Err("The connection broke off. Part of the stack may have been removed. Look, then try again.".into());
                }
                left.push(StackLeft { name: part.name, reason, kind: kind.into() });
                break;
            }
        }
    }
    Ok(left)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn info(state: &str, control: bool) -> Value {
        json!({"Swarm": {"LocalNodeState": state, "ControlAvailable": control, "Error": "", "RemoteManagers": [{"Addr": "[fd00::2]:2377"}, {"Addr": "10.0.0.1:2377"}]}})
    }

    #[test]
    fn says_what_part_it_has_in_a_swarm() {
        assert_eq!(role(&json!({})), Some(DockerSwarm::None));
        assert_eq!(role(&info("inactive", false)), Some(DockerSwarm::None));
        assert_eq!(role(&info("locked", false)), Some(DockerSwarm::Locked));
        assert_eq!(role(&info("active", true)), None);
        assert_eq!(role(&info("active", false)), Some(DockerSwarm::Worker { managers: vec!["10.0.0.1".into(), "[fd00::2]".into()] }));
        assert_eq!(role(&info("pending", false)), Some(DockerSwarm::Broken { error: "Its swarm is pending.".into() }));
    }

    #[test]
    fn keeps_secrets_of_a_service_to_itself() {
        let services = json!([{
            "ID": "s1",
            "Spec": {
                "Name": "forest_api", "Labels": { "com.docker.stack.namespace": "forest" }, "Mode": { "Replicated": { "Replicas": 3 } },
                "TaskTemplate": { "ContainerSpec": { "Image": "forest/api:2@sha256:abc", "Env": ["PASSWORD=hunter2"], "Args": ["--token=hunter2"] } },
            },
            "Endpoint": { "Ports": [{ "PublishedPort": 80, "TargetPort": 3000 }, { "TargetPort": 9 }] },
            "UpdateStatus": { "State": "updating", "Message": "update in progress" },
        }]);
        let tasks = json!([
            { "ID": "t1", "ServiceID": "s1", "Slot": 1, "NodeID": "n1", "DesiredState": "running", "Status": { "State": "running", "Message": "started" } },
            { "ID": "t2", "ServiceID": "s1", "Slot": 2, "NodeID": "n1", "DesiredState": "shutdown", "Status": { "State": "failed", "Message": "starting", "Err": "port is taken" } },
            { "ID": "t3", "ServiceID": "s1", "Slot": 2, "DesiredState": "running", "Status": { "State": "pending", "Message": "no suitable node" } },
        ]);
        let found = manager(&json!({}), &json!([]), &services, &tasks);
        assert!(!serde_json::to_string(&found).unwrap().contains("hunter2"));
        let DockerSwarm::Manager { services, tasks, .. } = found else { panic!() };
        let service = &services[0];
        // Without Docker's own counts, they are counted from the tasks.
        assert_eq!((service.wanted, service.running, service.image.as_str()), (3, 1, "forest/api:2"));
        assert_eq!((service.mode.as_str(), service.stack.as_deref(), service.ports.as_slice()), ("replicated", Some("forest"), &["80:3000".to_owned()][..]));
        let reasons: Vec<_> = tasks.iter().map(|task| task.reason.as_deref()).collect();
        assert_eq!(reasons, [None, Some("port is taken"), Some("no suitable node")]);
    }

    #[test]
    fn counts_as_docker_does_where_it_can() {
        let global = json!({ "ID": "s", "Spec": { "Name": "agent", "Mode": { "Global": {} } }, "ServiceStatus": { "DesiredTasks": 4, "RunningTasks": 3 } });
        let found = service(&global, &[]);
        assert_eq!((found.mode.as_str(), found.wanted, found.running), ("global", 4, 3));
        assert_eq!(service(&json!({ "Spec": { "Mode": { "ReplicatedJob": {} } } }), &[]).mode, "job");
    }

    #[test]
    fn reads_whose_line_it_is() {
        let line = b"2026-01-02T12:00:00.000000000Z com.docker.swarm.node.id=n1,com.docker.swarm.service.id=s1,com.docker.swarm.task.id=t1 GET /a  b";
        assert_eq!(parts(line), Some((&b"2026-01-02T12:00:00.000000000Z"[..], "t1", &b"GET /a  b"[..])));
        assert_eq!(parts(b"something else"), None);
    }

    #[test]
    fn changes_one_thing_and_sends_the_rest_back() {
        let spec = json!({ "Name": "api", "Mode": { "Replicated": { "Replicas": 3 } }, "TaskTemplate": { "ContainerSpec": { "Env": ["PASSWORD=x"] }, "ForceUpdate": 4 } });
        let mut scaled = spec.clone();
        scaled["Mode"]["Replicated"]["Replicas"] = 1.into();
        assert_eq!(changed(spec.clone(), ServiceChange::Scale { replicas: 1 }), Ok(scaled));
        let mut forced = spec.clone();
        forced["TaskTemplate"]["ForceUpdate"] = 5.into();
        assert_eq!(changed(spec.clone(), ServiceChange::Update), Ok(forced));
        assert_eq!(changed(spec.clone(), ServiceChange::Rollback), Ok(spec));
        assert!(changed(json!({ "Mode": { "Global": {} } }), ServiceChange::Scale { replicas: 1 }).is_err());
    }

    #[test]
    fn contents_stay_here() {
        let configs = json!([{ "ID": "c1", "CreatedAt": "2026-01-02T12:00:00Z", "Spec": { "Name": "forest_settings", "Data": "aHVudGVyMg==", "Labels": { "com.docker.stack.namespace": "forest" } } }]);
        let services = json!([{ "ID": "s1", "Spec": { "Name": "forest_web", "Labels": { "com.docker.stack.namespace": "forest" }, "TaskTemplate": { "ContainerSpec": { "Env": ["PASSWORD=aHVudGVyMg=="] } } } }, { "ID": "s2", "Spec": { "Name": "other" } }]);
        let networks = json!([{ "Id": "n1", "Name": "forest_default", "Scope": "swarm", "Labels": { "com.docker.stack.namespace": "forest" } }, { "Id": "n2", "Name": "ingress", "Scope": "swarm" }]);
        let found = parts_of("forest", &services, &json!([]), &configs, &networks);
        let all = format!("{}{}", serde_json::to_string(&found).unwrap(), serde_json::to_string(&stored(&configs)).unwrap());
        assert!(!all.contains("aHVudGVyMg"));
        assert_eq!((found.services.len(), found.secrets.len(), found.configs.len(), found.networks.len()), (1, 0, 1, 1));
        assert_eq!(stored(&configs)[0].name, "forest_settings");
    }

    #[test]
    fn says_who_still_uses_it() {
        let services = json!([{ "Spec": { "Name": "neighbour", "TaskTemplate": { "Networks": [{ "Target": "n1" }] } } }]);
        assert_eq!(users_of(&services, "n1"), ["neighbour"]);
        assert!(users_of(&services, "n2").is_empty());
        assert_eq!(used_by("rpc error: code = InvalidArgument desc = secret 'key' is in use by the following service: neighbour").as_deref(), Some("used by neighbour"));
        assert_eq!(used_by("config 'c' is in use by the following services: a, b").as_deref(), Some("used by a, b"));
        assert_eq!(used_by("no"), None);
    }

    #[test]
    fn a_refusal_is_said_plainly() {
        let said = |error: &str| refused("cedar", error.into());
        assert_eq!(said("rpc error: code = FailedPrecondition desc = node n1 is not down and can't be removed"), "cedar is up again, so it wasn’t removed.");
        assert_eq!(said("rpc error: code = Unknown desc = update out of sequence"), "cedar was just changed elsewhere, so nothing was done. Look, then try again.");
        assert_eq!(said("rpc error: code = FailedPrecondition desc = the swarm has no leader"), "the swarm has no leader");
        assert_eq!(said("Docker took too long to answer."), "Docker took too long to answer.");
        assert_eq!(said("service s1 not found"), "It was removed meanwhile, so nothing was done.");
    }

    #[test]
    fn names_a_node_as_it_is_known() {
        let item = json!({ "ID": "n1", "Spec": { "Role": "manager", "Availability": "drain" }, "Description": { "Hostname": "cedar" }, "Status": { "State": "ready" }, "ManagerStatus": { "Leader": true, "Reachability": "reachable" } });
        let found = node(&item);
        assert_eq!((found.name.as_str(), found.manager, found.leader, found.unreachable, found.availability.as_str()), ("cedar", true, true, false, "drain"));
        assert_eq!(node(&json!({ "ID": "n2" })).name, "n2");
    }
}
