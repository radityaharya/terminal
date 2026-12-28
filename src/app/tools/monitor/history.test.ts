import { expect, test } from "bun:test"
import type { SystemSample } from "@/ipc/bindings"
import { agoOf, awayPath, type History, HOUR, linePath, remember, SPAN, spanOf, valuesIn } from "./history"

const sample = (cpu: number, away: SystemSample["away"] = null) => ({ cpu, memory: { used: 1, total: 4 }, received: 2, sent: 3, diskRead: 4, diskWritten: 5, away }) as SystemSample
const none: History = { recent: [], minutes: [], away: [] }
const read = (times: number[], from = none, cpu = 1) => times.reduce((history, at) => remember(history, sample(cpu), at), from)
const every = (from: number, to: number, step = 2000) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step)

test("every reading is kept for two minutes, and one value a minute for an hour", () => {
  const history = read(every(0, HOUR + 180_000))
  expect([history.recent[0].at, history.recent.at(-1)?.at]).toEqual([HOUR + 60_000, HOUR + 180_000])
  expect(history.recent[0]).toMatchObject({ cpu: 1, memory: 25, network: 5, disk: 9 })
  expect(history.minutes.length).toBeLessThanOrEqual(61)
  expect(history.minutes[0].last).toBeGreaterThan(180_000)
  // A clock that was set back starts again.
  expect(remember(history, sample(1), 5).recent).toHaveLength(1)
})

test("a minute holds the mean, and a pause within it starts another", () => {
  let history = remember(remember(none, sample(10), 0), sample(30), 2000)
  history = remember(history, sample(50), 30_000)
  expect(history.minutes.map(({ cpu, count }) => [cpu, count])).toEqual([[20, 2], [50, 1]])
})

test("a line is placed by time and breaks where nothing was read", () => {
  const history = remember(read([0], none, 0), sample(100), 114_000)
  expect(linePath(remember(history, sample(50), 120_000), "cpu", 100, SPAN)).toBe("M0.0 100.0 M95.0 0.0 L100.0 50.0")
  // Less than two minutes of readings fill the chart too.
  expect(linePath(remember(read([0], none, 0), sample(100), 2000), "cpu", 100, SPAN)).toBe("M0.0 100.0 L100.0 0.0")
  // In the hour, what stands alone is a dot.
  expect(linePath(read([0, HOUR / 2], none, 100), "cpu", 100, HOUR)).toBe("M50.0 0.0 h0.1 M100.0 0.0 h0.1")
  expect([agoOf(2000), agoOf(63_000), agoOf(HOUR), agoOf(0)]).toEqual(["2 s ago", "1 min ago", "60 min ago", ""])
  expect(linePath(none, "cpu", 100, SPAN)).toBe("")
})

test("the average while nobody looked is a line of its own, and memory has none", () => {
  const history = remember(read([0, 2000]), sample(1, { seconds: 58, cpu: 40, network: 700, disk: 0 }), 60_000)
  expect(spanOf(history, SPAN)).toBe(60_000)
  expect(awayPath(history, "cpu", 100, SPAN)).toBe("M3.3 60.0 L100.0 60.0")
  expect(awayPath(history, "memory", 100, SPAN)).toBe("")
  expect(valuesIn(history, "network", SPAN)).toContain(700)
  // What was read is not joined over it.
  expect(linePath(history, "cpu", 100, SPAN).match(/M/g)).toHaveLength(2)
})

test("an average that covers readings already drawn is left out", () => {
  const history = remember(read(every(0, 20_000)), sample(1, { seconds: 100, cpu: 40, network: 0, disk: 0 }), 40_000)
  expect(history.away).toEqual([])
})
