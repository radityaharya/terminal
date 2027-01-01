import { setSystemTime, expect, test } from "bun:test"
import { TOOLS } from "@/ai/tools"
import { filterItems } from "@/app/filter"
import type { EngineFactory, PaneHooks } from "@/engine/types"
import type { Backend } from "@/ipc/backend"
import type { Profile, SavedTabs, Settings, Startup, FileSave, ZellijOutcome } from "@/ipc/bindings"
import { madeTheme } from "@/theme/made"
import { ACTION_IDS, isUseful, runAction } from "./actions"
import { I_AM_HERE, TAKE_IT_BACK } from "./zellij"
import { Control } from "./control"
import type { ControlEvent } from "./events"
import { type Draft, type FileView, searchTerms, shownTabs } from "./files"
import type { Result } from "./result"
import { createAppStore, HERE, themeOf, toolPlace } from "./store"
import { widthOf } from "./widths"

const server: Profile = {
  id: "server",
  name: "Example",
  group: "",
  icon: "server",
  color: "",
  fixedTitle: false,
  target: { type: "ssh", host: "example.test", user: "", port: null, identityFiles: [], jumps: [] },
}

const settings = {
  appearance: "dark",
  theme: "default",
  themes: [],
  fontSize: 13,
  copyOnSelect: true,
  restoreTabs: true,
  checkUpdates: true,
  updateSeen: "",
  tabLayout: "top",
  sidebar: true,
  shortcuts: {},
  toolSizes: {},
  profiles: [server],
  ai: { baseUrl: "", model: "", efforts: {}, favourites: [] },
} as unknown as Settings

type FakePane = { hooks: PaneHooks; sent: string; running: boolean; disposed: boolean; command?: string[] | null; takesOver?: boolean; zellij?: { create: boolean; revive: boolean } | null }

async function open(options: { tabs?: SavedTabs; profiles?: Profile[]; startError?: string; openedWith?: Startup["openedWith"] } = {}) {
  const panes = new Map<string, FakePane>()
  const saved: { settings: Settings[]; tabs: SavedTabs[] } = { settings: [], tabs: [] }
  const asked: { zellij: unknown[]; outcome?: ZellijOutcome } = { zellij: [] }
  const fake = { panes, saved, busy: [] as string[], clipboard: "", startError: options.startError, quit: false, filled: [] as number[], passwords: [] as string[], kept: [] as { machine: string | null; ended: () => void }[] }
  const startup: Startup = {
    current: { revision: 1, settings: { ...settings, profiles: options.profiles ?? settings.profiles } },
    defaultTheme: madeTheme("default", "Default"),
    moreThemes: [],
    tabs: options.tabs ?? { tabs: [], active: 0 },
    firstRun: false,
    setAside: null,
    tabbyFound: false,
    home: "/home/someone",
    systemDark: true,
    localShells: true,
    openedWith: options.openedWith ?? null,
  }
  const backend: Partial<Backend> = {
    zellijState: async () => ({ program: "/opt/zellij", version: "0.46.2", tooOld: false, saves: true, focuses: true, sessions: [{ name: "forest", ended: false, clients: 0, age: "2s" }] }),
    zellijAct: async (_, __, name, action) => {
      asked.zellij.push({ name, action })
      return asked.outcome ?? { type: "done", kept: false }
    },
    zellijDetail: async () => null,
    startup: async () => startup,
    busySessions: async (ids) => ids.filter((id) => fake.busy.includes(id)).map((id) => [id, "vim"]),
    saveSettings: async (_, next) => {
      saved.settings.push(next)
      return { revision: saved.settings.length + 1, settings: next }
    },
    saveTabs: async (tabs) => void saved.tabs.push(tabs),
    readClipboard: async () => fake.clipboard,
    writeClipboard: async (text) => {
      fake.clipboard = text
    },
    fillSudoPassword: async (_, number) => {
      fake.filled.push(number)
      return true
    },
    saveSudoPassword: async (_, __, password) => {
      fake.passwords.push(password)
      return true
    },
    keepServer: async (machine, ended) => void fake.kept.push({ machine, ended }),
    quit: async () => {
      fake.quit = true
    },
  }
  const createEngine: EngineFactory = (id, _look, hooks) => {
    const pane: FakePane = { hooks, sent: "", running: false, disposed: false }
    panes.set(id, pane)
    const nothing = () => {}
    return {
      attach: nothing,
      detach: nothing,
      start: async ({ command, zellij }) => {
        pane.command = command
        pane.zellij = zellij
        if (fake.startError) throw new Error(fake.startError)
        pane.running = true
      },
      type: (text) => {
        pane.sent += text
      },
      send: (text) => {
        pane.sent += text
      },
      sendIfSame: async () => false,
      paste: async (text, otherwise) => {
        const ready = await text
        if (ready) pane.sent += `<${ready}>`
        else otherwise?.()
      },
      selection: () => (id === "pane-1" ? "chosen" : ""),
      clearSelection: nothing,
      selectAll: nothing,
      screen: () => `screen of ${id}`,
      watchOutput: () => () => null,
      scrollback: (lines) => `${lines} lines of ${id}`,
      find: () => ({ index: 0, count: 1 }),
      findCount: () => ({ index: 0, count: 1 }),
      endFind: nothing,
      scroll: nothing,
      clear: nothing,
      takesMouse: () => false, takesOver: () => pane.takesOver ?? false,
      apply: nothing,
      focus: nothing,
      dispose: () => {
        pane.disposed = true
      },
    }
  }
  const store = createAppStore()
  const control = new Control(store, backend as Backend, createEngine)
  const events: ControlEvent[] = []
  control.subscribe((event) => events.push(event))
  await control.load()
  await settled()
  return { control, store, events, fake, backend, saved, asked }
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}
const code = (result: Result<unknown>) => (result.ok ? "ok" : result.error.code)

test("a Zellij session opens in a tab once, closes without a question and keeps the word keys", async () => {
  const { control, fake, store } = await open()
  const group = { key: "here", name: "This computer", machine: null, profile: null }
  const session = { program: "/opt/zellij", name: "forest", create: true, revive: false }
  const { pane } = value(control.openZellij(session, group))
  await control.sendText(pane, "")
  // It is made once. Starting it again only attaches.
  expect(store.getState().panes[pane].zellij).toEqual({ ...session, create: false })
  expect(control.listTabs().at(-1)?.title).toBe("forest")
  const tabs = store.getState().tabs.length
  expect(value(control.openZellij({ ...session, create: false }, group)).pane).toBe(pane)
  expect(store.getState().tabs.length).toBe(tabs)
  expect(value(control.openZellij({ ...session, create: false }, group, true)).pane).not.toBe(pane)
  // Detached from, it stays to say so.
  const other = control.focusedPane()!
  await control.sendText(other, "")
  fake.panes.get(other)?.hooks.session({ type: "exited", code: 0, signal: null })
  expect(store.getState().panes[other]?.state).toBe("ended")
  // Not used, so the key goes to the program itself.
  expect(runAction(control, "nextWord")).toBe(false)
  fake.busy.push(pane)
  value(await control.closePane(pane))
  expect(store.getState().question).toBeNull()
})

test("going to a pane attaches once, types in that pane first and then asks Zellij", async () => {
  const { control, fake, store, asked } = await open()
  const group = { key: "here", name: "This computer", machine: null, profile: null }
  const session = { program: "/opt/zellij", name: "forest", create: false, revive: false }
  const { pane } = value(control.openZellij(session, group))
  value(await control.sendText(pane, ""))
  Object.assign(fake.panes.get(pane) ?? {}, { takesOver: true })
  control.zellij.follow()
  await settled()
  value(await control.goZellij(session, group, { tab: 4, pane: 7 }))
  expect(fake.panes.get(pane)?.sent).toBe(I_AM_HERE)
  expect(asked.zellij).toEqual([{ name: "forest", action: { type: "go", tab: 4, pane: 7 } }])
  expect(Object.keys(store.getState().panes).length).toBe(2)
  // Typed into a name, the key is taken back out.
  asked.outcome = { type: "naming" }
  expect((await control.goZellij(session, group, { tab: 4, pane: null })).ok).toBe(false)
  expect(fake.panes.get(pane)?.sent).toBe(I_AM_HERE + I_AM_HERE + TAKE_IT_BACK)
})

test("a session is attached to again after a restart, unless it was detached from", async () => {
  const { control, fake, saved } = await open()
  const group = { key: "here", name: "This computer", machine: null, profile: null }
  const session = { program: "/opt/zellij", name: "forest", create: true, revive: false }
  const { pane } = value(control.openZellij(session, group))
  value(await control.sendText(pane, ""))
  const kept = async () => {
    await control.quit()
    return JSON.stringify(saved.tabs.at(-1))
  }
  expect(await kept()).toContain(`"zellij":{"name":"forest","program":"/opt/zellij"}`)
  fake.panes.get(pane)?.hooks.session({ type: "exited", code: 0, signal: null })
  expect(await kept()).not.toContain("forest")
})

test("only a button that says so brings an ended session back or makes a missing one anew", async () => {
  const { control, fake, store } = await open()
  const group = { key: "here", name: "This computer", machine: null, profile: null }
  const { pane } = value(control.openZellij({ program: "/opt/zellij", name: "forest", create: false, revive: false }, group))
  value(await control.sendText(pane, ""))
  const startedWith = async (code: number) => {
    fake.panes.get(pane)?.hooks.session({ type: "exited", code, signal: null })
    value(await control.restartPane(pane))
    const { create, revive } = fake.panes.get(pane)!.zellij!
    return [create, revive]
  }
  expect(await startedWith(0)).toEqual([false, false])
  expect(await startedWith(255)).toEqual([false, false])
  // Made or brought back, it is a plain attach again the next time.
  expect(await startedWith(6)).toEqual([false, true])
  expect(await startedWith(0)).toEqual([false, false])
  expect(await startedWith(3)).toEqual([true, false])
  expect(store.getState().panes[pane].zellij).toMatchObject({ create: false, revive: false })
})

test("a background pane can be typed into and read without taking the focus", async () => {
  const { control, fake } = await open()
  const front = control.focusedPane()
  const { pane } = value(control.openTab({ focus: false }))
  await settled()
  value(await control.sendText(pane, "ls"))
  value(await control.sendKeys(pane, ["Enter", "Ctrl+C", "Alt+b", "Up"]))
  expect(fake.panes.get(pane)?.sent).toBe("ls\r\x03\x1bb\x1b[A")
  expect(value(control.readScreen(pane))).toBe(`screen of ${pane}`)
  expect(value(control.readScrollback(pane, 20))).toBe(`20 lines of ${pane}`)
  expect(control.focusedPane()).toBe(front)
})

test("wrong requests get a clear error and send nothing", async () => {
  const { control, fake } = await open()
  const pane = control.focusedPane() ?? ""
  value(await control.sendText(pane, ""))
  expect(code(await control.sendText("pane-99", "x"))).toBe("notFound")
  expect(code(await control.sendKeys(pane, ["Enter", "Hyper+Q"]))).toBe("invalid")
  expect(code(control.readScrollback(pane, 0))).toBe("invalid")
  expect(code(control.readScrollback(pane, 1e9))).toBe("invalid")
  expect(code(control.openTab({ profile: "gone" }))).toBe("notFound")
  expect(code(control.splitPane(pane, "row", { profile: "gone" }))).toBe("notFound")
  expect(code(await control.closeTab("tab-99"))).toBe("notFound")
  expect(code(await control.restartPane(pane))).toBe("invalid")
  expect(fake.panes.get(pane)?.sent).toBe("")
})

test("a program that couldn't start leaves its reason and can be started again", async () => {
  const { control, fake } = await open({ startError: "zsh wasn’t found" })
  const pane = control.focusedPane() ?? ""
  const first = await control.sendText(pane, "x")
  expect(first).toEqual({ ok: false, error: { code: "failed", message: "zsh wasn’t found" } })
  expect(code(await control.sendText(pane, "x"))).toBe("notRunning")
  fake.startError = undefined
  value(await control.restartPane(pane))
  value(await control.sendText(pane, "x"))
  expect(fake.panes.get(pane)?.sent).toBe("x")
})

