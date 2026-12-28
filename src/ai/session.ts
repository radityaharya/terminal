import { create } from "zustand"
import type { FileChange, LeftOver } from "@/ipc/bindings"
import { AcpError, Client } from "./acp/client"
import { type AgentKind, isTooOld } from "./agents"
import { inside } from "./shown"

/** How the lines of an agent get there and back. */
export type AgentLink = {
  send(line: string): Promise<void>
  close(): void
}
export type AgentEvents = { line(line: string): void; exit(said: string, lost: boolean): void }
/** Starts the program in a folder. It rejects with `missing` when there is none. */
export type StartAgent = (agent: string, folder: string, events: AgentEvents) => Promise<AgentLink & { program: string }>

export type Diff = { path: string; before: string; after: string }
export type ToolItem = {
  id: number
  type: "tool"
  call: string
  /** As ACP sorts them: read, edit, execute, search and so on. */
  kind: string
  title: string
  status: "pending" | "in_progress" | "completed" | "failed"
  input: Record<string, unknown>
  paths: string[]
  output: string
  diffs: Diff[]
  exit: number | null
  /** Why it didn't finish, when that was the user's doing. */
  ended?: "refused" | "stopped"
}
/** What a turn left different, as far as it was recorded. */
export type Change = FileChange & {
  /** None of the agent's tools named it: a command did it, or someone else meanwhile. */
  unnamed?: boolean
  /** Not in the folder, so it isn't recorded. */
  outside?: boolean
  undone?: boolean
  /** Why it couldn't be undone. */
  problem?: string
}
export type Turn = {
  id: number
  type: "changes"
  before: string
  after: string
  files: Change[]
  /** What “Undo all” left as it was. */
  kept?: string[]
}
/** The files open in panes on the machine the agent works on. */
export type Panes = {
  /** Shows anew what is open of the folder and of these other files. */
  reload(folder: string, others: string[]): void
  unsaved(path: string): boolean
}
/** Pictures of the folder, to show what a turn changed and to undo it. */
export type Keeper = {
  start(folder: string): Promise<void>
  take(): Promise<string>
  changes(before: string, after: string): Promise<FileChange[]>
  undo(before: string, after: string, path: string): Promise<void>
  end(): void
}
/** What the agent started and left running, on the machine it works on. */
export type Processes = {
  left(all: boolean): Promise<LeftOver[]>
  end(pids: number[]): Promise<void>
}
export type PlanEntry = { content: string; status: string }
export type Item =
  | { id: number; type: "user"; text: string }
  | { id: number; type: "reply"; text: string }
  | { id: number; type: "stopped" }
  | { id: number; type: "note"; text: string }
  | { id: number; type: "error"; text: string }
  | { id: number; type: "plan"; entries: PlanEntry[] }
  | ToolItem
  | Turn

export type Field = {
  key: string
  title: string
  detail: string
  type: "one" | "many" | "text" | "yes"
  choices: { value: string; label: string; detail: string }[]
  /** The field that takes an answer of one's own instead. */
  custom: string | null
}
export type Request =
  | { id: number; type: "permission"; tool: ToolItem; options: { id: string; name: string; kind: string }[] }
  | { id: number; type: "question"; message: string; fields: Field[] }

export type Option = { id: string; name: string; category: string; value: string; choices: { value: string; label: string }[] }
export type Earlier = { session: string; title: string; updated: string }
export type Problem = { text: string; detail: string | null; fix: "install" | "login" | "again" | "reconnect" | null }

export type Agent = {
  phase: "starting" | "ready" | "ended"
  running: boolean
  items: Item[]
  /** What waits for the user, oldest first. */
  requests: Request[]
  options: Option[]
  title: string
  earlier: Earlier[]
  problem: Problem | null
  /** What a retry of the model call waits for. */
  retrying: string | null
  draft: string
  /** The whole path of the program, for a login in a terminal. */
  program: string | null
  /** Why nothing can be undone here. */
  noUndo: string | null
  /** Still running after a stop, to be ended or left. */
  left: LeftOver[]
}

