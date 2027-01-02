import { expect, test } from "bun:test"
import { Control } from "@/control/control"
import { createAppStore } from "@/control/store"
import type { EngineFactory, PaneHooks } from "@/engine/types"
import type { Backend } from "@/ipc/backend"
import type { ChatEvent, ChatRequest, Settings, Startup, SystemSample } from "@/ipc/bindings"
import { madeTheme } from "@/theme/made"
import { type Entry, explained, shortened } from "./assistant"
import { Conversations } from "./conversations"
import { TOOL_LIST, TOOLS } from "./tools"

type Reply = ChatEvent[] | "hang"
const say = (text: string): ChatEvent[] => [{ type: "text", text }, { type: "done", reason: "stop" }]
const call = (...calls: [string, object | string][]): ChatEvent[] => [
  ...calls.flatMap(([name, args], index): ChatEvent[] => {
    const body = typeof args === "string" ? args : JSON.stringify(args)
    return [
      { type: "call", index, id: `c${index}`, name, arguments: "" },
      { type: "call", index, id: "", name: "", arguments: body.slice(0, 5) },
      { type: "call", index, id: "", name: "", arguments: body.slice(5) },
    ]
  }),
  { type: "done", reason: "tool_calls" },
]
const settled = () => new Promise((resolve) => setTimeout(resolve, 5))

async function open(replies: Reply[], ai: Partial<Settings["ai"]> = {}, shell: "ends" | "runs" | "silent" = "ends") {
  const requests: ChatRequest[] = []
  const stopped: string[] = []
  const docker: string[] = []
  const ended: string[] = []
  const sent: Record<string, string> = {}
  const hooks: Record<string, PaneHooks> = {}
  /** What happened in a pane, whether or not its event has arrived yet. */
  const happened: Record<string, number> = {}
  const settings = {
    appearance: "dark", theme: "default", themes: [madeTheme("dusk", "Dusk")], fontSize: 13,
    tabLayout: "top", sidebar: true, shortcuts: {}, toolSizes: {}, profiles: [], restoreTabs: true, copyOnSelect: true,
    ai: { baseUrl: "http://model.test/v1", model: "maple", efforts: {}, favourites: [], ...ai },
  } as unknown as Settings
  const backend: Partial<Backend> = {
    startup: async () => ({ current: { revision: 1, settings }, defaultTheme: madeTheme("default", "Default"), moreThemes: [], tabs: { tabs: [], active: 0 }, home: "/home/someone", systemDark: true, localShells: true, openedWith: null }) as unknown as Startup,
    busySessions: async () => [],
    saveSettings: async (_, next) => ({ revision: 1, settings: next }),
    saveTabs: async () => {},
    dockerAct: async (machine, kind, action, id) => void docker.push([...(machine ? [machine] : []), action, kind, id].join(" ")),
    systemSample: async () => ({
      cpu: 5, cores: 4, processes: [
        { pid: 7, started: 70, name: "birch", cpu: 1, memory: 9, canEnd: true },
        { pid: 8, started: 80, name: "root-thing", cpu: 4, memory: 1, canEnd: false },
      ],
    }) as unknown as SystemSample,
    endProcess: async (machine, pid, started, force) => void ended.push(`${machine ? `${machine} ` : ""}${pid} ${started} ${force}`),
    stampSession: async (id) => ({ session: 1, inputs: happened[id], marks: 0, front: null }),
    startAiReply: async (_id, request, receive) => {
      requests.push(structuredClone(request))
      const reply = replies.shift() ?? say("ok")
      if (reply === "hang") receive({ type: "text", text: "half a rep" })
      else for (const event of reply) receive(event)
    },
    stopAiReply: async (id) => void stopped.push(id),
  }
  const engine: EngineFactory = (id, _look, paneHooks) => {
    hooks[id] = paneHooks
    sent[id] = ""
    happened[id] = 0
    const nothing = () => {}
    const send = (text: string) => {
      sent[id] += text
      happened[id]++
      if (!text.endsWith("\r") || shell === "silent") return
      paneHooks.session({ type: "commandStarted" })
      if (shell === "ends") setTimeout(() => paneHooks.session({ type: "commandFinished", code: 3 }), 1)
    }
    return {
      attach: nothing, detach: nothing, start: async () => {}, paste: async () => {}, selection: () => "", clearSelection: nothing, selectAll: nothing,
      type: send,
      send,
      sendIfSame: async (text, stamp) => {
        if (stamp?.inputs !== happened[id]) return false
        send(text)
        return true
      },
      screen: () => `screen of ${id}`, watchOutput: () => () => (shell === "silent" ? null : "its output"), scrollback: () => `old\n% ${sent[id].trim()}\nits output`, find: () => ({ index: 0, count: 1 }), findCount: () => ({ index: 0, count: 1 }), endFind: nothing, scroll: nothing,
      clear: nothing, takesMouse: () => false, takesOver: () => false, apply: nothing, focus: nothing, dispose: nothing,
    }
  }
  const control = new Control(createAppStore(), backend as Backend, engine)
  const conversations = new Conversations(control, backend as Backend)
  const assistant = conversations.store.getState().shown
  await control.load()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  const steps = () => assistant.store.getState().entries.filter((entry): entry is Extract<Entry, { type: "step" }> => entry.type === "step")
  return { control, conversations, assistant, requests, stopped, docker, ended, sent, hooks, happened, pane, steps }
}
const toolAnswers = (request: ChatRequest) =>
  (request.messages as { role: string; content: string }[]).filter(({ role }) => role === "tool").map(({ content }) => JSON.parse(content))

