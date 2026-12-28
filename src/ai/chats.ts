import { create } from "zustand"
import type { Control } from "@/control/control"
import { type FilesOn, HERE_FILES, isOn } from "@/control/files"
import type { Login } from "@/control/store"
import type { Backend } from "@/ipc/backend"
import { OPENCODE } from "./agents"
import { AgentSession, type Keeper, type Panes, type Processes, type StartAgent, type Turn } from "./session"
import { inside } from "./shown"

/** A saved server, and the connection to it that was in use when it was chosen. */
export type Server = Login & { name: string; machine: string }

export type Chats = {
  /** Which conversation the sidebar shows: the app's own, or the one with a coding agent. */
  shown: "app" | "agent"
  agent: AgentSession | null
  /** Where the agent's conversation is. Null on this computer. */
  server: Server | null
  /** A server a folder has to be named on, before there is a conversation there. */
  choosing: { server: Server; folder: string; problem: string | null } | null
  /** The home folder there, to shorten paths. */
  home: string
}

/** The app's conversation is the assistant's; this keeps the agent's beside it. */
export class AgentChats {
  readonly store = create<Chats>()(() => ({ shown: "app", agent: null, server: null, choosing: null, home: "" }))
  private started = 0
  /** Stops waiting for a server to connect. */
  private waiting: (() => void) | null = null

  constructor(
    private readonly control: Control,
    private readonly backend: Backend,
  ) {
    control.agent = { running: () => this.store.getState().agent?.store.getState().running ?? false, stop: () => this.store.getState().agent?.stop() }
    control.subscribe((event) => {
      if (event.type === "helpAsked") this.store.setState({ shown: "app" })
    })
  }

  show(shown: Chats["shown"]) {
    this.store.setState({ shown })
    const { agent, choosing } = this.store.getState()
    if (shown === "agent" && !agent && !choosing) this.openHere()
  }

  /** The server of the terminal in use, if it is on one. */
  serverInUse(): Server | null {
    const state = this.control.store.getState()
    const pane = state.panes[this.control.focusedPane() ?? ""]
    if (!pane || pane.server === null || pane.machine === null || pane.state !== "running") return null
    return { name: pane.server, machine: pane.machine, ...(state.logins[pane.machine] ?? { profile: pane.profile, way: pane.way }) }
  }

  /** A new conversation where the terminal in use is. A server's folder is never guessed. */
  openHere() {
    const server = this.serverInUse()
    if (server) this.choose(server)
    else this.open(this.localFolder())
  }

  /** The folder of the terminal in use, if that is on this computer. */
  localFolder(): string {
    const { panes, home } = this.control.store.getState()
    const pane = panes[this.control.focusedPane() ?? ""]
    return (pane && pane.server === null && pane.cwd) || home
  }

  choose(server: Server, folder = "") {
    this.store.setState({ choosing: { server, folder, problem: null } })
  }

  /** Starts a conversation in this folder of the server, if it is there. */
  async chooseOn(path: string) {
    const choosing = this.store.getState().choosing
    if (!choosing || !path.trim()) return
    const { server } = choosing
    try {
      const machine = this.live(server)
      if (machine === null) throw new Error(`${server.name} isn’t connected.`)
      const found = await this.backend.findFolder(machine, path.trim())
      if (this.store.getState().choosing !== choosing) return
      this.open(found.folder, { ...server, machine }, found.home)
    } catch (error) {
      if (this.store.getState().choosing !== choosing) return
      this.store.setState({ choosing: { server, folder: path, problem: error instanceof Error ? error.message : String(error) } })
    }
  }

  /** A new conversation in this folder. What was written and not sent stays. */
  open(folder: string, server: Server | null = null, home = "") {
    const before = this.store.getState().agent
    before?.close()
    const key = `${Date.now().toString(36)}-${++this.started}`
    const agent: AgentSession = new AgentSession(OPENCODE, folder, this.starting(server, key), "1", this.keeper(server, key), server?.name ?? null, this.processes(server, key), this.panes(server))
    agent.setDraft(before?.store.getState().draft ?? "")
    this.store.setState({ agent, server, choosing: null, home })
    void agent.open()
  }

  /** The machine of the conversation, as its files name it. */
  filesOn(server = this.store.getState().server): FilesOn {
    return server ? { server: server.name, machine: this.live(server) ?? server.machine, profile: server.profile, way: server.way } : HERE_FILES
  }

  /** Opens a file of the conversation's machine in a pane, whichever pane is in use. */
  openFile(path: string, line: number) {
    const { toolExpanded } = this.control.store.getState()
    const opened = this.control.openFile(path, { line, on: this.filesOn() })
    this.control.report(opened)
    if (!opened.ok) return
    // Over the whole window the pane would be hidden.
    if (toolExpanded) this.control.toggleToolSize()
    this.control.showTerminal()
  }

