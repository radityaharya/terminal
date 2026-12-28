import { expect, test } from "bun:test"
import { OPENCODE } from "./agents"
import { type AgentEvents, AgentSession, fieldsOf, type Keeper, type Panes, type Processes, type StartAgent } from "./session"

type Message = { id?: number | string; method?: string; params?: any; result?: any }

/** An agent that answers the start by itself; a prompt waits for the test. */
function fake({ version = "2.6.7", fails, keeper, server = null, processes = null, panes = null }: { panes?: Panes | null; version?: string; fails?: object; keeper?: Keeper; server?: string | null; processes?: Processes | null } = {}) {
  const got: Message[] = []
  let events: AgentEvents
  let closed = 0
  const say = (message: object) => events.line(JSON.stringify(message))
  const update = (update: object) => say({ method: "session/update", params: { update } })
  const start: StartAgent = async (_agent, _folder, to) => {
    events = to
    const send = async (line: string) => {
      const message: Message = JSON.parse(line)
      got.push(message)
      const { id, method } = message
      if (method === "initialize") say({ id, result: { agentInfo: { version } } })
      else if (method === "session/new") say(fails ? { id, error: fails } : { id, result: { sessionId: "s", configOptions: [] } })
      else if (method === "session/list") say({ id, result: { sessions: [{ sessionId: "old", title: "Before", updatedAt: "" }] } })
      else if (method === "session/resume") say({ id, result: {} })
    }
    return { send, close: () => void closed++, program: "/bin/agent" }
  }
  const session = new AgentSession(OPENCODE, "/project", start, "1", keeper, server, processes, panes)
  const prompted = () => got.findLast((message) => message.method === "session/prompt")!.id
  return { session, got, say, update, prompted, exit: (said: string, lost = false) => events.exit(said, lost), closed: () => closed, state: () => session.store.getState() }
}

const settled = () => new Promise((resolve) => setTimeout(resolve))

test("a reply and a tool call become items, in the order they came", async () => {
  const { session, say, update, prompted, state } = fake()
  await session.open()
  await settled()
  expect(state()).toMatchObject({ phase: "ready", earlier: [{ session: "old" }] })
  const sent = session.send("look\nat it")
  expect(await session.send("again")).toBe(false)
  update({ sessionUpdate: "agent_message_chunk", messageId: "m", content: { type: "text", text: "I'll " } })
  update({ sessionUpdate: "agent_message_chunk", messageId: "m", content: { type: "text", text: "look." } })
  update({ sessionUpdate: "tool_call", toolCallId: "c", title: "bash", kind: "execute", status: "pending" })
  update({ sessionUpdate: "tool_call_update", toolCallId: "c", status: "completed", rawInput: { command: "false" }, rawOutput: { metadata: { exit: 1 } } })
  say({ id: prompted(), result: { stopReason: "end_turn" } })
  await sent
  expect(state().items).toMatchObject([
    { type: "user", text: "look\nat it" },
    { type: "reply", text: "I'll look." },
    { type: "tool", title: "bash", status: "completed", exit: 1, input: { command: "false" } },
  ])
  expect(state()).toMatchObject({ running: false, title: "look", earlier: [] })
})

test("a request waits for the user, and only the user's choice answers it", async () => {
  const { session, got, say, prompted, state } = fake()
  await session.open()
  const sent = session.send("do it")
  say({ id: "p", method: "session/request_permission", params: { toolCall: { toolCallId: "c", title: "rm" }, options: [{ optionId: "once", name: "Allow once", kind: "allow_once" }] } })
  await settled()
  const [request] = state().requests
  expect(request).toMatchObject({ type: "permission", tool: { title: "rm" }, options: [{ id: "once" }] })
  expect(got.filter((message) => message.id === "p")).toEqual([])
  session.choose(request.id, "once")
  await settled()
  expect(got.find((message) => message.id === "p")?.result).toEqual({ outcome: { outcome: "selected", optionId: "once" } })
  say({ id: prompted(), result: { stopReason: "end_turn" } })
  await sent
})

test("stopping gives up what still waits", async () => {
  const { session, got, say, prompted, state } = fake()
  await session.open()
  const sent = session.send("do it")
  say({ id: "p", method: "session/request_permission", params: { toolCall: { toolCallId: "c" }, options: [] } })
  say({ id: "q", method: "elicitation/create", params: { mode: "form", message: "Which?" } })
  session.stop()
  await settled()
  expect(got.find((message) => message.id === "p")?.result).toEqual({ outcome: { outcome: "cancelled" } })
  expect(got.find((message) => message.id === "q")?.result).toEqual({ action: "cancel" })
  expect(got.some((message) => message.method === "session/cancel")).toBe(true)
  say({ id: prompted(), result: { stopReason: "cancelled" } })
  await sent
  expect(state().items.at(-1)).toMatchObject({ type: "stopped" })
  expect(state().requests).toEqual([])
})

