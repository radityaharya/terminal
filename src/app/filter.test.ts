import { expect, test } from "bun:test"
import { filterItems } from "./filter"

const item = (label: string, group = "Servers") => ({ label, group })
const items = [item("atlas"), item("nas at home"), item("meadow"), item("media")]
const found = (query: string) => filterItems(items, query).map(({ label }) => label)

test("names that start with the words come first", () => {
  expect(found("at")).toEqual(["atlas", "nas at home"])
  expect(found("home nas")).toEqual(["nas at home"])
})

test("a missing letter still finds a name, but only when nothing matches as typed", () => {
  expect(found("atls")).toEqual(["atlas"])
  expect(found("mdow")).toEqual(["meadow"])
  expect(found("med")).toEqual(["media"])
  expect(found("zzz")).toEqual([])
})

test("the whole name comes first, then the start of a word, then the rest", () => {
  const names = (query: string, ...labels: string[]) => filterItems(labels.map((label) => item(label)), query).map(({ label }) => label)
  expect(names("web", "web-1", "cobweb", "old web", "web")).toEqual(["web", "web-1", "old web", "cobweb"])
  expect(names("db", "feedbin", "prod-db")).toEqual(["prod-db", "feedbin"])
  expect(names("split d", "Split and drag", "Split down")).toEqual(["Split down", "Split and drag"])
})

test("the group with the best match leads", () => {
  const found = filterItems([item("web-1", "Open"), item("web", "Servers")], "web")
  expect(found.map(({ group }) => group)).toEqual(["Servers", "Open"])
})

test("accents don't have to be typed, and may be", () => {
  const names = [item("Zürich"), item("münster")]
  expect(filterItems(names, "zurich")).toEqual([names[0]])
  expect(filterItems(names, "MÜN")).toEqual([names[1]])
})

test("one wrong, swapped or extra letter still finds a name", () => {
  for (const typed of ["atlsa", "atkas", "attlas", "tlas"]) expect(found(typed)).toEqual(["atlas"])
  expect(found("meadwo")).toEqual(["meadow"])
  expect(found("nas hoem")).toEqual(["nas at home"])
  expect(found("atxyz")).toEqual([])
  expect(found("xy")).toEqual([])
})