test("splits share the tab, and closing one releases only its own terminal", async () => {
  const { control, fake, events } = await open()
  const first = control.focusedPane() ?? ""
  await control.sendText(first, "")
  const { pane: second } = value(control.splitPane(first, "row"))
  await control.sendText(second, "")
  expect(control.listTabs().map((tab) => tab.panes.map((pane) => pane.id))).toEqual([[first, second]])
  expect(control.focusedPane()).toBe(second)
  value(control.focusNeighbour(second, "left"))
  expect(control.focusedPane()).toBe(first)
  value(await control.closePane(second))
  expect(fake.panes.get(second)?.disposed).toBe(true)
  expect(fake.panes.get(first)?.disposed).toBe(false)
  expect(events).toContainEqual({ type: "paneClosed", pane: second })
})

test("what is selected at the prompt is copied by the shell, and Ctrl+C interrupts only without it", async () => {
  const { control, fake, store } = await open()
  const { pane } = value(control.openTab())
  await control.sendText(pane, "")
  const { hooks } = fake.panes.get(pane)!
  expect(control.hasSelection(pane)).toBe(false)
  expect(code(await control.copySelection(pane))).toBe("invalid")
  expect(store.getState().notice?.text).toBe("Nothing is selected.")
  hooks.session({ type: "line", line: "selected" })
  expect(control.hasSelection(pane)).toBe(true)
  value(await control.copySelection(pane))
  value(await control.copySelection(pane, { clear: true }))
  expect(fake.panes.get(pane)?.sent).toBe("\x1b[7777;1~\x1b[7777;2~")
  hooks.session({ type: "commandStarted" })
  expect(control.hasSelection(pane)).toBe(false)
})

test("closing the focused pane moves the focus to the one beside it", async () => {
  const { control } = await open()
  const first = control.focusedPane() ?? ""
  const { pane: second } = value(control.splitPane(first, "row"))
  const { pane: third } = value(control.splitPane(second, "column"))
  value(await control.closePane(third))
  expect(control.focusedPane()).toBe(second)
})

test("a closed tab follows the user's own edits of its profile, but not what a sync brings", async () => {
  const led = (host: string): Profile => ({ ...server, target: { type: "ssh", host, user: "", port: null, identityFiles: [], jumps: [] } })
  const reopened = async (edit: (opened: Awaited<ReturnType<typeof open>>) => unknown) => {
    const opened = await open({ profiles: [led("a.test")] })
    const { control, store } = opened
    const { pane } = value(control.openTab({ profile: "server" }))
    await control.sendText(pane, "")
    value(await control.closeTab(control.listTabs().find((tab) => tab.active)?.id ?? "", { force: true }))
    await edit(opened)
    value(await control.reopenTab())
    const again = control.focusedPane() ?? ""
    await control.sendText(again, "")
    return store.getState().panes[again].error
  }
  expect(await reopened(({ control }) => control.changeSettings({ profiles: [led("b.test")] }))).toBeNull()
  expect(await reopened(({ control, store }) => control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, profiles: [led("b.test")] } }))).toContain("was changed")
})

test("closing a busy tab asks, and only a yes closes it", async () => {
  const { control, store, fake } = await open()
  const [tab] = control.listTabs()
  await control.sendText(tab.panes[0].id, "")
  fake.busy = [tab.panes[0].id]
  const refused = control.closeTab(tab.id)
  await settled()
  expect(store.getState().question?.detail).toBe("vim is still running. Closing stops it.")
  store.getState().question?.answer(false)
  expect(code(await refused)).toBe("refused")
  expect(control.listTabs()).toHaveLength(1)
  const accepted = control.closeTab(tab.id)
  await settled()
  store.getState().question?.answer(true)
  value(await accepted)
  expect(control.listTabs()).toHaveLength(0)
})

test("a question about a running program goes away when the program ends", async () => {
  const { control, store, fake } = await open()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  fake.busy = [pane]
  const closing = control.closeTab(control.listTabs()[0].id)
  await settled()
  expect(store.getState().question).not.toBeNull()
  fake.panes.get(pane)?.hooks.session({ type: "exited", code: null, signal: 9 })
  value(await closing)
  expect(store.getState().question).toBeNull()
  expect(control.listTabs()).toHaveLength(0)
})

test("a login that is still being tried closes without a question", async () => {
  const { control, store, fake } = await open()
  const { tab, pane } = value(control.openTab({ profile: "server" }))
  await control.sendText(pane, "")
  fake.busy = [pane]
  value(await control.closeTab(tab))
  expect(store.getState().question).toBeNull()
})

test("a closed tab comes back with its name, splits and folders", async () => {
  const { control, fake } = await open()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  fake.panes.get(pane)?.hooks.session({ type: "workingDirectory", path: "/srv/example" })
  value(control.splitPane(pane, "column"))
  const [tab] = control.listTabs()
  value(control.renameTab(tab.id, "  work "))
  value(await control.closeTab(tab.id))
  value(await control.reopenTab())
  const [again] = control.listTabs()
  expect(again.title).toBe("work")
  expect(again.panes.map((each) => each.workingDirectory)).toEqual(["/srv/example", "/srv/example"])
  expect(code(await control.reopenTab())).toBe("notFound")
})

test("restored tabs start only when they are used", async () => {
  const saved = (cwd: string) => ({ name: null, root: { type: "pane" as const, profile: "deleted", cwd, way: null } })
  const { control } = await open({ tabs: { tabs: [saved("/a"), saved("/b")], active: 1 } })
  const [first, second] = control.listTabs()
  expect(second.active).toBe(true)
  expect(first.panes[0]).toMatchObject({ state: "waiting", profile: null, title: "a" })
  expect(code(control.readScreen(first.panes[0].id))).toBe("notRunning")
  value(await control.sendText(first.panes[0].id, ""))
  expect(control.listTabs()[0].panes[0].state).toBe("running")
})

test("a command from outside gets its own tab beside the restored ones, and is not saved", async () => {
  const tabs: SavedTabs = { tabs: [{ name: "old", root: { type: "pane", profile: null, cwd: "/old", way: null } }], active: 0 }
  const { control, fake } = await open({ tabs, openedWith: { command: ["/usr/bin/htop", "-d", "5"], profile: null, cwd: "/work" } })
  const [old, added] = control.listTabs()
  expect(old).toMatchObject({ title: "old", active: false })
  expect(added).toMatchObject({ title: "htop", active: true })
  await control.sendText(added.panes[0].id, "q")
  expect(fake.panes.get(added.panes[0].id)?.command).toEqual(["/usr/bin/htop", "-d", "5"])
  await control.quit()
  expect(JSON.stringify(fake.saved.tabs.at(-1))).not.toContain("htop")
  expect(control.openTab({ profile: "server", command: ["ls"] }).ok).toBe(false)
})

test("a saved server can be asked for from outside, and one that is gone still leaves a tab", async () => {
  const asked = (profile: string) => ({ openedWith: { command: null, profile, cwd: "/work" } })
  const { control } = await open(asked("server"))
  expect(control.listTabs()).toHaveLength(1)
  expect(control.listTabs()[0].panes[0]).toMatchObject({ profile: "server" })
  const gone = await open(asked("gone"))
  expect(gone.control.listTabs()).toHaveLength(1)
  expect(gone.control.listTabs()[0].panes[0].profile).toBeNull()
})

test("events tell when commands run and how they ended", async () => {
  const { control, events, fake } = await open()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  const hooks = fake.panes.get(pane)?.hooks
  hooks?.session({ type: "commandStarted" })
  expect(control.listTabs()[0].panes[0].commandRunning).toBe(true)
  hooks?.session({ type: "commandFinished", code: 2 })
  expect(control.listTabs()[0].panes[0]).toMatchObject({ commandRunning: false, lastExitCode: 2 })
  expect(events.filter((event) => event.type.startsWith("command"))).toMatchObject([
    { type: "commandStarted", pane },
    { type: "commandFinished", pane, code: 2 },
  ])
})

test("a shell that was typed in closes with its tab, however soon", async () => {
  const { control, fake } = await open()
  const ended = async (typed: boolean) => {
    const { pane } = value(control.openTab())
    await control.sendText(pane, "")
    if (typed) fake.panes.get(pane)?.hooks.typed("exit\r")
    fake.panes.get(pane)?.hooks.session({ type: "exited", code: 1, signal: null })
    await settled()
    return !control.listTabs().some((tab) => tab.panes[0].id === pane)
  }
  expect(await ended(true)).toBe(true)
  expect(await ended(false)).toBe(false)
})

test("a closed tab comes back to its place", async () => {
  const { control } = await open()
  for (let n = 0; n < 3; n++) value(control.openTab())
  const names = ["a", "b", "c", "d"]
  control.listTabs().forEach(({ id }, index) => control.renameTab(id, names[index]))
  value(await control.closeTab(control.listTabs()[1].id))
  value(control.focusTab(control.listTabs()[2].id))
  value(await control.reopenTab())
  expect(control.listTabs().map(({ title, active }) => [title, active])).toEqual([["a", false], ["b", true], ["c", false], ["d", false]])
})

test("a new release shows its card once, installs when told and restarts", async () => {
  const { control, store, backend, fake, saved } = await open()
  const now = () => store.getState().update
  const release = { version: "9.9.9", page: "https://example.test/", installable: true }
  backend.checkUpdate = async () => null
  value(await control.checkUpdates())
  expect([now(), store.getState().looked]).toEqual([null, { busy: false, at: expect.any(Number), error: null }])
  backend.checkUpdate = async () => release
  value(await control.checkUpdates())
  expect(now()).toMatchObject({ version: "9.9.9", step: "found", open: true })
  control.showUpdate(false)
  await settled()
  expect(saved.settings.at(-1)?.updateSeen).toBe("9.9.9")
  value(await control.checkUpdates())
  expect(now()?.open).toBe(false)
  // No password given, then a failure, then it works.
  backend.installUpdate = async () => false
  value(await control.installUpdate())
  expect(now()?.step).toBe("found")
  backend.installUpdate = async () => Promise.reject("It broke.")
  expect(code(await control.installUpdate())).toBe("failed")
  expect(now()?.step).toBe("found")
  backend.installUpdate = async (progress) => {
    progress(0.5)
    expect(now()).toMatchObject({ step: "installing", share: 0.5 })
    return true
  }
  value(await control.installUpdate())
  expect(now()).toMatchObject({ step: "ready", open: true })
  value(await control.checkUpdates())
  expect(now()?.step).toBe("ready")
  value(await control.quit(true))
  expect(fake.quit).toBe(true)
})

test("looking for updates by itself can be turned off and stays quiet about failures", async () => {
  const { control, store, backend } = await open()
  let looks = 0
  backend.checkUpdate = async () => {
    looks++
    throw "Couldn’t reach GitHub to look for updates."
  }
  value(await control.checkUpdates())
  expect(store.getState().looked).toEqual({ busy: false, at: null, error: null })
  value(await control.changeSettings({ checkUpdates: false }))
  value(await control.checkUpdates())
  expect(looks).toBe(1)
  expect(code(await control.checkUpdates(true))).toBe("failed")
  expect(store.getState().looked.error).toBe("Couldn’t reach GitHub to look for updates.")
})

test("several tabs close at once, without starting any of them", async () => {
  const saved = (cwd: string) => ({ name: null, root: { type: "pane" as const, profile: null, cwd, way: null } })
  const five = () => open({ tabs: { tabs: ["/a", "/b", "/c", "/d", "/e"].map(saved), active: 4 } })
  const titles = (control: Control) => control.listTabs().map((tab) => tab.title).join("")
  for (const [which, left, active] of [["left", "cde", "e"], ["right", "abc", "c"], ["others", "c", "c"], ["all", "", undefined]] as const) {
    const { control, fake } = await five()
    await settled()
    const started = [...fake.panes.values()].filter((pane) => pane.running).length
    value(await control.closeTabs(which, control.listTabs()[2].id))
    await settled()
    expect(titles(control)).toBe(left)
    expect(control.listTabs().find((tab) => tab.active)?.title).toBe(active)
    expect([...fake.panes.values()].filter((pane) => pane.running).length - started).toBeLessThanOrEqual(active === "c" ? 1 : 0)
    while (control.canReopen()) value(await control.reopenTab())
    expect(titles(control)).toBe("abcde")
  }
})