const MAX_OUTPUT = 16_000
const BATCH = 100
/** As Rust says it. */
const NO_ANSWER = "The server took too long to answer."
const NONE: Agent = { phase: "starting", running: false, items: [], requests: [], options: [], title: "", earlier: [], problem: null, retrying: null, draft: "", program: null, noUndo: null, left: [] }

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const object = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {})
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const text = (value: unknown): string => (typeof value === "string" ? value : "")
const shortened = (value: string) => (value.length <= MAX_OUTPUT ? value : `${value.slice(0, MAX_OUTPUT / 2)}\n…\n${value.slice(-MAX_OUTPUT / 2)}`)

/** What a tool call says now, laid over what it said before. */
export function toolAfter(before: ToolItem, update: Record<string, unknown>): ToolItem {
  const after = { ...before }
  if (text(update.kind)) after.kind = text(update.kind)
  if (text(update.title)) after.title = text(update.title)
  if (["pending", "in_progress", "completed", "failed"].includes(text(update.status))) after.status = text(update.status) as ToolItem["status"]
  if (isObject(update.rawInput) && Object.keys(update.rawInput).length > 0) after.input = update.rawInput
  const paths = list(update.locations).map((location) => text(object(location).path)).filter(Boolean)
  if (paths.length > 0) after.paths = paths
  if (Array.isArray(update.content)) {
    const parts = update.content.map(object)
    after.output = shortened(parts.map((part) => text(object(part.content).text)).filter(Boolean).join("\n"))
    after.diffs = parts.filter((part) => part.type === "diff" && text(part.path)).map((part) => ({ path: text(part.path), before: text(part.oldText), after: text(part.newText) }))
  }
  const exit = object(object(update.rawOutput).metadata).exit
  if (typeof exit === "number") after.exit = exit
  return after
}

export function fieldsOf(schema: unknown): Field[] {
  const properties = Object.entries(object(object(schema).properties)).map(([key, value]) => [key, object(value)] as const)
  const keys = new Set(properties.map(([key]) => key))
  return properties
    .filter(([key]) => !(key.endsWith("_custom") && keys.has(key.slice(0, -"_custom".length))))
    .map(([key, property]) => {
      const many = property.type === "array"
      const source = many ? object(property.items) : property
      const described = list(source.oneOf ?? source.anyOf).map(object)
      const choices = described.length
        ? described.map((choice) => ({ value: text(choice.const), label: text(choice.title) || text(choice.const), detail: text(choice.description) }))
        : list(source.enum).map((value) => ({ value: text(value), label: text(value), detail: "" }))
      const type = many ? "many" : choices.length ? "one" : property.type === "boolean" ? "yes" : "text"
      return { key, title: text(property.title), detail: text(property.description), type, choices, custom: keys.has(`${key}_custom`) ? `${key}_custom` : null }
    })
}

function optionsOf(value: unknown): Option[] {
  return list(value)
    .map(object)
    .filter((option) => option.type === "select" && text(option.id))
    .map((option) => ({
      id: text(option.id),
      name: text(option.name),
      category: text(option.category),
      value: text(option.currentValue),
      // Some come in groups.
      choices: list(option.options)
        .flatMap((choice) => (Array.isArray(object(choice).options) ? list(object(choice).options) : [choice]))
        .map((choice) => ({ value: text(object(choice).value), label: text(object(choice).name) || text(object(choice).value) })),
    }))
}

/** One conversation with a coding agent, in one folder for as long as it lasts. */
export class AgentSession {
  readonly store = create<Agent>()(() => NONE)
  private client: Client | null = null
  private link: AgentLink | null = null
  private session = ""
  private counter = 0
  private readonly answers = new Map<number, (result: unknown) => void>()
  private pending = ""
  private timer: ReturnType<typeof setTimeout> | undefined
  private message = ""
  private attempt = 0
  private closed = false

  constructor(
    readonly agent: AgentKind,
    readonly folder: string,
    private readonly start: StartAgent,
    private readonly version: string,
    private readonly keeper: Keeper | null = null,
    /** The server it works on, by name. Null on this computer. */
    readonly server: string | null = null,
    private readonly processes: Processes | null = null,
    private readonly panes: Panes | null = null,
  ) {}

