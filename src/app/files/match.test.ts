import { expect, test } from "bun:test"
import { matching, named, typedPath } from "./match"

const all = ["README.md", "src/app/routes.ts", "src/routes/index.ts", "src/app/deep/er/route.test.ts", "notes/שלום.txt", "two\nlines"].map(named)

test("the file's own name comes first, then what is near", () => {
  expect(matching(all, "route", 10).shown).toEqual(["src/app/routes.ts", "src/app/deep/er/route.test.ts", "src/routes/index.ts"])
  expect(matching(all, "ROUTES app", 10).shown[0]).toBe("src/app/routes.ts")
  expect(matching(all, "שלום", 10).shown).toEqual(["notes/שלום.txt"])
  expect(matching(all, "rdme", 10).shown).toEqual(["README.md"])
  expect(matching(all, "nothing", 10)).toEqual({ shown: [], count: 0 })
  expect(matching(all, "", 2)).toEqual({ shown: ["README.md", "src/app/routes.ts"], count: 6 })
  expect(matching(all, "s", 2)).toMatchObject({ count: 5, shown: { length: 2 } })
})

test("twenty thousand names are matched between two letters", () => {
  const many = Array.from({ length: 20_000 }, (_, i) => named(`src/module-${i % 300}/part-${i}/file-${i}.ts`))
  const started = performance.now()
  for (const query of ["f", "fi", "file-19", "mod 7 file", "zzzz"]) matching(many, query, 200)
  expect(performance.now() - started).toBeLessThan(500)
})

test("a typed path may name a line", () => {
  expect(typedPath(" /etc/hosts ")).toEqual({ path: "/etc/hosts", line: 1, column: 1 })
  expect(typedPath("src/a.ts:9:24")).toEqual({ path: "src/a.ts", line: 9, column: 24 })
  expect(typedPath("~/a:3")).toEqual({ path: "~/a", line: 3, column: 1 })
  expect(typedPath("routes")).toBeNull()
})
