import { beforeAll, expect, test } from "bun:test"
import { Ghostty } from "../../vendor/ghostty-web/lib/ghostty"

let ghostty: Ghostty
beforeAll(async () => {
  ghostty = await Ghostty.load(new URL("../../public/ghostty-vt.wasm", import.meta.url).pathname)
})

test("the modifyOtherKeys level a program asked for is known, also when the request arrives in pieces", () => {
  const terminal = ghostty.createTerminal(80, 24)
  const after = (output: string) => (terminal.write(output), terminal.getModifyOtherKeys())
  expect(after("plain")).toBe(0)
  expect(after("\x1b[>4;1m")).toBe(1)
  expect(after("\x1b[31m\x1b[>1;2m")).toBe(1)
  expect(after("\x1b[>4;2m")).toBe(2)
  expect(after("\x1b[>4m")).toBe(0)
  expect([after("text\x1b"), after("[>4;"), after("2m")]).toEqual([0, 0, 2])
  expect(after("\x1b[>4n")).toBe(0)
  expect(after("\x1b[>4;1m\x1b[>m")).toBe(0)
  expect(after("\x1b[>4;1m\x1bc")).toBe(0)
  expect(after("\x1b]0;title\x1b[>4;1m")).toBe(1)
})
