import { expect, test } from "bun:test"
import { LONGEST_LINE, linesOf, matchesIn, MOST_MATCHES, sizeText } from "./text"

test("lines end as any system ends them, and a huge one is cut", () => {
  expect(linesOf("a\r\nb\rc\n").lines).toEqual(["a", "b", "c"])
  expect(linesOf("").lines).toEqual([""])
  expect(linesOf("a\n\n").lines).toEqual(["a", ""])
  const long = linesOf("x".repeat(LONGEST_LINE + 5))
  expect([long.lines[0].length, long.clipped]).toEqual([LONGEST_LINE + 1, true])
})

test("find takes the text as it is, in either case, and stops counting somewhere", () => {
  expect(matchesIn(["A.b a.B", "axb"], "a.b")).toEqual([{ line: 0, from: 0, to: 3 }, { line: 0, from: 4, to: 7 }])
  expect(matchesIn(["x"], "")).toEqual([])
  expect(matchesIn(Array(3).fill("aaaa".repeat(1000)), "a").length).toBe(MOST_MATCHES)
})

test("sizes are said in words people use", () => {
  expect([sizeText(12), sizeText(2048), sizeText(4.2 * 1024 * 1024), sizeText(230 * 1024 * 1024)]).toEqual(["12 bytes", "2 KB", "4.2 MB", "230 MB"])
})