test("closing several busy tabs asks once, and no keeps them all", async () => {
  const { control, store, fake } = await open()
  for (let n = 0; n < 2; n++) value(control.openTab())
  const panes = control.listTabs().map((tab) => tab.panes[0].id)
  for (const pane of panes) await control.sendText(pane, "")
  fake.busy = panes.slice(0, 2)
  const refused = control.closeTabs("all")
  await settled()
  expect(store.getState().question).toMatchObject({ title: "Close 3 tabs?", detail: "2 programs are still running. Closing stops them.", confirm: "Close tabs" })
  store.getState().question?.answer(false)
  expect(code(await refused)).toBe("refused")
  expect(control.listTabs()).toHaveLength(3)
  const accepted = control.closeTabs("all")
  await settled()
  store.getState().question?.answer(true)
  value(await accepted)
  expect(control.listTabs()).toHaveLength(0)
})

test("a tab is duplicated beside it with its name, splits and folders", async () => {
  const { control, fake } = await open()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  fake.panes.get(pane)?.hooks.session({ type: "workingDirectory", path: "/srv/example" })
  value(control.splitPane(pane, "row"))
  const [first] = control.listTabs()
  value(control.renameTab(first.id, "work"))
  value(control.openTab())
  value(control.duplicateTab(first.id))
  const tabs = control.listTabs()
  expect(tabs.map((tab) => [tab.title, tab.panes.length, tab.active])).toEqual([["work", 2, false], ["work", 2, true], [tabs[2].title, 1, false]])
  expect(tabs[1].panes.map((each) => each.workingDirectory)).toEqual(["/srv/example", "/srv/example"])
  expect(new Set(tabs.flatMap((tab) => tab.panes.map((each) => each.id))).size).toBe(5)
})

test("a pane moves to a tab of its own and goes on running", async () => {
  const { control, fake } = await open()
  const first = control.focusedPane() ?? ""
  const { pane } = value(control.splitPane(first, "row"))
  await control.sendText(pane, "")
  value(control.movePaneToTab(pane))
  expect(control.listTabs().map((tab) => tab.panes.map((each) => each.id))).toEqual([[first], [pane]])
  expect(control.focusedPane()).toBe(pane)
  expect(fake.panes.get(pane)).toMatchObject({ running: true, disposed: false })
})

test("closed panes and tabs come back in turn, each to its old spot", async () => {
  const { control, fake, store } = await open()
  const first = control.focusedPane() ?? ""
  const { pane: second } = value(control.splitPane(first, "row"))
  const { pane: third } = value(control.splitPane(second, "column"))
  await control.sendText(second, "")
  fake.panes.get(second)?.hooks.session({ type: "workingDirectory", path: "/srv/example" })
  const [{ id: tab }] = control.listTabs()
  const { root } = store.getState().tabs[0]
  if (root.type !== "split") throw new Error("It isn’t split.")
  value(control.setSplitRatio(tab, root.id, 0.3))
  value(control.setSplitRatio(tab, root.second.id, 0.8))
  const shape = () => JSON.stringify(store.getState().tabs[0].root).replace(/"(pane|split)-\d+"/g, "0")
  const before = shape()
  value(await control.closePane(second))
  value(await control.closePane(third))
  value(await control.closeTab(tab))
  value(await control.reopenTab())
  expect(control.listTabs()[0].panes).toHaveLength(1)
  value(await control.reopenTab())
  value(await control.reopenTab())
  expect(shape()).toBe(before)
  const [, back] = control.listTabs()[0].panes
  expect(back).toMatchObject({ workingDirectory: "/srv/example", focused: true })
  expect(code(await control.reopenTab())).toBe("notFound")
})

test("mouse and keys stop a divider at the same place, and only they change shares", async () => {
  const { control, store } = await open()
  const first = control.focusedPane() ?? ""
  const size = { width: 1000, height: 600 }
  control.measurePanes(() => size)
  value(control.splitPane(first, "row"))
  const [{ id: tab }] = control.listTabs()
  const split = () => {
    const { root } = store.getState().tabs[0]
    if (root.type !== "split") throw new Error("It isn’t split.")
    return root
  }
  value(control.setSplitRatio(tab, split().id, 0))
  expect(split().ratio).toBeCloseTo(0.12)
  value(control.setSplitRatio(tab, split().id, 0.5))
  for (let press = 0; press < 20; press++) value(control.resizePane(first, "row", -1))
  expect(split().ratio).toBeCloseTo(0.12)
  size.width = 500
  value(control.resizePane(first, "row", -1))
  expect(split().ratio).toBeCloseTo(0.12)
  value(control.splitPane(first, "row"))
  expect(split().ratio).toBeCloseTo(0.12)
})

test("a new shell starts in the folder of the pane in use, but not in a server's", async () => {
  const { control, fake, store } = await open()
  const first = control.focusedPane() ?? ""
  await control.sendText(first, "")
  fake.panes.get(first)?.hooks.session({ type: "workingDirectory", path: "/srv/example" })
  const { pane } = value(control.openShell())
  expect(store.getState().panes[pane].cwd).toBe("/srv/example")
  const server = value(control.openTab({ profile: "server", cwd: "/there" }))
  expect(control.focusedPane()).toBe(server.pane)
  const { pane: here } = value(control.openShell())
  expect(store.getState().panes[here].cwd).toBeNull()
})

test("Ctrl+D closes a pane only once its program has ended", async () => {
  const { control, fake } = await open()
  const { tab, pane } = value(control.openTab({ profile: "server" }))
  await control.sendText(pane, "")
  fake.panes.get(pane)?.hooks.close()
  await settled()
  expect(control.listTabs().some(({ id }) => id === tab)).toBe(true)
  fake.panes.get(pane)?.hooks.session({ type: "exited", code: 255, signal: null })
  fake.panes.get(pane)?.hooks.close()
  await settled()
  expect(control.listTabs().some(({ id }) => id === tab)).toBe(false)
})

test("a finished login closes, a lost one stays with its reason", async () => {
  const { control, fake } = await open()
  const login = async () => {
    const { pane } = value(control.openTab({ profile: "server" }))
    await control.sendText(pane, "")
    expect(control.listTabs().find((tab) => tab.active)?.panes[0].state).toBe("connecting")
    fake.panes.get(pane)?.hooks.session({ type: "connected", machine: "server-1" })
    return pane
  }
  const finished = await login()
  fake.panes.get(finished)?.hooks.session({ type: "exited", code: 1, signal: null })
  await settled()
  expect(control.listTabs()).toHaveLength(1)
  const lost = await login()
  fake.panes.get(lost)?.hooks.session({ type: "exited", code: 255, signal: null })
  await settled()
  expect(control.listTabs().find((tab) => tab.active)?.panes[0]).toMatchObject({ id: lost, state: "ended" })
})

test("a pinned server stays, through its panes and its connections", async () => {
  const { control, fake, store } = await open()
  const place = () => toolPlace(store.getState())
  const login = async (machine: string) => {
    const { pane } = value(control.openTab({ profile: "server" }))
    await control.sendText(pane, "")
    fake.panes.get(pane)?.hooks.session({ type: "connected", machine })
    return pane
  }
  const first = await login("server-1")
  const { key } = place()
  value(control.togglePin())
  expect(place().key).toBe(key)
  expect(fake.kept.at(-1)?.machine).toBe("server-1")
  value(await control.closePane(first, { force: true }))
  expect(control.placeOf().machine.id).toBeNull()
  expect(place()).toMatchObject({ machine: { id: "server-1", name: "Example" }, problem: null })
  value(await control.changeSettings({ profiles: [{ ...server, name: "Birch" }] }))
  expect(place().machine.name).toBe("Birch")

  // It closes for good. Nothing logs in by itself, but the next login there is taken.
  fake.kept.at(-1)?.ended()
  expect(place()).toMatchObject({ problem: "The connection to Birch has closed.", step: "open" })
  value(control.connectTools())
  await settled()
  const second = control.focusedPane() ?? ""
  await control.sendText(second, "")
  expect(place()).toMatchObject({ step: "show", login: second })
  fake.panes.get(second)?.hooks.session({ type: "connected", machine: "server-2" })
  expect(place()).toMatchObject({ machine: { id: "server-2" }, problem: null, key })
  expect(fake.kept.at(-1)?.machine).toBe("server-2")

  // The end of what was kept before says nothing about this one.
  fake.kept[0].ended()
  expect(place().problem).toBeNull()

  // The same profile leading elsewhere is another server.
  const target = { ...server.target, host: "other.test" } as Profile["target"]
  value(await control.changeSettings({ profiles: [{ ...server, target }] }))
  expect(place()).toMatchObject({ machine: { id: "server-2" }, problem: null })
  value(await control.closePane(second, { force: true }))
  fake.kept.at(-1)?.ended()
  await login("server-3")
  expect(place()).toMatchObject({ machine: { id: "server-2" }, step: null })
  expect(place().problem).toContain("was changed")
  value(await control.changeSettings({ profiles: [] }))
  expect(place()).toMatchObject({ problem: "The connection to Birch has closed.", step: null })

  value(control.togglePin())
  expect(place().machine.id).toBe("server-3")
  expect(place().key).not.toBe(key)
  expect(fake.kept.at(-1)?.machine).toBeNull()
})

test("a server whose connection can't be kept lasts as long as its panes, and this computer always", async () => {
  const { control, fake, store, backend } = await open()
  const place = () => toolPlace(store.getState())
  value(control.togglePin())
  const { pane } = value(control.openTab({ profile: "server" }))
  await control.sendText(pane, "")
  expect(place()).toMatchObject({ machine: { id: null }, problem: null })
  value(control.togglePin())
  expect(code(control.togglePin())).toBe("failed")
  backend.keepServer = async () => {
    throw new Error("no")
  }
  fake.panes.get(pane)?.hooks.session({ type: "connected", machine: "server-1" })
  value(control.togglePin())
  await settled()
  expect(place()).toMatchObject({ machine: { id: "server-1" }, problem: null })
  value(control.focusTab(control.listTabs()[0].id))
  fake.panes.get(pane)?.hooks.session({ type: "exited", code: 255, signal: null })
  expect(place()).toMatchObject({ step: "reconnect", login: pane })
  const { key } = place()
  expect(key).not.toBe("here")
  value(control.togglePin())
  value(control.focusPane(pane))
  expect(place().key).toBe(key)
  // While it logs in it has no connection, and must not pass for this computer.
  value(await control.restartPane(pane))
  expect(place()).toMatchObject({ machine: { id: null }, key })
  expect(place().problem).toContain("isn’t connected yet")
})

test("a key for pasting is the program's when it has the screen or there is no text", async () => {
  const { control, fake, store } = await open()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  let given = 0
  const giveKey = () => void given++
  fake.clipboard = "maple"
  expect(await control.pasteOrGiveKey(pane, giveKey)).toMatchObject({ ok: true })
  expect(fake.panes.get(pane)?.sent).toBe("<maple>")
  expect(given).toBe(0)
  fake.clipboard = ""
  expect(await control.pasteOrGiveKey(pane, giveKey)).toMatchObject({ ok: true })
  expect(given).toBe(1)
  expect(store.getState().notice).toBeNull()
  Object.assign(fake.panes.get(pane) ?? {}, { takesOver: true })
  expect(control.pasteOrGiveKey(pane, giveKey)).toBe(false)
  expect(await control.paste(pane)).toMatchObject({ ok: false })
  expect(store.getState().notice?.text).toBe("There is no text on the clipboard.")
})

test("copy, paste and the switch of tab layout go through the backend", async () => {
  const { control, fake, store } = await open()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  value(await control.copySelection(pane))
  expect(fake.clipboard).toBe("chosen")
  value(await control.paste(pane))
  expect(fake.panes.get(pane)?.sent).toBe("<chosen>")
  value(await control.toggleTabLayout())
  expect(store.getState().settings.tabLayout).toBe("left")
  expect(fake.saved.settings.at(-1)?.tabLayout).toBe("left")
  expect(fake.panes.get(pane)?.disposed).toBe(false)
})

