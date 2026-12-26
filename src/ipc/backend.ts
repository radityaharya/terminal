import { Channel, invoke } from "@tauri-apps/api/core"
import type { Imported, PaneSize, SavedTabs, SessionEvent, SessionRequest, Settings, Startup } from "./bindings"

export type SessionMessage = { data: Uint8Array } | { event: SessionEvent }

/** Everything the interface asks of Rust. */
export interface Backend {
  startup(): Promise<Startup>
  openSession(request: SessionRequest, receive: (message: SessionMessage) => void): Promise<void>
  writeSession(pane: string, data: Uint8Array): Promise<void>
  acknowledgeSession(pane: string, bytes: number): Promise<void>
  resizeSession(pane: string, size: PaneSize): Promise<void>
  closeSession(pane: string): Promise<void>
  busySessions(panes: string[]): Promise<string[]>
  sessionDirectory(pane: string): Promise<string | null>
  saveSettings(settings: Settings): Promise<Settings>
  saveTabs(tabs: SavedTabs): Promise<void>
  importTabby(): Promise<Imported>
  monospaceFonts(): Promise<string[]>
  readClipboard(): Promise<string>
  writeClipboard(text: string): Promise<void>
  openLink(url: string): Promise<void>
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
  writeSession: (pane, data) => invoke("write_session", data, { headers: { pane } }),
  acknowledgeSession: (pane, bytes) => invoke("acknowledge_session", { pane, bytes }),
  resizeSession: (pane, size) => invoke("resize_session", { pane, size }),
  closeSession: (pane) => invoke("close_session", { pane }),
  busySessions: (panes) => invoke("busy_sessions", { panes }),
  sessionDirectory: (pane) => invoke("session_directory", { pane }),
  saveSettings: (settings) => invoke("save_settings", { settings }),
  saveTabs: (tabs) => invoke("save_tabs", { tabs }),
  importTabby: () => invoke("import_tabby"),
  monospaceFonts: () => invoke("monospace_fonts"),
  readClipboard: () => invoke("read_clipboard"),
  writeClipboard: (text) => invoke("write_clipboard", { text }),
  openLink: (url) => invoke("open_link", { url }),
  quit: () => invoke("quit"),
}
