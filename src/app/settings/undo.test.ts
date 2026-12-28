import { expect, test } from "bun:test"
import { withTwoStepKeys } from "@/control/shortcuts"
import type { Settings } from "@/ipc/bindings"
import { countAdded, withoutChange } from "./undo"

test("brings back a removed shortcut, and the default after the first change", () => {
  expect(withoutChange({ newTab: [] }, {}, { newTab: [] })).toEqual({})
  expect(withoutChange({ newTab: ["F1"] }, { newTab: ["F1", "F2"] }, { newTab: ["F1"] })).toEqual({ newTab: ["F1", "F2"] })
})

test("brings back a shortcut that was reset", () => {
  expect(withoutChange({ find: ["F3"] }, { newTab: ["F1"], find: ["F3"] }, { find: ["F3"] })).toEqual({ newTab: ["F1"], find: ["F3"] })
})

test("gives a shortcut back to the action it was taken from", () => {
  const before = { find: ["F3"] }
  const after = { find: [], newTab: ["Ctrl+Shift+T", "F3"] }
  expect(withoutChange(after, before, after)).toEqual(before)
})

test("takes back everything a first key added", () => {
  const before = { newTab: ["F1"] }
  const after = withTwoStepKeys("Ctrl+B", { shortcuts: before } as unknown as Settings)
  expect(Object.keys(after).length).toBeGreaterThan(20)
  expect(withoutChange(after, before, after)).toEqual(before)
})

test("keeps what changed elsewhere meanwhile", () => {
  expect(withoutChange({ newTab: [], find: ["F3"] }, {}, { newTab: [] })).toEqual({ find: ["F3"] })
})

test("has nothing to take back once the action changed again, or when nothing changed", () => {
  expect(withoutChange({ newTab: ["F5"] }, {}, { newTab: [] })).toBeNull()
  expect(withoutChange({}, {}, { newTab: [] })).toBeNull()
  expect(withoutChange({ newTab: ["F1"] }, { newTab: ["F1"] }, { newTab: ["F1"] })).toBeNull()
})

test("counts what a first key adds, and nothing the second time", () => {
  const settings = { shortcuts: { closePane: ["Ctrl+B X"], find: ["F3"] } } as unknown as Settings
  expect(countAdded("Ctrl+B", settings)).toBe(countAdded("Ctrl+A", settings) - 1)
  expect(countAdded("Ctrl+B", { shortcuts: withTwoStepKeys("Ctrl+B", settings) } as Settings)).toBe(0)
})