test("nothing is sent before a message, nor without a server or a model", async () => {
  const { assistant, requests } = await open([])
  await settled()
  expect(requests).toHaveLength(0)
  const bare = await open([], { model: "" })
  expect((await bare.assistant.send("hello")).ok).toBe(false)
  expect(bare.assistant.store.getState().draft).toBe("hello")
  expect(bare.requests).toHaveLength(0)
  await assistant.send("hello")
  expect(requests).toHaveLength(1)
  // The first request names the pane, but holds nothing from inside it.
  expect(JSON.stringify(requests[0].messages)).not.toContain("screen of")
})

test("ask first: a command waits for a yes, then its output goes back", async () => {
  const { assistant, requests, sent, pane, steps } = await open([call(["run_command", { pane: "pane-1", command: "ls -la" }]), say("Done.")])
  const sending = assistant.send("list the files")
  await settled()
  expect(steps()).toMatchObject([{ state: "waiting", detail: "ls -la" }])
  expect(sent[pane]).toBe("")
  assistant.decide(true)
  await sending
  expect(sent[pane]).toBe("ls -la\r")
  expect(toolAnswers(requests[1])).toEqual([{ terminal_output: "ls -la\nits output", exit_code: 3, state: "finished" }])
  expect(steps()).toMatchObject([{ state: "done", shared: "ls -la\nits output\n\nEnded with code 3" }])
  expect(assistant.store.getState().entries.at(-1)).toMatchObject({ type: "reply", text: "Done." })
})

test("a no is respected and told to the model", async () => {
  const { assistant, requests, sent, pane, steps } = await open([call(["run_command", { pane: "pane-1", command: "rm x" }]), say("Fine.")])
  const sending = assistant.send("clean up")
  await settled()
  assistant.decide(false)
  await sending
  expect(sent[pane]).toBe("")
  expect(steps()).toMatchObject([{ state: "refused", shared: "" }])
  expect(toolAnswers(requests[1])).toEqual([{ error: "The user refused this action." }])
})

test("only the pane in use is read without asking", async () => {
  const { control, assistant, steps } = await open([call(["read_terminal", { pane: "pane-1" }], ["read_terminal", { pane: "pane-3" }])])
  control.openTab({ focus: false })
  const sending = assistant.send("look")
  await settled()
  expect(steps()).toMatchObject([{ state: "done", shared: "screen of pane-1" }, { state: "waiting" }])
  assistant.stop()
  await sending
})