test("quitting saves the tabs first, and waits for an answer when a program runs", async () => {
  const { control, fake, store } = await open()
  const pane = control.focusedPane() ?? ""
  await control.sendText(pane, "")
  fake.busy = [pane]
  const quitting = control.quit()
  await settled()
  expect(fake.quit).toBe(false)
  store.getState().question?.answer(true)
  value(await quitting)
  expect(fake.quit).toBe(true)
  expect(fake.saved.tabs.at(-1)?.tabs).toHaveLength(1)
})

test("Docker stays on the machine it was started on, and never falls back to this computer", async () => {
  const { control, store, backend } = await open()
  const did: string[] = []
  backend.dockerAct = async (machine, kind, action, id) => void did.push(`${machine} ${action} ${kind} ${id}`)
  const local = control.focusedPane() ?? ""
  const { pane } = value(control.openTab({ profile: "server" }))
  await control.sendText(pane, "")
  expect(control.placeOf()).toMatchObject({ machine: { id: null }, state: "connecting" })
  expect(control.placeOf().problem).toContain("isn’t connected yet")
  store.setState(({ panes }) => ({ panes: { ...panes, [pane]: { ...panes[pane], state: "running", machine: "server-7" } } }))
  const { machine, problem } = control.placeOf()
  expect(problem).toBeNull()

  const removing = control.dockerAct(machine, "container", "remove", "web")
  expect(store.getState().question?.title).toBe(`Remove this container from ${machine.name}?`)
  control.focusPane(local)
  expect(control.placeOf().machine.name).toBe("this computer")
  store.getState().question?.answer(true)
  await removing
  expect(did).toEqual(["server-7 remove container web"])

  await control.changeSettings({ profiles: [] })
  expect(control.placeOf(pane).machine).toEqual(machine)
  store.setState(({ panes }) => ({ panes: { ...panes, [pane]: { ...panes[pane], state: "ended" } } }))
  expect(control.placeOf(pane).problem).toContain("isn’t connected")
})

test("a new attempt takes away what the earlier one said, and nothing else", async () => {
  const { control, store, backend } = await open()
  const machine = control.placeOf().machine
  const parts = { services: [], secrets: [], configs: [], networks: [] }
  const question = { title: "Remove?", detail: "", confirm: "Remove" }
  let left = [{ kind: "secret", name: "key", reason: "used" }]
  backend.dockerRemoveStack = async () => left
  const remove = async (stack: string, answer = true) => {
    const removing = control.dockerRemoveStack(machine, stack, parts, question, () => `${stack} is still there`)
    store.getState().question?.answer(answer)
    await removing
  }
  const said = () => store.getState().notice?.text ?? null
  await remove("grove")
  expect(said()).toBe("grove is still there")
  left = []
  await remove("forest")
  await remove("grove", false)
  expect(said()).toBe("grove is still there")
  await remove("grove")
  expect(said()).toBeNull()
  control.notify("Something else")
  await remove("grove")
  expect(said()).toBe("Something else")
})

test("one look at a machine at a time, and none stands in for another", async () => {
  const { control, backend } = await open()
  const asked: (string | null)[] = []
  const answers: ((cpu: number) => void)[] = []
  backend.systemSample = (machine) => {
    asked.push(machine)
    return new Promise((resolve) => answers.push((cpu) => resolve({ cpu } as never)))
  }
  const far = { id: "server-7", name: "maple" }
  const looks = [control.systemSample(far), control.systemSample(far), control.systemSample({ id: null, name: "this computer" })]
  expect(asked).toEqual(["server-7", null])
  answers[0](1)
  answers[1](2)
  expect((await Promise.all(looks)).map((look) => value(look).cpu)).toEqual([1, 1, 2])
  void control.systemSample(far)
  expect(asked).toHaveLength(3)
})

test("a dragged width shows at once, and is saved only when it is let go", async () => {
  const { control, store, fake } = await open()
  const before = fake.saved.settings.length
  control.resize({ part: "toolWidth", width: 500 })
  expect(widthOf(store.getState(), "toolWidth")).toBe(500)
  expect(fake.saved.settings).toHaveLength(before)
  value(await control.changeSettings({ toolWidth: 500 }))
  control.resize(null)
  expect(fake.saved.settings.at(-1)?.toolWidth).toBe(500)
  expect(widthOf(store.getState(), "toolWidth")).toBe(500)
})

test("what a sync brings in during a save is shown after it, and an older answer is not", async () => {
  const { control, store } = await open()
  const now = () => store.getState().settings
  const saving = control.changeSettings({ fontSize: 20 })
  // Rust had this before the save reached it, so it doesn't have the change yet.
  control.settingsArrived({ revision: 2, settings: { ...settings, copyOnSelect: false } })
  expect([now().fontSize, now().copyOnSelect]).toEqual([20, true])
  control.settingsArrived({ revision: 9, settings: { ...settings, fontSize: 20, copyOnSelect: false } })
  await saving
  expect([now().fontSize, now().copyOnSelect]).toEqual([20, false])
  control.settingsArrived({ revision: 3, settings })
  expect(now().fontSize).toBe(20)
})

test("a change that couldn't be saved doesn't stay on the screen", async () => {
  const { control, store, backend } = await open()
  backend.saveSettings = async () => {
    throw new Error("The disk is full.")
  }
  expect((await control.changeSettings({ fontSize: 20 })).ok).toBe(false)
  expect(store.getState().settings.fontSize).toBe(13)
})

test("quick changes are saved one after the other", async () => {
  const { control, store, backend } = await open()
  const asked: (() => void)[] = []
  const order: number[] = []
  backend.saveSettings = async (_, next) => {
    order.push(next.fontSize)
    await new Promise<void>((resolve) => asked.push(resolve))
    return { revision: 1 + order.length, settings: next }
  }
  const saves = [control.changeSettings({ fontSize: 14 }), control.changeSettings({ fontSize: 15 })]
  await settled()
  expect(order).toEqual([14])
  asked[0]()
  await saves[0]
  await settled()
  asked[1]()
  await saves[1]
  expect([order, store.getState().settings.fontSize]).toEqual([[14, 15], 15])
})

test("a restored tab whose profile was changed elsewhere waits for the user", async () => {
  const led = (host: string): Profile => ({ ...server, target: { type: "ssh", host, user: "", port: null, identityFiles: [], jumps: [{ type: "profile", id: "gate" }] } })
  const gate = (host: string): Profile => ({ ...server, id: "gate", target: { type: "ssh", host, user: "", port: null, identityFiles: [], jumps: [] } })
  const first = await open({ profiles: [led("a.test"), gate("gate.test")] })
  const { pane } = value(first.control.openTab({ profile: "server" }))
  await first.control.sendText(pane, "")
  await first.control.quit()
  const root = first.fake.saved.tabs.at(-1)?.tabs.at(-1)?.root
  if (!root) throw new Error("no tab was saved")
  const again = async (profiles: Profile[]) => {
    const opened = await open({ profiles, tabs: { tabs: [{ name: null, root }], active: 0 } })
    const pane = opened.control.focusedPane() ?? ""
    const sent = await opened.control.sendText(pane, "")
    return { ...opened, pane, sent }
  }
  expect((await again([led("a.test"), gate("gate.test")])).sent.ok).toBe(true)
  for (const profiles of [[led("b.test"), gate("gate.test")], [led("a.test"), gate("other.test")]]) {
    const { control, fake, pane, sent } = await again(profiles)
    expect([code(sent), fake.panes.get(pane)?.running ?? false]).toEqual(["refused", false])
    value(await control.restartPane(pane))
    expect(fake.panes.get(pane)?.running).toBe(true)
  }
  // What the user changes here is no surprise at the next start.
  const own = await open({ profiles: [led("a.test"), gate("gate.test")], tabs: { tabs: [{ name: null, root }], active: 0 } })
  await own.control.changeSettings({ profiles: [led("b.test"), gate("gate.test")] })
  value(await own.control.sendText(own.control.focusedPane() ?? "", ""))
})

test("saving a profile changes only what was edited, also when a sync changed it meanwhile", async () => {
  const { control, store, fake } = await open()
  const arrives = (profiles: Profile[]) => control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, profiles } })
  const moved: Profile = { ...server, target: { type: "ssh", host: "moved.test", user: "", port: null, identityFiles: [], jumps: [] } }
  arrives([moved])
  value(await control.saveProfile({ ...server, name: "Mine" }, server))
  expect(store.getState().settings.profiles).toEqual([{ ...moved, name: "Mine" }])
  const saves = fake.saved.settings.length
  value(await control.saveProfile({ ...server }, server))
  expect(fake.saved.settings).toHaveLength(saves)
})

test("a profile deleted meanwhile comes back only when it was edited, and a new one is added", async () => {
  const { control, store } = await open()
  const names = () => store.getState().settings.profiles.map(({ name }) => name)
  control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, profiles: [] } })
  expect(code(await control.saveProfile({ ...server }, server))).toBe("notFound")
  expect(names()).toEqual([])
  control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, profiles: [] } })
  value(await control.saveProfile({ ...server, name: "Mine" }, server))
  value(await control.saveProfile({ ...server, id: "new", name: "New" }, null))
  expect(names()).toEqual(["Mine", "New"])
})

test("a tab from before ways were saved waits too when its profile changes before it is looked at", async () => {
  const pane = (profile: string | null) => ({ name: null, root: { type: "pane" as const, profile, cwd: "/a", way: null } })
  const { control, store } = await open({ tabs: { tabs: [pane("server"), pane("server"), pane(null)], active: 2 } })
  const [first, second] = control.listTabs().map(({ panes }) => panes[0].id)
  await control.sendText(first, "")
  expect(store.getState().panes[first].state).not.toBe("ended")
  const moved: Profile = { ...server, target: { type: "ssh", host: "moved.test", user: "", port: null, identityFiles: [], jumps: [] } }
  control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, profiles: [moved] } })
  await control.sendText(second, "")
  expect(store.getState().panes[second]).toMatchObject({ state: "ended", error: expect.stringContaining("was changed") })
})

test("only the user's own Enter fills in a saved sudo password", async () => {
  const { control, store, fake } = await open()
  const pane = control.focusedPane() ?? ""
  value(await control.sendText(pane, "sudo ls"))
  const hooks = fake.panes.get(pane)!.hooks
  const ask = (number: number, saved: boolean, refused = false) =>
    hooks.session({ type: "sudo", prompt: { number, user: "ada", server: null, saved, refused } })

  expect(hooks.fill()).toBeNull()
  ask(1, false)
  expect(hooks.fill()).toBeNull()
  ask(2, true, true)
  expect(hooks.fill()).toBeNull()
  ask(3, true)
  value(await control.sendKeys(pane, ["Enter"]))
  value(await control.sendText(pane, "\r"))
  expect(fake.filled).toEqual([])
  hooks.typed("x")
  expect(store.getState().panes[pane].sudo).toBeNull()
  expect(hooks.fill()).toBeNull()
  ask(4, true)
  expect(await hooks.fill()).toBe(true)
  expect(hooks.fill()).toBeNull()
  expect(fake.filled).toEqual([4])

  ask(5, false)
  value(await control.saveSudoPassword(pane, 5, "made up"))
  expect(fake.passwords).toEqual(["made up"])
  expect(fake.filled).toEqual([4, 5])
  ask(6, true)
  value(await control.saveSudoPassword(pane, 6, ""))
  expect(store.getState().panes[pane].sudo?.saved).toBe(false)
  expect(fake.filled).toEqual([4, 5])
  hooks.session({ type: "exited", code: null, signal: 9 })
  expect(store.getState().panes[pane].sudo).toBeNull()
})

