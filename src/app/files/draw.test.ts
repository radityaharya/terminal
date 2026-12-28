import { expect, test } from "bun:test"
import { type Drawer, drawing, leaveRoom, MOST_DRAWN, takeRoom } from "./draw"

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
          if (source !== "endless") say({ svg: source })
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
  expect(answers).toEqual([{ svg: "one" }, "slow", { svg: "two" }])
  expect(made).toEqual({ started: 2, stopped: 1 })
})

test("one that is no longer wanted doesn't hold up the next", async () => {
  const { made, start } = workers()
  const draw = drawing(start, 60_000)
  const gone = new AbortController()
  void draw({ source: "endless", options: {} }, gone.signal)
  const after = draw({ source: "two", options: {} }, new AbortController().signal)
  gone.abort()
  expect(await after).toEqual({ svg: "two" })
  expect(made).toEqual({ started: 2, stopped: 1 })
})

test("the diagrams on the page have only so much room together", () => {
  expect(takeRoom("huge", MOST_DRAWN + 1)).toBe("large")
  expect(["a", "b", "c"].map((id) => takeRoom(id, 1_200_000))).toEqual([null, null, null])
  expect(takeRoom("d", 1_200_000)).toBe("full")
  // Drawn again, one has its own room back.
  expect(takeRoom("a", 1_400_000)).toBeNull()
  leaveRoom("b")
  expect(takeRoom("d", 1_200_000)).toBeNull()
  for (const id of ["a", "c", "d"]) leaveRoom(id)
})
