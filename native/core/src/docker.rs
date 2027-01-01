//! Docker on the server, through its own `docker` command. Each list is read as one JSON object per
//! line (`--format '{{json .}}'`). Nothing is forced: Docker refuses what is in use.

use std::collections::BTreeMap;
use std::sync::Arc;

use serde_json::Value;

use crate::{Connection, CoreError, Screen, Terminal, quote};

/// The format that makes `docker` print one JSON object per line. Always sent quoted.
const JSON: &str = "{{json .}}";
/// How many lines of a log come before the live ones.
const TAIL: u32 = 2000;
const COMPOSE_PROJECT: &str = "com.docker.compose.project";
const COMPOSE_SERVICE: &str = "com.docker.compose.service";

#[derive(uniffi::Record)]
pub struct DockerContainer {
    pub id: String,
    pub name: String,
    pub image: String,
    /// created, running, paused, restarting, removing, exited or dead.
    pub state: String,
    /// In Docker's words, such as “Up 3 minutes (healthy)”.
    pub status: String,
    pub ports: Vec<String>,
    /// The Compose project it belongs to, if any.
    pub project: Option<String>,
    pub service: Option<String>,
}

#[derive(uniffi::Record)]
pub struct DockerImage {
    pub id: String,
    /// Every `repository:tag` it goes by. Empty for one that lost its name.
    pub tags: Vec<String>,
    /// As Docker writes it, such as “182MB”.
    pub size: String,
    pub created: String,
}

#[derive(uniffi::Record)]
pub struct DockerVolume {
    pub name: String,
    pub driver: String,
    pub project: Option<String>,
    /// Names of the containers that mount it.
    pub used_by: Vec<String>,
}

#[derive(uniffi::Record)]
pub struct DockerNetwork {
    pub id: String,
    pub name: String,
    pub driver: String,
    /// bridge, host and none come with Docker and can't be removed.
    pub built_in: bool,
    pub project: Option<String>,
    /// Names of the containers joined to it.
    pub used_by: Vec<String>,
}

#[derive(uniffi::Record)]
pub struct DockerUsage {
    pub name: String,
    /// As Docker writes it, such as “0.12%”.
    pub cpu: String,
    /// As Docker writes it, such as “10MiB / 1GiB”.
    pub memory: String,
}

#[derive(Clone, Copy, uniffi::Enum)]
pub enum DockerAction {
    Start,
    Stop,
    Restart,
    /// Containers are removed; a Compose project goes down, keeping its volumes.
    Remove,
}

#[derive(Clone, Copy, uniffi::Enum)]
pub enum DockerItem {
    Image,
    Volume,
    Network,
    Secret,
    Config,
    Service,
    Node,
    Stack,
}

#[derive(Clone, Copy, uniffi::Enum)]
pub enum DockerSwarmState {
    /// Not part of a swarm.
    None,
    Locked,
    /// Takes part, but only a manager can tell about the swarm.
    Worker,
    Manager,
    Broken,
}

#[derive(uniffi::Record)]
pub struct DockerSwarm {
    pub state: DockerSwarmState,
    /// Why the swarm is broken.
    pub error: Option<String>,
    /// The managers' addresses, for a worker.
    pub managers: Vec<String>,
    pub nodes: Vec<DockerNode>,
    pub services: Vec<DockerService>,
    pub stacks: Vec<DockerStack>,
}

#[derive(uniffi::Record)]
pub struct DockerNode {
    pub id: String,
    pub name: String,
    pub manager: bool,
    pub leader: bool,
    /// A manager that the others can't reach.
    pub unreachable: bool,
    /// active, pause or drain.
    pub availability: String,
    /// ready, down or unknown.
    pub state: String,
}

#[derive(uniffi::Record)]
pub struct DockerService {
    pub id: String,
    pub name: String,
    /// The stack it belongs to, if it was deployed as one.
    pub stack: Option<String>,
    pub image: String,
    /// replicated, global, replicated-job or global-job.
    pub mode: String,
    pub running: u32,
    pub wanted: u32,
    pub ports: Vec<String>,
}

#[derive(uniffi::Record)]
pub struct DockerStack {
    pub name: String,
    pub services: u32,
}

