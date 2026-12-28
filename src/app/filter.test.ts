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
