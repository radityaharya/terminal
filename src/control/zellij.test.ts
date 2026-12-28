import { expect, test } from "bun:test"
import type { ZellijAction, ZellijOutcome, ZellijState, ZellijTab } from "@/ipc/bindings"
import { createAppStore, type Pane, type Question } from "./store"
import { attachedIn, busyWith, freeName, HERE_KEY, keyOfPane, leftText, nameProblem, shownName, sitesOf, useOf, Zellij } from "./zellij"

const session = (name: string, ended = false) => ({ name, ended, clients: ended ? null : 0, age: "2s" })
const state = (saves: boolean, ...sessions: ZellijState["sessions"]): ZellijState => ({ program: "/opt/zellij", version: saves ? "0.46.2" : "0.41.2", tooOld: false, saves, focuses: saves, sessions })
const pane = (machine: string, server: string, running = true) => ({ machine, server, state: running ? "running" : "ended" }) as Pane

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

function open(machines: Record<string, ZellijState | null | Error>, outcomes: ZellijOutcome[] = []) {
  const app = createAppStore()
  const asked: Omit<Question, "answer">[] = []
  const acted: [string | null, string, ZellijAction][] = []
  const fake = { machines, outcomes, answers: [] as boolean[], looked: [] as string[], timers: new Map<() => void, number>(), fail: "" }
  const backend = {
      zellijState: async (machine: string | null) => {
        fake.looked.push(machine ?? HERE_KEY)
        const found = fake.machines[machine ?? HERE_KEY]
        if (found instanceof Error) throw found.message
        return found
      },
      zellijDetail: async (_machine: string | null, _program: string, _name: string): Promise<ZellijTab[] | null> => null,
      zellijAct: async (machine: string | null, _: string, name: string, action: ZellijAction): Promise<ZellijOutcome> => {
        acted.push([machine, name, action])
        if (fake.fail) throw fake.fail
        return fake.outcomes.shift() ?? { type: "done", kept: true }
      },
  }
  const notices: string[] = []
  const zellij = new Zellij({
    notify: (message) => void notices.push(message),
    app,
    backend,
    ask: async (question) => {
      asked.push(question)
      return fake.answers.shift() ?? true
    },
    later: (run, time) => {
      fake.timers.set(run, time)
      return () => fake.timers.delete(run)
    },
  })
  const connect = (...panes: Pane[]) => app.setState({ panes: Object.fromEntries(panes.map((pane, index) => [String(index), pane])) })
  const group = (key: string) => zellij.store.getState().groups.find((group) => group.key === key)
  return { app, zellij, notices, fake, backend, asked, acted, connect, group }
}

test("two connections to one server are one machine", () => {
  const login = { profile: "cedar", way: "w" }
  const panes = { a: pane("server-2", "cedar"), b: pane("server-3", "cedar"), c: pane("server-4", "birch", false), d: pane("server-5", "ash") }
  const sites = sitesOf({ panes, logins: { "server-2": login, "server-3": login }, pin: null })
  expect(sites.map((site) => [site.name, site.machine])).toEqual([["This computer", null], ["ash", "server-5"], ["cedar", "server-2"]])
})

test("where Zellij isn't, nothing is kept and the app isn't told of it", async () => {
  const { app, zellij, fake, connect, group } = open({ [HERE_KEY]: null, "server-1": null })
  zellij.follow()
  connect(pane("server-1", "cedar"))
  await settled()
  expect(app.getState().zellijFound).toBe(false)
  expect(fake.looked).toEqual([HERE_KEY, "server-1"])
  connect()
  expect(group("server-1")).toBeUndefined()
  expect(fake.timers.size).toBe(0)
})