#[derive(uniffi::Record)]
pub struct DockerTask {
    pub id: String,
    pub name: String,
    pub node: String,
    pub image: String,
    /// What it is meant to be, such as running or shutdown.
    pub desired: String,
    /// The first word of Docker's state, such as running, failed or rejected.
    pub state: String,
    /// The rest of Docker's state, such as “2 hours ago”.
    pub since: String,
    /// Why it failed or waits, in Docker's words.
    pub error: Option<String>,
}

#[derive(uniffi::Record)]
pub struct DockerStored {
    pub id: String,
    pub name: String,
    /// As Docker writes it, such as “3 days ago”.
    pub created: String,
}

#[uniffi::export]
impl Connection {
    pub fn docker_containers(&self) -> Result<Vec<DockerContainer>, CoreError> {
        let out = self.docker_run(&format!("docker ps -a --no-trunc --format {}", quote(JSON)))?;
        Ok(json_lines(&out).iter().map(container).collect())
    }

    pub fn docker_images(&self) -> Result<Vec<DockerImage>, CoreError> {
        let out = self.docker_run(&format!("docker images --no-trunc --format {}", quote(JSON)))?;
        // Docker lists one row for each name, so the names of one image are put together.
        let mut by_id: BTreeMap<String, DockerImage> = BTreeMap::new();
        for item in json_lines(&out) {
            let id = text(&item, "ID");
            let repository = text(&item, "Repository");
            let tag = text(&item, "Tag");
            let entry = by_id.entry(id.clone()).or_insert_with(|| DockerImage {
                id,
                tags: Vec::new(),
                size: text(&item, "Size"),
                created: text(&item, "CreatedSince"),
            });
            if !repository.is_empty() && repository != "<none>" {
                entry.tags.push(format!("{repository}:{tag}"));
            }
        }
        let mut images: Vec<DockerImage> = by_id.into_values().collect();
        images.sort_by(|a, b| (a.tags.first(), &a.id).cmp(&(b.tags.first(), &b.id)));
        Ok(images)
    }

    pub fn docker_volumes(&self) -> Result<Vec<DockerVolume>, CoreError> {
        let volumes = json_lines(&self.docker_run(&format!("docker volume ls --format {}", quote(JSON)))?);
        let containers = json_lines(&self.docker_run(&format!("docker ps -a --no-trunc --format {}", quote(JSON)))?);
        Ok(volumes
            .iter()
            .map(|volume| DockerVolume {
                driver: text(volume, "Driver"),
                project: label(volume, COMPOSE_PROJECT),
                used_by: used_by(&containers, "Mounts", &text(volume, "Name")),
                name: text(volume, "Name"),
            })
            .collect())
    }

    pub fn docker_networks(&self) -> Result<Vec<DockerNetwork>, CoreError> {
        let networks = json_lines(&self.docker_run(&format!("docker network ls --no-trunc --format {}", quote(JSON)))?);
        let containers = json_lines(&self.docker_run(&format!("docker ps -a --no-trunc --format {}", quote(JSON)))?);
        Ok(networks
            .iter()
            .map(|network| {
                let name = text(network, "Name");
                DockerNetwork {
                    id: text(network, "ID"),
                    driver: text(network, "Driver"),
                    built_in: matches!(name.as_str(), "bridge" | "host" | "none"),
                    project: label(network, COMPOSE_PROJECT),
                    used_by: used_by(&containers, "Networks", &name),
                    name,
                }
            })
            .collect())
    }

    /// What the running containers use right now. Docker takes a moment to read it.
    pub fn docker_usage(&self) -> Result<Vec<DockerUsage>, CoreError> {
        let out = self.docker_run(&format!("docker stats --no-stream --format {}", quote(JSON)))?;
        Ok(json_lines(&out)
            .iter()
            .map(|item| DockerUsage { name: text(item, "Name"), cpu: text(item, "CPUPerc"), memory: text(item, "MemUsage") })
            .collect())
    }

    pub fn docker_container_act(&self, id: String, action: DockerAction) -> Result<(), CoreError> {
        let verb = match action {
            DockerAction::Start => "start",
            DockerAction::Stop => "stop",
            DockerAction::Restart => "restart",
            DockerAction::Remove => "rm",
        };
        self.docker_run(&format!("docker {verb} {}", quote(&id))).map(drop)
    }

