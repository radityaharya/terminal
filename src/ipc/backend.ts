import { Channel, invoke } from "@tauri-apps/api/core"
import type { ChatEvent, ChatRequest, ContainerUsage, DockerAction, DockerEvent, DockerKind, DockerState, Imported, Model, PaneSize, SavedTabs, SessionEvent, SessionRequest, Settings, Stamp, Startup, SystemSample, Theme } from "./bindings"

export type SessionMessage = { data: Uint8Array } | { event: SessionEvent }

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
  acknowledgeSession(pane: string, bytes: number): Promise<void>
  resizeSession(pane: string, size: PaneSize): Promise<void>
  closeSession(pane: string): Promise<void>
  busySessions(panes: string[]): Promise<string[]>
  sessionDirectory(pane: string): Promise<string | null>
  saveSettings(settings: Settings): Promise<Settings>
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
  hasAiKey(baseUrl: string): Promise<boolean>
  /** An empty key removes the saved one. */
  saveAiKey(baseUrl: string, key: string): Promise<void>
  listAiModels(baseUrl: string): Promise<Model[]>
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
  systemSample(machine: string | null): Promise<SystemSample>
  endProcess(machine: string | null, pid: number, started: number, force: boolean): Promise<void>
  quit(): Promise<void>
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
  acknowledgeSession: (pane, bytes) => invoke("acknowledge_session", { pane, bytes }),
  resizeSession: (pane, size) => invoke("resize_session", { pane, size }),
  closeSession: (pane) => invoke("close_session", { pane }),
  busySessions: (panes) => invoke("busy_sessions", { panes }),
  sessionDirectory: (pane) => invoke("session_directory", { pane }),
  saveSettings: (settings) => invoke("save_settings", { settings }),
  saveTabs: (tabs) => invoke("save_tabs", { tabs }),
  importTabby: () => invoke("import_tabby"),
  monospaceFonts: () => invoke("monospace_fonts"),
  importTheme: () => invoke("import_theme"),
  exportTheme: (theme) => invoke("export_theme", { theme }),
  readClipboard: () => invoke("read_clipboard"),
  writeClipboard: (text) => invoke("write_clipboard", { text }),
  openLink: (url) => invoke("open_link", { url }),
  hasAiKey: (baseUrl) => invoke("has_ai_key", { baseUrl }),
  saveAiKey: (baseUrl, key) => invoke("save_ai_key", { baseUrl, key }),
  listAiModels: (baseUrl) => invoke("list_ai_models", { baseUrl }),
  startAiReply: (id, request, receive) => invoke("start_ai_reply", { id, request, channel: new Channel<ChatEvent>(receive) }),
  stopAiReply: (id) => invoke("stop_ai_reply", { id }),
  dockerState: (machine) => invoke("docker_state", { machine }),
  dockerAct: (machine, kind, action, id) => invoke("docker_act", { machine, kind, action, id }),
  dockerLogs: (machine, container, tail) => invoke("docker_logs", { machine, container, tail }),
  followDocker: (id, machine, container, tail, receive) => invoke("follow_docker", { id, machine, container, tail, channel: new Channel<DockerEvent>(receive) }),
  unfollowDocker: (id) => invoke("unfollow_docker", { id }),
  dockerUsage: (machine) => invoke("docker_usage", { machine }),
  systemSample: (machine) => invoke("system_sample", { machine }),
  endProcess: (machine, pid, started, force) => invoke("end_process", { machine, pid, started, force }),
  quit: () => invoke("quit"),
}