  /** A turn the connection cut off, whose changes are still to be looked at. */
  private cut: { before: string | null; asked: number } | null = null

  private recording: Promise<void> | null = null
  private cancelled = false

  /** Learns before the first message whether this folder can be recorded. */
  private record() {
    const keeper = this.keeper
    if (!keeper) return
    this.recording ??= keeper
      .start(this.folder)
      .then(() => keeper.take())
      .then(
        () => undefined,
        (error) => this.unrecorded(error),
      )
  }

  private unrecorded(error: unknown) {
    this.store.setState({ noUndo: error instanceof Error ? error.message : String(error) })
  }

  private async picture(): Promise<string | null> {
    await this.recording
    if (!this.keeper || this.store.getState().noUndo !== null) return null
    try {
      return await this.keeper.take()
    } catch (error) {
      // A lost connection says nothing about the folder.
      if (this.store.getState().phase !== "ended") this.unrecorded(error)
      return null
    }
  }

  /** Adds what differs since the picture `before`, and what the agent changed where no picture reaches. */
  private async look(before: string | null, since: number, note?: string) {
    const after = before === null ? null : await this.picture()
    let recorded: Change[] = []
    if (before !== null && after !== null && before !== after) {
      try {
        recorded = await this.keeper!.changes(before, after)
      } catch (error) {
        this.add({ type: "error", text: `What changed can’t be shown: ${error instanceof Error ? error.message : String(error)}` })
      }
    }
    const whole = (path: string) => this.whole(path)
    const known = new Set(recorded.map((file) => whole(file.path)))
    const named = new Set<string>()
    const others = new Map<string, Change>()
    for (const item of this.store.getState().items) {
      if (item.type !== "tool" || item.id <= since || item.status !== "completed" || !["edit", "delete", "move"].includes(item.kind)) continue
      for (const path of new Set([...item.paths, ...item.diffs.map((diff) => diff.path)])) {
        named.add(path)
        const outside = path.startsWith("/") && !inside(path, this.folder)
        // Without pictures, what the agent says it edited is all there is to list.
        if (!path.startsWith("/") || known.has(path) || (!outside && after !== null && !item.diffs.length)) continue
        const diff = item.diffs.find((diff) => diff.path === path)
        const earlier = others.get(path)
        others.set(path, { path, kind: "changed", before: earlier ? earlier.before : (diff?.before ?? null), after: diff?.after ?? null, undo: false, outside })
      }
    }
    const unsaid = [...others.values()].filter((file) => file.before === null || file.before !== file.after)
    const files = [...unsaid, ...recorded.map((file) => ({ ...file, unnamed: !named.has(whole(file.path)) }))].sort((a, b) => Number(b.outside ?? false) - Number(a.outside ?? false))
    this.panes?.reload(this.folder, files.filter((file) => file.outside).map((file) => file.path))
    if (files.length === 0) return
    if (note) this.add({ type: "note", text: note })
    this.add({ type: "changes", before: before ?? "", after: after ?? "", files })
  }

  /** Where a file of a turn is. Those outside the folder have their whole path. */
  whole(path: string): string {
    return path.startsWith("/") ? path : `${this.folder.replace(/\/$/, "")}/${path}`
  }

  /** Undoes every file of a turn that can be, and says which ones were left. */
  async undoAll(turn: number) {
    const found = () => this.store.getState().items.find((item): item is Turn => item.id === turn && item.type === "changes")
    const wanted = found()?.files.filter((file) => file.undo && !file.undone) ?? []
    for (const file of wanted) await this.undo(turn, file.path)
    const kept = found()?.files.filter((file) => !file.undone && wanted.some((other) => other.path === file.path)).map((file) => file.path) ?? []
    this.store.setState(({ items }) => ({ items: items.map((item) => (item.id === turn && item.type === "changes" ? { ...item, kept } : item)) }))
  }

