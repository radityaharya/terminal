import { Channel, invoke } from "@tauri-apps/api/core"
import type {
  About,
  Listed,
  AgentEvent,
  BucketKey,
  ChatEvent,
  ChatRequest,
  ContainerUsage,
  Current,
  DockerAction,
  DockerEvent,
  DockerKind,
  DockerState,
  DockerSwarm,
  NodeChange,
  StackLeft,
  StackParts,
  SwarmVault,
  Encoding,
  FileChange,
  FileRead,
  FileSave,
  FoundFolder,
  Imported,
  LeftOver,
  LocalKey,
  Model,
  PaneSize,
  ProcessDetail,
  ProcessRef,
  SavedTabs,
  ServiceChange,
  SessionEvent,
  SessionRequest,
  Settings,
  SetupCode,
  SetupStep,
  Stamp,
  Startup,
  SwarmTask,
  SyncPreview,
  SyncStatus,
  Sensors,
  ServiceActed,
  ServiceList,
  ServiceReport,
  ServiceVerb,
  SystemSample,
  Theme,
  Update,
  ZellijAction,
  ZellijOutcome,
  ZellijState,
  ZellijTab,
} from "./bindings"

export type SessionMessage = { data: Uint8Array } | { event: SessionEvent }

/** Sync between computers. What fails throws a `Trouble`. */
export interface SyncBackend {
  status(): Promise<SyncStatus>
  now(): Promise<void>
  connect(address: string, token: string): Promise<SetupStep>
  connectWithCode(code: string): Promise<SetupStep>
  /** With the bucket in use, after its vault was replaced or deleted. */
  connectAgain(): Promise<SetupStep>
  madePassphrase(): Promise<string>
  /** Tells what turning sync on would do. Only `confirm` does it. */
  unlock(passphrase: string): Promise<SyncPreview>
  confirm(): Promise<SetupStep>
  cancel(): Promise<void>
  replaceToken(token: string): Promise<void>
  changePassphrase(passphrase: string): Promise<void>
  setupCode(): Promise<SetupCode>
  turnOff(): Promise<void>
  startOver(passphrase: string): Promise<void>
  chooseKeys(on: boolean): Promise<void>
  chooseKey(fingerprint: string, on: boolean): Promise<void>
  chooseAiKey(on: boolean): Promise<void>
  localKeys(): Promise<LocalKey[]>
  bucketKeys(): Promise<BucketKey[]>
  /** Returns the path it was saved at. */
  saveKey(fingerprint: string): Promise<string>
}

