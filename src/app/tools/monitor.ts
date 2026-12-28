import type { ContainerUsage, Disk, Process, SystemSample } from "@/ipc/bindings"
import { sizeOf } from "./docker"

export type Sort = "cpu" | "memory"
export type UsageRow = { key: string; name: string; cpu: number; memory: number; process?: Process }

/** How far back the charts go, in milliseconds. */
export const SPAN = 120_000
/** Two looks further apart than this have something missing between them. */
const APART = 6000

/** What was read when, the oldest first. */
export type History = { at: number; cpu: number; memory: number; network: number; disk: number }[]

export const remember = (history: History, sample: SystemSample, at: number): History => [
  ...history.filter((point) => point.at < at && at - point.at <= SPAN),
  { at, cpu: sample.cpu, memory: share(sample.memory), network: sample.received + sample.sent, disk: sample.diskRead + sample.diskWritten },
]

export const share = ({ used, total }: { used: number; total: number }) => (total > 0 ? (used / total) * 100 : 0)
/** Little room is left on a disk, or so much is swapped out that everything gets slow. */
export const isFull = (space: { used: number; total: number }) => share(space) >= 90
export const isSwapping = (swap: { used: number; total: number }) => share(swap) >= 75
/** The fullest first. With `few`, only those that are nearly full, or else the fullest one. */
export function fullest(disks: Disk[], few: boolean): Disk[] {
  const sorted = [...disks].sort((a, b) => share(b.space) - share(a.space))
  return few ? sorted.slice(0, Math.min(3, Math.max(1, sorted.filter(({ space }) => isFull(space)).length))) : sorted.slice(0, 4)
}
/** Both sizes, with the unit once when they share it. */
export function usedOf({ used, total }: { used: number; total: number }): string {
  const [[amount, unit], all] = [sizeOf(used).split(" "), sizeOf(total)]
  return `${all.endsWith(` ${unit}`) ? amount : `${amount} ${unit}`} of ${all}`
}
export const percent = (value: number) => `${value > 0 && value < 9.95 ? value.toFixed(1) : Math.round(value)}%`
export const rate = (bytes: number) => `${sizeOf(bytes)}/s`

/** What the memory holds. What is neither in use nor free is kept from files. */
export function memoryParts({ memory: { used, total }, memoryFree }: Pick<SystemSample, "memory" | "memoryFree">): { used: number; cache: number; free: number } | null {
  if (total <= 0) return null
  const free = Math.min(memoryFree, total - used)
  return { used, cache: total - used - free, free }
}

/** In the largest unit that is full. */
export function upFor(seconds: number): string {
  const [count, unit] = seconds >= 86_400 ? [seconds / 86_400, "day"] : seconds >= 3600 ? [seconds / 3600, "hour"] : [seconds / 60, "minute"]
  const whole = Math.floor(count)
  return `${whole} ${unit}${whole === 1 ? "" : "s"}`
}

/** The top of a chart's scale: a round number that everything fits below. */
export function topOf(values: number[], least: number): number {
  const most = Math.max(least, ...values)
  const unit = 10 ** Math.floor(Math.log10(most))
  return ([1, 2, 5].find((step) => step * unit >= most) ?? 10) * unit
}

/** How much time a chart shows: what has been read, up to `SPAN`, so that the first readings already fill it. */
export const spanOf = (history: History) => Math.min(SPAN, (history.at(-1)?.at ?? 0) - (history[0]?.at ?? 0))
export const agoOf = (span: number) => (span <= 0 ? "" : span < 60_000 ? `${Math.max(1, Math.round(span / 1000))} s ago` : `${Math.round(span / 60_000)} min ago`)

/** A line through one figure in a box of 100 by 100, the newest at the right edge. It breaks where nothing was read. */
export function linePath(history: History, figure: Exclude<keyof History[number], "at">, top: number): string {
  const end = history.at(-1)?.at ?? 0
  const span = spanOf(history) || SPAN
  return history
    .map((point, index) => {
      const joined = index > 0 && point.at - history[index - 1].at <= APART
      return `${joined ? "L" : "M"}${(100 - ((end - point.at) / span) * 100).toFixed(1)} ${(100 - (point[figure] / top) * 100).toFixed(1)}`
    })
    .join(" ")
}

/** Percent of all cores, from the processor time between two looks at the same container. */
export function containerRows(now: ContainerUsage[], before: ContainerUsage[], cores: number): UsageRow[] {
  return now.map(({ id, name, cpuTime, at, memory }) => {
    const old = before.find((other) => other.id === id)
    const passed = old ? at - old.at : 0
    // A restarted container counts from zero again.
    const cpu = old && passed > 0 && cpuTime >= old.cpuTime ? ((cpuTime - old.cpuTime) / 1e6 / passed / cores) * 100 : 0
    return { key: id, name, cpu, memory }
  })
}

export const processRows = (processes: Process[]): UsageRow[] =>
  processes.map((process) => ({ key: `${process.pid} ${process.started}`, name: process.name, cpu: process.cpu, memory: process.memory, process }))

/** Matching rows, the busiest first. With `keep` the rows already there hold their places. */
export function arrange(rows: UsageRow[], sort: Sort, query: string, keep: string[] | null, more: (row: UsageRow) => string[] = () => []): UsageRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = rows.filter((row) => {
    const texts = words.length > 0 ? [row.name, ...more(row)].map((text) => text.toLowerCase()) : []
    return words.every((word) => String(row.process?.pid) === word || texts.some((text) => text.includes(word)))
  })
  const other = sort === "cpu" ? "memory" : "cpu"
  shown.sort((a, b) => b[sort] - a[sort] || b[other] - a[other] || a.key.localeCompare(b.key))
  if (!keep) return shown
  const places = new Map(keep.map((key, index) => [key, index]))
  return shown.sort((a, b) => (places.get(a.key) ?? places.size) - (places.get(b.key) ?? places.size))
}
