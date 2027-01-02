import { expect, test } from "bun:test"
import type { EngineFactory, Look } from "@/engine/types"
import { DEFAULT_THEME } from "@/theme/theme"
import { madeTheme } from "@/theme/made"
import type { Backend } from "@/ipc/backend"
import type { Settings, Startup, Theme } from "@/ipc/bindings"
import { Control } from "./control"
import type { Result } from "./result"
import { createAppStore, isDark, themeOf } from "./store"

const defaultTheme = madeTheme(DEFAULT_THEME, "Default")
const dusk = madeTheme("dusk", "Dusk", { font: { family: "Fira Code", size: 15, weight: 400, weightBold: 700 } })

const classic = madeTheme("classic", "Classic", { dark: dusk.light })

async function open(themes: Theme[] = [dusk]) {
  const settings = {
    appearance: "dark", theme: DEFAULT_THEME, themes, fontFamily: "JetBrains Mono", fontSize: 13, fontWeight: 500, fontWeightBold: 700,
    tabLayout: "top", sidebar: true, shortcuts: {}, profiles: [], restoreTabs: false, ai: { baseUrl: "", model: "", efforts: {}, favourites: [] },
  } as unknown as Settings
  const fake = { file: null as Theme | null | Error, saved: [] as Settings[], exported: [] as Theme[], looks: [] as Look[], starts: 0, disposed: 0, quits: 0 }
  const backend: Partial<Backend> = {
    startup: async () => ({ current: { revision: 1, settings }, defaultTheme, tabs: { tabs: [], active: 0 }, home: "/home/someone", moreThemes: [classic], systemDark: true, localShells: true, openedWith: null }) as unknown as Startup,
    saveSettings: async (_, next) => {
      fake.saved.push(next)
      return { revision: fake.saved.length + 1, settings: next }
    },
    saveTabs: async () => {},
    busySessions: async () => [],
    quit: async () => void fake.quits++,
    importTheme: async () => {
      if (fake.file instanceof Error) throw fake.file
      return fake.file
    },
    exportTheme: async (theme) => fake.exported.push(theme) > 0,
  }
  const nothing = () => {}
  const engine: EngineFactory = () => ({
    attach: nothing, detach: nothing, start: async () => void fake.starts++, type: nothing, send: nothing, sendIfSame: async () => false, paste: async () => {}, selection: () => "",
    clearSelection: nothing, selectAll: nothing, screen: () => "", watchOutput: () => () => null, scrollback: () => "", find: () => ({ index: 0, count: 0 }), findCount: () => ({ index: 0, count: 0 }), endFind: nothing, scroll: nothing, clear: nothing,
    takesMouse: () => false, takesOver: () => false, apply: (look) => void fake.looks.push(look), focus: nothing, dispose: () => void fake.disposed++,
  })
  const store = createAppStore()
  const control = new Control(store, backend as Backend, engine)
  await control.load()
  value(await control.sendText(control.focusedPane() ?? "", ""))
  return { control, store, fake }
}

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.value
}
const code = (result: Result<unknown>) => (result.ok ? "ok" : result.error.code)

test("switching recolours the terminals, uses the theme's font and restarts nothing", async () => {
  const { control, store, fake } = await open()
  value(await control.chooseTheme("dusk"))
  expect(control.listThemes()).toEqual([
    { id: DEFAULT_THEME, name: "Default", builtIn: true, inUse: false },
    { id: "classic", name: "Classic", builtIn: true, inUse: false },
    { id: "dusk", name: "Dusk", builtIn: false, inUse: true },
  ])
  expect(fake.looks.at(-1)).toMatchObject({ theme: { id: "dusk" }, fontSize: 15, settings: { fontFamily: "Fira Code" } })
  expect([fake.starts, fake.disposed]).toEqual([1, 0])
  expect(store.getState().settings.fontFamily).toBe("JetBrains Mono")
  expect(code(await control.chooseTheme("gone"))).toBe("notFound")
  value(await control.chooseTheme(DEFAULT_THEME))
  expect(fake.looks.at(-1)).toMatchObject({ fontSize: 13, settings: { fontFamily: "JetBrains Mono" } })
})

