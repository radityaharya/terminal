import { visible } from "@/ai/diff"
import type { DockerSwarm, NodeChange, ServiceChange, StackLeft, StackParts, SwarmNode, SwarmService, SwarmStored, SwarmTask } from "@/ipc/bindings"

export type Manager = Extract<DockerSwarm, { type: "manager" }>
export type SwarmKind = "services" | "stacks" | "nodes" | "secrets" | "configs"
/** What is open in place of a list. */
export type Opened = { type: "service" | "node"; id: string } | { type: "stack"; id: string }
/** A row may also lead to one task's log, which opens nothing of its own. */
export type Leads = Opened | { type: "task"; id: string }

export type SwarmRow = {
  key: string
  name: string
  detail: string
  /** Running of wanted. */
  count?: string
  /** Green, peach, or an empty ring for what rests. None for what neither runs nor rests. */
  tone?: "good" | "warn" | "rest"
  /** Why a task failed or waits. */
  reason?: string
  opens?: Leads
  /** A column of its own, where the list is broad enough. */
  aside?: string
}

/** When ages are counted: the server's time at the look and what passed here since, or `null` when nobody is counting. */
export type Clock = number | null

/** Docker writes nine digits of a second, and not every web view reads more than three. */
export const timeOf = (text: string) => Date.parse(text.replace(/(\.\d{3})\d+/, "$1"))

const HOUR = 3_600_000
const isFailed = ({ state }: SwarmTask) => state === "failed" || state === "rejected"
const lately = (tasks: SwarmTask[], now: number) => tasks.filter((task) => isFailed(task) && now - timeOf(task.at) < HOUR)
const isShort = ({ mode, running, wanted }: SwarmService) => mode !== "job" && running < wanted

const UPDATES: Record<string, string> = { updating: "Updating", paused: "Update paused", rollback_started: "Rolling back", rollback_paused: "Rollback paused", rollback_completed: "Rolled back" }

const count = (number: number, one: string, many = `${one}s`) => `${number} ${number === 1 ? one : many}`

function ago(passed: number): string {
  const seconds = Math.max(0, Math.round(passed / 1000))
  if (seconds < 60) return `${seconds} s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`
  return seconds < 86_400 ? `${Math.floor(seconds / 3600)} h` : count(Math.floor(seconds / 86_400), "day")
}

const STATES: Record<string, string> = { running: "Running", failed: "Failed", rejected: "Refused", shutdown: "Stopped", complete: "Finished", pending: "Waiting", preparing: "Preparing", starting: "Starting", orphaned: "Lost its node", remove: "Being removed" }

