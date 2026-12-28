import { expect, test } from "bun:test"
import { type Drawer, drawing } from "./draw"

/** A worker that finishes everything but what is called "endless". */
function workers() {
  const made = { started: 0, stopped: 0 }
  const start = (): Drawer => {
    made.started++
    let over = false
    const worker: Drawer = {
      onmessage: null,
      onerror: null,
      terminate: () => {
        over = true
        made.stopped++
      },
      postMessage: ({ source }: { source: string }) => {
        const say = (data: unknown) => void (!over && worker.onmessage?.call(worker as Worker, { data } as MessageEvent))
        queueMicrotask(() => {
          say("drawing")
          if (source !== "endless") say("done")
        })
      },
    }
    return worker
  }
  return { made, start }
}

test("a diagram that takes too long is given up, and the ones after it are still drawn", async () => {
  const { made, start } = workers()
  const draw = drawing(start, 20)
  const signal = new AbortController().signal
  const answers = await Promise.all(["one", "endless", "two"].map((source) => draw({ source, options: {} }, signal)))
  expect(answers).toEqual(["done", "slow", "done"])
  expect(made).toEqual({ started: 2, stopped: 1 })
})

test("one that is no longer wanted doesn't hold up the next", async () => {
  const { made, start } = workers()
  const draw = drawing(start, 60_000)
  const gone = new AbortController()
  void draw({ source: "endless", options: {} }, gone.signal)
  const after = draw({ source: "two", options: {} }, new AbortController().signal)
  gone.abort()
  expect(await after).toBe("done")
  expect(made).toEqual({ started: 2, stopped: 1 })
})
