import { beforeAll, expect, test } from "bun:test"
import { Ghostty } from "../../vendor/ghostty-web/lib/ghostty"
import { plainKey } from "../../vendor/ghostty-web/lib/plain-keys"
import { Key, KeyAction, type KeyEvent, Mods } from "../../vendor/ghostty-web/lib/types"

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

const press = (key: Key, mods: number, utf8?: string): KeyEvent => ({ action: KeyAction.PRESS, key, mods, consumedMods: 0, utf8, unshiftedCodepoint: utf8?.toLowerCase().codePointAt(0) ?? 0, composing: false })

const PRESSES: [string, KeyEvent, string][] = [
  ["Shift+Enter", press(Key.ENTER, Mods.SHIFT), "\r"],
  ["Ctrl+Enter", press(Key.ENTER, Mods.CTRL), "\r"],
  ["Ctrl+Alt+Enter", press(Key.ENTER, Mods.CTRL | Mods.ALT), "\x1b\r"],
  ["Super+Enter", press(Key.ENTER, Mods.SUPER), ""],
  ["Ctrl+Tab", press(Key.TAB, Mods.CTRL), "\t"],
  ["Ctrl+Shift+Tab", press(Key.TAB, Mods.CTRL | Mods.SHIFT), "\x1b[Z"],
  ["Shift+Escape", press(Key.ESCAPE, Mods.SHIFT), "\x1b"],
  ["Ctrl+I", press(Key.I, Mods.CTRL, "i"), "\t"],
  ["Ctrl+M", press(Key.M, Mods.CTRL, "m"), "\r"],
  ["Ctrl+[", press(Key.BRACKET_LEFT, Mods.CTRL, "["), "\x1b"],
  ["Ctrl+Shift+J", press(Key.J, Mods.CTRL | Mods.SHIFT, "J"), "\n"],
  ["Ctrl+Shift+C on a Cyrillic layout", press(Key.C, Mods.CTRL | Mods.SHIFT, "С"), "\x03"],
  ["Ctrl+;", press(Key.SEMICOLON, Mods.CTRL, ";"), ";"],
  ["Ctrl+.", press(Key.PERIOD, Mods.CTRL, "."), "."],
]

function sends(asks: string, event: KeyEvent) {
  const terminal = ghostty.createTerminal(80, 24)
  const encoder = ghostty.createKeyEncoder()
  terminal.write(asks)
  encoder.syncFromTerminal(terminal)
  const coded = new TextDecoder().decode(encoder.encode(event))
  return { coded, sent: plainKey(coded, event, terminal) }
}

test("a program that asked for no key codes gets ordinary keys", () => {
  for (const [name, event, plain] of PRESSES) expect([name, sends("", event).sent]).toEqual([name, plain])
})

test("a program that asked, in any of the three ways, keeps the codes", () => {
  for (const asks of ["\x1b[>1u", "\x1b[>4;1m", "\x1b[>4;2m"])
    for (const [name, event] of PRESSES) {
      const { coded, sent } = sends(asks, event)
      expect([asks, name, sent]).toEqual([asks, name, coded])
    }
  expect(sends("\x1b[>4;1m", press(Key.ENTER, Mods.SHIFT)).sent).toBe("\x1b[27;2;13~")
  expect(sends("\x1b[>1u", press(Key.ENTER, Mods.SHIFT)).sent).toBe("\x1b[13;2u")
})