/** Everything the interface asks of Rust. */
export interface Backend {
  startup(): Promise<Startup>
  openSession(request: SessionRequest, receive: (message: SessionMessage) => void): Promise<void>
  /** A `reply` is what the terminal answers by itself, not something typed. */
  writeSession(pane: string, data: Uint8Array, reply: boolean): Promise<void>
  /** What a pane is now, or null before its program has started. */
  stampSession(pane: string): Promise<Stamp | null>
  /** Writes only if nothing was typed, started or ended there since the stamp. */
  writeIfSame(pane: string, text: string, stamp: Stamp | null): Promise<boolean>
  /** Answers sudo's prompt with the saved password, and says whether it was still waiting for that. */
  fillSudoPassword(pane: string, number: number): Promise<boolean>
  /** An empty password removes the saved one. False when that prompt is over. */
  saveSudoPassword(pane: string, number: number, password: string): Promise<boolean>
  acknowledgeSession(pane: string, bytes: number): Promise<void>
  resizeSession(pane: string, size: PaneSize): Promise<void>
  closeSession(pane: string): Promise<void>
  /** Each busy pane with the name of its program, which may be empty. */
  busySessions(panes: string[]): Promise<[pane: string, program: string][]>
  sessionDirectory(pane: string): Promise<string | null>
  /** Changes only what differs between the two, because something else may have changed meanwhile. */
  saveSettings(before: Settings, after: Settings): Promise<Current>
  saveTabs(tabs: SavedTabs): Promise<void>
  importTabby(): Promise<Imported>
  monospaceFonts(): Promise<string[]>
  /** The theme in a file the user picks, checked and without an id. Null when they pick none. */
  importTheme(): Promise<Theme | null>
  /** False when the user picks no place for it. */
  exportTheme(theme: Theme): Promise<boolean>
  readClipboard(): Promise<string>
  writeClipboard(text: string): Promise<void>
  openLink(url: string): Promise<void>
  /** Which of these names in a pane's output are files here, each as a full path. */
  findFiles(pane: string, folder: string | null, paths: string[]): Promise<(string | null)[]>
  /** With `head`, only the start of a file that is too large to show whole. */
  readFile(path: string, head: boolean): Promise<FileRead>
  readPdf(path: string): Promise<ArrayBuffer>
  /** Writes it unless the file is no longer the `expected` version. Without one it is written whatever is there. */
  writeFile(path: string, text: string, encoding: Encoding, expected: string | null, inPlace: boolean): Promise<FileSave>
  /** A picture from the web. */
  fetchPicture(url: string): Promise<FileRead>
  /** Which of these names are files on the server, from the folder its shell is in if that is certain. */
  findServerFiles(machine: string, paths: string[]): Promise<(string | null)[]>
  readServerFile(machine: string, path: string, head: boolean, known: string | null, owner: string): Promise<FileRead | null>
  /** A picture that the open file `owner` names, from its server. */
  readServerPicture(machine: string, path: string, owner: string): Promise<FileRead>
  /** The files below a folder, told as they are found. Without a folder, that of the server's shell. */
  listFiles(id: string, machine: string | null, folder: string | null, receive: (listed: Listed) => void): Promise<void>
  stopListing(id: string): Promise<void>
  readServerPdf(machine: string, path: string, owner: string): Promise<ArrayBuffer>
  /** Leaves what the open file `owner` still waits for. */
  stopServerReads(owner: string): Promise<void>
  writeServerFile(machine: string, path: string, text: string, encoding: Encoding, expected: string | null, inPlace: boolean): Promise<FileSave>
  /** Holds these servers' connections for their open files. Only `terminals` keep anything besides. */
  keepServerFiles(machines: string[], terminals: string[]): Promise<void>
  /** Within this many milliseconds, a second click makes a double click. */
  doubleClickTime(): Promise<number>
  /** Makes a port of a server reachable here, and tells at which port of this computer. */
  openPort(machine: string, port: number): Promise<number>
  /** Keeps a server's connection open without a pane, in place of the one kept before. `ended` is called when it is kept no longer. */
  keepServer(machine: string | null, ended: () => void): Promise<void>
  hasAiKey(baseUrl: string): Promise<boolean>
  /** An empty key removes the saved one. */
  saveAiKey(baseUrl: string, key: string): Promise<void>
  listAiModels(baseUrl: string): Promise<Model[]>
  /** The whole path of the program it started. It rejects with `missing` when there is none. */
  /** With a `machine` it runs on that server. `key` marks what it starts. */
  startAgent(id: string, agent: string, machine: string | null, folder: string, key: string, receive: (event: AgentEvent) => void): Promise<string>
  findFolder(machine: string | null, path: string): Promise<FoundFolder>
  leftOver(machine: string | null, key: string, all: boolean): Promise<LeftOver[]>
  endLeft(machine: string | null, key: string, pids: number[]): Promise<void>
  writeAgent(id: string, line: string): Promise<void>
  closeAgent(id: string): Promise<void>
  /** Starts a place for pictures of the folder. It rejects, saying why, when there can be none. */
  startUndo(id: string, machine: string | null, folder: string): Promise<void>
  takePicture(id: string, machine: string | null): Promise<string>
  pictureChanges(id: string, machine: string | null, before: string, after: string): Promise<FileChange[]>
  /** It rejects when the file is newer than the picture after. */
  undoFile(id: string, machine: string | null, before: string, after: string, path: string): Promise<void>
  endUndo(id: string, machine: string | null): Promise<void>
  /** The folder the user picks, or null when they change their mind. */
  chooseFolder(start: string): Promise<string | null>
  startAiReply(id: string, request: ChatRequest, receive: (event: ChatEvent) => void): Promise<void>
  stopAiReply(id: string): Promise<void>
  /** `machine` is a server's connection, and null for this computer. */
  dockerState(machine: string | null): Promise<DockerState>
  dockerAct(machine: string | null, kind: DockerKind, action: DockerAction, id: string): Promise<void>
  dockerLogs(machine: string | null, container: string, tail: number): Promise<string[]>
  /** Follows a container's log, or without one Docker's changes, until `unfollowDocker`. */
  followDocker(id: string, machine: string | null, container: string | null, tail: number, receive: (event: DockerEvent) => void): Promise<void>
  unfollowDocker(id: string): Promise<void>
  dockerUsage(machine: string | null): Promise<ContainerUsage[]>
  dockerSwarm(machine: string | null): Promise<DockerSwarm>
  dockerTasks(machine: string | null, service: string): Promise<SwarmTask[]>
  dockerService(machine: string | null, service: string, change: ServiceChange): Promise<void>
  dockerNode(machine: string | null, node: string, change: NodeChange): Promise<void>
  dockerVault(machine: string | null): Promise<SwarmVault>
  dockerStack(machine: string | null, stack: string): Promise<StackParts>
  dockerRemoveStack(machine: string | null, parts: StackParts): Promise<StackLeft[]>
  followService(id: string, machine: string | null, service: string, task: string | null, tail: number, onEvent: (event: DockerEvent) => void): Promise<void>
  systemSample(machine: string | null): Promise<SystemSample>
  endProcess(machine: string | null, pid: number, started: number, force: boolean): Promise<void>
  processDetails(machine: string | null, processes: ProcessRef[]): Promise<ProcessDetail[]>
  /** Pressure, and on request graphics cards and temperatures. */
  machineSensors(machine: string | null, gpus: boolean, temperatures: boolean): Promise<Sensors>
  serviceList(machine: string | null, all: boolean): Promise<ServiceList | null>
  serviceAct(machine: string | null, name: string, user: boolean, verb: ServiceVerb): Promise<ServiceActed>
  serviceReport(machine: string | null, name: string, user: boolean, after: string | null): Promise<ServiceReport>
  /** Null when Zellij isn't there. */
  zellijState(machine: string | null): Promise<ZellijState | null>
  zellijAct(machine: string | null, program: string, name: string, action: ZellijAction): Promise<ZellijOutcome>
  zellijDetail(machine: string | null, program: string, name: string): Promise<ZellijTab[] | null>
  /** With `again` it then opens anew. */
  quit(again: boolean): Promise<void>
  about(): Promise<About>
  openSettingsFolder(): Promise<void>
  /** The newer release, or null when this is the newest. */
  checkUpdate(): Promise<Update | null>
  /** Tells how much has arrived, from 0 to 1. False when the user gave no password for it. */
  installUpdate(progress: (share: number) => void): Promise<boolean>
  sync: SyncBackend
}