export function taskState({ state, at }: SwarmTask, clock: Clock): string {
  const word = STATES[state] ?? "Starting"
  const then = timeOf(at)
  if (Number.isNaN(then)) return word
  const lasting = ["running", "pending", "preparing", "starting"].includes(state)
  if (clock === null) return `${word} ${lasting ? "since" : "at"} ${new Date(then).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
  return lasting ? `${word} for ${ago(clock - then)}` : `${word} ${ago(clock - then)} ago`
}

/** How it stands in a few words, and Docker's own where a task waits, which are long and shown in full. */
function health(service: SwarmService, tasks: SwarmTask[], now: number): { state: string; reason?: string } {
  if (service.wanted === 0 && service.mode !== "job") return { state: "Scaled to zero" }
  const update = service.update && UPDATES[service.update]
  if (!isShort(service)) return { state: update || (service.mode === "job" ? "Job" : "Running") }
  const failed = lately(tasks, now).length
  const waiting = tasks.find((task) => task.wanted === "running" && task.state === "pending")
  const trouble = failed > 1 ? "A task keeps failing" : failed === 1 ? "A task failed" : waiting ? "A task is waiting" : "Starting"
  return { state: update ? `${update} · ${trouble}` : trouble, reason: failed === 0 ? (waiting?.reason ?? undefined) : undefined }
}

const byService = (tasks: SwarmTask[]) => {
  const found = new Map<string, SwarmTask[]>()
  for (const task of tasks) found.set(task.service, [...(found.get(task.service) ?? []), task])
  return found
}

function serviceRows({ tasks }: Manager, shown: SwarmService[], now: number): SwarmRow[] {
  const theirs = byService(tasks)
  return shown.map((service) => {
    const ports = service.ports.map((port) => port.split(":")[0])
    const { state, reason } = health(service, theirs.get(service.id) ?? [], now)
    return {
      key: service.id,
      name: service.name,
      // The state comes first, as the end of a line is what gets cut.
      detail: [state, ports.length > 0 ? `${ports.length === 1 ? "Port" : "Ports"} ${ports.join(", ")}` : null].filter(Boolean).join(" · "),
      reason,
      count: service.mode === "job" ? undefined : `${service.running} of ${service.wanted}`,
      tone: isShort(service) ? "warn" : service.wanted === 0 ? "rest" : "good",
      opens: { type: "service", id: service.id },
      aside: service.image,
    }
  })
}

function stackRows({ services }: Manager): SwarmRow[] {
  const stacks = [...new Set(services.flatMap(({ stack }) => stack ?? []))].sort((a, b) => a.localeCompare(b))
  return stacks.map((stack) => {
    const its = services.filter((service) => service.stack === stack)
    const short = its.filter(isShort).length
    return {
      key: stack,
      name: visible(stack),
      detail: [count(its.length, "service"), short > 0 ? `${short} short` : null].filter(Boolean).join(" · "),
      tone: short > 0 ? "warn" : its.every((service) => service.wanted === 0) ? "rest" : "good",
      opens: { type: "stack", id: stack },
    }
  })
}

function nodeState({ state, availability, unreachable }: SwarmNode): string | null {
  if (state !== "ready") return state === "down" ? "Down" : "Not answering"
  if (unreachable) return "The other managers can’t reach it"
  if (availability === "drain") return "Drained, takes no tasks"
  return availability === "pause" ? "Paused, takes no new tasks" : null
}

function nodeRows({ nodes, tasks }: Manager): SwarmRow[] {
  return nodes.map((node) => {
    const running = tasks.filter((task) => task.node === node.id && task.state === "running").length
    const trouble = nodeState(node)
    return {
      key: node.id,
      name: node.name,
      detail: [node.manager ? (node.leader ? "Manager, leader" : "Manager") : "Worker", trouble, trouble && running === 0 ? null : count(running, "task")].filter(Boolean).join(" · "),
      tone: node.state !== "ready" || node.unreachable ? "warn" : node.availability === "active" ? "good" : "rest",
      opens: { type: "node", id: node.id },
      aside: node.address,
    }
  })
}

/** Each replica with what it does now first and what it did before below. */
export function taskRows({ services, nodes }: Manager, tasks: SwarmTask[], of: "service" | "node", clock: Clock): SwarmRow[] {
  const serviceNames = new Map(services.map(({ id, name }) => [id, name]))
  const nodeNames = new Map(nodes.map(({ id, name }) => [id, name]))
  const named = tasks.map((task) => {
    const node = nodeNames.get(task.node) ?? ""
    return { task, node, name: `${serviceNames.get(task.service) ?? "Removed service"}.${task.slot ?? (node || task.id)}` }
  })
  named.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) || timeOf(b.task.at) - timeOf(a.task.at))
  return named.map(({ task, node, name }) => ({
    key: task.id,
    name,
    detail: [of === "service" ? node || "No node yet" : null, taskState(task, clock)].filter(Boolean).join(" · "),
    tone: task.wanted !== "running" ? "rest" : task.state === "running" ? "good" : "warn",
    reason: task.reason ?? undefined,
    opens: of === "service" ? { type: "task", id: task.id } : undefined,
  }))
}

/** The task that a service's log is narrowed to, and what it was last called. */
export type Narrowed = { id: string; name: string }

/**
 * Whether that task's lines are only old ones now, with what to say so and the task that took its place.
 * Null while it is the one that runs.
 */
export function pastTask(tasks: SwarmTask[], rows: SwarmRow[], { id, name }: Narrowed): { said: string; next: string | null } | null {
  const task = tasks.find((task) => task.id === id)
  // A job's task is wanted to complete, and is as current as one wanted to run.
  if (task && task.wanted !== "shutdown" && task.wanted !== "remove") return null
  const next = rows.find((row) => row.name === name && tasks.some((task) => task.id === row.key && task.wanted === "running"))?.key ?? null
  if (next) return { said: `${name} was replaced. These are the old task’s lines.`, next }
  return { said: task ? `${name} has stopped.` : `${name} is gone, and Docker no longer keeps it. These are the lines read before.`, next }
}

/** More failed tasks than these say nothing new. */
const FAILURES = 50

/** All that needs a look, each leading to where it is: nodes that don't take work, services that are short, and what failed lately. */
export function overviewRows(swarm: Manager, clock: Clock, now: number): SwarmRow[] {
  const nodes = nodeRows(swarm).filter(({ key }) => swarm.nodes.some((node) => node.id === key && (node.state !== "ready" || node.unreachable || node.availability !== "active")))
  const services = serviceRows(swarm, swarm.services.filter(isShort), now)
  const failed = lately(swarm.tasks, now).sort((a, b) => timeOf(b.at) - timeOf(a.at)).slice(0, FAILURES)
  const tasks = taskRows(swarm, failed, "service", clock).map((row): SwarmRow => {
    const service = failed.find(({ id }) => id === row.key)?.service ?? ""
    return { ...row, tone: "warn", opens: { type: "service", id: service } }
  })
  const at = new Map(failed.map(({ id }, index) => [id, index]))
  return [...nodes, ...services, ...tasks.sort((a, b) => (at.get(a.key) ?? 0) - (at.get(b.key) ?? 0))]
}

/** What needs a look, or `null` when nothing does. */
export function troubleOf({ services, tasks }: Manager, now: number): string | null {
  const short = services.filter(isShort).length
  const failed = lately(tasks, now).length
  const said = [short > 0 ? `${count(short, "service")} ${short === 1 ? "is" : "are"} short` : null, failed > 0 ? `${count(failed, "task")} failed in the last hour` : null]
  return said.filter(Boolean).join(" · ") || null
}

const matching = (query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  return (...texts: string[]) => words.every((word) => texts.some((text) => text.toLowerCase().includes(word)))
}

/** A list of the swarm. With `troubled`, only the services that need a look. */
export function swarmRows(swarm: Manager, kind: SwarmKind, query: string, now: number, troubled = false): SwarmRow[] {
  const matches = matching(query)
  const theirs = byService(swarm.tasks)
  const services = swarm.services.filter((service) => !troubled || isShort(service) || lately(theirs.get(service.id) ?? [], now).length > 0)
  const rows = kind === "services" ? serviceRows(swarm, services, now) : kind === "stacks" ? stackRows(swarm) : nodeRows(swarm)
  const images = new Map(swarm.services.map(({ id, image }) => [id, image]))
  return rows.filter((row) => matches(row.name, row.detail, images.get(row.key) ?? ""))
}

/** Secrets or configs, of which only names and dates are known here. */
export function storedRows(stored: SwarmStored[], query: string): SwarmRow[] {
  const matches = matching(query)
  return stored.filter(({ name }) => matches(name)).map(({ id, name, created }) => {
    const at = timeOf(created)
    return { key: id, name, detail: Number.isNaN(at) ? "" : `Created ${new Date(at).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" })}` }
  })
}