test("a lost server keeps its list, and is read again when it is back", async () => {
  const cedar = state(true, session("forest"))
  const login = { profile: "cedar", way: "w" }
  const key = JSON.stringify(["cedar", "w"])
  const { app, zellij, fake, connect, group } = open({ [HERE_KEY]: null, "server-1": cedar, "server-2": cedar })
  app.setState({ logins: { "server-1": login, "server-2": login } })
  zellij.follow()
  connect(pane("server-1", "cedar"))
  await settled()
  expect(app.getState().zellijFound).toBe(true)
  connect(pane("server-1", "cedar", false))
  expect([group(key)?.lost, group(key)?.state]).toEqual([true, cedar])
  fake.looked.length = 0
  zellij.lookAll()
  await settled()
  expect(fake.looked).toEqual([])
  connect(pane("server-2", "cedar"))
  await settled()
  expect([group(key)?.lost, group(key)?.machine, fake.looked]).toEqual([false, "server-2", ["server-2"]])
})

test("it looks again only while the view is open, and less often after a failure", async () => {
  const { zellij, fake } = open({ [HERE_KEY]: state(true) })
  zellij.follow()
  await settled()
  expect(fake.timers.size).toBe(0)
  const close = zellij.watch()
  await settled()
  expect([...fake.timers.values()]).toEqual([10_000])
  fake.machines[HERE_KEY] = new Error("no answer")
  for (const wait of [2000, 4000]) {
    zellij.lookAll()
    await settled()
    expect([...fake.timers.values()]).toEqual([wait])
  }
  close()
  expect(fake.timers.size).toBe(0)
})

test("ending asks first, names the machine, and saves before it ends", async () => {
  const { zellij, fake, asked, acted, connect } = open({ [HERE_KEY]: null, "server-1": state(true, session("forest")) })
  zellij.follow()
  connect(pane("server-1", "cedar"))
  await settled()
  fake.answers = [false]
  expect((await zellij.end("server-1", "forest")).ok).toBe(false)
  expect(asked[0].title).toBe("End “forest” on cedar?")
  expect(acted).toEqual([])
  expect((await zellij.end("server-1", "forest")).ok).toBe(true)
  expect(acted).toEqual([["server-1", "forest", { type: "end", save: true }]])
})

test("when saving fails, nothing is ended until the user says so", async () => {
  const { zellij, fake, asked, acted, notices } = open({ [HERE_KEY]: state(true, session("forest")) })
  zellij.follow()
  await settled()
  fake.outcomes = [{ type: "unsaved", reason: "No room." }]
  fake.answers = [true, false]
  expect((await zellij.end(HERE_KEY, "forest")).ok).toBe(false)
  expect(asked[1].title).toBe("Couldn’t save “forest” on this computer. End it anyway?")
  expect(acted).toHaveLength(1)
  fake.outcomes = [{ type: "unsaved", reason: "No room." }, { type: "done", kept: false }]
  expect((await zellij.end(HERE_KEY, "forest")).ok).toBe(true)
  expect(acted.at(-1)?.[2]).toEqual({ type: "end", save: false })
  expect(notices).toEqual(["“forest” on this computer is gone: Zellij hadn’t saved it, so it can’t be brought back."])
})

test("one that can't save at once isn't asked to", async () => {
  const { zellij, asked, acted } = open({ [HERE_KEY]: state(false, session("forest")) })
  zellij.follow()
  await settled()
  await zellij.end(HERE_KEY, "forest")
  expect(asked[0].detail).toContain("may not be able to bring it back")
  expect(acted[0][2]).toEqual({ type: "end", save: false })
})

test("a connection that breaks during an action is not said to have failed or worked", async () => {
  const { zellij, fake, connect, app } = open({ [HERE_KEY]: null, "server-1": state(true, session("old", true)) })
  zellij.follow()
  connect(pane("server-1", "cedar"))
  await settled()
  fake.fail = "closed"
  app.setState({ pin: null })
  const asked = zellij.delete("server-1", "old")
  connect()
  expect(await asked).toEqual({ ok: false, error: { code: "failed", message: "The connection broke off. “old” may or may not have been deleted." } })
})