test("the search leads back to the settings page it was opened on, unless something is chosen", async () => {
  const { control, store } = await open()
  const view = () => store.getState().view
  control.openSettings("shortcuts")
  control.openSwitcher()
  control.openCommands()
  control.closeSearch()
  expect(view()).toEqual({ type: "settings", section: "shortcuts" })
  control.openSwitcher()
  control.openSettings()
  expect(view()).toEqual({ type: "settings", section: "shortcuts" })
  control.openSwitcher()
  control.showTerminal()
  control.openSwitcher()
  control.closeSearch()
  expect(view()).toEqual({ type: "terminal" })
  control.openSettings()
  expect(view()).toEqual({ type: "settings", section: "shortcuts" })
})

test("a theme that is being edited is still open after a look at the search", async () => {
  const { control, store } = await open()
  value(control.editTheme("default"))
  const shown = themeOf(store.getState())
  control.openSwitcher()
  expect(themeOf(store.getState())).toBe(shown)
  expect(store.getState().draft).not.toBeNull()
  control.closeSearch()
  expect(store.getState().draft).not.toBeNull()
  value(control.changeDraft({ name: "Mine" }))
  control.openSwitcher()
  expect(store.getState().notice).toBeNull()
  control.showTerminal()
  expect(store.getState().notice?.text).toContain("Mine")
})

test("the last used tab is one key away, back and forth, also after a tab closed", async () => {
  const { control, store } = await open()
  const active = () => store.getState().activeTab
  const a = active()
  expect(code(control.focusLastTab())).toBe("notFound")
  expect(store.getState().notice?.text).toBe("No other tab was used yet.")
  const { tab: b } = value(control.openTab())
  const { tab: c } = value(control.openTab())
  value(control.openTab({ focus: false }))
  value(control.focusTab(a ?? ""))
  value(control.focusLastTab())
  expect(active()).toBe(c)
  value(control.focusLastTab())
  expect(active()).toBe(a)
  value(await control.closeTab(c))
  value(control.focusLastTab())
  expect(active()).toBe(b)
})

test("moving past the last pane goes on at the other side, and says so when there is none", async () => {
  const { control, store } = await open()
  const first = control.focusedPane() ?? ""
  const { pane: second } = value(control.splitPane(first, "row"))
  const { pane: third } = value(control.splitPane(second, "row"))
  value(control.focusNeighbour(third, "right"))
  expect(control.focusedPane()).toBe(first)
  value(control.focusNeighbour(first, "left"))
  expect(control.focusedPane()).toBe(third)
  expect(store.getState().notice).toBeNull()
  expect(code(control.focusNeighbour(third, "up"))).toBe("notFound")
  expect(control.focusedPane()).toBe(third)
  expect(store.getState().notice?.text).toBe("There is no other pane in that direction.")
})

test("a server's own address opens that server's port, and every other link stays as it is", async () => {
  const { control, store, fake, backend } = await open()
  const opened: string[] = []
  const asked: string[] = []
  let local = 5173
  let refusal = ""
  backend.openLink = async (url) => void opened.push(url)
  backend.openPort = async (machine, port) => {
    asked.push(`${machine} ${port}`)
    if (refusal) throw refusal
    return local
  }
  const click = async (pane: string, url: string) => {
    store.setState({ notice: null })
    fake.panes.get(pane)!.hooks.link(url)
    await settled()
    return opened.splice(0)
  }
  const here = control.focusedPane() ?? ""
  value(await control.sendText(here, ""))
  const { pane } = value(control.openTab({ profile: "server" }))
  value(await control.sendText(pane, ""))
  const { hooks } = fake.panes.get(pane)!
  const link = "http://localhost:5173/a?b#c"
  expect(await click(pane, link)).toEqual([link])
  expect(hooks.onServer()).toBe(false)

  hooks.session({ type: "connected", machine: "server-1" })
  expect(hooks.onServer()).toBe(true)
  expect(fake.panes.get(here)!.hooks.onServer()).toBe(false)
  expect(await click(here, link)).toEqual([link])
  expect(await click(pane, "https://example.com/")).toEqual(["https://example.com/"])
  expect(asked).toEqual([])

  expect(await click(pane, link)).toEqual([link])
  expect(asked).toEqual(["server-1 5173"])
  expect(store.getState().notice).toBeNull()
  local = 40123
  expect(await click(pane, link)).toEqual(["http://localhost:40123/a?b#c"])
  expect(store.getState().notice?.text).toBe("Port 5173 isn’t available on this computer, so Example’s page opened on port 40123.")

  refusal = "Nothing answers."
  expect(await click(pane, link)).toEqual([])
  expect(store.getState().notice).toMatchObject({ text: refusal, tone: "plain" })
  hooks.session({ type: "connected", machine: null })
  expect(await click(pane, link)).toEqual([])
  expect(store.getState().notice?.text).toContain("can’t be shared")
})

/** A tab with a terminal and a file opened from it. */
async function beside(options: Parameters<typeof open>[0] = {}) {
  const app = await open(options)
  const terminal = app.control.focusedPane() ?? ""
  const opened = value(app.control.openFile("/srv/example/notes.md", { from: terminal, line: 9, column: 4 }))
  await settled()
  return { ...app, terminal, ...opened }
}

test("a file opens beside the terminal, and further files go into the same pane, each once", async () => {
  const { control, store, fake, terminal, pane, file } = await beside()
  expect(control.listTabs()[0].panes).toMatchObject([
    { id: terminal, kind: "terminal", file: null },
    { id: pane, kind: "file", file: "/srv/example/notes.md", title: "notes.md", state: "running", workingDirectory: "/srv/example", focused: true },
  ])
  expect(value(control.openFile("/tmp/other.txt", { from: terminal })).pane).toBe(pane)
  expect(store.getState().panes[pane].files?.open.length).toBe(2)
  expect(value(control.openFile("/srv/example/notes.md", { from: terminal, line: 2 }))).toEqual({ pane, file })
  expect(store.getState().panes[pane].files).toMatchObject({ active: 0, open: [{ line: 2 }, { path: "/tmp/other.txt" }] })
  expect(store.getState().tabs[0].root.type === "split" && store.getState().tabs[0].root).toMatchObject({ direction: "row" })
  expect(fake.panes.has(pane)).toBe(false)
  expect(code(control.openFile(""))).toBe("invalid")
  expect(code(control.openFile("/tmp/x", { from: "pane-99" }))).toBe("notFound")
})

test("a file opens below when there is no room beside", async () => {
  const { control, store } = await open()
  control.measurePanes(() => ({ width: 500, height: 700 }))
  value(control.openFile("/tmp/x"))
  expect(store.getState().tabs[0].root).toMatchObject({ direction: "column" })
})

test("no program can be started, typed into or read in a file pane", async () => {
  const { control, fake, pane, store } = await beside()
  control.attach(pane, {} as HTMLElement)()
  for (const result of [
    await control.sendText(pane, "rm x\r"),
    await control.sendKeys(pane, ["Enter"]),
    await control.stampOf(pane),
    await control.restartPane(pane),
    await control.paste(pane, "text"),
    control.readScreen(pane),
    control.find(pane, "x"),
    control.findCount(pane),
    control.clear(pane),
    control.openFind(pane),
  ])
    expect(result).toEqual({ ok: false, error: { code: "invalid", message: "This pane shows a file, not a terminal." } })
  expect(code(control.askWhy(pane))).toBe("invalid")
  expect(store.getState().finding).toBeNull()
  expect(fake.panes.has(pane)).toBe(false)
})

test("a file pane splits, moves, resizes, maximises and takes the keyboard like any pane", async () => {
  const { control, store, fake, terminal, pane } = await beside()
  let focused = 0
  control.attachView(pane, view({ focus: () => focused++ }))
  value(control.focusNeighbour(pane, "left"))
  value(control.focusNeighbour(terminal, "right"))
  expect(control.focusedPane()).toBe(pane)
  value(control.toggleMaximized(pane))
  expect(store.getState().tabs[0].maximized).toBe(pane)
  value(control.resizePane(pane, "row", 1))
  expect(focused).toBeGreaterThan(1)
  const { pane: shell } = value(control.splitPane(pane, "column"))
  value(await control.sendText(shell, "ls"))
  expect(store.getState().panes[shell]).toMatchObject({ kind: "terminal", cwd: "/srv/example" })
  expect(fake.panes.get(shell)?.sent).toBe("ls")
  value(await control.closePane(terminal))
  value(await control.closePane(shell))
  expect(control.listTabs()[0].title).toBe("notes.md")
  value(control.renameTab(store.getState().tabs[0].id, "reading"))
  expect(control.listTabs()[0].title).toBe("reading")
})

test("unsaved changes are asked about before a pane, a tab or the window closes", async () => {
  const { control, store, fake, pane, file } = await beside()
  value(control.markUnsaved(file, true))
  for (const close of [() => control.closePane(pane), () => control.closeTab(store.getState().tabs[0].id), () => control.quit()]) {
    const closing = close()
    await settled()
    expect(store.getState().question).toMatchObject({ title: "Save changes to \u2068notes.md\u2069?", detail: "It’s on this computer. Without saving, your changes are lost.", confirm: "Save", other: "Don’t save" })
    store.getState().question?.answer(false)
    expect(code(await closing)).toBe("refused")
  }
  expect(store.getState().panes[pane]).toBeDefined()
  expect(fake.quit).toBe(false)
  value(control.markUnsaved(file, false))
  value(await control.closePane(pane))
  expect(store.getState().question).toBeNull()
  expect(code(control.markUnsaved(file, true))).toBe("notFound")
})

test("files come back after closing and in the next session, at their place and never with their contents", async () => {
  const first = await beside()
  value(first.control.markUnsaved(first.file, true))
  const closing = first.control.closePane(first.pane)
  await settled()
  first.store.getState().question?.answer("other")
  value(await closing)
  value(await first.control.reopenTab())
  const back = first.control.focusedPane() ?? ""
  const kept = { path: "/srv/example/notes.md", server: null, profile: null, way: null, line: 9, column: 4 }
  expect(first.store.getState().panes[back]).toMatchObject({ kind: "file", files: { active: 0, open: [{ ...kept, unsaved: false }] } })
  await first.control.quit()
  const tabs = first.fake.saved.tabs.at(-1)!
  expect(tabs.tabs[0].root).toMatchObject({ second: { type: "pane", cwd: "/srv/example", files: { active: 0, open: [kept] } } })
  expect(Object.keys((tabs.tabs[0].root as { second: { files: { open: object[] } } }).second.files.open[0]).sort()).toEqual(Object.keys(kept).sort())
  expect("files" in (tabs.tabs[0].root as { first: object }).first).toBe(false)

  const second = await open({ tabs })
  const [terminal, file] = second.control.listTabs()[0].panes
  expect([terminal.kind, file.kind, file.title]).toEqual(["terminal", "file", "notes.md"])
  expect(second.fake.panes.has(file.id)).toBe(false)
})

test("a pane whose list of files was lost stays a file pane and starts nothing", async () => {
  const saved: SavedTabs = { active: 0, tabs: [{ name: null, root: { type: "pane", profile: "server", cwd: "/srv", way: null, files: { open: [], active: 0 } } }] }
  const { control, fake } = await open({ tabs: saved })
  const [pane] = control.listTabs()[0].panes
  expect(pane).toMatchObject({ kind: "file", title: "File", server: "Example", file: null })
  expect(fake.panes.size).toBe(0)
})

test("a file of a server stays on it: the tools follow, and a terminal beside it logs in there", async () => {
  const { control, store, fake } = await open()
  const { pane: login } = value(control.openTab({ profile: "server" }))
  value(await control.sendText(login, ""))
  fake.panes.get(login)!.hooks.session({ type: "connected", machine: "server-1" })
  const { pane } = value(control.openFile("/etc/motd", { from: login }))
  expect(control.placeOf(pane)).toMatchObject({ machine: { id: "server-1", name: "Example" }, problem: null })
  expect(toolPlace(store.getState())).toMatchObject({ machine: { id: "server-1" }, step: null })
  const { pane: shell } = value(control.splitPane(pane, "row"))
  await settled()
  expect(store.getState().panes[shell]).toMatchObject({ kind: "terminal", profile: "server", server: "Example", cwd: null })
  const tabs = await control.quit().then(() => fake.saved.tabs.at(-1)!)

  const later = await open({ tabs })
  const restored = later.control.listTabs().flatMap((tab) => tab.panes).find((pane) => pane.kind === "file")!
  expect(later.control.placeOf(restored.id)).toMatchObject({ machine: { id: null, name: "Example" }, problem: "Example isn’t connected." })
})

