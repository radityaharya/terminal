//! What the interface may ask of the parts that both desktop apps share. Each only passes it on.

use std::sync::Arc;

use tauri::State;
use tauri::ipc::{Channel, Response};

use terminal_backend::{Backend, agent, ai, docker, listing, monitor, ports, sftp, share, snapshot, updates, zellij};
use terminal_backend::agent::{AgentEvent, FoundFolder, LeftOver};
use terminal_backend::ai::{ChatError, ChatEvent, ChatRequest, Model};
use terminal_backend::docker::{ContainerUsage, DockerAction, DockerEvent, DockerKind, DockerState};
use terminal_backend::docker::swarm::{DockerSwarm, NodeChange, ServiceChange, StackLeft, StackParts, SwarmTask, SwarmVault};
use terminal_backend::files::{Encoding, FileRead, FileSave};
use terminal_backend::listing::Listed;
use terminal_backend::monitor::SystemSample;
use terminal_backend::monitor::details::{ProcessDetail, ProcessRef};
use terminal_backend::monitor::sensors::Sensors;
use terminal_backend::monitor::services::{ServiceActed, ServiceList, ServiceReport, ServiceVerb};
use terminal_backend::snapshot::FileChange;
use terminal_backend::updates::Update;
use terminal_backend::zellij::{ZellijAction, ZellijOutcome, ZellijState, ZellijTab};

type Shared<'a> = State<'a, Arc<Backend>>;

#[tauri::command(async)]
pub fn start_agent(backend: Shared<'_>, id: String, agent: &str, machine: Option<String>, folder: &str, key: &str, channel: Channel<AgentEvent>) -> Result<String, String> {
    agent::start_agent(&backend.agents, &backend.shares, id, agent, machine, folder, key, move |event| channel.send(event).is_ok())
}

#[tauri::command(async)]
pub fn find_folder(backend: Shared<'_>, machine: Option<String>, path: &str) -> Result<FoundFolder, String> {
    agent::find_folder(&backend.shares, machine, path)
}

#[tauri::command(async)]
pub fn left_over(backend: Shared<'_>, machine: Option<String>, key: &str, all: bool) -> Result<Vec<LeftOver>, String> {
    agent::left_over(&backend.shares, machine, key, all)
}

#[tauri::command(async)]
pub fn end_left(backend: Shared<'_>, machine: Option<String>, key: &str, pids: Vec<i32>) -> Result<(), String> {
    agent::end_left(&backend.shares, machine, key, pids)
}

#[tauri::command]
pub fn write_agent(backend: Shared<'_>, id: &str, line: String) -> Result<(), String> {
    agent::write_agent(&backend.agents, id, line)
}

#[tauri::command(async)]
pub fn close_agent(backend: Shared<'_>, id: &str) {
    agent::close_agent(&backend.agents, id)
}

#[tauri::command]
pub async fn has_ai_key(base_url: String) -> Result<bool, String> {
    ai::has_ai_key(base_url).await
}

#[tauri::command]
pub async fn save_ai_key(backend: Shared<'_>, base_url: String, key: String) -> Result<(), String> {
    ai::save_ai_key(&backend.sync, base_url, key).await
}

#[tauri::command]
pub async fn list_ai_models(base_url: String) -> Result<Vec<Model>, ChatError> {
    ai::list_ai_models(base_url).await
}

#[tauri::command]
pub fn start_ai_reply(backend: Shared<'_>, id: String, request: ChatRequest, channel: Channel<ChatEvent>) {
    ai::start_ai_reply(&backend.replies, id, request, move |event| channel.send(event).is_ok())
}

#[tauri::command]
pub fn stop_ai_reply(backend: Shared<'_>, id: &str) {
    ai::stop_ai_reply(&backend.replies, id)
}

#[tauri::command]
pub async fn docker_swarm(backend: Shared<'_>, machine: Option<String>) -> Result<DockerSwarm, String> {
    docker::swarm::docker_swarm(&backend.shares, machine).await
}

#[tauri::command]
pub async fn docker_tasks(backend: Shared<'_>, machine: Option<String>, service: String) -> Result<Vec<SwarmTask>, String> {
    docker::swarm::docker_tasks(&backend.shares, machine, service).await
}

#[tauri::command]
pub async fn docker_service(backend: Shared<'_>, machine: Option<String>, service: String, change: ServiceChange) -> Result<(), String> {
    docker::swarm::docker_service(&backend.shares, machine, service, change).await
}

#[tauri::command]
pub async fn docker_node(backend: Shared<'_>, machine: Option<String>, node: String, change: NodeChange) -> Result<(), String> {
    docker::swarm::docker_node(&backend.shares, machine, node, change).await
}

