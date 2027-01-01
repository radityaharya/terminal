import { visible } from "@/ai/diff"
import type { EngineFactory, FindResult, Look, PaneEngine, PaneHooks, Scroll } from "@/engine/types"
import type { Backend, SyncBackend } from "@/ipc/backend"
import type {
  Listed,
  ContainerUsage,
  Current,
  Direction,
  DockerAction,
  DockerEvent,
  DockerKind,
  DockerState,
  DockerSwarm,
  Encoding,
  FileRead,
  FileSave,
  ImportSummary,
  Model,
  Process,
  ProcessDetail,
  ProcessRef,
  Profile,
  SavedPane,
  SavedTab,
  SavedTabs,
  NodeChange,
  StackLeft,
  StackParts,
  SwarmVault,
  ServiceChange,
  SessionEvent,
  Settings,
  Stamp,
  SwarmTask,
  SyncStatus,
  Service,
  Sensors,
  ServiceList,
  ServiceReport,
  ServiceVerb,
  SystemSample,
  Theme,
} from "@/ipc/bindings"
import { DEFAULT_THEME, freeName, plainName, problemsOf, sameLook } from "@/theme/theme"
import { ACTION_IDS, keysOf } from "./actions"
import { Events, type Listener, type PaneState } from "./events"
import { countFrom1, type FileRef, type Files, type FilesOn, type FileView, type Draft, fileName, folderOf, frontFile, isClosed, sameFile, savedFiles } from "./files"
import { arrange, growPane, heirOf, type LayoutNode, neighbour, paneIds, putBack, removePane, type Room, type Side, setRatio, splitPane, type Spot, spotOf, type TabsBeside, tabsBeside } from "./layout"
import { done, failed, messageOf, type Result } from "./result"
import { atPort, ownPort } from "./links"
import { isSame, withEdits } from "./merge"
import { isSequence } from "./shortcuts"
import { inWords } from "./sync"
import { type Attached, attachedIn, detached, type Group, I_AM_HERE, keyOfPane, remakes, revives, TAKE_IT_BACK, Zellij, type ZellijPlace } from "./zellij"
import { type AppStore, busyKey, type Ended, HERE, initialState, isDark, type Machine, type Newer, type Notice, type Pane, paneTitle, type Pin, type Place, placeOf, profileOf, type Question, settingsInUse, settingsPage, type SettingsSection, shownDraft, type Tab, tabTitle, themeOf, type ToolId, toolPlace, type View, wayOf, themesOf } from "./store"
import type { Resizing } from "./widths"

/** A closed tab with the place it had, or a closed pane with its spot in its tab. The ids it had find what closed before it. */
type Closed = { root: SavedPane } & ({ name: string | null; at: number; had: LayoutNode; tab: string } | { pane: string; spot: Spot; tab: string })

export type PaneInfo = {
  id: string
  kind: Pane["kind"]
  /** The file in front, in a file pane. */
  file: string | null
  tab: string
  title: string
  profile: string | null
  /** The server it is on, or null on this computer. */
  server: string | null
  workingDirectory: string | null
  state: PaneState
  focused: boolean
  commandRunning: boolean
  lastExitCode: number | null
}
export type TabInfo = { id: string; title: string; active: boolean; panes: PaneInfo[] }
export type ThemeInfo = { id: string; name: string; builtIn: boolean; inUse: boolean }
export type OpenOptions = { profile?: string | null; cwd?: string | null; focus?: boolean }
/** `title` shows until the program sets its own, and isn't saved. */
/** With a `machine`, the command runs there. */
export type OpenTabOptions = OpenOptions & { command?: string[] | null; title?: string; machine?: Machine }

const MAX_SCROLLBACK_READ = 5000
const MAX_CLOSED = 50
const SAVE_DELAY = 400
const MIN_FONT = 6
const MAX_FONT = 48
const RESIZE_STEP = 0.05
/** A local program that fails sooner than this, before anything was typed, never really started. */
const QUICK_EXIT = 1000
/** How often a new attach is looked at before going somewhere in it, for two minutes. */
const ATTACH_LOOK = 50
const ATTACH_LOOKS = 2400
/** And how long it then gets after its first frame to be ready for a key. */
const ATTACH_SETTLES = 150
const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time))
/** Enter, Ctrl+C, Ctrl+D and Ctrl+U leave an empty line behind. */
const ENDS_LINE = /[\r\x03\x04\x15]$/
/** How long opening or closing a pane may take to reach the screen. */
const QUIET_TIME = 300
/** Ctrl+C also ends a command with a code, but nothing went wrong. */
const INTERRUPTED = 130

const REMOVALS: Record<DockerKind, (name: string, on: string) => { title: string; detail: string; confirm: string }> = {
  container: (name, on) => ({ title: `Remove this container from ${on}?`, detail: `${name} and everything written inside it are deleted. Its volumes stay.`, confirm: "Remove container" }),
  image: (name, on) => ({ title: `Remove this image from ${on}?`, detail: `${name} is deleted. Using it there again means building or downloading it.`, confirm: "Remove image" }),
  volume: (name, on) => ({ title: `Remove this volume from ${on}?`, detail: `${name} and all data in it are deleted. This can’t be undone.`, confirm: "Remove volume" }),
  network: (name, on) => ({ title: `Remove this network from ${on}?`, detail: `${name} is deleted. No container uses it now.`, confirm: "Remove network" }),
  project: (name, on) => ({ title: `Take down this project on ${on}?`, detail: `All containers and networks of ${name} are stopped and deleted. Its volumes stay.`, confirm: "Take down" }),
}

const NOT_A_TERMINAL = "This pane shows a file, not a terminal."
/** A file opens below when a pane beside it would be narrower than this. */
const BESIDE_WIDTH = 320

/** Keys that only our zsh integration knows. */
const COPY_LINE = "\x1b[7777;1~"
const TAKE_LINE = "\x1b[7777;2~"

/** Typing waits for a paste, so a program that never hands over its clipboard may not hold it for long. */
const CLIPBOARD_TIME = 3000

function inTime<T>(work: Promise<T>, time: number, late: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(late)), time)
  })
  return Promise.race([work, limit]).finally(() => clearTimeout(timer))
}

const OPPOSITE: Record<Side, Side> = { left: "right", right: "left", up: "down", down: "up" }

/** The last pane on the way to a side, where the focus goes on after the other edge. */
function farthest(root: LayoutNode, pane: string, side: Side): string | undefined {
  const next = neighbour(root, pane, side)
  return next && (farthest(root, next, side) ?? next)
}

export const isFailure = (code: number | null): code is number => code !== null && code !== 0 && code !== INTERRUPTED

/** Escape sequences for keys that `sendKeys` names. */
const KEYS: Record<string, string> = {
  Enter: "\r",
  Tab: "\t",
  Escape: "\x1b",
  Backspace: "\x7f",
  Delete: "\x1b[3~",
  Up: "\x1b[A",
  Down: "\x1b[B",
  Right: "\x1b[C",
  Left: "\x1b[D",
  Home: "\x1b[H",
  End: "\x1b[F",
  PageUp: "\x1b[5~",
  PageDown: "\x1b[6~",
  Space: " ",
}

function encodeKey(key: string): string | undefined {
  const control = /^Ctrl\+([A-Za-z[\\\]_])$/.exec(key)
  if (control) return String.fromCharCode(control[1].toUpperCase().charCodeAt(0) & 0x1f)
  const alt = /^Alt\+(.)$/.exec(key)
  if (alt) return `\x1b${alt[1]}`
  return KEYS[key]
}

/** After this long, closing says what it waits for. */
const SAVING_TIME = 1000

/**
 * The one way to operate the app. The interface, the shortcuts and the command
 * menu all call it, and it answers every request with a value or a clear error.
 */
type Held = {
  draft: Draft
  version: string
  encoding: Encoding
  writes: number
  /** Why it was agreed to write this file over in place, so that the same isn't asked at every save. */
  agreed?: string
}

/** A command that ran this long may have been left to itself. */
const LONG_COMMAND = 10_000

/** A pane that asks for something or says that it failed, and so is not to be covered. */
const needsSeeing = (pane: Pane | undefined) => !!pane && (pane.sudo !== null || pane.error !== null || pane.state === "ended" || (pane.server !== null && pane.kind === "terminal" && !pane.connected))

export class Control {
  private readonly events = new Events()
  private readonly engines = new Map<string, PaneEngine>()
  private readonly views = new Map<string, FileView>()
  /** What was last read of each open file, so that it shows at once when it comes back into view. */
  private readonly texts = new Map<string, Result<FileRead>>()
  /** The bytes of the servers' PDFs that are open, with what they were read from. */
  private readonly pdfs = new Map<string, { version: string; bytes: Promise<Result<ArrayBuffer>> }>()
  private readonly loading = new Map<string, Promise<Result<FileRead>>>()
  /** What opened a protected PDF. Only here, never in what is stored or shown, and only while the file is open. */
  private readonly pdfPasswords = new Map<string, string>()
  /** The files that are open in an editor, with what they were on disk when last read or written. */
  private readonly drafts = new Map<string, Held>()
  private readonly fileSaves = new Map<string, Promise<Result>>()
  /** The files that something waits to close until they are saved. */
  private readonly closingOn = new Set<string>()
  /** The terminal of each tab that had the keyboard last. */
  private readonly lastTerminal = new Map<string, string>()
  private readonly startedAt = new Map<string, number>()
  /** Where each pane's login leads, as it was when it began. */
  private readonly ways = new Map<string, string | null>()
  private readonly commandsStarted = new Map<string, { at: number; command: string | null }>()
  private readonly unfinished = new Set<string>()
  private readonly samples = new Map<string | null, Promise<Result<SystemSample>>>()
  private readonly closed: Closed[] = []
  private saveTimer: ReturnType<typeof setTimeout> | undefined
  private lastSaved = ""
  private counter = 0
  private restoring = false
  private quietUntil = 0
  private sessions: Zellij | undefined
  /** The last place asked for in each pane, so that an earlier one gives up. */
  private readonly going = new Map<string, number>()
  private turns = 0
  private room: (() => Room) | undefined
  /** Tabs by when they were last in view, the newest first. */
  private recent: string[] = []
  /** The settings as Rust last had them. */
  private latest: Current | null = null
  private saves = 0
  /** Ends with the last save, because each one builds on the one before. */
  private saving: Promise<unknown> = Promise.resolve()
  /** The coding agent's conversation, once there is something that holds one. */
  agent: { running(): boolean; stop(): void } | null = null

  constructor(
    readonly store: AppStore,
    private readonly backend: Backend,
    private readonly createEngine: EngineFactory,
  ) {
    this.subscribe((event) => {
      if (event.type === "focused" && !this.isFile(event.pane)) this.lastTerminal.set(event.tab, event.pane)
    })
    // Seen for itself once the tool stops covering it, and gone with its terminal.
    store.subscribe(({ ended, toolFull, panes }) => {
      if (ended && (!toolFull || !panes[ended.pane])) store.setState({ ended: null })
    })
    let held = "[[],[]]"
    store.subscribe(({ panes }) => {
      const all = Object.values(panes)
      const files = all.flatMap((pane) => pane.files?.open.flatMap(({ server, machine }) => (server !== null && machine ? [machine] : [])) ?? [])
      const terminals = all.flatMap(({ kind, state, machine }) => (kind === "terminal" && state === "running" && machine ? [machine] : []))
      const wanted = [files, terminals].map((machines) => [...new Set(machines)].sort())
      const key = JSON.stringify(wanted)
      if (key === held) return
      held = key
      void this.attempt(() => this.backend.keepServerFiles(wanted[0], wanted[1]))
    })
  }

  get zellij(): Zellij {
    return (this.sessions ??= new Zellij({ app: this.store, backend: this.backend, ask: (question) => this.ask(question), notify: (message) => this.notify(message), save: () => this.scheduleSave() }))
  }

  /* Reading */

  subscribe(listener: Listener): () => void {
    return this.events.subscribe(listener)
  }

  listTabs(): TabInfo[] {
    const state = this.store.getState()
    return state.tabs.map((tab) => ({
      id: tab.id,
      title: tabTitle(tab, state),
      active: tab.id === state.activeTab,
      panes: paneIds(tab.root).map((id) => this.describe(state.panes[id], tab)),
    }))
  }

  private describe(pane: Pane, tab: Tab): PaneInfo {
    const { activeTab, settings } = this.store.getState()
    return {
      id: pane.id,
      kind: pane.kind,
      file: frontFile(pane.files)?.path ?? null,
      tab: tab.id,
      title: paneTitle(pane, settings),
      profile: pane.profile,
      server: pane.server,
      workingDirectory: pane.cwd,
      state: pane.state,
      focused: tab.id === activeTab && tab.activePane === pane.id,
      commandRunning: pane.commandRunning,
      lastExitCode: pane.lastCode,
    }
  }

  /** The pane that has the user's attention. */
  focusedPane(): string | undefined {
    const { tabs, activeTab } = this.store.getState()
    return tabs.find((tab) => tab.id === activeTab)?.activePane
  }

  readSelection(pane: string): Result<string> {
    const view = this.views.get(pane)
    if (view) return done(view.selection())
    return this.withEngine(pane, (engine) => engine.selection())
  }

  readScreen(pane: string): Result<string> {
    return this.withEngine(pane, (engine) => engine.screen())
  }

  readScrollback(pane: string, lines: number): Result<string> {
    if (!Number.isInteger(lines) || lines < 1 || lines > MAX_SCROLLBACK_READ)
      return failed("invalid", `Ask for 1 to ${MAX_SCROLLBACK_READ} lines.`)
    return this.withEngine(pane, (engine) => engine.scrollback(lines))
  }

  /** What the next command in a pane prints by itself, null for as long as that can't be told. */
  watchOutput(pane: string): () => string | null {
    const watched = this.withEngine(pane, (engine) => engine.watchOutput())
    return watched.ok ? watched.value : () => null
  }

  /* Tabs */

  /** Opens what `terminal` was started with. It always leaves a tab, even when the profile is gone. */
  openFromOutside(asked: OpenTabOptions) {
    // The folder belongs to this machine, so it means nothing to a saved profile.
    const opened = this.openTab(asked.profile ? { profile: asked.profile } : asked)
    if (opened.ok) return
    this.notify("That server or profile isn’t saved here any more.", "error")
    if (this.store.getState().tabs.length === 0) this.openTab()
  }

  openTab({ profile = null, command = null, cwd = null, focus = true, title, machine = HERE }: OpenTabOptions = {}): Result<{ tab: string; pane: string }> {
    if (profile !== null && !profileOf(this.store.getState().settings, profile))
      return failed("notFound", "There is no such profile.")
    if (command && (profile !== null || !command[0])) return failed("invalid", "Give either a profile or a command.")
    if (!this.store.getState().localShells && profile === null && machine.id === null) {
      this.openSwitcher()
      return failed("refused", "Choose a saved server. Nothing runs on this device itself.")
    }
    const pane = this.addPane(profile, cwd, command, machine)
    if (title) this.patchPane(pane, { title })
    const tab = this.insertTab({ name: null, root: { type: "pane", id: pane }, activePane: pane })
    this.events.emit({ type: "paneOpened", pane, tab })
    if (focus) this.focusTab(tab)
    else void this.start(pane)
    return done({ tab, pane })
  }

  /** A shell in the folder of the pane in use, as a split has it. A server's folder means nothing here. */
  openShell(): Result<{ tab: string; pane: string }> {
    const pane = this.store.getState().panes[this.focusedPane() ?? ""]
    return this.openTab({ cwd: pane && pane.server === null ? pane.cwd : null })
  }

