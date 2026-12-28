import { expect, test } from "bun:test"
import type { Settings } from "@/ipc/bindings"
import { ACTION_IDS, type ActionId, keysOf } from "./actions"
import { conflictsWith, isSequence, Sequencer, shortcutOf, withTwoStepKeys } from "./shortcuts"

const settings = (shortcuts: Settings["shortcuts"] = {}) => ({ shortcuts }) as Settings
/** The two-step keys a user gets by choosing this first key. */
const after = (first: string, shortcuts: Settings["shortcuts"] = {}) =>
  settings(withTwoStepKeys(first, settings(shortcuts)))

function sequencer(from: Settings, timeout = 20) {
  const log: (string[] | null | ActionId)[] = []
  const keys = new Sequencer({ waiting: (pressed) => log.push(pressed), timedOut: (action) => log.push(action) }, timeout)
  keys.use(from)
  return { keys, log }
}

const press = (key: string, code: string, modifiers: Partial<KeyboardEvent> = {}) =>
  shortcutOf({ key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...modifiers })

test("names key presses the way shortcuts are written", () => {
  expect(press("T", "KeyT", { ctrlKey: true, shiftKey: true })).toBe("Ctrl+Shift+T")
  expect(press("|", "Backslash", { shiftKey: true })).toBe("Shift+\\")
  expect(press("_", "Minus", { ctrlKey: true, shiftKey: true })).toBe("Ctrl+Shift+-")
  expect(press("!", "Digit1", { altKey: true, shiftKey: true })).toBe("Alt+Shift+1")
  expect(press("ArrowLeft", "ArrowLeft", { ctrlKey: true, altKey: true })).toBe("Ctrl+Alt+Left")
  expect(press("Control", "ControlLeft", { ctrlKey: true })).toBeUndefined()
})

test("no two default shortcuts are the same", () => {
  const all = ACTION_IDS.flatMap((id) => keysOf(id, settings()))
  expect(all.length).toBe(new Set(all).size)
})

test("Ctrl+V pastes, also with older settings, unless it is in use there or was taken away", () => {
  const keys = (shortcuts: Settings["shortcuts"]) => keysOf("pasteOrGiveKey", settings(shortcuts))
  expect(keys({})).toEqual(["Ctrl+V"])
  expect(keys({ paste: ["Ctrl+Shift+V", "Shift+Insert"], copyOrInterrupt: ["Ctrl+C"] })).toEqual(["Ctrl+V"])
  expect(keys({ splitDown: ["Ctrl+V"] })).toEqual([])
  expect(keys({ newTab: ["Ctrl+V C"] })).toEqual([])
  expect(keys({ pasteOrGiveKey: [] })).toEqual([])
})

test("the key for the last used tab leaves the user's own shortcuts alone", () => {
  expect(keysOf("lastTab", settings())).toEqual(["Ctrl+Shift+L"])
  expect(keysOf("lastTab", settings({ clear: ["Ctrl+Shift+L"] }))).toEqual([])
})

test("a sequence waits for its second key", () => {
  const { keys, log } = sequencer(after("Ctrl+A"))
  expect(keys.press("Ctrl+A")).toEqual({ type: "taken" })
  expect(keys.press("C")).toEqual({ type: "run", actions: ["newTab"] })
  expect(log).toEqual([["Ctrl+A"], null])
  expect(keys.press("C")).toEqual({ type: "pass" })
})

test("Escape and unknown keys end the wait without reaching the program", () => {
  const { keys } = sequencer(after("Ctrl+A"))
  for (const key of ["Escape", "Q"]) {
    keys.press("Ctrl+A")
    expect(keys.press(key)).toEqual({ type: "taken" })
    expect(keys.press("C")).toEqual({ type: "pass" })
  }
})

test("pressing the prefix twice sends it once", () => {
  const { keys } = sequencer(after("Ctrl+A"))
  keys.press("Ctrl+A")
  expect(keys.press("Ctrl+A")).toEqual({ type: "literal", keys: "Ctrl+A" })
})

test("a first key that does nothing alone waits until a key follows", async () => {
  const { keys, log } = sequencer(after("Ctrl+A"))
  keys.press("Ctrl+A")
  await Bun.sleep(40)
  expect(log).toEqual([["Ctrl+A"]])
  expect(keys.press("C")).toEqual({ type: "run", actions: ["newTab"] })
  expect(log).toEqual([["Ctrl+A"], null])
})

test("a single key that also starts a sequence runs when nothing fits", async () => {
  const { keys, log } = sequencer(after("Ctrl+A", { selectAll: ["Ctrl+A"] }))
  keys.press("Ctrl+A")
  await Bun.sleep(40)
  expect(log.at(-1)).toBe("selectAll")
  keys.press("Ctrl+A")
  expect(keys.press("Ctrl+Shift+T")).toEqual({ type: "run", actions: ["selectAll", "newTab"] })
  keys.press("Ctrl+A")
  expect(keys.press("C")).toEqual({ type: "run", actions: ["newTab"] })
})

test("sequences can be longer than two keys", () => {
  const { keys } = sequencer(settings({ find: ["Ctrl+K W F"] }))
  expect(keys.press("Ctrl+K")).toEqual({ type: "taken" })
  expect(keys.press("W")).toEqual({ type: "taken" })
  expect(keys.press("F")).toEqual({ type: "run", actions: ["find"] })
})

test("sequences may start with different keys, and none is there by default", () => {
  const { keys } = sequencer(settings({ find: ["Ctrl+B F"], newTab: ["Ctrl+Space C"] }))
  keys.press("Ctrl+B")
  expect(keys.press("F")).toEqual({ type: "run", actions: ["find"] })
  keys.press("Ctrl+Space")
  expect(keys.press("C")).toEqual({ type: "run", actions: ["newTab"] })
  expect(ACTION_IDS.flatMap((id) => keysOf(id, settings())).some(isSequence)).toBe(false)
  keys.use(settings())
  expect(keys.press("Ctrl+B")).toEqual({ type: "pass" })
})

test("choosing a first key twice adds nothing new", () => {
  const once = after("Ctrl+B")
  expect(withTwoStepKeys("Ctrl+B", once)).toEqual(once.shortcuts)
})

test("conflicts are named", () => {
  expect(conflictsWith("Ctrl+Shift+T", "find", settings())).toEqual([{ action: "newTab", kind: "same" }])
  expect(conflictsWith("Ctrl+Shift+T", "newTab", settings())).toEqual([])
  const waits = conflictsWith("Ctrl+A", "selectAll", after("Ctrl+A"))
  expect(waits.length).toBeGreaterThan(5)
  expect(waits.every((conflict) => conflict.kind === "waits")).toBe(true)
})

test("Shift+Tab is recognised although WebKitGTK doesn't name it", () => {
  const press = { key: "Unidentified", code: "Tab", ctrlKey: true, altKey: false, shiftKey: true, metaKey: false }
  expect(shortcutOf(press)).toBe("Ctrl+Shift+Tab")
})
