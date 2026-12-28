import { expect, test } from "bun:test"
import { Ghostty } from "../../vendor/ghostty-web/lib/ghostty"
import { singleClick } from "./click"

const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time))

test("a click opens once nothing else was pressed, and a double click or a drag that follows doesn't", async () => {
  const target = new EventTarget()
  let opened = 0
  singleClick(target, Promise.resolve(20), () => opened++)
  await pause(40)
  expect(opened).toBe(1)
  target.dispatchEvent(new Event("mousedown"))
  for (const press of ["mousedown", "keydown"]) {
    singleClick(target, Promise.resolve(20), () => opened++)
    target.dispatchEvent(new Event(press))
  }
  singleClick(target, Promise.resolve(20), () => opened++)()
  await pause(40)
  expect(opened).toBe(1)
})

test("a path that wraps over rows of a real screen is one link with its place", async () => {
  const { logicalLines } = await import("../../vendor/ghostty-web/lib/providers/line-map")
  const ghostty = await Ghostty.fromModule(await WebAssembly.compile(await Bun.file("public/ghostty-vt.wasm").arrayBuffer()))
  const screen = ghostty.createTerminal(20, 5)
  screen.write("see /srv/forest/ملف notes.md:12:3 here")
  const rows = Array.from({ length: 5 }, (_, y) => screen.getLine(y)!)
  const buffer = {
    active: {
      getLine: (y: number) =>
        rows[y] && {
          length: rows[y].length,
          isWrapped: screen.isRowWrapped(y),
          getCell: (x: number) => ({ getCodepoint: () => rows[y][x].codepoint, getWidth: () => rows[y][x].width }),
        },
    },
  }
  const { mock } = await import("bun:test")
  const { builtInLink } = await import("../../vendor/ghostty-web/lib/providers/link-activation")
  mock.module("ghostty-web", () => ({ builtInLink, logicalLines }))
  const { fileLinks } = await import("./fileLinks")
  const asked: string[][] = []
  const opened: unknown[] = []
  const provider = fileLinks(
    { buffer } as never,
    async (names) => {
      asked.push(names)
      return names.map((name) => (name === "/srv/forest/ملف notes.md" ? "/real/notes.md" : null))
    },
    (path, line, column) => opened.push([path, line, column]),
  )
  const links = await new Promise<Parameters<Parameters<typeof provider.provideLinks>[1]>[0]>((resolve) => provider.provideLinks(2, resolve))
  expect(links?.map(({ text, range }) => [text, range])).toEqual([["/real/notes.md", { start: { x: 5, y: 1 }, end: { x: 13, y: 2 } }]])
  links?.[0].activate({} as MouseEvent, "")
  expect(opened).toEqual([["/real/notes.md", 12, 3]])
  // Nothing on the third row, so nothing is asked.
  await new Promise((resolve) => provider.provideLinks(3, resolve))
  expect(asked.length).toBe(1)
  mock.restore()
})