  private insertTab(tab: Omit<Tab, "id" | "maximized">): string {
    const id = this.nextId("tab")
    this.store.setState(({ tabs, activeTab }) => {
      const at = tabs.findIndex((other) => other.id === activeTab)
      const next = [...tabs]
      next.splice(this.restoring || at < 0 ? tabs.length : at + 1, 0, { ...tab, id, maximized: null })
      return { tabs: next }
    })
    this.scheduleSave()
    return id
  }

  focusTab(id: string): Result {
    const tab = this.tab(id)
    if (!tab) return failed("notFound", "There is no such tab.")
    this.leaveFull()
    this.recent = [id, ...this.recent.filter((other) => other !== id)]
    this.store.setState((state) => ({
      activeTab: id,
      finding: state.activeTab === id ? state.finding : null,
      panes: this.patched(state.panes, tab.activePane, { attention: false }),
    }))
    this.focusEngine(tab.activePane)
    this.events.emit({ type: "focused", pane: tab.activePane, tab: id })
    this.scheduleSave()
    return done()
  }

  /** Moves through the tabs, wrapping at the ends. */
  cycleTab(step: number): Result {
    const { tabs, activeTab } = this.store.getState()
    if (tabs.length === 0) return failed("notFound", "No tab is open.")
    const at = tabs.findIndex((tab) => tab.id === activeTab)
    return this.focusTab(tabs[(at + step + tabs.length) % tabs.length].id)
  }

  /** Back to the tab that was in view before this one, and with the next call here again. */
  focusLastTab(): Result {
    const { activeTab } = this.store.getState()
    const last = this.recent.find((id) => id !== activeTab)
    if (last) return this.focusTab(last)
    const reason = "No other tab was used yet."
    this.notify(reason)
    return failed("notFound", reason)
  }

  moveTab(id: string, index: number): Result {
    const { tabs } = this.store.getState()
    const tab = tabs.find((other) => other.id === id)
    if (!tab) return failed("notFound", "There is no such tab.")
    const next = tabs.filter((other) => other !== tab)
    next.splice(Math.min(next.length, Math.max(0, index)), 0, tab)
    this.store.setState({ tabs: next })
    this.scheduleSave()
    return done()
  }

  /** An empty name lets the title follow the shell again. */
  renameTab(id: string, name: string): Result {
    if (!this.tab(id)) return failed("notFound", "There is no such tab.")
    this.patchTab(id, { name: name.trim() || null })
    this.scheduleSave()
    return done()
  }

  async closeTab(id: string, options: { force?: boolean } = {}): Promise<Result> {
    const tab = this.tab(id)
    if (!tab) return failed("notFound", "There is no such tab.")
    const panes = paneIds(tab.root)
    if (!options.force && !(await this.mayClose(panes, "tab"))) return failed("refused", "The tab was kept open.")
    // It may have closed on its own while the question was open.
    const current = this.tab(id)
    if (!current) return done()
    this.closeNow(current)
    return done()
  }

  /** Closes several tabs and asks at most once. `near` is the tab they are counted from. */
  async closeTabs(which: TabsBeside, near = this.store.getState().activeTab): Promise<Result> {
    const ids = tabsBeside(this.store.getState().tabs, which, near)
    if (ids.length === 0) return done()
    const open = () => ids.flatMap((id) => this.tab(id) ?? [])
    if (!(await this.mayClose(open().flatMap((tab) => paneIds(tab.root)), ids.length === 1 ? "tab" : ids.length))) return failed("refused", "The tabs were kept open.")
    const { activeTab } = this.store.getState()
    // A tab that was only restored connects once it is in view, so none of those that go may come into view.
    if (near && !ids.includes(near) && this.tab(near) && ids.includes(activeTab ?? "")) this.behindTool(() => this.focusTab(near))
    const now = this.store.getState().activeTab
    // The one in view goes last, and the others from the right, so that they come back from the left.
    for (const tab of open().reverse().sort((a, b) => Number(a.id === now) - Number(b.id === now))) this.closeNow(tab)
    return done()
  }

  private closeNow(tab: Tab) {
    this.remember({ ...this.savedTab(tab), at: this.store.getState().tabs.indexOf(tab), had: tab.root, tab: tab.id })
    this.dropTab(tab)
  }

  /** Whether something closed can be brought back. */
  canReopen(): boolean {
    return this.closed.length > 0
  }

  /** Opens the same terminals again in a new tab beside it. Files stay where they are, as each is open only once. */
  duplicateTab(id: string): Result {
    const { tabs, panes } = this.store.getState()
    const tab = tabs.find((other) => other.id === id)
    if (!tab) return failed("notFound", "There is no such tab.")
    const copies = new Map<string, string>()
    const copy = (node: LayoutNode): LayoutNode | null => {
      if (node.type === "split") {
        const [first, second] = [copy(node.first), copy(node.second)]
        return first && second ? { ...node, id: this.nextId("split"), first, second } : (first ?? second)
      }
      const { kind, profile, cwd, command, machine, server, zellij } = panes[node.id]
      if (kind === "file") return null
      const added = this.addPane(profile, cwd, command, command ? { id: machine, name: server ?? HERE.name } : HERE)
      if (zellij) this.patchPane(added, { zellij: { ...zellij, create: false, revive: false }, server, machine })
      copies.set(node.id, added)
      return { type: "pane", id: added }
    }
    const root = copy(tab.root)
    if (!root) return failed("invalid", "There is no terminal in this tab.")
    const added = this.insertTab({ name: tab.name, root, activePane: copies.get(tab.activePane) ?? paneIds(root)[0] })
    this.moveTab(added, tabs.indexOf(tab) + 1)
    for (const pane of paneIds(root)) this.events.emit({ type: "paneOpened", pane, tab: added })
    return this.focusTab(added)
  }

  /** Takes a pane out of its split into a tab of its own. Its program goes on. */
  movePaneToTab(pane: string): Result {
    const tab = this.tabOf(pane)
    if (!tab) return failed("notFound", "There is no such pane.")
    const root = removePane(tab.root, pane)
    if (!root) return done()
    const activePane = tab.activePane === pane ? (heirOf(tab.root, pane) ?? paneIds(root)[0]) : tab.activePane
    this.patchTab(tab.id, { root, activePane, maximized: null })
    const added = this.insertTab({ name: null, root: { type: "pane", id: pane }, activePane: pane })
    this.moveTab(added, this.store.getState().tabs.findIndex((other) => other.id === tab.id) + 1)
    return this.focusTab(added)
  }

  private remember(closed: Closed) {
    this.closed.push(closed)
    if (this.closed.length > MAX_CLOSED) this.closed.shift()
  }

  private dropTab(tab: Tab) {
    const { tabs, activeTab } = this.store.getState()
    const at = tabs.findIndex((other) => other.id === tab.id)
    const next = tabs.filter((other) => other.id !== tab.id)
    this.recent = this.recent.filter((id) => id !== tab.id)
    for (const pane of paneIds(tab.root)) this.releasePane(pane)
    this.store.setState((state) => ({
      tabs: next,
      activeTab: activeTab === tab.id ? null : activeTab,
      renaming: state.renaming === tab.id ? null : state.renaming,
    }))
    if (activeTab === tab.id && next.length > 0) this.behindTool(() => this.focusTab(next[Math.min(at, next.length - 1)].id))
    this.scheduleSave()
  }

  /** Brings back what was closed last, a tab or a pane. */
  async reopenTab(): Promise<Result> {
    const saved = this.closed.pop()
    if (!saved) {
      const reason = "There is nothing closed to reopen."
      this.notify(reason)
      return failed("notFound", reason)
    }
    if ("spot" in saved) return this.reopenPane(saved)
    const id = this.restoreTab(saved)
    this.moveTab(id, saved.at)
    const renewed = new Map([[saved.tab, id]])
    const compare = (had: LayoutNode, now: LayoutNode) => {
      renewed.set(had.id, now.id)
      if (had.type === "pane" || now.type === "pane") return
      compare(had.first, now.first)
      compare(had.second, now.second)
    }
    const tab = this.tab(id)
    if (tab) compare(saved.had, tab.root)
    this.renew(renewed)
    return this.focusTab(id)
  }

  private reopenPane({ root, pane, spot, tab: id }: Extract<Closed, { spot: Spot }>): Result {
    const tab = this.tab(id)
    if (!tab || root.type !== "pane") return failed("notFound", "Its tab isn’t open any more.")
    const added = this.restorePane(root)
    this.renew(new Map([[pane, added]]))
    this.patchTab(id, { root: putBack(tab.root, spot, added), maximized: null })
    this.events.emit({ type: "paneOpened", pane: added, tab: id })
    this.scheduleSave()
    return this.focusPane(added)
  }

  /** What comes back has new ids, by which panes that closed earlier find their place. */
  private renew(ids: Map<string, string>) {
    const now = (id: string) => ids.get(id) ?? id
    for (const closed of this.closed) {
      if (!("spot" in closed)) continue
      closed.tab = now(closed.tab)
      closed.spot = { ...closed.spot, beside: now(closed.spot.beside) }
    }
  }

  private async mayClose(panes: string[], what: "tab" | "pane" | "window" | number): Promise<boolean> {
    if (!(await this.mayLose(panes))) return false
    // A login that is still being tried has nothing to lose.
    // Closing leaves a Zellij session running, so there is nothing to ask about.
    const running = panes.filter((id) => this.store.getState().panes[id]?.state === "running" && !this.isFile(id) && !this.store.getState().panes[id].zellij)
    const busy = await this.backend.busySessions(running).catch(() => [])
    if (busy.length === 0) return true
    const program = busy[0][1] || "A program"
    const detail = busy.length === 1 ? `${program} is still running. Closing stops it.` : `${busy.length} programs are still running. Closing stops them.`
    const several = typeof what === "number"
    const answer = this.ask({ title: several ? `Close ${what} tabs?` : `Close this ${what}?`, detail, confirm: several ? "Close tabs" : `Close ${what}` })
    const { question } = this.store.getState()
    // Nothing is left to ask about once the programs have ended on their own.
    const left = new Set(busy.map(([pane]) => pane))
    const stop = this.subscribe((event) => {
      if (event.type !== "exited" || !left.delete(event.pane) || left.size > 0) return
      question?.answer(true)
    })
    return answer.finally(stop)
  }

  /** Whether no file has unsaved changes, or the user saves them or lets them go. */
  private async mayLose(panes: string[], which: (file: string) => boolean = () => true): Promise<boolean> {
    const held = () => panes.flatMap((id) => this.store.getState().panes[id]?.files?.open.filter((file) => which(file.id)) ?? [])
    // Asked for again while the first one still waits: nothing more is to be done than to say so.
    const waited = held().filter(({ id }) => this.closingOn.has(id))
    if (waited.length > 0) {
      this.sayStillSaving(waited)
      return false
    }
    // Until a save has landed, what will be on disk isn't what the file counts as unsaved against.
    const running = () => held().filter(({ id }) => this.fileSaves.has(id))
    let failed = false
    if (running().length > 0) {
      await this.whileSaving(running(), async () => {
        for (let files = running(); files.length > 0; files = running()) {
          const results = await Promise.all(files.map(({ id }) => this.fileSaves.get(id)))
          failed ||= results.some((result) => result && !result.ok)
        }
      })
    }
    const unsaved = held().filter((file) => file.unsaved)
    // After a save that failed, nothing closes unasked.
    if (unsaved.length === 0) return !failed
    const names = unsaved.map(({ path, server }) => `\u2068${fileName(path)}\u2069 on ${server ?? "this computer"}`)
    const one = unsaved.length === 1
    const answer = await this.choose({
      title: one ? `Save changes to \u2068${fileName(unsaved[0].path)}\u2069?` : `Save changes to ${unsaved.length} files?`,
      detail: `${one ? `It’s on ${unsaved[0].server ?? "this computer"}` : `${names.join(", ")}`}. Without saving, your changes are lost.`,
      confirm: "Save",
      other: "Don’t save",
      plain: true,
    })
    if (answer !== true) return answer === "other"
    const saved = await this.whileSaving(unsaved, async () => {
      for (const { id } of unsaved) if (!(await this.saveFile(id)).ok) return false
      return true
    })
    if (!saved) return false
    // More may have been typed while it was written, in these files or in others: that is asked about too.
    return this.mayLose(panes, which)
  }

  /** Runs what closing waits for, and says so when that takes long. */
  private async whileSaving<T>(files: FileRef[], run: () => Promise<T>): Promise<T> {
    for (const { id } of files) this.closingOn.add(id)
    let said: number | undefined
    // A save that asks something says for itself why it isn't done.
    const late = setTimeout(() => !this.store.getState().question && (said = this.sayStillSaving(files)), SAVING_TIME)
    try {
      return await run()
    } finally {
      clearTimeout(late)
      for (const { id } of files) this.closingOn.delete(id)
      // Not one that came after it, such as why the save failed.
      const { notice } = this.store.getState()
      if (notice && (notice.id === said || notice.lasting)) this.dismissNotice()
    }
  }

  private sayStillSaving(files: FileRef[]): number {
    const what = files.length === 1 ? `\u2068${fileName(files[0].path)}\u2069` : `${files.length} files`
    return this.notify(`Still saving ${what}. Nothing closes until that is done.`, "plain", { lasting: true })
  }

  /* Files */

  /** Shows a file of the machine that `from` is on: in the file pane of its tab, or else in a new one beside it. */
  openFile(path: string, { from = this.focusedPane(), line = 1, column = 1, focus = true, on }: { from?: string; line?: number; column?: number; focus?: boolean; on?: FilesOn } = {}): Result<{ pane: string; file: string }> {
    const tab = from ? this.tabOf(from) : undefined
    const source = this.store.getState().panes[from ?? ""]
    if (!tab || !source) return failed("notFound", "There is no such pane.")
    if (!path) return failed("invalid", "There is no file to open.")
    // Of the machine of the pane it was asked from, unless another one is named.
    const { server, machine, profile, way } = on ?? source
    const file: FileRef = { id: this.nextId("file"), path, server, machine, profile, way, line: countFrom1(line), column: countFrom1(column), unsaved: false }
    // A file is open once, so there are never two unsaved copies of it.
    for (const pane of Object.values(this.store.getState().panes)) {
      const at = pane.files?.open.findIndex((other) => sameFile(other, file)) ?? -1
      if (!pane.files || at < 0) continue
      // A line was asked for, which only the text has.
      const asked = file.line > 1 || file.column > 1 ? { view: "edit" as const } : {}
      const open = pane.files.open.map((other, index) => (index === at ? { ...other, ...asked, machine: machine ?? other.machine, line: file.line, column: file.column } : other))
      this.showFiles(pane.id, { open, active: at })
      if (focus) this.focusPane(pane.id)
      // A click on a name without a line leaves the place as it was.
      if (file.line > 1 || file.column > 1) this.drafts.get(open[at].id)?.draft.jump(file.line, file.column)
      this.views.get(pane.id)?.reload()
      return done({ pane: pane.id, file: open[at].id })
    }
    const ids = paneIds(tab.root)
    const holder = [source.id, ...ids].find((id) => this.isFile(id))
    const files = holder ? this.store.getState().panes[holder].files : null
    let pane = holder
    if (pane && files) this.showFiles(pane, { open: [...files.open, file], active: files.open.length })
    else {
      pane = this.addFilePane({ open: [file], active: 0 })
      const width = (arrange(tab.root).panes.get(source.id)?.width ?? 1) * (this.room?.().width ?? Number.POSITIVE_INFINITY)
      this.putBeside(tab, source.id, width / 2 < BESIDE_WIDTH ? "column" : "row", pane)
    }
    if (focus) this.focusPane(pane)
    return done({ pane, file: file.id })
  }

