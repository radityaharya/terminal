import { expect, test } from "bun:test"
import { type AppState, paneToAskAbout } from "./store"

test("asking about a failed command is offered only while its terminal is in sight", () => {
  const state = {
    tabs: [{ id: "tab-1", activePane: "pane-1" }], activeTab: "tab-1", panes: { "pane-1": { id: "pane-1", justFailed: true, state: "running" } },
    settings: { ai: { baseUrl: "http://model.test/v1" } }, view: { type: "terminal" }, behind: null,
  } as unknown as AppState
  const settings = { type: "settings", section: "ai" } as const
  expect(paneToAskAbout(state)).toBe("pane-1")
  expect(paneToAskAbout({ ...state, view: settings })).toBeNull()
  expect(paneToAskAbout({ ...state, view: { type: "switcher" }, behind: settings })).toBeNull()
})