  /** Puts a file back as it was before that turn, unless something newer is in it. */
  async undo(turn: number, path: string) {
    const item = this.store.getState().items.find((item): item is Turn => item.id === turn && item.type === "changes")
    if (!item || !this.keeper || this.store.getState().running) return
    const mark = (part: Partial<Change>) =>
      this.store.setState(({ items }) => ({
        items: items.map((other) => (other.id === turn && other.type === "changes" ? { ...other, files: other.files.map((file) => (file.path === path ? { ...file, ...part } : file)) } : other)),
      }))
    try {
      await this.keeper.undo(item.before, item.after, path)
      const at = this.whole(path)
      mark({ undone: true, problem: this.panes?.unsaved(at) ? "It has unsaved text in a pane, which was left as it is." : undefined })
      this.panes?.reload(this.folder, [at])
    } catch (error) {
      mark({ problem: error instanceof Error ? error.message : String(error) })
    }
  }

  /** Ends what an earlier run of the program left, before it goes on. */
  private async clear() {
    try {
      const left = (await this.processes?.left(true)) ?? []
      if (left.length === 0) return
      await this.processes!.end(left.map((process) => process.pid))
      this.add({ type: "note", text: `Ended what was still running from before: ${left.map((process) => process.command).join(", ")}` })
    } catch (error) {
      // A server that can't be asked is told of by the start that follows.
      if (error === NO_ANSWER || error === "disconnected") return
      this.add({ type: "error", text: `What was still running couldn’t be ended: ${error instanceof Error ? error.message : String(error)}` })
    }
  }

  private async lookLeft() {
    try {
      this.store.setState({ left: (await this.processes?.left(false)) ?? [] })
    } catch {
      // It is looked for again when the program is started again or closed.
    }
  }

  async endLeft() {
    const { left } = this.store.getState()
    this.store.setState({ left: [] })
    try {
      await this.processes?.end(left.map((process) => process.pid))
    } catch (error) {
      this.store.setState({ left })
      this.add({ type: "error", text: error instanceof Error ? error.message : String(error) })
    }
  }

  leave() {
    this.store.setState({ left: [] })
  }

  /** Starts the program. A conversation it already has goes on where it was. */
  async open(): Promise<void> {
    this.store.setState({ phase: "starting", problem: null })
    let client: Client | null = null
    // It may end before anything here listens to it.
    let said: string | null = null
    const attempt = ++this.attempt
    try {
      if (this.session) await this.clear()
      const link = await this.start(this.agent.id, this.folder, {
        line: (line) => client?.receive(line),
        exit: (end, lost) => {
          said = end
          // Before the pending prompt hears of it.
          if (client && this.client === client) this.ended(end, lost)
          else client?.end(end)
        },
      })
      // Closed while the program was starting.
      if (attempt !== this.attempt) return link.close()
      this.link = link
      client = this.client = new Client(link.send, {
        request: (method, params) => this.asked(method, object(params)),
        notify: (method, params) => method === "session/update" && this.update(object(object(params).update)),
      })
      this.store.setState({ program: link.program })
      if (said !== null) client.end(said)
      const hello = object(
        await client.ask("initialize", {
          protocolVersion: 1,
          clientCapabilities: { elicitation: { form: {} }, auth: { terminal: true } },
          clientInfo: { name: "terminal", version: this.version },
        }),
      )
      const version = text(object(hello.agentInfo).version)
      if (isTooOld(version, this.agent.oldest)) return this.fail({ text: `This ${this.agent.name}${this.server ? ` on ${this.server}` : ""} is too old: ${version}. Update it: ${this.agent.update}`, detail: null, fix: "again" })
      if (this.session) {
        const resumed = object(await client.ask("session/resume", { sessionId: this.session, cwd: this.folder, mcpServers: [] }))
        this.store.setState({ options: optionsOf(resumed.configOptions) })
      } else {
        const made = object(await client.ask("session/new", { cwd: this.folder, mcpServers: [] }))
        this.session = text(made.sessionId)
        this.store.setState({ options: optionsOf(made.configOptions) })
        void this.listEarlier()
      }
      this.record()
      this.store.setState({ phase: "ready" })
      const cut = this.cut
      this.cut = null
      if (cut) {
        this.store.setState({ running: true })
        await this.look(cut.before, cut.asked, "The connection broke off that turn. What differs since it began may include other changes.")
        this.store.setState({ running: false })
      }
    } catch (error) {
      if (this.client !== client || (client && this.store.getState().phase === "ended")) return
      this.fail(this.explained(error))
    }
  }

