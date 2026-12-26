import { FitAddon, Ghostty, type ITheme, SearchAddon, Terminal } from "ghostty-web"
import type { ColorScheme, PaneSize, Stamp } from "@/ipc/bindings"
import type { Backend, SessionMessage } from "@/ipc/backend"
import type { EngineFactory, FindResult, Look, PaneEngine, PaneHooks, Program, Scroll } from "./types"

/** Rust pauses a program when too much output is unparsed; small amounts need no reply. */
const ACKNOWLEDGE_AT = 32 * 1024

/** What the terminal itself sends: answers to a program's questions, focus changes and the mouse. */
const TERMINAL_REPLY = /^\x1b(?:[\]P][?>\d]|\[[?>IO<M]|\[[\d;]+[Rntc]$)/

const encoder = new TextEncoder()
let compiled: Promise<WebAssembly.Module> | undefined

/** Compiled once; every pane gets its own instance, so closing one frees its memory. */
function ghosttyModule() {
  compiled ??= fetch("/ghostty-vt.wasm")
    .then((response) => response.arrayBuffer())
    .then((bytes) => WebAssembly.compile(bytes))
  return compiled
}

export function themeOf(scheme: ColorScheme, dark: boolean): ITheme {
  const [black, red, green, yellow, blue, magenta, cyan, white, ...bright] = scheme.colors
  return {
    foreground: scheme.foreground,
    background: scheme.background,
    cursor: scheme.cursor,
    cursorAccent: scheme.cursorText,
    selectionBackground: scheme.selection,
    selectionForeground: "",
    searchBackground: dark ? "#555e37" : "#b5bda0",
    searchForeground: dark ? "#f3f1ea" : "#16140f",
    searchSelectedBackground: "#c9f25d",
    searchSelectedForeground: "#16140f",
    black,
    red,
    green,
    yellow,
    blue,
    magenta,
    cyan,
    white,
    brightBlack: bright[0],
    brightRed: bright[1],
    brightGreen: bright[2],
    brightYellow: bright[3],
    brightBlue: bright[4],
    brightMagenta: bright[5],
    brightCyan: bright[6],
    brightWhite: bright[7],
  }
}

const quoted = (family: string) => `"${family.replaceAll('"', "")}", "JetBrains Mono", monospace`

function optionsOf({ settings, scheme, dark, fontSize }: Look) {
  return {
    theme: themeOf(scheme, dark),
    fontFamily: quoted(settings.fontFamily),
    fontSize,
    fontWeight: settings.fontWeight,
    fontWeightBold: settings.fontWeightBold,
    linePadding: settings.linePadding,
    ligatures: settings.ligatures,
    minimumContrast: settings.minimumContrast,
    cursorStyle: settings.cursorStyle,
    cursorBlink: settings.cursorBlink,
    scrollback: settings.scrollbackLines,
  }
}

/** The size a pane starts with when it is opened without being shown. */
let lastSize = { cols: 80, rows: 24 }

class GhosttyPane implements PaneEngine {
  private readonly frame = document.createElement("div")
  private readonly host = document.createElement("div")
  private readonly track = document.createElement("div")
  // The scrollbar has its own place beside the text.
  private readonly fit = new FitAddon(0)
  private readonly search = new SearchAddon()
  private readonly observer = new ResizeObserver(() => this.queueFit())
  private readonly ready: Promise<void>
  private terminal?: Terminal
  private found: FindResult = { index: -1, count: 0 }
  private fitFrame = 0
  private unacknowledged = 0
  private outgoing: Uint8Array[] = []
  private onlyReplies = true
  private sending: Promise<void> | null = null
  private running = false
  private ended = false
  private wantsFocus = false
  private disposed = false

  constructor(
    private readonly pane: string,
    private look: Look,
    private readonly hooks: PaneHooks,
    private readonly backend: Backend,
  ) {
    this.host.className = "terminal-host"
    this.host.dataset.pane = pane
    this.frame.className = "terminal-frame"
    this.track.className = "terminal-track"
    this.track.append(document.createElement("div"))
    this.frame.append(this.host, this.track)
    this.ready = this.open()
    this.ready.catch(() => {})
  }

  private async open() {
    const ghostty = await Ghostty.fromModule(await ghosttyModule())
    const { settings } = this.look
    // The canvas measures the font once, so it has to be there first.
    await document.fonts.load(`${settings.fontWeight} 13px ${quoted(settings.fontFamily)}`)
    if (this.disposed) return
    const terminal = new Terminal({
      ghostty,
      ...optionsOf(this.look),
      ...lastSize,
      scrollbarTrack: this.track,
      autoFocus: false,
      copyOnSelect: false,
      linkActivation: "click",
      onLinkActivate: (url) => this.hooks.link(url),
    })
    this.terminal = terminal
    terminal.loadAddon(this.fit)
    terminal.loadAddon(this.search)
    terminal.open(this.host)
    terminal.onData((data) => this.receiveInput(data))
    terminal.onBinary((data) => this.queue(Uint8Array.from(data, (char) => char.charCodeAt(0))))
    terminal.onResize(() => this.sendSize())
    terminal.onFontMetricsChange(() => this.queueFit())
    terminal.onTitleChange((title) => this.hooks.title(title))
    terminal.onBell(() => this.hooks.bell())
    terminal.onClipboardWrite((text) => this.hooks.clipboard(text))
    terminal.onSelectionCommit(() => {
      const text = terminal.getSelection()
      if (text) this.hooks.selected(text)
    })
    this.search.onDidChangeResults(({ resultIndex, resultCount }) => {
      // The engine counts from the newest match; people read from the top.
      this.found = { index: resultCount - 1 - resultIndex, count: resultCount }
    })
    this.host.addEventListener("focusin", () => this.hooks.focused())
    this.fitNow()
    if (this.wantsFocus) terminal.focus()
  }

  attach(container: HTMLElement) {
    container.append(this.frame)
    this.observer.observe(this.host)
    this.fitNow()
  }

  detach() {
    this.observer.disconnect()
    cancelAnimationFrame(this.fitFrame)
    this.fitFrame = 0
    this.frame.remove()
  }

  private queueFit() {
    if (this.fitFrame) return
    this.fitFrame = requestAnimationFrame(() => {
      this.fitFrame = 0
      this.fitNow()
    })
  }

  private fitNow() {
    if (!this.terminal || !this.host.isConnected) return
    this.fit.fit()
    lastSize = { cols: this.terminal.cols, rows: this.terminal.rows }
  }

  private size(): PaneSize {
    const terminal = this.terminal
    const cell = terminal?.renderer?.getCellMetrics()
    const { cols, rows } = terminal ?? lastSize
    return { cols, rows, width: Math.round(cols * (cell?.width ?? 0)), height: Math.round(rows * (cell?.height ?? 0)) }
  }

  private sendSize() {
    if (this.running) this.backend.resizeSession(this.pane, this.size()).catch(() => {})
  }

  async start({ profile, command, cwd }: Program) {
    await this.ready
    if (this.disposed) return
    this.unacknowledged = 0
    this.outgoing = []
    this.ended = false
    if (this.running) await this.backend.closeSession(this.pane)
    this.running = true
    try {
      const size = this.size()
      await this.backend.openSession({ pane: this.pane, profile, command, cwd, size }, (message) => this.receive(message))
      if (this.disposed) await this.backend.closeSession(this.pane)
    } catch (error) {
      this.running = false
      this.ended = true
      throw error
    }
  }

  private receive(message: SessionMessage) {
    if (this.disposed) return
    if ("event" in message) {
      if (message.event.type === "exited") {
        this.running = false
        this.ended = true
      }
      this.hooks.session(message.event)
      return
    }
    try {
      this.terminal?.write(message.data)
    } catch (error) {
      this.hooks.failed(error instanceof Error ? error.message : String(error))
    }
    this.unacknowledged += message.data.length
    if (this.unacknowledged >= ACKNOWLEDGE_AT) {
      this.backend.acknowledgeSession(this.pane, this.unacknowledged).catch(() => {})
      this.unacknowledged = 0
    }
  }

  private receiveInput(data: string) {
    if (this.ended) {
      if (data === "\r") this.hooks.restart()
      return
    }
    const reply = TERMINAL_REPLY.test(data)
    if (!reply) this.hooks.typed(data)
    this.queue(encoder.encode(data), reply)
  }

  /** One write at a time keeps the order; keys typed meanwhile go together. */
  private queue(data: Uint8Array, reply = false) {
    this.outgoing.push(data)
    this.onlyReplies &&= reply
    if (!this.sending) this.sending = this.flush()
  }

  private async flush() {
    while (this.outgoing.length > 0 && !this.disposed) {
      const parts = this.outgoing
      const reply = this.onlyReplies
      this.outgoing = []
      this.onlyReplies = true
      const only = parts.length === 1 ? parts[0] : new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
      if (parts.length > 1) {
        let at = 0
        for (const part of parts) {
          only.set(part, at)
          at += part.length
        }
      }
      // A failed write means the program just ended, which arrives as its own event.
      await this.backend.writeSession(this.pane, only, reply).catch(() => {})
    }
    this.sending = null
  }

  send(text: string) {
    this.queue(encoder.encode(text))
  }

  async sendIfSame(text: string, stamp: Stamp | null) {
    // What the user typed before this has to count, so it goes first.
    while (this.sending) await this.sending
    return !this.disposed && this.backend.writeIfSame(this.pane, text, stamp)
  }

  paste(text: string) {
    this.terminal?.paste(text)
  }

  selection() {
    return this.terminal?.getSelection() ?? ""
  }

  clearSelection() {
    this.terminal?.clearSelection()
  }

  selectAll() {
    this.terminal?.selectAll()
  }

  screen() {
    const buffer = this.terminal?.buffer.active
    return buffer ? this.text(buffer.viewportY, buffer.viewportY + (this.terminal?.rows ?? 0)) : ""
  }

  scrollback(lines: number) {
    const buffer = this.terminal?.buffer.active
    return buffer ? this.text(Math.max(0, buffer.length - lines), buffer.length) : ""
  }

  private text(from: number, to: number) {
    const buffer = this.terminal?.buffer.active
    let text = ""
    for (let y = from; y < to; y++) {
      const line = buffer?.getLine(y)
      if (!line) break
      if (y > from && !line.isWrapped) text += "\n"
      text += line.translateToString(!buffer?.getLine(y + 1)?.isWrapped)
    }
    return text.trimEnd()
  }

  find(query: string, direction: "next" | "previous") {
    this.found = { index: -1, count: 0 }
    // The engine's "next" is the next older match, which is further up.
    if (direction === "next") this.search.findPrevious(query)
    else this.search.findNext(query)
    return this.found
  }

  endFind() {
    if (this.terminal) this.search.clear()
  }

  scroll(to: Scroll) {
    if (to === "top") this.terminal?.scrollToTop()
    else if (to === "bottom") this.terminal?.scrollToBottom()
    else if ("pages" in to) this.terminal?.scrollPages(to.pages)
    else this.terminal?.scrollLines(to.lines)
  }

  clear() {
    this.terminal?.clear()
  }

  takesMouse() {
    return this.terminal?.hasMouseTracking() ?? false
  }

  apply(look: Look) {
    this.look = look
    const { terminal } = this
    if (!terminal) return
    const next = optionsOf(look)
    const theme = JSON.stringify(next.theme) === JSON.stringify(terminal.options.theme) ? terminal.options.theme : next.theme
    terminal.options = { ...next, theme }
    this.fitNow()
  }

  focus() {
    this.wantsFocus = true
    this.terminal?.focus()
  }

  dispose() {
    this.disposed = true
    this.detach()
    if (this.running) this.backend.closeSession(this.pane).catch(() => {})
    this.terminal?.dispose()
    this.terminal = undefined
  }
}

export const ghosttyEngine =
  (backend: Backend): EngineFactory =>
  (pane, look, hooks) =>
    new GhosttyPane(pane, look, hooks, backend)
