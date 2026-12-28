import type { SystemSample } from "@/ipc/bindings"

/** How far back the charts go, in milliseconds: every reading of the last two minutes, and an hour a minute at a time. */
export const SPAN = 120_000
export const HOUR = 3_600_000
export type Reach = typeof SPAN | typeof HOUR
/** Two looks further apart than this have something missing between them. */
const APART = 6000

export type Figure = "cpu" | "memory" | "network" | "disk"
type Point = { at: number } & Record<Figure, number>
/** The mean of the readings of one minute that follow each other. */
type Minute = Point & { first: number; last: number; count: number }
/** What a machine averaged while nobody looked. Memory has no counter to tell it from. */
type Away = { from: number; to: number } & Record<Exclude<Figure, "memory">, number>

/** The oldest first. */
export type History = { recent: Point[]; minutes: Minute[]; away: Away[] }

const EMPTY: History = { recent: [], minutes: [], away: [] }

export function remember(history: History, sample: SystemSample, at: number): History {
  const last = history.recent.at(-1)?.at
  // A clock that was set back starts again.
  const kept = last !== undefined && at <= last ? EMPTY : history
  const point = { at, cpu: sample.cpu, memory: share(sample.memory), network: sample.received + sample.sent, disk: sample.diskRead + sample.diskWritten }
  const away = kept.away.filter(({ to }) => at - to < HOUR)
  if (sample.away) {
    const { seconds, cpu, network, disk } = sample.away
    const from = at - seconds * 1000
    const before = kept.recent.at(-1)?.at
    // One that began before the last reading is of something that is drawn already.
    if (before === undefined || from >= before - APART) away.push({ from: Math.max(from, before ?? from), to: at, cpu, network, disk })
  }
  return { recent: [...kept.recent.filter((old) => at - old.at <= SPAN), point], minutes: intoMinute(kept.minutes, point), away }
}

function intoMinute(minutes: Minute[], point: Point): Minute[] {
  const kept = minutes.filter((minute) => point.at - minute.last < HOUR)
  const open = kept.at(-1)
  if (!open || point.at - open.last > APART || Math.floor(open.first / 60_000) !== Math.floor(point.at / 60_000)) return [...kept, { ...point, first: point.at, last: point.at, count: 1 }]
  const mean = (key: "at" | Figure) => open[key] + (point[key] - open[key]) / (open.count + 1)
  return [...kept.slice(0, -1), { at: mean("at"), cpu: mean("cpu"), memory: mean("memory"), network: mean("network"), disk: mean("disk"), first: open.first, last: point.at, count: open.count + 1 }]
}

const kept = new Map<string, History>()

/** What has been seen of a machine, for as long as the app runs. */
export const historyOf = (machine: string): History => kept.get(machine) ?? EMPTY

export function record(machine: string, sample: SystemSample, at: number): History {
  const history = remember(historyOf(machine), sample, at)
  kept.set(machine, history)
  return history
}

const share = ({ used, total }: { used: number; total: number }) => (total > 0 ? (used / total) * 100 : 0)

const endOf = (history: History) => history.recent.at(-1)?.at ?? 0

/** How much time a chart shows: an hour, or what has been read up to two minutes, so that the first readings already fill it. */
export function spanOf(history: History, range: Reach): number {
  if (range === HOUR) return HOUR
  const end = endOf(history)
  const starts = [history.recent[0]?.at ?? end, ...history.away.filter(({ to }) => end - to < SPAN).map(({ from }) => from)]
  return Math.min(SPAN, end - Math.min(...starts))
}
export const agoOf = (span: number) => (span <= 0 ? "" : span < 60_000 ? `${Math.max(1, Math.round(span / 1000))} s ago` : `${Math.round(span / 60_000)} min ago`)

/** The averages of which some part is in view. */
export const awayIn = (history: History, range: Reach) => history.away.filter(({ to }) => endOf(history) - to < (spanOf(history, range) || range))

export const valuesIn = (history: History, figure: Figure, range: Reach): number[] => [
  ...(range === SPAN ? history.recent : history.minutes).map((point) => point[figure]),
  ...(figure === "memory" ? [] : awayIn(history, range).map((away) => away[figure])),
]

/** Places a time and a value in a box of 100 by 100, the newest at the right edge. */
function placing(history: History, top: number, range: Reach) {
  const end = endOf(history)
  const span = spanOf(history, range) || range
  return (at: number, value: number) => `${Math.max(0, 100 - ((end - at) / span) * 100).toFixed(1)} ${(100 - (value / top) * 100).toFixed(1)}`
}

/** A line through one figure. It breaks where nothing was read. */
export function linePath(history: History, figure: Figure, top: number, range: Reach): string {
  const place = placing(history, top, range)
  if (range === SPAN) {
    return history.recent.map((point, index) => `${index > 0 && point.at - history.recent[index - 1].at <= APART ? "L" : "M"}${place(point.at, point[figure])}`).join(" ")
  }
  const { minutes } = history
  const joins = (index: number) => index > 0 && index < minutes.length && minutes[index].first - minutes[index - 1].last <= APART
  return minutes
    .map((minute, index) => {
      // The newest reaches the edge, which is now.
      const at = place(index === minutes.length - 1 ? minute.last : minute.at, minute[figure])
      // One with nothing beside it is a dot.
      return joins(index) ? `L${at}` : joins(index + 1) ? `M${at}` : `M${at} h0.1`
    })
    .join(" ")
}

/** A flat line over each time nobody looked. */
export function awayPath(history: History, figure: Figure, top: number, range: Reach): string {
  if (figure === "memory") return ""
  const place = placing(history, top, range)
  return awayIn(history, range)
    .map((away) => `M${place(away.from, away[figure])} L${place(away.to, away[figure])}`)
    .join(" ")
}