    /// Acts on every container of a Compose project, in Compose's own order.
    pub fn docker_project_act(&self, project: String, action: DockerAction) -> Result<(), CoreError> {
        let verb = match action {
            DockerAction::Start => "start",
            DockerAction::Stop => "stop",
            DockerAction::Restart => "restart",
            DockerAction::Remove => "down",
        };
        self.docker_run(&format!("docker compose -p {} {verb}", quote(&project))).map(drop)
    }

    /// Removes one image, volume, network, secret, config, service, node or stack. Docker refuses
    /// it while something still uses it, and says so.
    pub fn docker_remove(&self, item: DockerItem, id: String) -> Result<(), CoreError> {
        let command = match item {
            DockerItem::Image => "docker rmi",
            DockerItem::Volume => "docker volume rm",
            DockerItem::Network => "docker network rm",
            DockerItem::Secret => "docker secret rm",
            DockerItem::Config => "docker config rm",
            DockerItem::Service => "docker service rm",
            DockerItem::Node => "docker node rm",
            DockerItem::Stack => "docker stack rm",
        };
        self.docker_run(&format!("{command} {}", quote(&id))).map(drop)
    }

    /// The last lines of a container, then whatever it prints next, until the terminal is closed.
    pub fn docker_container_logs(&self, id: String, screen: Box<dyn Screen>) -> Result<Arc<Terminal>, CoreError> {
        self.follow(format!("docker logs --tail {TAIL} --follow {}", quote(&id)), screen)
    }

    /// The command for a shell in a container, for `nav.newTerminal`. Bash when there is one.
    pub fn docker_exec_command(&self, id: String) -> String {
        format!("docker exec -it {} sh -c {}", quote(&id), quote("if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi"))
    }

    /// The swarm this server is part of. Its nodes, services and stacks are read only on a manager.
    pub fn docker_swarm(&self) -> Result<DockerSwarm, CoreError> {
        let info = serde_json::from_str::<Value>(self.docker_run("docker info --format '{{json .Swarm}}'")?.trim()).map_err(|_| unreadable())?;
        if let Some(part) = role(&info) {
            return Ok(part);
        }
        let mut swarm = swarm_with(DockerSwarmState::Manager);
        let mut nodes: Vec<DockerNode> = json_lines(&self.docker_run(&format!("docker node ls --format {}", quote(JSON)))?).iter().map(node).collect();
        nodes.sort_by(|a, b| a.name.cmp(&b.name));
        let mut services: Vec<DockerService> = json_lines(&self.docker_run(&format!("docker service ls --format {}", quote(JSON)))?).iter().map(service).collect();
        services.sort_by(|a, b| a.name.cmp(&b.name));
        let stacks = json_lines(&self.docker_run(&format!("docker stack ls --format {}", quote(JSON)))?);
        for stack in &stacks {
            let name = text(stack, "Name");
            let members = json_lines(&self.docker_run(&format!("docker stack services {} --format {}", quote(&name), quote(JSON)))?);
            let ids: Vec<String> = members.iter().map(|member| text(member, "ID")).collect();
            for item in services.iter_mut().filter(|item| ids.contains(&item.id)) {
                item.stack = Some(name.clone());
            }
            swarm.stacks.push(DockerStack { services: text(stack, "Services").parse::<u32>().unwrap_or(0), name });
        }
        swarm.nodes = nodes;
        swarm.services = services;
        Ok(swarm)
    }

    /// The tasks of one service, newest first, as Docker keeps them.
    pub fn docker_service_tasks(&self, service: String) -> Result<Vec<DockerTask>, CoreError> {
        let out = self.docker_run(&format!("docker service ps {} --no-trunc --format {}", quote(&service), quote(JSON)))?;
        Ok(json_lines(&out).iter().map(task).collect())
    }

    /// The last lines of a service, then whatever its tasks print next, until the terminal is closed.
    pub fn docker_service_logs(&self, service: String, screen: Box<dyn Screen>) -> Result<Arc<Terminal>, CoreError> {
        self.follow(format!("docker service logs --tail {TAIL} --follow {}", quote(&service)), screen)
    }

    pub fn docker_service_scale(&self, service: String, replicas: u32) -> Result<(), CoreError> {
        self.docker_run(&format!("docker service scale {}", quote(&format!("{service}={replicas}")))).map(drop)
    }