test("full control acts without asking, on tabs, settings and profiles", async () => {
  const { control, assistant, steps } = await open([
    call(["open_tab", {}], ["change_settings", { changes: { appearance: "light" } }], ["use_theme", { theme: "dusk" }], ["save_profile", { name: "Box", host: "box.test", user: "dev" }], ["run_action", { action: "splitRight" }]),
  ])
  assistant.setMode("full")
  await assistant.send("set things up")
  expect(steps().map(({ state }) => state)).toEqual(["done", "done", "done", "done", "done"])
  expect(control.listTabs().map((tab) => tab.panes.length)).toEqual([1, 2])
  const { settings } = control.store.getState()
  expect(settings.appearance).toBe("light")
  expect(settings.theme).toBe("dusk")
  expect(settings.profiles).toMatchObject([{ name: "Box", target: { type: "ssh", host: "box.test", user: "dev", port: null } }])
})

test("stop ends the reply at once, and keeps later actions from running", async () => {
  const { assistant, stopped, requests } = await open(["hang"])
  const sending = assistant.send("talk")
  await settled()
  assistant.stop()
  await sending
  expect(stopped).toHaveLength(1)
  expect(assistant.store.getState()).toMatchObject({ running: false, entries: [{ type: "user" }, { type: "reply", text: "half a rep" }, { type: "stopped" }] })
  expect(requests).toHaveLength(1)

  const two = await open([call(["run_command", { pane: "pane-1", command: "one" }], ["run_command", { pane: "pane-1", command: "two" }]), say("Hello again.")])
  const acting = two.assistant.send("go")
  await settled()
  two.assistant.stop()
  await acting
  expect(two.sent[two.pane]).toBe("")
  expect(two.requests).toHaveLength(1)
  // The next message is still a valid conversation: every call has an answer.
  await two.assistant.send("hello")
  expect(toolAnswers(two.requests[1])).toHaveLength(2)
})

test("stop says when the command goes on in the terminal, until it ends", async () => {
  for (const [shell, state] of [["runs", "left"], ["silent", "perhapsLeft"]] as const) {
    const { assistant, hooks, pane, steps } = await open([call(["run_command", { pane: "pane-1", command: "sleep 60" }])], {}, shell)
    assistant.setMode("full")
    const sending = assistant.send("go")
    await settled()
    assistant.stop()
    await sending
    expect(steps()).toMatchObject([{ state }])
    hooks[pane].session({ type: "commandFinished", code: 0 })
    expect(steps()).toMatchObject([{ state: "done" }])
  }
  const waited = await open([call(["run_command", { pane: "pane-1", command: "serve", wait_seconds: 1 }]), say("It runs.")], {}, "runs")
  waited.assistant.setMode("full")
  await waited.assistant.send("go")
  expect(waited.steps()).toMatchObject([{ state: "left" }])
})

test("effort goes out only when chosen, and applies from the next message", async () => {
  const { control, assistant, requests } = await open([])
  await assistant.send("one")
  const { ai } = control.store.getState().settings
  await control.changeSettings({ ai: { ...ai, efforts: { maple: "high", other: "low" } } })
  await assistant.send("two")
  await control.changeSettings({ ai: { ...ai, model: "birch", efforts: { maple: "high" } } })
  await assistant.send("three")
  expect(requests.map(({ model, effort }) => [model, effort])).toEqual([["maple", null], ["maple", "high"], ["birch", null]])
})

test("wrong calls get an answer instead of an action", async () => {
  const { control, assistant, requests } = await open([
    call(["format_disk", {}], ["open_tab", "{not json"], ["run_command", { pane: "pane-1", command: "ls\x1b[A" }], ["change_settings", { changes: { ai: {} } }], ["change_settings", { changes: { fontSize: "big" } }], ["close_pane", { pane: "pane-99" }]),
  ])
  assistant.setMode("full")
  await assistant.send("try")
  const answers = toolAnswers(requests[1])
  expect(answers).toHaveLength(6)
  expect(answers.every((answer) => typeof answer.error === "string")).toBe(true)
  expect(control.listTabs()).toHaveLength(1)
})

