import { expect, test } from "bun:test"
import type { SwarmNode, SwarmService, SwarmTask } from "@/ipc/bindings"
import { type Manager, overviewRows, pastTask, nodeQuestion, questionFor, stackLeftNote, stackQuestion, storedRows, tailFor, stackServices, swarmRows, taskRows, taskState, timeOf, troubleOf, workerNote } from "./swarm"

const NOW = timeOf("2026-01-02T12:00:00.123456789Z")
const service = (name: string, more: Partial<SwarmService> = {}): SwarmService => ({ id: name, name, stack: null, image: "birch:1", mode: "replicated", wanted: 2, running: 2, ports: [], update: null, parallel: 1, previous: null, ...more })
const task = (id: string, more: Partial<SwarmTask> = {}): SwarmTask => ({ id, service: "api", slot: 1, node: "n1", wanted: "running", state: "running", at: "2026-01-02T11:58:00.5Z", reason: null, ...more })
const node = (id: string, more: Partial<SwarmNode> = {}): SwarmNode => ({ id, name: id, manager: false, leader: false, availability: "active", state: "ready", unreachable: false, address: "", ...more })
const swarm = (more: Partial<Manager>): Manager => ({ type: "manager", now: "", nodes: [], services: [], tasks: [], ...more })

test("a service says whether it is whole, and why not", () => {
  const failed = (id: string, at = "2026-01-02T11:59:00Z") => task(id, { state: "failed", wanted: "shutdown", at })
  const detail = (more: Partial<SwarmService>, tasks: SwarmTask[] = []) => swarmRows(swarm({ services: [service("api", more)], tasks }), "services", "", NOW)[0]
  expect(detail({ ports: ["80:3000", "443:3000"] })).toMatchObject({ detail: "Running · Ports 80, 443", count: "2 of 2", tone: "good" })
  expect(detail({ running: 1 }, [failed("a"), failed("b")])).toMatchObject({ detail: "A task keeps failing", tone: "warn" })
  // What failed long ago is no longer what is wrong.
  expect(detail({ running: 1 }, [failed("a", "2026-01-01T00:00:00Z")]).detail).toBe("Starting")
  expect(detail({ running: 0 }, [task("a", { state: "pending", reason: "no suitable node" })])).toMatchObject({ detail: "A task is waiting", reason: "no suitable node" })
  expect(detail({ running: 0, wanted: 0 })).toMatchObject({ detail: "Scaled to zero", tone: "rest" })
  expect(detail({ update: "rollback_completed" }).detail).toBe("Rolled back")
  expect(detail({ mode: "job", running: 0 })).toMatchObject({ detail: "Job", count: undefined, tone: "good" })
})

test("lists can be filtered, and trouble is summed up", () => {
  const found = swarm({ services: [service("forest_api", { stack: "forest", running: 1 }), service("forest_web", { stack: "forest", image: "oak:2" }), service("proxy")], tasks: [task("a", { service: "forest_api", state: "rejected", at: "2026-01-02T11:00:01Z" })] })
  const names = (rows: { name: string }[]) => rows.map(({ name }) => name)
  expect(names(swarmRows(found, "services", "oak", NOW))).toEqual(["forest_web"])
  expect(names(swarmRows(found, "services", "", NOW, true))).toEqual(["forest_api"])
  expect(swarmRows(found, "stacks", "", NOW)).toMatchObject([{ name: "forest", detail: "2 services · 1 short", tone: "warn" }])
  expect(names(stackServices(found, "forest", NOW))).toEqual(["forest_api", "forest_web"])
  expect(troubleOf(found, NOW)).toBe("1 service is short · 1 task failed in the last hour")
  expect(troubleOf(swarm({ services: [service("proxy")] }), NOW)).toBeNull()
})

test("a node says its part and what keeps it from work", () => {
  const rows = swarmRows(swarm({ nodes: [node("cedar", { manager: true, leader: true }), node("maple", { availability: "drain" }), node("birch", { state: "down" })], tasks: [task("a", { node: "cedar" })] }), "nodes", "", NOW)
  expect(rows.map(({ detail, tone }) => [detail, tone])).toEqual([["Manager, leader · 1 task", "good"], ["Worker · Drained, takes no tasks", "rest"], ["Worker · Down", "warn"]])
})

test("tasks stand by replica, the newest first, with the reason they failed", () => {
  const found = swarm({ services: [service("api")], nodes: [node("n1", { name: "maple" })] })
  const tasks = [task("ten", { slot: 10 }), task("old", { slot: 2, state: "failed", wanted: "shutdown", at: "2026-01-02T11:00:00Z", reason: "port is taken" }), task("new", { slot: 2 }), task("global", { slot: null, node: "" })]
  const rows = taskRows(found, tasks, "service", NOW)
  expect(rows.map(({ key }) => key)).toEqual(["new", "old", "ten", "global"])
  expect(rows[1]).toMatchObject({ name: "api.2", detail: "maple · Failed 1 h ago", reason: "port is taken", tone: "rest" })
  expect(rows[3]).toMatchObject({ name: "api.global", detail: "No node yet · Running for 2 min" })
})

test("ages become times of day when nobody is counting", () => {
  expect(taskState(task("a"), null)).toMatch(/^Running since \d/)
  expect(taskState(task("a", { state: "failed" }), null)).toMatch(/^Failed at \d/)
  expect(taskState(task("a", { at: "" }), NOW)).toBe("Running")
})

