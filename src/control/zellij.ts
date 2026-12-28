/*
 * Zellij's sessions on this computer and on the connected servers. A machine is looked at once when it
 * appears, so that the app knows where Zellij is, and again and again only while its view is open.
 */
import { createStore } from "zustand/vanilla"
import { later, waitAfter } from "@/app/tools/retry"
import type { Backend } from "@/ipc/backend"
import type { ZellijAction, ZellijAttach, ZellijOutcome, ZellijSession, ZellijState, ZellijTab } from "@/ipc/bindings"
import { done, failed, messageOf, type Result } from "./result"
import type { AppState, AppStore, Pane, Question } from "./store"

/** A computer to look at. The `key` is the same for every connection to one server. */
export type Site = { key: string; name: string; /** The connection to it, and null for this computer. */ machine: string | null; /** What a new connection to it is opened with. */ profile: string | null }

export type Group = Site & {
  /** What was read last. It stays while the server is away. */
  state: ZellijState | null
  /** Zellij isn't there, so nothing of it is shown. */
  missing: boolean
  reading: boolean
  /** Why the last look failed. */
  problem: string | null
  lost: boolean
}

export const HERE_KEY = "here"
/** While the view is open, but never sooner than four times what the last look took. */
const EVERY = 10_000
const SLOWER = 4

/** This computer, then every connected server once. */
export function sitesOf({ panes, logins, pin }: Pick<AppState, "panes" | "logins" | "pin">): Site[] {
  const servers = new Map<string, Site>()
  const add = (machine: string, name: string) => {
    const login = logins[machine]
    const key = login?.profile ? JSON.stringify([login.profile, login.way]) : machine
    if (!servers.has(key)) servers.set(key, { key, name, machine, profile: login?.profile ?? null })
  }
  for (const pane of Object.values(panes)) if (pane.machine !== null && pane.server !== null && pane.state === "running") add(pane.machine, pane.server)
  if (pin?.kept && pin.machine.id !== null) add(pin.machine.id, pin.machine.name)
  const sorted = [...servers.values()].sort((a, b) => a.name.localeCompare(b.name))
  return [{ key: HERE_KEY, name: "This computer", machine: null, profile: null }, ...sorted]
}

/** Control characters and line breaks show as a mark, so that a name stays on its line. */
export const shownName = (name: string) => name.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, "␤")