test("a server without a saved profile offers no terminal from its file, but a local shell is still one", async () => {
  const { control, store, fake } = await open()
  const { pane: command } = value(control.openTab({ command: ["sh"], machine: { id: "server-1", name: "Elsewhere" } }))
  await settled()
  const { pane } = value(control.openFile("/etc/motd", { from: command }))
  expect(code(control.splitPane(pane, "row"))).toBe("invalid")
  expect(store.getState().notice?.text).toBe("There is no saved server to open a terminal on Elsewhere with.")
  const { pane: local } = value(control.splitPane(pane, "row", { profile: null }))
  expect(store.getState().panes[local]).toMatchObject({ server: null, cwd: null })
  await control.quit()
  expect(fake.saved.tabs.at(-1)!.tabs.at(-1)!.root).toMatchObject({ first: {}, second: {} })
  expect(JSON.stringify(fake.saved.tabs.at(-1))).toContain('"cwd":null,"way":null,"files"')
})

test("keys for a terminal are left to the file, and lists don't offer them", async () => {
  const { control, store, pane } = await beside()
  for (const id of ["paste", "copy", "selectAll", "clear", "scrollToTop", "previousWord", "deleteLine", "restartPane", "copyOrInterrupt", "pasteOrGiveKey"] as const)
    expect(runAction(control, id)).toBe(false)
  const offered = ACTION_IDS.filter((id) => isUseful(id, store.getState()))
  for (const id of ["paste", "clear", "selectAll", "restartPane"] as const) expect(offered).not.toContain(id)
  for (const id of ["splitRight", "closePane", "find", "maximizePane"] as const) expect(offered).toContain(id)
  expect(control.focusedPane()).toBe(pane)
})

test("the assistant sees what a file pane is, and can't type or read in it", async () => {
  const { control, pane } = await beside()
  const context = { control, signal: new AbortController().signal, machine: HERE }
  const listed = (await TOOLS.list_tabs.run(context)) as { ok: true; value: { panes: unknown[] }[] }
  expect(listed.value[0].panes[1]).toMatchObject({ id: pane, kind: "file", file: "/srv/example/notes.md" })
  for (const result of [
    await TOOLS.run_command.run(context, { pane, command: "ls" }),
    await TOOLS.type_text.run(context, { pane, text: "x" }),
    await TOOLS.press_keys.run(context, { pane, keys: ["Enter"] }),
    TOOLS.read_terminal.run(context, { pane }),
    TOOLS.find_text.run(context, { pane, text: "x" }),
    TOOLS.restart_pane.run(context, { pane }),
  ])
    expect(await result).toMatchObject({ ok: false, error: { message: "This pane shows a file, not a terminal." } })
})

test("a terminal from a file waits when the server's profile leads elsewhere by now", async () => {
  const { control, store, fake } = await open()
  const { pane: login } = value(control.openTab({ profile: "server" }))
  value(await control.sendText(login, ""))
  const { pane } = value(control.openFile("/etc/motd", { from: login }))
  const target = { ...server.target, host: "other.test" } as Profile["target"]
  control.settingsArrived({ revision: 9, settings: { ...settings, profiles: [{ ...server, target }] } })
  const { pane: shell } = value(control.splitPane(pane, "row"))
  expect(code(await control.sendText(shell, ""))).toBe("refused")
  expect(store.getState().panes[shell].state).toBe("ended")
  expect(fake.panes.has(shell)).toBe(false)
})

test("a local file is one file from every profile, and outlasts its profile", async () => {
  const local: Profile = { ...server, id: "local", target: { type: "local", program: "", args: [], cwd: "" } }
  const { control, store } = await open({ profiles: [local] })
  const { pane: other } = value(control.openTab({ profile: "local" }))
  const first = value(control.openFile("/tmp/x", { from: other, line: Number.NaN, column: -2 }))
  expect(store.getState().panes[first.pane].files?.open[0]).toMatchObject({ line: 1, column: 1 })
  expect(value(control.openFile("/tmp/x", { from: control.listTabs()[0].panes[0].id }))).toEqual(first)
  control.settingsArrived({ revision: 9, settings: { ...settings, profiles: [] } })
  const { pane: shell } = value(control.splitPane(first.pane, "row"))
  expect(store.getState().panes[shell]).toMatchObject({ profile: null, cwd: "/tmp" })
})

test("the search finds a tab by any of its files, by name, folder and machine", () => {
  const ref = (path: string, server: string | null) => ({ id: path, path, server, machine: null, profile: null, way: null, line: 1, column: 1, unsaved: false })
  const terms = searchTerms([ref("/srv/forest/front.ts", null), ref("/etc/behind.conf", "Cedar")])
  for (const query of ["behind", "forest", "cedar", "etc"]) expect(filterItems([{ group: "Open", label: "front.ts", terms }], query)).toHaveLength(1)
})

test("a file behind the one in front can be shown", async () => {
  const { control, store, terminal, pane, file } = await beside()
  value(control.openFile("/tmp/other.txt", { from: terminal }))
  value(control.focusPane(terminal))
  value(control.showFile(pane, file))
  expect(control.focusedPane()).toBe(pane)
  expect(store.getState().panes[pane].files?.active).toBe(0)
  expect(code(control.showFile(pane, "file-99"))).toBe("notFound")
})

const view = (own: Partial<FileView> = {}): FileView => ({
  focus: () => {},
  reload: () => {},
  selection: () => "",
  find: () => ({ index: 0, count: 2 }),
  findCount: () => ({ index: 1, count: 2 }),
  endFind: () => {},
  ...own,
})

test("find and copy in a file pane go to what shows the file", async () => {
  const { control, store, fake, pane } = await beside()
  let ended = 0
  control.attachView(pane, view({ selection: () => "chosen words", endFind: () => ended++ }))
  value(control.openFind(pane))
  expect(store.getState().finding).toBe(pane)
  expect(value(control.find(pane, "x"))).toEqual({ index: 0, count: 2 })
  expect(value(control.findCount(pane))).toEqual({ index: 1, count: 2 })
  value(control.closeFind())
  expect([ended, store.getState().finding]).toEqual([1, null])
  value(await control.copySelection(pane))
  expect(fake.clipboard).toBe("chosen words")
})

test("a click on a path looks on the machine that the screen is of", async () => {
  const { control, store, fake, backend } = await open()
  const asked: unknown[] = []
  backend.findFiles = async (pane, cwd, names) => (asked.push([pane, cwd, names]), names.map((name) => `/srv/${name}`))
  const terminal = control.focusedPane()!
  value(await control.sendText(terminal, ""))
  const { hooks } = fake.panes.get(terminal)!
  hooks.session({ type: "workingDirectory", path: "/srv" })
  expect(await hooks.files(["a.txt"])).toEqual(["/srv/a.txt"])
  expect(asked).toEqual([[terminal, "/srv", ["a.txt"]]])
  hooks.openFile("/srv/a.txt", 9, 2)
  const opened = control.focusedPane()!
  expect(store.getState().panes[opened].files?.open[0]).toMatchObject({ path: "/srv/a.txt", line: 9, column: 2 })
  value(control.backToTerminal(opened))
  expect(control.focusedPane()).toBe(terminal)

  const { pane: login } = value(control.openTab({ profile: "server" }))
  value(await control.sendText(login, ""))
  expect(await fake.panes.get(login)!.hooks.files(["a.txt"])).toEqual([null])
  backend.findServerFiles = async (machine, names) => names.map((name) => `${machine}:${name}`)
  fake.panes.get(login)!.hooks.session({ type: "connected", machine: "server-1" })
  expect(await fake.panes.get(login)!.hooks.files(["a.txt"])).toEqual(["server-1:a.txt"])
  expect(asked.length).toBe(1)
})

test("a PDF of this computer is read from here, and takes the zoom keys", async () => {
  const { control, backend } = await open()
  const asked: string[] = []
  backend.readPdf = async (path: string) => (asked.push(path), new ArrayBuffer(4))
  const { pane, file } = value(control.openFile("/tmp/a.pdf"))
  expect(value(await control.readPdf(file, "1")).byteLength).toBe(4)
  expect(asked).toEqual(["/tmp/a.pdf"])
  const steps: (number | "reset")[] = []
  control.attachView(pane, { focus() {}, reload() {}, selection: () => "", find: () => ({ index: -1, count: 0 }), findCount: () => ({ index: -1, count: 0 }), endFind() {}, zoom: (step: number | "reset") => (steps.push(step), true) })
  control.zoom(1)
  expect([steps, control.store.getState().zoom]).toEqual([[1], 0])
})

test("an open file is read once shown, keeps the same answer while unchanged, and is forgotten when closed", async () => {
  const { control, backend, pane, file } = await beside()
  let text = "one"
  const heads: boolean[] = []
  backend.readFile = async (_, head) => (heads.push(head), { type: "text", text, encoding: "utf8", version: text, cut: head, locked: null })
  const first = await control.readFile(file)
  expect(await control.readFile(file)).toBe(first)
  expect(control.textOf(file)).toBe(first)
  text = "two"
  expect(value(await control.readFile(file, true))).toMatchObject({ text: "two", cut: true })
  // Once shown in part, it is read in part.
  await control.readFile(file)
  expect(heads).toEqual([false, false, true, true])
  backend.readFile = async () => Promise.reject("It broke.")
  expect(await control.readFile(file)).toMatchObject({ ok: false, error: { message: "It broke." } })
  value(await control.closePane(pane))
  expect(control.textOf(file)).toBeUndefined()
  expect(code(await control.readFile(file))).toBe("notFound")
})

test("a server's file goes over its connection, is held by it, and goes on over a new login", async () => {
  const { control, store, fake, backend } = await open()
  backend.readFile = backend.writeFile = async () => {
    throw new Error("touched this computer's file")
  }
  const calls: unknown[] = []
  let lost = false
  backend.keepServerFiles = async (machines) => {
    const said = JSON.stringify(["keep", ...machines])
    if (said !== JSON.stringify(calls.findLast((call) => (call as string[])[0] === "keep") ?? ["keep"])) calls.push(JSON.parse(said))
  }
  let unchanged = false
  backend.readServerFile = async (machine, _path, _head, known) => {
    calls.push(["read", machine])
    if (lost) throw "The connection to this server has closed. Reconnect its tab, then try again."
    if (unchanged && known === "v1") return null
    return { type: "text", text: "one", encoding: "utf8", version: "v1", cut: false, locked: null }
  }
  const { pane: login } = value(control.openTab({ profile: "server" }))
  value(await control.sendText(login, ""))
  fake.panes.get(login)!.hooks.session({ type: "connected", machine: "server-1" })
  const { file, pane } = value(control.openFile("/etc/hosts", { from: login }))
  const first = await control.readFile(file)
  expect(first.ok).toBe(true)
  expect(calls).toEqual([["keep", "server-1"], ["read", "server-1"]])
  // A picture a server's file names is never looked for on this computer.
  backend.readServerPicture = async (machine, path, owner) => (calls.push(["picture", machine, path, owner]), { type: "missing" })
  expect(await control.readBeside(file, "/home/me/photo.png")).toMatchObject({ ok: true, value: { type: "missing" } })
  expect(calls.at(-1)).toEqual(["picture", "server-1", "/home/me/photo.png", file])
  backend.stopServerReads = async (owner) => void calls.push(["stop", owner])
  const ref = () => store.getState().panes[pane].files!.open[0]
  unchanged = true
  expect(await control.readFile(file)).toBe(first)

  lost = true
  fake.panes.get(login)!.hooks.session({ type: "exited", code: 255, signal: null })
  expect(ref().offline).toBe(true)
  // The text stays.
  expect(await control.readFile(file)).toBe(first)
  lost = false
  value(control.reconnectFile(file))
  await settled()
  fake.panes.get(login)!.hooks.session({ type: "connected", machine: "server-2" })
  expect(ref()).toMatchObject({ machine: "server-2", offline: false })
  expect(store.getState().panes[pane].machine).toBe("server-2")
  expect(calls.at(-1)).toEqual(["keep", "server-2"])
  value(await control.closePane(pane))
  expect(calls).toContainEqual(["stop", file])
  expect(calls.at(-1)).toEqual(["keep"])
})