  private explained(error: unknown): Problem {
    const message = error instanceof Error ? error.message : String(error)
    const on = this.server ?? "this computer"
    if (this.server !== null && message === NO_ANSWER) return { text: `${on} isn’t answering. Reconnect its tab, then try again.`, detail: null, fix: "reconnect" }
    if (message === "disconnected") return { text: `${on} isn’t connected.`, detail: null, fix: "reconnect" }
    if (message === "missing") return { text: `${this.agent.name} isn’t installed on ${on}.`, detail: null, fix: "install" }
    if (error instanceof AcpError && error.code === -32000) return { text: `${this.agent.name} needs a login on ${on}.`, detail: null, fix: "login" }
    if (error instanceof AcpError && object(error.data).errorName === "CatalogNotReady")
      return { text: `No model is available on ${on}. Log in, or add one in ${this.agent.name}’s settings.`, detail: null, fix: "login" }
    return { text: `${this.agent.name} couldn’t start.`, detail: message, fix: "again" }
  }

  private fail(problem: Problem) {
    this.drop()
    this.store.setState({ phase: "ended", running: false, retrying: null, problem })
  }

  private ended(said: string, lost: boolean) {
    const { running, phase } = this.store.getState()
    if (phase === "ended") return
    if (lost) {
      const unknown = running ? " The last command may have finished, stopped or still be running." : ""
      return this.fail({ text: `The connection to ${this.server} was lost.${unknown}`, detail: null, fix: "reconnect" })
    }
    const what = running ? "It may not have finished what it was doing." : ""
    this.fail({ text: [`${this.agent.name} stopped.`, what].filter(Boolean).join(" "), detail: said || null, fix: "again" })
  }

  private drop() {
    this.flush()
    this.withdraw()
    this.client?.end("Closed.")
    this.link?.close()
    this.client = this.link = null
  }

  /** Ends the program. The agent keeps the conversation itself. */
  close() {
    // What ran over a lost connection can't be reached through it any more.
    if (this.store.getState().problem?.fix === "reconnect") void this.clear()
    this.attempt++
    this.closed = true
    // Not before the store is there, or it would be left behind.
    const keeper = this.keeper
    if (keeper) void Promise.resolve(this.recording).then(() => keeper.end())
    this.store.setState({ phase: "ended", running: false, left: [] })
    this.drop()
  }

  private async listEarlier() {
    try {
      const found = object(await this.client?.ask("session/list", { cwd: this.folder }))
      const earlier = list(found.sessions)
        .map(object)
        .filter((session) => text(session.sessionId) !== this.session && text(session.title) && !this.agent.untitled.test(text(session.title)))
        .map((session) => ({ session: text(session.sessionId), title: text(session.title), updated: text(session.updatedAt) }))
      this.store.setState({ earlier })
    } catch {
      // Only an offer: without the list there is none.
    }
  }

  /** Takes up a conversation the agent kept, with all that was said in it. */
  async resume(earlier: Earlier) {
    const { items, running, phase } = this.store.getState()
    if (!this.client || phase !== "ready" || running || items.length > 0) return
    const fresh = this.session
    this.session = earlier.session
    this.store.setState({ running: true, title: earlier.title })
    try {
      const loaded = object(await this.client.ask("session/load", { sessionId: earlier.session, cwd: this.folder, mcpServers: [] }))
      this.flush()
      this.store.setState({ running: false, earlier: [], options: optionsOf(loaded.configOptions) })
    } catch (error) {
      this.session = fresh
      this.store.setState({ running: false, items: [], title: "" })
      this.add({ type: "error", text: error instanceof Error ? error.message : String(error) })
    }
  }

  setDraft(draft: string) {
    this.store.setState({ draft })
  }

