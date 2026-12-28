import { expect, test } from "bun:test"
import { isAllowKey, isInSight } from "./allow"

const press = { key: "Enter", ctrlKey: true, shiftKey: false, altKey: false, metaKey: false, repeat: false, isComposing: false }

test("only a new press of Ctrl+Enter allows", () => {
  expect(isAllowKey(press)).toBe(true)
  for (const other of [{ ctrlKey: false }, { repeat: true }, { shiftKey: true }, { altKey: true }, { metaKey: true }, { isComposing: true }, { key: " " }])
    expect(isAllowKey({ ...press, ...other })).toBe(false)
})

test("a request that is scrolled away isn’t in sight", () => {
  const list = { top: 100, bottom: 400 }
  expect(isInSight({ top: 200, bottom: 400 }, list)).toBe(true)
  expect(isInSight({ top: 300, bottom: 450 }, list)).toBe(false)
  expect(isInSight({ top: 50, bottom: 200 }, list)).toBe(false)
  expect(isInSight({ top: 50, bottom: 400 }, list)).toBe(true)
})
