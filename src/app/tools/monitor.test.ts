import { expect, test } from "bun:test"
import { arrange, containerRows, fullest, isFull, isSwapping, memoryParts, percent, topOf, type UsageRow, upFor, usedOf } from "./monitor"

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

test("a scale ends at a round number above everything", () => {
  expect([topOf([], 100), topOf([120, 30], 100), topOf([201], 100), topOf([5001], 100), topOf([5000], 100)]).toEqual([100, 200, 500, 10_000, 5000])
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

test("the filter also looks through what a row shows besides its name", () => {
  const rows = ["maple", "birch"].map((name) => ({ key: name, name, cpu: 0, memory: 0 }))
  expect(arrange(rows, "cpu", "forest", null, ({ key }) => (key === "birch" ? ["Forest", "/usr/bin/birch --slot 1"] : [])).map(({ key }) => key)).toEqual(["birch"])
  expect(arrange(rows, "cpu", "slot", null)).toEqual([])
})

test("small shares keep a decimal", () => {
  expect([percent(0), percent(0.44), percent(9.96), percent(63.4)]).toEqual(["0%", "0.4%", "10%", "63%"])
})

test("memory is what is used, cache and free, and never less than nothing", () => {
  expect(memoryParts({ memory: { used: 5, total: 14 }, memoryFree: 2 })).toEqual({ used: 5, cache: 7, free: 2 })
  expect(memoryParts({ memory: { used: 13, total: 14 }, memoryFree: 9 })).toEqual({ used: 13, cache: 0, free: 1 })
  expect(memoryParts({ memory: { used: 0, total: 0 }, memoryFree: 0 })).toBeNull()
})

test("the time since the start is said in one unit", () => {
  expect([upFor(20), upFor(60), upFor(7199), upFor(86_400), upFor(3_600_000)]).toEqual(["0 minutes", "1 minute", "1 hour", "1 day", "41 days"])
})