test("terminal text can't pose as anything but a tool's answer", async () => {
  const { assistant, requests } = await open([call(["read_terminal", { pane: "pane-1" }])])
  await assistant.send("look")
  const carrying = (requests[1].messages as { role: string; content: string | null }[]).filter(({ content }) => content?.includes("screen of pane-1"))
  expect(carrying.map(({ role }) => role)).toEqual(["tool"])
})

test("asking why sends the exit code and leaves reading to a visible step", async () => {
  const { control, assistant, requests, hooks, pane } = await open([])
  expect(control.askWhy(pane).ok).toBe(false)
  hooks[pane].session({ type: "commandStarted" })
  hooks[pane].session({ type: "commandFinished", code: 2 })
  expect(control.store.getState().panes[pane].justFailed).toBe(true)
  expect(control.askWhy(pane).ok).toBe(true)
  await settled()
  expect(control.store.getState()).toMatchObject({ tool: "ai" })
  expect(assistant.store.getState().entries[0]).toMatchObject({ type: "user", text: "Why did the last command fail? It ended with code 2." })
  expect(requests).toHaveLength(1)
})

test("asking why and a new conversation keep what is being written", async () => {
  const { control, conversations, assistant, hooks, pane } = await open([say("Because."), "hang"])
  const fail = () => {
    hooks[pane].session({ type: "commandStarted" })
    hooks[pane].session({ type: "commandFinished", code: 2 })
  }
  assistant.setDraft("half a thought")
  fail()
  control.askWhy(pane)
  await settled()
  expect(assistant.store.getState()).toMatchObject({ draft: "half a thought", running: false })
  conversations.start()
  const next = conversations.store.getState().shown
  expect(next.store.getState()).toMatchObject({ draft: "half a thought", entries: [] })
  expect(assistant.store.getState().draft).toBe("")
  conversations.open(assistant)

  const sending = assistant.send("half a thought")
  expect(assistant.store.getState().draft).toBe("")
  assistant.setDraft("another")
  const other = control.openTab({ focus: false })
  if (!other.ok) throw new Error()
  await control.sendText(other.value.pane, "")
  hooks[other.value.pane].session({ type: "commandFinished", code: 2 })
  control.askWhy(other.value.pane)
  await settled()
  expect(assistant.store.getState()).toMatchObject({ draft: "another", pane })
  expect(control.store.getState().notice?.text).toBe("A reply is still running.")
  assistant.stop()
  await sending
})

test("refusals of effort, tools and keys are explained", () => {
  const refuse = (status: number, message: string, param: string | null = null) => explained({ status, message, param }, "maple", "max")
  expect(refuse(400, "Unsupported value", "reasoning_effort").text).toContain("effort")
  expect(refuse(400, "This model does not support tools").text).toContain("can’t use tools")
  expect(refuse(401, "bad key").fix).toBe("settings")
  expect(explained({ status: 400, message: "bad reasoning", param: null }, "maple", null).text).toBe("bad reasoning")
})

test("trying again asks the same once more, in place of the error", async () => {
  const broken: ChatEvent = { type: "failed", error: { status: null, message: "The connection broke off.", param: null } }
  const { assistant, requests } = await open([[{ type: "text", text: "Half" }, broken], [broken], say("Whole.")])
  await assistant.send("hello")
  const types = () => assistant.store.getState().entries.map(({ type }) => type)
  expect(types()).toEqual(["user", "reply", "error"])
  await assistant.retry()
  expect(types()).toEqual(["user", "error"])
  await assistant.retry()
  expect(assistant.store.getState().entries).toMatchObject([{ type: "user", text: "hello" }, { type: "reply", text: "Whole." }])
  expect(requests[1].messages).toEqual(requests[0].messages)
  expect(requests[2].messages).toEqual(requests[0].messages)
  expect((await assistant.retry()).ok).toBe(false)
})