test("what stops something is asked, naming the service and the machine", () => {
  expect(questionFor({ type: "scale", replicas: 1 }, service("api"), "web-1")).toBeUndefined()
  expect(questionFor({ type: "scale", replicas: 0 }, service("api"), "web-1")).toMatchObject({ title: "Stop all of api on web-1?", confirm: "Scale to zero" })
  expect(questionFor({ type: "update" }, service("api", { wanted: 4 }), "web-1")?.detail).toBe("Its 4 replicas are replaced, 1 at a time, with the same settings.")
  expect(questionFor({ type: "update" }, service("api", { mode: "global", parallel: 0 }), "web-1")?.detail).toBe("Its tasks are replaced, all at once, with the same settings.")
  expect(questionFor({ type: "rollback" }, service("api", { wanted: 4, previous: { image: "birch:0", wanted: 3 } }), "web-1")?.detail).toBe("Image birch:1 becomes birch:0, and 4 replicas become 3. Its other settings go back too.")
  expect(questionFor({ type: "remove" }, service("api", { wanted: 4 }), "web-1")).toEqual({ title: "Remove api from the swarm of web-1?", detail: "Its 4 replicas are stopped and its settings deleted. Volumes stay.", confirm: "Remove service" })
  expect(questionFor({ type: "remove" }, service("api", { wanted: 0 }), "web-1")?.detail).toBe("Its settings are deleted. Volumes stay.")
  const two = swarm({ nodes: [node("cedar"), node("maple")], services: [service("api"), service("agent", { mode: "global" })], tasks: [task("t1", { node: "maple" }), task("t2", { node: "maple", service: "agent" }), task("t3", { node: "maple", wanted: "shutdown" })] })
  expect(nodeQuestion("drain", node("maple"), two, "web-1")).toMatchObject({ title: "Drain maple, in the swarm of web-1?", detail: "1 task stops there and moves to other nodes where it fits. 1 task of services that run on every node stops and doesn’t move." })
  expect(nodeQuestion("drain", node("cedar"), two, "web-1")?.detail).toBe("Nothing runs there now. It takes no new tasks until it is activated.")
  expect(nodeQuestion("drain", node("maple"), { ...two, nodes: [node("cedar", { availability: "drain" }), node("maple")] }, "web-1")?.detail).toBe("No other node takes tasks, so everything in this swarm stops.")
  expect(nodeQuestion("activate", node("maple"), two, "web-1")).toBeUndefined()
  expect(tailFor(3)).toBe(334)
  expect(tailFor(100)).toBe(50)
})

test("removing a stack says what goes, and what Docker left", () => {
  const part = (name: string) => ({ id: name, name })
  const parts = { services: [part("web"), part("worker")], secrets: [part("key")], configs: [], networks: [part("forest_default")] }
  expect(stackQuestion("forest", parts, "web-1")).toEqual({ title: "Remove the stack forest from the swarm of web-1?", detail: "2 services, 1 secret and 1 network are deleted. Volumes stay.", confirm: "Remove stack" })
  expect(stackLeftNote("forest", parts, [{ kind: "secret", name: "key", reason: "used by other" }])).toBe(
    "Removed 2 services and 1 network of forest. Still there: the secret key (used by other).",
  )
  expect(storedRows([{ id: "s1", name: "forest_key", created: "2026-05-03T12:00:00.123456789Z" }, { id: "s2", name: "other", created: "" }], "forest")).toEqual([{ key: "s1", name: "forest_key", detail: "Created May 3, 2026" }])
})

test("the overview leads to what needs a look, the newest failure first", () => {
  const found = swarm({
    services: [service("api", { running: 1 }), service("web")],
    nodes: [node("cedar"), node("maple", { availability: "drain" })],
    tasks: [task("old", { state: "failed", at: "2026-01-02T11:10:00Z" }), task("new", { state: "rejected", at: "2026-01-02T11:50:00Z" }), task("long ago", { state: "failed", at: "2026-01-01T00:00:00Z" })],
  })
  expect(overviewRows(found, NOW, NOW).map(({ key, opens }) => [key, opens?.type, opens?.id])).toEqual([["maple", "node", "maple"], ["api", "service", "api"], ["new", "service", "api"], ["old", "service", "api"]])
  expect(overviewRows(swarm({ services: [service("web")] }), NOW, NOW)).toEqual([])
})

test("a worker names the managers if Docker does", () => {
  expect(workerNote("web-1", ["10.0.0.1", "10.0.0.2"])).toBe("web-1 is a worker, so it can’t show its swarm. A manager can: 10.0.0.1, 10.0.0.2.")
  expect(workerNote("this computer", [])).toBe("This computer is a worker, so it can’t show its swarm.")
})

test("a task's log says when its lines are only old ones", () => {
  const task = (id: string, wanted: string) => ({ id, wanted }) as SwarmTask
  const row = (key: string, name: string) => ({ key, name }) as ReturnType<typeof overviewRows>[number]
  const rows = [row("old", "api.2"), row("new", "api.2"), row("other", "api.1")]
  const chosen = { id: "old", name: "api.2" }
  expect(pastTask([task("old", "running")], rows, chosen)).toBeNull()
  expect(pastTask([task("old", "ready")], rows, chosen)).toBeNull()
  expect(pastTask([task("old", "shutdown"), task("new", "running"), task("other", "running")], rows, chosen)).toEqual({ said: "api.2 was replaced. These are the old task’s lines.", next: "new" })
  expect(pastTask([task("old", "shutdown"), task("other", "running")], rows, chosen)).toEqual({ said: "api.2 has stopped.", next: null })
  expect(pastTask([task("new", "running")], rows.slice(1), chosen)?.next).toBe("new")
  expect(pastTask([], [], chosen)?.next).toBeNull()
})