    /// Replaces the tasks with the same settings, or with `image` when one is given.
    pub fn docker_service_update(&self, service: String, image: Option<String>) -> Result<(), CoreError> {
        let change = match image.map(|image| image.trim().to_owned()).filter(|image| !image.is_empty()) {
            Some(image) => format!("--image {}", quote(&image)),
            None => "--force".to_owned(),
        };
        self.docker_run(&format!("docker service update {change} {}", quote(&service))).map(drop)
    }

    pub fn docker_service_rollback(&self, service: String) -> Result<(), CoreError> {
        self.docker_run(&format!("docker service rollback {}", quote(&service))).map(drop)
    }

    /// Drains a node, or makes it active again.
    pub fn docker_node_availability(&self, node: String, drain: bool) -> Result<(), CoreError> {
        let availability = if drain { "drain" } else { "active" };
        self.docker_run(&format!("docker node update --availability {availability} {}", quote(&node))).map(drop)
    }

    pub fn docker_secrets(&self) -> Result<Vec<DockerStored>, CoreError> {
        self.docker_stored("secret")
    }

    pub fn docker_configs(&self) -> Result<Vec<DockerStored>, CoreError> {
        self.docker_stored("config")
    }
}

impl Connection {
    /// Runs `docker …` on the server. What it printed, or the last line of what it said when it failed.
    fn docker_run(&self, command: &str) -> Result<String, CoreError> {
        let done = self.run(command.to_owned(), None)?;
        if done.code == Some(0) {
            return Ok(String::from_utf8_lossy(&done.stdout).into_owned());
        }
        Err(CoreError::Failed(last_line(&done.stderr)))
    }

    fn docker_stored(&self, kind: &str) -> Result<Vec<DockerStored>, CoreError> {
        let out = self.docker_run(&format!("docker {kind} ls --format {}", quote(JSON)))?;
        let mut found: Vec<DockerStored> = json_lines(&out)
            .iter()
            .map(|item| DockerStored { id: text(item, "ID"), name: text(item, "Name"), created: text(item, "CreatedAt") })
            .collect();
        found.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(found)
    }
}

fn unreadable() -> CoreError {
    CoreError::Failed("Docker sent something the app can’t read.".into())
}

fn last_line(said: &str) -> String {
    said.lines().rev().find(|line| !line.trim().is_empty()).map_or_else(|| "Docker failed without saying why.".to_owned(), |line| line.trim().to_owned())
}

/// One JSON object per line. A line that isn't JSON is left out.
fn json_lines(out: &str) -> Vec<Value> {
    out.lines().filter_map(|line| serde_json::from_str(line).ok()).collect()
}

fn text(item: &Value, key: &str) -> String {
    item[key].as_str().unwrap_or_default().to_owned()
}

/// A comma-separated field, such as the names or ports of a container, one part at a time.
fn words(item: &Value, key: &str, separator: char) -> Vec<String> {
    text(item, key).split(separator).map(str::trim).filter(|part| !part.is_empty()).map(str::to_owned).collect()
}

fn first(item: &Value, key: &str) -> String {
    words(item, key, ',').into_iter().next().unwrap_or_default()
}

/// A label, from the comma-separated `key=value` list that Docker prints.
fn label(item: &Value, key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    words(item, "Labels", ',').iter().find_map(|pair| pair.strip_prefix(prefix.as_str()).map(str::to_owned)).filter(|value| !value.is_empty())
}

fn container(item: &Value) -> DockerContainer {
    DockerContainer {
        id: text(item, "ID"),
        name: first(item, "Names"),
        image: text(item, "Image"),
        state: text(item, "State"),
        status: text(item, "Status"),
        ports: words(item, "Ports", ','),
        project: label(item, COMPOSE_PROJECT),
        service: label(item, COMPOSE_SERVICE),
    }
}

/// The names of the containers that list `name` under `key`, such as their mounts or networks.
fn used_by(containers: &[Value], key: &str, name: &str) -> Vec<String> {
    containers.iter().filter(|container| words(container, key, ',').iter().any(|used| used == name)).map(|container| first(container, "Names")).collect()
}

/// `running/wanted`, such as “2/3”. Anything after the wanted count, such as “(1/1 completed)”, is left out.
fn counts(replicas: &str) -> (u32, u32) {
    let digits = |part: &str| part.trim().chars().take_while(char::is_ascii_digit).collect::<String>().parse::<u32>().unwrap_or(0);
    match replicas.split_once('/') {
        Some((running, wanted)) => (digits(running), digits(wanted)),
        None => (0, 0),
    }
}

