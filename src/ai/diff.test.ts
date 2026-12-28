import { expect, test } from "bun:test"
import { diffLines, firstChange, visible } from "./diff"

const shown = (before: string, after: string) => diffLines(before, after).lines.map((line) => (line.type === "gap" ? "…" : `${{ same: " ", removed: "-", added: "+" }[line.type]}${line.text}`))
const numbers = (count: number) => Array.from({ length: count }, (_, at) => `${at + 1}`)

test("changed lines come with a few around them", () => {
  const before = numbers(20)
  const after = before.map((line) => (line === "2" || line === "18" ? `${line}!` : line))
  expect(shown(before.join("\n"), after.join("\n"))).toEqual([" 1", "-2", "+2!", " 3", " 4", " 5", "…", " 15", " 16", " 17", "-18", "+18!", " 19", " 20"])
  expect(diffLines(before.join("\n"), after.join("\n"))).toMatchObject({ added: 2, removed: 2 })
})

test("a new and an emptied file", () => {
  expect(shown("", "a\nb\n")).toEqual(["+a", "+b"])
  expect(shown("a\nb\n", "")).toEqual(["-a", "-b"])
})

test("marks that change how text reads are shown", () => {
  expect(visible("a\u202eb\u200b\tc\r")).toBe("a⟨U+202E⟩b⟨U+200B⟩\tc⟨U+000D⟩")
})

test("a changed file opens at its first changed line", () => {
  expect(firstChange("a\nb\nc", "a\nB\nc")).toBe(2)
  expect(firstChange("", "new")).toBe(1)
  expect(firstChange("a\nb", "a")).toBe(1)
})
