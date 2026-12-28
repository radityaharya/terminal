import { expect, test } from "bun:test"
import type { SystemSample } from "@/ipc/bindings"
import { arrange, containerRows, fullest, isFull, isSwapping, KEPT, linePath, noHistory, percent, remember, type UsageRow, usedOf } from "./monitor"

const row = (key: string, cpu: number, memory: number): UsageRow => ({ key, name: key, cpu, memory })

test("a unit that both sizes share is written once", () => {
  expect(usedOf({ used: 19e9, total: 34e9 })).toBe("19 of 34 GB")
  expect(usedOf({ used: 429e6, total: 34e9 })).toBe("429 MB of 34 GB")
})

test("a nearly full disk and a heavily used swap are warnings, a missing one is not", () => {
  expect([isFull({ used: 89, total: 100 }), isFull({ used: 90, total: 100 }), isFull({ used: 0, total: 0 })]).toEqual([false, true, false])
  expect([isSwapping({ used: 1, total: 8 }), isSwapping({ used: 6, total: 8 }), isSwapping({ used: 0, total: 0 })]).toEqual([false, true, false])
})

test("in little room only nearly full disks are named, or else the fullest", () => {
  const disks = (...used: number[]) => used.map((used) => ({ mount: `/${used}`, space: { used, total: 100 } }))
  const named = (few: boolean, ...used: number[]) => fullest(disks(...used), few).map(({ mount }) => mount).join(" ")
  expect(named(true, 10, 60, 30)).toBe("/60")
  expect(named(true, 91, 60, 95)).toBe("/95 /91")
  expect(named(false, 10, 60, 30)).toBe("/60 /30 /10")
  expect(named(true)).toBe("")
})

test("history keeps the newest samples only", () => {
  const sample = { cpu: 1, memory: { used: 1, total: 4 }, received: 2, sent: 3, diskRead: 4, diskWritten: 5 } as SystemSample
  let history = noHistory
  for (let n = 0; n < KEPT + 5; n++) history = remember(history, { ...sample, cpu: n })
  expect([history.cpu.length, history.cpu[0], history.cpu.at(-1)]).toEqual([KEPT, 5, KEPT + 4])
  expect([history.memory[0], history.network[0], history.disk[0]]).toEqual([25, 5, 9])
})

test("a line ends at the right edge and never leaves its box", () => {
  expect(linePath([0, 100], 100, 59, 10)).toBe("M58.0 10.0 L59.0 0.0")
  expect(linePath([200], 100, 59, 10)).toBe("M59.0 0.0")
  expect(linePath([], 100, 59, 10)).toBe("")
})

test("a container's share comes from two looks, and a restart counts as none", () => {
  const usage = (cpuTime: number, at: number) => [{ id: "a", name: "web", cpuTime, at, memory: 7 }]
  // One core busy for one of two seconds, out of four cores.
  expect(containerRows(usage(3e9, 3000), usage(2e9, 1000), 4)[0].cpu).toBe(12.5)
  expect(containerRows(usage(1e9, 3000), usage(2e9, 1000), 4)[0].cpu).toBe(0)
  expect(containerRows(usage(1e9, 3000), [], 4)[0].cpu).toBe(0)
})

test("the busiest come first, unless rows have to hold still", () => {
  const rows = [row("a", 1, 9), row("b", 5, 1), row("c", 1, 10)]
  const keys = (sorted: UsageRow[]) => sorted.map(({ key }) => key).join("")
  expect(keys(arrange(rows, "cpu", "", null))).toBe("bca")
  expect(keys(arrange(rows, "memory", "", null))).toBe("cab")
  expect(keys(arrange(rows, "cpu", "", ["a", "c"]))).toBe("acb")
  expect(keys(arrange(rows, "cpu", "B", null))).toBe("b")
})

test("small shares keep a decimal", () => {
  expect([percent(0), percent(0.44), percent(9.96), percent(63.4)]).toEqual(["0%", "0.4%", "10%", "63%"])
})
