import type { ContainerUsage, Disk, Process, SystemSample } from "@/ipc/bindings"
import { sizeOf } from "./docker"

export type Sort = "cpu" | "memory"
export type UsageRow = { key: string; name: string; cpu: number; memory: number; process?: Process }

/** Two minutes at one sample every two seconds. */
export const KEPT = 60

/** The newest samples of each figure, oldest first. */
export type History = { cpu: number[]; memory: number[]; network: number[]; disk: number[] }
export const noHistory: History = { cpu: [], memory: [], network: [], disk: [] }

export function remember(history: History, sample: SystemSample): History {
  const add = (values: number[], value: number) => [...values.slice(1 - KEPT), value]
  return {
    cpu: add(history.cpu, sample.cpu),
    memory: add(history.memory, share(sample.memory)),
    network: add(history.network, sample.received + sample.sent),
    disk: add(history.disk, sample.diskRead + sample.diskWritten),
  }
}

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

/** A line through the values, the newest at the right edge. `top` is the least that fills the height. */
export function linePath(values: number[], top: number, width: number, height: number): string {
  const most = Math.max(top, ...values)
  const step = width / (KEPT - 1)
  return values
    .map((value, index) => {
      const x = width - (values.length - 1 - index) * step
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${(height - (value / most) * height).toFixed(1)}`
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
export function arrange(rows: UsageRow[], sort: Sort, query: string, keep: string[] | null): UsageRow[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const shown = rows.filter(({ name, process }) => words.every((word) => name.toLowerCase().includes(word) || String(process?.pid) === word))
  const other = sort === "cpu" ? "memory" : "cpu"
  shown.sort((a, b) => b[sort] - a[sort] || b[other] - a[other] || a.key.localeCompare(b.key))
  if (!keep) return shown
  const places = new Map(keep.map((key, index) => [key, index]))
  return shown.sort((a, b) => (places.get(a.key) ?? places.size) - (places.get(b.key) ?? places.size))
}
