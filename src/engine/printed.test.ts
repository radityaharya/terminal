import { expect, test } from "bun:test"
import { type Screen, watchPrinted } from "./printed"

/** A screen that only knows lines and carriage returns. */
function screen() {
  let text = ""
  let raw = ""
  const of: Screen = {
    write: (data) => {
      raw += new TextDecoder().decode(data)
      text = raw.replace(/\x1b\][^\x07]*(\x07|$)|\x1b\[[0-9;?]*[a-zA-Z]|\r/g, "")
    },
    column: () => text.length - text.lastIndexOf("\n") - 1,
    lines: (last) => text.split("\n").slice(0, last ? undefined : -1),
  }
  return of
}

function printed(...chunks: string[]) {
  const watch = watchPrinted()
  const on = screen()
  for (const chunk of chunks) watch.write(new TextEncoder().encode(chunk), on)
  return watch.read(on)
}

const C = "\x1b]133;C\x07"
const D = "\x1b]133;D;0\x07"

test("only what the command printed, not its own line or the next prompt", () => {
  expect(printed(`% make\r\n${C}one\r\ntwo\r\n${D}% echo s`)).toBe("one\ntwo")
  expect(printed("% make\r\n", `${C}one\r\n`, `two\r\n${D}% `)).toBe("one\ntwo")
  expect(printed(`% printf x\r\n${C}x${D}\r\n% `)).toBe("x")
  expect(printed(`% true\r\n${C}${D}% `)).toBe("")
  expect(printed(`% echo\r\n${C}\r\n\r\n${D}% `)).toBe("")
  expect(printed(`% a\r\n${C}\x1b[31mred\x1b[0m\r\n${D}% `)).toBe("red")
})

test("what a command that is still on has printed so far", () => {
  expect(printed(`% serve\r\n${C}listening\r\n`)).toBe("listening")
})

test("the marks may arrive in pieces", () => {
  const all = `% a\r\n${C}one\r\n${D}% `
  for (let cut = 1; cut < all.length; cut++) expect(printed(all.slice(0, cut), all.slice(cut))).toBe("one")
})

test("nothing when it can't be told", () => {
  expect(printed("% make\r\none\r\n% ")).toBeNull()
  // The end of a command before this one.
  expect(printed(`one\r\n${D}% `)).toBeNull()
  expect(printed(`% vim\r\n${C}\x1b[?1049h~\r\n\x1b[?1049l${D}% `)).toBeNull()
  expect(printed(`% clear\r\n${C}a\r\n\x1b[H\x1b[2J${D}% `)).toBeNull()
})