const EVENT = 1
const decoder = new TextDecoder()

export function decodeMessage(buffer: ArrayBuffer): SessionMessage {
  const bytes = new Uint8Array(buffer)
  const body = bytes.subarray(1)
  return bytes[0] === EVENT ? { event: JSON.parse(decoder.decode(body)) } : { data: body }
}

export const tauriBackend: Backend = {
  startup: () => invoke("startup"),
  openSession(request, receive) {
    const channel = new Channel<ArrayBuffer>((buffer) => receive(decodeMessage(buffer)))
    return invoke("open_session", { request, channel })
  },
  writeSession: (pane, data, reply) => invoke("write_session", data, { headers: { pane, ...(reply && { reply: "1" }) } }),
  stampSession: (pane) => invoke("stamp_session", { pane }),
  writeIfSame: (pane, text, stamp) => invoke("write_if_same", { pane, text, stamp }),
  fillSudoPassword: (pane, number) => invoke("fill_sudo_password", { pane, number }),
  saveSudoPassword: (pane, number, password) => invoke("save_sudo_password", { pane, number, password }),
  acknowledgeSession: (pane, bytes) => invoke("acknowledge_session", { pane, bytes }),
  resizeSession: (pane, size) => invoke("resize_session", { pane, size }),
  closeSession: (pane) => invoke("close_session", { pane }),
  busySessions: (panes) => invoke("busy_sessions", { panes }),
  sessionDirectory: (pane) => invoke("session_directory", { pane }),
  saveSettings: (before, after) => invoke("save_settings", { before, after }),
  saveTabs: (tabs) => invoke("save_tabs", { tabs }),
  importTabby: () => invoke("import_tabby"),
  monospaceFonts: () => invoke("monospace_fonts"),
  importTheme: () => invoke("import_theme"),
  exportTheme: (theme) => invoke("export_theme", { theme }),
  readClipboard: () => invoke("read_clipboard"),
  writeClipboard: (text) => invoke("write_clipboard", { text }),
  openLink: (url) => invoke("open_link", { url }),
  findFiles: (pane, folder, paths) => invoke("find_files", { pane, folder, paths }),
  readFile: (path, head) => invoke("read_file", { path, head }),
  readPdf: (path) => invoke("read_pdf", { path }),
  writeFile: (path, text, encoding, expected, inPlace) => invoke("write_file", { path, text, encoding, expected, inPlace }),
  fetchPicture: (url) => invoke("fetch_picture", { url }),
  findServerFiles: (machine, paths) => invoke("find_server_files", { machine, paths }),
  readServerFile: (machine, path, head, known, owner) => invoke("read_server_file", { machine, path, head, known, owner }),
  readServerPicture: (machine, path, owner) => invoke("read_server_picture", { machine, path, owner }),
  readServerPdf: (machine, path, owner) => invoke("read_server_pdf", { machine, path, owner }),
  listFiles: (id, machine, folder, receive) => invoke("list_files", { id, machine, folder, events: new Channel<Listed>(receive) }),
  stopListing: (id) => invoke("stop_listing", { id }),
  stopServerReads: (owner) => invoke("stop_server_reads", { owner }),
  writeServerFile: (machine, path, text, encoding, expected, inPlace) => invoke("write_server_file", { machine, path, text, encoding, expected, inPlace }),
  keepServerFiles: (machines, terminals) => invoke("keep_server_files", { machines, terminals }),
  doubleClickTime: () => invoke("double_click_time"),
  openPort: (machine, port) => invoke("open_port", { machine, port }),
  keepServer: (machine, ended) => invoke("keep_server", { machine, ended: new Channel<null>(ended) }),
  hasAiKey: (baseUrl) => invoke("has_ai_key", { baseUrl }),
  saveAiKey: (baseUrl, key) => invoke("save_ai_key", { baseUrl, key }),
  listAiModels: (baseUrl) => invoke("list_ai_models", { baseUrl }),
  startAgent: (id, agent, machine, folder, key, receive) => invoke("start_agent", { id, agent, machine, folder, key, channel: new Channel<AgentEvent>(receive) }),
  findFolder: (machine, path) => invoke("find_folder", { machine, path }),
  leftOver: (machine, key, all) => invoke("left_over", { machine, key, all }),
  endLeft: (machine, key, pids) => invoke("end_left", { machine, key, pids }),
  writeAgent: (id, line) => invoke("write_agent", { id, line }),
  closeAgent: (id) => invoke("close_agent", { id }),
  startUndo: (id, machine, folder) => invoke("start_undo", { id, machine, folder }),
  takePicture: (id, machine) => invoke("take_picture", { id, machine }),
  pictureChanges: (id, machine, before, after) => invoke("picture_changes", { id, machine, before, after }),
  undoFile: (id, machine, before, after, path) => invoke("undo_file", { id, machine, before, after, path }),
  endUndo: (id, machine) => invoke("end_undo", { id, machine }),
  chooseFolder: (start) => invoke("choose_folder", { start }),
  startAiReply: (id, request, receive) => invoke("start_ai_reply", { id, request, channel: new Channel<ChatEvent>(receive) }),
  stopAiReply: (id) => invoke("stop_ai_reply", { id }),
  dockerState: (machine) => invoke("docker_state", { machine }),
  dockerAct: (machine, kind, action, id) => invoke("docker_act", { machine, kind, action, id }),
  dockerLogs: (machine, container, tail) => invoke("docker_logs", { machine, container, tail }),
  followDocker: (id, machine, container, tail, receive) => invoke("follow_docker", { id, machine, container, tail, channel: new Channel<DockerEvent>(receive) }),
  unfollowDocker: (id) => invoke("unfollow_docker", { id }),
  dockerUsage: (machine) => invoke("docker_usage", { machine }),
  dockerSwarm: (machine) => invoke("docker_swarm", { machine }),
  dockerTasks: (machine, service) => invoke("docker_tasks", { machine, service }),
  dockerService: (machine, service, change) => invoke("docker_service", { machine, service, change }),
  dockerNode: (machine, node, change) => invoke("docker_node", { machine, node, change }),
  dockerVault: (machine) => invoke("docker_vault", { machine }),
  dockerStack: (machine, stack) => invoke("docker_stack", { machine, stack }),
  dockerRemoveStack: (machine, parts) => invoke("docker_remove_stack", { machine, parts }),
  followService: (id, machine, service, task, tail, onEvent) => {
    const channel = new Channel<DockerEvent>()
    channel.onmessage = onEvent
    return invoke("follow_service", { id, machine, service, task, tail, channel })
  },
  systemSample: (machine) => invoke("system_sample", { machine }),
  endProcess: (machine, pid, started, force) => invoke("end_process", { machine, pid, started, force }),
  processDetails: (machine, processes) => invoke("process_details", { machine, processes }),
  machineSensors: (machine, gpus, temperatures) => invoke("machine_sensors", { machine, gpus, temperatures }),
  serviceList: (machine, all) => invoke("service_list", { machine, all }),
  serviceAct: (machine, name, user, verb) => invoke("service_act", { machine, name, user, verb }),
  serviceReport: (machine, name, user, after) => invoke("service_report", { machine, name, user, after }),
  zellijState: (machine) => invoke("zellij_state", { machine }),
  zellijAct: (machine, program, name, action) => invoke("zellij_act", { machine, program, name, action }),
  zellijDetail: (machine, program, name) => invoke("zellij_detail", { machine, program, name }),
  quit: (again) => invoke("quit", { again }),
  about: () => invoke("about"),
  openSettingsFolder: () => invoke("open_settings_folder"),
  checkUpdate: () => invoke("check_update"),
  installUpdate: (receive) => {
    const progress = new Channel<number>()
    progress.onmessage = receive
    return invoke("install_update", { progress })
  },
  sync: {
    status: () => invoke("sync_status"),
    now: () => invoke("sync_now"),
    connect: (address, token) => invoke("sync_connect", { address, token }),
    connectWithCode: (code) => invoke("sync_connect_with_code", { code }),
    connectAgain: () => invoke("sync_connect_again"),
    madePassphrase: () => invoke("sync_made_passphrase"),
    unlock: (passphrase) => invoke("sync_unlock", { passphrase }),
    confirm: () => invoke("sync_confirm"),
    cancel: () => invoke("sync_cancel"),
    replaceToken: (token) => invoke("sync_replace_token", { token }),
    changePassphrase: (passphrase) => invoke("sync_change_passphrase", { passphrase }),
    setupCode: () => invoke("sync_setup_code"),
    turnOff: () => invoke("sync_turn_off"),
    startOver: (passphrase) => invoke("sync_start_over", { passphrase }),
    chooseKeys: (on) => invoke("sync_choose_keys", { on }),
    chooseKey: (fingerprint, on) => invoke("sync_choose_key", { fingerprint, on }),
    chooseAiKey: (on) => invoke("sync_choose_ai_key", { on }),
    localKeys: () => invoke("sync_local_keys"),
    bucketKeys: () => invoke("sync_bucket_keys"),
    saveKey: (fingerprint) => invoke("sync_save_key", { fingerprint }),
  },
}