test("a step the user turned down or stopped says so", async () => {
  const { session, say, update, prompted, state } = fake()
  await session.open()
  const sent = session.send("do it")
  update({ sessionUpdate: "tool_call", toolCallId: "a", status: "pending" })
  update({ sessionUpdate: "tool_call", toolCallId: "b", status: "in_progress" })
  say({ id: "p", method: "session/request_permission", params: { toolCall: { toolCallId: "a" }, options: [{ optionId: "no", kind: "reject_once" }] } })
  await settled()
  session.choose(state().requests[0].id, "no")
  session.stop()
  say({ id: prompted(), result: { stopReason: "cancelled" } })
  await sent
  expect(state().items.filter((item) => item.type === "tool")).toMatchObject([{ call: "a", ended: "refused" }, { call: "b", ended: "stopped" }])
})

test("a turn lists what changed, outside the project first, and undo says why it couldn't", async () => {
  let taken = 0
  const undone: string[] = []
  const keeper = {
    start: async () => {},
    take: async () => `tree${++taken}`,
    changes: async () => ["a.ts", "made.log"].map((path) => ({ path, kind: "changed" as const, before: "1", after: "2", undo: true })),
    undo: async (before: string, after: string, path: string) => {
      if (path === "made.log") throw "made.log was changed after this turn, so it wasn’t undone."
      undone.push(`${before} ${after} ${path}`)
    },
    end: () => {},
  }
  const { session, update, prompted, say, state } = fake({ keeper })
  await session.open()
  const sent = session.send("do it")
  await settled()
  const edit = (toolCallId: string, path: string, newText: string) =>
    update({ sessionUpdate: "tool_call", toolCallId, kind: "edit", status: "completed", locations: [{ path }], content: [{ type: "diff", path, oldText: "x", newText }] })
  edit("a", "/project/a.ts", "y")
  edit("b", "/elsewhere/b", "y")
  edit("c", "/project/back", "x")
  say({ id: prompted(), result: { stopReason: "end_turn" } })
  await sent
  const turn = state().items.at(-1)!
  expect(turn).toMatchObject({
    type: "changes",
    before: "tree2",
    after: "tree3",
    files: [{ path: "/elsewhere/b", outside: true, undo: false }, { path: "a.ts", unnamed: false }, { path: "made.log", unnamed: true }],
  })
  await session.undo(turn.id, "a.ts")
  await session.undo(turn.id, "made.log")
  expect(undone).toEqual(["tree2 tree3 a.ts"])
  expect(state().items.at(-1)).toMatchObject({ files: [{}, { undone: true }, { problem: "made.log was changed after this turn, so it wasn’t undone." }] })
})

test("a folder that can't be recorded says so before the first message", async () => {
  const keeper = { start: () => Promise.reject("git isn’t installed on this computer"), take: async () => "", changes: async () => [], undo: async () => {}, end: () => {} }
  const { session, state } = fake({ keeper })
  await session.open()
  await settled()
  expect(state().noUndo).toBe("git isn’t installed on this computer")
})

test("closing removes the store, also one that is still being made", async () => {
  let made = () => {}
  let ended = 0
  const keeper = { start: () => new Promise<void>((resolve) => (made = resolve)), take: async () => "tree", changes: async () => [], undo: async () => {}, end: () => void ended++ }
  const { session } = fake({ keeper })
  await session.open()
  session.close()
  await settled()
  expect(ended).toBe(0)
  made()
  await settled()
  expect(ended).toBe(1)
})

test("a lost connection says so, and resuming ends what was left and looks at what changed", async () => {
  let taken = 0
  const ended: number[][] = []
  const keeper = { start: async () => {}, take: async () => `tree${++taken}`, changes: async () => [{ path: "a", kind: "changed" as const, before: "1", after: "2", undo: true }], undo: async () => {}, end: () => {} }
  const processes = { left: async () => [{ pid: 7, command: "sleep 9" }], end: async (pids: number[]) => void ended.push(pids) }
  const { session, got, exit, state } = fake({ keeper, processes, server: "cedar" })
  await session.open()
  const sent = session.send("do it")
  await settled()
  exit("", true)
  await sent
  expect(state()).toMatchObject({ phase: "ended", running: false, problem: { fix: "reconnect", text: "The connection to cedar was lost. The last command may have finished, stopped or still be running." } })
  expect(state().items.map((item) => item.type)).toEqual(["user"])
  await session.open()
  expect(ended).toEqual([[7]])
  expect(got.some((message) => message.method === "session/resume")).toBe(true)
  expect(state().items.map((item) => item.type)).toEqual(["user", "note", "note", "changes"])
})

