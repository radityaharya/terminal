//! What a Docker swarm has, as its managers tell it. A service's settings often hold passwords, so
//! only the fields that are shown ever leave this file.

use serde::Serialize;
use serde_json::Value;
use tauri::State;
use ts_rs::TS;

use super::{Place, checked, items, list, place, text, together};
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
    let image = text(&spec["TaskTemplate"]["ContainerSpec"]["Image"]);
    SwarmService {
        name: text(&spec["Name"]),
        stack: filled(&spec["Labels"][STACK]),
        // The digest that Docker pins it to says nothing to a person.
        image: image.split('@').next().unwrap_or_default().to_owned(),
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
    fn names_a_node_as_it_is_known() {
        let item = json!({ "ID": "n1", "Spec": { "Role": "manager", "Availability": "drain" }, "Description": { "Hostname": "cedar" }, "Status": { "State": "ready" }, "ManagerStatus": { "Leader": true, "Reachability": "reachable" } });
        let found = node(&item);
        assert_eq!((found.name.as_str(), found.manager, found.leader, found.unreachable, found.availability.as_str()), ("cedar", true, true, false, "drain"));
        assert_eq!(node(&json!({ "ID": "n2" })).name, "n2");
    }
}
