import { beforeAll, expect, test } from "bun:test"
import { copyFileSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Ghostty } from "../../vendor/ghostty-web/lib/ghostty"
import { plainKey } from "../../vendor/ghostty-web/lib/plain-keys"
import { Key, KeyAction, type KeyEvent, Mods } from "../../vendor/ghostty-web/lib/types"
import { isShiftEnter, NEW_LINE } from "./newline"

let ghostty: Ghostty
beforeAll(async () => {
  ghostty = await Ghostty.load(new URL("../../public/ghostty-vt.wasm", import.meta.url).pathname)
})

const press = (key: Key, mods: number, utf8?: string): KeyEvent => ({ action: KeyAction.PRESS, key, mods, consumedMods: 0, utf8, unshiftedCodepoint: utf8?.toLowerCase().codePointAt(0) ?? 0, composing: false })

/** A program in a pseudo terminal, whose output the engine reads and whose input it writes. */
function run(command: string[], env: Record<string, string> = {}) {
  const screen = ghostty.createTerminal(80, 24)
  const encoder = ghostty.createKeyEncoder()
  let output = ""
  const child = Bun.spawn(command, {
    env: { TERM: "xterm-256color", PATH: "/usr/bin:/bin", HOME: "/nonexistent", PS1: "$ ", ...env },
    terminal: {
      cols: 80,
      rows: 24,
      data(_, data) {
        output += new TextDecoder().decode(data)
        screen.write(data)
      },
    },
  })
  const until = async (found: string) => {
    for (let tries = 0; !output.includes(found) && tries < 500; tries++) await Bun.sleep(10)
    expect(output).toContain(found)
  }
  const type = (text: string) => child.terminal?.write(text)
  const key = (event: KeyEvent) => {
    encoder.syncFromTerminal(screen)
    type(plainKey(new TextDecoder().decode(encoder.encode(event)), event, screen))
  }
  return { until, type, key, output: () => output, stop: () => child.kill("SIGKILL") }
}

for (const command of [["bash", "--norc", "--noprofile"], ["dash"], ["zsh", "-f"]]) {
  test.skipIf(!existsSync(`/usr/bin/${command[0]}`))(`${command[0]} without our file runs the line with a modified Enter and types no code`, async () => {
    const shell = run(command)
    await shell.until("$ ")
    let count = 0
    for (const enter of [press(Key.ENTER, Mods.SHIFT), press(Key.ENTER, Mods.CTRL), press(Key.M, Mods.CTRL, "m")]) {
      shell.type(`echo at$((${++count}))`)
      shell.key(enter)
      await shell.until(`at${count}\r\n`)
    }
    shell.type("echo ")
    shell.key(press(Key.SEMICOLON, Mods.CTRL, ";"))
    await shell.until("echo ;")
    expect(shell.output()).not.toMatch(/;\d+[u~]/)
    shell.stop()
  })
}

test.skipIf(!existsSync("/usr/bin/zsh"))("zsh with our file starts a new line with Shift+Enter and runs the command with Ctrl+Enter", async () => {
  const home = mkdtempSync(join(tmpdir(), "zsh-"))
  copyFileSync(new URL("../../src-tauri/shell/zshenv", import.meta.url).pathname, join(home, ".zshenv"))
  writeFileSync(join(home, ".zshrc"), "PS1='$ '\n")
  // Ubuntu's own zshrc would stop at a question where its folders are open to others.
  const shell = run(["zsh"], { HOME: home, ZDOTDIR: home, TERMINAL_ZDOTDIR: home, skip_global_compinit: "1" })
  await shell.until("\x1b]7777;line;empty")
  shell.type("echo one$((1))")
  shell.type(NEW_LINE)
  shell.type("echo two$((2))")
  await shell.until("two")
  expect(shell.output()).not.toContain("one1\r\n")
  shell.key(press(Key.ENTER, Mods.CTRL))
  await shell.until("one1\r\ntwo2\r\n")
  shell.stop()
  rmSync(home, { recursive: true, force: true })
})

for (const [asks, code] of [
  [">1u", "13;2u"],
  [">4;1m", "27;2;13~"],
  [">4;2m", "27;2;13~"],
]) {
  test(`a program that sends CSI ${asks} reads the code of Shift+Enter`, async () => {
    const program = run(["bash", "--norc", "--noprofile", "-c", `stty raw -echo; printf '\\e[${asks}ready'; head -c ${code.length + 2} | od -An -c | tr -d ' '`])
    await program.until("ready")
    program.key(press(Key.ENTER, Mods.SHIFT))
    await program.until(`033[${code}`)
    program.stop()
  })
}

test("only a plain Shift+Enter press starts a new line", () => {
  const event = { type: "keydown", key: "Enter", shiftKey: true, ctrlKey: false, altKey: false, metaKey: false }
  expect(isShiftEnter(event)).toBe(true)
  for (const other of [{ type: "keyup" }, { key: "a" }, { shiftKey: false }, { ctrlKey: true }, { altKey: true }, { metaKey: true }])
    expect(isShiftEnter({ ...event, ...other })).toBe(false)
})
