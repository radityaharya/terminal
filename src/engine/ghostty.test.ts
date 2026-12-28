import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import type { Backend, SessionMessage } from "@/ipc/backend"
import { madeTheme } from "@/theme/made"
import { Ghostty } from "../../vendor/ghostty-web/lib/ghostty"
import { builtInLink } from "../../vendor/ghostty-web/lib/providers/link-activation"
import { logicalLines } from "../../vendor/ghostty-web/lib/providers/line-map"
import type { Look, PaneHooks } from "./types"

const { document: realDocument, fetch: realFetch, ResizeObserver: realObserver } = globalThis
let ghostty: Ghostty
let screen: ReturnType<Ghostty["createTerminal"]>

beforeAll(async () => {
  ghostty = await Ghostty.fromModule(await WebAssembly.compile(await Bun.file("public/ghostty-vt.wasm").arrayBuffer()))
  const nothing = () => {}
  const element = () => ({ dataset: {}, append: nothing, addEventListener: nothing, remove: nothing })
  Object.assign(globalThis, {
    document: { createElement: element, fonts: { load: async () => [] } },
    fetch: async () => new Response(Bun.file("public/ghostty-vt.wasm")),
    ResizeObserver: class { disconnect = nothing },
  })
  /** The real screen without the parts that draw. */
  class Terminal {
    constructor() {
      screen = ghostty.createTerminal(80, 24)
    }
    write = (data: string | Uint8Array) => void screen.write(data)
    loadAddon = nothing
    open = nothing
    onData = nothing
    attachCustomKeyEventHandler = nothing
    onBinary = nothing
    onResize = nothing
    onFontMetricsChange = nothing
    onTitleChange = nothing
    onBell = nothing
    onClipboardWrite = nothing
    onSelectionCommit = nothing
    registerLinkProvider = nothing
  }
  mock.module("ghostty-web", () => ({ builtInLink, logicalLines, Ghostty, Terminal, FitAddon: class {}, SearchAddon: class { onDidChangeResults = nothing } }))
})
afterAll(() => {
  mock.restore()
  Object.assign(globalThis, { document: realDocument, fetch: realFetch, ResizeObserver: realObserver })
})

test("the cursor shows only while something runs", async () => {
  const { ghosttyEngine } = await import("./ghostty")
  let fails = false
  let receive: (message: SessionMessage) => void = () => {}
  const backend = {
    openSession: async (_: unknown, given: typeof receive) => {
      if (fails) throw new Error("no such program")
      receive = given
    },
  } as unknown as Backend
  const hooks = { session: () => {}, failed: () => {} } as unknown as PaneHooks
  const look = { settings: { fontFamily: "Mono", fontWeight: 500 }, theme: madeTheme("default", "Default"), dark: true, fontSize: 13 } as unknown as Look
  const pane = ghosttyEngine(backend)("pane-1", look, hooks)
  const program = { profile: null, command: null, machine: null, cwd: null }
  const cursor = () => screen.getCursor().visible

  await pane.start(program)
  expect(cursor()).toBe(true)
  // The program ends in the middle of an escape sequence.
  receive({ data: new TextEncoder().encode("bye\x1b]0;half a tit") })
  receive({ event: { type: "exited", code: 1, signal: null } })
  expect(cursor()).toBe(false)
  await pane.start(program)
  expect(cursor()).toBe(true)
  expect(screen.getLine(0)?.map(({ codepoint }) => String.fromCodePoint(codepoint || 32)).join("").trimEnd()).toBe("bye")
  receive({ event: { type: "exited", code: 1, signal: null } })
  fails = true
  await expect(pane.start(program)).rejects.toThrow("no such program")
  expect(cursor()).toBe(false)
})