const unusable = (name: string) => name === "" || name === "." || name === ".." || /[/\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(name)

/** What can be done with a session of this name. One that starts with a dash can only be renamed. */
export const useOf = (name: string): "all" | "rename" | "none" => (unusable(name) ? "none" : name.startsWith("-") ? "rename" : "all")

/** Why a new name can't be used, or null when it can. */
export function nameProblem(name: string, taken: string[], on: string): string | null {
  if (name === "") return "Type a name."
  if (name.includes("/")) return "A name can’t contain “/”."
  if (name === "." || name === "..") return "A name can’t be “.” or “..”."
  if (name.startsWith("-")) return "A name can’t start with “-”."
  if (unusable(name)) return "A name has to be one line of text."
  if (taken.includes(name)) return `There is already a session called “${name}” ${on}.`
  return null
}

/** As in “Delete “forest” on cedar?”. */
export const onMachine = ({ machine, name }: Pick<Site, "machine" | "name">) => `on ${machine === null ? "this computer" : name}`

export const busyWith = (key: string, name: string) => JSON.stringify([key, name])

/** What a pane is attached to. */
export type Attached = ZellijAttach & { renamed?: boolean; /** Ended or deleted from the app since. */ closed?: "ended" | "deleted" }

/** A tab of a session, and a pane of it if one is meant. */
export type ZellijPlace = { tab: number; pane: number | null }

/**
 * A press of Num Lock. Only a program that asked for such keys gets it, and it types nothing. Zellij shows a tab or pane to whoever typed
 * last in the session, so this is typed in the app's pane first, and nobody else's view moves.
 */
export const I_AM_HERE = "\x1b[57360u"
/** A Zellij that is naming a tab or pane takes the letters of that key, after its escape, into the name. */
export const TAKE_IT_BACK = "\x7f".repeat(I_AM_HERE.length - 1)

export const keyOfPane = ({ server, profile, way }: Pick<Pane, "server" | "profile" | "way">) => (server === null ? HERE_KEY : JSON.stringify([profile, way]))

/** The pane that is attached to this session now. */
export const attachedIn = (panes: AppState["panes"], key: string, name: string): string | undefined =>
  Object.values(panes).find((pane) => pane.zellij?.name === name && pane.state !== "ended" && keyOfPane(pane) === key)?.id

/** A name to offer for a new session, which is selected, so that typing replaces it. */
export function freeName(taken: string[]): string {
  let number = 1
  while (taken.includes(`session-${number}`)) number++
  return `session-${number}`
}

/** The codes an attach ends with, from the script. Any other is Zellij's own. */
const LEFT_RUNNING = 0
const NOT_THERE = 3
const TAKEN = 4
const NO_ZELLIJ = 5
const ENDED = 6
const GONE = 7
/** ssh's own failure: the connection is gone. */
const SSH_FAILED = 255
const SHOWS = 1500

/** Whether the user left the session of this pane, so that the next start doesn't attach to it again. */
export const detached = ({ state, exit }: Pick<Pane, "state" | "exit">) => state === "ended" && exit?.code === LEFT_RUNNING

/** Whether starting a pane again makes its session: the button for a missing one, or one never made yet. */
export const remakes = (zellij: Attached, exit: Pane["exit"]) => exit?.code === NOT_THERE || zellij.create

/** Whether starting a pane again may bring an ended session back, which only a button saying so does. */
export const revives = (zellij: Attached, exit: Pane["exit"]) => zellij.closed === "ended" || exit?.code === ENDED || zellij.revive

/** What the bar below a pane says of its session, and what its button does. No button when there is nothing to go back to. */
export function leftText({ zellij, server, exit, error }: Pick<Pane, "zellij" | "server" | "exit" | "error">): { text: string; button: string | null } {
  const session = `“${shownName(zellij!.name)}”`
  const on = onMachine({ machine: server, name: server ?? "" })
  const code = exit?.code ?? null
  if (error) return { text: error, button: "Attach" }
  if (server !== null && code === SSH_FAILED) return { text: `The connection to ${server} was lost. ${session} may still be running there.`, button: "Reconnect" }
  // What the app did itself is known, whatever the client said as it left.
  if (zellij!.closed) return { text: `${session} ${on} has ended.`, button: zellij!.closed === "ended" ? "Bring back" : null }
  // The script asked for the name it started with, which says nothing of a session renamed since.
  if (zellij!.renamed && (code === ENDED || code === GONE)) return { text: `Left ${session} ${on}.`, button: "Attach" }
  switch (code) {
    case LEFT_RUNNING:
      return { text: `Detached from ${session} ${on}. It is still running.`, button: "Attach" }
    case NOT_THERE:
      return { text: `${session} isn’t ${on} any more.`, button: "Start it anew" }
    case TAKEN:
      return { text: `There is already a session called ${session} ${on}.`, button: "Attach" }
    case NO_ZELLIJ:
      return { text: `Zellij wasn’t found ${on}.`, button: null }
    case ENDED:
      return { text: `${session} ${on} has ended.`, button: "Bring back" }
    case GONE:
      return { text: `${session} ${on} has ended.`, button: null }
    default:
      return { text: exit?.signal ? `Zellij was stopped by signal ${exit.signal}.` : `Zellij ended with code ${code ?? "unknown"}.`, button: "Attach" }
  }
}

export type ZellijHost = {
  app: AppStore
  backend: Pick<Backend, "zellijState" | "zellijAct" | "zellijDetail">
  ask(question: Omit<Question, "answer">): Promise<boolean>
  later?: typeof later
  notify(message: string): void
  /** What the panes are attached to is kept for the next start. */
  save?(): void
}

/** The tabs of a session. What was read stays while another read fails. */
export type Detail = { tabs: ZellijTab[] | null; problem: string | null }

/** Sessions are named by `busyWith`. `open` rows show their tabs, and `chosen` is the one shown beside a wide list. */
type State = { groups: Group[]; /** Sessions something is being done to. */ busy: string[]; open: string[]; chosen: string | null; details: Record<string, Detail> }

export class Zellij {
  readonly store = createStore<State>(() => ({ groups: [], busy: [], open: [], chosen: null, details: {} }))
  /** The sessions whose tabs are on screen. */
  private wanted: string[] = []
  private readonly detailing = new Map<string, Promise<void>>()
  private readonly looks = new Map<string, Promise<void>>()
  private readonly timers = new Map<string, () => void>()
  private readonly failures = new Map<string, number>()
  private watchers = 0

  constructor(private readonly host: ZellijHost) {}

  /** Keeps the machines as the app has them, and looks once at each that is new or back. Returns a function that stops. */
  follow(): () => void {
    this.meet()
    return this.host.app.subscribe((state, before) => {
      if (state.panes !== before.panes || state.logins !== before.logins || state.pin !== before.pin) this.meet()
    })
  }

  private meet() {
    const sites = sitesOf(this.host.app.getState())
    const { groups } = this.store.getState()
    const fresh: string[] = []
    const next: Group[] = sites.map((site) => {
      const known = groups.find((group) => group.key === site.key)
      // Another connection has to be looked at again, but what was read stays in view until then.
      if (!known || known.lost || known.machine !== site.machine) fresh.push(site.key)
      return { state: null, missing: false, reading: false, problem: null, ...known, ...site, lost: false }
    })
    // Of a server that went away only what had Zellij is kept.
    for (const group of groups) if (group.state && !sites.some((site) => site.key === group.key)) next.push(group.lost ? group : { ...group, lost: true, reading: false, problem: null })
    const same = next.length === groups.length && next.every((group, index) => (Object.keys(group) as (keyof Group)[]).every((key) => group[key] === groups[index][key]))
    if (!same) this.store.setState({ groups: next })
    for (const group of next) if (group.lost) this.stop(group.key)
    for (const key of fresh) void this.look(key)
  }

  private group(key: string): Group | undefined {
    return this.store.getState().groups.find((group) => group.key === key)
  }

  private patch(key: string, patch: Partial<Group>) {
    this.store.setState(({ groups }) => ({ groups: groups.map((group) => (group.key === key ? { ...group, ...patch } : group)) }))
  }

  /** Reads one machine. Whoever asks while a look is on its way gets that one. */
  look(key: string): Promise<void> {
    const running = this.looks.get(key)
    if (running) return running
    const look = this.read(key).finally(() => this.looks.delete(key))
    this.looks.set(key, look)
    return look
  }

  private async read(key: string) {
    const group = this.group(key)
    if (!group || group.lost) return
    this.stop(key)
    this.patch(key, { reading: true })
    const started = performance.now()
    let patch: Partial<Group>
    try {
      const state = await this.host.backend.zellijState(group.machine)
      patch = { state, missing: state === null, problem: null }
      this.failures.delete(key)
    } catch (error) {
      patch = { problem: messageOf(error) }
      this.failures.set(key, (this.failures.get(key) ?? 0) + 1)
    }
    const now = this.group(key)
    // What a connection that was replaced meanwhile said is out of date.
    if (!now || now.lost || now.machine !== group.machine) return
    this.patch(key, { ...patch, reading: false })
    if (patch.state) this.host.app.setState({ zellijFound: true })
    // One after another, and counted in the time, so that many open rows are looked at less often.
    if (patch.state && this.watchers > 0) for (const id of this.wanted) if ((JSON.parse(id) as [string, string])[0] === key) await this.detail(id)
    this.schedule(key, performance.now() - started)
  }

  private schedule(key: string, took: number) {
    this.stop(key)
    const group = this.group(key)
    if (this.watchers === 0 || !group || group.lost || group.missing) return
    const failures = this.failures.get(key)
    const wait = failures ? waitAfter(failures) : Math.max(EVERY, took * SLOWER)
    this.timers.set(key, (this.host.later ?? later)(() => void this.look(key), wait))
  }

  private stop(key: string) {
    this.timers.get(key)?.()
    this.timers.delete(key)
  }

  lookAll() {
    for (const { key, missing } of this.store.getState().groups) if (!missing) void this.look(key)
  }

  toggle(id: string, on = !this.store.getState().open.includes(id)) {
    this.store.setState(({ open }) => ({ open: on ? (open.includes(id) ? open : [...open, id]) : open.filter((other) => other !== id) }))
  }

  choose(id: string) {
    this.store.setState({ chosen: id })
  }

  /** Told by the view which tabs it shows. Nothing else is ever read. */
  want(ids: string[]) {
    const fresh = ids.filter((id) => !this.wanted.includes(id))
    this.wanted = ids
    for (const id of fresh) void this.detail(id)
  }

  private detail(id: string): Promise<void> {
    const running = this.detailing.get(id)
    if (running) return running
    const read = this.readDetail(id).finally(() => this.detailing.delete(id))
    this.detailing.set(id, read)
    return read
  }

  private async readDetail(id: string) {
    const [key, name] = JSON.parse(id) as [string, string]
    const found = this.session(key, name)
    // Older ones than 0.44, which are those that can't be asked to save, can't say.
    if (!found || found.group.lost || found.session.ended || !found.group.state!.saves || useOf(name) !== "all") return
    const { machine, state } = found.group
    let detail: Detail
    try {
      detail = { tabs: await this.host.backend.zellijDetail(machine, state!.program, name), problem: null }
    } catch (error) {
      detail = { tabs: this.store.getState().details[id]?.tabs ?? null, problem: messageOf(error) }
    }
    const now = this.group(key)
    if (now && !now.lost && now.machine === machine) this.store.setState(({ details }) => ({ details: { ...details, [id]: detail } }))
  }

  /** While the view is in sight. Returns a function that stops. */
  watch(): () => void {
    this.watchers++
    this.lookAll()
    return () => {
      if (--this.watchers > 0) return
      for (const key of [...this.timers.keys()]) this.stop(key)
      this.wanted = []
    }
  }

  /** The open connection to a server, if there is one. */
  connectionTo(key: string): string | null {
    return sitesOf(this.host.app.getState()).find((site) => site.key === key)?.machine ?? null
  }

  /** What a terminal did to a session shows in the list a moment later. */
  changed(key: string) {
    // With the view closed nothing waits for it, as opening the view or search looks anyway.
    if (this.watchers === 0) return
    // Kept with the other timers, so that closing the view calls it off.
    const timer = `changed ${key}`
    this.stop(timer)
    this.timers.set(timer, (this.host.later ?? later)(() => void this.look(key), SHOWS))
  }

  private session(key: string, name: string): { group: Group; session: ZellijSession } | undefined {
    const group = this.group(key)
    const session = group?.state?.sessions.find((session) => session.name === name)
    return group && session && { group, session }
  }

  /** Shows a tab or pane to whoever typed last in the session, through the connection given. */
  async go(key: string, name: string, machine: string | null, { tab, pane }: ZellijPlace, takeBack: () => void): Promise<Result> {
    const found = this.session(key, name)
    if (!found) return failed("notFound", "There is no such session.")
    let outcome: ZellijOutcome
    try {
      outcome = await this.host.backend.zellijAct(machine, found.group.state!.program, name, { type: "go", tab, pane })
    } catch (error) {
      return failed("failed", messageOf(error))
    }
    if (outcome.type === "naming") takeBack()
    // Marked at once. Reading the tabs anew takes a slow line as long again.
    if (outcome.type === "done") this.shows(busyWith(key, name), tab)
    void this.detail(busyWith(key, name))
    return this.outcome(found.group, name, outcome)
  }

  private shows(id: string, tab: number) {
    this.store.setState(({ details }) => {
      const tabs = details[id]?.tabs
      return tabs ? { details: { ...details, [id]: { ...details[id], tabs: tabs.map((other) => ({ ...other, active: other.id === tab })) } } } : {}
    })
  }

  async end(key: string, name: string): Promise<Result> {
    const found = this.session(key, name)
    if (!found) return failed("notFound", "There is no such session.")
    const { group } = found
    const saves = group.state!.saves
    const where = onMachine(group)
    const kept = saves
      ? "Zellij keeps its tabs, panes, folders and commands, so you can bring it back."
      : "This Zellij can’t be asked to save it first, and some such versions never save a session that holds one plain shell, so you may not be able to bring it back."
    const title = `End “${shownName(name)}” ${where}?`
    if (!(await this.host.ask({ title, detail: `This stops every program in it. ${kept} What is on screen is lost.`, confirm: "End session" })))
      return failed("refused", "Nothing was ended.")
    const broke = `The connection broke off. “${shownName(name)}” may or may not have been ended.`
    const ended = (kept: boolean) => {
      this.closed(key, name, kept ? "ended" : "deleted")
      if (!kept) this.host.notify(`“${shownName(name)}” ${where} is gone: Zellij hadn’t saved it, so it can’t be brought back.`)
    }
    return this.act(group, name, { type: "end", save: saves }, broke, async (outcome) => {
      if (outcome.type === "done") ended(outcome.kept)
      if (outcome.type !== "unsaved") return this.outcome(group, name, outcome)
      const detail = `${outcome.reason || "Zellij didn’t say why."} If you end it anyway, you may not be able to bring it back.`
      if (!(await this.host.ask({ title: `Couldn’t save “${shownName(name)}” ${where}. End it anyway?`, detail, confirm: "End without saving" })))
        return failed("refused", "Nothing was ended.")
      return this.act(group, name, { type: "end", save: false }, broke, async (outcome) => {
        if (outcome.type === "done") ended(outcome.kept)
        return this.outcome(group, name, outcome)
      })
    })
  }

  /** Only one that has ended. */
  async delete(key: string, name: string): Promise<Result> {
    const found = this.session(key, name)
    if (!found) return failed("notFound", "There is no such session.")
    const { group } = found
    const title = `Delete “${shownName(name)}” ${onMachine(group)}?`
    if (!(await this.host.ask({ title, detail: "It can’t be brought back after this.", confirm: "Delete" }))) return failed("refused", "Nothing was deleted.")
    const broke = `The connection broke off. “${shownName(name)}” may or may not have been deleted.`
    return this.act(group, name, { type: "delete" }, broke, async (outcome) => {
      if (outcome.type === "done") this.closed(key, name, "deleted")
      return this.outcome(group, name, outcome)
    })
  }

  async rename(key: string, name: string, to: string): Promise<Result> {
    const found = this.session(key, name)
    if (!found) return failed("notFound", "There is no such session.")
    const { group } = found
    if (to === name) return done()
    const problem = nameProblem(to, group.state!.sessions.map((session) => session.name), onMachine(group))
    if (problem) return failed("failed", problem)
    const broke = `The connection broke off. “${shownName(name)}” may or may not have been renamed.`
    return this.act(group, name, { type: "rename", to }, broke, async (outcome) => {
      if (outcome.type === "done") this.renamed(key, name, to)
      return this.outcome(group, to, outcome)
    })
  }

  private closed(key: string, name: string, closed: "ended" | "deleted") {
    this.host.app.setState(({ panes }) => ({
      panes: Object.fromEntries(Object.entries(panes).map(([id, pane]) => [id, pane.zellij?.name === name && keyOfPane(pane) === key ? { ...pane, zellij: { ...pane.zellij, closed } } : pane])),
    }))
    this.host.save?.()
  }

  /** The panes attached to it go on under the new name. */
  private renamed(key: string, name: string, to: string) {
    this.host.app.setState(({ panes }) => ({
      panes: Object.fromEntries(Object.entries(panes).map(([id, pane]) => [id, pane.zellij?.name === name && keyOfPane(pane) === key ? { ...pane, zellij: { ...pane.zellij, name: to, renamed: true } } : pane])),
    }))
    this.host.save?.()
  }

  private outcome(group: Group, name: string, outcome: ZellijOutcome): Result {
    const session = `“${shownName(name)}”`
    switch (outcome.type) {
      case "done":
        return done()
      case "gone":
        return failed("failed", `${session} isn’t running ${onMachine(group)} any more, so nothing was done.`)
      case "running":
        return failed("failed", `${session} is running again, so it wasn’t deleted.`)
      case "taken":
        return failed("failed", `There is already a session called ${session} ${onMachine(group)}.`)
      case "unsaved":
        return failed("failed", outcome.reason)
      case "naming":
        return failed("failed", "Zellij is waiting for a name there. Finish naming, then try again.")
    }
  }

  /** Goes only to the connection the user saw, even if the server has another by now. */
  private async act(group: Group, name: string, action: ZellijAction, broke: string, then: (outcome: ZellijOutcome) => Promise<Result>): Promise<Result> {
    const { key, machine, state } = group
    const busy = busyWith(key, name)
    if (this.store.getState().busy.includes(busy)) return failed("invalid", "Something is already being done to it.")
    this.store.setState((now) => ({ busy: [...now.busy, busy] }))
    let outcome: ZellijOutcome | null = null
    let problem = ""
    try {
      outcome = await this.host.backend.zellijAct(machine, state!.program, name, action)
    } catch (error) {
      problem = messageOf(error)
    }
    // A look that began before the action says how it was.
    await this.looks.get(key)
    await this.look(key)
    this.store.setState((now) => ({ busy: now.busy.filter((other) => other !== busy) }))
    if (outcome) return then(outcome)
    const now = this.group(key)
    return failed("failed", now && !now.lost && now.machine === machine ? problem : broke)
  }
}
