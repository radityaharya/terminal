import { expect, test } from "bun:test"
import { describeTabs, filterItems, paneSought, withLastUsed } from "./filter"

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

const pane = (title: string, cwd: string | null = null, server: string | null = null) => ({ title, cwd, server })
const details = (...tabs: [string, ...ReturnType<typeof pane>[]][]) =>
  describeTabs(tabs.map(([label, ...panes]) => ({ label, panes })), "/home/me").map(({ detail }) => detail)

test("a tab shows what tells its panes apart, and nothing when they are alike", () => {
  const home = pane("~", "/home/me")
  expect(details(["web", pane("web"), pane("logs")])).toEqual(["2 panes: web, logs"])
  expect(details(["web", home, home, home])).toEqual([undefined])
  expect(details(["web", home, home, pane("vim")])).toEqual(["3 panes: ~, vim"])
  expect(details(["web", pane("vim", "/srv"), pane("vim", "/home/me/notes")])).toEqual(["2 panes: /srv, ~/notes"])
})

test("a tab shows its server, and its folder only beside another tab of that name", () => {
  expect(details(["vim", pane("vim", "/home/me/notes")])).toEqual([undefined])
  expect(details(["vim", pane("vim", "/home/me/notes")], ["vim", pane("vim", "/home/meadow")])).toEqual(["~/notes", "/home/meadow"])
  expect(details(["vim", pane("vim", "/srv")], ["vim", pane("vim", "/srv")])).toEqual([undefined, undefined])
  expect(details(["~", pane("~", "/home/me")], ["~", pane("~", "/srv")])).toEqual([undefined, "/srv"])
  expect(details(["vim", pane("vim", "/srv", "atlas")])).toEqual(["atlas"])
  expect(details(["atlas", pane("atlas", null, "atlas")])).toEqual([undefined])
})

test("a folder that isn't shown is still found, and then it shows", () => {
  const [about] = describeTabs([{ label: "logs", panes: [pane("vim", "/home/me/notes")] }], "/home/me")
  const tab = { ...item("logs", "Open"), ...about }
  expect(filterItems([tab], "notes").map(({ detail }) => detail)).toEqual(["~/notes"])
  expect(filterItems([tab], "vim").map(({ detail }) => detail)).toEqual(["vim"])
  expect(filterItems([tab], "logs").map(({ detail }) => detail)).toEqual([undefined])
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

test("the last used commands come first and stay in their group, but a search finds them once", () => {
  const all = [{ id: "a", ...item("Split", "Panes") }, { id: "b", ...item("Clear", "Terminal") }, { id: "c", ...item("Find", "Terminal") }]
  const list = withLastUsed(all, ["c", "gone", "a"])
  expect(list.map(({ id, group }) => [id, group])).toEqual([["last-c", "Last used"], ["last-a", "Last used"], ["a", "Panes"], ["b", "Terminal"], ["c", "Terminal"]])
  expect(filterItems(list, " ")).toEqual(list)
  for (const query of ["find", "fnd", "fidn"]) expect(filterItems(list, query).map(({ id }) => id)).toEqual(["c"])
})