test("editing the built-in theme makes a copy, and it can't be deleted", async () => {
  const { control, store, fake } = await open([])
  value(control.editTheme(DEFAULT_THEME))
  value(control.changeDraft({ dark: dusk.light }))
  expect(themeOf(store.getState()).dark).toEqual(dusk.light)
  expect(fake.saved).toHaveLength(0)
  value(await control.saveDraft())
  const { settings, draft } = store.getState()
  expect(draft).toBeNull()
  expect(settings.themes).toMatchObject([{ name: "Default copy" }])
  expect(settings.themes[0].id).not.toBe(DEFAULT_THEME)
  expect(settings.theme).toBe(settings.themes[0].id)
  expect(store.getState().defaultTheme).toEqual(defaultTheme)
  expect(code(await control.deleteTheme(DEFAULT_THEME))).toBe("invalid")
  value(await control.deleteTheme(settings.theme))
  expect(store.getState().settings).toMatchObject({ theme: DEFAULT_THEME, themes: [] })
})

test("another theme that comes with the app is an own one once it is chosen", async () => {
  const { control, store } = await open([])
  value(await control.chooseTheme("classic"))
  expect(store.getState().settings).toMatchObject({ theme: "classic", themes: [classic] })
  expect(control.listThemes()).toMatchObject([{ id: DEFAULT_THEME }, { id: "classic", builtIn: false, inUse: true }])
  value(await control.deleteTheme("classic"))
  expect(store.getState().settings).toMatchObject({ theme: DEFAULT_THEME, themes: [] })
  expect(control.listThemes()).toMatchObject([{ id: DEFAULT_THEME }, { id: "classic", builtIn: true }])
  value(control.editTheme("classic"))
  expect(store.getState().draft).toMatchObject({ before: null, theme: { name: "Classic copy" } })
  expect(code(await control.deleteTheme("classic"))).toBe("notFound")
})

test("a draft shows only in its editor, and waits there with its changes", async () => {
  const { control, store, fake } = await open()
  value(control.editTheme("dusk"))
  control.showDraft(false)
  expect(isDark(store.getState())).toBe(false)
  control.showTerminal()
  expect(store.getState().draft).toBeNull()
  value(control.editTheme("dusk"))
  value(control.changeDraft({ name: "Dusk, later" }))
  control.showDraft(false)
  control.showTerminal()
  expect(isDark(store.getState())).toBe(true)
  expect(themeOf(store.getState()).id).toBe(DEFAULT_THEME)
  expect(fake.looks.at(-1)).toMatchObject({ dark: true, theme: { id: DEFAULT_THEME } })
  expect(store.getState().notice?.text).toContain("Dusk, later")
  // Editing something else must not lose it.
  value(control.editTheme(DEFAULT_THEME))
  expect(store.getState().draft?.theme.name).toBe("Dusk, later")
  expect(store.getState().settings.themes).toEqual([dusk])
})

test("only a changed draft asks before it is dropped, and switching themes keeps it", async () => {
  const { control, store, fake } = await open()
  const answer = async (leaving: Promise<Result<unknown>>, accepted: boolean) => {
    expect(store.getState().question).toMatchObject({ title: "Discard your changes?" })
    store.getState().question?.answer(accepted)
    return code(await leaving)
  }
  value(control.editTheme("dusk"))
  value(await control.discardDraft())
  expect(store.getState().draft).toBeNull()
  value(control.editTheme("dusk"))
  value(await control.quit())
  expect(fake.quits).toBe(1)

  value(control.changeDraft({ name: "Kept" }))
  value(await control.chooseTheme("dusk"))
  value(await control.chooseTheme(DEFAULT_THEME))
  expect(await answer(control.discardDraft(), false)).toBe("refused")
  expect(await answer(control.quit(), false)).toBe("refused")
  expect(store.getState().draft?.theme.name).toBe("Kept")
  expect(fake.quits).toBe(1)
  expect(await answer(control.quit(), true)).toBe("ok")
  expect(fake.quits).toBe(2)
  expect(await answer(control.discardDraft(), true)).toBe("ok")
  expect(store.getState().draft).toBeNull()
})