test("a server's PDF is fetched once over its own connection, and dropped with its file", async () => {
  const { control, fake, backend } = await open()
  backend.readPdf = async () => {
    throw new Error("touched this computer's file")
  }
  const asked: unknown[] = []
  let lost = false
  backend.readServerPdf = async (machine, path, owner) => {
    if (lost) throw "The connection to this server has closed. Reconnect its tab, then try again."
    asked.push([machine, path, owner])
    return new ArrayBuffer(4)
  }
  backend.stopServerReads = async (owner) => void asked.push(["stop", owner])
  const { pane: login } = value(control.openTab({ profile: "server" }))
  value(await control.sendText(login, ""))
  fake.panes.get(login)!.hooks.session({ type: "connected", machine: "server-1" })
  const { file, pane } = value(control.openFile("/srv/plan.pdf", { from: login }))
  expect(value(await control.readPdf(file, "1")).byteLength).toBe(4)
  expect(value(await control.readPdf(file, "1")).byteLength).toBe(4)
  expect(asked).toEqual([["server-1", "/srv/plan.pdf", file]])
  lost = true
  expect((await control.readPdf(file, "2")).ok).toBe(false)
  expect(control.store.getState().panes[pane].files!.open[0].offline).toBe(true)
  value(await control.closePane(pane))
  expect(asked.at(-1)).toEqual(["stop", file])
})

test("Reconnect starts the ended terminal beside the file, not one in another tab", async () => {
  const { control, store, fake } = await open()
  const login = async () => {
    const { pane } = value(control.openTab({ profile: "server" }))
    value(await control.sendText(pane, ""))
    fake.panes.get(pane)!.hooks.session({ type: "connected", machine: `machine-${pane}` })
    return pane
  }
  const other = await login()
  const own = await login()
  const { file } = value(control.openFile("/etc/hosts", { from: own }))
  for (const pane of [other, own]) fake.panes.get(pane)!.hooks.session({ type: "exited", code: 255, signal: null })
  value(control.reconnectFile(file))
  await settled()
  expect([control.focusedPane(), store.getState().panes[other].state]).toEqual([own, "ended"])
})

test("a file moves to a split or a tab of its own with what is unsaved in it", async () => {
  const { control, store, pane, file, backend } = await beside()
  const stopped: string[] = []
  backend.stopServerReads = async (owner) => void stopped.push(owner)
  const second = value(control.openFile("/tmp/two", { from: pane })).file
  control.keepDraft(second, { text: () => "typed", changed: () => true, saved: () => true, load() {}, jump() {} }, { version: "1", encoding: "utf8" })
  control.edited(second)
  const draft = control.draftOf(second)
  const names = (id: string) => store.getState().panes[id]?.files?.open.map((other) => other.id)
  const split = value(control.moveFile(pane, second, "split")).pane
  expect([names(pane), names(split), control.focusedPane()]).toEqual([[file], [second], split])
  expect(store.getState().tabs.length).toBe(1)
  const moved = value(control.moveFile(split, second, "tab")).pane
  expect(store.getState().tabs.length).toBe(2)
  expect([names(split), names(moved)]).toEqual([undefined, [second]])
  expect(control.draftOf(second)).toBe(draft)
  expect(store.getState().panes[moved].files!.open[0].unsaved).toBe(true)
  // Where it is already alone there is nowhere to move it.
  expect(value(control.moveFile(moved, second, "tab")).pane).toBe(moved)
})

test("closing the others asks about what is unsaved, and keeps this one", async () => {
  const { control, store, pane, file } = await beside()
  const second = value(control.openFile("/tmp/two", { from: pane })).file
  const third = value(control.openFile("/tmp/three", { from: pane })).file
  control.markUnsaved(third, true)
  const asked = control.closeOtherFiles(pane, second)
  await settled()
  store.getState().question!.answer(false)
  expect((await asked).ok).toBe(false)
  expect(store.getState().panes[pane].files!.open.map((other) => other.id)).toEqual([file, second, third])
  const again = control.closeOtherFiles(pane, second)
  await settled()
  store.getState().question!.answer("other")
  expect((await again).ok).toBe(true)
  expect(store.getState().panes[pane].files).toMatchObject({ active: 0, open: [{ id: second }] })
})

test("the file in front always has a tab", () => {
  expect(shownTabs(2, 1, 5)).toEqual([0, 1])
  expect(shownTabs(6, 1, 3)).toEqual([0, 1, 2])
  expect(shownTabs(6, 5, 3)).toEqual([0, 1, 5])
  expect(shownTabs(6, 4, 0)).toEqual([4])
})

test("Compare writes over, or takes, only the version that was seen", async () => {
  const { control, store, file, disk, type } = await editing()
  type("mine")
  disk.text = "theirs"
  disk.version = "v9"
  await control.readFile(file)
  const ref = () => store.getState().panes[control.focusedPane()!].files!.open[0]
  expect(control.compareFile(file).ok).toBe(true)
  expect([ref().comparing, ref().stale]).toEqual([true, "changed"])

  // It changed again after v9 was shown: nothing is written or taken, and nothing is asked.
  disk.answers.push({ type: "changed" })
  expect((await control.saveFile(file, "v9")).ok).toBe(false)
  expect([disk.wrote.at(-1), store.getState().question, ref().comparing]).toEqual([["mine", "v9", false], null, true])
  disk.version = "v10"
  expect((await control.loadFile(file, "v9")).ok).toBe(false)
  expect(control.draftOf(file)!.text()).toBe("mine")

  expect((await control.loadFile(file, "v10")).ok).toBe(true)
  expect([control.draftOf(file)!.text(), ref().comparing, ref().unsaved]).toEqual(["theirs", undefined, false])
})

test("Compare writes a file that is gone again without asking, but not over one that came back", async () => {
  const { control, store, file, disk, type } = await editing()
  type("mine")
  disk.answers.push({ type: "gone" })
  expect((await control.saveFile(file, "v1")).ok).toBe(false)
  expect([store.getState().question, disk.wrote.length]).toEqual([null, 1])

  disk.answers.push({ type: "changed" })
  expect((await control.saveFile(file, null)).ok).toBe(false)
  expect(disk.wrote.at(-1)).toEqual(["mine", "v1", false])

  disk.answers.push({ type: "gone" })
  expect((await control.saveFile(file, null)).ok).toBe(true)
  expect([store.getState().question, disk.wrote.at(-1)]).toEqual([null, ["mine", null, false]])
})

test("a save of a file that changed on disk can be looked into first", async () => {
  const { control, store, file, disk, type } = await editing()
  type("mine")
  disk.answers.push({ type: "changed" })
  const saving = control.saveFile(file)
  await settled()
  expect(store.getState().question).toMatchObject({ confirm: "Keep mine", other: "Load that one", look: "Compare" })
  store.getState().question!.answer("look")
  expect((await saving).ok).toBe(false)
  expect(store.getState().panes[control.focusedPane()!].files!.open[0].comparing).toBe(true)
  expect(disk.wrote.length).toBe(1)
})

test("a PDF's password follows the file, goes when it closes, and is never stored", async () => {
  const { control, store, pane, file, fake } = await beside()
  control.keepPdfPassword(file, "made up")
  const second = value(control.openFile("/tmp/two.pdf", { from: pane })).file
  control.keepPdfPassword(second, "also made up")
  value(control.moveFile(pane, second, "tab"))
  expect(control.pdfPassword(second)).toBe("also made up")
  expect(JSON.stringify([store.getState(), fake.saved])).not.toContain("made up")
  value(await control.closeFile(pane, file))
  expect(control.pdfPassword(file)).toBeUndefined()
  control.keepPdfPassword(file, "late")
  expect(control.pdfPassword(file)).toBeUndefined()
})

test("a file that was gone for a moment is still edited, not merely shown", async () => {
  const { control, file, backend, draft } = await editing()
  const real = backend.readFile!
  backend.readFile = async () => ({ type: "missing" })
  await control.readFile(file)
  backend.readFile = real
  await control.readFile(file)
  // The editor on screen still shows this text, so it has to be the one that is saved.
  expect(control.draftOf(file)).toBe(draft)
})

test("Load that one leaves alone what was typed while it was read", async () => {
  const { control, file, disk, type, backend } = await editing()
  type("mine")
  disk.text = "theirs"
  disk.version = "v9"
  const real = backend.readFile!
  backend.readFile = async (...args) => {
    type("mine and more")
    return real(...args)
  }
  expect((await control.loadFile(file)).ok).toBe(false)
  expect(control.draftOf(file)!.text()).toBe("mine and more")
})

test("closing waits for a save that runs, also after an undo back to what was on disk", async () => {
  const { control, store, pane, file, type, backend, asked } = await editing()
  let land!: () => void
  const real = backend.writeFile!
  backend.writeFile = async (...args) => {
    await new Promise<void>((resolve) => (land = resolve))
    return real(...args)
  }
  type("two")
  const saving = control.saveFile(file)
  type("one")
  const closing = control.closeFile(pane, file)
  await settled()
  expect(store.getState().panes[pane]?.files?.open.length).toBe(1)
  land()
  await saving
  expect(await asked(false)).toContain("Save changes")
  expect((await closing).ok).toBe(false)
})

test("what is typed in another file while closing saves is asked about too", async () => {
  const { control, store, pane, file, type, backend, asked } = await editing()
  const second = value(control.openFile("/tmp/two", { from: pane })).file
  control.keepDraft(second, { text: () => "x", changed: () => true, saved: () => true, load() {}, jump() {} }, { version: "1", encoding: "utf8" })
  const real = backend.writeFile!
  backend.writeFile = async (...args) => {
    control.markUnsaved(second, true)
    return real(...args)
  }
  type("two")
  const closing = control.closePane(pane)
  expect(await asked(true)).toContain("Save changes")
  await settled()
  expect(await asked(false)).toContain("two")
  expect((await closing).ok).toBe(false)
  expect(store.getState().panes[pane].files!.open.map((other) => other.id)).toEqual([file, second])
})

test("closing says it still saves, takes a second try for nothing, and asks when the save failed", async () => {
  const { control, store, pane, file, type, backend, asked } = await editing()
  value(control.openFile("/tmp/two", { from: pane }))
  control.showFile(pane, file)
  let land!: () => void
  let writes = 0
  backend.writeFile = async () => {
    writes++
    await new Promise<void>((resolve) => (land = resolve))
    return { type: "failed", reason: "The disk is full." }
  }
  type("two")
  const saving = control.saveFile(file)
  const closing = control.closeFile(pane, file)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  expect(store.getState().notice).toMatchObject({ lasting: true, text: expect.stringContaining("Still saving") })
  control.dismissNotice()
  expect((await control.closeFile(pane, file)).ok).toBe(false)
  expect(store.getState().notice?.text).toContain("Still saving")
  expect(store.getState().question).toBeNull()
  land()
  await saving
  expect(await asked(false)).toContain("Save changes")
  expect((await closing).ok).toBe(false)
  expect(store.getState().notice?.text).toContain("The disk is full")
  expect([writes, store.getState().panes[pane].files!.open.length, store.getState().question]).toEqual([1, 2, null])
})

test("writing in place is agreed to once for a file, and asked again for another reason", async () => {
  const { control, store, file, disk, type, asked } = await editing()
  const save = async (text: string, reason: string) => {
    type(text)
    disk.answers.push({ type: "inPlace", reason })
    const saving = control.saveFile(file)
    const title = await asked(true)
    await saving
    return [title !== undefined, disk.wrote.at(-1)]
  }
  expect(await save("two", "a list")).toMatchObject([true, ["two", "v1", true]])
  expect(await save("three", "a list")).toMatchObject([false, ["three", expect.anything(), true]])
  expect(await save("four", "another name")).toMatchObject([true, ["four", expect.anything(), true]])
  expect(store.getState().question).toBeNull()
})