  /** Reads again what is open of these files, after something else has written them. Unsaved text stays. */
  reloadFiles(which: (file: FileRef) => boolean) {
    for (const [pane, { files }] of Object.entries(this.store.getState().panes)) {
      for (const file of files?.open.filter(which) ?? []) {
        const view = frontFile(files)?.id === file.id ? this.views.get(pane) : undefined
        if (view) view.reload()
        else if (this.texts.has(file.id)) void this.readFile(file.id)
      }
    }
  }

  /** Closes one file of a pane, and with the last one the pane. */
  async closeFile(pane: string, file: string): Promise<Result> {
    const open = () => this.store.getState().panes[pane]?.files?.open ?? []
    if (!open().some(({ id }) => id === file)) return failed("notFound", "There is no such file.")
    if (open().length === 1) return this.closePane(pane)
    if (!(await this.mayLose([pane], (id) => id === file))) return failed("refused", "The file was kept open.")
    // The list may have changed while the question was open.
    const files = this.store.getState().panes[pane]?.files
    const at = open().findIndex(({ id }) => id === file)
    if (!files || at < 0) return done()
    const left = files.open.filter(({ id }) => id !== file)
    this.forget(files.open[at])
    this.showFiles(pane, { open: left, active: Math.min(files.active > at ? files.active - 1 : files.active, left.length - 1) })
    return done()
  }

  /** Closes every file of a pane but this one. */
  async closeOtherFiles(pane: string, file: string): Promise<Result> {
    const open = () => this.store.getState().panes[pane]?.files?.open ?? []
    if (!open().some(({ id }) => id === file)) return failed("notFound", "There is no such file.")
    // Only these are asked about, and only these close, whatever is opened meanwhile.
    const others = new Set(open().flatMap(({ id }) => (id === file ? [] : [id])))
    if (!(await this.mayLose([pane], (id) => others.has(id)))) return failed("refused", "The files were kept open.")
    const closing = open().filter(({ id }) => others.has(id))
    const left = open().filter(({ id }) => !others.has(id))
    if (closing.length === 0 || left.length === 0) return done()
    for (const ref of closing) this.forget(ref)
    this.showFiles(pane, { open: left, active: Math.max(0, left.findIndex(({ id }) => id === file)) })
    return done()
  }

  /**
   * Gives a file a pane of its own, beside this one or in a new tab. It keeps its id, and with it
   * its unsaved text, what can be undone and its place.
   */
  moveFile(pane: string, file: string, to: "split" | "tab"): Result<{ pane: string }> {
    const tab = this.tabOf(pane)
    const files = this.store.getState().panes[pane]?.files
    const ref = files?.open.find(({ id }) => id === file)
    if (!tab || !files || !ref) return failed("notFound", "There is no such file.")
    const at = files.open.indexOf(ref)
    const left = files.open.filter((other) => other !== ref)
    if (left.length === 0 && (to === "split" || tab.root.type === "pane")) return done({ pane })
    if (this.store.getState().finding === pane) this.closeFind()
    const added = this.addFilePane({ open: [ref], active: 0 })
    if (to === "split") this.putBeside(tab, pane, "row", added)
    if (left.length > 0) this.showFiles(pane, { open: left, active: Math.min(files.active > at ? files.active - 1 : files.active, left.length - 1) })
    if (to === "tab") {
      const id = this.insertTab({ name: null, root: { type: "pane", id: added }, activePane: added })
      this.events.emit({ type: "paneOpened", pane: added, tab: id })
    }
    if (left.length === 0) this.dropEmptied(pane)
    this.focusPane(added)
    this.scheduleSave()
    return done({ pane: added })
  }

  /** A file pane whose only file has moved to another tab. */
  private dropEmptied(pane: string) {
    const tab = this.tabOf(pane)
    const root = tab && removePane(tab.root, pane)
    if (!tab || !root) return
    // What it had is open elsewhere now, so none of it is let go.
    this.patchPane(pane, { files: null })
    this.releasePane(pane)
    const activePane = tab.activePane === pane ? (heirOf(tab.root, pane) ?? paneIds(root)[0]) : tab.activePane
    this.patchTab(tab.id, { root, activePane, maximized: null })
  }

  /** Brings one of a pane's files to the front, and the pane with it. */
  showFile(pane: string, file: string): Result {
    const files = this.store.getState().panes[pane]?.files
    const active = files?.open.findIndex(({ id }) => id === file) ?? -1
    if (!files || active < 0) return failed("notFound", "There is no such file.")
    this.showFiles(pane, { ...files, active })
    return this.focusPane(pane)
  }

  /** What was read of a file before, if anything. */
  textOf(file: string): Result<FileRead> | undefined {
    return this.texts.get(file)
  }

  /** Reads an open file. While nothing about it changed, the answer is the same object as before. */
  async readFile(file: string, head = false): Promise<Result<FileRead>> {
    const ref = this.fileRef(file)
    if (!ref) return failed("notFound", "There is no such file.")
    const before = this.texts.get(file)
    // A file that was shown in part goes on being shown that way.
    const part = head || (before?.ok === true && before.value.type === "text" && before.value.cut)
    const writes = this.drafts.get(file)?.writes
    // A server's file that takes long is fetched once, however often it is looked at meanwhile.
    const key = ref.server !== null && !before?.ok ? `${file} ${part} ${ref.machine}` : null
    let reading = key === null ? undefined : this.loading.get(key)
    if (!reading) {
      reading = this.readFrom(ref, part, before)
      if (key !== null) {
        this.loading.set(key, reading)
        void reading.finally(() => this.loading.delete(key))
      }
    }
    const read = await reading
    // What was read before stays on screen while its server can't be reached.
    if (!read.ok && before?.ok && this.fileRef(file)?.offline) return before
    const held = this.drafts.get(file)
    // An answer from before a save says nothing about the file as it is now.
    if (held && (this.fileSaves.has(file) || held.writes !== writes)) return this.texts.get(file) ?? read
    if (held) {
      if (read.ok) this.compare(file, held, read.value)
      // Unsaved text stays on screen, whatever became of the file.
      const shown = this.texts.get(file)
      if (shown && held.draft.changed() && !(read.ok && read.value.type === "text")) return shown
    }
    // The same one, or it would be compared letter by letter.
    if (before && (before === read || JSON.stringify(before) === JSON.stringify(read))) return before
    // It may have been closed while it was read.
    if (this.fileRef(file)) this.texts.set(file, read)
    return read
  }

  setFileView(file: string, view: Pick<FileRef, "view" | "both">) {
    this.patchFile(file, view)
  }

  /**
   * The bytes of an open PDF. A server's are kept while the file is open, so that they are
   * fetched once, and only in memory.
   */
  async readPdf(file: string, version: string): Promise<Result<ArrayBuffer>> {
    const ref = this.fileRef(file)
    if (!ref) return failed("notFound", "There is no such file.")
    if (ref.server === null) return this.attempt(() => this.backend.readPdf(ref.path))
    let kept = this.pdfs.get(file)
    if (kept?.version !== version) {
      const machine = this.machineOf(ref)
      if (!machine) return this.unreached(ref)
      // Kept from the start, so that one that is under way isn't asked for again.
      kept = { version, bytes: this.attempt(() => this.backend.readServerPdf(machine, ref.path, ref.id)) }
      this.pdfs.set(file, kept)
      const read = await kept.bytes
      if (read.ok) this.reach((other) => other.id === file, machine)
      else if (this.pdfs.get(file) === kept) this.pdfs.delete(file)
    }
    const read = await kept.bytes
    if (!read.ok) return isClosed(read.error.message) && this.fileRef(file) ? this.unreached(ref) : read
    // A copy each time, as the viewer keeps what it is given.
    return done(read.value.slice(0))
  }

  pdfPassword(file: string): string | undefined {
    return this.pdfPasswords.get(file)
  }

  keepPdfPassword(file: string, password: string) {
    if (this.fileRef(file)) this.pdfPasswords.set(file, password)
  }

  /** A file that an open one refers to, such as a picture in Markdown. */
  async readBeside(file: string, path: string): Promise<Result<FileRead>> {
    const ref = this.fileRef(file)
    if (!ref) return failed("notFound", "There is no such file.")
    // A server's paths are its own, and never name a file of this computer.
    if (ref.server === null) return this.attempt(() => this.backend.readFile(path, false))
    const machine = this.machineOf(ref)
    if (!machine) return this.unreached(ref)
    const read = await this.attempt(() => this.backend.readServerPicture(machine, path, file))
    if (!read.ok && isClosed(read.error.message)) return this.unreached(ref)
    if (read.ok) this.reach((other) => other.id === file, machine)
    return read
  }

  /** Leaves what a closed file still waits for from its server. */
  private forget({ id, server }: FileRef) {
    this.texts.delete(id)
    this.drafts.delete(id)
    this.pdfs.delete(id)
    this.pdfPasswords.delete(id)
    if (server !== null) void this.backend.stopServerReads(id)
  }

  fetchPicture(url: string): Promise<Result<FileRead>> {
    return this.attempt(() => this.backend.fetchPicture(url))
  }

  draftOf(file: string): Draft | undefined {
    return this.drafts.get(file)?.draft
  }

  /** An editor made this out of what was read. It stays until the file is closed. */
  keepDraft(file: string, draft: Draft, { version, encoding }: { version: string; encoding: Encoding }) {
    this.drafts.set(file, { draft, version, encoding, writes: 0 })
  }

  /** The text in an editor changed. */
  edited(file: string) {
    const held = this.drafts.get(file)
    const ref = this.fileRef(file)
    if (held && ref && ref.unsaved !== held.draft.changed()) this.patchFile(file, { unsaved: !ref.unsaved })
  }

  /** Follows what another program did to a file that is in an editor. */
  private compare(file: string, held: Held, read: FileRead) {
    if (read.type === "text" && read.version === held.version) return this.patchFile(file, { stale: undefined })
    if (held.draft.changed()) return this.patchFile(file, { stale: read.type === "missing" ? "gone" : "changed" })
    // Kept, as an editor may be showing it: it takes the text once there is one again.
    if (read.type !== "text") return this.patchFile(file, { stale: undefined })
    this.take(file, held, read)
  }

  private take(file: string, held: Held, { text, version, encoding }: Extract<FileRead, { type: "text" }>) {
    Object.assign(held, { version, encoding })
    held.draft.load(text)
    this.patchFile(file, { unsaved: false, stale: undefined, comparing: undefined })
  }

  /** Shows the unsaved text beside what is on disk. Neither changes until one is chosen. */
  compareFile(file: string): Result {
    const pane = Object.values(this.store.getState().panes).find(({ files }) => files?.open.some(({ id }) => id === file))
    if (!pane || !this.drafts.get(file)?.draft.changed()) return failed("notFound", "There is nothing to compare.")
    if (this.store.getState().finding === pane.id) this.closeFind()
    this.patchFile(file, { comparing: true })
    return this.showFile(pane.id, file)
  }

  endCompare(file: string) {
    this.patchFile(file, { comparing: undefined })
  }

  /** What is on disk now, beside the unsaved text. With `before`, an unchanged server's file isn't sent again. */
  async diskFile(file: string, before?: Result<FileRead>): Promise<Result<FileRead>> {
    const ref = this.fileRef(file)
    if (!ref) return failed("notFound", "There is no such file.")
    const writes = this.drafts.get(file)?.writes
    const read = await this.readFrom(ref, false, before)
    const held = this.drafts.get(file)
    if (read.ok && held && !this.fileSaves.has(file) && held.writes === writes) this.compare(file, held, read.value)
    return read
  }

  /**
   * Gives up the changes for what is on disk. Undo brings them back. With `seen`, only while
   * that version is still the one there.
   */
  async loadFile(file: string, seen?: string): Promise<Result> {
    const ref = this.fileRef(file)
    const held = this.drafts.get(file)
    if (!ref || !held) return failed("notFound", "There is no such file.")
    const given = held.draft.text()
    const read = await this.readFrom(ref, false)
    if (!read.ok) return read
    if (held.draft.text() !== given) return this.couldNot(`Nothing was loaded, as you typed in ${fileName(ref.path)} while it was read.`)
    if (read.value.type !== "text" || read.value.cut) return this.couldNot(`Couldn’t load ${fileName(ref.path)}. It can’t be edited as it is now.`)
    if (seen !== undefined && read.value.version !== seen) return failed("refused", "It changed again.")
    this.texts.set(file, read)
    this.take(file, held, read.value)
    return done()
  }

  /**
   * Writes what is in the editor. Nothing that another program wrote is lost without being agreed to.
   * With `seen`, only that version is written over, and with null only a file that isn't there.
   */
  saveFile(file: string, seen?: string | null): Promise<Result> {
    const running = this.fileSaves.get(file)
    if (running) return running.then((result) => (result.ok ? this.saveFile(file, seen) : result))
    const held = this.drafts.get(file)
    const ref = this.fileRef(file)
    if (!held || !ref || (!held.draft.changed() && !ref.stale)) return Promise.resolve(done())
    this.patchFile(file, { saving: true })
    const save = this.write(ref, held, seen).finally(() => {
      this.fileSaves.delete(file)
      this.patchFile(file, { saving: false })
    })
    this.fileSaves.set(file, save)
    return save
  }

  private async write(ref: FileRef, held: Held, seen?: string | null): Promise<Result> {
    const { id, path } = ref
    const where = ref.server === null ? "this computer" : `\u2068${ref.server}\u2069`
    const name = `\u2068${fileName(path)}\u2069`
    let expected: string | null = seen ?? held.version
    let inPlace = false
    for (;;) {
      const text = held.draft.text()
      const written = await this.writeTo(this.fileRef(id) ?? ref, text, held.encoding, expected, inPlace)
      if (this.fileRef(id)?.offline) return this.couldNot(`Couldn’t save ${name}. ${where} isn’t connected, and your changes are kept here.`)
      if (!written.ok) return this.couldNot(`Couldn’t save ${name}: ${written.error.message}`)
      const answer = written.value
      switch (answer.type) {
        case "saved": {
          held.version = answer.version
          held.writes++
          const before = this.texts.get(id)
          if (before?.ok && before.value.type === "text") this.texts.set(id, done({ ...before.value, text, version: answer.version }))
          this.patchFile(id, { unsaved: held.draft.saved(text), stale: undefined, comparing: undefined })
          return done()
        }
        case "failed":
          return this.couldNot(`Couldn’t save ${name}: ${answer.reason}${inPlace ? "" : " The file is unchanged."}`)
        case "changed": {
          // Compare says so itself.
          if (seen !== undefined) return failed("refused", "It changed again.")
          const choice = await this.choose({
            title: `${name} changed on ${where} since you opened it.`,
            detail: "Keeping yours writes over what is there now. Loading that one gives up your changes.",
            confirm: "Keep mine",
            other: "Load that one",
            look: "Compare",
          })
          if (choice === "look") this.compareFile(id)
          if (choice === "other") await this.loadFile(id)
          if (choice !== true) return failed("refused", "Nothing was saved.")
          expected = null
          break
        }
        case "gone":
          if (seen === null) {
            expected = null
            break
          }
          if (seen !== undefined) return failed("refused", "It changed again.")
          if (!(await this.ask({ title: `${name} is no longer on ${where}.`, detail: "Saving writes it again.", confirm: "Save", plain: true }))) return failed("refused", "Nothing was saved.")
          expected = null
          break
        case "inPlace":
          if (answer.reason !== held.agreed && !(await this.ask({ title: `Save ${name} in place?`, detail: `It can only be written over where it is, because ${answer.reason}. If something goes wrong meanwhile, the file can be damaged.`, confirm: "Save anyway" })))
            return failed("refused", "Nothing was saved.")
          held.agreed = answer.reason
          inPlace = true
          break
      }
    }
  }