  /** False when nothing was sent, and the text stays. */
  async send(message: string): Promise<boolean> {
    const { phase, running, draft, title } = this.store.getState()
    const client = this.client
    if (!message.trim() || running || phase !== "ready" || !client) return false
    this.store.setState({ running: true, earlier: [], left: [], draft: draft === message ? "" : draft, title: title || message.trim().split("\n")[0] })
    this.message = ""
    this.cancelled = false
    const asked = this.add({ type: "user", text: message.trim() })
    const before = this.keeper ? await this.picture() : null
    if (this.client !== client) return true
    if (this.cancelled) {
      this.add({ type: "stopped" })
      this.store.setState({ running: false })
      return true
    }
    let stopped = false
    try {
      const done = object(await client.ask("session/prompt", { sessionId: this.session, prompt: [{ type: "text", text: message.trim() }] }))
      this.flush()
      stopped = done.stopReason === "cancelled"
      if (stopped) this.add({ type: "stopped" })
      else if (done.stopReason === "max_tokens" || done.stopReason === "max_turn_requests") this.add({ type: "error", text: "It stopped at its limit. Send a message to go on." })
      else if (done.stopReason === "refusal") this.add({ type: "error", text: "The model refused to answer this." })
    } catch (error) {
      if (this.closed) return true
      if (this.client !== client) {
        if (this.store.getState().problem?.fix === "reconnect") this.cut = { before, asked }
        else await this.look(before, asked)
        this.store.setState({ running: false, retrying: null })
        return true
      }
      if (error instanceof AcpError && error.code === -32000) this.fail(this.explained(error))
      else if (this.store.getState().phase !== "ended") this.add({ type: "error", text: error instanceof Error ? error.message : String(error) })
    }
    if (this.closed) return true
    this.flush()
    await this.look(before, asked)
    if (this.client === client) {
      this.withdraw()
      this.store.setState({ running: false, retrying: null })
      if (stopped) void this.lookLeft()
    }
    return true
  }

  stop() {
    if (!this.store.getState().running || !this.client) return
    this.cancelled = true
    this.client.tell("session/cancel", { sessionId: this.session })
    this.ending("stopped", () => true)
    this.withdraw()
  }

  /** Every request still open is answered as given up. */
  private withdraw() {
    for (const request of this.store.getState().requests) {
      this.answers.get(request.id)?.(request.type === "permission" ? { outcome: { outcome: "cancelled" } } : { action: "cancel" })
    }
    this.answers.clear()
    this.store.setState({ requests: [] })
  }

  /** The user's choice among what the agent offered. */
  choose(request: number, option: string) {
    const asked = this.store.getState().requests.find((other) => other.id === request)
    if (asked?.type === "permission" && asked.options.find((other) => other.id === option)?.kind.startsWith("reject")) this.ending("refused", (tool) => tool.call === asked.tool.call)
    this.answer(request, { outcome: { outcome: "selected", optionId: option } })
  }

  /** Without values the question is turned down. */
  reply(request: number, values: Record<string, unknown> | null) {
    if (!values) this.ending("refused", (tool) => tool.title === "question")
    this.answer(request, values ? { action: "accept", content: values } : { action: "decline" })
  }

  /** Says why the calls still under way won't finish. */
  private ending(why: NonNullable<ToolItem["ended"]>, which: (tool: ToolItem) => boolean) {
    this.store.setState(({ items }) => ({
      items: items.map((item) => (item.type === "tool" && (item.status === "pending" || item.status === "in_progress") && !item.ended && which(item) ? { ...item, ended: why } : item)),
    }))
  }

  private answer(id: number, result: unknown) {
    const answer = this.answers.get(id)
    if (!answer) return
    this.answers.delete(id)
    this.store.setState(({ requests }) => ({ requests: requests.filter((request) => request.id !== id) }))
    answer(result)
  }

  async setOption(option: string, value: string) {
    if (!this.client) return
    try {
      const set = object(await this.client.ask("session/set_config_option", { sessionId: this.session, configId: option, value }))
      this.store.setState({ options: optionsOf(set.configOptions) })
    } catch (error) {
      this.add({ type: "error", text: error instanceof Error ? error.message : String(error) })
    }
  }