test("long output keeps both ends", () => {
  const text = `first${"x".repeat(50_000)}last`
  const short = shortened(text)
  expect(short.length).toBeLessThan(16_100)
  expect(short.startsWith("first") && short.endsWith("last")).toBe(true)
})

test("every tool is described, and only looking is free", () => {
  expect(TOOL_LIST).toHaveLength(Object.keys(TOOLS).length)
  const free = Object.entries(TOOLS).filter(([, tool]) => !tool.asks({ pane: "pane-1" }, "pane-1")).map(([name]) => name)
  expect(free).toEqual(["list_tabs", "read_terminal", "read_settings", "list_themes"])
})

const asking = [call(["run_command", { pane: "pane-1", command: "one" }]), say("ok")]

test("writing, Enter, another mode and another tab are never a yes", async () => {
  const { control, assistant, requests, sent, pane, steps } = await open([...asking])
  const sending = assistant.send("go")
  await settled()
  assistant.setDraft("yes")
  expect((await assistant.send("yes")).ok).toBe(false)
  assistant.setMode("full")
  control.closeTool()
  control.openTab()
  await settled()
  expect(steps()).toMatchObject([{ state: "waiting" }])
  expect([sent[pane], requests.length]).toEqual(["", 1])
  // It still runs where it said it would, not in the tab in front.
  assistant.decide(true)
  await sending
  expect(sent[pane]).toBe("one\r")
  expect(sent[control.focusedPane() ?? ""] ?? "").toBe("")
})

test("a request is withdrawn when its pane closes or another program runs there", async () => {
  const changes: ((open_: Awaited<ReturnType<typeof open>>) => unknown)[] = [
    ({ control, pane }) => control.closePane(pane, { force: true }),
    ({ hooks, pane }) => hooks[pane].session({ type: "commandStarted" }),
    ({ hooks, pane }) => hooks[pane].session({ type: "exited", code: null, signal: 9 }),
    // A shell that doesn't report commands, such as one on a server.
    ({ hooks, pane }) => hooks[pane].typed("vi\r"),
  ]
  for (const change of changes) {
    const app = await open([...asking])
    app.control.openTab({ focus: false })
    const sending = app.assistant.send("go")
    await settled()
    await change(app)
    app.assistant.decide(true)
    await sending
    expect(app.steps()).toMatchObject([{ state: "withdrawn" }])
    expect(app.sent[app.pane]).toBe("")
    expect(toolAnswers(app.requests[1])[0].error).toContain("terminal changed")
  }
})

test("a key that types nothing doesn’t keep a command from an empty prompt", async () => {
  const { assistant, sent, pane, hooks } = await open([...asking])
  assistant.setMode("full")
  hooks[pane].session({ type: "line", line: "empty" })
  hooks[pane].typed("\x1b[D")
  await assistant.send("go")
  expect(sent[pane]).toBe("one\r")
})

test("a command is never added to what the user has half typed", async () => {
  const { assistant, requests, sent, pane, hooks } = await open([...asking, ...asking])
  assistant.setMode("full")
  hooks[pane].typed("rm ")
  await assistant.send("go")
  expect(sent[pane]).toBe("")
  expect(toolAnswers(requests[1])[0].error).toContain("unfinished")
  hooks[pane].typed("\x03")
  await assistant.send("go")
  expect(sent[pane]).toBe("one\r")
})