  /** The connection to go over for a server's file: its own while a terminal is logged in on it, or else one that leads the same way. */
  private machineOf(ref: FileRef): string | null {
    const { panes, logins } = this.store.getState()
    const open = Object.values(panes).flatMap(({ kind, machine, connected, state }) => (kind === "terminal" && state === "running" && connected && machine ? [machine] : []))
    if (ref.machine && open.includes(ref.machine)) return ref.machine
    const same = open.find((machine) => ref.profile !== null && logins[machine]?.profile === ref.profile && logins[machine].way === ref.way)
    return same ?? ref.machine
  }

  /** With `before`, a server's file that looks unchanged isn't sent again, and that is returned. */
  private async readFrom(ref: FileRef, head: boolean, before?: Result<FileRead>): Promise<Result<FileRead>> {
    if (ref.server === null) return this.attempt(() => this.backend.readFile(ref.path, head))
    const machine = this.machineOf(ref)
    if (!machine) return this.unreached(ref)
    const known = before?.ok && (before.value.type === "text" || before.value.type === "picture" || before.value.type === "pdf") ? before.value.version : null
    const read = await this.attempt(() => this.backend.readServerFile(machine, ref.path, head, known, ref.id))
    if (!read.ok && isClosed(read.error.message)) return this.unreached(ref)
    if (!read.ok) return read
    this.reach((other) => other.id === ref.id, machine)
    // Nothing comes back only for what was known.
    return read.value ? done(read.value) : before!
  }

  private async writeTo(ref: FileRef, text: string, encoding: Encoding, expected: string | null, inPlace: boolean): Promise<Result<FileSave>> {
    if (ref.server === null) return this.attempt(() => this.backend.writeFile(ref.path, text, encoding, expected, inPlace))
    const machine = this.machineOf(ref)
    if (!machine) return this.unreached(ref)
    const written = await this.attempt(() => this.backend.writeServerFile(machine, ref.path, text, encoding, expected, inPlace))
    if (written.ok && written.value.type === "failed" && isClosed(written.value.reason)) return this.unreached(ref)
    if (written.ok) this.reach((other) => other.id === ref.id, machine)
    return written
  }

  private unreached(ref: FileRef): Result<never> {
    this.patchFile(ref.id, { offline: true })
    return failed("failed", `\u2068${ref.server}\u2069 isn’t connected.`)
  }

  /** These files of servers are now reached over this connection. */
  private reach(which: (file: FileRef) => boolean, machine: string) {
    for (const pane of Object.values(this.store.getState().panes)) {
      const files = pane.files
      if (!files?.open.some((file) => file.server !== null && which(file) && (file.machine !== machine || file.offline))) continue
      const open = files.open.map((file) => (file.server !== null && which(file) ? { ...file, machine, offline: false } : file))
      this.patchPane(pane.id, this.fromFront({ ...files, open }))
    }
  }

  /** Logs in again to the server of a file, in the terminal that lost it if it is still there. */
  reconnectFile(file: string): Result {
    const ref = this.fileRef(file)
    const panes = Object.values(this.store.getState().panes)
    const holder = panes.find(({ files }) => files?.open.some(({ id }) => id === file))
    if (!ref || !holder) return failed("notFound", "There is no such file.")
    const over = panes.filter(({ kind, profile, state }) => kind === "terminal" && profile !== null && profile === ref.profile && state === "ended")
    // One beside the file rather than one in another tab.
    const beside = this.store.getState().tabs.map(({ root }) => paneIds(root)).find((ids) => ids.includes(holder.id)) ?? []
    const ended = over.find(({ id }) => beside.includes(id)) ?? over[0]
    if (ended) {
      void this.restartPane(ended.id)
      return this.focusPane(ended.id)
    }
    const added = this.splitPane(holder.id, "row")
    return added.ok ? done() : added
  }

  private couldNot(reason: string): Result<never> {
    this.notify(reason, "error")
    return failed("refused", reason)
  }

  private patchFile(file: string, patch: Partial<FileRef>) {
    const pane = Object.values(this.store.getState().panes).find(({ files }) => files?.open.some(({ id }) => id === file))
    const before = pane?.files?.open.find(({ id }) => id === file)
    if (!pane?.files || !before || (Object.keys(patch) as (keyof FileRef)[]).every((key) => before[key] === patch[key])) return
    this.patchPane(pane.id, { files: { ...pane.files, open: pane.files.open.map((other) => (other === before ? { ...other, ...patch } : other)) } })
  }

  private fileRef(file: string): FileRef | undefined {
    for (const { files } of Object.values(this.store.getState().panes)) {
      const found = files?.open.find(({ id }) => id === file)
      if (found) return found
    }
  }

  /** From a file back to the terminal of its tab that was used last. */
  backToTerminal(pane: string): Result {
    const tab = this.tabOf(pane)
    if (!tab) return failed("notFound", "There is no such pane.")
    const terminals = paneIds(tab.root).filter((id) => !this.isFile(id))
    const last = this.lastTerminal.get(tab.id)
    const target = last && terminals.includes(last) ? last : terminals[0]
    return target ? this.focusPane(target) : failed("notFound", "There is no terminal in this tab.")
  }

  markUnsaved(file: string, unsaved: boolean): Result {
    const pane = Object.values(this.store.getState().panes).find(({ files }) => files?.open.some(({ id }) => id === file))
    if (!pane?.files) return failed("notFound", "There is no such file.")
    this.patchPane(pane.id, { files: { ...pane.files, open: pane.files.open.map((other) => (other.id === file ? { ...other, unsaved } : other)) } })
    return done()
  }

  /** Puts a file pane's view in touch, to give it the keyboard. Returns what takes it away again. */
  attachView(pane: string, view: FileView): () => void {
    this.views.set(pane, view)
    if (this.focusedPane() === pane) this.focusEngine(pane)
    return () => {
      if (this.views.get(pane) === view) this.views.delete(pane)
    }
  }

  private isFile(pane: string): boolean {
    return this.store.getState().panes[pane]?.kind === "file"
  }

  /** What a file pane takes from the file in front. */
  private fromFront(files: Files): Partial<Pane> {
    const file = frontFile(files)
    if (!file) return { files }
    const { server, machine, profile, way, path } = file
    return { files, server, machine, profile, way, cwd: folderOf(path) }
  }

  private showFiles(pane: string, files: Files) {
    this.patchPane(pane, this.fromFront(files))
    this.events.emit({ type: "titleChanged", pane, title: paneTitle(this.store.getState().panes[pane], this.store.getState().settings) })
    this.scheduleSave()
  }

  private addFilePane(files: Files): string {
    const id = this.addPane(null, null)
    this.patchPane(id, { kind: "file", state: "running", ...this.fromFront(files) })
    return id
  }

  /* Panes */

  splitPane(pane: string, direction: Direction, options: OpenOptions = {}): Result<{ pane: string }> {
    const tab = this.tabOf(pane)
    const source = this.store.getState().panes[pane]
    if (!tab || !source) return failed("notFound", "There is no such pane.")
    const file = source.kind === "file"
    const own = options.profile === undefined
    // A file outlasts its profile, and then there is only this computer's shell left to offer for a local one.
    const profile = !own ? options.profile! : file && !profileOf(this.store.getState().settings, source.profile) ? null : source.profile
    if (profile !== null && !profileOf(this.store.getState().settings, profile))
      return failed("notFound", "There is no such profile.")
    if (file && own && source.server !== null && profile === null) {
      const reason = `There is no saved server to open a terminal on ${source.server} with.`
      this.notify(reason)
      return failed("invalid", reason)
    }
    // From a file, a profile that leads elsewhere by now waits for the user, as a restored pane does.
    const added = this.addPane(profile, options.cwd ?? (file && source.server !== null ? null : source.cwd), null, HERE, file && own ? source.way : null)
    this.putBeside(tab, pane, direction, added)
    if (options.focus !== false) this.focusPane(added)
    else void this.start(added)
    return done({ pane: added })
  }

  /** Attaches to a Zellij session in a tab or a split. One that is attached already is gone to instead of opening another tab. */
  openZellij(session: Attached, group: Pick<Group, "key" | "name" | "machine" | "profile">, split = false): Result<{ pane: string }> {
    const there = !split && attachedIn(this.store.getState().panes, group.key, session.name)
    // Without its profile the attach would run on this computer instead.
    if (group.machine !== null && !profileOf(this.store.getState().settings, group.profile)) return failed("failed", "That server isn’t saved here any more.")
    this.showTerminal()
    if (there) {
      this.focusPane(there)
      return done({ pane: there })
    }
    // A pane this session was left in takes it up again.
    const left = !split && !session.create && Object.values(this.store.getState().panes).find((pane) => pane.zellij?.name === session.name && pane.state === "ended" && keyOfPane(pane) === group.key)?.id
    if (left) {
      // What was asked for now counts, and not how it was left.
      this.patchPane(left, { zellij: session, exit: null })
      this.focusPane(left)
      void this.restartPane(left)
      return done({ pane: left })
    }
    const source = this.focusedPane()
    const tab = source ? this.tabOf(source) : undefined
    const remote = group.machine !== null
    const way = remote ? wayOf(this.store.getState().settings, group.profile) : null
    const pane = this.addPane(remote ? group.profile : null, null, null, HERE, way)
    this.patchPane(pane, { zellij: session, server: remote ? group.name : null, machine: group.machine })
    if (split && source && tab) this.putBeside(tab, source, "row", pane)
    else this.events.emit({ type: "paneOpened", pane, tab: this.insertTab({ name: null, root: { type: "pane", id: pane }, activePane: pane }) })
    this.focusPane(pane)
    if (session.create) this.zellij.changed(group.key)
    return done({ pane })
  }

  /** Goes to a tab or a pane of a session, and attaches to it first when no pane is. */
  async goZellij(session: Attached, group: Pick<Group, "key" | "name" | "machine" | "profile">, place: ZellijPlace): Promise<Result> {
    const opened = this.openZellij(session, group)
    if (!opened.ok) return opened
    const { pane } = opened.value
    const turn = ++this.turns
    this.going.set(pane, turn)
    // Zellij draws on the other screen once its server has this client. A new login may wait for a password.
    const drawn = () => {
      const engine = this.engines.get(pane)
      return engine?.takesOver() && engine.screen().trim() !== ""
    }
    let waited = false
    for (let looks = 0; !drawn(); looks++) {
      const state = this.store.getState().panes[pane]?.state
      if (!state || state === "ended" || looks > ATTACH_LOOKS || this.going.get(pane) !== turn) return done()
      waited = true
      await pause(ATTACH_LOOK)
    }
    if (waited) await pause(ATTACH_SETTLES)
    const now = this.store.getState().panes[pane]
    if (!now || now.state !== "running" || this.going.get(pane) !== turn) return done()
    this.engine(pane).send(I_AM_HERE)
    return this.zellij.go(group.key, now.zellij!.name, now.machine, place, () => this.engine(pane).send(TAKE_IT_BACK))
  }

  private putBeside(tab: Tab, pane: string, direction: Direction, added: string) {
    const root = splitPane(tab.root, pane, direction, { split: this.nextId("split"), pane: added })
    this.patchTab(tab.id, { root, maximized: null })
    this.events.emit({ type: "paneOpened", pane: added, tab: tab.id })
    this.scheduleSave()
  }

  focusPane(pane: string): Result {
    const tab = this.tabOf(pane)
    if (!tab) return failed("notFound", "There is no such pane.")
    const maximized = tab.maximized && tab.maximized !== pane ? null : tab.maximized
    this.patchTab(tab.id, { activePane: pane, maximized })
    return this.focusTab(tab.id)
  }

  /** Called when the browser itself moved focus into a pane, for example by a click. */
  notePaneFocus(pane: string) {
    const tab = this.tabOf(pane)
    if (!tab || tab.activePane === pane) return
    this.patchTab(tab.id, { activePane: pane })
    this.store.setState(({ panes }) => ({ panes: this.patched(panes, pane, { attention: false }) }))
    this.events.emit({ type: "focused", pane, tab: tab.id })
  }

  focusNeighbour(pane: string, side: Side): Result {
    const tab = this.tabOf(pane)
    if (!tab) return failed("notFound", "There is no such pane.")
    const next = neighbour(tab.root, pane, side) ?? farthest(tab.root, pane, OPPOSITE[side])
    if (next) return this.focusPane(next)
    const reason = "There is no other pane in that direction."
    this.notify(reason)
    return failed("notFound", reason)
  }

  cyclePane(step: number): Result {
    const pane = this.focusedPane()
    const tab = pane && this.tabOf(pane)
    if (!pane || !tab) return failed("notFound", "No pane is open.")
    const ids = paneIds(tab.root)
    return this.focusPane(ids[(ids.indexOf(pane) + step + ids.length) % ids.length])
  }

  /** Tells how large the area of the panes is, which limits their dividers. */
  measurePanes(room: () => Room): () => void {
    this.room = room
    return () => {
      if (this.room === room) this.room = undefined
    }
  }

  resizePane(pane: string, direction: Direction, steps: number): Result {
    const tab = this.tabOf(pane)
    if (!tab) return failed("notFound", "There is no such pane.")
    this.patchTab(tab.id, { root: growPane(tab.root, pane, direction, steps * RESIZE_STEP, this.room?.()) })
    this.scheduleSave()
    return done()
  }

  setSplitRatio(tab: string, split: string, ratio: number): Result {
    const target = this.tab(tab)
    if (!target) return failed("notFound", "There is no such tab.")
    if (!Number.isFinite(ratio)) return failed("invalid", "The ratio must be a number.")
    this.patchTab(tab, { root: setRatio(target.root, split, ratio, this.room?.()) })
    this.scheduleSave()
    return done()
  }

  toggleMaximized(pane: string): Result {
    const tab = this.tabOf(pane)
    if (!tab) return failed("notFound", "There is no such pane.")
    if (tab.root.type === "pane") return done()
    this.patchTab(tab.id, { maximized: tab.maximized ? null : pane, activePane: pane })
    this.focusEngine(pane)
    return done()
  }

  async closePane(pane: string, options: { force?: boolean } = {}): Promise<Result> {
    const tab = this.tabOf(pane)
    if (!tab) return failed("notFound", "There is no such pane.")
    if (tab.root.type === "pane") return this.closeTab(tab.id, options)
    if (!options.force && !(await this.mayClose([pane], "pane"))) return failed("refused", "The pane was kept open.")
    const current = this.tabOf(pane)
    if (!current) return done()
    const root = removePane(current.root, pane)
    if (!root) return this.closeTab(current.id, { force: true })
    const spot = spotOf(current.root, pane)
    if (spot) this.remember({ root: this.savedPane(pane), pane, spot, tab: current.id })
    this.releasePane(pane)
    const activePane = current.activePane === pane ? (heirOf(current.root, pane) ?? paneIds(root)[0]) : current.activePane
    this.patchTab(current.id, { root, activePane, maximized: null })
    if (this.store.getState().activeTab === current.id) this.behindTool(() => this.focusTab(current.id))
    this.scheduleSave()
    return done()
  }

  /** Starts the program again in a pane whose program has ended. */
  async restartPane(pane: string): Promise<Result> {
    const current = this.store.getState().panes[pane]
    if (!current) return failed("notFound", "There is no such pane.")
    if (current.kind === "file") return failed("invalid", NOT_A_TERMINAL)
    if (current.state !== "ended") return failed("invalid", "The program is still running.")
    this.patchPane(pane, { state: "waiting", way: null })
    return this.start(pane)
  }

  private readonly keptWhenFailed = new Set<string>()

  private addPane(profile: string | null, cwd: string | null, command: string[] | null = null, machine = HERE, way: string | null = null): string {
    const id = this.nextId("pane")
    const own = profileOf(this.store.getState().settings, profile)
    const pane: Pane = {
      id,
      kind: "terminal",
      zellij: null,
      files: null,
      profile,
      command,
      server: own?.target.type === "ssh" ? own.name : machine.id && machine.name,
      machine: machine.id,
      cwd,
      way,
      title: "",
      state: "waiting",
      connected: false,
      hops: 0,
      exit: null,
      error: null,
      commandRunning: false,
      line: "none",
      lastCode: null,
      justFailed: false,
      sudo: null,
      attention: false,
    }
    this.store.setState(({ panes }) => ({ panes: { ...panes, [id]: pane } }))
    return id
  }

