import { expect, test } from "bun:test"
import { describeTab, filterItems, paneSought, withLastUsed } from "./filter"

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

test("a tab is told apart by its panes, its server or its folder", () => {
  const pane = (title: string, cwd: string | null = null, server: string | null = null) => ({ title, cwd, server })
  expect(describeTab("web", [pane("web"), pane("logs")], "/home/me")).toBe("2 panes: web, logs")
  expect(describeTab("vim", [pane("vim", "/home/me/notes")], "/home/me")).toBe("~/notes")
  expect(describeTab("vim", [pane("vim", "/home/meadow")], "/home/me")).toBe("/home/meadow")
  expect(describeTab("~/notes", [pane("~/notes", "/home/me/notes")], "/home/me")).toBeUndefined()
  expect(describeTab("vim", [pane("vim", "/srv", "atlas")], "/home/me")).toBe("atlas")
  expect(describeTab("/usr", [pane("/usr", "/")], "/home/me")).toBe("/")
  expect(describeTab("atlas", [pane("atlas", null, "atlas")], "/home/me")).toBeUndefined()
})

test("names in other scripts are found as they are typed", () => {
  const names = [item("バックアップ"), item("ハブ"), item("خادم الاختبار"), item("🚀 launch pad"), item("서울")]
  const only = (query: string) => filterItems(names, query).map(({ label }) => label)
  expect(only("ﾊﾞｯｸ")).toEqual(["バックアップ"])
  expect(only("ハ")).toEqual(["ハブ"])
  expect(only("ｌａｕｎｃｈ")).toEqual(["🚀 launch pad"])
  expect(only("🚀lpad")).toEqual(["🚀 launch pad"])
  expect(only("خـادم")).toEqual(["خادم الاختبار"])
  expect(only("서우")).toEqual(["서울"])
})

test("a search for another pane of a tab finds that pane", () => {
  const panes = [{ id: "a", title: "cedar" }, { id: "b", title: "birch" }]
  expect(paneSought("work", panes, "a", "bir")).toBe("b")
  expect(paneSought("work", panes, "a", "cedar")).toBeUndefined()
  expect(paneSought("work", panes, "a", "r")).toBeUndefined()
  expect(paneSought("work", panes, "a", "")).toBeUndefined()
  expect(paneSought("work", panes, "a", "work")).toBeUndefined()
  expect(paneSought("birch", panes, "a", "birch")).toBeUndefined()
})

test("the last used commands come first, once, and are still found by their group", () => {
  const all = [{ id: "a", ...item("Split", "Panes") }, { id: "b", ...item("Clear", "Terminal") }, { id: "c", ...item("Find", "Terminal") }]
  const list = withLastUsed(all, ["c", "gone", "a"])
  expect(list.map(({ id, group }) => [id, group])).toEqual([["c", "Last used"], ["a", "Last used"], ["b", "Terminal"]])
  expect(filterItems(list, "terminal").map(({ id }) => id)).toEqual(["c", "b"])
})