test("code goes to the prompt as a paste, and never where it could run", async () => {
  const { control, assistant, sent, hooks, happened, pane } = await open([call(["run_command", { pane: "pane-1", command: "one" }]), say("ok")])
  const line = (line: "none" | "empty" | "text") => hooks[pane].session({ type: "line", line })
  expect((await assistant.putAtPrompt("ls")).ok).toBe(false)
  line("empty")
  hooks[pane].session({ type: "commandStarted" })
  expect(await assistant.putAtPrompt("ls")).toMatchObject({ error: { message: expect.stringContaining("program is running") } })
  hooks[pane].session({ type: "commandFinished", code: 0 })
  line("empty")
  expect((await assistant.putAtPrompt("ls\x1b[201~\r")).ok).toBe(false)
  expect((await assistant.putAtPrompt(" \n")).ok).toBe(false)
  const putting = assistant.putAtPrompt("ls")
  happened[pane]++
  expect((await putting).ok).toBe(false)
  expect(sent[pane]).toBe("")

  expect((await assistant.putAtPrompt("cd /tmp\r\nls -la\n\n")).ok).toBe(true)
  expect(sent[pane]).toBe("\x1b[200~cd /tmp\nls -la\x1b[201~")
  // The assistant's own command would run it along.
  line("text")
  assistant.setMode("full")
  await assistant.send("go")
  expect(sent[pane]).not.toContain("\r")
  await control.closePane(pane, { force: true })
  expect((await assistant.putAtPrompt("ls")).ok).toBe(false)
})

test("a request says which pane it means when several have the same title", async () => {
  const { control, assistant, steps } = await open([...asking, call(["run_command", { pane: "pane-1", command: "one" }]), say("ok")])
  assistant.setMode("full")
  await assistant.send("go")
  control.openTab({ focus: false })
  await assistant.send("go")
  expect(steps().map(({ label }) => label)).toEqual(["Run in Shell", "Run in Shell (tab 1)"])
})

test("a yes that comes before the news of a change runs nothing", async () => {
  for (const [name, args] of [["run_command", { command: "one" }], ["type_text", { text: "one" }], ["press_keys", { keys: ["Enter"] }]] as const) {
    const { assistant, requests, sent, happened, pane, steps } = await open([call([name, { pane: "pane-1", ...args }]), say("ok")])
    const sending = assistant.send("go")
    await settled()
    // The bad order: something happened in the pane, its event is still on the way, and the yes is first.
    happened[pane]++
    assistant.decide(true)
    await sending
    expect(steps()).toMatchObject([{ state: "withdrawn" }])
    expect(sent[pane]).toBe("")
    expect(toolAnswers(requests[1])[0].error).toContain("terminal changed")
  }
})

test("a reply that was cut short says so", async () => {
  const { assistant } = await open(["hang"])
  const sending = assistant.send("go")
  await settled()
  assistant.stop()
  await sending
  expect(assistant.store.getState().entries.map(({ type }) => type)).toEqual(["user", "reply", "stopped"])
})

test("ending a process asks in the app too, and never touches another one", async () => {
  const end = (pid: number, started: number) => call(["end_process", { pid, started }])
  const { control, assistant, ended, requests } = await open([
    call(["read_monitor", { count: 1 }]), say("ok"), end(7, 70), say("no"), end(7, 70), say("yes"), end(8, 80), say("theirs"), end(7, 71), say("gone"),
  ])
  assistant.setMode("full")
  await assistant.send("look")
  expect(JSON.stringify(requests[1])).toContain("root-thing")
  expect(JSON.stringify(requests[1])).not.toContain("birch")
  for (const yes of [false, true]) {
    const sending = assistant.send("go")
    await settled()
    expect(control.store.getState().question?.detail).toContain("\u2068birch\u2069, process 7")
    expect(ended).toEqual([])
    control.store.getState().question?.answer(yes)
    await sending
  }
  await assistant.send("the other user's")
  await assistant.send("one that has gone")
  expect(control.store.getState().question).toBeNull()
  expect(ended).toEqual(["7 70 false"])
})