  private releasePane(id: string) {
    this.engines.get(id)?.dispose()
    this.engines.delete(id)
    this.views.delete(id)
    for (const file of this.store.getState().panes[id]?.files?.open ?? []) {
      this.forget(file)
    }
    this.unfinished.delete(id)
    this.startedAt.delete(id)
    this.ways.delete(id)
    this.commandsStarted.delete(id)
    this.store.setState((state) => {
      const { [id]: _, ...panes } = state.panes
      return { panes, finding: state.finding === id ? null : state.finding }
    })
    this.renewPin()
    this.events.emit({ type: "paneClosed", pane: id })
  }

  /* The terminal inside a pane */

  /** Puts a pane's terminal on screen, and starts its program the first time. */
  attach(pane: string, container: HTMLElement): () => void {
    if (this.isFile(pane)) return () => {}
    const engine = this.engine(pane)
    engine.attach(container)
    if (this.focusedPane() === pane) this.focusEngine(pane)
    void this.start(pane)
    return () => engine.detach()
  }

  private engine(pane: string): PaneEngine {
    let engine = this.engines.get(pane)
    if (!engine) {
      engine = this.createEngine(pane, this.look(), this.hooks(pane))
      this.engines.set(pane, engine)
    }
    return engine
  }

  /** Restored panes wait until they are first looked at or used. */
  private async start(id: string): Promise<Result> {
    const pane = this.store.getState().panes[id]
    if (!pane) return failed("notFound", "There is no such pane.")
    if (pane.state !== "waiting") return done()
    const profile = profileOf(this.store.getState().settings, pane.profile)
    const remote = profile?.target.type === "ssh"
    const way = wayOf(this.store.getState().settings, pane.profile)
    if (profile && pane.way !== null && pane.way !== way) {
      const message = `${profile.name} was changed since you last used it here. Check it, then start it yourself.`
      this.patchPane(id, { error: message })
      this.setState(id, "ended")
      return failed("refused", message)
    }
    if (pane.way !== way) {
      this.patchPane(id, { way })
      this.scheduleSave()
    }
    // A new login is a new connection. A command stays with the one it was opened for.
    // A session is attached to through a connection that is open, or else by a login of the pane's own.
    const open = pane.zellij && remote ? this.zellij.connectionTo(keyOfPane({ server: profile.name, profile: pane.profile, way })) : null
    if (pane.command === null) this.patchPane(id, { server: remote ? profile.name : pane.server, machine: open })
    this.startedAt.set(id, Date.now())
    this.ways.set(id, way)
    this.commandsStarted.delete(id)
    this.patchPane(id, { connected: false, hops: 0, exit: null, error: null, commandRunning: false, line: "none", sudo: null })
    this.setState(id, remote ? "connecting" : "running")
    try {
      // What was renamed during the last attach says nothing about this one.
      const zellij = this.store.getState().panes[id].zellij
      // Only a button that says so brings an ended session back.
      const revive = zellij && revives(zellij, pane.exit)
      const create = zellij && remakes(zellij, pane.exit)
      if (zellij && (zellij.renamed || zellij.closed || zellij.revive !== revive || zellij.create !== create))
        this.patchPane(id, { zellij: { ...zellij, create: !!create, revive: !!revive, renamed: false, closed: undefined } })
      const program = this.store.getState().panes[id]
      // A server has made it only once it lets us in.
      if (!remote) this.made(id)
      await this.engine(id).start(program)
      return done()
    } catch (error) {
      const message = messageOf(error)
      this.patchPane(id, { error: message })
      this.setState(id, "ended")
      return failed("failed", message)
    }
  }

  /** With a `stamp`, the text is only sent if nothing happened in the pane since. */
  async sendText(pane: string, text: string, stamp?: Stamp | null): Promise<Result> {
    return this.input(pane, text, stamp)
  }

  /** What a pane is right now, to act on it later only if it is still the same. */
  stampOf(pane: string): Promise<Result<Stamp | null>> {
    if (this.isFile(pane)) return Promise.resolve(failed("invalid", NOT_A_TERMINAL))
    return this.attempt(() => this.backend.stampSession(pane))
  }

  /** A key of the on-screen row, taken as one typed into the pane. */
  typeKey(pane: string, text: string): Result {
    return this.withEngine(pane, (engine) => engine.type(text))
  }

  /** Names like `Enter`, `Up`, `Ctrl+C` or `Alt+b`. */
  async sendKeys(pane: string, keys: string[], stamp?: Stamp | null): Promise<Result> {
    let text = ""
    for (const key of keys) {
      const encoded = encodeKey(key)
      if (encoded === undefined) return failed("invalid", `“${key}” isn’t a key that can be sent.`)
      text += encoded
    }
    return this.input(pane, text, stamp)
  }

  private async input(pane: string, text: string, stamp?: Stamp | null): Promise<Result> {
    if (this.isFile(pane)) return failed("invalid", NOT_A_TERMINAL)
    const started = await this.start(pane)
    if (!started.ok) return started
    if (this.store.getState().panes[pane]?.state === "ended") return failed("notRunning", "The program in this pane has ended.")
    if (stamp === undefined) this.engine(pane).send(text)
    else {
      const sent = await this.attempt(() => this.engine(pane).sendIfSame(text, stamp))
      if (!sent.ok) return sent
      if (!sent.value) return failed("changed", "The terminal changed before this could run, so it didn’t.")
    }
    return done()
  }

  find(pane: string, query: string, direction: "next" | "previous" = "next"): Result<FindResult> {
    const view = this.views.get(pane)
    if (view) return done(view.find(query, direction))
    return this.withEngine(pane, (engine) => engine.find(query, direction))
  }

  async clipboardText(): Promise<Result<string>> {
    return this.attempt(() => inTime(this.backend.readClipboard(), CLIPBOARD_TIME, "The clipboard didn’t answer, so nothing was pasted."))
  }

  /** Only an editor can replace. */
  replace(pane: string, query: string, insert: string, all: boolean): Result<FindResult> {
    const view = this.views.get(pane)
    return view?.replace ? done(view.replace(query, insert, all)) : failed("invalid", "Nothing can be replaced here.")
  }

  /** The matches by now, as output goes on. */
  findCount(pane: string): Result<FindResult> {
    const view = this.views.get(pane)
    if (view) return done(view.findCount())
    return this.withEngine(pane, (engine) => engine.findCount())
  }

  openFind(pane: string): Result {
    if (!this.tabOf(pane)) return failed("notFound", "There is no such pane.")
    if (this.isFile(pane) && !this.views.has(pane)) return failed("invalid", NOT_A_TERMINAL)
    this.store.setState(({ findAsked }) => ({ finding: pane, findAsked: findAsked + 1 }))
    return done()
  }

  rememberFind(text: string) {
    this.store.setState({ findText: text })
  }

  closeFind(): Result {
    const { finding } = this.store.getState()
    if (finding) (this.views.get(finding) ?? this.engines.get(finding))?.endFind()
    this.store.setState({ finding: null })
    this.focusEngine(this.focusedPane())
    return done()
  }

  scroll(pane: string, to: Scroll): Result {
    return this.withEngine(pane, (engine) => engine.scroll(to))
  }

  clear(pane: string): Result {
    return this.withEngine(pane, (engine) => engine.clear())
  }

  clearSelection(pane: string): Result {
    return this.withEngine(pane, (engine) => engine.clearSelection())
  }

  selectAll(pane: string): Result {
    return this.withEngine(pane, (engine) => engine.selectAll())
  }

  /** Copies what the mouse selected, or else what is selected at the prompt. `clear` ends the selection. */
  async copySelection(pane: string, { clear = false } = {}): Promise<Result> {
    const selection = this.readSelection(pane)
    if (!selection.ok) return selection
    if (selection.value) {
      if (clear) this.clearSelection(pane)
      return this.copyText(selection.value)
    }
    if (!this.hasSelection(pane)) {
      const reason = "Nothing is selected."
      this.notify(reason)
      return failed("invalid", reason)
    }
    // The shell knows what it is, and answers by writing to the clipboard.
    return this.withEngine(pane, (engine) => engine.send(clear ? TAKE_LINE : COPY_LINE))
  }

  /** Whether the mouse or the keyboard selected something. */
  hasSelection(pane: string): boolean {
    const selection = this.readSelection(pane)
    return (selection.ok && selection.value !== "") || this.store.getState().panes[pane]?.line === "selected"
  }

  async copyText(text: string): Promise<Result> {
    return this.attempt(() => this.backend.writeClipboard(text))
  }

  /** Pastes `text`, or what is on the clipboard. When there is nothing, `otherwise` runs, or else it is said. */
  async paste(pane: string, text?: string, otherwise?: () => void): Promise<Result> {
    if (this.isFile(pane)) return failed("invalid", NOT_A_TERMINAL)
    const engine = this.engines.get(pane)
    if (!engine) return failed("notFound", "There is no such pane.")
    let empty = false
    const none = () => {
      empty = true
      otherwise?.()
    }
    const pasted = await this.attempt(() =>
      engine.paste(text ?? inTime(this.backend.readClipboard(), CLIPBOARD_TIME, "The clipboard didn’t answer, so nothing was pasted."), none),
    )
    if (!pasted.ok || !empty || otherwise) return pasted
    const reason = "There is no text on the clipboard."
    this.notify(reason)
    return failed("invalid", reason)
  }

  /** For a key that programs use too: a program that has the screen or the mouse gets it, and one that
   * finds no text to paste. `giveKey` hands it over. Returns false when it never was for pasting. */
  pasteOrGiveKey(pane: string, giveKey?: () => void): Promise<Result> | false {
    if (this.engines.get(pane)?.takesOver()) return false
    return this.paste(pane, undefined, giveKey)
  }

  takesMouse(pane: string): boolean {
    return this.engines.get(pane)?.takesMouse() ?? false
  }

  openLink(url: string): Promise<Result> {
    return this.attempt(() => this.backend.openLink(url))
  }

  /** Whether the pane's own connection to a server is open. */
  private onServer(pane: string): boolean {
    const { machine, state } = this.placeOf(pane)
    return machine !== HERE && state === "running"
  }

  /** On a server, its own address means that server and not this computer. */
  async openLinkFrom(pane: string, url: string): Promise<Result> {
    const port = ownPort(url)
    if (port === null || !this.onServer(pane)) return this.openLink(url)
    const { machine: { id, name }, problem } = this.placeOf(pane)
    const opened = id === null ? failed("failed", problem ?? "") : await this.attempt(() => this.backend.openPort(id, port))
    if (!opened.ok) {
      this.notify(opened.error.message)
      return failed("refused", opened.error.message)
    }
    const shown = await this.openLink(atPort(url, opened.value))
    if (shown.ok && opened.value !== port) this.notify(`Port ${port} isn’t available on this computer, so ${name}’s page opened on port ${opened.value}.`)
    return shown
  }

  private hooks(pane: string): PaneHooks {
    return {
      session: (event) => this.sessionEvent(pane, event),
      title: (title) => {
        if (this.store.getState().panes[pane]?.title === title) return
        this.patchPane(pane, { title })
        this.events.emit({ type: "titleChanged", pane, title })
      },
      bell: () => {
        this.markUnseen(pane)
        this.events.emit({ type: "bell", pane })
      },
      selected: (text) => {
        if (this.store.getState().settings.copyOnSelect) void this.copyText(text).then((result) => this.report(result))
      },
      clipboard: (text) => void this.copyText(text).then((result) => this.report(result)),
      dragged: () => this.notify("This program uses the mouse. Hold Shift and drag to copy."),
      link: (url) => void this.openLinkFrom(pane, url).then((result) => this.report(result)),
      onServer: () => this.onServer(pane),
      focused: () => this.notePaneFocus(pane),
      files: (names) => this.findFiles(pane, names),
      openFile: (path, line, column) => this.report(this.openFile(path, { from: pane, line, column })),
      typed: (text) => this.noteTyping(pane, text),
      fill: () => this.fillPassword(pane),
      restart: () => void this.restartPane(pane),
      close: () => this.store.getState().panes[pane]?.state === "ended" && void this.closePane(pane, { force: true }),
      failed: (message) => this.notify(message, "error"),
    }
  }

  /** A server's screen names files over there, so they are looked for there and never here. */
  private async findFiles(pane: string, names: string[]): Promise<(string | null)[]> {
    const none = names.map(() => null)
    const source = this.store.getState().panes[pane]
    if (!source) return none
    if (source.server === null) return this.backend.findFiles(pane, source.cwd, names)
    const { machine, connected, state } = source
    if (!machine || !connected || state !== "running") return none
    const found = await this.attempt(() => this.backend.findServerFiles(machine, names))
    return found.ok ? found.value : none
  }

  private noteTyping(pane: string, text: string) {
    this.startedAt.delete(pane)
    this.dismissFailure(pane)
    if (this.store.getState().panes[pane]?.sudo) this.patchPane(pane, { sudo: null })
    if (ENDS_LINE.test(text)) this.unfinished.delete(pane)
    else this.unfinished.add(pane)
    this.events.emit({ type: "typed", pane })
  }

  /** Whether the user typed something at the prompt that a command would be added to. */
  hasUnfinishedInput(pane: string): boolean {
    // A shell that reports its line knows best: an arrow key, say, leaves an empty one empty.
    const line = this.store.getState().panes[pane]?.line ?? "none"
    return line === "none" ? this.unfinished.has(pane) : line !== "empty"
  }

  private sessionEvent(pane: string, event: SessionEvent) {
    switch (event.type) {
      case "connected":
        this.patchPane(pane, { connected: true, machine: event.machine })
        this.setState(pane, "running")
        this.noteLogin(pane)
        this.reachFiles(event.machine)
        this.made(pane)
        break
      case "hopConnected":
        this.patchPane(pane, { hops: event.index + 1 })
        break
      case "commandStarted":
        this.commandsStarted.set(pane, { at: Date.now(), command: event.command ?? null })
        this.unfinished.delete(pane)
        this.patchPane(pane, { commandRunning: true, line: "none", justFailed: false })
        this.events.emit({ type: "commandStarted", pane })
        break
      case "commandFinished": {
        const started = this.commandsStarted.get(pane)
        const milliseconds = Date.now() - (started?.at ?? Date.now())
        this.commandsStarted.delete(pane)
        this.unfinished.delete(pane)
        this.patchPane(pane, { commandRunning: false, lastCode: event.code, justFailed: isFailure(event.code) })
        this.noteEnded({ pane, command: started?.command ?? null, code: event.code }, milliseconds)
        this.events.emit({ type: "commandFinished", pane, code: event.code, milliseconds })
        break
      }
      case "workingDirectory":
        this.patchPane(pane, { cwd: event.path })
        this.events.emit({ type: "workingDirectoryChanged", pane, path: event.path })
        this.scheduleSave()
        break
      case "line":
        this.patchPane(pane, { line: event.line })
        break
      case "sudo":
        this.patchPane(pane, { sudo: event.prompt })
        break
      case "exited":
        this.sessionExited(pane, event.code, event.signal)
        break
    }
  }

  /** Starting the pane again only attaches, so that a session is made once. */
  private made(id: string) {
    const zellij = this.store.getState().panes[id]?.zellij
    if (zellij?.create || zellij?.revive) this.patchPane(id, { zellij: { ...zellij, create: false, revive: false } })
  }

