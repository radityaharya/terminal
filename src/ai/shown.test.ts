import { expect, test } from "bun:test"
import type { ToolItem } from "./session"
import { atHome, toolWords } from "./shown"

const tool = (part: Partial<ToolItem>): ToolItem => ({ id: 1, type: "tool", call: "c", kind: "other", title: "", status: "completed", input: {}, paths: [], output: "", diffs: [], exit: null, ...part })

test("files are named from the project, and those outside it are marked", () => {
  expect(toolWords(tool({ kind: "read", title: "read", paths: ["/work/forest/src/a.ts"] }), "/work/forest")).toEqual({ verb: "Read", what: "src/a.ts", outside: false })
  expect(toolWords(tool({ kind: "edit", diffs: [{ path: "/work/forest-old/a", before: "", after: "x" }] }), "/work/forest")).toEqual({ verb: "Edit", what: "/work/forest-old/a", outside: true })
})

test("a command is shown whole, wherever it runs", () => {
  expect(toolWords(tool({ kind: "execute", title: "shell", input: { command: "rm -rf build" }, paths: ["/elsewhere"] }), "/work")).toMatchObject({ verb: "Run", what: "rm -rf build" })
})

test("only what is inside home is shortened", () => {
  expect([atHome("/home/ada/x", "/home/ada"), atHome("/home/adam", "/home/ada")]).toEqual(["~/x", "/home/adam"])
})
