import type { Asked, Tried } from "./diagram.worker"

/** How long one diagram may take before it is given up. */
export const DRAW_TIME = 2000

/**
 * How long the drawings of one diagram, and of all that are on the page together, may be. Putting
 * them on the page holds up everything else, about a second for each 4 million characters.
 */
export const MOST_DRAWN = 1_500_000
export const MOST_DRAWN_TOGETHER = 4_000_000

const drawn = new Map<string, number>()

/** Whether there is room on the page for a drawing of this size, which `id` then holds. */
export function takeRoom(id: string, size: number): "large" | "full" | null {
  drawn.delete(id)
  if (size > MOST_DRAWN) return "large"
  if ([...drawn.values()].reduce((all, one) => all + one, size) > MOST_DRAWN_TOGETHER) return "full"
  drawn.set(id, size)
  return null
}

export const leaveRoom = (id: string) => void drawn.delete(id)

export type Outcome = { size: number } | "slow" | "unloaded"
type Waiting = Asked & { signal: AbortSignal; end: (outcome: Outcome) => void }

/** What `Worker` gives, as far as it is used. */
export type Drawer = Pick<Worker, "postMessage" | "terminate" | "onmessage" | "onerror">

/**
 * Diagrams are tried one after another by one worker, so that a document full of them doesn't
 * start as many. One that takes too long takes its worker with it.
 */
export function drawing(start: () => Drawer, time = DRAW_TIME) {
  const waiting: Waiting[] = []
  let worker: Drawer | null = null
  let busy = false

  const next = () => {
    if (busy) return
    const job = waiting.shift()
    if (!job) return
    if (job.signal.aborted) return next()
    busy = true
    worker ??= start()
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (outcome: Outcome, keep: boolean) => {
      clearTimeout(timer)
      job.signal.removeEventListener("abort", abandon)
      if (!keep) {
        worker?.terminate()
        worker = null
      }
      busy = false
      job.end(outcome)
      next()
    }
    // No one wants it any more, and it may be the one that never ends.
    const abandon = () => finish("slow", false)
    job.signal.addEventListener("abort", abandon)
    worker.onmessage = ({ data }: MessageEvent<Tried>) => {
      if (data === "drawing") timer = setTimeout(() => finish("slow", false), time)
      else finish(data, data !== "unloaded")
    }
    worker.onerror = () => finish("unloaded", false)
    worker.postMessage({ source: job.source, options: job.options } satisfies Asked)
  }

  return (asked: Asked, signal: AbortSignal) =>
    new Promise<Outcome>((end) => {
      waiting.push({ ...asked, signal, end })
      next()
    })
}

export const tryDrawing = drawing(() => new Worker(new URL("./diagram.worker.ts", import.meta.url), { type: "module" }))