  private asked(method: string, params: Record<string, unknown>): Promise<unknown> | undefined {
    if (method !== "session/request_permission" && method !== "elicitation/create") return undefined
    this.flush()
    const id = ++this.counter
    let request: Request
    if (method === "elicitation/create") {
      if (params.mode !== "form") return Promise.resolve({ action: "decline" })
      request = { id, type: "question", message: text(params.message), fields: fieldsOf(params.requestedSchema) }
    } else {
      const call = object(params.toolCall)
      const known = this.toolOf(text(call.toolCallId))
      request = {
        id,
        type: "permission",
        tool: toolAfter(known ?? this.blank(text(call.toolCallId)), call),
        options: list(params.options).map(object).map((option) => ({ id: text(option.optionId), name: text(option.name), kind: text(option.kind) })),
      }
    }
    return new Promise((resolve) => {
      this.answers.set(id, resolve)
      this.store.setState(({ requests }) => ({ requests: [...requests, request] }))
    })
  }

  private blank(call: string): ToolItem {
    return { id: 0, type: "tool", call, kind: "other", title: "", status: "pending", input: {}, paths: [], output: "", diffs: [], exit: null }
  }

  private toolOf(call: string) {
    return this.store.getState().items.find((item): item is ToolItem => item.type === "tool" && item.call === call)
  }

  private update(update: Record<string, unknown>) {
    const kind = text(update.sessionUpdate)
    if (kind === "agent_message_chunk" || kind === "user_message_chunk") {
      const content = object(update.content)
      const type = kind === "user_message_chunk" ? "user" : "reply"
      const message = `${type} ${text(update.messageId)}`
      if (content.type !== "text") return
      if (message !== this.message) this.flush()
      this.message = message
      this.pending += text(content.text)
      this.timer ??= setTimeout(() => this.flush(), BATCH)
      return
    }
    if (kind === "tool_call" || kind === "tool_call_update") {
      const call = text(update.toolCallId)
      if (!call) return
      this.flush()
      this.message = ""
      const known = this.toolOf(call)
      if (!known) return void this.add(toolAfter(this.blank(call), update))
      this.store.setState(({ items }) => ({ items: items.map((item) => (item === known ? toolAfter(known, update) : item)) }))
    } else if (kind === "plan") {
      const entries = list(update.entries).map(object).map((entry) => ({ content: text(entry.content), status: text(entry.status) }))
      const known = this.store.getState().items.findLast((item) => item.type === "plan" || item.type === "user")
      if (known?.type === "plan") this.store.setState(({ items }) => ({ items: items.map((item) => (item === known ? { ...known, entries } : item)) }))
      else this.add({ type: "plan", entries })
    } else if (kind === "config_option_update") this.store.setState({ options: optionsOf(update.configOptions) })
    else if (kind === "session_info_update") {
      if (text(update.title)) this.store.setState({ title: text(update.title) })
      const meta = object(update._meta)
      if ("opencode/retry" in meta) this.store.setState({ retrying: meta["opencode/retry"] ? text(object(object(meta["opencode/retry"]).error).message) || "The model didn’t answer." : null })
    }
  }

  /** Puts the text that has arrived into the conversation. */
  private flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    const added = this.pending
    if (!added) return
    this.pending = ""
    const type = this.message.startsWith("user ") ? "user" : "reply"
    const last = this.store.getState().items.at(-1)
    if (last?.type === type && last.id === this.streamed?.id && this.streamed.message === this.message) {
      this.store.setState(({ items }) => ({ items: [...items.slice(0, -1), { ...last, text: last.text + added }] }))
    } else this.streamed = { id: this.add({ type, text: added }), message: this.message }
    this.store.setState({ retrying: null })
  }

  /** The item that arriving text goes on in. */
  private streamed: { id: number; message: string } | null = null

  private add(item: Item extends infer I ? (I extends Item ? Omit<I, "id"> : never) : never): number {
    const id = ++this.counter
    this.store.setState(({ items }) => ({ items: [...items, { ...item, id } as Item] }))
    return id
  }
}
