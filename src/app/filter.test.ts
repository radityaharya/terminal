import { expect, test } from "bun:test"
import { describeTabs, filterItems, marksOf, paneSought, tabNote, withLastUsed } from "./filter"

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

test("the letters that were found are marked, as they are written in the name", () => {
  const marked = (label: string, query: string, detail?: string) => {
    const marks = marksOf({ ...item(label), detail }, query)
    const cut = (text: string, ranges: [number, number][]) => ranges.map(([from, to]) => text.slice(from, to))
    return [...cut(label, marks.label), ...cut(detail ?? "", marks.detail)]
  }
  expect(marked("media", "ed")).toEqual(["ed"])
  expect(marked("Split and drag down", "spl d")).toEqual(["Spl", "d"])
  expect(marked("feed-db", "db")).toEqual(["db"])
  expect(marked("media", "med", "dev@media.test")).toEqual(["med"])
  expect(marked("media", "med dev", "dev@media.test")).toEqual(["med", "dev"])
  expect(marked("media", "servers")).toEqual([])
  expect(marked("media", "")).toEqual([])
  // Forgiving: some letters missing, wrong, too many or swapped.
  expect(marked("meadow", "mdow")).toEqual(["m", "dow"])
  expect(marked("atlas", "atkas")).toEqual(["at", "as"])
  expect(marked("atlas", "attlas")).toEqual(["atlas"])
  expect(marked("atlas", "atlsa")).toEqual(["atlas"])
  expect(marked("nas at home", "nas hoem")).toEqual(["nas", "home"])
  // Other scripts.
  expect(marked("Zu\u0308rich", "zur")).toEqual(["Zu\u0308r"])
  expect(marked("ﬁle", "f")).toEqual(["ﬁ"])
  expect(marked("ﾊﾞｯｸｱｯﾌﾟ", "バック")).toEqual(["ﾊﾞｯｸ"])
  expect(marked("バックアップ", "ﾊﾞｯｸ")).toEqual(["バック"])
  expect(marked("서울", "서우")).toEqual(["서울"])
  expect(marked("🚀 launch pad", "🚀lpad")).toEqual(["🚀", "l", "pad"])
  expect(marked("خادم الاختبار", "خـا")).toEqual(["خادم"])
})

test("tabs of one name also say how they are doing", () => {
  const home = pane("~", "/home/me")
  const about = describeTabs([{ label: "~", panes: [home], note: "In use" }, { label: "~", panes: [home], note: "Exit code 1" }, { label: "web", panes: [pane("web")], note: "Ended" }], "/home/me")
  expect(about.map(({ detail }) => detail)).toEqual(["In use", "Exit code 1", undefined])
  const idle = { state: "running" as const, commandRunning: false, failed: null }
  expect(tabNote([idle], false)).toBe("")
  expect(tabNote([idle, { ...idle, failed: 2 }], true)).toBe("In use, Exit code 2")
  expect(tabNote([{ ...idle, commandRunning: true }, { ...idle, state: "ended" }], false)).toBe("Ended")
})
