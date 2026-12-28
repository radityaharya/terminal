import { afterEach, beforeEach, expect, test } from "bun:test"
import type { Control } from "@/control/control"
import type { SettingsSection, View } from "@/control/store"
import { createAppStore } from "@/control/store"
import { listenForShortcuts } from "./keyboard"

const { window: realWindow, HTMLElement: realElement, Element: realBase, getSelection: realSelection } = globalThis

beforeEach(() => {
  const nothing = class {}
  Object.assign(globalThis, { window: new EventTarget(), HTMLElement: nothing, Element: nothing, getSelection: () => null })
})
afterEach(() => {
  Object.assign(globalThis, { window: realWindow, HTMLElement: realElement, Element: realBase, getSelection: realSelection })
})

/** Which calls a key press leads to, in a view. */
function press(view: View, code: string, key: string, target?: object, repeat = false) {
  const calls: string[] = []
  const store = createAppStore()
  store.setState({ view, activeTab: "tab", tabs: [{ id: "tab", name: null, root: { type: "pane", id: "pane" }, activePane: "pane", maximized: null }] })
  const note = (name: string) => () => {
    calls.push(name)
  }
  const control = {
    store,
    focusedPane: () => "pane",
    showTerminal: () => {
      calls.push("showTerminal")
      store.setState({ view: { type: "terminal" } })
    },
    closeSearch: note("closeSearch"), focusLastTab: note("focusLastTab"), openShell: note("openShell"), cycleTab: note("cycleTab"), reopenTab: note("reopenTab"), closeTab: note("closeTab"), splitPane: note("splitPane"), zoom: note("zoom"), openSwitcher: note("openSwitcher"), report: () => {},
  } as unknown as Control
  const stop = listenForShortcuts(control)
  const event = Object.assign(new Event("keydown", { cancelable: true }), { code, key, ctrlKey: true, shiftKey: key !== "=", altKey: false, metaKey: false, repeat })
  if (target) Object.defineProperty(event, "target", { value: target })
  window.dispatchEvent(event)
  stop()
  return calls
}

const settings: View = { type: "settings", section: "appearance" satisfies SettingsSection }

test("shortcuts do nothing unseen in the terminal behind Settings", () => {
  expect(press(settings, "KeyT", "T")).toEqual(["showTerminal", "openShell"])
  expect(press(settings, "KeyW", "W")).toEqual(["showTerminal"])
  expect(press(settings, "KeyS", "S")).toEqual([])
  expect(press(settings, "Equal", "=")).toEqual(["zoom"])
  expect(press(settings, "KeyE", "E")).toEqual(["openSwitcher"])
})

test("a shortcut for a tab closes the search first, and closing a tab only closes the search", () => {
  expect(press({ type: "switcher" }, "KeyT", "T")).toEqual(["showTerminal", "openShell"])
  expect(press({ type: "commands" }, "KeyW", "W")).toEqual(["closeSearch"])
  expect(press({ type: "switcher" }, "KeyE", "E")).toEqual(["closeSearch"])
})

test("in the terminal they all work", () => {
  expect(press({ type: "terminal" }, "KeyW", "W")).toEqual(["closeTab"])
  expect(press({ type: "terminal" }, "KeyS", "S")).toEqual(["splitPane"])
})

test("in a text field, the keys that select and redo belong to the field", () => {
  const field = Object.assign(new HTMLElement(), { closest: () => null, matches: () => true })
  expect(press({ type: "terminal" }, "ArrowLeft", "ArrowLeft", field)).toEqual([])
  expect(press({ type: "terminal" }, "ArrowRight", "ArrowRight", field)).toEqual([])
  expect(press({ type: "terminal" }, "KeyZ", "Z", field)).toEqual([])
  expect(press({ type: "terminal" }, "KeyT", "T", field)).toEqual(["openShell"])
})

test("held keys open and close things once, but go on moving", () => {
  const held = (code: string, key: string) => press({ type: "terminal" }, code, key, undefined, true)
  expect(held("KeyT", "T")).toEqual([])
  expect(held("KeyW", "W")).toEqual([])
  expect(held("KeyE", "E")).toEqual([])
  expect(held("KeyL", "L")).toEqual([])
  expect(held("ArrowRight", "ArrowRight")).toEqual(["cycleTab"])
  expect(held("Equal", "=")).toEqual(["zoom"])
})

test("in a file's text the keys for panes work, unlike in other fields", () => {
  const inside = (selector: string | null) => Object.assign(new HTMLElement(), { closest: (asked: string) => (asked === selector ? {} : null), matches: () => true })
  expect(press({ type: "terminal" }, "KeyS", "S", inside("[data-file]"))).toEqual(["splitPane"])
  expect(press({ type: "terminal" }, "KeyS", "S", inside(null))).toEqual([])
})

test("a number without that tab is not used up, and closes nothing", () => {
  for (const view of [settings, { type: "terminal" }, { type: "switcher" }] as View[]) {
    const calls: string[] = []
    const store = createAppStore()
    store.setState({ view, tabs: [] })
    const stop = listenForShortcuts({ store, showTerminal: () => calls.push("showTerminal"), closeSearch: () => calls.push("closeSearch") } as unknown as Control)
    const event = Object.assign(new Event("keydown", { cancelable: true }), { code: "Digit5", key: "5", ctrlKey: false, shiftKey: false, altKey: true, metaKey: false })
    window.dispatchEvent(event)
    stop()
    expect([calls, event.defaultPrevented]).toEqual([[], false])
  }
})