test("Settings open on the page that was shown last", async () => {
  const { control, store } = await open()
  const section = () => {
    const { view } = store.getState()
    return view.type === "settings" ? view.section : undefined
  }
  control.openSettings()
  expect(section()).toBe("appearance")
  control.openSettings("shortcuts")
  control.showTerminal()
  control.openSettings()
  expect(section()).toBe("shortcuts")
})

/** A file in an editor, with a disk of one version. */
async function editing() {
  const at = await beside()
  const disk = { text: "one", version: "v1", answers: [] as FileSave[], wrote: [] as unknown[] }
  at.backend.readFile = async () => ({ type: "text", text: disk.text, encoding: "utf8", version: disk.version, cut: false, locked: null })
  at.backend.writeFile = async (_, text, __, expected, inPlace) => {
    disk.wrote.push([text, expected, inPlace])
    const answer = disk.answers.shift() ?? { type: "saved", version: `v${disk.wrote.length + 1}` }
    if (answer.type === "saved") Object.assign(disk, { text, version: answer.version })
    return answer
  }
  let text = "one"
  let onDisk = "one"
  const draft: Draft = {
    text: () => text,
    changed: () => text !== onDisk,
    saved: (written) => ((onDisk = written), text !== onDisk),
    load: (now) => (text = onDisk = now),
    jump: () => {},
  }
  value(await at.control.readFile(at.file))
  at.control.keepDraft(at.file, draft, { version: "v1", encoding: "utf8" })
  const type = (now: string) => {
    text = now
    at.control.edited(at.file)
  }
  const ref = () => at.store.getState().panes[at.pane].files!.open[0]
  const asked = async (answer: boolean | "other") => {
    await settled()
    const question = at.store.getState().question
    question?.answer(answer)
    return question?.title
  }
  return { ...at, disk, draft, type, ref, asked }
}

test("saving writes against the version that was read, and typing marks the file until then", async () => {
  const { control, disk, file, type, ref } = await editing()
  value(await control.saveFile(file))
  expect(disk.wrote).toEqual([])
  type("two")
  expect(ref().unsaved).toBe(true)
  value(await control.saveFile(file))
  type("three")
  value(await control.saveFile(file))
  expect(disk.wrote).toEqual([["two", "v1", false], ["three", "v2", false]])
  expect([ref().unsaved, ref().saving]).toEqual([false, false])
  expect(control.textOf(file)).toMatchObject({ value: { text: "three", version: "v3" } })
})

test("a save that fails keeps the text and says why", async () => {
  const { control, store, disk, file, type, ref, draft } = await editing()
  disk.answers.push({ type: "failed", reason: "The disk is full." })
  type("two")
  expect((await control.saveFile(file)).ok).toBe(false)
  expect(store.getState().notice?.text).toBe("Couldn’t save \u2068notes.md\u2069: The disk is full. The file is unchanged.")
  expect([draft.text(), ref().unsaved]).toEqual(["two", true])
})

test("a file changed on disk is only written over when agreed to", async () => {
  const { control, disk, file, type, ref, asked, draft } = await editing()
  type("mine")
  disk.answers.push({ type: "changed" })
  let saving = control.saveFile(file)
  expect(await asked(false)).toContain("changed on this computer")
  expect((await saving).ok).toBe(false)
  expect([disk.wrote.length, ref().unsaved]).toEqual([1, true])
  disk.answers.push({ type: "changed" })
  saving = control.saveFile(file)
  await asked(true)
  value(await saving)
  expect(disk.wrote.at(-1)).toEqual(["mine", null, false])
  type("again")
  Object.assign(disk, { text: "theirs", version: "other" })
  disk.answers.push({ type: "changed" })
  saving = control.saveFile(file)
  await asked("other")
  await saving
  expect([draft.text(), ref().unsaved]).toEqual(["theirs", false])
})

test("reading again takes over another program's change, unless there are changes here", async () => {
  const { control, disk, file, type, ref, draft } = await editing()
  Object.assign(disk, { text: "new", version: "v9" })
  value(await control.readFile(file))
  expect([draft.text(), ref().unsaved, ref().stale]).toEqual(["new", false, undefined])
  type("mine")
  Object.assign(disk, { text: "newer", version: "v10" })
  value(await control.readFile(file))
  expect([draft.text(), ref().stale]).toEqual(["mine", "changed"])
})

test("closing asks Save, Don't save or Cancel, and a save that fails keeps the pane", async () => {
  const { control, store, disk, pane, type, asked } = await editing()
  type("two")
  let closing = control.closePane(pane)
  await asked(false)
  expect((await closing).ok).toBe(false)
  disk.answers.push({ type: "failed", reason: "The disk is full." })
  closing = control.closePane(pane)
  await asked(true)
  expect((await closing).ok).toBe(false)
  expect(store.getState().panes[pane]).toBeDefined()
  closing = control.closePane(pane)
  await asked(true)
  value(await closing)
  expect(disk.text).toBe("two")
  expect(store.getState().panes[pane]).toBeUndefined()
})

test("closing one file of several asks about its changes only, and the last one takes the pane", async () => {
  const { control, store, terminal, pane, file, type, asked } = await editing()
  const other = value(control.openFile("/srv/example/other.md", { from: terminal })).file
  type("two")
  value(await control.closeFile(pane, other))
  expect(store.getState().question).toBeNull()
  const closing = control.closeFile(pane, file)
  await asked("other")
  value(await closing)
  expect(store.getState().panes[pane]).toBeUndefined()
})

test("a tool goes on filling the window when a tab or pane closes behind it", async () => {
  const { control, store } = await open()
  const first = value(control.openTab()).pane
  const second = value(control.openTab()).pane
  const split = value(control.splitPane(second, "row")).pane
  control.openTool("docker")
  control.toggleToolFull()
  value(await control.closePane(split, { force: true }))
  value(await control.closePane(second, { force: true }))
  expect(store.getState().panes[first]).toBeDefined()
  expect(store.getState().toolFull).toBe(true)
})

test("each tool opens as wide as the user left it", async () => {
  const { control, store } = await open()
  const size = () => [store.getState().toolExpanded, store.getState().toolFull]
  control.openTool("docker")
  control.toggleToolSize()
  control.toggleToolFull()
  control.openTool("monitor")
  expect(size()).toEqual([false, false])
  control.openTool("docker")
  expect(size()).toEqual([true, true])
  // Made room for something, which is not a choice.
  control.showBesideTool()
  control.closeTool()
  control.openTool("docker")
  expect(size()).toEqual([true, true])
  control.toggleToolSize()
  control.closeTool()
  control.openTool("docker")
  expect(size()).toEqual([true, false])
  expect(store.getState().settings.toolSizes).toEqual({ docker: "wide" })
})

test("a tool doesn't open over a terminal that asks for something or failed", async () => {
  const { control, store } = await open()
  const pane = value(control.openTab()).pane
  control.openTool("docker")
  control.toggleToolFull()
  control.closeTool()
  store.setState(({ panes }) => ({ panes: { ...panes, [pane]: { ...panes[pane]!, error: "No such program." } } }))
  control.openTool("docker")
  expect([store.getState().toolExpanded, store.getState().toolFull]).toEqual([true, false])
  expect(store.getState().settings.toolSizes).toEqual({ docker: "full" })
})

test("asking why a command failed leaves it in sight", async () => {
  const { control, store } = await open({ tabs: undefined })
  const pane = value(control.openTab()).pane
  control.openTool("ai")
  control.toggleToolSize()
  control.toggleToolFull()
  control.closeTool()
  store.setState(({ panes }) => ({ panes: { ...panes, [pane]: { ...panes[pane]!, lastCode: 2 } } }))
  value(control.askWhy(pane))
  expect([store.getState().tool, store.getState().toolFull, store.getState().toolExpanded]).toEqual(["ai", false, true])
  expect(store.getState().settings.toolSizes).toEqual({ ai: "full" })
})

test("a long command that ends behind a full view is noted until it is seen", async () => {
  const { control, store, fake } = await open()
  const pane = value(control.openTab()).pane
  await control.sendText(pane, "")
  const { hooks } = fake.panes.get(pane)!
  const run = (milliseconds: number, code: number, command?: string) => {
    setSystemTime(new Date(0))
    hooks.session({ type: "commandStarted", command })
    setSystemTime(new Date(milliseconds))
    hooks.session({ type: "commandFinished", code })
    setSystemTime()
  }
  run(60_000, 0)
  control.openTool("docker")
  control.toggleToolFull()
  run(9_000, 1)
  expect(store.getState().ended).toBeNull()
  run(10_000, 2, "make all")
  expect(store.getState().ended).toEqual({ pane, command: "make all", code: 2 })
  run(20_000, 0)
  expect(store.getState().ended).toEqual({ pane, command: null, code: 0 })
  value(control.focusPane(pane))
  expect(store.getState().ended).toBeNull()
})

test("going to what a wide tool hides gives it its narrow width", async () => {
  const { control, store } = await open()
  control.openTool("zellij")
  control.toggleToolSize()
  control.toggleToolFull()
  control.showBesideTool()
  expect([store.getState().toolFull, store.getState().toolExpanded]).toEqual([false, false])
})

test("a tool that fills the window makes way for what is gone to", async () => {
  const { control, store } = await open()
  control.openTool("docker")
  const full = () => store.getState().toolFull
  control.toggleToolFull()
  control.openCommands()
  control.closeSearch()
  expect(full()).toBe(true)
  control.toggleToolSize()
  expect([full(), store.getState().toolExpanded]).toEqual([false, false])
  for (const leave of [() => control.showTerminal(), () => control.openTab(), () => control.openSettings(), () => control.closeTool()]) {
    control.openTool("docker")
    control.showTerminal()
    control.toggleToolFull()
    leave()
    expect(full()).toBe(false)
  }
})

test("acting on a service asks first, and leaves sudo to a tab of its own", async () => {
  const { control, backend, fake } = await open()
  const acted: string[] = []
  backend.serviceAct = async (machine, name, user, verb) => (acted.push(`${machine} ${verb} ${name}`), user ? { type: "failed", said: "Job failed." } : { type: "sudo" })
  const answer = async (yes: boolean) => {
    await Promise.resolve()
    const { question } = control.store.getState()
    question!.answer(yes)
    return `${question!.title} ${question!.detail}`
  }
  const service = { name: "sshd.service", user: false }
  let done = control.actOnService({ id: "m", name: "cedar" }, service, "stop", false)
  expect(await answer(false)).toBe("Stop \u2068sshd.service\u2069 on cedar? It stays stopped until it is started again. What depends on it may stop too. You are connected through it, and may not get back in. A tab opens on cedar, where sudo may ask for your password.")
  expect([(await done).ok, acted]).toEqual([false, []])
  done = control.actOnService({ id: "m", name: "cedar" }, service, "restart", false)
  await answer(true)
  expect((await done).ok).toBe(true)
  const tab = Object.values(control.store.getState().panes).at(-1)!
  expect(tab.command).toEqual(["sudo", "systemctl", "restart", "--", "sshd.service"])
  // A failure is left to be read; success closes it.
  await control.sendText(tab.id, "")
  fake.panes.get(tab.id)!.hooks.session({ type: "connected", machine: "m" })
  const exit = async (code: number) => (fake.panes.get(tab.id)!.hooks.session({ type: "exited", code, signal: null }), await settled())
  // As if the password had taken a while.
  const now = Date.now
  Date.now = () => now() + 5000
  await exit(1)
  Date.now = now
  expect(control.store.getState().panes[tab.id]?.state).toBe("ended")
  await exit(0)
  expect(control.store.getState().panes[tab.id]).toBeUndefined()
  done = control.actOnService({ id: null, name: "this computer" }, { name: "sync.service", user: true }, "start", false)
  expect(await answer(true)).not.toContain("sudo")
  expect(await done).toMatchObject({ ok: false, error: { message: "\u2068sync.service\u2069 couldn’t be started. Job failed." } })
  expect(acted).toEqual(["m restart sshd.service", "null start sync.service"])
})
