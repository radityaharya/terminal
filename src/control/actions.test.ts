import { expect, test } from "bun:test"
import { ACTION_IDS, type ActionId, isUseful, reasonAgainst } from "./actions"
import { createAppStore, type Tab } from "./store"

const single: Tab = { id: "a", name: null, root: { type: "pane", id: "p" }, activePane: "p", maximized: null }
const split: Tab = { ...single, id: "b", root: { type: "split", id: "s", direction: "row", ratio: 0.5, first: { type: "pane", id: "p" }, second: { type: "pane", id: "q" } } }

test("the list of commands offers only what can do something", () => {
  const offered = (tabs: Tab[], activeTab: string) => {
    const state = { ...createAppStore().getState(), tabs, activeTab }
    return ACTION_IDS.filter((id) => isUseful(id, state))
  }
  const needs: ActionId[] = ["nextTab", "moveTabLeft", "closeOtherTabs", "closeTabsLeft", "closeTabsRight", "closeAllTabs", "movePaneToTab", "maximizePane", "focusLeft", "focusNextPane", "widenPane", "narrowPane", "heightenPane", "shortenPane"]
  const alone = offered([single], "a")
  const many = offered([single, split], "b")
  expect(alone.filter((id) => needs.includes(id))).toEqual([])
  expect(many.filter((id) => needs.includes(id)).sort()).toEqual([...needs].sort())
  for (const id of ["newTab", "closeTab", "splitRight", "closePane", "find", "openSettings"] as const) expect(alone).toContain(id)
  expect(alone).not.toContain("togglePin")
  const beside = { ...createAppStore().getState(), tabs: [single], activeTab: "a", tool: "monitor" as const }
  expect(isUseful("togglePin", beside)).toBe(true)
  expect(many.some((id) => /^tab\d/.test(id))).toBe(false)
})

test("an action that can't do anything now says why", () => {
  const state = { ...createAppStore().getState(), tabs: [split, single], activeTab: "b" }
  expect(reasonAgainst("moveTabLeft", state)).toBe("This is already the first tab.")
  expect(reasonAgainst("moveTabRight", state)).toBeUndefined()
  expect(reasonAgainst("moveTabRight", { ...state, activeTab: "a" })).toBe("This is already the last tab.")
  expect(reasonAgainst("widenPane", state)).toBeUndefined()
  expect(reasonAgainst("heightenPane", state)).toBe("No pane is above or below this one.")
  expect(reasonAgainst("resetZoom", state)).toBe("The text is at its normal size.")
  expect(reasonAgainst("resetZoom", { ...state, zoom: 1 })).toBeUndefined()
})