test("a theme nobody could read, or without a name, isn't saved", async () => {
  const { control, store, fake } = await open()
  value(control.editTheme("dusk"))
  value(control.changeDraft({ name: " \u200b " }))
  expect(code(await control.saveDraft())).toBe("invalid")
  const { interface: colors, terminal } = dusk.dark
  value(control.changeDraft({ name: "Dusk", dark: { terminal, interface: { ...colors, foreground: colors.panel } } }))
  expect(code(await control.saveDraft())).toBe("invalid")
  expect(fake.saved).toHaveLength(0)
  expect(store.getState().draft).not.toBeNull()
})

test("a changed theme from Tabby becomes the user's own", async () => {
  const { control, store } = await open([{ ...dusk, id: "tabby:colors:Dusk" }])
  value(control.editTheme("tabby:colors:Dusk"))
  value(control.changeDraft({ name: "Mine" }))
  value(await control.saveDraft())
  const { theme, themes } = store.getState().settings
  expect(themes).toMatchObject([{ id: theme, name: "Mine" }])
  expect(theme).not.toStartWith("tabby:")
})

test("an imported theme is added and used, twice is once, and a bad file changes nothing", async () => {
  const { control, store, fake } = await open()
  expect(value(await control.importTheme())).toBeNull()
  fake.file = new Error("The theme wasn’t added. “light” is missing.")
  const before = store.getState().settings
  expect(await control.importTheme()).toEqual({ ok: false, error: { code: "failed", message: "The theme wasn’t added. “light” is missing." } })
  expect(store.getState().settings).toBe(before)
  expect(fake.saved).toHaveLength(0)
  fake.file = { ...dusk, id: "" }
  expect(value(await control.importTheme())).toBe("dusk")
  expect(store.getState().settings.themes).toHaveLength(1)
  fake.file = { ...dusk, id: DEFAULT_THEME, font: null }
  const id = value(await control.importTheme())
  expect(id).not.toBe(DEFAULT_THEME)
  expect(store.getState().settings.themes.map(({ name }) => name)).toEqual(["Dusk", "Dusk 2"])
  value(await control.exportTheme(id ?? ""))
  expect(fake.exported).toMatchObject([{ name: "Dusk 2" }])
})

test("saving a theme changes only what was edited, also when a sync changed it meanwhile", async () => {
  const { control, store } = await open()
  const arrives = (themes: Theme[]) => control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, themes } })
  value(control.editTheme("dusk"))
  value(control.changeDraft({ dark: { ...dusk.dark, terminal: { ...dusk.dark.terminal, colors: dusk.dark.terminal.colors.with(1, "#ff0101") } } }))
  arrives([{ ...dusk, name: "Theirs", dark: { ...dusk.dark, terminal: { ...dusk.dark.terminal, colors: dusk.dark.terminal.colors.with(2, "#01ff01") } } }])
  value(await control.saveDraft())
  const [saved] = store.getState().settings.themes
  expect([saved.name, saved.dark.terminal.colors[1], saved.dark.terminal.colors[2]]).toEqual(["Theirs", "#ff0101", "#01ff01"])
})

test("a theme deleted meanwhile comes back only when it was edited", async () => {
  for (const edited of [false, true]) {
    const { control, store } = await open()
    value(control.editTheme("dusk"))
    if (edited) value(control.changeDraft({ name: "Mine" }))
    control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, themes: [] } })
    expect(code(await control.saveDraft())).toBe(edited ? "ok" : "notFound")
    expect(store.getState().settings.themes.map(({ name }) => name)).toEqual(edited ? ["Mine"] : [])
    expect(store.getState().draft).toBeNull()
  }
})

test("two halves that can't be read together are shown before they are saved", async () => {
  const { control, store, fake } = await open()
  value(control.editTheme("dusk"))
  const { interface: colors } = dusk.dark
  value(control.changeDraft({ dark: { ...dusk.dark, interface: { ...colors, foreground: colors.foreground === "#ffffff" ? "#fefefe" : "#ffffff" } } }))
  const light = { ...colors, panel: "#ffffff", background: "#ffffff" }
  control.settingsArrived({ revision: 1, settings: { ...store.getState().settings, themes: [{ ...dusk, dark: { ...dusk.dark, interface: light } }] } })
  expect(code(await control.saveDraft())).toBe("invalid")
  expect(fake.saved).toHaveLength(0)
  expect(store.getState().draft?.theme.dark.interface.panel).toBe("#ffffff")
})
