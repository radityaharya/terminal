import { FitAddon, Ghostty, type ITheme, SearchAddon, Terminal } from "ghostty-web"
import type { PaneSize, Stamp, Theme } from "@/ipc/bindings"
import type { Backend, SessionMessage } from "@/ipc/backend"
import { currentMatch, matchColor } from "@/theme/theme"
import { singleClick } from "./click"
import { fileLinks } from "./fileLinks"
import { InputQueue } from "./input"
import { withLatch } from "./latch"
import { isShiftEnter, NEW_LINE } from "./newline"
import { type Screen, watchPrinted } from "./printed"
import { scrollByTouch } from "./touch"
import type { EngineFactory, FindResult, Look, PaneEngine, PaneHooks, Program, Scroll } from "./types"

/** Rust pauses a program when too much output is unparsed; small amounts need no reply. */
const ACKNOWLEDGE_AT = 32 * 1024

/** What the terminal itself sends: answers to a program's questions, focus changes and the mouse. */
const TERMINAL_REPLY = /^\x1b(?:[\]P][?>\d]|\[[?>IO<M]|\[[\d;]+[Rntc]$)/

/** Hides or shows the cursor, also when the program ended in the middle of an escape sequence, which the first byte cancels. */
const HIDE_CURSOR = "\x18\x1b[?25l"
const SHOW_CURSOR = "\x18\x1b[?25h"

/** A drag this long was meant to select something. */
const DRAG_LENGTH = 8
/** A program that copies by itself, maybe on a server, has this long to do it. */
const COPY_TIME = 1000

const encoder = new TextEncoder()
let compiled: Promise<WebAssembly.Module> | undefined

/** Compiled once; every pane gets its own instance, so closing one frees its memory. */
function ghosttyModule() {
  compiled ??= fetch("/ghostty-vt.wasm")
    .then((response) => response.arrayBuffer())
    .then((bytes) => WebAssembly.compile(bytes))
  return compiled
}

export function terminalColors(theme: Theme, dark: boolean): ITheme {
  const palette = dark ? theme.dark : theme.light
  const { terminal: scheme } = palette
  const [matchFill, matchText] = currentMatch(palette, dark)
  const [black, red, green, yellow, blue, magenta, cyan, white, ...bright] = scheme.colors
  return {
    foreground: scheme.foreground,
    background: scheme.background,
    cursor: scheme.cursor,
    cursorAccent: scheme.cursorText,
    selectionBackground: scheme.selection,
    selectionForeground: "",
    searchBackground: matchColor(theme, dark),
    searchForeground: scheme.foreground,
    searchSelectedBackground: matchFill,
    searchSelectedForeground: matchText,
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

function optionsOf({ settings, theme, dark, fontSize }: Look) {
  return {
    theme: terminalColors(theme, dark),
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
  private readonly input = new InputQueue(async (data, reply) => {
    if (!this.disposed) await this.backend.writeSession(this.pane, data, reply)
  })
  private running = false
  /** Nothing runs, so Enter asks for a start. */
  private ended = true
  private wantsFocus = false
  private disposed = false
  /** The look changed while the pane was hidden. */
  private outdated = false
  /** Who gets the right button that is held in a program that takes the mouse. */
  private rightButton: "app" | "program" | null = null
  /** How often the program copied something. */
  private copies = 0
  private toldOfShift = false
  private cancelOpen?: () => void
  private stopFling: () => void = () => {}
  private clickTime?: Promise<number>
  /** zsh has said that its prompt is open. */
  private atPrompt = false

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
    this.frame.addEventListener("mousedown", this.onButton, true)
    this.frame.addEventListener("mouseup", this.onButton, true)
    this.stopFling = scrollByTouch(this.host, () => this.terminal?.renderer?.getMetrics().height ?? 20)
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
      localAddresses: () => this.hooks.onServer(),
    })
    this.terminal = terminal
    terminal.loadAddon(this.fit)
    terminal.loadAddon(this.search)
    terminal.open(this.host)
    terminal.registerLinkProvider(fileLinks(terminal, this.hooks.files, this.openFile))
    this.write(HIDE_CURSOR)
    terminal.onData((data) => this.receiveInput(data))
    // Only there does Shift+Enter differ from Enter, without the program asking for it.
    terminal.attachCustomKeyEventHandler((event) => {
      const asked = terminal.wasmTerm?.getKittyKeyboardFlags() || terminal.wasmTerm?.getModifyOtherKeys()
      if (!this.atPrompt || asked || !isShiftEnter(event)) return true
      event.preventDefault()
      event.stopPropagation()
      terminal.input(NEW_LINE, true)
      return false
    })
    terminal.onBinary((data) => this.input.add(Uint8Array.from(data, (char) => char.charCodeAt(0))))
    terminal.onResize(() => this.sendSize())
    terminal.onFontMetricsChange(() => this.queueFit())
    terminal.onTitleChange((title) => this.hooks.title(title))
    terminal.onBell(() => this.hooks.bell())
    terminal.onClipboardWrite((text) => {
      this.copies++
      this.hooks.clipboard(text)
    })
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

  /**
   * In a program that takes the mouse, a right click is still the app's, and with Shift the program's.
   * The engine has that the other way round, so it never sees the first and gets the second without Shift.
   */
  private readonly onButton = (event: MouseEvent) => {
    if (!event.isTrusted || !this.host.contains(event.target as Node)) return
    const pressed = event.type === "mousedown"
    if (event.button === 0 && pressed && !event.shiftKey && this.takesMouse()) this.watchDrag(event)
    if (event.button !== 2) return
    if (pressed) this.rightButton = this.takesMouse() ? (event.shiftKey ? "program" : "app") : null
    if (!this.rightButton) return
    event.preventDefault()
    event.stopPropagation()
    if (this.rightButton === "app") return
    const { button, buttons, clientX, clientY, ctrlKey, altKey, metaKey } = event
    event.target?.dispatchEvent(
      new MouseEvent(event.type, { bubbles: true, cancelable: true, composed: true, view: window, button, buttons, clientX, clientY, ctrlKey, altKey, metaKey }),
    )
  }

  private readonly openFile = (path: string, line: number, column: number, event: MouseEvent) => {
    const open = () => !this.disposed && this.hooks.openFile(path, line, column)
    if (event.ctrlKey || event.metaKey) return open()
    // Shift and Alt are for selecting.
    if (event.shiftKey || event.altKey) return
    this.cancelOpen?.()
    if (event.detail > 1) return
    // A selection made meanwhile means the click was the start of something else.
    this.cancelOpen = singleClick(window, this.doubleClickTime(), () => !this.terminal?.hasSelection() && open())
  }

  private doubleClickTime() {
    this.clickTime ??= this.backend.doubleClickTime().catch(() => 400)
    return this.clickTime
  }

  private watchDrag(start: MouseEvent) {
    if (this.toldOfShift) return
    const before = this.copies
    const released = (end: MouseEvent) => {
      if (end.button !== 0) return
      window.removeEventListener("mouseup", released, true)
      if (Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY) < DRAG_LENGTH) return
      setTimeout(() => {
        if (this.disposed || this.toldOfShift || this.copies !== before) return
        this.toldOfShift = true
        this.hooks.dragged()
      }, COPY_TIME)
    }
    window.addEventListener("mouseup", released, true)
  }

  attach(container: HTMLElement) {
    container.append(this.frame)
    if (this.outdated) this.useLook()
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

  async start({ profile, command, zellij = null, machine, cwd }: Program) {
    await this.ready
    if (this.disposed) return
    this.unacknowledged = 0
    this.atPrompt = false
    this.input.clear()
    this.ended = false
    this.write(SHOW_CURSOR)
    // A lost connection leaves Zellij's screen up, which would look like a new attach that is there already.
    if (zellij && this.terminal?.buffer.active.type === "alternate") this.write("\x1b[?1049l")
    if (this.running) await this.backend.closeSession(this.pane)
    this.running = true
    try {
      const size = this.size()
      await this.backend.openSession({ pane: this.pane, profile, command, machine: command || zellij ? machine : null, zellij, cwd, size }, (message) => this.receive(message))
      if (this.disposed) await this.backend.closeSession(this.pane)
    } catch (error) {
      this.end()
      throw error
    }
  }

  private end() {
    this.running = false
    this.ended = true
    this.atPrompt = false
    this.write(HIDE_CURSOR)
  }

  private write(data: string | Uint8Array) {
    try {
      this.terminal?.write(data)
    } catch (error) {
      this.hooks.failed(error instanceof Error ? error.message : String(error))
    }
  }

  private receive(message: SessionMessage) {
    if (this.disposed) return
    if ("event" in message) {
      if (message.event.type === "exited") this.end()
      if (message.event.type === "line") this.atPrompt = message.event.line !== "none"
      this.hooks.session(message.event)
      return
    }
    if (this.watched) this.watched.write(message.data, this.watchedScreen)
    else this.write(message.data)
    this.unacknowledged += message.data.length
    if (this.unacknowledged >= ACKNOWLEDGE_AT) {
      this.backend.acknowledgeSession(this.pane, this.unacknowledged).catch(() => {})
      this.unacknowledged = 0
    }
  }

  type(text: string) {
    // Programs such as vim ask for arrows that start differently.
    const application = this.terminal?.getMode(1)
    this.receiveInput(application ? text.replace(/^\x1b\[([ABCD])$/, "\x1bO$1") : text)
  }

  private receiveInput(data: string) {
    const reply = TERMINAL_REPLY.test(data)
    if (!reply) data = withLatch(data)
    if (this.ended) {
      if (data === "\r") this.hooks.restart()
      if (data === "\x04") this.hooks.close()
      return
    }
    const filled = data === "\r" ? this.hooks.fill() : null
    if (filled) {
      // What is typed after it waits. The Enter still counts when nothing took the password.
      void this.input.hold(
        filled.then((done) => (done ? "" : data)),
        (enter) => enter && this.send(enter),
      ).catch((error) => this.hooks.failed(error instanceof Error ? error.message : String(error)))
      return
    }
    if (!reply) this.hooks.typed(data)
    this.input.add(encoder.encode(data), reply)
  }

  send(text: string) {
    this.input.add(encoder.encode(text))
  }

  async sendIfSame(text: string, stamp: Stamp | null) {
    // What the user typed before this has to count, so it goes first.
    await this.input.empty()
    return !this.disposed && this.backend.writeIfSame(this.pane, text, stamp)
  }

  paste(text: string | Promise<string>, otherwise?: () => void) {
    return this.input.hold(text, (ready) => {
      if (this.disposed) return
      if (ready) this.terminal?.paste(ready)
      else otherwise?.()
    })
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

  private watched: ReturnType<typeof watchPrinted> | null = null
  private readonly watchedScreen: Screen = {
    write: (data) => this.write(data),
    column: () => this.terminal?.buffer.active.cursorX ?? 0,
    lines: (last) => {
      const buffer = this.terminal?.buffer.active
      if (!buffer) return []
      const end = buffer.baseY + buffer.cursorY + (last ? 1 : 0)
      // Untrimmed, as empty lines at the end count too.
      const lines: string[] = []
      for (let y = Math.max(0, end - 200); y < end; y++) {
        const line = buffer.getLine(y)
        if (!line) break
        const text = line.translateToString(!buffer.getLine(y + 1)?.isWrapped)
        if (line.isWrapped && lines.length) lines[lines.length - 1] += text
        else lines.push(text)
      }
      return lines
    },
  }

  watchOutput() {
    // One that is still on keeps being followed.
    if (!this.watched?.busy()) this.watched = watchPrinted()
    const followed = this.watched
    return () => followed.read(this.watchedScreen)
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

  findCount(): FindResult {
    const now = this.search.count()
    return now ? { index: now.resultIndex < 0 ? -1 : now.resultCount - 1 - now.resultIndex, count: now.resultCount } : { index: -1, count: 0 }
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

  takesOver() {
    return this.takesMouse() || this.terminal?.buffer.active.type === "alternate"
  }

  apply(look: Look) {
    this.look = look
    // A hidden pane catches up when it is shown, so a switch costs the same with any number of tabs.
    if (this.host.isConnected) this.useLook()
    else this.outdated = true
  }

  private useLook() {
    const { terminal } = this
    if (!terminal) return
    this.outdated = false
    const next = optionsOf(this.look)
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
    this.cancelOpen?.()
    this.stopFling()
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
