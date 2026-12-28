import { expect, test } from "bun:test"
import type { Process } from "@/ipc/bindings"
import type { UsageRow } from "../monitor"
import { branched, BY_CPU, clicked, descends, held, listed, type Order, type Shown } from "./tree"

const row = (name: string, pid: number, parent: number, cpu = 0, memory = 0): UsageRow => ({ key: name, name, cpu, memory, process: { pid, parent } as Process })
const names = (rows: Shown[]) => rows.map((row) => `${">".repeat(row.depth)}${row.name}${row.gone ? "†" : ""}`).join(" ")

const rows = [row("init", 1, 0, 1, 10), row("web", 2, 1, 2, 30), row("worker", 3, 2, 9, 5), row("db", 4, 1, 5, 20)]

test("a click sorts by a column and a second one turns it round", () => {
  const byName = clicked(BY_CPU, "name")
  expect([byName, clicked(byName, "name"), descends(byName), descends(BY_CPU)]).toEqual([{ by: "name", reversed: false }, { by: "name", reversed: true }, false, true])
  const sorted = (order: Order) => names(listed(rows, order, "", { user: ({ name }) => (name === "db" ? "ada" : "zoe") }))
  expect(sorted(BY_CPU)).toBe("worker db web init")
  expect(sorted({ by: "memory", reversed: true })).toBe("worker init db web")
  expect(sorted(byName)).toBe("db init web worker")
  expect(sorted({ by: "pid", reversed: false })).toBe("init web worker db")
  expect(sorted({ by: "user", reversed: false })).toBe("db worker web init")
  const some = { user: ({ name }: UsageRow) => ({ db: "ada", web: "zoe" })[name] ?? "" }
  expect(names(listed(rows, { by: "user", reversed: false }, "", some))).toBe("db web worker init")
  expect(names(listed(rows, { by: "user", reversed: true }, "", some))).toBe("web db worker init")
})

test("the filter looks through names, numbers and what else a row shows", () => {
  expect(names(listed(rows, BY_CPU, "WEB"))).toBe("web")
  expect(names(listed(rows, BY_CPU, "4"))).toBe("db")
  expect(names(listed(rows, BY_CPU, "forest", { more: ({ name }) => (name === "web" ? ["Forest"] : []) }))).toBe("web")
})

test("the tree sorts among siblings, and a closed branch shows the sum of what is in it", () => {
  expect(names(branched(rows, BY_CPU, "", new Set()))).toBe("init >db >web >>worker")
  const shut = branched(rows, BY_CPU, "", new Set(["web"]))
  expect(names(shut)).toBe("init >web >db")
  expect(shut[1]).toMatchObject({ cpu: 11, memory: 35, open: false })
})

test("searching keeps what is above a match, also where it was closed", () => {
  expect(names(branched(rows, BY_CPU, "worker", new Set(["web"])))).toBe("init >web >>worker")
})

test("parents that run in a circle are shown once each", () => {
  const circle = [row("a", 5, 6), row("b", 6, 5), row("self", 7, 7)]
  expect(branched(circle, BY_CPU, "", new Set()).map(({ name }) => name).sort()).toEqual(["a", "b", "self"])
})

test("rows in use keep their places, also those that have ended", () => {
  const last = listed(rows, BY_CPU, "")
  const now = [rows[0], rows[1], { ...rows[2], cpu: 0 }, row("new", 9, 1, 50)]
  const fresh = listed(now, BY_CPU, "")
  expect(names(held(last, fresh, new Set(now.map(({ key }) => key)), null))).toBe("worker db† web init new")
})

test("a branch that is opened in rows in use shows below its parent", () => {
  const running = new Set(rows.map(({ key }) => key))
  const shut = branched(rows, BY_CPU, "", new Set(["web"]))
  const opened = branched(rows, BY_CPU, "", new Set())
  expect(names(held(shut, opened, running, "web"))).toBe("init >web >>worker >db")
  expect(names(held(opened, shut, running, null))).toBe("init >db >web")
})

test("thousands of processes are arranged quickly", () => {
  const many = Array.from({ length: 20_000 }, (_, index) => row(`p${index}`, index + 1, Math.floor(index / 3), index % 7, index))
  const began = performance.now()
  expect(branched(many, BY_CPU, "", new Set())).toHaveLength(20_000)
  expect(performance.now() - began).toBeLessThan(2000)
})