const KINDS = ["service", "secret", "config", "network"] as const

const listed = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`)

export function stackQuestion(stack: string, parts: StackParts, machine: string): { title: string; detail: string; confirm: string } {
  const counted = KINDS.flatMap((kind) => (parts[`${kind}s`].length > 0 ? [count(parts[`${kind}s`].length, kind)] : []))
  const one = KINDS.reduce((sum, kind) => sum + parts[`${kind}s`].length, 0) === 1
  const detail = counted.length === 0 ? "Nothing is left of it." : `${listed(counted)} ${one ? "is" : "are"} deleted. Volumes stay.`
  return { title: `Remove the stack ${visible(stack)} from the swarm of ${machine}?`, detail, confirm: "Remove stack" }
}

/** What Docker removed of a stack and what it left, and why. */
export function stackLeftNote(stack: string, parts: StackParts, left: StackLeft[]): string {
  const named = visible(stack)
  const gone = KINDS.flatMap((kind) => {
    const number = parts[`${kind}s`].length - left.filter((one) => one.kind === kind).length
    return number > 0 ? [count(number, kind)] : []
  })
  const stays = left.map(({ kind, name, reason }) => `the ${kind} ${name} (${reason.replace(/\.$/, "")})`)
  return `${gone.length > 0 ? `Removed ${listed(gone)} of ${named}.` : `Nothing of ${named} was removed.`} Still there: ${listed(stays)}.`
}

export function stackServices(swarm: Manager, stack: string, now: number): SwarmRow[] {
  return serviceRows(swarm, swarm.services.filter((service) => service.stack === stack), now)
}

const replicas = (service: SwarmService) => (service.mode === "replicated" ? count(service.wanted, "replica") : "tasks")

/** What is asked before a change that stops something, naming the service and the machine. */
export function questionFor(change: ServiceChange, service: SwarmService, machine: string): { title: string; detail: string; confirm: string } | undefined {
  const { name, wanted, parallel, previous, image } = service
  if (change.type === "remove") {
    const stopped = wanted === 0 ? "" : service.mode !== "replicated" ? "Its tasks are stopped and " : wanted === 1 ? "Its replica is stopped and " : `Its ${wanted} replicas are stopped and `
    return { title: `Remove ${name} from the swarm of ${machine}?`, detail: `${stopped ? `${stopped}its` : "Its"} settings ${stopped ? "" : "are "}deleted. Volumes stay.`, confirm: "Remove service" }
  }
  if (change.type === "scale") {
    if (change.replicas > 0 || wanted === 0) return undefined
    return { title: `Stop all of ${name} on ${machine}?`, detail: `${wanted === 1 ? "Its replica is" : `Its ${wanted} replicas are`} stopped. The service stays, and can be scaled up again.`, confirm: "Scale to zero" }
  }
  if (change.type === "update") {
    const one = service.mode === "replicated" && wanted === 1
    const pace = one ? "" : parallel === 0 ? ", all at once" : `, ${parallel} at a time`
    return { title: `Force an update of ${name} on ${machine}?`, detail: `${one ? "Its replica is" : `Its ${replicas(service)} are`} replaced${pace}, with the same settings.`, confirm: "Force update" }
  }
  const changes = [
    previous && previous.image !== image ? `Image ${image} becomes ${previous.image}` : null,
    previous && previous.wanted !== null && previous.wanted !== wanted ? `${count(wanted, "replica")} ${wanted === 1 ? "becomes" : "become"} ${previous.wanted}` : null,
  ].filter(Boolean)
  const detail = changes.length > 0 ? `${changes.join(", and ")}. Its other settings go back too.` : "Its settings go back to what they were before the last change, and tasks are replaced as they need to be."
  return { title: `Roll back ${name} on ${machine}?`, detail, confirm: "Roll back" }
}

/** What is asked before a node is drained or removed, naming it and the machine. */
export function nodeQuestion(change: NodeChange, node: SwarmNode, { nodes, services, tasks }: Manager, machine: string): { title: string; detail: string; confirm: string } | undefined {
  if (change === "activate") return undefined
  if (change === "remove") return { title: `Remove ${node.name} from the swarm of ${machine}?`, detail: "It is down. To come back it has to join again.", confirm: "Remove node" }
  const its = tasks.filter((task) => task.node === node.id && task.wanted === "running")
  const everywhere = new Set(services.filter(({ mode }) => mode === "global").map(({ id }) => id))
  const staying = its.filter((task) => everywhere.has(task.service)).length
  const moving = its.length - staying
  const others = nodes.some((other) => other.id !== node.id && other.state === "ready" && other.availability === "active")
  const detail = !others
    ? "No other node takes tasks, so everything in this swarm stops."
    : its.length === 0
      ? "Nothing runs there now. It takes no new tasks until it is activated."
      : [
          moving > 0 ? `${count(moving, "task")} ${moving === 1 ? "stops there and moves" : "stop there and move"} to other nodes where ${moving === 1 ? "it fits" : "they fit"}.` : null,
          staying > 0 ? `${count(staying, "task")} of services that run on every node ${staying === 1 ? "stops" : "stop"} and ${staying === 1 ? "doesn’t" : "don’t"} move.` : null,
        ]
          .filter(Boolean)
          .join(" ")
  return { title: `Drain ${node.name}, in the swarm of ${machine}?`, detail, confirm: "Drain node" }
}

/** How many lines of each task to ask for at first, so that all together are about a thousand. */
export const tailFor = (tasks: number) => Math.max(50, Math.ceil(1000 / Math.max(1, tasks)))

export const workerNote = (machine: string, managers: string[]) =>
  `${machine === "this computer" ? "This computer" : machine} is a worker, so it can’t show its swarm.${managers.length > 0 ? ` A manager can: ${managers.join(", ")}.` : ""}`
