import { create } from "zustand"
import type { Control } from "@/control/control"
import type { Backend } from "@/ipc/backend"
import { Assistant, type Conversation, type Mode } from "./assistant"

export type Chatting = {
  list: Assistant[]
  shown: Assistant
  /** Goes up when something the list says about a conversation is no longer so. */
  changed: number
}

/** The first words of the first message. */
export function titleOf(entries: Conversation["entries"]): string {
  const first = entries.find((entry) => entry.type === "user")
  return first?.text.split("\n")[0].slice(0, 200) ?? "New conversation"
}

export const isWaiting = ({ entries }: Conversation) => entries.some((entry) => entry.type === "step" && entry.state === "waiting")

/** What has nothing said or written in it isn't worth keeping. */
export function isKept(assistant: Assistant): boolean {
  const { entries, draft } = assistant.store.getState()
  return entries.length > 0 || draft.trim() !== ""
}

/** Every word is somewhere in what was said. */
export function isFound({ entries }: Conversation, query: string): boolean {
  const said = entries.map((entry) => (entry.type === "user" || entry.type === "reply" ? entry.text : entry.type === "step" ? `${entry.label} ${entry.detail}` : "")).join("\n").toLowerCase()
  return query.toLowerCase().split(/\s+/).every((word) => said.includes(word))
}

export function dayOf(at: number, now: number): "Today" | "Yesterday" | "Earlier" {
  const day = new Date(now)
  day.setHours(0, 0, 0, 0)
  if (at >= day.getTime()) return "Today"
  day.setDate(day.getDate() - 1)
  return at >= day.getTime() ? "Yesterday" : "Earlier"
}

/** The app's own conversations. One shows, and only one of them runs at a time. */
export class Conversations {
  readonly store

  constructor(
    private readonly control: Control,
    private readonly backend: Pick<Backend, "startAiReply" | "stopAiReply">,
  ) {
    const first = this.make()
    this.store = create<Chatting>()(() => ({ list: [first], shown: first, changed: 0 }))
    control.subscribe((event) => {
      if (event.type === "focused" || event.type === "paneClosed") for (const assistant of this.store.getState().list) assistant.follow()
      if (event.type === "helpAsked") this.store.getState().shown.helpAsked(event.pane, event.text)
    })
  }

  private make(): Assistant {
    const assistant: Assistant = new Assistant(this.control, this.backend, () => {
      const other = this.running()
      return other && other !== assistant ? `A reply is still running in “${titleOf(other.store.getState().entries)}”.` : null
    })
    let said = ""
    assistant.store.subscribe((state) => {
      const now = `${state.at} ${state.running} ${isWaiting(state)} ${state.entries.length > 0}`
      if (now === said) return
      said = now
      this.store.setState(({ changed }) => ({ changed: changed + 1 }))
    })
    return assistant
  }

  running(): Assistant | undefined {
    return this.store.getState().list.find((assistant) => assistant.store.getState().running)
  }

  /** A new conversation. What is being written goes on in it. */
  start() {
    const old = this.store.getState().shown
    if (old.store.getState().entries.length === 0) return
    const { draft, mode, askReads, pane } = old.store.getState()
    const next = this.make()
    next.store.setState({ draft, mode, askReads, pane })
    next.follow()
    old.setDraft("")
    this.store.setState(({ list }) => ({ list: [...list.filter(isKept), next], shown: next }))
  }

  open(assistant: Assistant) {
    if (!this.store.getState().list.includes(assistant)) return
    assistant.follow()
    this.store.setState(({ list }) => ({ list: list.filter((other) => other === assistant || isKept(other)), shown: assistant }))
  }

  async remove(assistant: Assistant): Promise<boolean> {
    const title = titleOf(assistant.store.getState().entries)
    if (!(await this.control.ask({ title: `Delete “${title}”?`, detail: "It can’t be brought back.", confirm: "Delete conversation" }))) return false
    assistant.stop()
    const { list, shown } = this.store.getState()
    const rest = list.filter((other) => other !== assistant)
    if (shown !== assistant) this.store.setState({ list: rest })
    else {
      const next = this.make()
      const { mode, askReads } = assistant.store.getState()
      next.store.setState({ mode, askReads })
      next.follow()
      this.store.setState({ list: [...rest, next], shown: next })
    }
    return true
  }

  /** What the AI may do without asking holds in every conversation, also one that runs. */
  setMode(mode: Mode) {
    for (const assistant of this.store.getState().list) assistant.setMode(mode)
  }

  setAskReads(askReads: boolean) {
    for (const assistant of this.store.getState().list) assistant.setAskReads(askReads)
  }
}