  private sessionExited(id: string, code: number | null, signal: number | null) {
    const pane = this.store.getState().panes[id]
    if (!pane) return
    this.patchPane(id, { exit: { code, signal }, commandRunning: false, line: "none", sudo: null })
    this.setState(id, "ended")
    this.renewPin()
    this.events.emit({ type: "exited", pane: id, code, signal })
    // Its client has left, so the list is out of date.
    if (pane.zellij) {
      this.zellij.changed(keyOfPane(pane))
      this.scheduleSave()
    }
    const lived = Date.now() - (this.startedAt.get(id) ?? 0)
    // ssh uses 255 for its own failures; anything else is the remote shell ending.
    const lost = pane.server !== null && (!pane.connected || code === 255)
    const login = pane.server !== null && pane.command === null
    if (lost && pane.machine) for (const file of this.filesOn(pane.machine)) this.patchFile(file, { offline: true })
    // What became of its session is said below it.
    const finished = lost || pane.zellij ? false : login ? code !== null : code === 0 || (code !== null && lived > QUICK_EXIT && !this.keptWhenFailed.has(id))
    if (finished) void this.closePane(id, { force: true })
    else this.markUnseen(id)
  }

  private markUnseen(pane: string) {
    if (this.focusedPane() !== pane) this.patchPane(pane, { attention: true })
  }

  /* Settings and look */

  async changeSettings(change: Partial<Settings>): Promise<Result> {
    const before = this.store.getState().settings
    this.useSettings({ ...before, ...change })
    const wanted = this.store.getState().settings
    this.keepWays(before, wanted)
    this.saves++
    const saving = this.saving.then(() => this.attempt(() => this.backend.saveSettings(before, wanted)))
    this.saving = saving
    const saved = await saving
    this.saves--
    // After a failure, what is really saved shows again.
    this.settingsArrived(saved.ok ? saved.value : this.latest)
    return saved.ok ? done() : saved
  }

  /** Panes follow what the user changes in a profile, unlike what arrives for it. Closed ones do too, as they may be reopened. */
  private keepWays(before: Settings, after: Settings) {
    const follow = (node: SavedPane): SavedPane => {
      if (node.type === "split") return { ...node, first: follow(node.first), second: follow(node.second) }
      const files = node.files && { ...node.files, open: node.files.open.map(moved) }
      return { ...moved(node), ...(files && { files }) }
    }
    const moved = <T extends { profile: string | null; way: string | null }>(led: T): T =>
      led.way !== null && led.way === wayOf(before, led.profile) ? { ...led, way: wayOf(after, led.profile) } : led
    for (const closed of this.closed) closed.root = follow(closed.root)
    for (const pane of Object.values(this.store.getState().panes)) {
      const files = pane.files && { ...pane.files, open: pane.files.open.map(moved) }
      const way = moved(pane).way
      if (files || way !== pane.way) this.patchPane(pane.id, { way, ...(files && { files }) })
    }
    this.scheduleSave()
  }

  /** Settings from Rust: the answer to a change, or what a sync brought in. */
  settingsArrived(current: Current | null) {
    if (current && current.revision >= (this.latest?.revision ?? 0)) this.latest = current
    // While a change is on its way, its own answer will settle things.
    if (this.latest && this.saves === 0) this.useSettings(this.latest.settings)
  }

  private useSettings(settings: Settings) {
    if (JSON.stringify(settings) === JSON.stringify(this.store.getState().settings)) return
    this.store.setState({ settings })
    this.applyLook()
  }

  async importTabby(): Promise<Result<ImportSummary>> {
    const imported = await this.attempt(() => this.backend.importTabby())
    if (!imported.ok) return imported
    const { current, summary } = imported.value
    const { settings } = current
    // Tabby's keys come over as they are; the sequences in use here stay beside them.
    const before = this.store.getState().settings
    this.settingsArrived(current)
    const shortcuts = { ...settings.shortcuts }
    for (const id of ACTION_IDS) {
      const keys = shortcuts[id]
      if (keys) shortcuts[id] = [...new Set([...keys, ...keysOf(id, before).filter(isSequence)])]
    }
    const saved = await this.changeSettings({ shortcuts })
    return saved.ok ? done(summary) : saved
  }

  zoom(step: number | "reset"): Result {
    const { zoom, view } = this.store.getState()
    // A PDF has a zoom of its own, and the text around it stays as it is.
    if (view.type === "terminal" && this.views.get(this.focusedPane() ?? "")?.zoom?.(step)) return done()
    const { fontSize } = settingsInUse(this.store.getState())
    const wanted = step === "reset" ? 0 : zoom + step
    this.store.setState({ zoom: Math.min(MAX_FONT - fontSize, Math.max(MIN_FONT - fontSize, wanted)) })
    this.applyLook()
    return done()
  }

  setSystemDark(dark: boolean) {
    this.store.setState({ systemDark: dark })
    this.applyLook()
  }

  private look(): Look {
    const state = this.store.getState()
    const settings = settingsInUse(state)
    return { settings, theme: themeOf(state), dark: isDark(state), fontSize: Math.min(MAX_FONT, Math.max(MIN_FONT, settings.fontSize + state.zoom)) }
  }

  private applyLook() {
    const look = this.look()
    for (const engine of this.engines.values()) engine.apply(look)
  }

  /* Profiles */

  /** Saves what was edited in a profile since `before`, or adds it. A sync may have changed the rest. */
  async saveProfile(profile: Profile, before: Profile | null): Promise<Result> {
    const { profiles } = this.store.getState().settings
    const known = profiles.find((other) => other.id === profile.id)
    const edits = Object.fromEntries(Object.entries(profile).filter(([field, value]) => !isSame(value, before?.[field as keyof Profile])))
    if (Object.keys(edits).length === 0) return known ? done() : failed("notFound", "This profile was deleted on another device.")
    return this.changeSettings({ profiles: known ? profiles.map((other) => (other === known ? { ...known, ...edits } : other)) : [...profiles, profile] })
  }

  /** Asks the user first, whoever wants it. */
  async deleteProfile(id: string): Promise<Result> {
    const profile = profileOf(this.store.getState().settings, id)
    if (!profile) return failed("notFound", "There is no such profile.")
    const asked = { title: `Delete \u2068${profile.name}\u2069?`, detail: "Open tabs keep running. The server itself isn’t touched.", confirm: "Delete profile" }
    if (!(await this.ask(asked))) return failed("refused", "Nothing was removed.")
    // The list may have changed while the question was open.
    return this.changeSettings({ profiles: this.store.getState().settings.profiles.filter((other) => other.id !== id) })
  }

  /* Themes */

  listThemes(): ThemeInfo[] {
    const state = this.store.getState()
    const { themes, theme } = state.settings
    return themesOf(state).map(({ id, name }) => ({ id, name, builtIn: !themes.some((own) => own.id === id), inUse: id === theme }))
  }

  private theme(id: string): Theme | undefined {
    return themesOf(this.store.getState()).find((theme) => theme.id === id)
  }

  async chooseTheme(id: string): Promise<Result> {
    const theme = this.theme(id)
    if (!theme) return failed("notFound", "There is no such theme.")
    const { themes } = this.store.getState().settings
    const isThere = id === DEFAULT_THEME || themes.some((own) => own.id === id)
    return this.changeSettings({ theme: id, ...(!isThere && { themes: [...themes, theme] }) })
  }

  /** Opens a theme in the editor. A built-in one can't change, so a copy of it opens. */
  editTheme(id: string): Result {
    const state = this.store.getState()
    const theme = this.theme(id)
    if (!theme) return failed("notFound", "There is no such theme.")
    // Unsaved changes to another theme come first.
    if (!state.draft?.changed) {
      const all = this.listThemes()
      const names = all.map(({ name }) => name)
      const builtIn = all.some((other) => other.id === id && other.builtIn)
      const copy = builtIn ? { ...theme, id: crypto.randomUUID(), name: freeName(`${theme.name} copy`, names) } : theme
      this.store.setState({ draft: { theme: copy, before: builtIn ? null : theme, dark: isDark(state), changed: false } })
    }
    this.openSettings("themes")
    return done()
  }

  changeDraft(change: Partial<Omit<Theme, "id">>): Result {
    const { draft } = this.store.getState()
    if (!draft) return failed("notFound", "No theme is being edited.")
    this.store.setState({ draft: { ...draft, theme: { ...draft.theme, ...change }, changed: true } })
    this.applyLook()
    return done()
  }

  /** Which half of the draft is edited and shown. */
  showDraft(dark: boolean) {
    const { draft } = this.store.getState()
    if (draft) this.store.setState({ draft: { ...draft, dark } })
    this.applyLook()
  }

  private endDraft() {
    this.store.setState({ draft: null })
    this.applyLook()
  }

  /** Whether nothing would be lost with the draft, or the user lets it go. */
  private async mayDiscard(): Promise<boolean> {
    const { draft } = this.store.getState()
    if (!draft?.changed) return true
    return this.ask({ title: "Discard your changes?", detail: `Your changes to “${draft.theme.name}” aren’t saved and can’t be brought back.`, confirm: "Discard changes" })
  }

  /** Closes the editor without saving. */
  async discardDraft(): Promise<Result> {
    if (!(await this.mayDiscard())) return failed("refused", "The changes were kept.")
    this.endDraft()
    return done()
  }

  /** Keeps the edited theme and uses it. */
  async saveDraft(): Promise<Result> {
    const { draft, settings } = this.store.getState()
    if (!draft) return failed("notFound", "No theme is being edited.")
    const { id } = draft.theme
    const own = settings.themes.find((other) => other.id === id)
    if (!own && draft.before && !draft.changed) {
      this.endDraft()
      return failed("notFound", "This theme was deleted on another device.")
    }
    // A sync may have changed the rest of it since it was opened.
    const edited = own && draft.before ? withEdits(own, draft.before, draft.theme) : draft.theme
    const name = plainName(edited.name).trim()
    if (!name) return failed("invalid", "The theme needs a name.")
    const problem = problemsOf(edited).find(({ blocks }) => blocks)
    if (problem) {
      // It may only be there with what arrived, so that has to show.
      if (own && draft.before) this.store.setState({ draft: { ...draft, theme: edited, before: own } })
      this.applyLook()
      return failed("invalid", problem.text)
    }
    // A changed theme from Tabby is the user's own from now on, so importing again can't undo the changes.
    const theme = { ...edited, name, id: id.startsWith("tabby:") ? crypto.randomUUID() : id }
    const saved = await this.changeSettings({ theme: theme.id, themes: own ? settings.themes.map((other) => (other.id === id ? theme : other)) : [...settings.themes, theme] })
    if (!saved.ok) return saved
    if (!this.theme(theme.id)) return failed("failed", "The theme couldn’t be saved, because a value in it isn’t allowed.")
    // Something may have changed while it was being written.
    if (this.store.getState().draft === draft) this.endDraft()
    return done()
  }

  async deleteTheme(id: string): Promise<Result> {
    if (id === DEFAULT_THEME) return failed("invalid", "The built-in theme can’t be deleted.")
    const { themes, theme } = this.store.getState().settings
    if (!themes.some((own) => own.id === id)) return failed("notFound", "There is no such theme.")
    return this.changeSettings({ themes: themes.filter((other) => other.id !== id), theme: theme === id ? DEFAULT_THEME : theme })
  }

  /** Adds the theme from a file the user picks, and uses it. Null when they pick none. */
  async importTheme(): Promise<Result<string | null>> {
    const read = await this.attempt(() => this.backend.importTheme())
    if (!read.ok) return read
    if (!read.value) return done(null)
    const { settings } = this.store.getState()
    const all = themesOf(this.store.getState())
    const same = all.find((theme) => theme.name === read.value?.name && sameLook(theme, read.value))
    const theme = same ?? { ...read.value, id: crypto.randomUUID(), name: freeName(read.value.name, all.map(({ name }) => name)) }
    const saved = await (same ? this.chooseTheme(same.id) : this.changeSettings({ theme: theme.id, themes: [...settings.themes, theme] }))
    if (!saved.ok) return saved
    this.notify(same ? `You already have “${theme.name}”. It’s in use now.` : `“${theme.name}” was added and is in use now.`)
    return done(theme.id)
  }

  async exportTheme(id: string): Promise<Result<boolean>> {
    const theme = this.theme(id)
    if (!theme) return failed("notFound", "There is no such theme.")
    const written = await this.attempt(() => this.backend.exportTheme(theme))
    if (written.ok && written.value) this.notify(`“${theme.name}” was exported.`)
    return written
  }

  /* Views */

  /** The editor's draft only shows inside its editor, so the look can change with the view. */
  private lastSection: SettingsSection = "appearance"

  private setView(view: View) {
    if (view.type === "settings") this.lastSection = view.section
    const state = this.store.getState()
    const { draft } = state
    const before = shownDraft(state)
    const behind = view.type === "terminal" || view.type === "settings" ? null : settingsPage(state)
    this.store.setState({ view, behind })
    // The page is where the terminal is, which a tool may cover.
    if (view.type === "settings") this.leaveFull()
    if (!draft) return
    if (before && !shownDraft({ draft, view, behind })) {
      if (draft.changed) this.notify(`Your changes to “${draft.theme.name}” aren’t saved yet. They’re waiting in Settings, Themes.`)
      else this.store.setState({ draft: null })
    }
    this.applyLook()
  }

  /** An arrow function, so it can be handed to a query as it is. */
  readonly listFonts = () => this.backend.monospaceFonts()

  /** Shows a width while its edge is dragged. `changeSettings` keeps it. */
  resize(resizing: Resizing | null) {
    this.store.setState({ resizing })
  }

  toggleTabLayout(): Promise<Result> {
    const { tabLayout } = this.store.getState().settings
    return this.changeSettings({ tabLayout: tabLayout === "top" ? "left" : "top" })
  }

  async toggleSidebar(): Promise<Result> {
    if (this.store.getState().settings.tabLayout === "top") {
      this.notify("The sidebar belongs to tabs on the left. You can choose that in Settings.")
      return failed("invalid", "Tabs are at the top.")
    }
    const { tool, settings } = this.store.getState()
    // It is on, but hidden behind the tool, so closing the tool is what brings it back.
    if (tool && settings.sidebar && globalThis.matchMedia?.("(max-width: 1000px)").matches) {
      this.closeTool()
      return done()
    }
    return this.changeSettings({ sidebar: !settings.sidebar })
  }

  openSwitcher() {
    this.setView({ type: "switcher" })
  }

  openCommands() {
    this.setView({ type: "commands" })
  }

  openFileList() {
    this.setView({ type: "files" })
  }

  /**
   * Whose files to list: those of the terminal in use. From a file, those of its tab's terminal, or else
   * of the file's own folder. No `folder` for a server's terminal, whose shell is asked.
   */
  fileSource(): { pane: string; server: string | null; folder: string | null; machine: string | null } | null {
    const { panes, home } = this.store.getState()
    const focused = this.focusedPane() ?? ""
    const tab = focused ? this.tabOf(focused) : undefined
    if (!tab) return null
    const terminals = paneIds(tab.root).filter((id) => !this.isFile(id))
    const last = this.lastTerminal.get(tab.id)
    const pane = panes[this.isFile(focused) ? (terminals.find((id) => id === last) ?? terminals[0] ?? focused) : focused]
    if (!pane) return null
    const file = frontFile(pane.files)
    if (file) return { pane: pane.id, server: file.server, folder: folderOf(file.path), machine: file.server === null ? null : this.machineOf(file) }
    if (pane.server === null) return { pane: pane.id, server: null, folder: pane.cwd || home, machine: null }
    const on = pane.connected && pane.state === "running" ? pane.machine : null
    return { pane: pane.id, server: pane.server, folder: null, machine: on }
  }