  async undoAll(turn: number) {
    const { agent } = this.store.getState()
    const item = agent?.store.getState().items.find((item): item is Turn => item.id === turn && item.type === "changes")
    const count = item?.files.filter((file) => file.undo && !file.undone).length ?? 0
    if (!agent || !count) return
    const files = count === 1 ? "1 file" : `${count} files`
    const detail = "They go back to how they were before this turn. A file changed since then is left as it is."
    if (await this.control.ask({ title: `Undo ${files} on ${agent.server ?? "this computer"}?`, detail, confirm: `Undo ${files}` })) await agent.undoAll(turn)
  }

  cancelChoosing() {
    this.store.setState({ choosing: null })
  }

  /** The connection a tab has to the server now: the one it was chosen on, or a later one. */
  private live(server: Server): string | null {
    const { panes, logins } = this.control.store.getState()
    const open = Object.values(panes).filter((pane) => pane.kind === "terminal" && pane.state === "running" && pane.machine !== null)
    if (open.some((pane) => pane.machine === server.machine)) return server.machine
    const same = open.find((pane) => {
      const login = logins[pane.machine!]
      return server.profile !== null && login?.profile === server.profile && login.way === server.way
    })
    // Kept, for when no tab is left to tell.
    if (same) server.machine = same.machine!
    return same?.machine ?? null
  }

  /** The machine to ask now. Never this computer for a server that is gone. */
  private machineOf(server: Server | null): string | null {
    if (!server) return null
    // Without a tab the agent may still hold the first one open. Rust knows.
    return this.live(server) ?? server.machine
  }

  /** Goes on with the conversation once the server is connected again, logging in from a tab if need be. */
  reconnect() {
    const { agent, server } = this.store.getState()
    if (!agent) return
    if (!server || this.live(server) !== null) return void agent.open()
    if (server.profile === null) return this.control.notify(`Connect to ${server.name} in a tab first.`, "error")
    const ended = Object.values(this.control.store.getState().panes).find((pane) => pane.profile === server.profile && pane.command === null && pane.state === "ended")
    let pane = ended?.id
    if (pane) {
      void this.control.restartPane(pane)
      this.control.report(this.control.focusPane(pane))
    } else {
      const opened = this.control.openTab({ profile: server.profile })
      this.control.report(opened)
      if (!opened.ok) return
      pane = opened.value.pane
    }
    this.control.showTerminal()
    this.waiting?.()
    const stop = this.control.store.subscribe(() => {
      const gone = this.store.getState().agent !== agent || !this.control.store.getState().panes[pane]
      if (!gone && this.live(server) === null) return
      stop()
      if (!gone) void agent.open()
    })
    this.waiting = stop
  }

  private keeper(server: Server | null, key: string): Keeper {
    const id = `undo-${key}`
    const backend = this.backend
    const on = async <T>(run: (machine: string | null) => Promise<T>) => run(this.machineOf(server))
    return {
      start: (folder) => on((machine) => backend.startUndo(id, machine, folder)),
      take: () => on((machine) => backend.takePicture(id, machine)),
      changes: (before, after) => on((machine) => backend.pictureChanges(id, machine, before, after)),
      undo: (before, after, path) => on((machine) => backend.undoFile(id, machine, before, after, path)),
      end: () => void backend.endUndo(id, server && this.live(server)),
    }
  }

  private panes(server: Server | null): Panes {
    const open = () => Object.values(this.control.store.getState().panes).flatMap((pane) => pane.files?.open ?? [])
    return {
      reload: (folder, others) => {
        const on = this.filesOn(server)
        this.control.reloadFiles((file) => isOn(file, on) && (inside(file.path, folder) || others.includes(file.path)))
      },
      unsaved: (path) => {
        const on = this.filesOn(server)
        return open().some((file) => file.unsaved && file.path === path && isOn(file, on))
      },
    }
  }

  private processes(server: Server | null, key: string): Processes {
    return {
      left: async (all) => this.backend.leftOver(this.machineOf(server), key, all),
      end: async (pids) => this.backend.endLeft(this.machineOf(server), key, pids),
    }
  }

  async chooseFolder() {
    const { agent: now, server } = this.store.getState()
    if (!now) return
    if (server) return this.choose(server, now.folder)
    try {
      const folder = await this.backend.chooseFolder(now.folder)
      if (folder && this.store.getState().agent === now) this.open(folder)
    } catch (error) {
      this.control.notify(error instanceof Error ? error.message : String(error), "error")
    }
  }

  private starting(server: Server | null, key: string): StartAgent {
    return async (agent, folder, events) => {
      // Also unlike those of before the page was loaded again.
      const id = `agent-${Date.now()}-${++this.started}`
      const program = await this.backend.startAgent(id, agent, this.machineOf(server), folder, key, (event) => (event.type === "line" ? events.line(event.line) : events.exit(event.said, event.lost)))
      return { program, send: (line) => this.backend.writeAgent(id, line), close: () => void this.backend.closeAgent(id) }
    }
  }
}