test("the monitor's tools act on the machine of the pane they name, wherever the focus goes", async () => {
  const end = call(["end_process", { pane: "far", pid: 7, started: 70 }])
  const { control, assistant, ended, requests, pane, steps } = await open([call(["read_monitor", { pane: "far" }]), say("ok"), end, say("ok"), end, say("ok")])
  assistant.setMode("full")
  const far = { ...control.store.getState().panes[pane], id: "far", server: "maple", machine: "server-3", state: "running" as const }
  control.store.setState(({ panes }) => ({ panes: { ...panes, far } }))
  await assistant.send("look there")
  expect(JSON.stringify(requests[1])).toContain("maple")
  const sending = assistant.send("end it")
  await settled()
  expect(control.store.getState().question?.title).toBe("End this process on maple?")
  control.focusPane(pane)
  control.store.getState().question?.answer(true)
  await sending
  expect(ended).toEqual(["server-3 7 70 false"])
  expect(steps().map(({ label }) => label)).toEqual(["Read what maple is doing", "End a process on maple"])
  control.store.setState(({ panes }) => ({ panes: { ...panes, far: { ...far, state: "ended" } } }))
  await assistant.send("and now it is gone")
  expect(JSON.stringify(requests.at(-1))).toContain("maple isn’t connected")
  expect(ended).toHaveLength(1)
})

test("removing a Docker item asks in the app too, even in full control", async () => {
  const remove = call(["act_on_docker", { kind: "volume", action: "remove", id: "data" }])
  const { control, assistant, docker, requests } = await open([remove, say("no"), remove, say("yes"), call(["act_on_docker", { kind: "container", action: "stop", id: "web" }]), say("ok")])
  assistant.setMode("full")
  for (const yes of [false, true]) {
    const sending = assistant.send("go")
    await settled()
    expect(control.store.getState().question?.detail).toContain("data")
    expect(docker).toEqual([])
    control.store.getState().question?.answer(yes)
    await sending
  }
  expect(docker).toEqual(["remove volume data"])
  expect(toolAnswers(requests[1])[0].error).toBe("Nothing was removed.")
  await assistant.send("stop it")
  expect(docker.at(-1)).toBe("stop container web")
})

test("deleting a profile asks in the app too, even in full control", async () => {
  const remove = call(["delete_profile", { id: "box" }])
  const { control, assistant, requests } = await open([remove, say("no"), remove, say("yes")])
  const box = { id: "box", name: "Box", target: { type: "ssh", host: "box.test", user: "", port: null, identityFiles: [], jumps: [] } }
  await control.changeSettings({ profiles: [box] as unknown as Settings["profiles"] })
  assistant.setMode("full")
  for (const yes of [false, true]) {
    const sending = assistant.send("go")
    await settled()
    expect(control.store.getState().question).toMatchObject({ title: "Delete \u2068Box\u2069?" })
    expect(control.store.getState().settings.profiles).toHaveLength(1)
    control.store.getState().question?.answer(yes)
    await sending
    expect(control.store.getState().settings.profiles).toHaveLength(yes ? 0 : 1)
  }
  expect(toolAnswers(requests[1])[0].error).toBe("Nothing was removed.")
})

test("requests name profiles and themes, not their ids", async () => {
  const { control, assistant, steps } = await open([call(["open_tab", { profile: "box-1" }], ["use_theme", { theme: "dusk" }], ["save_profile", { id: "box-1", name: "Crate" }], ["open_tab", { profile: "gone" }])])
  const box = { id: "box-1", name: "Box", target: { type: "ssh", host: "box.test", user: "", port: null, identityFiles: [], jumps: [] } }
  await control.changeSettings({ profiles: [box] as unknown as Settings["profiles"] })
  assistant.setMode("full")
  await assistant.send("go")
  expect(steps().map(({ detail }) => detail)).toEqual(["Box", "Dusk", "profile: Box\nname: Crate", "gone"])
})

test("Docker tools act on the machine of the pane they name, and say which", async () => {
  const stop = (pane?: string) => call(["act_on_docker", { kind: "container", action: "stop", id: "web", ...(pane && { pane }) }])
  const { control, assistant, docker, requests, pane, steps } = await open([stop("far"), say("ok"), stop(), say("ok"), stop("far"), say("ok"), stop("gone"), say("ok")])
  assistant.setMode("full")
  const { panes } = control.store.getState()
  const far = { ...panes[pane], id: "far", server: "maple", machine: "server-3" }
  control.store.setState({ panes: { ...panes, far } })
  await assistant.send("there")
  await assistant.send("here")
  expect(docker).toEqual(["server-3 stop container web", "stop container web"])
  expect(steps().map(({ label }) => label)).toEqual(["Stop a Docker container on maple", "Stop a Docker container on this computer"])
  control.store.setState({ panes: { ...panes, far: { ...far, state: "ended" } } })
  await assistant.send("there again")
  await assistant.send("nowhere")
  expect(docker).toHaveLength(2)
  expect(toolAnswers(requests[5]).at(-1).error).toContain("isn’t connected")
  expect(toolAnswers(requests[7]).at(-1).error).toBe("There is no such pane.")
})