  /** Tells of the files below the folder, as they are found. Returns what stops the looking. */
  listFiles({ server, machine, folder }: { server: string | null; machine: string | null; folder: string | null }, receive: (listed: Listed) => void): () => void {
    const gone = () => receive({ type: "failed", reason: `\u2068${server}\u2069 isn’t connected.` })
    if (server !== null && !machine) {
      gone()
      return () => {}
    }
    const id = this.nextId("list")
    this.backend.listFiles(id, machine, folder, receive).catch((error) => receive({ type: "failed", reason: isClosed(messageOf(error)) ? `\u2068${server}\u2069 isn’t connected.` : messageOf(error) }))
    return () => void this.backend.stopListing(id)
  }

  /** The full path of a typed one, if a file is there, on that machine. */
  async fileAt({ server, machine }: { server: string | null; machine: string | null }, path: string): Promise<string | null> {
    if (server !== null && !machine) return null
    const found = await this.attempt(() => (server === null ? this.backend.findFiles("", null, [path]) : this.backend.findServerFiles(machine!, [path])))
    return found.ok ? (found.value[0] ?? null) : null
  }

  /** Leaves the search or the commands without a choice, for the settings page they were opened on or the terminal. */
  closeSearch() {
    const { behind } = this.store.getState()
    if (behind) this.setView(behind)
    // Nothing was chosen, so a tool that fills the window goes on doing so.
    else if (this.store.getState().toolFull) this.setView({ type: "terminal" })
    else this.showTerminal()
  }

  openSettings(section?: SettingsSection) {
    const { behind } = this.store.getState()
    this.setView(section || !behind ? { type: "settings", section: section ?? this.lastSection } : behind)
  }

  openSettingsIndex() {
    this.setView({ type: "settings", section: this.lastSection, index: true })
  }

  /** Opens the dialog of one profile. From the terminal, closing it leads back there. */
  editProfile(profile: string) {
    this.setView({ type: "settings", section: "profiles", editing: { profile, back: this.store.getState().view.type !== "settings" } })
  }

  showTerminal() {
    this.leaveFull()
    this.setView({ type: "terminal" })
    this.focusEngine(this.focusedPane())
  }

  /** It opens as wide as it was last left. */
  openTool(tool: ToolId) {
    const { tool: open, settings, tabs, activeTab, panes } = this.store.getState()
    if (open === tool) return
    const size = settings.toolSizes[tool] ?? "narrow"
    const tab = tabs.find((other) => other.id === activeTab)
    // What waits for an answer or went wrong is not covered unasked.
    const covers = !tab || !paneIds(tab.root).some((id) => needsSeeing(panes[id]))
    this.store.setState({ tool, toolExpanded: size !== "narrow", toolFull: size === "full" && covers })
  }

  /** Only what the user chose is kept, not what made room for something. */
  private keepSize() {
    const { tool, toolExpanded, toolFull, settings } = this.store.getState()
    if (!tool) return
    const size = toolFull ? "full" : toolExpanded ? "wide" : "narrow"
    if ((settings.toolSizes[tool] ?? "narrow") === size) return
    void this.changeSettings({ toolSizes: { ...settings.toolSizes, [tool]: size } }).then((result) => this.report(result))
  }

  closeTool() {
    this.store.setState({ tool: null, toolFull: false })
    this.focusEngine(this.focusedPane())
  }

  toggleTool(tool: ToolId) {
    if (this.store.getState().tool === tool) this.closeTool()
    else this.openTool(tool)
  }

  /** Shrinking a tool that fills the window brings it back to the size it had. */
  toggleToolSize() {
    this.store.setState(({ toolExpanded, toolFull }) => (toolFull ? { toolFull: false } : { toolExpanded: !toolExpanded }))
    this.keepSize()
  }

  private noteEnded(ended: Ended, milliseconds: number) {
    const { toolFull, tabs, activeTab } = this.store.getState()
    const tab = tabs.find((other) => other.id === activeTab)
    if (toolFull && milliseconds >= LONG_COMMAND && tab && paneIds(tab.root).includes(ended.pane)) this.store.setState({ ended })
  }

  dismissEnded() {
    this.store.setState({ ended: null })
  }

  /** Before going to something a wide tool would hide, it takes its narrow width again. */
  showBesideTool() {
    this.leaveFull()
    this.store.setState({ toolExpanded: false })
  }

  toggleToolFull() {
    this.wentBehind = false
    this.store.setState(({ tool, toolFull }) => ({ toolFull: tool !== null && !toolFull }))
    this.keepSize()
  }

  /** Set when something was gone to, so that the keyboard follows there. */
  private wentBehind = false

  private leaveFull() {
    if (!this.store.getState().toolFull) return
    this.wentBehind = true
    this.store.setState({ toolFull: false })
  }

  /** What takes the place of something closed isn't gone to, so a tool that fills the window stays. */
  private behindTool(change: () => void) {
    const { toolFull, ended } = this.store.getState()
    const went = this.wentBehind
    change()
    this.wentBehind = went
    this.store.setState({ toolFull, ended })
  }

  /**
   * Back to the pane in use, once it can be seen again. One who wrote in the tool before it filled the
   * window goes on there after shrinking it.
   */
  afterFull(wroteInTool: boolean) {
    if (this.wentBehind || !wroteInTool) this.focusEngine(this.focusedPane())
    this.wentBehind = false
  }

  /** Keeps Docker and the monitor on the machine they show, or lets them follow the pane in use again. */
  togglePin(): Result {
    const state = this.store.getState()
    if (state.pin) return this.usePin(null)
    const { machine, problem } = toolPlace(state)
    if (problem !== null) return failed("failed", problem)
    return this.usePin({ machine, ...(state.logins[machine.id ?? ""] ?? { profile: null, way: null }), kept: true })
  }

  private usePin(pin: Pin | null): Result {
    this.store.setState({ pin })
    const ended = () => {
      if (!pin || this.store.getState().pin !== pin) return
      this.store.setState({ pin: { ...pin, kept: false } })
      this.renewPin()
    }
    this.backend.keepServer(pin?.machine.id ?? null, ended).catch(ended)
    return done()
  }

  private noteLogin(id: string) {
    const { machine, profile } = this.store.getState().panes[id] ?? {}
    if (!machine || !profile) return
    const login = { profile, way: this.ways.get(id) ?? null }
    this.store.setState(({ logins }) => ({ logins: { ...logins, [machine]: login } }))
    this.renewPin()
  }

  /** Files that lost their server, or were restored without it, go on over a new login that leads the same way. */
  private reachFiles(machine: string | null) {
    const login = machine ? this.store.getState().logins[machine] : undefined
    if (!machine || !login) return
    this.reach((file) => (!!file.offline || !file.machine) && file.profile === login.profile && file.way === login.way, machine)
  }

  private filesOn(machine: string): string[] {
    return Object.values(this.store.getState().panes).flatMap(({ files }) => files?.open.flatMap((file) => (file.server !== null && file.machine === machine ? [file.id] : [])) ?? [])
  }

  /** A pin whose connection closed goes on with another one to the same server. */
  private renewPin() {
    const state = this.store.getState()
    const { pin, logins } = state
    if (!pin || pin.profile === null || toolPlace(state).problem === null) return
    const next = Object.values(state.panes).find(({ kind, machine, state }) => {
      const login = kind === "terminal" && state === "running" && logins[machine ?? ""]
      return login && login.profile === pin.profile && login.way === pin.way
    })
    if (next) this.usePin({ ...pin, machine: { id: next.machine, name: next.server ?? pin.machine.name }, kept: true })
  }

  /** Connects the server that Docker and the monitor are on. Its terminal comes into view, as the login may ask for something there. */
  connectTools(): Result<unknown> {
    const state = this.store.getState()
    const { step, login } = toolPlace(state)
    if (step === "open" && state.pin) return this.openTab({ profile: state.pin.profile })
    if (!step || !login) return failed("invalid", "There is nothing to connect.")
    if (state.panes[login]?.state === "ended") void this.restartPane(login)
    return this.focusPane(login)
  }

  /** Opens the assistant and asks it about the last command, which failed. */
  askWhy(pane: string): Result {
    const state = this.store.getState().panes[pane]
    if (!state) return failed("notFound", "There is no such pane.")
    if (!isFailure(state.lastCode)) return failed("invalid", "The last command didn’t fail.")
    this.patchPane(pane, { justFailed: false })
    this.openTool("ai")
    // The failure that is asked about stays in sight.
    this.leaveFull()
    this.events.emit({ type: "helpAsked", pane, text: `Why did the last command fail? It ended with code ${state.lastCode}.` })
    return done()
  }

  /** Takes back the offer to ask about a failed command. */
  dismissFailure(pane: string) {
    if (this.store.getState().panes[pane]?.justFailed) this.patchPane(pane, { justFailed: false })
  }

  /** Runs something on the assistant's behalf. A user typing in a tool keeps the keyboard there. */
  withoutFocus<T>(run: () => T): T {
    if (globalThis.document?.activeElement?.closest("[data-tool]")) this.quietUntil = Date.now() + QUIET_TIME
    return run()
  }

  hasAiKey(): Promise<Result<boolean>> {
    return this.attempt(() => this.backend.hasAiKey(this.store.getState().settings.ai.baseUrl))
  }

  saveAiKey(key: string): Promise<Result> {
    return this.attempt(() => this.backend.saveAiKey(this.store.getState().settings.ai.baseUrl, key))
  }

  listAiModels(): Promise<Result<Model[]>> {
    return this.attempt(() => this.backend.listAiModels(this.store.getState().settings.ai.baseUrl))
  }

  /* Passwords for sudo. Only the user's own Enter or click fills one in: text and keys sent by anything else don't. */

  private fillPassword(pane: string): Promise<boolean> | null {
    const sudo = this.store.getState().panes[pane]?.sudo
    if (!sudo?.saved || sudo.refused) return null
    this.patchPane(pane, { sudo: null })
    return this.backend.fillSudoPassword(pane, sudo.number)
  }

  /** For the button that does the same as Enter. */
  async useSavedPassword(pane: string): Promise<Result> {
    const filled = await this.attempt(async () => this.fillPassword(pane))
    if (!filled.ok) return filled
    return filled.value ? done() : failed("refused", "sudo isn’t asking for this password any more.")
  }

  /** Saves the password a prompt asks for and fills it in. An empty one removes it. */
  async saveSudoPassword(pane: string, number: number, password: string): Promise<Result> {
    const saved = await this.attempt(() => this.backend.saveSudoPassword(pane, number, password))
    if (!saved.ok) return saved
    if (!saved.value) return failed("refused", "sudo stopped asking, so nothing was changed.")
    const sudo = this.store.getState().panes[pane]?.sudo
    if (sudo?.number === number) this.patchPane(pane, { sudo: { ...sudo, saved: password !== "", refused: false } })
    return password ? this.useSavedPassword(pane) : done()
  }

  /* Sync */

  syncChanged(sync: SyncStatus) {
    this.store.setState({ sync })
  }

  /** Asks something of sync. What goes wrong comes back in words. */
  async withSync<T>(ask: (sync: SyncBackend) => Promise<T>): Promise<Result<T>> {
    try {
      return done(await ask(this.backend.sync))
    } catch (error) {
      return failed("failed", inWords(error))
    }
  }

  /* Docker. Every call names its machine, so nothing moves to another one when the focus does. */

  /** Where Docker is used for a pane: the pane in use when none is named. */
  placeOf(pane = this.focusedPane()): Place {
    return placeOf(this.store.getState(), pane)
  }

  dockerState(machine: Machine): Promise<Result<DockerState>> {
    return this.attempt(() => this.backend.dockerState(machine.id))
  }

  dockerSwarm(machine: Machine): Promise<Result<DockerSwarm>> {
    return this.attempt(() => this.backend.dockerSwarm(machine.id))
  }

  dockerTasks(machine: Machine, service: string): Promise<Result<SwarmTask[]>> {
    return this.attempt(() => this.backend.dockerTasks(machine.id, service))
  }

  /** Changes a service of a swarm. Where something stops, `question` is asked first. */
  dockerService(machine: Machine, service: string, change: ServiceChange, question?: Omit<Question, "answer">): Promise<Result> {
    return this.changeSwarm(machine, service, question, () => this.backend.dockerService(machine.id, service, change))
  }

  dockerNode(machine: Machine, node: string, change: NodeChange, question?: Omit<Question, "answer">): Promise<Result> {
    return this.changeSwarm(machine, node, question, () => this.backend.dockerNode(machine.id, node, change))
  }

  dockerVault(machine: Machine): Promise<Result<SwarmVault>> {
    return this.attempt(() => this.backend.dockerVault(machine.id))
  }

  /** Names an item of a machine for a notice. A server keeps its name over a new connection. */
  aboutDocker = (machine: Machine, id: string) => `docker ${machine.name}\n${id}`

  dockerStack(machine: Machine, stack: string): Promise<Result<StackParts>> {
    return this.attempt(() => this.backend.dockerStack(machine.id, stack))
  }

  /** Removes these parts and no others. Returns those that are still there. */
  dockerRemoveStack(machine: Machine, stack: string, parts: StackParts, question: Omit<Question, "answer">, leftNote: (left: StackLeft[]) => string): Promise<Result<StackLeft[]>> {
    return this.changeSwarm(machine, `stack ${stack}`, question, () => this.backend.dockerRemoveStack(machine.id, parts), (left) => (left.length > 0 ? leftNote(left) : null))
  }

  /** Says itself what went wrong, also what `wrong` finds in an answer. */
  private async changeSwarm<T>(machine: Machine, id: string, question: Omit<Question, "answer"> | undefined, run: () => Promise<T>, wrong?: (value: T) => string | null): Promise<Result<T>> {
    if (question && !(await this.ask(question))) return failed("refused", "Nothing was changed.")
    const key = busyKey(machine.id, id)
    if (this.store.getState().dockerBusy.includes(key)) return failed("invalid", "Something is already being done to it.")
    const about = this.aboutDocker(machine, id)
    this.tryingAgain(about)
    this.store.setState(({ dockerBusy }) => ({ dockerBusy: [...dockerBusy, key] }))
    const result = await this.attempt(run)
    this.store.setState(({ dockerBusy }) => ({ dockerBusy: dockerBusy.filter((other) => other !== key) }))
    const said = result.ok ? wrong?.(result.value) : null
    if (said) this.notify(said, "error", { about })
    this.report(result, about)
    return result
  }

  followService(machine: Machine, service: string, task: string | null, tail: number, receive: (event: DockerEvent) => void): () => void {
    return this.follow((id, pass) => this.backend.followService(id, machine.id, service, task, tail, pass), receive)
  }

  dockerLogs(machine: Machine, container: string, lines: number): Promise<Result<string[]>> {
    return this.attempt(() => this.backend.dockerLogs(machine.id, container, lines))
  }

  /** Calls back whenever something changed, until the returned function is called. */
  followDocker(machine: Machine, receive: (event: DockerEvent) => void): () => void {
    return this.follow((id, pass) => this.backend.followDocker(id, machine.id, null, 0, pass), receive)
  }

  /** The last lines of a container's log, then each new one, until the returned function is called. */
  followContainer(machine: Machine, container: string, tail: number, receive: (event: DockerEvent) => void): () => void {
    return this.follow((id, pass) => this.backend.followDocker(id, machine.id, container, tail, pass), receive)
  }

  private follow(start: (id: string, pass: (event: DockerEvent) => void) => Promise<void>, receive: (event: DockerEvent) => void): () => void {
    const id = this.nextId("docker")
    let on = true
    const pass = (event: DockerEvent) => {
      if (on) receive(event)
    }
    start(id, pass).catch((error) => pass({ type: "ended", error: messageOf(error) }))
    return () => {
      on = false
      this.backend.unfollowDocker(id).catch(() => {})
    }
  }

