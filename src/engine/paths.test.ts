import { expect, test } from "bun:test"
import { candidatesIn, longestOf, MOST_CANDIDATES } from "./paths"

/** What would be a link, when these files exist. */
const linked = (text: string, ...files: string[]) =>
  longestOf(candidatesIn(text).filter(({ path }) => files.includes(path)))
    .toSorted((a, b) => a.index - b.index)
    .map(({ path, line, column, index, length }) => [path, line, column, text.slice(index, index + length)])

test("paths are found with their line and column, without the signs around them", () => {
  expect(linked("  --> src/main.rs:9:24", "src/main.rs")).toEqual([["src/main.rs", 9, 24, "src/main.rs:9:24"]])
  expect(linked("src/a.ts(12,3): error", "src/a.ts")).toEqual([["src/a.ts", 12, 3, "src/a.ts(12,3)"]])
  expect(linked("see (docs/x.md:7), or 'y.md'.", "docs/x.md", "y.md")).toEqual([["docs/x.md", 7, 1, "docs/x.md:7"], ["y.md", 1, 1, "y.md"]])
  expect(linked("grep.ts:3:const x", "grep.ts")).toEqual([["grep.ts", 3, 1, "grep.ts:3"]])
  expect(linked("src/a.ts:3:12:  return x", "src/a.ts")).toEqual([["src/a.ts", 3, 12, "src/a.ts:3:12"]])
  expect(linked("open FILE=/etc/hosts now", "/etc/hosts")).toEqual([["/etc/hosts", 1, 1, "/etc/hosts"]])
})

test("names with spaces, brackets and other scripts are found whole", () => {
  expect(linked("cat My notes (1).txt", "My notes (1).txt", "notes")).toEqual([["My notes (1).txt", 1, 1, "My notes (1).txt"]])
  expect(linked("app/[id]/page.tsx", "app/[id]/page.tsx")).toHaveLength(1)
  expect(linked("[1] (draft).md", "(draft).md")).toEqual([["(draft).md", 1, 1, "(draft).md"]])
  expect(linked("فتح ملف جديد.txt الآن", "ملف جديد.txt")).toHaveLength(1)
  expect(linked("a.txt   b.txt", "a.txt   b.txt", "a.txt", "b.txt").map(([path]) => path)).toEqual(["a.txt", "b.txt"])
})

test("options, signs and very long rows aren't asked about, and there is a limit", () => {
  expect(candidatesIn("-la -- ... ::")).toEqual([])
  expect(candidatesIn("x".repeat(3000))).toEqual([])
  const many = candidatesIn(Array.from({ length: 300 }, (_, at) => `f${at}`).join(" "))
  expect(many.length).toBe(MOST_CANDIDATES)
  expect(many.slice(0, 300).map(({ path }) => path)).toContain("f299")
})