test("several conversations: one runs at a time, and each keeps what is written in it", async () => {
  const { control, conversations, assistant, requests } = await open(["hang", say("Second.")])
  const running = assistant.send("first question")
  await settled()
  conversations.start()
  const next = conversations.store.getState().shown
  expect(next).not.toBe(assistant)
  expect((await next.send("second question")).ok).toBe(false)
  expect(next.store.getState().draft).toBe("second question")
  expect(requests).toHaveLength(1)
  conversations.open(assistant)
  assistant.setDraft("more")
  conversations.open(next)
  expect(next.store.getState().draft).toBe("second question")
  assistant.stop()
  await running
  expect((await next.send("second question")).ok).toBe(true)
  // Removing asks first, and the one in view is replaced by a new one.
  const removing = conversations.remove(next)
  control.store.getState().question?.answer(true)
  expect(await removing).toBe(true)
  expect(conversations.store.getState().list).not.toContain(next)
  expect(conversations.store.getState().shown.store.getState().entries).toEqual([])
})

test("another model server only gets the conversation after a yes", async () => {
  const { control, assistant, requests } = await open([say("One."), say("Two.")])
  await assistant.send("one")
  const { ai } = control.store.getState().settings
  await control.changeSettings({ ai: { ...ai, baseUrl: "http://other.test/v1" } })
  const refused = assistant.send("two")
  await settled()
  control.store.getState().question?.answer(false)
  expect((await refused).ok).toBe(false)
  expect([requests.length, assistant.store.getState().draft]).toEqual([1, "two"])
  const sent = assistant.send("two")
  await settled()
  control.store.getState().question?.answer(true)
  expect((await sent).ok).toBe(true)
  expect(requests).toHaveLength(2)
})

test("a new conversation leaves a waiting request waiting, and it can't be allowed from elsewhere", async () => {
  const { conversations, assistant, sent, pane, steps } = await open([call(["run_command", { pane: "pane-1", command: "one" }]), say("Done.")])
  const sending = assistant.send("go")
  await settled()
  conversations.start()
  conversations.store.getState().shown.decide(true)
  await settled()
  expect(steps()).toMatchObject([{ state: "waiting", ran: { command: "one", pane: "pane-1" } }])
  expect(sent[pane]).toBe("")
  assistant.decide(true)
  await sending
  expect(steps()).toMatchObject([{ state: "done", ran: { code: 3, output: "its output" } }])
})

test("after the x, reading the terminal in use asks too", async () => {
  const { conversations, assistant, steps } = await open([call(["read_terminal", { pane: "pane-1" }])])
  conversations.setAskReads(true)
  const sending = assistant.send("look")
  await settled()
  expect(steps()).toMatchObject([{ state: "waiting" }])
  assistant.stop()
  await sending
})

test("a command that outlasts the wait gets its exit code when it ends, and the model is told nothing new", async () => {
  const { assistant, requests, hooks, pane, steps } = await open([call(["run_command", { pane: "pane-1", command: "serve", wait_seconds: 1 }]), say("It runs.")], {}, "runs")
  assistant.setMode("full")
  await assistant.send("go")
  const shared = steps()[0].shared
  expect(steps()).toMatchObject([{ state: "left", ran: { code: null } }])
  hooks[pane].session({ type: "commandFinished", code: 2 })
  expect(steps()).toMatchObject([{ state: "done", shared, ran: { code: 2, output: "its output" } }])
  expect(requests).toHaveLength(2)
})
