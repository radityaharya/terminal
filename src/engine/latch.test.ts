import { expect, test } from "bun:test"
import { toggleLatch, useLatch, withLatch } from "./latch"

test("a held modifier changes one key and then lets go", () => {
  expect(withLatch("c")).toBe("c")
  toggleLatch("ctrl")
  expect(withLatch("c")).toBe("\x03")
  expect(withLatch("c")).toBe("c")
  toggleLatch("alt")
  expect(withLatch("b")).toBe("\x1bb")
})

test("arrows carry the modifier, and a word typed at once only takes it on its first letter", () => {
  toggleLatch("ctrl")
  expect(withLatch("\x1b[D")).toBe("\x1b[1;5D")
  toggleLatch("alt")
  expect(withLatch("\x1bOA")).toBe("\x1b[1;3A")
  toggleLatch("ctrl")
  expect(withLatch("ab")).toBe("\x01b")
  expect(useLatch.getState()).toEqual({ ctrl: false, alt: false })
})
