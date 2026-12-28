import { expect, test } from "bun:test"
import type { Service } from "@/ipc/bindings"
import { arrangeServices, detailRows, joinLog, LEFT_OUT, serviceKey, shortName } from "./services"

const service = (name: string, state: Service["state"], user = false): Service => ({ name: `${name}.service`, state, user, description: `The ${name}` })
const all = [service("web", "running"), service("old", "stopped"), service("db", "failed"), service("sync", "starting", true)]
const names = (services: Service[]) => services.map(({ name }) => shortName(name)).join(" ")

test("failed services come first, and the filter reads names and descriptions", () => {
  expect(names(arrangeServices(all, "", null))).toBe("db sync web old")
  expect(names(arrangeServices(all, "the WEB", null))).toBe("web")
})

test("services in use keep their places", () => {
  const before = arrangeServices(all, "", null).map(serviceKey)
  const now = [...all.map((one) => ({ ...one, state: "failed" as const })), service("new", "failed")]
  expect(names(arrangeServices(now, "", before))).toBe("db sync web old new")
})

test("new lines of a log go below, and a cut is said where it is", () => {
  const first = joinLog(null, { log: ["a", "b"], cursor: "c1", cut: false, denied: true })
  expect(joinLog(first, { log: [], cursor: null, cut: false, denied: false })).toEqual(first)
  const unmarked = { log: ["a", "b"], cursor: null, cut: false, denied: false }
  expect(joinLog(joinLog(null, unmarked), unmarked).lines).toEqual([{ text: "a" }, { text: "b" }])
  const next = joinLog(first, { log: ["c"], cursor: "c2", cut: true, denied: false })
  expect(next.lines.map(({ text }) => text)).toEqual(["a", "b", LEFT_OUT, "c"])
  expect([next.cursor, next.denied, joinLog(next, { log: Array(600).fill("x"), cursor: "c3", cut: false, denied: false }).lines.length]).toEqual(["c2", true, 500])
})

test("details that say nothing are left out", () => {
  const rows = (values: Record<string, string>) => detailRows(Object.entries(values).map(([name, value]) => ({ name, value })), (bytes) => `${bytes} B`)
  expect(rows({ MainPID: "0", NRestarts: "0", Result: "success", MemoryCurrent: "[not set]", ActiveState: "active" })).toEqual([])
  expect(rows({ MemoryCurrent: "18446744073709551615" })).toEqual([])
  expect(rows({ NRestarts: "3", MemoryCurrent: "512", SubState: "dead" })).toEqual([
    { label: "State", value: "dead" },
    { label: "Memory", value: "512 B" },
    { label: "Restarted", value: "3 times" },
  ])
})