  /** Removing asks the user first, whoever wants it. `name` is what the user knows the item by. */
  async dockerAct(machine: Machine, kind: DockerKind, action: DockerAction, id: string, name = id): Promise<Result> {
    if (action === "remove") {
      const { title, detail, confirm } = REMOVALS[kind](name, machine.name)
      if (!(await this.ask({ title, detail, confirm }))) return failed("refused", "Nothing was removed.")
    }
    const key = busyKey(machine.id, id)
    if (this.store.getState().dockerBusy.includes(key)) return failed("invalid", "Something is already being done to it.")
    this.tryingAgain(this.aboutDocker(machine, id))
    this.store.setState(({ dockerBusy }) => ({ dockerBusy: [...dockerBusy, key] }))
    const result = await this.attempt(() => this.backend.dockerAct(machine.id, kind, action, id))
    this.store.setState(({ dockerBusy }) => ({ dockerBusy: dockerBusy.filter((other) => other !== key) }))
    return result
  }

  openContainerShell(machine: Machine, id: string, name: string): Result<{ tab: string; pane: string }> {
    if (!/^[\w][\w.-]*$/.test(id)) return failed("invalid", "That isn’t a container.")
    const command = ["docker", "exec", "-it", "-e", "TERM=xterm-256color", "-e", "COLORTERM=truecolor", id, "sh", "-c", "command -v bash >/dev/null && exec bash || exec sh"]
    return this.openTab({ command, title: machine.id === null ? name : `${name} on ${machine.name}`, machine })
  }

  /* Monitor */

  /** One look at a machine. Rates count from the look before it. Whoever asks while one is on its way gets that one. */
  systemSample({ id }: Machine): Promise<Result<SystemSample>> {
    const running = this.samples.get(id)
    if (running) return running
    const sample = this.attempt(() => this.backend.systemSample(id)).finally(() => this.samples.delete(id))
    this.samples.set(id, sample)
    return sample
  }

  /** Whose processes are and their whole command lines, which may hold passwords: for the screen only. */
  processDetails({ id }: Machine, processes: ProcessRef[]): Promise<Result<ProcessDetail[]>> {
    return this.attempt(() => this.backend.processDetails(id, processes))
  }

  machineSensors({ id }: Machine, gpus: boolean, temperatures: boolean): Promise<Result<Sensors>> {
    return this.attempt(() => this.backend.machineSensors(id, gpus, temperatures))
  }

  /** The failed services, or all of them. Nothing on a machine without systemd. */
  serviceList({ id }: Machine, all: boolean): Promise<Result<ServiceList | null>> {
    return this.attempt(() => this.backend.serviceList(id, all))
  }

  /**
   * Asks the user first. The user's own services, and all of them as root, are done here; for others a tab opens on the
   * machine, where sudo asks for its password.
   */
  async actOnService(machine: Machine, { name, user }: Pick<Service, "name" | "user">, verb: ServiceVerb, root: boolean): Promise<Result> {
    const sudo = !user && !root
    const word = { start: "Start", restart: "Restart", stop: "Stop" }[verb]
    const detail = [
      {
        start: "What it needs is started with it.",
        restart: "It is away for a moment, and its open connections may break off.",
        stop: "It stays stopped until it is started again. What depends on it may stop too.",
      }[verb],
      verb !== "start" && machine.id !== null && /^sshd?(@.*)?\.service$/.test(name) ? "You are connected through it, and may not get back in." : "",
      sudo ? `A tab opens on ${machine.name}, where sudo may ask for your password.` : "",
    ]
    if (!(await this.ask({ title: `${word} \u2068${name}\u2069 on ${machine.name}?`, detail: detail.filter(Boolean).join(" "), confirm: word }))) return failed("refused", "Nothing was done.")
    const acted = await this.attempt(() => this.backend.serviceAct(machine.id, name, user, verb))
    if (!acted.ok) return acted
    if (acted.value.type === "failed") return failed("failed", `\u2068${name}\u2069 couldn’t be ${{ start: "started", restart: "restarted", stop: "stopped" }[verb]}. ${visible(acted.value.said)}`)
    if (acted.value.type === "done") return done()
    // Words of their own, after \`--\`, so that a name is neither an option nor a command.
    const opened = this.openTab({ command: ["sudo", "systemctl", verb, "--", name], title: `${word} ${name} on ${machine.name}`, machine })
    if (!opened.ok) return opened
    // It stays if the command fails, so that the reason can be read.
    this.keptWhenFailed.add(opened.value.pane)
    // Over the whole window the tab would be hidden.
    this.showBesideTool()
    this.showTerminal()
    return done()
  }

  /** A service and the end of its log, which may hold secrets: for the screen only. */
  serviceReport({ id }: Machine, name: string, user: boolean, after: string | null = null): Promise<Result<ServiceReport>> {
    return this.attempt(() => this.backend.serviceReport(id, name, user, after))
  }

  dockerUsage(machine: Machine): Promise<Result<ContainerUsage[]>> {
    return this.attempt(() => this.backend.dockerUsage(machine.id))
  }

  /** Asks the user first, whoever wants it. Rust refuses other users' processes and this app's own. */
  async endProcess(machine: Machine, { pid, started, name, canEnd }: Pick<Process, "pid" | "started" | "name" | "canEnd">, force = false): Promise<Result> {
    if (!canEnd) return failed("refused", `It belongs to another user or to ${machine.id === null ? "this app" : "this connection"}, so it can’t be ended from here.`)
    // A name is whatever the process calls itself, and must not turn the words around it.
    const named = `\u2068${name}\u2069`
    const detail = force
      ? `${named}, process ${pid}, is stopped at once. Anything it hasn’t saved is lost.`
      : `${named}, process ${pid}, is asked to finish. It may lose what it hasn’t saved.`
    if (!(await this.ask({ title: force ? `Force this process on ${machine.name} to end?` : `End this process on ${machine.name}?`, detail, confirm: force ? "Force to end" : "End process" }))) return failed("refused", "Nothing was ended.")
    return this.attempt(() => this.backend.endProcess(machine.id, pid, started, force))
  }

  startRenaming(tab: string | null) {
    this.store.setState({ renaming: tab })
    if (tab === null) this.focusEngine(this.focusedPane())
  }

  ask(question: Omit<Question, "answer">): Promise<boolean> {
    return this.choose(question).then((answer) => answer === true)
  }

  private choose(question: Omit<Question, "answer">): Promise<boolean | "other" | "look"> {
    this.store.getState().question?.answer(false)
    return new Promise((resolve) => {
      const answer = (accepted: boolean | "other" | "look") => {
        this.store.setState({ question: null })
        resolve(accepted)
        this.focusEngine(this.focusedPane())
      }
      this.store.setState({ question: { ...question, answer } })
    })
  }

  notify(text: string, tone: Notice["tone"] = "plain", more: Pick<Notice, "lasting" | "about"> = {}): number {
    const id = ++this.counter
    this.store.setState({ notice: { id, text, tone, ...more } })
    return id
  }

  dismissNotice() {
    this.store.setState({ notice: null })
  }

  /** Shows a failure the user should know about. */
  report(result: Result<unknown>, about?: string) {
    if (!result.ok && result.error.code === "failed") this.notify(result.error.message, "error", { about })
  }

  /** Takes away what an earlier attempt at the same thing said, and no other notice. */
  private tryingAgain(about: string) {
    if (this.store.getState().notice?.about === about) this.dismissNotice()
  }

  /* Start and end */

  async load(): Promise<void> {
    const startup = await this.backend.startup()
    this.latest = startup.current
    this.store.setState(initialState(startup))
    if (startup.setAside) this.notify(`Settings couldn’t be read, so defaults are in use. The old file is at ${startup.setAside}`, "error")
    const { tabs, active } = startup.tabs
    if (startup.current.settings.restoreTabs && tabs.length > 0) {
      this.restoring = true
      const ids = tabs.map((tab) => this.restoreTab(tab))
      this.restoring = false
      this.focusTab(ids[Math.min(active, ids.length - 1)])
    } else if (!startup.openedWith && startup.localShells) {
      this.openTab()
    }
    if (startup.openedWith) this.openFromOutside(startup.openedWith)
  }

  /** Stops what the coding agent is doing, from wherever the keyboard is. */
  stopAgent(): Result {
    if (!this.agent?.running()) return failed("invalid", "No agent is working.")
    this.agent.stop()
    return done()
  }

  /** Looks for a newer release. By itself it says nothing of a failure; the page “About” tells the rest. */
  async checkUpdates(asked = false): Promise<Result> {
    const { settings, update, looked } = this.store.getState()
    if ((update && update.step !== "found") || looked.busy || (!asked && !settings.checkUpdates)) return done()
    this.store.setState({ looked: { ...looked, busy: true, error: null } })
    const found = await this.attempt(() => this.backend.checkUpdate())
    if (!found.ok) {
      this.store.setState({ looked: { ...looked, busy: false, error: asked ? found.error.message : null } })
      return asked ? found : done()
    }
    this.store.setState({ looked: { busy: false, at: Date.now(), error: null } })
    const open = this.store.getState().settings.updateSeen !== found.value?.version
    this.store.setState({ update: found.value && { ...found.value, step: "found", share: 0, open } })
    return done()
  }

  readonly about = () => this.backend.about()

  openSettingsFolder(): Promise<Result> {
    return this.attempt(() => this.backend.openSettingsFolder())
  }

  /** Put away, the card doesn’t come back by itself for this version. */
  showUpdate(open: boolean) {
    const { update, settings } = this.store.getState()
    if (!update) return
    this.store.setState({ update: { ...update, open } })
    if (!open && settings.updateSeen !== update.version) void this.changeSettings({ updateSeen: update.version })
  }

  async installUpdate(): Promise<Result> {
    const patch = (change: Partial<Newer>) => this.store.setState(({ update }) => ({ update: update && { ...update, ...change } }))
    if (this.store.getState().update?.step !== "found") return done()
    patch({ step: "installing", share: 0 })
    const installed = await this.attempt(() => this.backend.installUpdate((share) => patch({ share })))
    patch(installed.ok && installed.value ? { step: "ready", open: true } : { step: "found" })
    return installed.ok ? done() : installed
  }

  async quit(again = false): Promise<Result> {
    if (this.agent?.running() && !(await this.ask({ title: "Close this window?", detail: "The agent is still working. Closing stops it.", confirm: "Close window" })))
      return failed("refused", "The window was kept open.")
    if (!(await this.mayDiscard())) return failed("refused", "The window was kept open.")
    const { panes } = this.store.getState()
    if (!(await this.mayClose(Object.keys(panes), "window"))) return failed("refused", "The window was kept open.")
    await this.saving
    await this.saveNow()
    return this.attempt(() => this.backend.quit(again))
  }

  private restorePane({ profile, cwd, way, files, zellij }: Extract<SavedPane, { type: "pane" }>): string {
    const { settings } = this.store.getState()
    if (files) {
      const open = files.open.map((file): FileRef => ({ ...file, id: this.nextId("file"), machine: null, unsaved: false }))
      // Without a list, what the pane had in front still says which machine it was on.
      if (open.length === 0) {
        const id = this.addPane(profile, cwd, null, HERE, way)
        this.patchPane(id, { kind: "file", files: { open, active: 0 }, state: "running" })
        return id
      }
      return this.addFilePane({ open, active: Math.min(Math.max(0, files.active), open.length - 1) })
    }
    const own = profileOf(settings, profile)
    const id = this.addPane(own ? profile : null, cwd, null, HERE, way ?? wayOf(settings, profile))
    // A server's session is never looked for on this computer, should its profile be gone.
    if (zellij && (profile === null || own)) this.patchPane(id, { zellij: { ...zellij, create: false, revive: false }, server: own ? own.name : null })
    return id
  }

  private restoreTab(saved: SavedTab): string {
    const restore = (node: SavedPane): LayoutNode =>
      node.type === "pane"
        ? { type: "pane", id: this.restorePane(node) }
        : {
            type: "split",
            id: this.nextId("split"),
            direction: node.direction,
            ratio: node.ratio,
            first: restore(node.first),
            second: restore(node.second),
          }
    const root = restore(saved.root)
    const ids = paneIds(root)
    const tab = this.insertTab({ name: saved.name, root, activePane: ids[0] })
    for (const pane of ids) this.events.emit({ type: "paneOpened", pane, tab })
    return tab
  }

  private savedPane(id: string): SavedPane {
    const { profile, cwd, way, server, files, zellij } = this.store.getState().panes[id]
    const session = zellij && zellij.closed !== "deleted" && !detached(this.store.getState().panes[id]) && (server === null || profile !== null) ? { zellij: { name: zellij.name, program: zellij.program } } : {}
    if (!files) return { type: "pane", profile, cwd, way, ...session }
    // An older version opens a shell here, which must not be on this computer in a server's folder.
    return { type: "pane", profile, cwd: server !== null && profile === null ? null : cwd, way, files: savedFiles(files) }
  }

  private savedTab(tab: Tab): SavedTab {
    const save = (node: LayoutNode): SavedPane =>
      node.type === "pane"
        ? this.savedPane(node.id)
        : { type: "split", direction: node.direction, ratio: node.ratio, first: save(node.first), second: save(node.second) }
    return { name: tab.name, root: save(tab.root) }
  }

  private scheduleSave() {
    if (this.restoring) return
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => void this.saveNow().then((result) => this.report(result)), SAVE_DELAY)
  }

  private async saveNow(): Promise<Result> {
    clearTimeout(this.saveTimer)
    const { tabs, activeTab } = this.store.getState()
    const saved: SavedTabs = {
      tabs: tabs.map((tab) => this.savedTab(tab)),
      active: Math.max(0, tabs.findIndex((tab) => tab.id === activeTab)),
    }
    const text = JSON.stringify(saved)
    if (text === this.lastSaved) return done()
    this.lastSaved = text
    return this.attempt(() => this.backend.saveTabs(saved))
  }

  /* Helpers */

  private nextId(kind: string) {
    return `${kind}-${++this.counter}`
  }

  private tab(id: string) {
    return this.store.getState().tabs.find((tab) => tab.id === id)
  }

  private tabOf(pane: string) {
    return this.store.getState().tabs.find((tab) => paneIds(tab.root).includes(pane))
  }

  private patchTab(id: string, change: Partial<Tab>) {
    this.store.setState(({ tabs }) => ({ tabs: tabs.map((tab) => (tab.id === id ? { ...tab, ...change } : tab)) }))
  }

  private patched(panes: Record<string, Pane>, id: string, change: Partial<Pane>) {
    return panes[id] ? { ...panes, [id]: { ...panes[id], ...change } } : panes
  }

  private patchPane(id: string, change: Partial<Pane>) {
    this.store.setState(({ panes }) => ({ panes: this.patched(panes, id, change) }))
  }

  private setState(pane: string, state: PaneState) {
    if (this.store.getState().panes[pane]?.state === state) return
    this.patchPane(pane, { state })
    this.events.emit({ type: "stateChanged", pane, state })
  }

  private focusEngine(pane: string | undefined) {
    if (Date.now() < this.quietUntil) return
    if (pane && this.store.getState().view.type === "terminal") (this.views.get(pane) ?? this.engines.get(pane))?.focus()
  }

  private withEngine<T>(pane: string, use: (engine: PaneEngine) => T): Result<T> {
    if (!this.store.getState().panes[pane]) return failed("notFound", "There is no such pane.")
    if (this.isFile(pane)) return failed("invalid", NOT_A_TERMINAL)
    const engine = this.engines.get(pane)
    return engine ? done(use(engine)) : failed("notRunning", "This pane hasn’t started yet.")
  }

  private async attempt<T>(run: () => Promise<T>): Promise<Result<T>> {
    try {
      return done(await run())
    } catch (error) {
      return failed("failed", messageOf(error))
    }
  }
}
