import type { DockerContainer, DockerKind, DockerState } from "@/ipc/bindings"

export type Listed = Exclude<DockerKind, "project">

export type DockerRow =
  /** Without a `project` it only heads the containers that belong to none. */
  | { type: "project"; key: string; name: string; project: string | null; up: boolean; down: boolean }
  /** `fixed` says why it can't be removed. */
  | { type: "item"; key: string; kind: Listed; id: string; name: string; detail: string; fixed: "in use" | "built in" | null; container?: DockerContainer }

export const isUp = ({ state }: DockerContainer) => ["running", "paused", "restarting"].includes(state)

/** The container whose log is open, or the one that took its name: starting a project again replaces its containers. */
export const nowOf = ({ containers }: DockerState, { id, name }: DockerContainer) => containers.find((other) => other.id === id) ?? containers.find((other) => other.name === name)

/** What a container is doing, without Docker's “3 minutes ago”, which would be wrong a minute later. */
export function doing({ state, status }: DockerContainer): string {
  if (state === "running") return /unhealthy/.test(status) ? "Unhealthy" : /health: starting/.test(status) ? "Starting up" : "Running"
  if (state === "exited" || state === "dead") {
    const code = /\((\d+)\)/.exec(status)?.[1]
    return code && code !== "0" ? `Stopped with code ${code}` : "Stopped"
  }
  return { created: "Not started yet", paused: "Paused", restarting: "Restarting", removing: "Being removed" }[state] ?? state
}

const UNITS = ["B", "KB", "MB", "GB", "TB"]
/** In thousands, as Docker itself counts. */
export function sizeOf(bytes: number): string {
  let value = bytes
  let unit = 0
  while (value >= 999.5 && unit < UNITS.length - 1) {
    value /= 1000
    unit++
  }
  return `${value < 10 && unit > 0 ? value.toFixed(1) : Math.round(value)} ${UNITS[unit]}`
}

const users = (names: string[]) => (names.length === 0 ? "Not in use" : `Used by ${names.length > 2 ? `${names.length} containers` : names.join(" and ")}`)

function items(state: DockerState, kind: Exclude<Listed, "container">): Extract<DockerRow, { type: "item" }>[] {
  if (kind === "image")
    return state.images.map(({ id, tags, size, usedBy }) => ({
      type: "item", key: id, kind, id, name: tags[0] ?? `Without a name, ${id.replace("sha256:", "").slice(0, 12)}`,
      detail: [sizeOf(size), users(usedBy), ...(tags.length > 1 ? [`also ${tags.slice(1).join(", ")}`] : [])].join(" · "), fixed: usedBy.length > 0 ? "in use" : null,
    }))
  if (kind === "volume")
    return state.volumes.map(({ name, driver, usedBy }) => ({
      type: "item", key: name, kind, id: name, name, detail: [users(usedBy), ...(driver === "local" ? [] : [driver])].join(" · "), fixed: usedBy.length > 0 ? "in use" : null,
    }))
  return state.networks.map(({ id, name, driver, builtIn, usedBy }) => ({
    type: "item", key: id, kind, id, name, detail: [builtIn ? "Comes with Docker" : users(usedBy), driver].join(" · "), fixed: builtIn ? "built in" : usedBy.length > 0 ? "in use" : null,
  }))
}

/** One list for the eye: compose projects with their containers, then everything else. */
export function rowsOf(state: DockerState, kind: Listed, query: string): DockerRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const matches = (...texts: string[]) => words.every((word) => texts.some((text) => text.toLowerCase().includes(word)))
  if (kind !== "container") return items(state, kind).filter(({ name, detail }) => matches(name, detail))

  const groups = new Map<string, DockerContainer[]>()
  for (const container of state.containers) groups.set(container.project ?? "", [...(groups.get(container.project ?? "") ?? []), container])
  const rows: DockerRow[] = []
  for (const project of [...groups.keys()].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))) {
    const all = groups.get(project) ?? []
    const shown = all.filter((container) => matches(container.name, container.image, project, doing(container)))
    if (shown.length === 0) continue
    if (project || groups.size > 1)
      rows.push({ type: "project", key: `project ${project}`, name: project || "Not in a project", project: project || null, up: all.some(isUp), down: !all.every(isUp) })
    for (const container of shown) {
      const ports = isUp(container) && container.ports.length > 0 ? `, port ${container.ports.map((port) => port.split(":")[0]).join(", ")}` : ""
      rows.push({ type: "item", key: container.id, kind, id: container.id, name: container.name, detail: `${doing(container)}${ports} · ${container.image}`, fixed: isUp(container) ? "in use" : null, container })
    }
  }
  return rows
}

/** The newest lines of a log. Older ones make room, so a talkative container can't fill the memory. */
export class LogBook {
  lines: string[] = []
  /** Lines at the end with nothing missing between them. */
  private whole = 0
  /** What was read again so far, until it is clear where it goes on. */
  private again: string[] | null = null

  /** `first` is the number of the first line kept, so a line keeps its number while others leave. */
  constructor(
    private readonly limit: number,
    public first = 0,
  ) {}

  /** Another log in its place. Its lines get numbers that no line had before. */
  next = () => new LogBook(this.limit, this.first + this.lines.length)

  /** What comes now was read again from near the end, so the lines that are here already aren't added twice. */
  readAgain() {
    if (this.lines.length > 0) this.again = []
  }

  /** How many of these lines are here already, at the end. */
  private known(lines: string[]): number {
    const fits = (count: number) => {
      for (let back = 1; back <= Math.min(count, this.whole); back++) if (lines[count - back] !== this.lines[this.lines.length - back]) return false
      return true
    }
    for (let count = Math.min(lines.length, this.whole); count > 0; count--) if (fits(count)) return count
    for (let count = this.whole + 1; count <= lines.length && this.whole > 0; count++) if (fits(count)) return count
    return 0
  }

  private includes = (lines: string[]) => this.lines.some((_, at) => at + lines.length < this.lines.length && lines.every((line, index) => line === this.lines[at + index]))

  private note(text: string) {
    this.lines.push(text)
    this.whole = 0
  }

  /** Returns how many old lines left. */
  add(lines: string[], skipped: number): number {
    if (this.again) {
      const again = [...this.again, ...lines]
      const known = this.known(again)
      if (known === 0 && skipped === 0 && this.includes(again)) {
        this.again = again
        return 0
      }
      this.again = null
      if (known === 0 && skipped === 0) this.note("[Some lines are missing here]")
      lines = again.slice(known)
      if (known > 0) skipped = 0
    }
    if (skipped > 0) this.note(`[${skipped.toLocaleString("en")} lines came too fast to show]`)
    this.lines.push(...lines)
    this.whole = Math.min(this.limit, this.whole + lines.length)
    const extra = this.lines.length - this.limit
    if (extra <= 0) return 0
    this.lines = this.lines.slice(extra)
    this.first += extra
    return extra
  }
}