#[tauri::command]
pub async fn docker_vault(backend: Shared<'_>, machine: Option<String>) -> Result<SwarmVault, String> {
    docker::swarm::docker_vault(&backend.shares, machine).await
}

#[tauri::command]
pub async fn docker_stack(backend: Shared<'_>, machine: Option<String>, stack: String) -> Result<StackParts, String> {
    docker::swarm::docker_stack(&backend.shares, machine, stack).await
}

#[tauri::command]
pub async fn docker_remove_stack(backend: Shared<'_>, machine: Option<String>, parts: StackParts) -> Result<Vec<StackLeft>, String> {
    docker::swarm::docker_remove_stack(&backend.shares, machine, parts).await
}

#[tauri::command]
pub async fn docker_state(backend: Shared<'_>, machine: Option<String>) -> Result<DockerState, String> {
    docker::docker_state(&backend.shares, machine).await
}

#[tauri::command]
pub async fn docker_usage(backend: Shared<'_>, machine: Option<String>) -> Result<Vec<ContainerUsage>, String> {
    docker::docker_usage(&backend.shares, machine).await
}

#[tauri::command]
pub async fn docker_act(backend: Shared<'_>, machine: Option<String>, kind: DockerKind, action: DockerAction, id: String) -> Result<(), String> {
    docker::docker_act(&backend.shares, machine, kind, action, id).await
}

#[tauri::command]
pub async fn docker_logs(backend: Shared<'_>, machine: Option<String>, container: String, tail: u32) -> Result<Vec<String>, String> {
    docker::docker_logs(&backend.shares, machine, container, tail).await
}

#[tauri::command]
pub fn follow_docker(backend: Shared<'_>, id: String, machine: Option<String>, container: Option<String>, tail: u32, channel: Channel<DockerEvent>) {
    docker::follow_docker(&backend.shares, &backend.follows, id, machine, container, tail, move |event| channel.send(event).is_ok())
}

#[tauri::command]
pub fn follow_service(backend: Shared<'_>, id: String, machine: Option<String>, service: String, task: Option<String>, tail: u32, channel: Channel<DockerEvent>) {
    docker::follow_service(&backend.shares, &backend.follows, id, machine, service, task, tail, move |event| channel.send(event).is_ok())
}

#[tauri::command]
pub fn unfollow_docker(backend: Shared<'_>, id: &str) {
    docker::unfollow_docker(&backend.follows, id)
}

#[tauri::command]
pub async fn list_files(backend: Shared<'_>, id: String, machine: Option<String>, folder: Option<String>, events: Channel<Listed>) -> Result<(), String> {
    listing::list_files(&backend.shares, &backend.listings, id, machine, folder, move |event| events.send(event).is_ok()).await
}

#[tauri::command]
pub fn stop_listing(backend: Shared<'_>, id: String) {
    listing::stop_listing(&backend.listings, id)
}

#[tauri::command]
pub async fn process_details(backend: Shared<'_>, machine: Option<String>, processes: Vec<ProcessRef>) -> Result<Vec<ProcessDetail>, String> {
    monitor::details::process_details(&backend.shares, machine, processes).await
}

#[tauri::command]
pub async fn machine_sensors(backend: Shared<'_>, machine: Option<String>, gpus: bool, temperatures: bool) -> Result<Sensors, String> {
    monitor::sensors::machine_sensors(&backend.shares, machine, gpus, temperatures).await
}

#[tauri::command]
pub async fn service_list(backend: Shared<'_>, machine: Option<String>, all: bool) -> Result<Option<ServiceList>, String> {
    monitor::services::service_list(&backend.shares, machine, all).await
}

#[tauri::command]
pub async fn service_report(backend: Shared<'_>, machine: Option<String>, name: String, user: bool, after: Option<String>) -> Result<ServiceReport, String> {
    monitor::services::service_report(&backend.shares, machine, name, user, after).await
}

#[tauri::command]
pub async fn service_act(backend: Shared<'_>, machine: Option<String>, name: String, user: bool, verb: ServiceVerb) -> Result<ServiceActed, String> {
    monitor::services::service_act(&backend.shares, machine, name, user, verb).await
}

#[tauri::command]
pub async fn system_sample(backend: Shared<'_>, machine: Option<String>) -> Result<SystemSample, String> {
    monitor::system_sample(&backend.shares, &backend.monitor, machine).await
}

#[tauri::command]
pub async fn end_process(backend: Shared<'_>, machine: Option<String>, pid: i32, started: u64, force: bool) -> Result<(), String> {
    monitor::end_process(&backend.shares, machine, pid, started, force).await
}

