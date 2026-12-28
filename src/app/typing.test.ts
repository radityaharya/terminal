import { expect, test } from "bun:test"
import { isTyped } from "./typing"

const press = { key: "a", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }

test("typing goes back to where it was, but copying and moving on with Tab don’t", () => {
  for (const key of ["a", "A", "é", " ", "Enter", "Backspace", "Dead"]) expect(isTyped({ ...press, key })).toBe(true)
  for (const key of ["Tab", "Shift", "Control"]) expect(isTyped({ ...press, key })).toBe(false)
  for (const key of ["ArrowLeft", "End", "PageUp"]) expect(isTyped({ ...press, key, shiftKey: true })).toBe(false)
  expect(isTyped({ ...press, key: "A", shiftKey: true })).toBe(true)
  for (const held of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) expect(isTyped({ ...press, key: "c", ...held })).toBe(false)
})