fn swarm_with(state: DockerSwarmState) -> DockerSwarm {
    DockerSwarm { state, error: None, managers: Vec::new(), nodes: Vec::new(), services: Vec::new(), stacks: Vec::new() }
}

/// Its part in a swarm, or `None` for a manager, whose lists are still to be read.
fn role(info: &Value) -> Option<DockerSwarm> {
    let local = text(info, "LocalNodeState");
    match local.as_str() {
        "" | "inactive" => Some(swarm_with(DockerSwarmState::None)),
        "locked" => Some(swarm_with(DockerSwarmState::Locked)),
        "active" if info["ControlAvailable"].as_bool() == Some(true) => None,
        "active" => {
            let mut managers: Vec<String> = info["RemoteManagers"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|manager| text(manager, "Addr"))
                .filter(|address| !address.is_empty())
                .map(|address| address.rsplit_once(':').map_or_else(|| address.clone(), |(host, _)| host.to_owned()))
                .collect();
            managers.sort();
            let mut swarm = swarm_with(DockerSwarmState::Worker);
            swarm.managers = managers;
            Some(swarm)
        }
        other => {
            let said = text(info, "Error");
            let mut swarm = swarm_with(DockerSwarmState::Broken);
            swarm.error = Some(if said.is_empty() { format!("Its swarm is {other}.") } else { said });
            Some(swarm)
        }
    }
}

fn node(item: &Value) -> DockerNode {
    let status = text(item, "ManagerStatus");
    let hostname = text(item, "Hostname");
    DockerNode {
        id: text(item, "ID"),
        name: if hostname.is_empty() { text(item, "ID") } else { hostname },
        manager: !status.is_empty(),
        leader: status == "Leader",
        unreachable: status == "Unreachable",
        availability: text(item, "Availability").to_lowercase(),
        state: text(item, "Status").to_lowercase(),
    }
}

fn service(item: &Value) -> DockerService {
    let (running, wanted) = counts(&text(item, "Replicas"));
    DockerService {
        id: text(item, "ID"),
        name: text(item, "Name"),
        stack: None,
        // The digest that Docker may add says nothing to a person.
        image: text(item, "Image").split('@').next().unwrap_or_default().to_owned(),
        mode: text(item, "Mode"),
        running,
        wanted,
        ports: words(item, "Ports", ','),
    }
}