test("tabs are read only for what the view shows, while it is watched", async () => {
  const { zellij, backend } = open({ [HERE_KEY]: state(true, session("forest"), session("old", true), session("meadow")) })
  const asked: string[] = []
  backend.zellijDetail = async (_machine, _program, name) => (asked.push(name), [{ id: 0, name: "Tab #1", active: true, panes: [] }])
  zellij.follow()
  await settled()
  const stop = zellij.watch()
  await settled()
  expect(asked).toEqual([])
  zellij.want([busyWith(HERE_KEY, "forest"), busyWith(HERE_KEY, "old")])
  await settled()
  // An ended one has none to read, and one that isn't open isn't asked.
  expect(asked).toEqual(["forest"])
  await zellij.look(HERE_KEY)
  expect(asked).toEqual(["forest", "forest"])
  stop()
  await zellij.look(HERE_KEY)
  expect(asked.length).toBe(2)
})

test("no timer is left once nobody looks", async () => {
  const { zellij, fake } = open({ [HERE_KEY]: state(true, session("forest")) })
  zellij.follow()
  await settled()
  zellij.changed(HERE_KEY)
  expect(fake.timers.size).toBe(0)
  const stop = zellij.watch()
  await settled()
  zellij.changed(HERE_KEY)
  expect(fake.timers.size).toBeGreaterThan(0)
  stop()
  expect(fake.timers.size).toBe(0)
})

test("what is said below a pane fits how its session was left", () => {
  const left = (code: number, server: string | null = "cedar", renamed = false) =>
    leftText({ zellij: { program: "z", name: "forest", create: false, revive: false, renamed }, server, exit: { code, signal: null }, error: null })
  expect(left(255)).toEqual({ text: "The connection to cedar was lost. “forest” may still be running there.", button: "Reconnect" })
  expect(left(0)).toEqual({ text: "Detached from “forest” on cedar. It is still running.", button: "Attach" })
  expect(left(6, null)).toEqual({ text: "“forest” on this computer has ended.", button: "Bring back" })
  expect(left(7)).toEqual({ text: "“forest” on cedar has ended.", button: null })
  expect(left(7, "cedar", true)).toEqual({ text: "Left “forest” on cedar.", button: "Attach" })
  const closed = (closed: "ended" | "deleted") => leftText({ zellij: { program: "z", name: "forest", create: false, revive: false, closed }, server: null, exit: { code: 7, signal: null }, error: null }).button
  expect([closed("ended"), closed("deleted")]).toEqual(["Bring back", null])
  expect(left(3)).toEqual({ text: "“forest” isn’t on cedar any more.", button: "Start it anew" })
  expect(left(1).text).toBe("Zellij ended with code 1.")
})

test("a pane is known by the server and session it is on", () => {
  const on = (id: string, server: string | null, state = "running") =>
    ({ id, server, profile: server, way: server && "w", state, zellij: { program: "z", name: "forest", create: false, revive: false } }) as unknown as Pane
  const panes = { a: on("a", null, "ended"), b: on("b", "cedar"), c: on("c", "birch") }
  expect(attachedIn(panes, keyOfPane(panes.c), "forest")).toBe("c")
  expect(attachedIn(panes, HERE_KEY, "forest")).toBeUndefined()
  expect(freeName(["session-1", "session-3"])).toBe("session-2")
})

test("names that can't be used are told apart", () => {
  expect([useOf("a b"), useOf("-a"), useOf("a\nb"), useOf("..")]).toEqual(["all", "rename", "none", "none"])
  expect(shownName("a\nb\u001b")).toBe("a␤b␤")
  expect(nameProblem("forest", ["forest"], "on cedar")).toBe("There is already a session called “forest” on cedar.")
  for (const name of ["", "a/b", ".", "-a", "a\tb"]) expect(nameProblem(name, [], "on cedar")).not.toBeNull()
  expect(nameProblem("اسم ما", [], "on cedar")).toBeNull()
})