test("after a stop, what broke away is offered to be ended", async () => {
  const ended: number[][] = []
  const processes = { left: async (all: boolean) => (all ? [] : [{ pid: 7, command: "sleep 9" }]), end: async (pids: number[]) => void ended.push(pids) }
  const { session, say, prompted, state } = fake({ processes })
  await session.open()
  const sent = session.send("wait")
  await settled()
  session.stop()
  say({ id: prompted(), result: { stopReason: "cancelled" } })
  await sent
  await settled()
  expect(state().left).toEqual([{ pid: 7, command: "sleep 9" }])
  await session.endLeft()
  expect([ended, state().left]).toEqual([[[7]], []])
})

test("open files are shown anew after a turn and an undo, and undo all says what it left", async () => {
  let taken = 0
  const reloaded: string[][] = []
  const keeper = {
    start: async () => {},
    take: async () => `tree${++taken}`,
    changes: async () => ["a.ts", "b.ts"].map((path) => ({ path, kind: "changed" as const, before: "1", after: "2", undo: true })),
    undo: async (_before: string, _after: string, path: string) => {
      if (path === "b.ts") throw "b.ts was changed after this turn, so it wasn’t undone."
    },
    end: () => {},
  }
  const panes = { reload: (folder: string, others: string[]) => void reloaded.push([folder, ...others]), unsaved: (path: string) => path === "/project/a.ts" }
  const { session, say, prompted, state } = fake({ keeper, panes })
  await session.open()
  const sent = session.send("do it")
  await settled()
  say({ id: prompted(), result: { stopReason: "end_turn" } })
  await sent
  expect(reloaded).toEqual([["/project"]])
  await session.undoAll(state().items.at(-1)!.id)
  expect(reloaded).toEqual([["/project"], ["/project", "/project/a.ts"]])
  expect(state().items.at(-1)).toMatchObject({ kept: ["b.ts"], files: [{ undone: true, problem: "It has unsaved text in a pane, which was left as it is." }, { problem: "b.ts was changed after this turn, so it wasn’t undone." }] })
})

test("a program that ends is told, and starting again takes the conversation up", async () => {
  const { session, got, exit, closed, state } = fake()
  await session.open()
  const sent = session.send("do it")
  exit("killed")
  await sent
  expect(state()).toMatchObject({ phase: "ended", running: false, problem: { text: "OpenCode stopped. It may not have finished what it was doing.", detail: "killed", fix: "again" } })
  expect(closed()).toBe(1)
  await session.open()
  expect(state().phase).toBe("ready")
  expect(got.findLast((message) => message.method === "session/resume")?.params.sessionId).toBe("s")
})

test("what keeps it from starting is said with a way on", async () => {
  const problem = async (start: ReturnType<typeof fake>) => {
    await start.session.open()
    return start.state().problem
  }
  expect(await problem(fake({ version: "2.5.0" }))).toMatchObject({ fix: "again", text: "This OpenCode is too old: 2.5.0. Update it: opencode upgrade" })
  expect(await problem(fake({ fails: { code: -32000, message: "no" } }))).toMatchObject({ fix: "login" })
  expect(await problem(fake({ fails: { code: -32603, message: "no", data: { errorName: "CatalogNotReady" } } }))).toMatchObject({ fix: "login" })
  const missing = new AgentSession(OPENCODE, "/project", () => Promise.reject("missing"), "1")
  await missing.open()
  expect(missing.store.getState().problem).toMatchObject({ fix: "install" })
})

test("a question's own-answer field belongs to its question", () => {
  const fields = fieldsOf({
    properties: {
      q0: { type: "string", title: "Pick", oneOf: [{ const: "A", title: "A", description: "first" }] },
      q0_custom: { type: "string" },
      q1: { type: "array", items: { enum: ["x", "y"] } },
    },
  })
  expect(fields).toMatchObject([
    { key: "q0", type: "one", custom: "q0_custom", choices: [{ value: "A", detail: "first" }] },
    { key: "q1", type: "many", custom: null, choices: [{ value: "x" }, { value: "y" }] },
  ])
})