fn task(item: &Value) -> DockerTask {
    // Docker writes the state and how long it has been so, such as “Running 2 hours ago”.
    let current = text(item, "CurrentState");
    let (state, since) = match current.split_once(' ') {
        Some((state, since)) => (state.to_lowercase(), since.to_owned()),
        None => (current.to_lowercase(), String::new()),
    };
    let error = text(item, "Error");
    DockerTask {
        id: text(item, "ID"),
        name: text(item, "Name"),
        node: text(item, "Node"),
        image: text(item, "Image").split('@').next().unwrap_or_default().to_owned(),
        desired: text(item, "DesiredState").to_lowercase(),
        state,
        since,
        error: Some(error).filter(|error| !error.is_empty()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(text: &str) -> Vec<Value> {
        json_lines(text)
    }

    #[test]
    fn docker_reads_a_container_and_its_compose_project() {
        let item = lines(
            r#"{"ID":"4f2a9c1b7d3e","Names":"shop-web-1","Image":"nginx:1.27","State":"running","Status":"Up 3 minutes (healthy)","Ports":"0.0.0.0:8080->80/tcp, :::8080->80/tcp","Labels":"com.docker.compose.project=shop,com.docker.compose.service=web,maintainer=someone"}"#,
        );
        let found = container(&item[0]);
        assert_eq!(found.name, "shop-web-1");
        assert_eq!(found.project.as_deref(), Some("shop"));
        assert_eq!(found.service.as_deref(), Some("web"));
        assert_eq!(found.ports, ["0.0.0.0:8080->80/tcp", ":::8080->80/tcp"]);
    }

    #[test]
    fn docker_leaves_out_a_line_that_is_not_json() {
        let found = lines("not json\n{\"ID\":\"a1\"}\n\n");
        assert_eq!(found.len(), 1);
    }

    #[test]
    fn docker_says_which_containers_use_a_volume_or_network() {
        let containers = lines(
            "{\"Names\":\"db\",\"Mounts\":\"pgdata,\",\"Networks\":\"backend\"}\n{\"Names\":\"api\",\"Mounts\":\"\",\"Networks\":\"backend,front\"}",
        );
        assert_eq!(used_by(&containers, "Mounts", "pgdata"), ["db"]);
        assert_eq!(used_by(&containers, "Networks", "backend"), ["db", "api"]);
        assert!(used_by(&containers, "Networks", "missing").is_empty());
    }

    #[test]
    fn docker_reads_running_and_wanted_replicas() {
        assert_eq!(counts("2/3"), (2, 3));
        assert_eq!(counts("1/1 (1/1 completed)"), (1, 1));
        assert_eq!(counts("nonsense"), (0, 0));
    }

    #[test]
    fn docker_splits_a_task_state_from_its_age() {
        let item = lines(r#"{"ID":"t1","Name":"web.1","CurrentState":"Running 2 hours ago","DesiredState":"Running","Error":"","Node":"n1","Image":"nginx@sha256:abc"}"#);
        let found = task(&item[0]);
        assert_eq!(found.state, "running");
        assert_eq!(found.since, "2 hours ago");
        assert_eq!(found.image, "nginx");
        assert!(found.error.is_none());
    }

    #[test]
    fn docker_keeps_the_reason_a_task_failed() {
        let item = lines(r#"{"ID":"t2","Name":"web.2","CurrentState":"Rejected 1 minute ago","DesiredState":"Running","Error":"no suitable node"}"#);
        let found = task(&item[0]);
        assert_eq!(found.state, "rejected");
        assert_eq!(found.error.as_deref(), Some("no suitable node"));
    }

    #[test]
    fn docker_knows_a_swarm_it_is_not_part_of_and_a_worker() {
        let inactive = lines(r#"{"LocalNodeState":"inactive","ControlAvailable":false}"#);
        assert!(matches!(role(&inactive[0]).map(|part| part.state), Some(DockerSwarmState::None)));
        let worker = lines(r#"{"LocalNodeState":"active","ControlAvailable":false,"RemoteManagers":[{"NodeID":"m1","Addr":"10.0.0.5:2377"}]}"#);
        let part = role(&worker[0]).expect("a worker");
        assert!(matches!(part.state, DockerSwarmState::Worker));
        assert_eq!(part.managers, ["10.0.0.5"]);
        let manager = lines(r#"{"LocalNodeState":"active","ControlAvailable":true}"#);
        assert!(role(&manager[0]).is_none());
    }

    #[test]
    fn docker_says_why_a_swarm_is_broken() {
        let broken = lines(r#"{"LocalNodeState":"error","Error":"network down"}"#);
        let part = role(&broken[0]).expect("broken");
        assert_eq!(part.error.as_deref(), Some("network down"));
    }

    #[test]
    fn docker_reads_a_node_as_it_is_known() {
        let item = lines(r#"{"ID":"n9","Hostname":"pi-2","Status":"Down","Availability":"Drain","ManagerStatus":"Unreachable"}"#);
        let found = node(&item[0]);
        assert_eq!(found.name, "pi-2");
        assert!(found.manager && found.unreachable && !found.leader);
        assert_eq!(found.availability, "drain");
        assert_eq!(found.state, "down");
    }

    #[test]
    fn docker_keeps_a_label_value_out_of_its_neighbours() {
        let item = lines(r#"{"Labels":"com.docker.compose.project=shop,x=1"}"#);
        assert_eq!(label(&item[0], COMPOSE_PROJECT).as_deref(), Some("shop"));
        assert!(label(&item[0], COMPOSE_SERVICE).is_none());
    }

    #[test]
    fn docker_shows_a_service_without_its_digest() {
        let item = lines(r#"{"ID":"s1","Name":"shop_web","Image":"nginx:1.27@sha256:def","Mode":"replicated","Replicas":"1/2","Ports":"*:8080->80/tcp"}"#);
        let found = service(&item[0]);
        assert_eq!(found.image, "nginx:1.27");
        assert_eq!((found.running, found.wanted), (1, 2));
        assert_eq!(found.ports, ["*:8080->80/tcp"]);
    }

    #[test]
    fn docker_quotes_what_goes_to_the_shell() {
        assert_eq!(quote("it's"), r"'it'\''s'");
    }
}
