import { afterEach, beforeEach, expect, test } from "bun:test"
import type { Control } from "@/control/control"
import { createAppStore } from "@/control/store"
import { listenForShortcuts } from "./keyboard"
import { isTyped, keepTyping } from "./typing"

const press = { key: "a", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }

test("typing goes back to where it was, but copying and moving on with Tab don’t", () => {
  for (const key of ["a", "A", "é", " ", "Enter", "Backspace", "Dead"]) expect(isTyped({ ...press, key })).toBe(true)
  for (const key of ["Tab", "Shift", "Control"]) expect(isTyped({ ...press, key })).toBe(false)
  for (const key of ["ArrowLeft", "End", "PageUp"]) expect(isTyped({ ...press, key, shiftKey: true })).toBe(false)
  expect(isTyped({ ...press, key: "A", shiftKey: true })).toBe(true)
  for (const held of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) expect(isTyped({ ...press, key: "c", ...held })).toBe(false)
})

/** As much of a page as this needs. Every element names the selectors it answers to. */
class Item extends EventTarget {
  isConnected = true
  readonly inside: Item[] = []
  readonly got: string[] = []
  constructor(
    readonly is: string,
    readonly parent: Item | null = null,
    readonly tabIndex = -1,
  ) {
    super()
    parent?.inside.push(this)
    this.addEventListener("keydown", (event) => this.got.push((event as KeyboardEvent).key))
  }
  matches(selector: string) {
    return selector.split(", ").includes(this.is)
  }
  closest(selector: string): Item | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null)
  }
  contains(other: Item | null): boolean {
    return other !== null && (other === this || this.contains(other.parent))
  }
  querySelector(selector: string): Item | null {
    for (const item of this.inside) {
      const found = item.matches(selector) ? item : item.querySelector(selector)
      if (found) return found
    }
    return null
  }
  focus() {
    page.activeElement = this
    send("focusin", this)
  }
}
class Key extends Event {
  constructor(type: string, from: object) {
    super(type, { cancelable: true })
    for (const name of ["key", "code", "ctrlKey", "shiftKey", "altKey", "metaKey"]) Object.defineProperty(this, name, { value: Reflect.get(from, name) })
  }
}

let page: EventTarget & { body: Item; activeElement: Item; querySelector(selector: string): Item | null }
let selected = false

function send(type: string, target: Item, event = new Event(type, { cancelable: true })) {
  Object.defineProperty(event, "target", { value: target })
  if (type === "keydown") window.dispatchEvent(event)
  if (!event.defaultPrevented) page.dispatchEvent(event)
  return event
}
const key = (name: string, held: object = {}) =>
  send("keydown", page.activeElement, new Key("keydown", { ...press, key: name, code: `Key${name.toUpperCase()}`, ...held }))
/** As the web view does it: a press takes the focus to what can have it, or away. */
function click(target: Item, selects = false) {
  selected = false
  send("mousedown", target)
  const taker = target.closest("[role=log], textarea, .terminal-host")
  if (taker) taker.focus()
  else page.activeElement = page.body
  selected = selects
  send("click", target)
}

const real = Object.fromEntries(["window", "document", "HTMLElement", "Element", "HTMLInputElement", "HTMLTextAreaElement", "Node", "KeyboardEvent", "getSelection"].map((name) => [name, Reflect.get(globalThis, name)]))
let stop = () => {}
let calls: string[] = []
let first: Item, second: Item, ended: Item, notice: Item, message: Item, log: Item, reply: Item

beforeEach(() => {
  const body = new Item("body")
  const nothing = class {}
  page = Object.assign(new EventTarget(), { body, activeElement: body, querySelector: (selector: string) => body.querySelector(selector) })
  Object.assign(globalThis, { window: new EventTarget(), document: page, HTMLElement: Item, Element: Item, Node: Item, HTMLInputElement: nothing, HTMLTextAreaElement: nothing, KeyboardEvent: Key })
  globalThis.getSelection = () => ({ isCollapsed: !selected, toString: () => (selected ? "some text" : "") }) as Selection
  first = new Item(".terminal-host", new Item("section[aria-label=Terminal]", body), 0)
  const pane = new Item("section[aria-label=Terminal]", body)
  second = new Item(".terminal-host", pane, 0)
  ended = new Item(".select-text", pane)
  notice = new Item(".select-text", body)
  const tool = new Item("[data-tool]", body)
  log = new Item("[role=log]", tool)
  reply = new Item(".select-text", log)
  message = new Item("textarea", tool, 0)
  calls = []
  const store = createAppStore()
  store.setState({ activeTab: "tab", tabs: [{ id: "tab", name: null, root: { type: "pane", id: "pane" }, activePane: "pane", maximized: null }] })
  const control = {
    store, focusedPane: () => "pane", focusPane: () => first.focus(), report: () => {},
    copyText: async (text: string) => (calls.push(`copy ${text}`), { ok: true }),
    pasteOrGiveKey: async () => (calls.push("paste"), { ok: true }),
  } as unknown as Control
  const stops = [listenForShortcuts(control), keepTyping(control)]
  stop = () => stops.forEach((end) => end())
})
afterEach(() => {
  stop()
  Object.assign(globalThis, real)
})

test("a plain click in text leaves the keyboard where someone types", () => {
  first.focus()
  click(notice)
  expect(page.activeElement).toBe(first)
  click(reply)
  expect(page.activeElement).toBe(message)
})

test("selected text stays for copying, and the next letter isn’t lost", () => {
  first.focus()
  click(notice, true)
  key("Control", { ctrlKey: true })
  key("c", { ctrlKey: true, shiftKey: true })
  expect(calls).toEqual(["copy some text"])
  expect(page.activeElement).toBe(page.body)
  key("x")
  expect(page.activeElement).toBe(first)
  expect(first.got).toEqual(["x"])
})

test("with text of the conversation selected, a paste goes to the message and never to the terminal", () => {
  first.focus()
  click(reply, true)
  expect(page.activeElement).toBe(log)
  expect(key("v", { ctrlKey: true }).defaultPrevented).toBe(false)
  expect(page.activeElement).toBe(message)
  expect(calls).toEqual([])
  first.focus()
  click(notice, true)
  key("v", { ctrlKey: true })
  expect(page.activeElement).toBe(first)
  expect(calls).toEqual(["paste"])
})

test("typing after selecting the text of an ended pane goes to that pane", () => {
  first.focus()
  click(ended, true)
  key("x")
  expect(page.activeElement).toBe(second)
  expect([first.got, second.got]).toEqual([[], ["x"]])
})

test("the keyboard never leaves an open dialog", () => {
  first.focus()
  new Item("[role=dialog]", page.body)
  click(notice)
  expect(page.activeElement).toBe(page.body)
  key("x")
  expect(first.got).toEqual([])
})
