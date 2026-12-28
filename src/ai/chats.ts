import { create } from "zustand"
import type { Control } from "@/control/control"
import type { Backend } from "@/ipc/backend"
import { OPENCODE } from "./agents"
import { AgentSession, type Keeper, type StartAgent } from "./session"

export type Chats = {
  /** Which conversation the sidebar shows: the app's own, or the one with a coding agent. */
  shown: "app" | "agent"
  agent: AgentSession | null
}

/** The app's conversation is the assistant's; this keeps the agent's beside it. */
export class AgentChats {
  readonly store = create<Chats>()(() => ({ shown: "app", agent: null }))
  private started = 0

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
    if (shown === "agent" && !this.store.getState().agent) this.open(this.folderInUse())
  }

  /** The folder of the terminal in use. A server's folder means nothing here. */
  folderInUse(): string {
    const { panes, home } = this.control.store.getState()
    const pane = panes[this.control.focusedPane() ?? ""]
    return (pane && pane.server === null && pane.cwd) || home
  }

  /** A new conversation in this folder. What was written and not sent stays. */
  open(folder: string) {
    const before = this.store.getState().agent
    before?.close()
    const agent = new AgentSession(OPENCODE, folder, this.start, "1", this.keeper())
    agent.setDraft(before?.store.getState().draft ?? "")
    this.store.setState({ agent })
    void agent.open()
  }

  private keeper(): Keeper {
    const id = `undo-${Date.now()}-${++this.started}`
    const backend = this.backend
    return {
      start: (folder) => backend.startUndo(id, folder),
      take: () => backend.takePicture(id),
      changes: (before, after) => backend.pictureChanges(id, before, after),
      undo: (before, after, path) => backend.undoFile(id, before, after, path),
      end: () => void backend.endUndo(id),
    }
  }

  async chooseFolder() {
    const now = this.store.getState().agent
    if (!now) return
    try {
      const folder = await this.backend.chooseFolder(now.folder)
      if (folder && this.store.getState().agent === now) this.open(folder)
    } catch (error) {
      this.control.notify(error instanceof Error ? error.message : String(error), "error")
    }
  }

  private readonly start: StartAgent = async (agent, folder, events) => {
    // Also unlike those of before the page was loaded again.
    const id = `agent-${Date.now()}-${++this.started}`
    const program = await this.backend.startAgent(id, agent, folder, (event) => (event.type === "line" ? events.line(event.line) : events.exit(event.said)))
    return { program, send: (line) => this.backend.writeAgent(id, line), close: () => void this.backend.closeAgent(id) }
  }
}