#[tauri::command]
pub async fn open_port(backend: Shared<'_>, machine: String, port: u16) -> Result<u16, String> {
    ports::open_port(&backend.shares, machine, port).await
}

#[tauri::command]
pub async fn keep_server_files(backend: Shared<'_>, machines: Vec<String>, terminals: Vec<String>) -> Result<(), String> {
    sftp::keep_server_files(&backend.shares, &backend.server_files, machines, terminals).await
}

#[tauri::command]
pub async fn find_server_files(backend: Shared<'_>, machine: String, paths: Vec<String>) -> Result<Vec<Option<String>>, String> {
    sftp::find_server_files(&backend.shares, &backend.server_files, machine, paths).await
}

#[tauri::command]
pub async fn read_server_file(backend: Shared<'_>, machine: String, path: String, head: bool, known: Option<String>, owner: String) -> Result<Option<FileRead>, String> {
    sftp::read_server_file(&backend.shares, &backend.server_files, machine, path, head, known, owner).await
}

#[tauri::command]
pub async fn read_server_picture(backend: Shared<'_>, machine: String, path: String, owner: String) -> Result<FileRead, String> {
    sftp::read_server_picture(&backend.shares, &backend.server_files, machine, path, owner).await
}

#[tauri::command]
pub async fn read_server_pdf(backend: Shared<'_>, machine: String, path: String, owner: String) -> Result<Response, String> {
    sftp::read_server_pdf(&backend.shares, &backend.server_files, machine, path, owner).await.map(Response::new)
}

#[tauri::command]
pub fn stop_server_reads(backend: Shared<'_>, owner: String) {
    sftp::stop_server_reads(&backend.server_files, owner)
}

#[tauri::command]
pub async fn write_server_file(backend: Shared<'_>, machine: String, path: String, text: String, encoding: Encoding, expected: Option<String>, in_place: bool) -> Result<FileSave, String> {
    sftp::write_server_file(&backend.shares, &backend.server_files, machine, path, text, encoding, expected, in_place).await
}

#[tauri::command]
pub fn keep_server(backend: Shared<'_>, machine: Option<String>, ended: Channel<()>) -> Result<(), String> {
    share::keep_server(&backend.shares, machine, move || ended.send(()).is_ok())
}

#[tauri::command(async)]
pub fn start_undo(backend: Shared<'_>, id: &str, machine: Option<String>, folder: &str) -> Result<(), String> {
    snapshot::start_undo(&backend.snapshots, &backend.shares, id, machine, folder)
}

#[tauri::command(async)]
pub fn take_picture(backend: Shared<'_>, id: &str, machine: Option<String>) -> Result<String, String> {
    snapshot::take_picture(&backend.snapshots, &backend.shares, id, machine)
}

#[tauri::command(async)]
pub fn picture_changes(backend: Shared<'_>, id: &str, machine: Option<String>, before: &str, after: &str) -> Result<Vec<FileChange>, String> {
    snapshot::picture_changes(&backend.snapshots, &backend.shares, id, machine, before, after)
}

#[tauri::command(async)]
pub fn undo_file(backend: Shared<'_>, id: &str, machine: Option<String>, before: &str, after: &str, path: &str) -> Result<(), String> {
    snapshot::undo_file(&backend.snapshots, &backend.shares, id, machine, before, after, path)
}

#[tauri::command(async)]
pub fn end_undo(backend: Shared<'_>, id: &str, machine: Option<String>) {
    snapshot::end_undo(&backend.snapshots, &backend.shares, id, machine)
}

#[tauri::command]
pub async fn check_update(backend: Shared<'_>) -> Result<Option<Update>, String> {
    updates::check_update(&backend.updates).await
}

#[tauri::command]
pub async fn install_update(backend: Shared<'_>, progress: Channel<f64>) -> Result<bool, String> {
    updates::install_update(backend.settings_file(), &backend.updates, move |event| progress.send(event).is_ok()).await
}

#[tauri::command]
pub async fn zellij_state(backend: Shared<'_>, machine: Option<String>) -> Result<Option<ZellijState>, String> {
    zellij::zellij_state(&backend.shares, machine).await
}

#[tauri::command]
pub async fn zellij_detail(backend: Shared<'_>, machine: Option<String>, program: String, name: String) -> Result<Option<Vec<ZellijTab>>, String> {
    zellij::zellij_detail(&backend.shares, machine, program, name).await
}

#[tauri::command]
pub async fn zellij_act(backend: Shared<'_>, machine: Option<String>, program: String, name: String, action: ZellijAction) -> Result<ZellijOutcome, String> {
    zellij::zellij_act(&backend.shares, machine, program, name, action).await
}
